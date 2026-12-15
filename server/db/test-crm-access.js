"use strict";

const assert = require("node:assert/strict");
const { crmAccessState, hasCrmTariff, activePilotGrant, organizationIdForCrm } = require("../crm/access");

const orgId = "crm-org";
const admin = { id: orgId, role: "admin" };
const manager = { id: "crm-manager", role: "manager", adminId: orgId };
const creator = { id: "crm-creator", role: "creator" };
const now = Date.parse("2026-12-13T12:00:00.000Z");

function fixture(tariffName = "Команда", accessType = "paid") {
  return {
    users: { [orgId]: admin, [manager.id]: manager, [creator.id]: creator },
    tariffs: { tariff: { id: "tariff", name: tariffName } },
    organizations: { [orgId]: { id: orgId, tariffId: "tariff", accessType, settings: {} } }
  };
}

function main() {
  assert.equal(hasCrmTariff({ name: "Команда" }), true);
  assert.equal(hasCrmTariff({ name: "Агентство" }), true);
  assert.equal(hasCrmTariff({ name: "Старт" }), false);
  for (const name of ["Команда 1.0", "Команда 1.5", "Агентство 2.5", "Агентство 5.0", "  агентство  5.0 "])
    assert.equal(hasCrmTariff({ name }), true, name);
  for (const name of ["Старт 0.2", "Старт 0.5", "Командировка", "Агентства", "Мини команда"])
    assert.equal(hasCrmTariff({ name }), false, name);
  assert.equal(hasCrmTariff({ name: "кома́нда" }), false);
  // An explicit Creator setting wins over the tariff name.
  assert.equal(hasCrmTariff({ name: "Старт 0.5", crmEnabled: true }), true);
  assert.equal(hasCrmTariff({ name: "Команда 1.0", crmEnabled: false }), false);
  assert.equal(hasCrmTariff({ name: "Особый", crmEnabled: true }), true);
  assert.equal(organizationIdForCrm(admin), orgId);
  assert.equal(organizationIdForCrm(manager), orgId);
  assert.equal(organizationIdForCrm(creator), null);

  let db = fixture();
  for (const user of [admin, manager]) {
    const access = crmAccessState(db, user, { now });
    assert.equal(access.allowed, true);
    assert.equal(access.mode, "full");
    assert.equal(access.canRead, true);
    assert.equal(access.canWrite, true);
    assert.equal(access.organizationId, orgId);
  }

  db = fixture("Старт");
  assert.equal(crmAccessState(db, admin, { now }).allowed, false);
  const legacyReadOnly = crmAccessState(db, manager, { now, hasCrmData: true });
  assert.equal(legacyReadOnly.allowed, true);
  assert.equal(legacyReadOnly.mode, "read_only");
  assert.equal(legacyReadOnly.canRead, true);
  assert.equal(legacyReadOnly.canWrite, false);

  db = fixture("Старт", "trial");
  const trial = crmAccessState(db, admin, { now });
  assert.equal(trial.mode, "full");
  assert.equal(trial.canWrite, true);

  db = fixture("Старт");
  db.organizations[orgId].crmPilotAccess = {
    enabled: true,
    reason: "Пилотная организация",
    expiresAt: "2026-12-20T00:00:00.000Z"
  };
  const pilot = crmAccessState(db, admin, { now });
  assert.equal(pilot.mode, "full");
  assert.equal(pilot.reason, "pilot");
  assert.equal(pilot.pilotExpiresAt, "2026-12-20T00:00:00.000Z");
  assert.equal(crmAccessState(db, admin, { now: Date.parse("2026-12-20T00:00:00.000Z") }).allowed, false);
  db.organizations[orgId].crmPilotAccess.reason = "";
  assert.equal(crmAccessState(db, admin, { now }).allowed, false);

  db = fixture("Команда");
  db.organizations[orgId].accessExpiresAt = "2026-12-01T00:00:00.000Z";
  const suspended = crmAccessState(db, admin, { now });
  assert.equal(suspended.allowed, true);
  assert.equal(suspended.canRead, true);
  assert.equal(suspended.canWrite, false);

  assert.equal(crmAccessState(db, creator, { now, hasCrmData: true }).allowed, false);
  assert.equal(crmAccessState(db, null, { now }).allowed, false);
  assert.equal(crmAccessState({ organizations: {} }, admin, { now }).reason, "organization_not_found");

  const snapshot = structuredClone(db);
  crmAccessState(db, admin, { now });
  assert.deepEqual(db, snapshot);
  console.log(
    "CRM access tests passed: tariff entitlement, trial, pilot expiry, read-only retention, subscription suspension, and role isolation."
  );
}

main();
