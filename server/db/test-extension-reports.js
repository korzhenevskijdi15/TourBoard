"use strict";
// Отчёты расширения о сбоях парсеров: проверка входных данных, схлопывание повторов,
// отметка «Исправлено», доступ к разделу только у Создателя.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const { compactSource } = require("./source-text");
const { PostgresStore } = require("./postgres-store");
const {
  parseParserReport,
  recordParserReport,
  listParserReports,
  resolveParserReport
} = require("../extension-reports");

function staticChecks() {
  const root = path.join(__dirname, "..");
  const client = compactSource(path.join(root, "public/cabinet.js"));
  const server = compactSource(path.join(root, "routes/extension-reports.js"));
  const creatorStart = client.indexOf('}else if(currentUser.role==="creator"){');
  const adminBranch = client.slice(client.indexOf('if(currentUser.role==="admin"){'), creatorStart);
  const creatorBranch = client.slice(creatorStart, client.indexOf("}else{", creatorStart));
  const managerBranch = client.slice(
    client.indexOf("}else{", creatorStart),
    client.indexOf('$("passwordChangeSettings")')
  );
  assert.match(adminBranch, /parserReportsTab[\s\S]*?display="none"/, "Admin must not see the parser reports tab");
  assert.match(creatorBranch, /parserReportsTab"\)\.style\.display=""/, "Creator must see the parser reports tab");
  assert.match(managerBranch, /"parserReportsTab"/, "Manager must not see the parser reports tab");
  assert.match(
    client,
    /id==="parserReportsPanel"&&currentUser\.role!=="creator"/,
    "Tab activation must reject non-creator roles"
  );
  for (const route of ['u.pathname==="/api/creator/parser-reports"', "parser-reports\\/[^/]+\\/resolve"]) {
    const at = server.indexOf(route);
    assert.ok(at > 0, "Route must exist: " + route);
    assert.match(
      server.slice(at, at + 300),
      /user\.role!=="creator"/,
      "Parser reports API must be creator-only: " + route
    );
  }
}

function parsingChecks() {
  assert.equal(parseParserReport({ site: "evil.example", kind: "error" }), null, "Unknown sites are rejected");
  assert.equal(
    parseParserReport({ site: "coral.ru", kind: "missing_fields", fields: ["password"] }),
    null,
    "Unknown fields are rejected"
  );
  assert.equal(parseParserReport({ site: "coral.ru", kind: "something" }), null, "Unknown kinds are rejected");
  const report = parseParserReport({
    site: "www.Coral.ru",
    parser: "coral",
    kind: "missing_fields",
    fields: ["room", "date", "room"],
    message: "ignored",
    version: "0.19.0",
    page: "/hotels/x?adults=2&children=1"
  });
  assert.deepEqual(report, {
    site: "coral.ru",
    parser: "coral",
    kind: "missing_fields",
    fields: ["date", "room"],
    message: "",
    version: "0.19.0",
    page: "/hotels/x"
  });
}

async function main() {
  staticChecks();
  parsingChecks();
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "DATABASE_URL must point to a disposable test database");
  const root = __dirname;
  const schemaSql = fs.readFileSync(path.join(root, "schema.sql"), "utf8");
  const migrations = fs
    .readdirSync(path.join(root, "migrations"))
    .filter((name) => /^\d{3}_.+\.sql$/.test(name))
    .sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(root, "migrations", name), "utf8") }));
  const store = new PostgresStore(connectionString);
  const pool = new Pool({ connectionString, max: 2 });
  try {
    await pool.query(schemaSql);
    await pool.query("INSERT INTO app_state(id,payload) VALUES('legacy',$1::jsonb) ON CONFLICT(id) DO NOTHING", [
      JSON.stringify({ organizations: {}, users: {}, clients: {}, collections: {} })
    ]);
    await store.initialize(schemaSql, migrations);
    await pool.query("DELETE FROM extension_parser_reports");

    const first = await recordParserReport(
      pool,
      {
        site: "pegast.ru",
        parser: "pegast",
        kind: "error",
        message: "Не удалось определить отель",
        version: "0.19.0",
        page: "/search"
      },
      "org-a"
    );
    const again = await recordParserReport(
      pool,
      {
        site: "pegast.ru",
        parser: "pegast",
        kind: "error",
        message: "Не удалось определить отель",
        version: "0.19.0",
        page: "/search/tours"
      },
      "org-b"
    );
    await recordParserReport(
      pool,
      { site: "pegast.ru", parser: "pegast", kind: "error", message: "Не удалось определить отель", version: "0.19.0" },
      "org-a"
    );
    assert.equal(again.id, first.id, "The same failure is collapsed into one row");
    await recordParserReport(
      pool,
      { site: "coral.ru", parser: "coral", kind: "missing_fields", fields: ["room"], version: "0.19.0" },
      null
    );
    assert.equal(await recordParserReport(pool, { site: "example.com", kind: "error" }), null);

    let list = await listParserReports(pool);
    assert.equal(list.length, 2);
    const pegas = list.find((item) => item.site === "pegast.ru");
    assert.equal(pegas.occurrences, 3);
    assert.equal(Number(pegas.organizations), 2, "Distinct organizations are counted once");
    assert.equal(pegas.last_page, "", "The latest page is stored");

    assert.equal(await resolveParserReport(pool, pegas.id), true);
    assert.equal(await resolveParserReport(pool, pegas.id), false, "Already resolved");
    list = await listParserReports(pool);
    assert.deepEqual(
      list.map((item) => item.site),
      ["coral.ru"],
      "Resolved reports are hidden by default"
    );
    assert.equal((await listParserReports(pool, { includeResolved: true })).length, 2);

    await recordParserReport(
      pool,
      { site: "pegast.ru", parser: "pegast", kind: "error", message: "Не удалось определить отель", version: "0.19.0" },
      "org-c"
    );
    list = await listParserReports(pool);
    assert.ok(
      list.some((item) => item.site === "pegast.ru" && item.resolved_at === null),
      "A repeated failure reopens a resolved report"
    );
    console.log(
      "Extension parser report tests passed: validation, collapsing, organizations, resolve and reopen, creator-only access."
    );
  } finally {
    await pool.end();
    await store.close?.();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
