"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function main() {
  const page = fs.readFileSync(require("node:path").join(__dirname, "../public/tariff-request.html"), "utf8");
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1, "Order page should contain one inline script");
  assert.doesNotThrow(() => new vm.Script(scripts[0][1]), "Order page script must be valid JavaScript");
  assert.match(page, /name="email" type="email"/);
  assert.match(page, /name="tariffId"/);
  assert.match(page, /name="periodMonths"/);
  assert.match(page, /periodPrices/);
  assert.match(page, /fetch\("\/api\/public\/tariffs"/);
  assert.match(page, /fetch\("\/api\/orders"/);
  assert.match(page, /Idempotency-Key/);
  assert.match(page, /result\.status/);
  assert.match(page, /после проверки и подтверждения оплаты Создателем TourBoard автоматически создаст организацию и администратора/i);
  assert.match(page, /Ожидает оплаты/);
  console.log("Public order page tests passed: inline script syntax, tariff/email fields, public tariff loading, idempotent order creation, and manual-confirmation messaging.");
}

main();
