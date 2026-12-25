"use strict";
const assert = require("node:assert/strict");
const { Client } = require("pg");
const { startTestServer, session, expectStatus } = require("./server-harness");
const path = "/api/auth/onboarding";
const ADMIN = { username: "guide-admin", password: "guide-admin-password" };
const MANAGER = { username: "guide-manager", password: "guide-manager-password" };
const OLD = { username: "guide-existing", password: "guide-existing-password" };
async function login(baseUrl, account) {
  const request = session(baseUrl);
  await expectStatus(request, "POST", "/api/auth/login", 200, account);
  return request;
}
async function run(s) {
  const creator = await login(s.baseUrl, { username: await s.creatorLogin(), password: s.creatorPassword });
  assert.equal((await expectStatus(creator, "GET", path, 200)).json.step, "inactive");
  await expectStatus(session(s.baseUrl), "GET", path, 401);
  const tariff = (
    await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
      name: "Обучение",
      userLimit: 5,
      analyticsLevel: "basic",
      periodPrices: { 1: 1000, 3: 3000, 6: 6000, 12: 12000 },
      availableTemplates: ["modern"],
      crmEnabled: true
    })
  ).json;
  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    companyName: "Тестовое агентство",
    ...ADMIN,
    adminName: "Тестовый админ",
    email: "demo@example.com",
    tariffId: (tariff.tariff || tariff).id,
    trialPeriod: false,
    periodMonths: 1
  });
  const a = await login(s.baseUrl, ADMIN),
    a2 = await login(s.baseUrl, ADMIN);
  await expectStatus(a, "POST", "/api/managers", [200, 201], { ...MANAGER, name: "Менеджер" });
  await expectStatus(a, "POST", "/api/managers", [200, 201], { ...OLD, name: "Существующий менеджер" });
  const m = await login(s.baseUrl, MANAGER);
  assert.equal((await expectStatus(a, "GET", path, 200)).json.step, "new");
  const starts = await Promise.all([
    expectStatus(a, "POST", path, 200, { action: "start" }),
    expectStatus(a2, "POST", path, 200, { action: "start" })
  ]);
  const runId = starts[0].json.runId;
  assert.equal(starts[1].json.runId, runId);
  assert.equal(starts[0].json.step, "choose");
  const act = async (request, action, id = runId, extra = {}) =>
    (await expectStatus(request, "POST", path, 200, { action, runId: id, ...extra })).json;
  assert.equal((await act(a, "extension")).mode, "extension");
  assert.equal((await expectStatus(a2, "GET", path, 200)).json.step, "collect");
  await expectStatus(m, "POST", path, 409, { action: "skip", runId });
  assert.equal((await expectStatus(m, "GET", path, 200)).json.step, "new");
  const ms = await act(m, "start", null);
  assert.notEqual(ms.runId, runId);
  await expectStatus(m, "POST", path, 409, { action: "skip", runId });
  assert.equal((await act(m, "manual", ms.runId)).mode, "manual");
  const makeCollection = async (request, name) => {
    const client = (await expectStatus(request, "POST", "/api/clients", [200, 201], { name, phone: "+79000000000" }))
      .json;
    return (
      await expectStatus(request, "POST", "/api/collections", 201, {
        title: "Демонстрационная подборка",
        clientId: (client.client || client).id,
        template: "modern",
        offers: [{ hotel: "Демо", price: "10000", currency: "RUB" }]
      })
    ).json.id;
  };
  const id = await makeCollection(m, "Менеджер клиент");
  // An administrator must not learn using a different manager's collection, even though the admin can view it.
  assert.equal((await act(a, "sync", runId, { collectionId: id })).step, "collect");
  const own = await makeCollection(a, "Админ клиент");
  const linked = await act(a, "sync", runId, { collectionId: own });
  assert.equal(linked.step, "share");
  assert.equal(linked.collectionId, own);
  assert.equal((await act(a, "complete", runId, { collectionId: own })).step, "share");
  await expectStatus(a, "POST", "/api/collections/" + own + "/shares", 201, { source: "telegram" });
  assert.equal((await act(a2, "sync")).step, "stats");
  assert.equal((await act(a, "complete", runId, { collectionId: id })).step, "stats");
  assert.equal((await act(a, "complete", runId, { collectionId: own })).step, "done");
  assert.equal((await act(a2, "start")).step, "done");
  assert.equal((await act(m, "skip", ms.runId)).step, "skipped");
  assert.equal((await act(m, "start", ms.runId)).step, "skipped");
  // Another device/session cannot restart the same account. Another new account is independent.
  const m2 = await login(s.baseUrl, MANAGER);
  assert.equal((await expectStatus(m2, "GET", path, 200)).json.step, "skipped");
  // Move the migration cutoff after an account's creation to exercise the pre-release gate.
  const old = await login(s.baseUrl, OLD);
  const db = new Client({ connectionString: s.dbUrl });
  await db.connect();
  try {
    await db.query(
      "UPDATE schema_migrations SET applied_at=NOW()+INTERVAL '1 minute' WHERE version='036_first_run_onboarding.sql'"
    );
    assert.equal((await expectStatus(old, "GET", path, 200)).json.step, "inactive");
    assert.equal((await act(old, "start", null)).step, "inactive");
    const result = await db.query("SELECT COUNT(*)::int AS n FROM first_run_onboarding");
    assert.equal(result.rows[0].n, 2);
  } finally {
    await db.end();
  }
}
(async () => {
  const s = await startTestServer({ name: "first_run" });
  try {
    await run(s);
    console.log(
      "First run onboarding: independent users, durable terminal state, real collection and share, scoped progression OK"
    );
  } finally {
    await s.stop();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
