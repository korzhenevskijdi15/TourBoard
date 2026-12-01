"use strict";

const assert = require("node:assert/strict");
const {
  addCalendarMonths,
  createAccountSetupToken,
  hashAccountSetupToken
} = require("../order-provisioning");

function main() {
  assert.equal(addCalendarMonths("2026-01-31T12:00:00.000Z", 1), "2026-02-28T12:00:00.000Z");
  assert.equal(addCalendarMonths("2026-01-31T12:00:00.000Z", 3), "2026-04-30T12:00:00.000Z");
  assert.equal(addCalendarMonths("2024-02-29T12:00:00.000Z", 12), "2025-02-28T12:00:00.000Z");
  assert.throws(() => addCalendarMonths("2026-01-01T00:00:00.000Z", 2), /1, 3, 6 или 12/);
  const setup = createAccountSetupToken();
  assert.match(setup.token, /^[a-f0-9]{64}$/);
  assert.equal(hashAccountSetupToken(setup.token), setup.tokenHash);
  assert.equal(hashAccountSetupToken("invalid"), "");
  assert.equal(new Date(setup.expiresAt).getTime() > Date.now(), true);
  console.log("Order provisioning tests passed: calendar-month expiry and one-time account setup tokens.");
}

main();
