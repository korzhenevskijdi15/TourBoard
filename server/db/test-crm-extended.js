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
  console.log("CRM extended route helper tests passed.");
}

main();
