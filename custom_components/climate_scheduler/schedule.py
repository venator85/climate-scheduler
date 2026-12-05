"""Validate daily schedules and resolve them using local wall time."""

from datetime import datetime
import math
from zoneinfo import ZoneInfo

SLOT_COUNT = 96


def validate_schedule(schedule, minimum=-math.inf, maximum=math.inf):
    """Return a new schedule with sorted, non-overlapping quarter-hour bands."""

    def temperature(value):
        if (
            type(value) not in (int, float)
            or not minimum <= value <= maximum
            or not math.isfinite(value)
        ):
            raise ValueError("Temperatura fuori dai limiti del termostato.")
        return value

    if not isinstance(schedule, dict):
        raise ValueError("Programmazione non valida.")

    fallback = schedule.get("fallback")
    if not isinstance(fallback, dict) or fallback.get("mode") not in ("off", "heat"):
        raise ValueError("Modalità fuori fascia non valida.")

    bands = schedule.get("bands")
    if not isinstance(bands, list) or len(bands) > SLOT_COUNT:
        raise ValueError("Fasce orarie non valide.")

    clean_bands = []
    end_of_previous_band = 0
    for band in bands:
        if not isinstance(band, dict):
            raise ValueError("Fascia oraria non valida.")
        start, end = band.get("start"), band.get("end")
        if (
            type(start) is not int
            or type(end) is not int
            or not end_of_previous_band <= start < end <= SLOT_COUNT
        ):
            raise ValueError("Gli orari delle fasce devono essere in ordine e senza sovrapposizioni.")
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
