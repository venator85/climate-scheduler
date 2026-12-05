"""Persistent daily control of a Home Assistant climate entity."""

from asyncio import Lock
from datetime import datetime
import json
import logging
from pathlib import Path
from zoneinfo import ZoneInfo

from homeassistant.auth.permissions.const import POLICY_CONTROL, POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.components.climate import ClimateEntityFeature, HVACMode
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ConfigEntryError, HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send
from homeassistant.helpers.event import async_track_state_change_event, async_track_utc_time_change
from homeassistant.helpers.start import async_at_started
from homeassistant.util import dt as dt_util
from homeassistant.util.file import write_utf8_file_atomic
from homeassistant.util.unit_conversion import TemperatureConverter

try:
    from probatio import Required
except ImportError:
    from voluptuous import Required

from .schedule import temperature_at, validate_schedule

DOMAIN = "climate_scheduler"
_LOGGER = logging.getLogger(__name__)


def _available(state):
    return state is not None and state.state not in (STATE_UNAVAILABLE, STATE_UNKNOWN)


def _convert_schedule(schedule, source, target):
    if source == target:
        return schedule

    def convert(value):
        return round(TemperatureConverter.convert(value, source, target), 3)

    return {
        "bands": [
            {**band, "temperature": convert(band["temperature"])} for band in schedule["bands"]
        ],
        "fallback": {
            **schedule["fallback"],
            "temperature": convert(schedule["fallback"]["temperature"]),
        },
    }


def _read(path):
    try:
        envelope = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    if (
        not isinstance(envelope, dict)
        or envelope.get("version") != 1
        or not isinstance(envelope.get("entities"), dict)
    ):
        raise ValueError("Formato dei dati Climate Scheduler non valido.")
    return envelope["entities"]


def _write(path, entities):
    data = json.dumps({"version": 1, "entities": entities}, ensure_ascii=False, allow_nan=False)
    write_utf8_file_atomic(str(path), data, private=True)


class Scheduler:
    def __init__(self, hass, path, entities):
        self.hass = hass
        self.path = path
        self.entities = entities
        self.lock = Lock()
        self.applied = {}
        self.failed = set()
        self.unlisten = None
        self.active = True

    @property
    def unit(self):
        return self.hass.config.units.temperature_unit

    @callback
    def watch_entities(self):
        if self.unlisten:
            self.unlisten()
            self.unlisten = None
        scheduled = [entity for entity, item in self.entities.items() if item["schedule"] is not None]
        if scheduled:
            self.unlisten = async_track_state_change_event(self.hass, scheduled, self.entity_changed)

    async def entity_changed(self, event):
        if _available(event.data["old_state"]) == _available(event.data["new_state"]):
            return
        entity = event.data["entity_id"]
        async with self.lock:
            self.applied.pop(entity, None)
            await self.reconcile(entity, dt_util.utcnow())

    async def tick(self, _instant: datetime):
        async with self.lock:
            for entity in self.entities:
                await self.reconcile(entity, dt_util.utcnow())

    async def started(self, _hass):
        await self.tick(dt_util.utcnow())

    async def stop(self):
        async with self.lock:
            self.active = False
            if self.unlisten:
                self.unlisten()
                self.unlisten = None

    async def reconcile(self, entity, instant, context=None):
        item = self.entities.get(entity)
        if not self.active or item is None or item["schedule"] is None:
            return True

        state = self.hass.states.get(entity)
        if not _available(state):
            self.applied.pop(entity, None)
            return False

        stored = item["schedule"]
        target = temperature_at(stored["value"], instant, ZoneInfo(self.hass.config.time_zone))
        if target is not None:
            target = round(TemperatureConverter.convert(target, stored["unit"], self.unit), 3)
        if entity in self.applied and self.applied[entity] == target:
            return True

        async def call(service, **data):
            await self.hass.services.async_call(
                "climate", service, {"entity_id": entity, **data}, blocking=True, context=context
            )

        try:
            if target is None:
                if state.state != HVACMode.OFF:
                    await call("set_hvac_mode", hvac_mode=HVACMode.OFF)
            else:
                if not state.attributes["min_temp"] <= target <= state.attributes["max_temp"]:
                    raise ValueError("Temperatura programmata fuori dai limiti del termostato.")
                if state.attributes.get("temperature") != target:
                    await call("set_temperature", temperature=target)
                if state.state != HVACMode.HEAT:
                    await call("set_hvac_mode", hvac_mode=HVACMode.HEAT)
        except (HomeAssistantError, ValueError, KeyError) as err:
            if entity not in self.failed:
                _LOGGER.warning("Could not apply the schedule to %s: %s", entity, err)
                self.failed.add(entity)
            return False

        self.applied[entity] = target
        self.failed.discard(entity)
        return True

    def snapshot(self, entity, user):
        item = self.entities.get(entity, {"revision": 0, "schedule": None, "presets": []})
        stored = item["schedule"]

        def display(stored_schedule):
            return _convert_schedule(stored_schedule["value"], stored_schedule["unit"], self.unit)

        return {
            "revision": item["revision"],
            "schedule": display(stored) if stored is not None else None,
            "presets": [
                {"name": preset["name"], "schedule": display(preset)}
                for preset in item["presets"]
            ],
            "can_edit": user.permissions.check_entity(entity, POLICY_CONTROL),
        }

    async def update(self, entity, msg, user, context):
        async with self.lock:
            if not self.active:
                raise ValueError("Climate Scheduler non è attivo.")
            if not user.permissions.check_entity(entity, POLICY_CONTROL):
                raise ValueError("Controllo del termostato non autorizzato.")
            state = self.hass.states.get(entity)
            if not _available(state):
                raise ValueError("Il termostato non è disponibile.")
            modes = state.attributes.get("hvac_modes", [])
            features = state.attributes.get("supported_features", 0)
            if HVACMode.HEAT not in modes or not features & ClimateEntityFeature.TARGET_TEMPERATURE:
                raise ValueError("Il termostato deve supportare il riscaldamento con temperatura impostabile.")

            schedule = validate_schedule(
                msg["schedule"], state.attributes["min_temp"], state.attributes["max_temp"]
            )
            if schedule["fallback"]["mode"] == "off" and HVACMode.OFF not in modes:
                raise ValueError("Il termostato non supporta lo spegnimento. Scegli una temperatura fuori fascia.")
            stored = {"value": schedule, "unit": self.unit}
            previous = self.entities.get(entity, {"revision": 0, "schedule": None, "presets": []})
            applying = msg["type"] == f"{DOMAIN}/apply"
            if applying:
                if msg["revision"] != previous["revision"]:
                    raise ValueError("Programmazione modificata altrove. Chiudi e riapri la modifica.")
                item = {**previous, "schedule": stored, "revision": previous["revision"] + 1}
            else:
                name = msg["name"].strip()
                if not 1 <= len(name) <= 60:
                    raise ValueError("Il nome del preset deve avere da 1 a 60 caratteri.")
                presets = previous["presets"]
                if any(preset["name"].casefold() == name.casefold() for preset in presets):
                    raise ValueError("Esiste già un preset con questo nome.")
                item = {**previous, "presets": [*presets, {"name": name, **stored}]}

            entities = {**self.entities, entity: item}
            await self.hass.async_add_executor_job(_write, self.path, entities)
            self.entities = entities
            async_dispatcher_send(self.hass, f"{DOMAIN}:{entity}")

            pending = False
            if applying:
                if previous["schedule"] is None:
                    self.watch_entities()
                self.applied.pop(entity, None)
                pending = not await self.reconcile(entity, dt_util.utcnow(), context)
            return {"state": self.snapshot(entity, user), "pending": pending}


async def async_setup(hass: HomeAssistant, _config: dict) -> bool:
    for command in (watch, apply, save_preset):
        websocket_api.async_register_command(hass, command)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    path = Path(hass.config.path("climate_scheduler.json"))
    try:
        entities = await hass.async_add_executor_job(_read, path)
    except (OSError, ValueError) as err:
        raise ConfigEntryError(f"Unable to read Climate Scheduler data: {err}") from err
    scheduler = entry.runtime_data = Scheduler(hass, path, entities)
    hass.data[DOMAIN] = scheduler
    scheduler.watch_entities()
    entry.async_on_unload(async_at_started(hass, scheduler.started))
    entry.async_on_unload(async_track_utc_time_change(hass, scheduler.tick, second=0))
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    await entry.runtime_data.stop()
    hass.data.pop(DOMAIN, None)
    return True


def _scheduler(hass, connection, msg):
    entity = msg["entity_id"]
    if not entity.startswith("climate.") or not connection.user.permissions.check_entity(
        entity, POLICY_READ
    ):
        connection.send_error(msg["id"], "unauthorized", "Entità climate non accessibile.")
        return None
    scheduler = hass.data.get(DOMAIN)
    if scheduler is None:
        connection.send_error(
            msg["id"], "not_loaded", "Aggiungi l’integrazione Climate Scheduler in Home Assistant."
        )
    return scheduler


@websocket_api.websocket_command({"type": f"{DOMAIN}/watch", Required("entity_id"): cv.entity_id})
@callback
def watch(hass, connection, msg):
    scheduler = _scheduler(hass, connection, msg)
    if scheduler is None:
        return
    entity = msg["entity_id"]
    subscription = msg["id"]

    @callback
    def send():
        current = hass.data.get(DOMAIN)
        if current and connection.user.permissions.check_entity(entity, POLICY_READ):
            connection.send_message(
                websocket_api.event_message(subscription, current.snapshot(entity, connection.user))
            )

    connection.subscriptions[subscription] = async_dispatcher_connect(
        hass, f"{DOMAIN}:{entity}", send
    )
    connection.send_result(subscription)
    send()


@websocket_api.websocket_command(
    {
        "type": f"{DOMAIN}/apply",
        Required("entity_id"): cv.entity_id,
        Required("schedule"): dict,
        Required("revision"): int,
    }
)
@websocket_api.async_response
async def apply(hass, connection, msg):
    await _update(hass, connection, msg)


@websocket_api.websocket_command(
    {
        "type": f"{DOMAIN}/save_preset",
        Required("entity_id"): cv.entity_id,
        Required("schedule"): dict,
        Required("name"): str,
    }
)
@websocket_api.async_response
async def save_preset(hass, connection, msg):
    await _update(hass, connection, msg)


async def _update(hass, connection, msg):
    scheduler = _scheduler(hass, connection, msg)
    if scheduler is None:
        return
    if not connection.user.permissions.check_entity(msg["entity_id"], POLICY_CONTROL):
        connection.send_error(msg["id"], "unauthorized", "Controllo del termostato non autorizzato.")
        return
    try:
        result = await scheduler.update(msg["entity_id"], msg, connection.user, connection.context(msg))
    except ValueError as err:
        connection.send_error(msg["id"], "invalid_schedule", str(err))
    except (OSError, HomeAssistantError):
        _LOGGER.exception("Could not store the Climate Scheduler data")
        connection.send_error(
            msg["id"], "storage_error", "Impossibile salvare la programmazione su Home Assistant."
        )
    else:
        connection.send_result(msg["id"], result)
