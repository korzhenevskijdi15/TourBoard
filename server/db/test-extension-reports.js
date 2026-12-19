"use strict";

// Отчёты расширения Chrome о сбоях парсеров на настоящем сервере: расширение присылает
// отчёт без входа, одинаковые сбои схлопываются, раздел «Сбои расширения» и отметка
// «Исправлено» доступны только Создателю, повтор сбоя снова открывает его.

const assert = require("node:assert/strict");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { parseParserReport } = require("../extension-reports");

const ADMIN_USERNAME = "parser-admin";
const ADMIN_PASSWORD = "parser-admin-password";
const EXTENSION_ORIGIN = "chrome-extension://pnhhakielfikginbamegicaednabcbmi";

function parsingChecks() {
  assert.equal(parseParserReport({ site: "evil.example", kind: "error" }), null, "unknown sites are rejected");
  assert.equal(
    parseParserReport({ site: "coral.ru", kind: "missing_fields", fields: ["password"] }),
    null,
    "unknown fields are rejected"
  );
  assert.equal(parseParserReport({ site: "coral.ru", kind: "something" }), null, "unknown kinds are rejected");
  assert.deepEqual(
    parseParserReport({
      site: "www.Coral.ru",
      parser: "coral",
      kind: "missing_fields",
      fields: ["room", "date", "room"],
      message: "ignored",
      version: "0.19.0",
      page: "/hotels/x?adults=2&children=1"
    }),
    {
      site: "coral.ru",
      parser: "coral",
      kind: "missing_fields",
      fields: ["date", "room"],
      message: "",
      version: "0.19.0",
      page: "/hotels/x"
    },
    "fields are sorted and deduplicated, the query string is dropped"
  );
}

async function signIn(baseUrl, username, password) {
  const client = session(baseUrl);
  await expectStatus(client, "POST", "/api/auth/login", 200, { username, password });
  return client;
}

// Так отчёт отправляет background.js расширения: со своим Origin и без cookie.
async function sendFromExtension(baseUrl, report) {
  const response = await fetch(baseUrl + "/api/extension/parser-reports", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: EXTENSION_ORIGIN },
    body: JSON.stringify(report)
  });
  return response.status;
}

const PEGAS_ERROR = {
  site: "pegast.ru",
  parser: "pegast",
  kind: "error",
  message: "Не удалось определить отель в выбранном предложении.",
  version: "0.19.0",
  page: "/search/tours"
};
const CORAL_MISSING = {
  site: "coral.ru",
  parser: "coral",
  kind: "missing_fields",
  fields: ["room"],
  version: "0.19.0"
};

async function runScenario(server) {
  const { baseUrl } = server;
  const guest = session(baseUrl);
  const creator = await signIn(baseUrl, await server.creatorLogin(), server.creatorPassword);

  const tariff = (
    await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
      name: "Сбои парсеров",
      userLimit: 5,
      analyticsLevel: "basic",
      periodPrices: { 1: 1000, 3: 3000, 6: 6000, 12: 12000 },
      availableTemplates: ["modern"]
    })
  ).json;
  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    companyName: "Parser Travel",
    username: ADMIN_USERNAME,
    password: ADMIN_PASSWORD,
    adminName: "Parser Admin",
    email: "parser-admin@example.com",
    tariffId: (tariff.tariff || tariff).id,
    trialPeriod: false,
    periodMonths: 1
  });
  const admin = await signIn(baseUrl, ADMIN_USERNAME, ADMIN_PASSWORD);

  // Приём отчётов: от расширения без входа, от вошедшего менеджера, мусор отклоняется.
  assert.equal(await sendFromExtension(baseUrl, PEGAS_ERROR), 201, "the extension sends a report without signing in");
  await expectStatus(admin, "POST", "/api/extension/parser-reports", 201, PEGAS_ERROR);
  await expectStatus(guest, "POST", "/api/extension/parser-reports", 201, CORAL_MISSING);
  await expectStatus(guest, "POST", "/api/extension/parser-reports", 400, { site: "example.com", kind: "error" });
  await expectStatus(guest, "POST", "/api/extension/parser-reports", 400, { site: "coral.ru", kind: "missing_fields" });

  // Раздел только для Создателя.
  for (const [client, status] of [
    [guest, 401],
    [admin, 403]
  ]) {
    await expectStatus(client, "GET", "/api/creator/parser-reports", status);
    await expectStatus(client, "POST", "/api/creator/parser-reports/any/resolve", status);
  }

  let reports = (await expectStatus(creator, "GET", "/api/creator/parser-reports", 200)).json.reports;
  assert.deepEqual(reports.map((item) => item.site).sort(), ["coral.ru", "pegast.ru"], "same failures collapse");
  const pegas = reports.find((item) => item.site === "pegast.ru");
  assert.equal(pegas.occurrences, 2);
  assert.equal(Number(pegas.organizations), 1, "only the signed-in report names an organization");
  assert.deepEqual(reports.find((item) => item.site === "coral.ru").fields, ["room"]);

  // «Исправлено» прячет сбой, повтор открывает его снова.
  await expectStatus(creator, "POST", "/api/creator/parser-reports/" + pegas.id + "/resolve", 200);
  await expectStatus(creator, "POST", "/api/creator/parser-reports/" + pegas.id + "/resolve", 404);
  reports = (await expectStatus(creator, "GET", "/api/creator/parser-reports", 200)).json.reports;
  assert.deepEqual(
    reports.map((item) => item.site),
    ["coral.ru"],
    "resolved failures are hidden by default"
  );
  const all = (await expectStatus(creator, "GET", "/api/creator/parser-reports?all=1", 200)).json.reports;
  assert.equal(all.length, 2, "resolved failures are listed on request");
  assert.equal(await sendFromExtension(baseUrl, PEGAS_ERROR), 201);
  reports = (await expectStatus(creator, "GET", "/api/creator/parser-reports", 200)).json.reports;
  const reopened = reports.find((item) => item.site === "pegast.ru");
  assert.ok(reopened && reopened.resolved_at === null, "a repeated failure reopens a resolved report");
  assert.equal(reopened.occurrences, 3);
}

async function main() {
  parsingChecks();
  const server = await startTestServer({ name: "extension_reports" });
  try {
    await runScenario(server);
  } catch (error) {
    if (server.output.length) console.error("Server output:\n" + server.output.join(""));
    throw error;
  } finally {
    await server.stop();
  }
  console.log(
    "Extension parser report tests passed: validation, collapsing, organizations, resolve and reopen, creator-only access."
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
