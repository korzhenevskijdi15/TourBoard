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
  assert.ok(page.includes('fetch("/api/orders/"+encodeURIComponent(result.id)+"/payment"'));
  assert.match(page, /payment\.paymentUrl/);
  assert.match(page, /location\.assign\(payment\.paymentUrl\)/);
  assert.match(page, /защищённая платёжная форма Т-Банка/i);
  console.log("Public order page tests passed: inline script syntax, tariff/email fields, idempotent order creation and T-Bank payment redirect.");
}

main();  assert.ok(page.includes('fetch("/api/orders/"+encodeURIComponent(result.id)+"/payment"'));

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
  assert.ok(page.includes('fetch("/api/orders/"+encodeURIComponent(result.id)+"/payment"'));
  assert.match(page, /payment\.paymentUrl/);
  assert.match(page, /location\.assign\(payment\.paymentUrl\)/);
  assert.match(page, /защищённая платёжная форма Т-Банка/i);
  console.log("Public order page tests passed: inline script syntax, tariff/email fields, idempotent order creation and T-Bank payment redirect.");
}

main();
