"use strict";

const crypto = require("node:crypto");

function createToken(params, password) {
  if (!password) throw new Error("Не задан пароль терминала Т-Банка");
  const values = Object.entries(params || {})
    .filter(([key, value]) => key !== "Token" && value !== null && value !== undefined && typeof value !== "object")
    .map(([key, value]) => [key, String(value)]);
  values.push(["Password", String(password)]);
  values.sort(([a], [b]) => a.localeCompare(b));
  return crypto
    .createHash("sha256")
    .update(values.map(([, value]) => value).join(""), "utf8")
    .digest("hex");
}

function verifyToken(params, password) {
  const received = String(params?.Token || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(received)) return false;
  const expected = createToken(params, password);
  const a = Buffer.from(received, "hex"),
    b = Buffer.from(expected, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function initPayment({
  terminalKey,
  password,
  amount,
  orderId,
  email,
  description,
  notificationUrl,
  successUrl,
  failUrl,
  apiUrl,
  receipt
}) {
  if (!terminalKey || !password) throw new Error("Онлайн-оплата Т-Банка ещё не настроена на сервере");
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Некорректная сумма платежа");
  const payload = {
    TerminalKey: terminalKey,
    Amount: amount,
    OrderId: orderId,
    Description: String(description || "Оплата тарифа TourBoard").slice(0, 250),
    PayType: "O",
    Language: "ru",
    NotificationURL: notificationUrl,
    SuccessURL: successUrl,
    FailURL: failUrl,
    DATA: { Email: email }
  };
  if (email.length > 100) throw new Error("Email для передачи в платёжную форму не должен превышать 100 символов");
  if (receipt) payload.Receipt = receipt;
  payload.Token = createToken(payload, password);
  const response = await fetch(apiUrl || "https://rest-api-test.tinkoff.ru/v2/Init", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.Success !== true || !result.PaymentURL || !result.PaymentId) {
    throw new Error(String(result.Message || result.Details || "Т-Банк не смог создать платёж"));
  }
  if (result.Token && !verifyToken(result, password)) throw new Error("Не удалось проверить подпись ответа Т-Банка");
  return {
    paymentId: String(result.PaymentId),
    paymentUrl: String(result.PaymentURL),
    status: String(result.Status || "NEW")
  };
}

async function cancelPayment({ terminalKey, password, paymentId, amount, apiUrl }) {
  if (!terminalKey || !password) throw new Error("Онлайн-оплата Т-Банка ещё не настроена на сервере");
  if (!String(paymentId || "").trim() || String(paymentId).length > 64)
    throw new Error("Некорректный идентификатор платежа Т-Банка");
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Некорректная сумма возврата");
  const payload = { TerminalKey: terminalKey, PaymentId: String(paymentId), Amount: amount };
  payload.Token = createToken(payload, password);
  const endpoint = String(apiUrl || "https://securepay.tinkoff.ru/v2/Init").replace(/\/Init\/?$/i, "/Cancel");
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(25000)
    });
  } catch (error) {
    error.ambiguous = true;
    throw error;
  }
  const result = await response.json().catch(() => ({}));
  if (result.Token && !verifyToken(result, password))
    throw Object.assign(new Error("Не удалось проверить подпись ответа Т-Банка на возврат"), { ambiguous: true });
  if (!response.ok || result.Success !== true)
    throw new Error(String(result.Message || result.Details || "Т-Банк не подтвердил возврат"));
  const status = String(result.Status || "").toUpperCase();
  if (!["REFUNDED", "REFUNDING"].includes(status)) {
    throw Object.assign(new Error("Т-Банк не подтвердил завершение возврата. Статус: " + (status || "неизвестен")), {
      ambiguous: true
    });
  }
  return {
    paymentId: String(result.PaymentId || paymentId),
    status,
    amount: Number(result.Amount ?? amount),
    finalized: status === "REFUNDED"
  };
}

async function getPaymentState({ terminalKey, password, paymentId, apiUrl }) {
  if (!terminalKey || !password) throw new Error("Онлайн-оплата Т-Банка ещё не настроена на сервере");
  if (!String(paymentId || "").trim() || String(paymentId).length > 20)
    throw new Error("Некорректный идентификатор платежа Т-Банка");
  const payload = { TerminalKey: terminalKey, PaymentId: String(paymentId) };
  payload.Token = createToken(payload, password);
  const endpoint = String(apiUrl || "https://securepay.tinkoff.ru/v2/Init").replace(/Init$/i, "GetState");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000)
  });
  const result = await response.json().catch(() => ({}));
  if (result.Token && !verifyToken(result, password))
    throw new Error("Не удалось проверить подпись ответа Т-Банка при проверке статуса");
  if (!response.ok || result.Success !== true)
    throw new Error(String(result.Message || result.Details || "Т-Банк не вернул статус платежа"));
  if (String(result.PaymentId || paymentId) !== String(paymentId))
    throw new Error("Т-Банк вернул статус другого платежа");
  return {
    paymentId: String(result.PaymentId || paymentId),
    status: String(result.Status || "").toUpperCase(),
    amount: result.Amount == null ? null : Number(result.Amount)
  };
}

module.exports = { createToken, verifyToken, initPayment, cancelPayment, getPaymentState };
