"use strict";
const { compactSource } = require("./source-text");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createToken, verifyToken, initPayment, cancelPayment, getPaymentState } = require("../tbank-acquiring");

async function main() {
  const password = "test-terminal-password";
  const request = {
    TerminalKey: "TEST123",
    Amount: 149000,
    OrderId: "order_123",
    Description: "TourBoard тариф",
    PayType: "O",
    Language: "ru",
    DATA: { Email: "client@example.com" }
  };
  const token = createToken(request, password);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(verifyToken({ ...request, Token: token }, password), true);
  assert.equal(verifyToken({ ...request, Token: token }, "wrong-password"), false);
  assert.equal(verifyToken({ ...request, Token: "invalid" }, password), false);
  assert.equal(
    createToken({ ...request, DATA: { Email: "other@example.com" } }, password),
    token,
    "Nested DATA must be excluded from the T-Bank signature"
  );
  assert.equal(
    createToken(Object.fromEntries(Object.entries(request).reverse()), password),
    token,
    "Parameter order must not affect the signature"
  );
  await assert.rejects(() => initPayment({ amount: 100, orderId: "x" }), /не настроена/);

  const originalFetch = global.fetch;
  let sent;
  global.fetch = async (url, options) => {
    sent = { url, body: JSON.parse(options.body) };
    const response = {
      Success: true,
      PaymentId: "123456",
      PaymentURL: "https://securepay.example/payment",
      Status: "NEW",
      TerminalKey: "TEST123",
      Amount: 149000,
      OrderId: "order_123"
    };
    response.Token = createToken(response, password);
    return { ok: true, json: async () => response };
  };
  try {
    const payment = await initPayment({
      terminalKey: "TEST123",
      password,
      amount: 149000,
      orderId: "order_123",
      email: "client@example.com",
      notificationUrl: "https://tourboard.online/api/payments/tbank/notification",
      successUrl: "https://tourboard.online/payment-result?orderId=order_123",
      failUrl: "https://tourboard.online/payment-result?orderId=order_123&result=failed",
      apiUrl: "https://rest-api-test.tinkoff.ru/v2/Init",
      receipt: {
        FfdVersion: "1.2",
        Taxation: "usn_income",
        Email: "client@example.com",
        Items: [
          {
            Name: "TourBoard тариф",
            Price: 149000,
            Quantity: 1,
            Amount: 149000,
            MeasurementUnit: "шт",
            PaymentMethod: "full_payment",
            PaymentObject: "service",
            Tax: "none"
          }
        ]
      }
    });
    assert.equal(payment.paymentId, "123456");
    assert.equal(payment.paymentUrl, "https://securepay.example/payment");
    assert.equal(sent.url, "https://rest-api-test.tinkoff.ru/v2/Init");
    assert.equal(sent.body.Token, createToken(sent.body, password));
    assert.equal(sent.body.PayType, "O");
    assert.equal(sent.body.DATA.Email, "client@example.com");
    assert.equal(sent.body.Receipt.FfdVersion, "1.2");
    assert.equal(sent.body.Receipt.Taxation, "usn_income");
    assert.equal(sent.body.Receipt.Items[0].MeasurementUnit, "шт");
    assert.equal(sent.body.Receipt.Items[0].Tax, "none");
  } finally {
    global.fetch = originalFetch;
  }
  let cancelRequest;
  global.fetch = async (url, options) => {
    cancelRequest = { url, body: JSON.parse(options.body) };
    const response = { Success: true, PaymentId: "123456", Status: "REFUNDED", Amount: 149000, TerminalKey: "TEST123" };
    response.Token = createToken(response, password);
    return { ok: true, json: async () => response };
  };
  try {
    const refund = await cancelPayment({
      terminalKey: "TEST123",
      password,
      paymentId: "123456",
      amount: 149000,
      apiUrl: "https://securepay.tinkoff.ru/v2/Init"
    });
    assert.equal(refund.status, "REFUNDED");
    assert.equal(refund.paymentId, "123456");
    assert.equal(cancelRequest.url, "https://securepay.tinkoff.ru/v2/Cancel");
    assert.equal(cancelRequest.body.PaymentId, "123456");
    assert.equal(cancelRequest.body.Amount, 149000);
    assert.equal(cancelRequest.body.Token, createToken(cancelRequest.body, password));
  } finally {
    global.fetch = originalFetch;
  }
  await assert.rejects(
    () =>
      cancelPayment({
        terminalKey: "TEST123",
        password,
        paymentId: "",
        amount: 100,
        apiUrl: "https://securepay.tinkoff.ru/v2/Init"
      }),
    /идентификатор/
  );
  let stateRequest;
  global.fetch = async (url, options) => {
    stateRequest = { url, body: JSON.parse(options.body) };
    const response = {
      Success: true,
      PaymentId: "123456",
      Status: "REFUNDING",
      Amount: 149000,
      TerminalKey: "TEST123"
    };
    response.Token = createToken(response, password);
    return { ok: true, json: async () => response };
  };
  try {
    const state = await getPaymentState({
      terminalKey: "TEST123",
      password,
      paymentId: "123456",
      apiUrl: "https://securepay.tinkoff.ru/v2/Init"
    });
    assert.equal(state.status, "REFUNDING");
    assert.equal(state.amount, 149000);
    assert.equal(stateRequest.url, "https://securepay.tinkoff.ru/v2/GetState");
    assert.equal(stateRequest.body.Token, createToken(stateRequest.body, password));
  } finally {
    global.fetch = originalFetch;
  }
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ Success: true, PaymentId: "123456", Status: "REFUNDED", Amount: 0 })
  });
  try {
    const state = await getPaymentState({
      terminalKey: "TEST123",
      password,
      paymentId: "123456",
      apiUrl: "https://securepay.tinkoff.ru/v2/Init"
    });
    assert.equal(state.status, "REFUNDED");
    assert.equal(state.amount, 0);
  } finally {
    global.fetch = originalFetch;
  }
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ Success: true, PaymentId: "123456", Status: "REFUNDING", Amount: 149000 })
  });
  try {
    const refund = await cancelPayment({
      terminalKey: "TEST123",
      password,
      paymentId: "123456",
      amount: 149000,
      apiUrl: "https://securepay.tinkoff.ru/v2/Init"
    });
    assert.equal(refund.status, "REFUNDING");
    assert.equal(refund.finalized, false);
  } finally {
    global.fetch = originalFetch;
  }
  const root = path.join(__dirname, "..");
  const server = compactSource(path.join(root, "server.js"));
  const cabinet = compactSource(path.join(root, "public", "cabinet.js"));
  const checkout = fs.readFileSync(path.join(root, "public", "tariff-request.html"), "utf8");
  const resultPage = fs.readFileSync(path.join(root, "public", "payment-result.html"), "utf8");
  assert.ok(server.includes('u.pathname==="/api/payments/tbank/notification"'));
  assert.ok(server.includes("publicOrderPaymentMatch"));
  assert.ok(server.includes("adminOrderPaymentMatch"));
  assert.ok(server.includes("applyConfirmedTbankOrder"));
  assert.ok(server.includes("applyConfirmedTbankRefund"));
  assert.ok(server.includes("refreshTbankRefundStatus"));
  assert.ok(server.includes('status==="REFUNDED"&&notification.Success===true'));
  assert.ok(server.includes("/refund-status"));
  assert.ok(resultPage.includes("a.brand{") || resultPage.includes("a.brand"));
  assert.ok(server.includes('status==="CONFIRMED"'));
  assert.ok(cabinet.includes("data-pay-order"));
  assert.ok(cabinet.includes("/api/organization/orders/"));
  assert.ok(checkout.includes("/api/orders/"));
  assert.ok(resultPage.includes("/api/orders/"));
  console.log(
    "T-Bank acquiring tests passed: Init, signed Cancel/full refund, request and notification signatures, safe missing credentials."
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
