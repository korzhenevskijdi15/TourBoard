"use strict";
const assert = require("node:assert/strict");
const {
  calculateUpgrade,
  isValidEmail,
  subtractCalendarMonths,
  periodPrice,
  applyDueTariffChanges
} = require("../tariff-change");
const oldTariff = { periodPrices: { "1": 1000, "3": 2700, "6": 5000, "12": 9000 } },
  newTariff = { periodPrices: { "1": 1500, "3": 3900, "6": 7200, "12": 13000 } };
const result = calculateUpgrade({
  oldTariff,
  newTariff,
  periodMonths: 1,
  startsAt: "2026-12-01T00:00:00Z",
  expiresAt: "2027-01-01T00:00:00Z",
  now: Date.parse("2026-12-16T00:00:00Z")
});
assert.equal(result.amount, 258.06);
assert.equal(result.oldPrice, 1000);
assert.equal(result.newPrice, 1500);
assert.throws(
  () =>
    calculateUpgrade({
      oldTariff,
      newTariff: oldTariff,
      periodMonths: 1,
      startsAt: "2026-12-01",
      expiresAt: "2027-01-01",
      now: Date.parse("2026-12-16T00:00:00Z")
    }),
  /более дорогим/
);
assert.throws(() => periodPrice(oldTariff, 2), /период/);
assert.throws(
  () =>
    calculateUpgrade({
      oldTariff,
      newTariff,
      periodMonths: 1,
      startsAt: "2026-12-01",
      expiresAt: "2026-12-10",
      now: Date.parse("2026-12-11T00:00:00Z")
    }),
  /оставшийся оплаченный период/
);
assert.equal(subtractCalendarMonths("2027-01-31T23:59:59.999Z", 1), "2026-12-31T23:59:59.999Z");
assert.equal(subtractCalendarMonths("2028-02-29T23:59:59.999Z", 12), "2027-02-28T23:59:59.999Z");
assert.throws(() => subtractCalendarMonths("2027-01-01", 2), /1, 3, 6 или 12/);
assert.equal(isValidEmail("buyer@example.test"), true);
assert.equal(isValidEmail("not-an-email"), false);
assert.equal(isValidEmail("buyer name@example.test"), false);

async function testScheduledDowngradeApplication() {
  const state = {
    organizations: { "org-1": { id: "org-1", tariffId: "team", accessExpiresAt: "2027-01-01T00:00:00.000Z" } }
  };
  const due = [
    {
      organization_id: "org-1",
      previous_tariff_id: "team",
      new_tariff_id: "starter",
      effective_at: "2027-01-01T00:00:00.000Z"
    }
  ];
  const calls = [],
    assignments = [],
    events = [];
  const pool = {
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      if (sql.startsWith("SELECT organization_id")) return { rows: due };
      if (sql.startsWith("DELETE FROM organization_tariff_changes"))
        return { rowCount: 1, rows: [{ organization_id: "org-1" }] };
      throw new Error("Unexpected SQL: " + sql);
    }
  };
  let writes = 0;
  const applied = await applyDueTariffChanges({
    pool,
    read: () => state,
    write: async () => {
      writes++;
    },
    recordTariffAssignment: async (...args) => assignments.push(args),
    recordSystemEvent: async (...args) => events.push(args)
  });
  assert.equal(applied, 1);
  assert.equal(state.organizations["org-1"].tariffId, "starter");
  assert.equal(writes, 1);
  assert.equal(assignments.length, 1);
  assert.equal(assignments[0][1], "team");
  assert.equal(assignments[0][2], "starter");
  assert.equal(events.length, 1);
  assert.equal(events[0][1], "tariff_downgrade_applied");
  assert.deepEqual(calls[1].params, ["org-1", "starter"]);

  const missingPool = {
    query: async (sql) =>
      sql.startsWith("SELECT organization_id")
        ? {
            rows: [
              {
                organization_id: "deleted-org",
                previous_tariff_id: "team",
                new_tariff_id: "starter",
                effective_at: "2027-01-01T00:00:00.000Z"
              }
            ]
          }
        : { rowCount: 1 }
  };
  const missingApplied = await applyDueTariffChanges({
    pool: missingPool,
    read: () => ({ organizations: {} }),
    write: async () => {
      throw new Error("Must not write");
    },
    recordTariffAssignment: async () => {
      throw new Error("Must not record");
    },
    recordSystemEvent: async () => {
      throw new Error("Must not log");
    }
  });
  assert.equal(missingApplied, 0);

  const concurrentPool = {
    query: async (sql) =>
      sql.startsWith("SELECT organization_id")
        ? {
            rows: [
              {
                organization_id: "org-1",
                previous_tariff_id: "team",
                new_tariff_id: "starter",
                effective_at: "2027-01-01T00:00:00.000Z"
              }
            ]
          }
        : { rowCount: 0 }
  };
  const concurrentApplied = await applyDueTariffChanges({
    pool: concurrentPool,
    read: () => state,
    write: async () => {
      throw new Error("Must not write");
    },
    recordTariffAssignment: async () => {
      throw new Error("Must not record");
    },
    recordSystemEvent: async () => {
      throw new Error("Must not log");
    }
  });
  assert.equal(concurrentApplied, 0);
}
testScheduledDowngradeApplication()
  .then(() =>
    console.log(
      "Tariff change tests passed: prorated upgrades, email validation, scheduled downgrade application, stale rows and concurrency guard."
    )
  )
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
