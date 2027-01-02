"use strict";

// Creator-only sections on a real server: the event journal, the order list with its card,
// manual confirmation, and the unread counter on the notification bell for every role.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { Client } = require("pg");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { startFakeSmtp } = require("./fake-smtp");
const { assertAccountSetupUsefulLinks } = require("./account-setup-email-assertions");

const ADMIN_USERNAME = "access-admin";
const ADMIN_PASSWORD = "access-admin-password";
const MANAGER_PASSWORD = "access-manager-password";
const BUYER_EMAIL = "order.buyer@example.com";

async function main() {
  const smtp = await startFakeSmtp();
  const server = await startTestServer({ name: "creator_access", env: smtp.env() });
  try {
    await runScenario(server, smtp);
  } catch (error) {
    if (server.output.length) console.error("Server output:\n" + server.output.join(""));
    throw error;
  } finally {
    await server.stop();
    await smtp.close();
  }
}

async function signIn(baseUrl, username, password) {
  const client = session(baseUrl);
  await expectStatus(client, "POST", "/api/auth/login", 200, { username, password });
  return client;
}

async function unreadCount(client) {
  return (await expectStatus(client, "GET", "/api/notifications/unread-count", 200)).json.count;
}

function newId() {
  return crypto.randomBytes(8).toString("hex");
}

async function runScenario(server, smtp) {
  const { baseUrl } = server;
  const guest = session(baseUrl);
  const creator = await signIn(baseUrl, await server.creatorLogin(), server.creatorPassword);

  const tariff = (
    await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
      name: "Доступ Стандарт",
      publishOnSite: true,
      userLimit: 5,
      analyticsLevel: "basic",
      periodPrices: { 1: 1000, 3: 3000, 6: 6000, 12: 12000 },
      availableTemplates: ["modern"]
    })
  ).json;
  const tariffId = (tariff.tariff || tariff).id;
  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    companyName: "Access Travel",
    username: ADMIN_USERNAME,
    password: ADMIN_PASSWORD,
    adminName: "Access Admin",
    email: "access-admin@example.com",
    tariffId,
    trialPeriod: false,
    periodMonths: 1
  });
  const admin = await signIn(baseUrl, ADMIN_USERNAME, ADMIN_PASSWORD);
  const adminId = (await expectStatus(admin, "GET", "/api/auth/me", 200)).json.user.id;
  const managers = {};
  for (const name of ["first", "second"]) {
    const created = await expectStatus(admin, "POST", "/api/managers", 201, {
      username: "access-manager-" + name,
      password: MANAGER_PASSWORD,
      name: "Manager " + name
    });
    managers[name] = {
      id: created.json.user.id,
      client: await signIn(baseUrl, "access-manager-" + name, MANAGER_PASSWORD)
    };
  }
  const manager = managers.first.client;

  // The event journal and the orders are for the Creator only.
  const creatorOnly = [
    "/api/creator/events",
    "/api/creator/events/export.xlsx",
    "/api/creator/orders",
    "/api/creator/orders/order_missing"
  ];
  for (const path of creatorOnly) {
    await expectStatus(guest, "GET", path, 401);
    await expectStatus(admin, "GET", path, 403);
    await expectStatus(manager, "GET", path, 403);
  }
  await expectStatus(guest, "GET", "/api/notifications/unread-count", 401);
  const events = await expectStatus(creator, "GET", "/api/creator/events", 200);
  assert.ok(events.json, "the Creator gets the event journal");
  const exported = await expectStatus(creator, "GET", "/api/creator/events/export.xlsx", 200);
  assert.match(exported.type, /spreadsheetml/, "the journal exports as an Excel file");

  // Bell counters: undelivered emails for the Creator, unread organization notices for the team.
  const db = new Client({ connectionString: server.dbUrl });
  await db.connect();
  try {
    const before = {
      creator: await unreadCount(creator),
      admin: await unreadCount(admin),
      manager: await unreadCount(manager)
    };
    await db.query(
      "INSERT INTO notification_deliveries(id,dedupe_key,recipient,notification_type,scheduled_for,status) VALUES($1,$1,'x@example.com','test',NOW(),'unknown'),($2,$2,'x@example.com','test',NOW(),'sent')",
      [newId(), newId()]
    );
    const notice = (type, payload, readAt = null) =>
      db.query(
        "INSERT INTO organization_notifications(id,organization_id,notification_type,title,payload,read_at) VALUES($1,$2,$3,'Тест',$4::jsonb,$5)",
        [newId(), adminId, type, JSON.stringify(payload), readAt]
      );
    await notice("subscription_expiring", {});
    await notice("subscription_expiring", {}, new Date().toISOString());
    await notice("crm_deal_assigned", { managerId: managers.first.id });
    await notice("crm_deal_assigned", { managerId: managers.second.id });
    await notice("crm_deal_created", {});
    await db.query(
      "INSERT INTO organization_notifications(id,organization_id,notification_type,title) VALUES($1,'org_other','subscription_expiring','Чужое')",
      [newId()]
    );

    assert.equal(await unreadCount(creator), before.creator + 1, "the Creator counts only uncertain deliveries");
    assert.equal(
      await unreadCount(admin),
      before.admin + 4,
      "the admin counts every unread notice of the organization"
    );
    assert.equal(
      await unreadCount(manager),
      before.manager + 3,
      "a manager does not count CRM notices of another manager"
    );
  } finally {
    await db.end();
  }

  // A visitor orders on the site; the Creator finds the order and confirms it by hand.
  const order = await expectStatus(
    guest,
    "POST",
    "/api/orders",
    201,
    { email: BUYER_EMAIL, tariffId, periodMonths: 3 },
    { "Idempotency-Key": "access-order-" + newId() }
  );
  const orderId = order.json.id || order.json.order?.id;
  assert.ok(orderId, "the order has an id");
  assert.equal(order.json.status || order.json.order?.status, "pending");

  const byEmail = await expectStatus(creator, "GET", "/api/creator/orders?q=" + encodeURIComponent("order.buyer"), 200);
  assert.deepEqual(
    byEmail.json.orders.map((item) => item.id),
    [orderId],
    "search by email finds the order"
  );
  const byTariff = await expectStatus(creator, "GET", "/api/creator/orders?q=" + encodeURIComponent("Стандарт"), 200);
  assert.ok(
    byTariff.json.orders.some((item) => item.id === orderId),
    "search by tariff name finds the order"
  );
  const paidBefore = await expectStatus(creator, "GET", "/api/creator/orders?status=paid", 200);
  assert.ok(!paidBefore.json.orders.some((item) => item.id === orderId), "a pending order is not in the paid filter");
  await expectStatus(creator, "GET", "/api/creator/orders?status=unknown", 400);

  const detailPath = "/api/creator/orders/" + encodeURIComponent(orderId);
  const detail = await expectStatus(creator, "GET", detailPath, 200);
  assert.equal(detail.json.order.buyer_email, BUYER_EMAIL);
  assert.equal(detail.json.order.snapshot.tariffName, "Доступ Стандарт", "the card keeps the order terms");
  assert.equal(detail.json.history.length, 1);
  assert.equal(detail.json.history[0].source, "checkout");
  await expectStatus(creator, "GET", "/api/creator/orders/order_missing", 404);

  await expectStatus(admin, "POST", detailPath + "/confirm", 403, {});
  const mailsBefore = smtp.messages.length;
  const confirmed = await expectStatus(creator, "POST", detailPath + "/confirm", 200, {});
  assert.equal(confirmed.json.emailSent, true, "the buyer gets the password link");
  assert.ok(
    smtp.messages.slice(mailsBefore).some((message) => message.to.includes(BUYER_EMAIL)),
    "the password email reaches the buyer"
  );
  assertAccountSetupUsefulLinks(smtp.messages.slice(mailsBefore).find((message) => message.to.includes(BUYER_EMAIL)));
  const repeated = await expectStatus(creator, "POST", detailPath + "/confirm", 200, {});
  assert.equal(repeated.json.alreadyPaid, true, "a second confirmation changes nothing");

  const paidDetail = await expectStatus(creator, "GET", detailPath, 200);
  assert.equal(paidDetail.json.order.status, "paid");
  assert.ok(paidDetail.json.order.organization_id, "the order is linked to the new organization");
  assert.equal(paidDetail.json.order.passwordSetupPending, true);
  const manual = paidDetail.json.history.find((item) => item.source === "creator_manual");
  assert.ok(manual, "the status history records the manual confirmation");
  assert.equal(manual.new_status, "paid");
  const paidAfter = await expectStatus(creator, "GET", "/api/creator/orders?status=paid", 200);
  assert.ok(
    paidAfter.json.orders.some((item) => item.id === orderId),
    "the paid filter now shows the order"
  );

  const mailsBeforeResend = smtp.messages.length;
  await expectStatus(admin, "POST", detailPath + "/resend-setup-link", 403, {});
  const resent = await expectStatus(creator, "POST", detailPath + "/resend-setup-link", 200, {});
  assert.equal(resent.json.emailSent, true);
  assert.ok(
    smtp.messages.slice(mailsBeforeResend).some((message) => message.to.includes(BUYER_EMAIL)),
    "the repeated password email reaches the buyer"
  );

  assertAccountSetupUsefulLinks(
    smtp.messages.slice(mailsBeforeResend).find((message) => message.to.includes(BUYER_EMAIL))
  );

  console.log(
    "Creator access tests passed: creator-only journal and orders, bell counters per role, order search, card, manual confirmation and repeated password link."
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
