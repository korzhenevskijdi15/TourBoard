"use strict";
const assert = require("node:assert/strict");
const { DEFAULT_TIME_ZONE, normalizeTimeZone, localDateEndToISOString } = require("../time-zone");

assert.equal(normalizeTimeZone(""), DEFAULT_TIME_ZONE);
assert.equal(normalizeTimeZone("Europe/Moscow"), "Europe/Moscow");
assert.throws(() => normalizeTimeZone("Mars/Olympus"), /корректный часовой пояс/);
assert.equal(localDateEndToISOString("2026-12-01", "Europe/Moscow"), "2026-12-01T20:59:59.999Z");
assert.equal(localDateEndToISOString("2026-12-01", "Europe/Kaliningrad"), "2026-12-01T21:59:59.999Z");
assert.equal(localDateEndToISOString("2026-12-01", "Asia/Yekaterinburg"), "2026-12-01T18:59:59.999Z");
assert.equal(localDateEndToISOString("2026-07-01", "Europe/Berlin"), "2026-07-01T21:59:59.999Z");
assert.equal(localDateEndToISOString("2026-12-01", "Europe/Berlin"), "2026-12-01T22:59:59.999Z");
assert.throws(() => localDateEndToISOString("2026-02-30", "Europe/Moscow"), /корректную дату/);
assert.throws(() => localDateEndToISOString("01.12.2026", "Europe/Moscow"), /корректную дату/);
console.log(
  "Organization timezone tests passed: IANA validation, Moscow default, timezone-specific end-of-day conversion and DST boundaries."
);
