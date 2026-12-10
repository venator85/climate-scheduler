import assert from "node:assert/strict";
import test from "node:test";

globalThis.HTMLElement = class {};
globalThis.customElements = { get: () => true };
const { bandsFromSlots, slotsFromBands, boundariesFromBands, placeBand, toggleSlots, normalizeTemperature, currentSlotAt } =
  await import("../custom_components/climate_scheduler/frontend/climate-scheduler.js");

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

test("adjacent intervals at the same temperature stay separate when reopened and edited", () => {
  const first = { start: 40, end: 48, temperature: 21 };
  const second = { start: 48, end: 56, temperature: 21 };
  const slots = slotsFromBands([first]);
  const boundaries = boundariesFromBands([first]);
  placeBand(slots, boundaries, second.start, second.end, second.temperature);
  const saved = JSON.parse(JSON.stringify(bandsFromSlots(slots, boundaries)));
  assert.deepEqual(saved, [first, second]);

  const reopened = slotsFromBands(saved);
  const savedBoundaries = boundariesFromBands(saved);
  assert.deepEqual(bandsFromSlots(reopened, savedBoundaries), [first, second]);

  placeBand(reopened, savedBoundaries, first.start, first.end, 17);
  assert.deepEqual(bandsFromSlots(reopened, savedBoundaries), [{ ...first, temperature: 17 }, second]);
});

test("an interval replaces only the selected quarters and can finish at midnight", () => {
  const existing = [{ start: 84, end: 93, temperature: 22 }, { start: 93, end: 96, temperature: 22 }];
  const slots = slotsFromBands(existing);
  const boundaries = boundariesFromBands(existing);
  placeBand(slots, boundaries, 88, 96, 22);
  assert.deepEqual(bandsFromSlots(slots, boundaries), [
    { start: 84, end: 88, temperature: 22 },
    { start: 88, end: 96, temperature: 22 },
  ]);
});

test("the current slot follows Home Assistant local time at boundaries and during DST", () => {
  const slot = (iso) => currentSlotAt(new Date(iso), "Europe/Rome");
  assert.equal(slot("2026-12-05T22:59:59Z"), 95);
  assert.equal(slot("2026-12-05T23:00:00Z"), 0);
  assert.equal(slot("2026-03-29T01:00:00Z"), 12);
  assert.equal(slot("2026-10-25T00:29:59Z"), 9);
  assert.equal(slot("2026-10-25T01:30:00Z"), 10);
});
