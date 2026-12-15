"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function main() {
  const page = fs.readFileSync(require("node:path").join(__dirname, "../public/tariff-request.html"), "utf8");
  const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  assert.equal(scripts.length, 1, "Order page should contain one inline script");
  assert.doesNotThrow(() => new vm.Script(scripts[0][1]), "Order page script must be valid JavaScript");
  assert.ok(page.includes('name="email" type="email"'));
  assert.ok(page.includes('name="tariffId"'));
  assert.ok(page.includes('name="periodMonths"'));
  assert.ok(page.includes("periodPrices"));
  assert.ok(page.includes('fetch("/api/public/tariffs"'));
  assert.ok(page.includes('fetch("/api/orders"'));
  assert.ok(page.includes("Idempotency-Key"));
  assert.ok(page.includes('fetch("/api/orders/"+encodeURIComponent(result.id)+"/payment"'));
  assert.ok(page.includes("payment.paymentUrl"));
  assert.ok(page.includes("location.assign(payment.paymentUrl)"));
  assert.ok(page.includes("защищённую платёжную форму Т-Банка"));
  console.log(
    "Public order page tests passed: inline script syntax, tariff/email fields, idempotent order creation and T-Bank payment redirect."
  );
}

main();
