"use strict";

const assert = require("node:assert/strict");
const { cleanDraft } = require("../crm/extended-routes");

function main() {
  const cleaned = cleanDraft({
    name: "Иван",
    password: "must-not-persist",
    accessToken: "must-not-persist",
    passportNumber: "must-not-persist",
    paymentDetails: { cardNumber: "must-not-persist", amount: 1000 },
    nested: [{ email: "client@example.test", token: "secret" }],
    note: "обычный комментарий"
  });
  assert.equal(cleaned.name, "Иван");
  assert.equal(cleaned.password, undefined);
  assert.equal(cleaned.accessToken, undefined);
  assert.equal(cleaned.passportNumber, undefined);
  assert.equal(cleaned.paymentDetails, undefined);
  assert.equal(cleaned.nested[0].email, "client@example.test");
  assert.equal(cleaned.nested[0].token, undefined);
  assert.equal(cleaned.note, "обычный комментарий");
  assert.equal(cleanDraft("x".repeat(12000)).length, 10000);
  assert.equal(cleanDraft({ deep: { deeper: { value: true } } }).deep.deeper.value, true);
  console.log("CRM extended route helper tests passed.");
}

main();
