"use strict";
const assert = require("node:assert/strict");
const { normalizeRenewalPeriod, renewalPrice, renewalIdempotencyKey, priceChangeNotice } = require("../auto-renewal");
const { createOrderSnapshot } = require("../order-service");

assert.equal(normalizeRenewalPeriod("3"), 3);
for (const invalid of [0, 2, 4, 13, "x"]) assert.throws(() => normalizeRenewalPeriod(invalid), /период 1, 3, 6 или 12/);
assert.equal(renewalPrice({ "1": 1490, "3": 3990, "6": 7490, "12": 13990 }, 3), 3990);
assert.throws(() => renewalPrice({ "1": 1490 }, 3), /не задана положительная стоимость/);
assert.equal(renewalIdempotencyKey("org-1", "2027-01-01T00:00:00.000Z"), "auto-renew:org-1:2027-01-01T00:00:00.000Z");
assert.throws(() => renewalIdempotencyKey("", "not-a-date"), /не хватает организации/);
const unchanged = priceChangeNotice("Старт 0.2", 3, 3990, 3990);
assert.equal(unchanged, null);
const changed = priceChangeNotice("Старт 0.2", 3, 3990, 4290);
assert.equal(changed.payload.previousPrice, 3990);
assert.equal(changed.payload.currentPrice, 4290);
assert.match(changed.body, /3990.00 ₽, теперь 4290.00 ₽/);
const snapshot = createOrderSnapshot(
  {
    id: "tariff-1",
    name: "Старт 0.2",
    monthlyPrice: 1490,
    periodPrices: { "1": 1490, "3": 4290, "6": 7490, "12": 13990 },
    userLimit: 2,
    availableTemplates: [],
    analyticsLevel: "basic"
  },
  3,
  "2026-12-01T00:00:00.000Z"
);
assert.equal(snapshot.amount, 4290);
assert.equal(snapshot.periodMonths, 3);
console.log(
  "Auto-renewal tests passed: allowed periods, current period price, idempotency key, price-change notice and immutable renewal snapshot."
);
