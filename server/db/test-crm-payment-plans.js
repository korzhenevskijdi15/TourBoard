"use strict";
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { runCrmWorker } = require("../crm/worker");

async function main() {
  const server = await startTestServer({ name: "plan-progress" });
  const pool = new Pool({ connectionString: server.dbUrl });
  try {
    const call = async (actor, method, path, status, data) =>
      (await expectStatus(actor, method, path, status, data)).json;
    const creator = session(server.baseUrl);
    await call(creator, "POST", "/api/auth/login", 200, {
      username: await server.creatorLogin(),
      password: server.creatorPassword
    });
    const tariff = await call(creator, "POST", "/api/tariffs", [200, 201], {
      name: "Проверка графика",
      crmEnabled: true,
      userLimit: 5,
      analyticsLevel: "advanced",
      periodPrices: { 1: 1000, 12: 12000 },
      availableTemplates: ["modern"]
    });
    const password = "test-finance-plan-password";
    const org = async (key) => {
      await call(creator, "POST", "/api/organizations", [200, 201], {
        companyName: "Агентство " + key,
        adminName: "Администратор",
        username: "plan-" + key,
        password,
        email: key + "@example.test",
        tariffId: (tariff.tariff || tariff).id,
        periodMonths: 1,
        trialPeriod: false
      });
      const actor = session(server.baseUrl);
      await call(actor, "POST", "/api/auth/login", 200, { username: "plan-" + key, password });
      const c = await call(actor, "POST", "/api/clients", [200, 201], { name: "Учебный клиент " + key });
      return { actor, clientId: (c.client || c).id };
    };
    const a = await org("one"),
      b = await org("two");
    const createDeal = async (owner, dest) =>
      (await call(owner.actor, "POST", "/api/crm/deals", 201, { clientId: owner.clientId, destination: dest })).id;
    const id = await createDeal(a, "Расчёты"),
      foreign = await createDeal(b, "Другая организация"),
      other = await createDeal(a, "Другая сделка");
    const dealPath = (d = id) => "/api/crm/deals/" + d;
    const before = new Date(Date.now() - 86400000).toISOString();
    const soon = new Date(Date.now() + 3600000).toISOString();
    const later = new Date(Date.now() + 3 * 86400000).toISOString();
    const C = "customer_to_agency",
      O = "agency_to_operator",
      R = "agency_to_customer",
      OR = "operator_to_agency";
    const plan = (direction, amount, dueAt, owner = a, d = id, comment = "") =>
      call(owner.actor, "POST", dealPath(d) + "/payment-plans", 201, { direction, amount, dueAt, comment });
    const payment = (direction, amount, owner = a, d = id, extra = {}) =>
      call(owner.actor, "POST", dealPath(d) + "/payments", 201, {
        direction,
        amount,
        paidAt: before,
        method: "Перевод",
        ...extra
      });
    const finance = (owner = a, d = id) => call(owner.actor, "GET", dealPath(d) + "/finance", 200);
    const update = (p, fields) =>
      call(a.actor, "PATCH", "/api/crm/payment-plans/" + p.id, 200, { version: p.version || 1, ...fields });
    const voidPayment = (p) =>
      call(a.actor, "POST", "/api/crm/payments/" + p.id + "/void", 200, { reason: "Исправление тестовой операции" });
    const getRow = (f, p) => f.plans.find((x) => x.id === p.id);
    const state = (f, p, paid, balance, status, overpayment = 0) => {
      const r = getRow(f, p);
      assert.ok(r, p.id);
      assert.deepEqual(
        [r.paid, r.balance, r.status, r.overpayment],
        [paid, balance, status, overpayment],
        JSON.stringify(r)
      );
    };
    // Exact tutorial scenario: plans 30% and 70%, separate two-step operator plan. No plan_id from UI.
    const p1 = await plan(C, 3399690, before, a, id, "Предоплата 30%");
    const p2 = await plan(C, 7932610, soon, a, id, "Полная оплата");
    const o1 = await plan(O, 4000000, soon),
      o2 = await plan(O, 6200000, later);
    const q1 = await plan(C, 1000, before, b, foreign),
      q2 = await plan(C, 2000, before, a, other);
    let f = await finance();
    state(f, p1, 0, 3399690, "expected");
    state(f, p2, 0, 7932610, "expected");
    const deposit = await payment(C, 3399690);
    f = await finance();
    state(f, p1, 3399690, 0, "paid");
    state(f, p2, 0, 7932610, "expected");
    assert.equal(f.customer.balance, 7932610);
    assert.equal(f.payments[0].plan_id, null);
    state(f, o1, 0, 4000000, "expected");
    // Partial payment crosses an instalment, Today and the deal's next deadline must reflect only the outstanding balance.
    const small = await payment(C, 132610);
    f = await finance();
    state(f, p2, 132610, 7800000, "partial");
    let today = await call(a.actor, "GET", "/api/crm/today", 200);
    assert.ok(!today.upcomingPayments.some((x) => x.id === p1.id));
    assert.equal(Number(today.upcomingPayments.find((x) => x.id === p2.id).amount), 7800000);
    let list = await call(a.actor, "GET", "/api/crm/deals?mode=table&limit=100", 200);
    assert.equal(
      new Date(list.items.find((x) => x.id === id).signals.nextCustomerPlanDueAt).toISOString(),
      new Date(soon).toISOString()
    );
    // Worker should not schedule a reminder for settled p1, but p2 is due soon.
    await runCrmWorker({ pool });
    let task = await pool.query("SELECT id,suppressed_at FROM crm_tasks WHERE dedupe_key=$1", [
      "payment-reminder:" + p2.id
    ]);
    assert.equal(task.rowCount, 1);
    assert.equal(task.rows[0].suppressed_at, null);
    const taskVersion = (await pool.query("SELECT version FROM crm_tasks WHERE id=$1", [task.rows[0].id])).rows[0]
      .version;
    await call(a.actor, "PATCH", "/api/crm/tasks/" + task.rows[0].id, 200, {
      version: taskVersion,
      text: "Проверить доплату"
    });
    const manual = await call(a.actor, "POST", "/api/crm/tasks", 201, {
      dealId: id,
      clientId: a.clientId,
      type: "payment",
      text: "Ручная проверка оплаты"
    });

    const remainder = await payment(C, 7800000);
    const op = await payment(O, 10200000);
    f = await finance();
    for (const [p, amount] of [
      [p1, 3399690],
      [p2, 7932610],
      [o1, 4000000],
      [o2, 6200000]
    ])
      state(f, p, amount, 0, "paid");
    assert.equal(f.customer.balance, 0);
    assert.equal(f.operator.balance, 0);
    assert.equal(f.commission.expected, 1132300);
    assert.equal(f.payments.length, 4);
    assert.ok(f.payments.every((x) => x.plan_id === null));
    today = await call(a.actor, "GET", "/api/crm/today", 200);
    assert.ok(!today.upcomingPayments.some((x) => x.deal_id === id));
    const manualTask = (await pool.query("SELECT suppressed_at,completed_at FROM crm_tasks WHERE id=$1", [manual.id]))
      .rows[0];
    assert.equal(manualTask.suppressed_at, null);
    assert.equal(manualTask.completed_at, null);
    const fullReport = await call(a.actor, "GET", "/api/crm/reports/summary", 200);
    assert.equal(
      fullReport.overdue.filter((x) => x.direction === C).reduce((sum, x) => sum + Number(x.amount), 0),
      2000
    );

    assert.ok(
      (await pool.query("SELECT suppressed_at FROM crm_tasks WHERE id=$1", [task.rows[0].id])).rows[0].suppressed_at
    );
    // Refunds reopen the latest covered plan, while operator and customer allocations stay separate.
    const refund = await payment(R, 12345, a, id, { reason: "Частичный возврат" });
    f = await finance();
    state(f, p1, 3399690, 0, "paid");
    state(f, p2, 7920265, 12345, "partial");
    state(f, o2, 6200000, 0, "paid");
    assert.equal(f.customer.balance, 12345);
    assert.equal(
      (await pool.query("SELECT suppressed_at FROM crm_tasks WHERE id=$1", [task.rows[0].id])).rows[0].suppressed_at,
      null
    );
    await voidPayment(refund);
    f = await finance();
    state(f, p2, 7932610, 0, "paid");
    const operatorRefund = await payment(OR, 121, a, id, { reason: "Коррекция расчёта" });
    f = await finance();
    state(f, o2, 6199879, 121, "partial");
    state(f, p2, 7932610, 0, "paid");
    await voidPayment(operatorRefund);
    await voidPayment(op);
    f = await finance();
    state(f, o1, 0, 4000000, "expected");
    state(f, o2, 0, 6200000, "expected");
    await voidPayment(remainder);
    f = await finance();
    state(f, p2, 132610, 7800000, "partial");
    await voidPayment(small);
    await voidPayment(deposit);
    f = await finance();
    state(f, p1, 0, 3399690, "expected");
    state(f, p2, 0, 7932610, "expected");
    state(await finance(b, foreign), q1, 0, 1000, "expected");
    state(await finance(a, other), q2, 0, 2000, "expected");
    await call(b.actor, "GET", dealPath() + "/finance", 404);

    // Prior payment before the schedule, explicit later-plan allocation, excess, updates, cancellation.
    const x = await createDeal(a, "План после оплаты");
    await payment(C, 300, a, x);
    const x1 = await plan(C, 500, before, a, x),
      x2 = await plan(C, 1000, later, a, x);
    assert.equal(x1.status, "partial");
    assert.equal(x2.status, "expected");
    const assigned = await payment(C, 1200, a, x, { planId: x2.id });
    f = await finance(a, x);
    state(f, x1, 500, 0, "paid");
    state(f, x2, 1000, 0, "paid");
    const extra = await payment(C, 200, a, x);
    f = await finance(a, x);
    state(f, x1, 500, 0, "paid");
    state(f, x2, 1200, 0, "paid", 200);
    assert.equal(f.customer.balance, -200);
    assert.equal(f.payments.length, 3);
    // Explicit links remain immutable and cannot be cancelled while the actual linked payment is active.
    await call(a.actor, "PATCH", "/api/crm/payment-plans/" + x2.id, 422, {
      version: 1,
      cancel: true,
      reason: "Привязанный платёж"
    });
    await voidPayment(assigned);
    f = await finance(a, x);
    state(f, x1, 500, 0, "paid");
    state(f, x2, 0, 1000, "expected");
    await update(x1, { amount: 300 });
    f = await finance(a, x);
    state(f, x1, 300, 0, "paid");
    state(f, x2, 200, 800, "partial");
    await update({ ...x1, version: 2 }, { cancel: true, reason: "Изменён план" });
    f = await finance(a, x);
    state(f, x1, 0, 300, "cancelled");
    state(f, x2, 500, 500, "partial");
    assert.equal(f.customer.netPaid, 500);
    // The test didn't change the financial ledger to allocate cash, even when schedules are edited.
    assert.equal(f.payments.length, 3);
    assert.ok(f.payments.find((p) => p.id === extra.id && p.plan_id === null));
    // Report must be based on the same per-plan remainder (past due p1 is unpaid again after voiding).
    const report = await call(a.actor, "GET", "/api/crm/reports/summary", 200);
    assert.equal(report.level, "extended");
    assert.equal(
      report.overdue.filter((x) => x.direction === C).reduce((sum, x) => sum + Number(x.amount), 0),
      3399690 + 2000,
      "Overdue report uses net planned balances and excludes other organizations and cancelled plans"
    );
    console.log(
      "CRM payment plan reconciliation: legacy-safe, cents, partial/full, split, refund/void, explicit links, plan edits, isolation, dashboard and reminders passed."
    );
  } finally {
    await pool.end();
    await server.stop();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
