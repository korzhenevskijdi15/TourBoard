"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { compactCode } = require("./source-text");

function main() {
  const page = fs.readFileSync(require("node:path").join(__dirname, "../public/tariff-request.html"), "utf8");
  assert.match(page, /<script src="\/tariff-request\.js"><\/script>/, "The page loads its script");
  const source = fs.readFileSync(require("node:path").join(__dirname, "../public/tariff-request.js"), "utf8");
  assert.doesNotThrow(() => new vm.Script(source), "Order page script must be valid JavaScript");
  const script = compactCode(source);
  assert.match(page, /name="email"\s+type="email"/);
  assert.ok(page.includes('name="tariffId"'));
  assert.ok(page.includes('name="periodMonths"'));
  assert.ok(script.includes("periodPrices"));
  assert.ok(script.includes('fetch("/api/public/tariffs"'));
  assert.ok(script.includes('fetch("/api/orders"'));
  assert.ok(script.includes("Idempotency-Key"));
  assert.ok(script.includes('fetch("/api/orders/"+encodeURIComponent(result.id)+"/payment"'));
  assert.ok(script.includes("payment.paymentUrl"));
  assert.ok(script.includes("location.assign(payment.paymentUrl)"));
  assert.ok(script.includes("защищённую платёжную форму Т-Банка"));
  console.log(
    "Public order page tests passed: inline script syntax, tariff/email fields, idempotent order creation and T-Bank payment redirect."
  );
}

main();
