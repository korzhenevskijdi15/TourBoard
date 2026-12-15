"use strict";

// End-to-end test of a full T-Bank refund made by the Creator when the bank answers
// Cancel with REFUNDED at once: the tariff upgrade is paid, then refunded, the previous
// tariff comes back and the server keeps running.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const { createToken } = require("../tbank-acquiring");
const { startTestServer, session, expectStatus } = require("./server-harness");

const TERMINAL_KEY = "TestTerminal";
const TERMINAL_PASSWORD = "test-terminal-password";
const ADMIN_USERNAME = "refund-admin";
const ADMIN_PASSWORD = "refund-admin-" + crypto.randomBytes(6).toString("hex");

// A minimal stand-in for the T-Bank API: Init creates a payment, Cancel refunds it at once.
function startFakeBank() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const payload = JSON.parse(raw || "{}");
      calls.push({ path: req.url, payload });
      let answer = { Success: false, Message: "Unknown method" };
      if (req.url === "/v2/Init")
        answer = {
          Success: true,
          Status: "NEW",
          PaymentId: "9001",
          OrderId: payload.OrderId,
          Amount: payload.Amount,
          PaymentURL: "https://securepay.example/9001"
        };
      if (req.url === "/v2/Cancel")
        answer = { Success: true, Status: "REFUNDED", PaymentId: payload.PaymentId, Amount: payload.Amount };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(answer));
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({ url: "http://127.0.0.1:" + server.address().port, calls, close: () => server.close() })
    )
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

  const notification = {
    TerminalKey: TERMINAL_KEY,
    OrderId: init.payload.OrderId,
    Success: true,
    Status: "CONFIRMED",
    PaymentId: "9001",
    ErrorCode: "0",
    Amount: init.payload.Amount
  };
  notification.Token = createToken(notification, TERMINAL_PASSWORD);
  const bankHook = session(baseUrl);
  await expectStatus(bankHook, "POST", "/api/payments/tbank/notification", 200, notification);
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

main()
  .then(() =>
    console.log(
      "T-Bank refund route test passed: paid tariff upgrade, immediate REFUNDED answer, previous tariff restored, server keeps running."
    )
  )
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
