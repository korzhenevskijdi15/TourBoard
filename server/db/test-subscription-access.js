"use strict";
const assert = require("node:assert/strict");
const { organizationAccessState, blocksSubscriptionWrite, GRACE_PERIOD_MS } = require("../subscription-access");
const organizationId = "org-access-test",
  admin = { id: organizationId, role: "admin" },
  manager = { id: "manager-access-test", role: "manager", adminId: organizationId },
  creator = { id: "creator-access-test", role: "creator" };
const expiry = "2026-12-01T20:59:59.999Z";
function fixture(accessExpiresAt = expiry) {
  return {
    users: { [organizationId]: admin, [manager.id]: manager, [creator.id]: creator },
    tariffs: { "tariff-start": { id: "tariff-start", name: "Старт 0.2", availableTemplates: ["modern", "travel"] } },
    organizations: {
      [organizationId]: {
        id: organizationId,
        tariffId: "tariff-start",
        accessExpiresAt,
        settings: { companyName: "Тестовая организация" }
      }
    },
    collections: {
      "collection-preserved": {
        id: "collection-preserved",
        organizationId,
        title: "Сохранённая подборка",
        offers: [{ id: "offer-1", title: "Тур" }]
      }
    },
    clients: { "client-preserved": { id: "client-preserved", adminId: organizationId, name: "Тестовый клиент" } }
  };
}
function main() {
  const beforeExpiry = Date.parse("2026-12-01T20:59:59.998Z"),
    atExpiry = Date.parse(expiry),
    afterExpiry = atExpiry + 1,
    graceLastInstant = atExpiry + GRACE_PERIOD_MS,
    suspendedInstant = graceLastInstant + 1,
    db = fixture();
  assert.equal(organizationAccessState(db, admin, beforeExpiry).status, "active");
  assert.equal(organizationAccessState(db, admin, atExpiry).status, "active");
  const grace = organizationAccessState(db, admin, afterExpiry);
  assert.equal(grace.restricted, false);
  assert.equal(grace.status, "grace");
  assert.equal(grace.graceEndsAt, new Date(graceLastInstant).toISOString());
  assert.equal(organizationAccessState(db, admin, graceLastInstant).restricted, false);
  assert.equal(organizationAccessState(db, admin, suspendedInstant).restricted, true);
  assert.equal(organizationAccessState(db, admin, suspendedInstant).status, "suspended");
  assert.deepEqual(organizationAccessState(db, manager, afterExpiry), {
    restricted: false,
    status: "grace",
    accessType: "paid",
    expiresAt: expiry,
    graceEndsAt: new Date(graceLastInstant).toISOString(),
    tariffName: "Старт 0.2",
    availableTemplates: ["modern", "travel"],
    organizationId,
    timeZone: "Europe/Moscow"
  });
  assert.deepEqual(organizationAccessState(db, creator, suspendedInstant), {
    restricted: false,
    status: "active",
    accessType: null,
    expiresAt: null,
    graceEndsAt: null,
    tariffName: null,
    organizationId: null,
    timeZone: "Europe/Moscow"
  });
  assert.deepEqual(organizationAccessState(db, null, suspendedInstant), {
    restricted: false,
    status: "active",
    accessType: null,
    expiresAt: null,
    graceEndsAt: null,
    tariffName: null,
    organizationId: null,
    timeZone: "Europe/Moscow"
  });
  const immediateDb = fixture(expiry);
  immediateDb.organizations[organizationId].accessSuspensionMode = "immediate";
  immediateDb.organizations[organizationId].accessSuspendedImmediatelyAt = "2026-11-30T12:00:00.000Z";
  const immediate = organizationAccessState(immediateDb, admin, Date.parse("2026-11-30T12:01:00.000Z"));
  assert.equal(immediate.status, "suspended");
  assert.equal(immediate.restricted, true);
  assert.equal(blocksSubscriptionWrite(immediate, "POST"), true);
  assert.equal(blocksSubscriptionWrite(immediate, "GET"), false);
  const freeDb = fixture(expiry);
  freeDb.organizations[organizationId].accessType = "free";
  assert.equal(organizationAccessState(freeDb, admin, afterExpiry).accessType, "free");
  assert.equal(organizationAccessState(freeDb, manager, afterExpiry).status, "grace");
  assert.equal(organizationAccessState(freeDb, admin, suspendedInstant).restricted, true);
  assert.equal(organizationAccessState(fixture(null), admin, suspendedInstant).restricted, false);
  assert.equal(organizationAccessState(fixture("not-a-date"), admin, suspendedInstant).restricted, false);
  const zoned = fixture(expiry);
  zoned.organizations[organizationId].settings.timeZone = "Asia/Yekaterinburg";
  assert.equal(organizationAccessState(zoned, admin, afterExpiry).timeZone, "Asia/Yekaterinburg");
  const invalidZone = fixture(expiry);
  invalidZone.organizations[organizationId].settings.timeZone = "Invalid/Zone";
  assert.equal(organizationAccessState(invalidZone, admin, afterExpiry).timeZone, "Europe/Moscow");
  for (const method of ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"])
    assert.equal(blocksSubscriptionWrite(grace, method), false, method + " remains available during grace");
  const suspended = organizationAccessState(db, admin, suspendedInstant);
  for (const method of ["GET", "HEAD", "OPTIONS"]) assert.equal(blocksSubscriptionWrite(suspended, method), false);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"])
    assert.equal(blocksSubscriptionWrite(suspended, method), true);
  assert.equal(blocksSubscriptionWrite({ restricted: false }, "POST"), false);
  assert.equal(blocksSubscriptionWrite(suspended, "get"), false);
  const renewed = fixture("2026-12-31T20:59:59.999Z");
  assert.equal(organizationAccessState(renewed, admin, suspendedInstant).restricted, false);
  assert.equal(blocksSubscriptionWrite(organizationAccessState(renewed, manager, suspendedInstant), "POST"), false);
  const changed = fixture(expiry);
  changed.organizations[organizationId].tariffId = "tariff-team";
  assert.equal(organizationAccessState(changed, admin, suspendedInstant).restricted, true);
  const snapshot = structuredClone(db);
  organizationAccessState(db, admin, suspendedInstant);
  assert.deepEqual(db, snapshot);
  assert.deepEqual(grace.availableTemplates, ["modern", "travel"]);
  console.log(
    "Subscription access tests passed: inclusive expiry, three-day full-access grace period, suspension boundary, role inheritance, Creator exemption, renewal and data retention."
  );
}
main();
