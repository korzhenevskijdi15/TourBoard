"use strict";

const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { captureFinancialSnapshots, listFinancialSnapshots } = require("../crm/financial-snapshots");
const { createCrmExtendedHandler } = require("../crm/extended-routes");
const { createCrmHandler } = require("../crm/routes");

async function main() {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "DATABASE_URL must point to a disposable migrated test database");
  const pool = new Pool({ connectionString, max: 2 });
  const suffix = String(process.pid) + "-" + Date.now();
  const organizationId = "ci-crm-snapshot-org-" + suffix;
  const managerId = "ci-crm-snapshot-manager-" + suffix;
  const clientId = "ci-crm-snapshot-client-" + suffix;
  const extensionClientId = "client_extension_" + suffix;
  const bookingDealId = "ci-crm-snapshot-booking-" + suffix;
  const refusedDealId = "ci-crm-snapshot-refused-" + suffix;
  const customerPlanId = "ci-crm-snapshot-customer-plan-" + suffix;
  const operatorPlanId = "ci-crm-snapshot-operator-plan-" + suffix;
  const retentionPlanId = "ci-crm-snapshot-retention-plan-" + suffix;
  const customerPaymentId = "ci-crm-snapshot-customer-payment-" + suffix;
  const operatorPaymentId = "ci-crm-snapshot-operator-payment-" + suffix;
  const refundPaymentId = "ci-crm-snapshot-refund-payment-" + suffix;
  try {
    await pool.query("INSERT INTO organizations(id,admin_id,payload) VALUES($1,$2,$3::jsonb)", [
      organizationId,
      managerId,
      JSON.stringify({ timeZone: "Europe/Moscow" })
    ]);
    await pool.query("INSERT INTO users(id,organization_id,role,payload) VALUES($1,$2,'manager',$3::jsonb)", [
      managerId,
      organizationId,
      JSON.stringify({ name: "Snapshot manager" })
    ]);
    await pool.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
      clientId,
      organizationId,
      JSON.stringify({ name: "Snapshot client" })
    ]);
    await pool.query(
      "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,sale_amount,retention_amount) VALUES($1,$2,$3,$4,'booking',1000000,NULL)",
      [bookingDealId, organizationId, clientId, managerId]
    );
    await pool.query(
      "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,sale_amount,retention_amount) VALUES($1,$2,$3,$4,'refused',500000,100000)",
      [refusedDealId, organizationId, clientId, managerId]
    );
    await pool.query(
      "INSERT INTO crm_payment_plans(id,organization_id,deal_id,direction,amount,due_at) VALUES" +
        "($1,$2,$3,'customer_to_agency',1000000,NOW())," +
        "($4,$2,$3,'agency_to_operator',700000,NOW())," +
        "($5,$2,$6,'customer_to_agency',100000,NOW())",
      [customerPlanId, organizationId, bookingDealId, operatorPlanId, retentionPlanId, refusedDealId]
    );
    await pool.query(
      "INSERT INTO crm_payments(id,organization_id,deal_id,plan_id,direction,amount,paid_at) VALUES" +
        "($1,$2,$3,$4,'customer_to_agency',400000,NOW())," +
        "($5,$2,$3,$6,'agency_to_operator',200000,NOW())," +
        "($7,$2,$8,$9,'customer_to_agency',150000,NOW())",
      [
        customerPaymentId,
        organizationId,
        bookingDealId,
        customerPlanId,
        operatorPaymentId,
        operatorPlanId,
        refundPaymentId,
        refusedDealId,
        retentionPlanId
      ]
    );

    const firstCaptureAt = new Date("2026-03-01T22:30:00.000Z");
    const firstCapture = await captureFinancialSnapshots(pool, firstCaptureAt);
    assert.equal(
      firstCapture.rows.filter((row) => row.organization_id === organizationId).length,
      2,
      "One organization and one manager snapshot should be inserted for the test organization"
    );
    const organizationHistory = await listFinancialSnapshots(pool, {
      organizationId,
      scopeType: "organization",
      managerId: null,
      from: "2026-03-02",
      to: "2026-03-02"
    });
    const managerHistory = await listFinancialSnapshots(pool, {
      organizationId,
      scopeType: "manager",
      managerId,
      from: "2026-03-02",
      to: "2026-03-02"
    });
    assert.equal(organizationHistory.length, 1);
    assert.equal(managerHistory.length, 1);
    assert.equal(organizationHistory[0].date, "2026-03-02", "Snapshot date must use the organization's time zone");
    for (const snapshot of [organizationHistory[0], managerHistory[0]]) {
      assert.equal(snapshot.customer_debt, 600000, "Customer debt is target less net receipts");
      assert.equal(snapshot.operator_balance, 500000, "Operator balance is planned settlement less net payments");
      assert.equal(snapshot.customer_refund_due, 50000, "Refund due is net receipts above the retention amount");
      assert.equal(snapshot.customer_debt_deals, 1);
      if (snapshot === managerHistory[0]) assert.equal(snapshot.manager_name, "Snapshot manager");
      assert.equal(snapshot.operator_debt_deals, 1);
      assert.equal(snapshot.refund_due_deals, 1);
    }

    await pool.query("UPDATE crm_payments SET amount=900000 WHERE id=$1", [customerPaymentId]);
    const repeatedCapture = await captureFinancialSnapshots(pool, firstCaptureAt);
    assert.equal(
      repeatedCapture.inserted,
      0,
      "A second run on the same local date must not overwrite the daily snapshot"
    );
    const afterRepeat = await listFinancialSnapshots(pool, {
      organizationId,
      scopeType: "organization",
      managerId: null,
      from: "2026-03-02",
      to: "2026-03-02"
    });
    assert.equal(afterRepeat[0].customer_debt, 600000, "The first daily snapshot is immutable");

    const secondCapture = await captureFinancialSnapshots(pool, new Date("2026-03-02T22:30:00.000Z"));
    assert.equal(
      secondCapture.rows.filter((row) => row.organization_id === organizationId).length,
      2,
      "The next local date should produce a fresh organization and manager snapshot"
    );
    const history = await listFinancialSnapshots(pool, {
      organizationId,
      scopeType: "organization",
      managerId: null,
      from: "2026-03-02",
      to: "2026-03-03"
    });
    assert.equal(history.length, 2);
    assert.deepEqual(
      history.map((row) => row.date),
      ["2026-03-02", "2026-03-03"]
    );
    assert.equal(history[1].customer_debt, 100000, "The next daily snapshot must reflect changed receipts");
    assert.equal(history[1].customer_refund_due, 50000);

    const state = {
      organizations: { [organizationId]: { tariffId: "ci-crm-extended" } },
      tariffs: { "ci-crm-extended": { name: "Агентство", analyticsLevel: "extended" } },
      users: { [managerId]: { id: managerId, role: "manager", adminId: organizationId } },
      clients: {}
    };
    // This is the exact relational representation produced when the legacy
    // /api/clients endpoint (used by the extension) persists db.clients.
    await pool.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
      extensionClientId,
      organizationId,
      JSON.stringify({
        id: extensionClientId,
        adminId: organizationId,
        organizationId,
        name: "Client created in browser extension",
        phone: "+79990001122",
        email: "extension-client@example.test",
        createdBy: managerId,
        createdAt: new Date().toISOString()
      })
    ]);
    let requestBody = {};
    const crmHandler = createCrmHandler({
      pool,
      read: () => state,
      write: async (next) => {
        Object.assign(state, next);
      },
      requireCrmUser: () => ({
        organizationId,
        user: { id: managerId, role: "manager" },
        access: { mode: "full" }
      }),
      send: (response, statusCode, payload) => {
        response.statusCode = statusCode;
        response.payload = payload;
        return true;
      },
      body: async () => requestBody
    });
    const clientsResponse = {};
    await crmHandler({ method: "GET" }, clientsResponse, new URL("http://localhost/api/crm/clients"));
    assert.equal(clientsResponse.statusCode, 200);
    const extensionClient = clientsResponse.payload.items.find((item) => item.id === extensionClientId);
    assert.ok(extensionClient, "A client created through the browser extension must appear in CRM");
    assert.equal(extensionClient.name, "Client created in browser extension");
    assert.equal(extensionClient.profile, null, "Legacy extension clients remain valid without a CRM profile");

    requestBody = { clientId: extensionClientId, destination: "Турция", source: "browser_extension" };
    const dealResponse = {};
    await crmHandler({ method: "POST" }, dealResponse, new URL("http://localhost/api/crm/deals"));
    assert.equal(
      dealResponse.statusCode,
      201,
      "A client created through the extension must be eligible for CRM deal creation"
    );
    assert.equal(dealResponse.payload.clientId, extensionClientId);

    requestBody = {
      name: "Client created in CRM",
      phone: "+79990002233",
      email: "crm-client@example.test",
      source: "crm"
    };
    const crmClientResponse = {};
    await crmHandler({ method: "POST" }, crmClientResponse, new URL("http://localhost/api/crm/clients"));
    assert.equal(crmClientResponse.statusCode, 201);
    assert.ok(
      state.clients[crmClientResponse.payload.id],
      "CRM-created clients must be mirrored into the legacy registry used by extension and collections"
    );
    assert.equal(state.clients[crmClientResponse.payload.id].adminId, organizationId);

    const handler = createCrmExtendedHandler({
      pool,
      read: () => state,
      write: async () => {},
      requireCrmUser: () => ({
        organizationId,
        user: { id: managerId, role: "manager" },
        access: { mode: "full" }
      }),
      send: (response, statusCode, payload) => {
        response.statusCode = statusCode;
        response.payload = payload;
        return true;
      },
      body: async () => ({})
    });
    const response = {};
    const handled = await handler(
      { method: "GET" },
      response,
      new URL("http://localhost/api/crm/reports/summary?from=2026-03-02&to=2026-03-03")
    );
    assert.equal(handled, true);
    assert.equal(response.statusCode, 200);
    assert.equal(response.payload.scope, "own");
    assert.equal(response.payload.financialHistory.length, 2);
    assert.equal(response.payload.financialHistory[0].customer_debt, 600000);
    assert.equal(response.payload.financialHistory[1].customer_debt, 100000);
    assert.equal(
      Number(response.payload.finance.customer_debt),
      100000,
      "The report must show the current customer debt after the later partial-payment update"
    );
    assert.equal(
      Number(response.payload.finance.operator_balance),
      500000,
      "The report must subtract net operator payments from the active settlement plan"
    );
    assert.equal(
      Number(response.payload.finance.customer_refund_due),
      50000,
      "The report must show overpayment above the retention amount as a customer refund due"
    );
    assert.equal(
      Number(response.payload.finance.unresolved_refusals),
      1,
      "A refused deal without a closed operator settlement must remain unresolved"
    );

    await pool.query("INSERT INTO crm_settings(id,organization_id,managers_can_view_all_deals) VALUES($1,$2,TRUE)", [
      "ci-crm-report-settings-" + suffix,
      organizationId
    ]);
    const organizationResponse = {};
    const organizationHandled = await handler(
      { method: "GET" },
      organizationResponse,
      new URL("http://localhost/api/crm/reports/summary?from=2026-03-02&to=2026-03-03")
    );
    assert.equal(organizationHandled, true);
    assert.equal(organizationResponse.statusCode, 200);
    assert.equal(
      organizationResponse.payload.scope,
      "organization",
      "Managers granted access to all deals must receive organization-wide report scope"
    );
    assert.equal(
      organizationResponse.payload.financialHistory.length,
      2,
      "Organization-wide manager reports must use organization snapshots, not manager-only snapshots"
    );

    await testFirstResponse(pool, suffix);

    console.log(
      "CRM financial snapshot integration tests passed: PostgreSQL balances, organization time zone, organization/manager scopes, daily idempotency, history, tariff entitlements and reports API."
    );
  } finally {
    await pool.query("DELETE FROM organizations WHERE id=$1", [organizationId]).catch(() => {});
    await pool.query("DELETE FROM clients WHERE id=$1", [clientId]).catch(() => {});
    await pool.query("DELETE FROM users WHERE id=$1", [managerId]).catch(() => {});
    await pool.end();
  }
}

async function testFirstResponse(pool, suffix) {
  const org = "ci-response-org-" + suffix,
    otherOrg = "ci-response-other-org-" + suffix;
  const admin = "ci-response-admin-" + suffix,
    manager = "ci-response-manager-" + suffix,
    otherManager = "ci-response-second-" + suffix,
    foreignAdmin = "ci-response-foreign-" + suffix;
  const client = "ci-response-client-" + suffix,
    otherClient = "ci-response-foreign-client-" + suffix;
  const deal = (name) => "ci-response-" + suffix + "-" + name;
  const at = "2025-01-02T21:00:00.001234Z"; // Jan 3 in Moscow
  let actor = { id: admin, role: "admin" },
    authOrg = org,
    mode = "full",
    requestBody = {};
  const state = {
    organizations: {
      [org]: { tariffId: "tracked", timeZone: "Europe/Moscow" },
      [otherOrg]: { tariffId: "tracked", timeZone: "Europe/Moscow" }
    },
    tariffs: { tracked: { name: "Команда", analyticsLevel: "basic" } }
  };
  const handler = createCrmHandler({
    pool,
    read: () => state,
    write: async () => {},
    requireCrmUser: (_req, res, options = {}) => {
      if (mode === "read_only" && options.write) {
        res.statusCode = 403;
        return null;
      }
      return { organizationId: authOrg, user: actor, access: { mode } };
    },
    send: (res, statusCode, payload) => {
      res.statusCode = statusCode;
      res.payload = payload;
      return true;
    },
    body: async () => requestBody
  });
  const call = async (method, path, input = {}) => {
    requestBody = input;
    const res = {};
    await handler({ method }, res, new URL("http://localhost/api/crm" + path));
    return res;
  };
  const create = async (
    name,
    {
      managerId = manager,
      stage = "new_lead",
      createdAt = at,
      tracked = true,
      organizationId = org,
      clientId = client
    } = {}
  ) => {
    await pool.query(
      "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,created_at,destination,response_tracking_enabled) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      [deal(name), organizationId, clientId, managerId, stage, createdAt, name, tracked]
    );
  };
  const tasks = async (name, dealName, type = "call", assigneeId = manager) => {
    await pool.query(
      "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,text,type) VALUES($1,$2,$3,$4,$5,'Тестовый контакт',$6)",
      [deal(name), org, dealName ? deal(dealName) : null, client, assigneeId, type]
    );
  };
  const patch = (name, input) => call("PATCH", "/tasks/" + deal(name), input);
  const mark = (name, input = { confirmed: true }) => call("POST", "/deals/" + deal(name) + "/first-response", input);
  const detail = (name) => call("GET", "/deals/" + deal(name));
  const report = async (extra = "") => {
    const r = await call("GET", "/reports/summary?from=2025-01-03&to=2025-01-03" + extra);
    assert.equal(r.statusCode, 200);
    return r.payload.responseTracking;
  };
  try {
    await pool.query("INSERT INTO organizations(id,admin_id,payload) VALUES($1,$2,'{}'),($3,$4,'{}')", [
      org,
      admin,
      otherOrg,
      foreignAdmin
    ]);
    await pool.query(
      `INSERT INTO users(id,organization_id,role,payload) VALUES($1,$2,'admin','{}'),($3,$2,'manager','{"name":"A"}'),($4,$2,'manager','{"name":"B"}'),($5,$6,'admin','{}')`,
      [admin, org, manager, otherManager, foreignAdmin, otherOrg]
    );
    await pool.query(
      `INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,'{"name":"Demo A"}'),($3,$4,'{"name":"Demo B"}')`,
      [client, org, otherClient, otherOrg]
    );
    await create("direct");
    await create("call");
    await create("missed");
    await create("free-text");
    await create("closed", { stage: "refused" });
    await create("old", { tracked: false });
    await create("outside", { createdAt: "2025-01-02T20:59:59Z" });
    await create("other-manager", { managerId: otherManager });
    await create("foreign", { organizationId: otherOrg, clientId: otherClient, managerId: null });
    for (let i = 0; i < 23; i++) await create("unmarked-" + String(i).padStart(2, "0"));
    await tasks("call-task", "call");
    await tasks("missed-task", "missed");
    await tasks("free-task", "free-text");
    await tasks("payment-task", "free-text", "payment");
    await tasks("legacy-task", "old");
    await tasks("client-task", null);
    await tasks("other-task", "other-manager", "call", otherManager);

    const trackedDefault = await pool.query(
      "INSERT INTO crm_deals(id,organization_id,client_id,stage) VALUES($1,$2,$3,'new_lead') RETURNING response_tracking_enabled",
      [deal("default"), org, client]
    );
    assert.equal(trackedDefault.rows[0].response_tracking_enabled, true);
    const before = (await detail("direct")).payload;
    assert.equal(before.responseTrackingEnabled, true);
    assert.equal(before.firstResponseAt, null);
    assert.equal((await mark("direct", {})).statusCode, 400);
    assert.equal((await mark("closed")).statusCode, 422);
    assert.equal((await mark("old")).statusCode, 422);
    assert.equal((await mark("foreign")).statusCode, 404);
    const concurrent = await Promise.all([mark("direct"), mark("direct")]);
    for (const r of concurrent) assert.equal(r.statusCode, 200);
    assert.equal(+new Date(concurrent[0].payload.firstResponseAt), +new Date(concurrent[1].payload.firstResponseAt));
    const after = (await detail("direct")).payload;
    assert.ok(after.firstResponseAt);
    assert.equal(after.version, before.version);
    assert.equal(after.stage, before.stage);
    assert.equal(+new Date(after.updatedAt), +new Date(before.updatedAt));
    assert.equal(after.events.filter((x) => x.type === "first_response_recorded").length, 1);

    actor = { id: manager, role: "manager" };
    assert.equal((await mark("other-manager")).statusCode, 404);
    assert.equal(
      (await patch("other-task", { version: 1, completed: true, contactOutcome: "answered" })).statusCode,
      404
    );
    assert.equal(
      (await patch("payment-task", { version: 1, completed: true, contactOutcome: "answered" })).statusCode,
      400
    );
    assert.equal((await patch("call-task", { version: 1, contactOutcome: "answered" })).statusCode, 400);
    assert.equal(
      (await patch("call-task", { version: 1, completed: true, contactOutcome: "unknown" })).statusCode,
      400
    );
    const failedFollowUp = await patch("call-task", {
      version: 1,
      completed: true,
      contactOutcome: "answered",
      followUp: { text: "" }
    });
    assert.equal(failedFollowUp.statusCode, 400);
    assert.equal((await detail("call")).payload.firstResponseAt, null);
    const answered = await patch("call-task", {
      version: 1,
      completed: true,
      contactOutcome: "answered",
      result: "Обсудили заявку"
    });
    assert.equal(answered.statusCode, 200);
    assert.equal(answered.payload.contactOutcome, "answered");
    const answeredDeal = (await detail("call")).payload;
    assert.ok(answeredDeal.firstResponseAt);
    assert.equal(answeredDeal.tasks.find((t) => t.id === deal("call-task")).contact_outcome, "answered");
    assert.equal((await patch("call-task", { version: 2, completed: false })).statusCode, 200);
    assert.equal(
      +new Date((await detail("call")).payload.firstResponseAt),
      +new Date(answeredDeal.firstResponseAt),
      "Reopening an administrative task does not erase the factual answer mark"
    );
    assert.equal(
      (await patch("call-task", { version: 3, completed: true, contactOutcome: "answered" })).statusCode,
      200
    );
    const repeated = (await detail("call")).payload;
    assert.equal(+new Date(repeated.firstResponseAt), +new Date(answeredDeal.firstResponseAt));
    assert.equal(repeated.events.filter((x) => x.type === "first_response_recorded").length, 1);
    assert.equal(
      (await patch("missed-task", { version: 1, completed: true, contactOutcome: "unreachable" })).statusCode,
      200
    );
    assert.equal(
      (await patch("free-task", { version: 1, completed: true, result: "Ответил клиенту" })).statusCode,
      200
    );
    assert.equal(
      (await patch("legacy-task", { version: 1, completed: true, contactOutcome: "answered" })).statusCode,
      200
    );
    assert.equal(
      (await patch("client-task", { version: 1, completed: true, contactOutcome: "answered" })).statusCode,
      200
    );
    for (const name of ["missed", "free-text", "old"]) assert.equal((await detail(name)).payload.firstResponseAt, null);
    // Client opens a share / clicks contact and task text alone are not answer events.
    await pool.query(
      "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,source) VALUES($1,$2,$3,$4,'contact_clicked','system')",
      [deal("click"), org, deal("missed"), client]
    );

    // Simulate two known recorded times to check the exact median and that
    // a response after the chosen creation period is still counted.
    await pool.query(
      "UPDATE crm_events SET created_at=(SELECT created_at FROM crm_deals WHERE id=$1)+INTERVAL '10 minutes' WHERE organization_id=$2 AND deal_id=$1 AND type='first_response_recorded'",
      [deal("direct"), org]
    );
    await pool.query(
      "UPDATE crm_events SET created_at=(SELECT created_at FROM crm_deals WHERE id=$1)+INTERVAL '2 days 30 minutes' WHERE organization_id=$2 AND deal_id=$1 AND type='first_response_recorded'",
      [deal("call"), org]
    );
    let stats = await report();
    assert.equal(stats.total, 28);
    assert.equal(stats.recorded, 2);
    assert.equal(stats.missing, 26);
    assert.equal(stats.missingActive, 25);
    assert.equal(stats.missingClosed, 1);
    assert.equal(stats.medianSeconds, (2 * 86400) / 2 + 20 * 60);
    assert.equal(stats.percentage, 7.1);
    const empty = (await call("GET", "/reports/summary?from=2024-01-01&to=2024-01-01")).payload.responseTracking;
    assert.equal(empty.total, 0);
    assert.equal(empty.medianSeconds, null);
    assert.equal(empty.percentage, null);
    let list = await report("&response=missing&responseActive=1"),
      ids = new Set();
    assert.equal(list.filteredTotal, 25);
    for (;;) {
      for (const row of list.items) {
        assert.ok(!ids.has(row.id));
        ids.add(row.id);
        assert.ok(row.elapsed_seconds > 0);
      }
      if (!list.next) break;
      list = await report(
        "&response=missing&responseActive=1&responseAfterAt=" +
          encodeURIComponent(list.next.at) +
          "&responseAfterId=" +
          encodeURIComponent(list.next.id)
      );
    }
    assert.equal(ids.size, 25);
    assert.ok(!ids.has(deal("old")));
    assert.ok(!ids.has(deal("other-manager")));
    assert.ok(!ids.has(deal("foreign")));
    const recorded = await report("&response=recorded");
    assert.equal(recorded.filteredTotal, 2);
    assert.ok(recorded.items.every((x) => x.answered_at));
    const closed = await report("&response=missing");
    assert.equal(closed.filteredTotal, 26);
    assert.equal((await call("GET", "/reports/summary?response=unknown")).statusCode, 400);
    assert.equal(
      (await call("GET", "/reports/summary?response=missing&responseAfterAt=bad&responseAfterId=x")).statusCode,
      400
    );
    await pool.query("INSERT INTO crm_settings(id,organization_id,managers_can_view_all_deals) VALUES($1,$2,TRUE)", [
      deal("settings"),
      org
    ]);
    stats = await report();
    assert.equal(stats.total, 29);
    assert.equal((await mark("other-manager")).statusCode, 404, "View-all does not give deal write permission");
    mode = "read_only";
    assert.equal((await mark("missed")).statusCode, 403);
    assert.equal((await call("GET", "/reports/summary")).statusCode, 403);
    mode = "full";
    state.tariffs.tracked.analyticsLevel = "none";
    assert.equal((await call("GET", "/reports/summary?response=missing")).statusCode, 403);
    state.tariffs.tracked.analyticsLevel = "basic";
    actor = { id: foreignAdmin, role: "admin" };
    authOrg = otherOrg;
    assert.equal((await report()).total, 1);
    assert.equal((await mark("direct")).statusCode, 404);
    console.log(
      "CRM first response integration tests passed: explicit task/deal outcomes, idempotency, cohort, median, cursor, permissions and tenant isolation."
    );
  } finally {
    await pool.query("DELETE FROM organizations WHERE id=ANY($1::text[])", [[org, otherOrg]]);
  }
}

main().catch((error) => {
  console.error("CRM financial snapshot integration tests failed:", error);
  process.exitCode = 1;
});
