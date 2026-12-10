"""Persistent daily control of a Home Assistant climate entity."""

from asyncio import Lock
from datetime import UTC, datetime
from hashlib import sha256
import json
import logging
from pathlib import Path
from zoneinfo import ZoneInfo

from homeassistant.auth.permissions.const import POLICY_CONTROL, POLICY_READ
from homeassistant.components import frontend, websocket_api
from homeassistant.components.climate import ClimateEntityFeature, HVACMode
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ConfigEntryError, HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send
from homeassistant.helpers.event import (
    async_track_point_in_utc_time,
    async_track_state_change_event,
    async_track_utc_time_change,
)
from homeassistant.helpers.start import async_at_started
from homeassistant.util import dt as dt_util
from homeassistant.util.file import write_utf8_file_atomic
from homeassistant.util.unit_conversion import TemperatureConverter

try:
    from probatio import Required
except ImportError:
    from voluptuous import Required

from .schedule import (
    active_override,
    control_target,
    epoch_ms,
    manual_deadline,
    validate_schedule,
    validate_temperature,
)

DOMAIN = "climate_scheduler"
EMPTY_ENTITY = {"revision": 0, "schedule": None, "presets": []}
_LOGGER = logging.getLogger(__name__)


def _available(state):
    return state is not None and state.state not in (STATE_UNAVAILABLE, STATE_UNKNOWN)


def _managed(item):
    return bool(item["schedule"] or item.get("override"))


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
        raise ValueError("Invalid Climate Scheduler data format.")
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
        self.unexpire = None
        self.active = True

    @property
    def unit(self):
        return self.hass.config.units.temperature_unit

    @callback
    def watch_entities(self):
        if self.unlisten:
            self.unlisten()
            self.unlisten = None
        scheduled = [entity for entity, item in self.entities.items() if _managed(item)]
        if scheduled:
            self.unlisten = async_track_state_change_event(self.hass, scheduled, self.entity_changed)

    @callback
    def watch_expiry(self):
        if self.unexpire:
            self.unexpire()
            self.unexpire = None
        now = dt_util.utcnow()
        deadline = min(
            (override["ends_at"] for item in self.entities.values()
             if (override := active_override(item.get("override"), now))),
            default=None,
        )
        if self.active and deadline is not None:
            self.unexpire = async_track_point_in_utc_time(
                self.hass, self.tick, datetime.fromtimestamp(deadline / 1000, UTC)
            )

    async def save_item(self, entity, item):
        previous = self.entities.get(entity, EMPTY_ENTITY)
        entities = {**self.entities, entity: item}
        await self.hass.async_add_executor_job(_write, self.path, entities)
        self.entities = entities
        if _managed(previous) != _managed(item):
            self.watch_entities()
        async_dispatcher_send(self.hass, f"{DOMAIN}:{entity}")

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
            self.watch_expiry()

    async def started(self, _hass):
        await self.tick(dt_util.utcnow())

    async def stop(self):
        async with self.lock:
            self.active = False
            if self.unlisten:
                self.unlisten()
                self.unlisten = None
            self.watch_expiry()

    async def reconcile(self, entity, instant, context=None):
        item = self.entities.get(entity)
        if not self.active or item is None or not _managed(item):
            return True

        state = self.hass.states.get(entity)
        if not _available(state):
            self.applied.pop(entity, None)
            return False

        mode, target, unit = control_target(item, instant, ZoneInfo(self.hass.config.time_zone))
        if target is not None:
            target = round(TemperatureConverter.convert(target, unit, self.unit), 3)
        desired = (mode, target)

        async def call(service, **data):
            await self.hass.services.async_call(
                "climate", service, {"entity_id": entity, **data}, blocking=True, context=context
            )

        try:
            if self.applied.get(entity) != desired:
                change_mode = state.state != mode
                if change_mode and mode != HVACMode.HEAT:
                    await call("set_hvac_mode", hvac_mode=mode)
                if target is not None and state.attributes.get("temperature") != target:
                    validate_temperature(target, state.attributes["min_temp"], state.attributes["max_temp"])
                    await call("set_temperature", temperature=target)
                if change_mode and mode == HVACMode.HEAT:
                    await call("set_hvac_mode", hvac_mode=mode)
                self.applied[entity] = desired

            if (override := item.get("override")) and not active_override(override, instant):
                # Retain the restore data until the thermostat accepts the handover.
                await self.save_item(entity, {key: value for key, value in item.items() if key != "override"})
        except (HomeAssistantError, OSError, ValueError, KeyError) as err:
            if entity not in self.failed:
                _LOGGER.warning("Could not apply the schedule to %s: %s", entity, err)
                self.failed.add(entity)
            return False

        self.failed.discard(entity)
        return True

    def snapshot(self, entity, user):
        item = self.entities.get(entity, EMPTY_ENTITY)
        stored = item["schedule"]
        override = active_override(item.get("override"), dt_util.utcnow())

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
            "override": {
                "ends_at": override["ends_at"],
                "temperature": round(TemperatureConverter.convert(
                    override["temperature"], override["unit"], self.unit
                ), 3),
            } if override else None,
        }

    async def update(self, entity, msg, user, context):
        async with self.lock:
            if not self.active:
                raise ValueError("Climate Scheduler is not enabled.")
            if not user.permissions.check_entity(entity, POLICY_CONTROL):
                raise ValueError("You do not have permission to control this thermostat.")
            action = msg["type"].split("/")[1]
            previous = self.entities.get(entity, EMPTY_ENTITY)
            override = previous.get("override")
            now = dt_util.utcnow()
            if action == "stop_manual":
                if not active_override(override, now):
                    return {"state": self.snapshot(entity, user), "pending": False}
                if override["ends_at"] != msg["ends_at"]:
                    raise ValueError("The timer has changed. Try again using the current timer.")
                item = {**previous, "override": {**override, "ends_at": epoch_ms(now)}}
            else:
                state = self.hass.states.get(entity)
                if not _available(state):
                    raise ValueError("The thermostat is unavailable.")
                attrs = state.attributes
                modes = attrs.get("hvac_modes", [])
                if HVACMode.HEAT not in modes or not attrs.get("supported_features", 0) & ClimateEntityFeature.TARGET_TEMPERATURE:
                    raise ValueError("The thermostat must support heating with a target temperature.")
                if action == "start_manual":
                    if active_override(override, now):
                        raise ValueError("Manual heating is already active.")
                    item = {**previous, "override": {
                        "ends_at": manual_deadline(now, msg["minutes"]),
                        "temperature": validate_temperature(msg["temperature"], attrs["min_temp"], attrs["max_temp"]),
                        "unit": self.unit,
                        "previous": override["previous"] if override else {
                            "mode": state.state,
                            "temperature": attrs.get("temperature"),
                            "unit": self.unit,
                        },
                    }}
                else:
                    plan = validate_schedule(msg["schedule"], attrs["min_temp"], attrs["max_temp"])
                    if plan["fallback"]["mode"] == "off" and HVACMode.OFF not in modes:
                        raise ValueError("The thermostat has no off mode. Choose a temperature for outside scheduled times.")
                    item = self.update_schedule(previous, action, msg, {"value": plan, "unit": self.unit})

            await self.save_item(entity, item)
            if action in ("start_manual", "stop_manual"):
                self.watch_expiry()

            pending = False
            if action != "save_preset":
                self.applied.pop(entity, None)
                pending = not await self.reconcile(entity, dt_util.utcnow(), context)
            return {"state": self.snapshot(entity, user), "pending": pending}

    @staticmethod
    def update_schedule(previous, action, msg, stored):
        if action == "apply":
            if msg["revision"] != previous["revision"]:
                raise ValueError("The schedule was edited elsewhere. Close and reopen the editor.")
            return {**previous, "schedule": stored, "revision": previous["revision"] + 1}
        name = msg["name"].strip()
        if not 1 <= len(name) <= 60:
            raise ValueError("The preset name must be between 1 and 60 characters.")
        presets = previous["presets"]
        if any(preset["name"].casefold() == name.casefold() for preset in presets):
            raise ValueError("A preset with this name already exists.")
        return {**previous, "presets": [*presets, {"name": name, **stored}]}


async def async_setup(hass: HomeAssistant, _config: dict) -> bool:
    card_path = Path(__file__).with_name("frontend") / "climate-scheduler.js"
    card_url = "/climate_scheduler/climate-scheduler.js"
    source = await hass.async_add_executor_job(card_path.read_bytes)
    await hass.http.async_register_static_paths(
        [StaticPathConfig(card_url, str(card_path), cache_headers=True)]
    )
    frontend.add_extra_js_url(hass, f"{card_url}?v={sha256(source).hexdigest()[:10]}")

    for command in (watch, apply, save_preset, start_manual, stop_manual):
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
        connection.send_error(msg["id"], "unauthorized", "You do not have access to this climate entity.")
        return None
    scheduler = hass.data.get(DOMAIN)
    if scheduler is None:
        connection.send_error(
            msg["id"], "not_loaded", "Add the Climate Scheduler integration in Home Assistant."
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


@websocket_api.websocket_command(
    {
        "type": f"{DOMAIN}/start_manual",
        Required("entity_id"): cv.entity_id,
        Required("minutes"): int,
        Required("temperature"): lambda value: value,
    }
)
@websocket_api.async_response
async def start_manual(hass, connection, msg):
    await _update(hass, connection, msg)


@websocket_api.websocket_command(
    {"type": f"{DOMAIN}/stop_manual", Required("entity_id"): cv.entity_id, Required("ends_at"): int}
)
@websocket_api.async_response
async def stop_manual(hass, connection, msg):
    await _update(hass, connection, msg)


async def _update(hass, connection, msg):
    scheduler = _scheduler(hass, connection, msg)
    if scheduler is None:
        return
    if not connection.user.permissions.check_entity(msg["entity_id"], POLICY_CONTROL):
        connection.send_error(msg["id"], "unauthorized", "You do not have permission to control this thermostat.")
        return
    try:
        result = await scheduler.update(msg["entity_id"], msg, connection.user, connection.context(msg))
    except ValueError as err:
        connection.send_error(msg["id"], "invalid_schedule", str(err))
    except (OSError, HomeAssistantError):
        _LOGGER.exception("Could not store the Climate Scheduler data")
        connection.send_error(
            msg["id"], "storage_error", "Could not save your changes in Home Assistant."
        )
    else:
        connection.send_result(msg["id"], result)
