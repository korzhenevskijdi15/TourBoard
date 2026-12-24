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
  const { buildReportStages, resolveReportAnalyticsLevel, REPORT_STAGE_ORDER } = require("../crm/extended-routes");
  assert.equal(
    resolveReportAnalyticsLevel({ name: "Агентство", analyticsLevel: "basic" }),
    "basic",
    "An explicit basic analytics setting must override the tariff name"
  );
  assert.equal(
    resolveReportAnalyticsLevel({ name: "Команда", analyticsLevel: "extended" }),
    "extended",
    "An explicit extended analytics setting must override the tariff name"
  );
  assert.equal(
    resolveReportAnalyticsLevel({ name: "Агентство", analyticsLevel: "unknown" }),
    "none",
    "An unknown explicit analytics level must not silently grant extended access"
  );
  assert.equal(
    resolveReportAnalyticsLevel({ name: "Агентство" }),
    "extended",
    "Legacy tariffs without analyticsLevel retain name-based compatibility"
  );
  assert.equal(resolveReportAnalyticsLevel({ name: "Старт" }), "none");
  const stages = buildReportStages([
    { stage: "new_lead", deals: 10, sales: 0 },
    { stage: "collection_sent", deals: 8, sales: 100000 },
    { stage: "discussion", deals: 6, sales: 200000 },
    { stage: "booking", deals: 4, sales: 800000 },
    { stage: "refused", deals: 2, sales: 50000 }
  ]);
  assert.deepEqual(
    stages.map((row) => row.stage),
    REPORT_STAGE_ORDER
  );
  assert.equal(stages.find((row) => row.stage === "collection_sent").conversion_from_previous, 80);
  assert.equal(stages.find((row) => row.stage === "discussion").conversion_from_previous, 75);
  assert.equal(stages.find((row) => row.stage === "booking").conversion_from_previous, 66.67);
  assert.equal(stages.find((row) => row.stage === "refused").conversion_from_previous, 20);
  assert.equal(stages.find((row) => row.stage === "payment").conversion_from_previous, 0);
  assert.equal(stages.find((row) => row.stage === "booking").sales, 800000);
  const { parseRubles, amountForInput, paymentPreview } = require("../public/crm-payment-preview");
  const finance = {
    customer: { netPaid: 10000000, balance: 14500025 },
    operator: { netPaid: 8000000, balance: 14000050 },
    operatorSettlement: { closed: false },
    paymentPermissions: {
      customer_to_agency: true,
      agency_to_operator: true,
      agency_to_customer: true,
      operator_to_agency: true
    }
  };
  const frozen = JSON.stringify(finance);
  assert.equal(parseRubles("145000.25"), 14500025);
  assert.equal(parseRubles("0,01"), 1);
  for (const amount of ["", "0", "-1", "1.001", "1e2", "999999999999999999999999"])
    assert.equal(parseRubles(amount), null);
  assert.equal(amountForInput(14500025), "145000.25");
  assert.equal(amountForInput(10), "0.10");
  assert.deepEqual(paymentPreview(finance, "customer_to_agency", 5000000).forecast, {
    netPaid: 15000000,
    balance: 9500025
  });
  const full = paymentPreview(finance, "customer_to_agency", null);
  assert.equal(full.shortcut, 14500025);
  assert.equal(full.forecast, null);
  assert.deepEqual(paymentPreview(finance, "customer_to_agency", full.shortcut).forecast, {
    netPaid: 24500025,
    balance: 0
  });
  assert.deepEqual(paymentPreview(finance, "customer_to_agency", 14500026).forecast, {
    netPaid: 24500026,
    balance: -1
  });
  assert.equal(paymentPreview(finance, "agency_to_operator", null).shortcut, 14000050);
  assert.deepEqual(paymentPreview(finance, "agency_to_customer", 100).forecast, {
    netPaid: 9999900,
    balance: 14500125
  });
  assert.equal(paymentPreview(finance, "agency_to_customer", null).shortcut, null);
  assert.equal(paymentPreview(finance, "operator_to_agency", null).shortcut, null);
  assert.match(paymentPreview(finance, "agency_to_customer", 10000001).error, /Возврат превышает/);
  const closed = { ...finance, operatorSettlement: { closed: true } };
  assert.equal(paymentPreview(closed, "agency_to_operator", 100).shortcut, null);
  assert.equal(paymentPreview(closed, "agency_to_operator", 100).forecast, null);
  const restricted = { ...finance, paymentPermissions: { customer_to_agency: true } };
  assert.equal(paymentPreview(restricted, "agency_to_operator", 100).shortcut, null);
  assert.equal(paymentPreview(restricted, "agency_to_operator", 100).forecast, null);
  const unknown = { ...finance, customer: { netPaid: 0, balance: null } };
  assert.equal(paymentPreview(unknown, "customer_to_agency", 100).shortcut, null);
  assert.deepEqual(paymentPreview(unknown, "customer_to_agency", 100).forecast, { netPaid: 100, balance: null });
  assert.equal(JSON.stringify(finance), frozen, "Preview must not mutate the actual financial amounts");
  console.log("CRM extended route helper tests passed.");
}

main();
