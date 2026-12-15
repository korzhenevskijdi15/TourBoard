"use strict";

// End-to-end tests of T-Bank payments and full refunds made by the Creator.
// 1. A tariff upgrade is paid from the cabinet, the bank answers Cancel with REFUNDED at once,
//    the previous tariff comes back and the server keeps running.
// 2. A visitor pays an order on the site, the bank refunds it later and reports REFUNDED by webhook.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const { createToken } = require("../tbank-acquiring");
const { startTestServer, session, expectStatus } = require("./server-harness");

const TERMINAL_KEY = "TestTerminal";
const TERMINAL_PASSWORD = "test-terminal-password";
const ADMIN_USERNAME = "refund-admin";
const ADMIN_PASSWORD = "refund-admin-" + crypto.randomBytes(6).toString("hex");

// A minimal stand-in for the T-Bank API. Init creates a payment; Cancel answers with
// bank.cancelStatus (REFUNDED at once by default); GetState answers with bank.state.
function startFakeBank() {
  const calls = [];
  let nextPaymentId = 9001;
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const payload = JSON.parse(raw || "{}");
      calls.push({ path: req.url, payload });
      let answer = { Success: false, Message: "Unknown method" };
      if (req.url === "/v2/Init") {
        const paymentId = String(nextPaymentId++);
        answer = {
          Success: true,
          Status: "NEW",
          PaymentId: paymentId,
          OrderId: payload.OrderId,
          Amount: payload.Amount,
          PaymentURL: "https://securepay.example/" + paymentId
        };
      }
      if (req.url === "/v2/Cancel")
        answer = { Success: true, Status: bank.cancelStatus, PaymentId: payload.PaymentId, Amount: payload.Amount };
      if (req.url === "/v2/GetState")
        answer = { Success: true, ErrorCode: "0", Status: bank.state, PaymentId: payload.PaymentId };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(answer));
    });
  });
  const bank = { calls, cancelStatus: "REFUNDED", state: "CONFIRMED", close: () => server.close() };
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      bank.url = "http://127.0.0.1:" + server.address().port;
      resolve(bank);
    })
  );
}

async function main() {
  const bank = await startFakeBank();
  const server = await startTestServer({
    name: "refund",
    env: {
      TBANK_TERMINAL_KEY: TERMINAL_KEY,
      TBANK_TERMINAL_PASSWORD: TERMINAL_PASSWORD,
      TBANK_API_URL: bank.url + "/v2/Init"
    }
  });
  try {
    await runScenario(server, bank);
    await runPublicOrderScenario(server, bank);
  } catch (error) {
    if (server.output.length) console.error("Server output:\n" + server.output.join(""));
    throw error;
  } finally {
    await server.stop();
    bank.close();
  }
}

async function runScenario(server, bank) {
  const { baseUrl } = server;
  const creator = session(baseUrl);
  await expectStatus(creator, "POST", "/api/auth/login", 200, {
    username: await server.creatorLogin(),
    password: server.creatorPassword
  });

  const createTariff = async (name, monthlyPrice) => {
    const result = await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
      name,
      userLimit: 5,
      analyticsLevel: "basic",
      periodPrices: { 1: monthlyPrice, 3: monthlyPrice * 3, 6: monthlyPrice * 6, 12: monthlyPrice * 12 },
      availableTemplates: ["modern"]
    });
    return result.json.tariff || result.json;
  };
  const basic = await createTariff("Команда Базовый", 1000);
  const premium = await createTariff("Команда Премиум", 3000);

  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    companyName: "Refund Travel",
    username: ADMIN_USERNAME,
    password: ADMIN_PASSWORD,
    adminName: "Refund Admin",
    email: "refund-admin@example.com",
    tariffId: basic.id,
    trialPeriod: false,
    periodMonths: 1
  });

  // The administrator upgrades the tariff and pays for it.
  const admin = session(baseUrl);
  await expectStatus(admin, "POST", "/api/auth/login", 200, { username: ADMIN_USERNAME, password: ADMIN_PASSWORD });
  const upgrade = await expectStatus(admin, "POST", "/api/organization/tariff-change", 201, { tariffId: premium.id });
  assert.equal(upgrade.json.mode, "upgrade_payment_required");
  const orderId = upgrade.json.orderId;
  await expectStatus(admin, "POST", "/api/organization/orders/" + encodeURIComponent(orderId) + "/payment", 200, {});
  const init = bank.calls.find((call) => call.path === "/v2/Init");
  assert.ok(init, "the server asked the bank to create a payment");
  // An order of the organization cannot be paid through the public checkout.
  await expectStatus(session(baseUrl), "POST", "/api/orders/" + encodeURIComponent(orderId) + "/payment", 403, {});

  await notifyServer(baseUrl, init, "CONFIRMED", "9001");
  const paid = await expectStatus(admin, "GET", "/api/auth/me", 200);
  assert.equal(paid.json.access.tariffName, premium.name, "the paid upgrade switches the tariff");

  // The Creator refunds the upgrade; the bank confirms the refund immediately.
  const refund = await expectStatus(
    creator,
    "POST",
    "/api/creator/orders/" + encodeURIComponent(orderId) + "/refund",
    200,
    {}
  );
  assert.equal(refund.json.refundStatus, "refunded");
  assert.ok(
    bank.calls.some((call) => call.path === "/v2/Cancel"),
    "the server asked the bank to cancel the payment"
  );
  assert.ok(server.isRunning(), "the server keeps running after the refund");

  const restored = await expectStatus(admin, "GET", "/api/auth/me", 200);
  assert.equal(restored.json.access.tariffName, basic.name, "the refund restores the previous tariff");
  assert.notEqual(restored.json.access.status, "suspended", "the organization keeps its paid access");
}

// Sends a signed T-Bank webhook for the payment created by the given Init call.
async function notifyServer(baseUrl, init, status, paymentId) {
  const notification = {
    TerminalKey: TERMINAL_KEY,
    OrderId: init.payload.OrderId,
    Success: true,
    Status: status,
    PaymentId: paymentId,
    ErrorCode: "0",
    Amount: init.payload.Amount
  };
  notification.Token = createToken(notification, TERMINAL_PASSWORD);
  const result = await expectStatus(session(baseUrl), "POST", "/api/payments/tbank/notification", 200, notification);
  assert.equal(result.text, "OK");
}

async function runPublicOrderScenario(server, bank) {
  const { baseUrl } = server;
  const creator = session(baseUrl);
  await expectStatus(creator, "POST", "/api/auth/login", 200, {
    username: await server.creatorLogin(),
    password: server.creatorPassword
  });
  const tariff = await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
    name: "Сайт Стандарт",
    publishOnSite: true,
    userLimit: 5,
    analyticsLevel: "basic",
    periodPrices: { 1: 1500, 3: 4500, 6: 9000, 12: 18000 },
    availableTemplates: ["modern"]
  });
  const tariffId = (tariff.json.tariff || tariff.json).id;

  // A visitor orders on the site and goes to the bank's payment page.
  const visitor = session(baseUrl);
  const created = await expectStatus(
    visitor,
    "POST",
    "/api/orders",
    201,
    { email: "site.buyer@example.com", tariffId, periodMonths: 1 },
    { "Idempotency-Key": "public-order-" + crypto.randomBytes(6).toString("hex") }
  );
  const orderId = created.json.id || created.json.order?.id;
  const orderPath = "/api/orders/" + encodeURIComponent(orderId);
  const initsBefore = bank.calls.filter((call) => call.path === "/v2/Init").length;
  const payment = await expectStatus(visitor, "POST", orderPath + "/payment", 200, {});
  assert.match(payment.json.paymentUrl, /^https:\/\/securepay\.example\//);
  const inits = bank.calls.filter((call) => call.path === "/v2/Init");
  assert.equal(inits.length, initsBefore + 1, "the server asked the bank to create the payment");
  const init = inits.pop();
  assert.equal(init.payload.Amount, 150000, "the bank is asked for the order amount in kopecks");
  await expectStatus(visitor, "POST", "/api/orders/order_missing/payment", 404, {});

  // The bank confirms the payment: the order is paid and the organization is created.
  await notifyServer(baseUrl, init, "CONFIRMED", payment.json.paymentId);
  const detailPath = "/api/creator/orders/" + encodeURIComponent(orderId);
  const paid = await expectStatus(creator, "GET", detailPath, 200);
  assert.equal(paid.json.order.status, "paid");
  assert.ok(paid.json.order.organization_id, "the paid order creates the organization");
  const status = await expectStatus(visitor, "GET", orderPath + "/status", 200);
  assert.match(JSON.stringify(status.json), /paid/, "the payment result page sees the paid order");

  // The bank accepts the refund but finishes it later.
  bank.cancelStatus = "REFUNDING";
  bank.state = "REFUNDING";
  const refund = await expectStatus(creator, "POST", detailPath + "/refund", 200, {});
  assert.equal(refund.json.refundStatus, "processing");
  const checked = await expectStatus(creator, "POST", detailPath + "/refund-status", 200, {});
  assert.equal(checked.json.refundStatus, "processing", "the status check asks the bank and keeps waiting");

  // The bank reports the finished refund by webhook.
  await notifyServer(baseUrl, init, "REFUNDED", payment.json.paymentId);
  // The bank itself still answers REFUNDING here, so only the webhook can complete the refund.
  const refunded = await expectStatus(creator, "GET", detailPath, 200);
  assert.equal(refunded.json.order.refund_status, "refunded", "the REFUNDED webhook completes the refund");
  assert.ok(refunded.json.order.refunded_at);
  bank.state = "REFUNDED";
  const final = await expectStatus(creator, "POST", detailPath + "/refund-status", 200, {});
  assert.equal(final.json.refundStatus, "refunded");
  assert.ok(server.isRunning(), "the server keeps running");
}

main()
  .then(() =>
    console.log(
      "T-Bank payment and refund route tests passed: paid tariff upgrade refunded at once with the previous tariff restored; site order paid by webhook, refund pending, then confirmed by the REFUNDED webhook."
    )
  )
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
