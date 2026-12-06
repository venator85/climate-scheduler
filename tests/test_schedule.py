"""Regression tests for local-time dispatch across DST and midnight."""

from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "custom_components" / "climate_scheduler"))
from schedule import active_override, control_target, manual_deadline, temperature_at, validate_schedule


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

    def test_manual_heat_has_priority_until_the_deadline(self):
        on = datetime(2026, 12, 5, 10, 0, tzinfo=timezone.utc)
        end = datetime(2026, 12, 5, 11, 30, tzinfo=timezone.utc)
        item = {
            "schedule": {"value": schedule((49, 51, 22), fallback=17), "unit": "°C"},
            "override": {"ends_at": manual_deadline(on, 90), "temperature": 23, "unit": "°C"},
        }
        self.assertEqual(control_target(item, on, ROME), ("heat", 23, "°C"))
        self.assertEqual(control_target(item, end, ROME), ("heat", 22, "°C"))
        self.assertEqual(item["override"]["ends_at"], int(end.timestamp() * 1000))

    def test_expired_manual_heat_restores_preceding_mode_without_a_schedule(self):
        instant = datetime(2026, 12, 5, tzinfo=timezone.utc)
        item = {"schedule": None, "override": {
            "ends_at": int(instant.timestamp() * 1000), "temperature": 25, "unit": "°C",
            "previous": {"mode": "off", "temperature": 19, "unit": "°C"},
        }}
        self.assertEqual(control_target(item, instant, ROME), ("off", 19, "°C"))
        self.assertIsNone(control_target({"schedule": None}, instant, ROME))

    def test_manual_duration_preserves_elapsed_time_at_both_dst_transitions(self):
        for date, expected_hour, fold in (("2026-03-29", 4, 0), ("2026-10-25", 2, 1)):
            with self.subTest(date=date):
                start = datetime.fromisoformat(f"{date}T01:45").replace(tzinfo=ROME)
                end = datetime.fromtimestamp(manual_deadline(start, 90) / 1000, ROME)
                self.assertEqual(end.timestamp() - start.timestamp(), 5400)
                self.assertEqual((end.hour, end.minute), (expected_hour, 15))
                self.assertEqual(end.fold, fold)
                self.assertIsNone(active_override({"ends_at": int(end.timestamp() * 1000)}, end))

    def test_manual_duration_rejects_invalid_values(self):
        instant = datetime(2026, 12, 5, tzinfo=timezone.utc)
        for minutes in (False, 0, -15, 16, 15.0, 15 * 10**20):
            with self.subTest(minutes=minutes), self.assertRaises(ValueError):
                manual_deadline(instant, minutes)
