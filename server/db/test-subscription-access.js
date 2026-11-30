"use strict";

const assert = require("node:assert/strict");
const { organizationAccessState, blocksSubscriptionWrite } = require("../subscription-access");

const organizationId = "org-access-test";
const admin = { id: organizationId, role: "admin" };
const manager = { id: "manager-access-test", role: "manager", adminId: organizationId };
const creator = { id: "creator-access-test", role: "creator" };
const expiry = "2026-12-01T20:59:59.999Z"; // 23:59:59.999 Moscow time

function fixture(accessExpiresAt = expiry) {
  return {
    users: {
      [organizationId]: admin,
      [manager.id]: manager,
      [creator.id]: creator
    },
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
    clients: {
      "client-preserved": {
        id: "client-preserved",
        adminId: organizationId,
        name: "Тестовый клиент"
      }
    }
  };
}

function main() {
  const beforeExpiry = Date.parse("2026-12-01T20:59:59.998Z");
  const atExpiry = Date.parse(expiry);
  const afterExpiry = Date.parse("2026-12-01T21:00:00.000Z");
  const db = fixture();

  // Access is valid through the entire configured Moscow calendar date.
  assert.equal(organizationAccessState(db, admin, beforeExpiry).restricted, false);
  assert.equal(organizationAccessState(db, admin, atExpiry).restricted, true);
  assert.equal(organizationAccessState(db, admin, afterExpiry).restricted, true);

  // The administrator and all managers inherit the same organization expiry.
  assert.deepEqual(organizationAccessState(db, manager, atExpiry), {
    restricted: true,
    expiresAt: expiry,
    organizationId
  });
  assert.equal(organizationAccessState(db, admin, atExpiry).organizationId, organizationId);

  // Creator access is independent of organization subscriptions.
  assert.deepEqual(organizationAccessState(db, creator, afterExpiry), {
    restricted: false,
    expiresAt: null,
    organizationId: null
  });
  assert.deepEqual(organizationAccessState(db, null, afterExpiry), {
    restricted: false,
    expiresAt: null,
    organizationId: null
  });

  // Organizations without an expiry remain unrestricted; malformed dates do not
  // accidentally lock an organization out.
  assert.equal(organizationAccessState(fixture(null), admin, afterExpiry).restricted, false);
  assert.equal(organizationAccessState(fixture("not-a-date"), admin, afterExpiry).restricted, false);

  // Expiry switches the API to read-only: safe methods remain available,
  // while every standard write method is blocked.
  const expiredAccess = organizationAccessState(db, admin, afterExpiry);
  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    assert.equal(blocksSubscriptionWrite(expiredAccess, method), false, method + " must remain available");
  }
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    assert.equal(blocksSubscriptionWrite(expiredAccess, method), true, method + " must be blocked");
  }
  assert.equal(blocksSubscriptionWrite({ restricted: false }, "POST"), false);
  assert.equal(blocksSubscriptionWrite(expiredAccess, "get"), false, "HTTP methods are case-insensitive");

  // Renewal restores write access immediately without recreating users or data.
  const renewedDb = fixture("2026-12-31T20:59:59.999Z");
  assert.equal(organizationAccessState(renewedDb, admin, afterExpiry).restricted, false);
  assert.equal(blocksSubscriptionWrite(organizationAccessState(renewedDb, manager, afterExpiry), "POST"), false);

  // Removing the expiry is also unrestricted; changing the tariff alone does
  // not silently extend or shorten the access period.
  const noExpiryDb = fixture(null);
  assert.equal(organizationAccessState(noExpiryDb, manager, afterExpiry).restricted, false);
  const changedTariffDb = fixture(expiry);
  changedTariffDb.organizations[organizationId].tariffId = "tariff-team";
  assert.equal(organizationAccessState(changedTariffDb, admin, afterExpiry).restricted, true);

  // Evaluating an expired subscription is read-only and never deletes or edits
  // organization data, users, clients, or collections.
  const snapshot = structuredClone(db);
  organizationAccessState(db, admin, afterExpiry);
  assert.deepEqual(db, snapshot);

  console.log("Subscription access tests passed: inclusive Moscow expiry, admin/manager inheritance, Creator exemption, read-only API policy, renewal, tariff independence and data retention.");
}

main();
