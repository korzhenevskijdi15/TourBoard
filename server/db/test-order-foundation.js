"use strict";

const assert = require("node:assert/strict");
const {
  normalizeOrderEmail,
  normalizeIdempotencyKey,
  createOrderSnapshot,
  serializeOrder
} = require("../order-service");

function main() {
  assert.equal(normalizeOrderEmail("  Buyer@Example.COM "), "buyer@example.com");
  assert.throws(() => normalizeOrderEmail("not-an-email"), /корректный Email/);
  assert.throws(() => normalizeIdempotencyKey("short"), /Idempotency-Key/);
  assert.equal(normalizeIdempotencyKey("order-request-00000001"), "order-request-00000001");

  const tariff = {
    id: "tariff_demo",
    name: "Старт 0.2",
    monthlyPrice: 1490,
    periodPrices: { "1": 1490, "3": 3990, "6": 7490, "12": 13990 },
    userLimit: 2,
    availableTemplates: ["modern", "travel"],
    analyticsLevel: "basic"
  };
  const snapshot = createOrderSnapshot(tariff, 1, "2026-12-01T10:00:00.000Z");
  assert.deepEqual(snapshot, {
    schemaVersion: 2,
    tariffId: "tariff_demo",
    tariffName: "Старт 0.2",
    periodPrices: { "1": 1490, "3": 3990, "6": 7490, "12": 13990 },
    amount: 1490,
    periodMonths: 1,
    paymentType: "one_time",
    userLimit: 2,
    availableTemplates: ["modern", "travel"],
    analyticsLevel: "basic",
    snapshotAt: "2026-12-01T10:00:00.000Z"
  });
  tariff.name = "Изменённый тариф";
  tariff.monthlyPrice = 1990;
  tariff.availableTemplates.push("simple");
  assert.equal(snapshot.tariffName, "Старт 0.2", "An order snapshot must not change with the tariff");
  assert.equal(snapshot.amount, 1490);
  assert.equal(snapshot.periodMonths, 1);
  assert.equal(snapshot.periodPrices["12"], 13990);
  assert.equal(createOrderSnapshot(tariff, 3).amount, 3990);
  assert.equal(createOrderSnapshot(tariff, 6).amount, 7490);
  assert.equal(createOrderSnapshot(tariff, 12).amount, 13990);
  assert.throws(() => createOrderSnapshot(tariff, 2), /период 1, 3, 6 или 12/);
  assert.throws(
    () => createOrderSnapshot({ ...tariff, periodPrices: { "1": 1490 } }, 3),
    /не задана положительная стоимость/
  );
  assert.deepEqual(snapshot.availableTemplates, ["modern", "travel"]);
  assert.throws(
    () => createOrderSnapshot({ ...tariff, periodPrices: { "1": 0 } }),
    /не задана положительная стоимость/
  );

  const row = {
    id: "order_demo",
    status: "pending",
    amount: "1490.00",
    period_months: 1,
    payment_type: "one_time",
    snapshot,
    created_at: "2026-12-01T10:00:00.000Z"
  };
  assert.deepEqual(serializeOrder(row), {
    id: "order_demo",
    status: "pending",
    amount: 1490,
    periodMonths: 1,
    paymentType: "one_time",
    snapshot,
    createdAt: "2026-12-01T10:00:00.000Z"
  });

  console.log(
    "Order foundation tests passed: email normalization, idempotency key validation, multi-period snapshot immutability, and response serialization."
  );
}

main();
