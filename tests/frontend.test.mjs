import assert from "node:assert/strict";
import test from "node:test";

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
const { bandsFromSlots, slotsFromBands, toggleSlots, normalizeTemperature, currentSlotAt } =
  await import("../frontend/climate-scheduler.js");

test("removing a quarter splits a band and preserves each temperature", () => {
  const slots = slotsFromBands([{ start: 24, end: 29, temperature: 21.5 }]);
  toggleSlots(slots, 26, 1, 18);
  assert.deepEqual(bandsFromSlots(slots), [
    { start: 24, end: 26, temperature: 21.5 },
    { start: 27, end: 29, temperature: 21.5 },
  ]);
  toggleSlots(slots, 26, 1, 18);
  assert.deepEqual(bandsFromSlots(slots), [{ start: 24, end: 29, temperature: 21.5 }]);
});

test("whole hour fills gaps without overwriting an adjacent band's temperature", () => {
  const slots = slotsFromBands([
    { start: 23, end: 25, temperature: 21 },
    { start: 27, end: 30, temperature: 22 },
  ]);
  toggleSlots(slots, 24, 4, 18);
  assert.deepEqual(bandsFromSlots(slots), [
    { start: 23, end: 27, temperature: 21 },
    { start: 27, end: 30, temperature: 22 },
  ]);
  toggleSlots(slots, 24, 4, 18);
  assert.deepEqual(bandsFromSlots(slots), [
    { start: 23, end: 24, temperature: 21 },
    { start: 28, end: 30, temperature: 22 },
  ]);
});

test("temperature uses the thermostat's bounds and step", () => {
  const limits = { min: 7, max: 30, step: 0.5 };
  assert.equal(normalizeTemperature(21.3, limits), 21.5);
  assert.equal(normalizeTemperature(40, limits), 30);
  assert.equal(normalizeTemperature(2, limits), 7);
});

test("the current slot follows Home Assistant local time at boundaries and during DST", () => {
  const slot = (iso) => currentSlotAt(new Date(iso), "Europe/Rome");
  assert.equal(slot("2026-12-05T22:59:59Z"), 95);
  assert.equal(slot("2026-12-05T23:00:00Z"), 0);
  assert.equal(slot("2026-03-29T01:00:00Z"), 12);
  assert.equal(slot("2026-10-25T00:29:59Z"), 9);
  assert.equal(slot("2026-10-25T01:30:00Z"), 10);
});
