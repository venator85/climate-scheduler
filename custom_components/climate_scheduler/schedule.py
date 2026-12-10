"""Validate daily schedules and resolve them using local wall time."""

from datetime import UTC, datetime, timedelta
import math
from zoneinfo import ZoneInfo

SLOT_COUNT = 96


def validate_temperature(value, minimum, maximum):
    if (
        type(value) not in (int, float)
        or not minimum <= value <= maximum
        or not math.isfinite(value)
    ):
        raise ValueError("The temperature is outside the thermostat’s limits.")
    return value


def validate_schedule(schedule, minimum=-math.inf, maximum=math.inf):
    """Return a new schedule with sorted, non-overlapping quarter-hour bands."""

    def temperature(value):
        return validate_temperature(value, minimum, maximum)

    if not isinstance(schedule, dict):
        raise ValueError("Invalid schedule.")

    fallback = schedule.get("fallback")
    if not isinstance(fallback, dict) or fallback.get("mode") not in ("off", "heat"):
        raise ValueError("Invalid mode for outside scheduled times.")

    bands = schedule.get("bands")
    if not isinstance(bands, list) or len(bands) > SLOT_COUNT:
        raise ValueError("Invalid time ranges.")

    clean_bands = []
    end_of_previous_band = 0
    for band in bands:
        if not isinstance(band, dict):
            raise ValueError("Invalid time range.")
        start, end = band.get("start"), band.get("end")
        if (
            type(start) is not int
            or type(end) is not int
            or not end_of_previous_band <= start < end <= SLOT_COUNT
        ):
            raise ValueError("Time ranges must be in order and cannot overlap.")
        clean_bands.append(
            {"start": start, "end": end, "temperature": temperature(band.get("temperature"))}
        )
        end_of_previous_band = end

    return {
        "bands": clean_bands,
        "fallback": {
            "mode": fallback["mode"],
            "temperature": temperature(fallback.get("temperature")),
        },
    }


def temperature_at(schedule, instant: datetime, time_zone: ZoneInfo):
    """Return the target, or None to turn off heating in this quarter."""
    local = instant.astimezone(time_zone)
    slot = local.hour * 4 + local.minute // 15
    for band in schedule["bands"]:
        if band["start"] <= slot < band["end"]:
            return band["temperature"]
    fallback = schedule["fallback"]
    return fallback["temperature"] if fallback["mode"] == "heat" else None


def epoch_ms(instant: datetime):
    return int(instant.timestamp() * 1000)


def manual_deadline(instant: datetime, minutes):
    if type(minutes) is not int or minutes < 15 or minutes % 15:
        raise ValueError("Choose a duration in 15-minute increments.")
    try:
        return epoch_ms(instant.astimezone(UTC) + timedelta(minutes=minutes))
    except OverflowError as err:
        raise ValueError("The duration is too long.") from err


def active_override(override, instant: datetime):
    return override if override and override["ends_at"] > epoch_ms(instant) else None


def control_target(item, instant: datetime, time_zone: ZoneInfo):
    """Resolve the mode, target temperature and unit, in order of precedence."""
    override = item.get("override")
    if active_override(override, instant):
        return "heat", override["temperature"], override["unit"]
    if stored := item["schedule"]:
        target = temperature_at(stored["value"], instant, time_zone)
        return ("off" if target is None else "heat"), target, stored["unit"]
    if override:
        previous = override["previous"]
        return previous["mode"], previous["temperature"], previous["unit"]
    return None
