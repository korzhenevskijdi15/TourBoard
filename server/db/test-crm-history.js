"use strict";
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { createCrmHandler } = require("../crm/routes");

async function main() {
  assert.ok(process.env.DATABASE_URL, "Use disposable migrated DB");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
  const suffix = process.pid + "-" + Date.now(),
    id = (key) => "ci-history-" + suffix + "-" + key;
  const org = id("org"),
    foreignOrg = id("foreign-org"),
    admin = id("admin"),
    manager = id("manager"),
    other = id("other"),
    foreignAdmin = id("foreign-admin"),
    client = id("client"),
    foreignClient = id("foreign-client"),
    deal = id("deal"),
    foreignDeal = id("foreign-deal");
  let actor = { id: admin, role: "admin" },
    organizationId = org,
    mode = "full",
    allowed = true;
  const handler = createCrmHandler({
    pool,
    read: () => ({
      organizations: { [org]: { timeZone: "Europe/Moscow" }, [foreignOrg]: { timeZone: "Europe/Berlin" } }
    }),
    write: async () => {},
    requireCrmUser: (_req, res, opts = {}) => {
      if (!allowed || (mode === "read_only" && opts.write)) {
        res.statusCode = 403;
        return null;
      }
      return { organizationId, user: actor, access: { mode, canWrite: mode === "full" } };
    },
    body: async () => ({}),
    send: (res, status, payload) => {
      res.statusCode = status;
      res.payload = payload;
      return true;
    }
  });
  const call = async (path = "", dealId = deal) => {
    const res = {};
    await handler({ method: "GET" }, res, new URL("http://localhost/api/crm/deals/" + dealId + path));
    return res;
  };
  const page = async (query = "") => {
    const r = await call("/history" + query);
    assert.equal(r.statusCode, 200);
    return r.payload;
  };
  const event = async (
    key,
    type,
    payload,
    at = "2025-01-02T21:00:00.001234Z",
    eventOrg = org,
    eventDeal = deal,
    eventClient = client,
    actorId = manager
  ) => {
    await pool.query(
      "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload,created_at) VALUES($1,$2,$3,$4,$5,$6,'user',$7::jsonb,$8)",
      [id(key), eventOrg, eventDeal, eventClient, type, actorId, JSON.stringify(payload), at]
    );
  };
  try {
    await pool.query("INSERT INTO organizations(id,admin_id,payload) VALUES($1,$2,'{}'),($3,$4,'{}')", [
      org,
      admin,
      foreignOrg,
      foreignAdmin
    ]);
    await pool.query(
      `INSERT INTO users(id,organization_id,role,payload) VALUES
      ($1,$2,'admin','{"name":"Администратор"}'),($3,$2,'manager','{"name":"Алёна"}'),($4,$2,'manager','{"name":"Ирина"}'),($5,$6,'admin','{"name":"Другой администратор"}')`,
      [admin, org, manager, other, foreignAdmin, foreignOrg]
    );
    await pool.query(
      `INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,'{"name":"Демо"}'),($3,$4,'{"name":"Другая организация"}')`,
      [client, org, foreignClient, foreignOrg]
    );
    await pool.query(
      "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage) VALUES($1,$2,$3,$4,'discussion'),($5,$6,$7,NULL,'new_lead')",
      [deal, org, client, manager, foreignDeal, foreignOrg, foreignClient]
    );
    // More than 100 events, many sharing a millisecond and identical timestamp.
    await pool.query(
      `INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload,created_at)
      SELECT $1||'-bulk-'||lpad(i::text,3,'0'),$2,$3,$4,'task_updated',$5,'user',
        jsonb_build_object('completed',true,'text','Контроль '||i,'result','Обычная отметка'),
        '2025-01-03T00:00:00.001234Z'::timestamptz FROM generate_series(1,125) i`,
      [id("bulk"), org, deal, client, manager]
    );
    await event(
      "old",
      "task_updated",
      {
        completed: true,
        text: "Уточнить бюджет",
        result: "БЮДЖЕТ 245 000 ₽; ёлка",
        contactOutcome: "answered",
        password: "secret-hidden",
        nested: { passport: "not-visible" }
      },
      "2024-12-01T10:00:00Z"
    );
    await event("deadline", "task_updated", {
      deadlineChanged: true,
      text: "Позвонить",
      previousDueOn: "2025-01-02",
      dueOn: "2025-01-04",
      dueAt: "2025-01-04T20:59:59Z"
    });
    await event("routine", "task_updated", { completed: false, text: "Технический след invisible-routine" });
    await event("collection", "collection_saved", { title: "Подборка 100% Турция", token: "hidden-token" });
    await event("plan", "payment_plan_updated", {
      previous: { amount: 12000000, dueAt: "2025-01-02T10:00:00Z", comment: "hidden-plan-comment" },
      next: { amount: 14500000, dueAt: "2025-01-04T10:00:00Z" },
      cardNumber: "hidden-card-number"
    });
    await event("payment", "payment_recorded", {
      direction: "customer_to_agency",
      amount: 8000000,
      paidAt: "2025-01-02T12:00:00Z"
    });
    await event("refund", "payment_voided", {
      direction: "agency_to_operator",
      amount: 7000000,
      reason: "Ошибка ввода"
    });
    await event("fields", "deal_updated", { changedFields: ["destination", "budget", "unknown-secret", "budget"] });
    await event("stage", "deal_stage_changed", {
      previousStage: "new_lead",
      newStage: "discussion",
      reason: "Уточнили детали"
    });
    await event("manager", "deal_manager_changed", { previousManagerId: other, newManagerId: manager });
    await event("document", "invoice_generated", {
      number: "017",
      amount: 5678900,
      format: "docx",
      passportNumber: "hidden-passport"
    });
    await event("first", "first_response_recorded", { via: "task", taskId: "internal-task" });
    await event(
      "foreign",
      "task_updated",
      { completed: true, text: "foreign-secret" },
      undefined,
      foreignOrg,
      foreignDeal,
      foreignClient,
      foreignAdmin
    );
    let r = await page();
    assert.equal(r.timeZone, "Europe/Moscow");
    assert.equal(r.total, 136);
    assert.deepEqual(r.counts, { tasks: 128, collections: 1, payments: 3, changes: 3, documents: 1 });
    assert.equal(r.items.length, 20);
    const all = new Set();
    while (true) {
      for (const row of r.items) {
        assert.ok(!all.has(row.id));
        all.add(row.id);
        assert.equal(row.payload, undefined);
      }
      if (!r.next) break;
      r = await page("?afterAt=" + encodeURIComponent(r.next.at) + "&afterId=" + encodeURIComponent(r.next.id));
    }
    assert.equal(all.size, 136);
    assert.ok(all.has(id("old")));
    assert.ok(!all.has(id("routine")));
    r = await page("?category=tasks&q=" + encodeURIComponent("бюджет"));
    assert.equal(r.filteredTotal, 1);
    assert.equal(r.items[0].id, id("old"));
    assert.equal(r.items[0].actor, "Алёна");
    assert.ok(r.items[0].details.some((x) => x.value.includes("БЮДЖЕТ")));
    assert.equal((await page("?q=" + encodeURIComponent("елка"))).filteredTotal, 1);
    assert.equal((await page("?q=" + encodeURIComponent("алёна"))).filteredTotal, 136);
    assert.equal((await page("?category=collections&q=" + encodeURIComponent("100%"))).filteredTotal, 1);
    for (const text of [
      "secret-hidden",
      "not-visible",
      "hidden-token",
      "hidden-plan-comment",
      "hidden-card-number",
      "hidden-passport",
      "unknown-secret",
      "internal-task",
      "foreign-secret",
      "invisible-routine"
    ]) {
      assert.equal((await page("?q=" + encodeURIComponent(text))).filteredTotal, 0, text);
    }
    r = await page("?category=payments");
    assert.equal(r.filteredTotal, 3);
    const plan = r.items.find((x) => x.id === id("plan"));
    assert.deepEqual(
      plan.details.find((x) => x.label === "Сумма"),
      { label: "Сумма", before: "12000000", after: "14500000", format: "amount" }
    );
    const deadline = (await page("?q=" + encodeURIComponent("Позвонить"))).items[0];
    assert.deepEqual(
      deadline.details.find((x) => x.label === "Срок задачи"),
      { label: "Срок задачи", before: "2025-01-02", after: "2025-01-04", format: "date" }
    );
    const fields = (await page("?category=changes&q=" + encodeURIComponent("Бюджет"))).items[0];
    assert.equal(fields.details[0].value, "Направление, Бюджет");
    assert.equal(fields.details[0].before, undefined);
    assert.equal((await page("?category=changes&q=" + encodeURIComponent("Ирина"))).filteredTotal, 1);
    const preview = await call();
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.payload.history.total, 136);
    assert.equal(preview.payload.history.items.length, 8);
    assert.equal(preview.payload.events.length, 100, "Existing deal workflow receives its legacy event slice");
    assert.equal((await call("/history?category=bad")).statusCode, 400);
    assert.equal((await call("/history?afterAt=bad&afterId=x")).statusCode, 400);
    assert.equal((await call("/history?afterId=x")).statusCode, 400);
    assert.equal((await call("/history", foreignDeal)).statusCode, 404);
    assert.equal((await page("?q=" + encodeURIComponent("' OR 1=1 --"))).filteredTotal, 0);
    actor = { id: other, role: "manager" };
    assert.equal((await call("/history")).statusCode, 404);
    await pool.query("INSERT INTO crm_settings(id,organization_id,managers_can_view_all_deals) VALUES($1,$2,TRUE)", [
      id("settings"),
      org
    ]);
    r = await page("?category=payments");
    assert.equal(r.filteredTotal, 3);
    assert.ok(
      r.items.every((e) => e.details.length === 0),
      "View-all cannot expose old payment details of another manager's deal"
    );
    assert.equal((await page("?q=14500000")).filteredTotal, 0);
    assert.equal((await page("?q=" + encodeURIComponent("Ошибка ввода"))).filteredTotal, 0);
    const docs = await page("?category=documents");
    assert.ok(!docs.items[0].details.some((x) => x.label === "Сумма"));
    actor = { id: manager, role: "manager" };
    mode = "read_only";
    assert.equal((await page("?category=payments")).items.find((e) => e.id === id("plan")).details.length, 2);
    allowed = false;
    assert.equal((await call("/history")).statusCode, 403);
    allowed = true;
    mode = "full";
    organizationId = foreignOrg;
    actor = { id: foreignAdmin, role: "admin" };
    assert.equal((await call("/history")).statusCode, 404);
    assert.equal((await call("/history", foreignDeal)).payload.total, 1);
    console.log(
      "CRM deal history integration tests passed: full counts, safe projection, search, stable cursor, preserved preview, stored details and scopes."
    );
  } finally {
    await pool.query("DELETE FROM organizations WHERE id=ANY($1::text[])", [[org, foreignOrg]]);
    await pool.end();
  }
}
main().catch((e) => {
  console.error("CRM deal history integration failed", e);
  process.exitCode = 1;
});
