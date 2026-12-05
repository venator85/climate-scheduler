"""Regression tests for local-time dispatch across DST and midnight."""

from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "custom_components" / "climate_scheduler"))
from schedule import temperature_at, validate_schedule


ROME = ZoneInfo("Europe/Rome")


def schedule(*bands, fallback=None):
    return validate_schedule({
        "bands": [{"start": start, "end": end, "temperature": temperature} for start, end, temperature in bands],
        "fallback": {"mode": "off" if fallback is None else "heat", "temperature": 17 if fallback is None else fallback},
    })


def at(value, utc_date):
    return temperature_at(value, datetime.fromisoformat(utc_date).replace(tzinfo=timezone.utc), ROME)


class ScheduleTest(unittest.TestCase):
    def test_spring_skips_nonexistent_quarters_and_resolves_after_jump(self):
        plan = schedule((7, 9, 20), (9, 10, 22), (12, 13, 21), fallback=17)
        self.assertEqual(at(plan, "2026-03-29T00:59"), 20)
        self.assertEqual(at(plan, "2026-03-29T01:00"), 21)
        self.assertEqual(at(plan, "2026-03-29T01:15"), 17)

    def test_autumn_applies_the_same_quarters_twice(self):
        plan = schedule((9, 10, 22))
        expected = [None, 22, None, None, 22, None]
        times = ["00:00", "00:15", "00:30", "01:00", "01:15", "01:30"]
        self.assertEqual([at(plan, f"2026-10-25T{time}") for time in times], expected)

    def test_midnight_and_exclusive_end(self):
        plan = schedule((0, 1, 21), (95, 96, 20))
        self.assertEqual(at(plan, "2026-12-05T22:59"), 20)
        self.assertEqual(at(plan, "2026-12-05T23:00"), 21)
        self.assertIsNone(at(plan, "2026-12-05T23:15"))

    def test_validate_rejects_wrong_ranges_and_temperatures(self):
        with self.assertRaises(ValueError):
            schedule((1, 4, 21), (3, 5, 22))
        with self.assertRaises(ValueError):
            schedule((False, 4, 21))
        with self.assertRaises(ValueError):
            schedule((1, 4, float("nan")))
        with self.assertRaises(ValueError):
            validate_schedule(schedule((1, 4, 31)), 7, 30)
