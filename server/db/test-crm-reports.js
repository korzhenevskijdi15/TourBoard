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

main().catch((error) => {
  console.error("CRM financial snapshot integration tests failed:", error);
  process.exitCode = 1;
});
