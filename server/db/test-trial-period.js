"use strict";
const assert = require("node:assert/strict");
const { normalizeTrialEmail, addCalendarDays, createTrialPeriod, extendTrialPeriod } = require("../trial-period");

assert.equal(normalizeTrialEmail("  CLIENT@Example.COM "), "client@example.com");
assert.throws(() => normalizeTrialEmail("not-an-email"), /корректный email/);
const trial = createTrialPeriod("2026-12-01T10:30:00.000Z", "Europe/Moscow");
assert.equal(trial.startedAt, "2026-12-01T10:30:00.000Z");
assert.equal(trial.expiresAt, "2026-12-08T10:30:00.000Z");
assert.equal(
  addCalendarDays("2026-03-25T10:00:00.000Z", 7, "Europe/Amsterdam"),
  "2026-04-01T09:00:00.000Z",
  "Calendar-day addition preserves local wall-clock time across DST changes"
);
const first = extendTrialPeriod({
  startedAt: trial.startedAt,
  expiresAt: trial.expiresAt,
  requestedDays: 4,
  extendedDays: 0,
  now: Date.parse("2026-12-02T00:00:00.000Z"),
  timeZone: "Europe/Moscow"
});
assert.equal(first.expiresAt, "2026-12-12T10:30:00.000Z");
assert.equal(first.extendedDays, 4);
const second = extendTrialPeriod({
  startedAt: trial.startedAt,
  expiresAt: first.expiresAt,
  requestedDays: 7,
  extendedDays: 4,
  now: Date.parse("2026-12-02T00:00:00.000Z"),
  timeZone: "Europe/Moscow"
});
assert.equal(second.expiresAt, "2026-12-15T10:30:00.000Z");
assert.equal(second.addedDays, 3);
assert.equal(second.extendedDays, 7);
assert.throws(
  () =>
    extendTrialPeriod({
      startedAt: trial.startedAt,
      expiresAt: second.expiresAt,
      requestedDays: 1,
      extendedDays: 7,
      now: Date.parse("2026-12-02T00:00:00.000Z"),
      timeZone: "Europe/Moscow"
    }),
  /14 дней/
);
assert.throws(
  () =>
    extendTrialPeriod({
      startedAt: trial.startedAt,
      expiresAt: trial.expiresAt,
      requestedDays: 8,
      now: Date.parse("2026-12-02T00:00:00.000Z")
    }),
  /1–7 дней/
);
console.log("Trial period tests passed: email normalization, 7-day start, calendar dates, DST, and 14-day cap.");
