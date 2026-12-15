"use strict";

function normalizeOrderEmail(value) {
  const email = String(value || "")
    .trim()
    .toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Укажите корректный Email");
  }
  return email;
}

function normalizeIdempotencyKey(value) {
  const key = String(value || "").trim();
  if (key.length < 16 || key.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(key)) {
    throw new Error("Для создания заказа передайте корректный ключ Idempotency-Key");
  }
  return key;
}

function createOrderSnapshot(tariff, periodMonths = 1, createdAt = new Date().toISOString()) {
  if (!tariff || !tariff.id || !tariff.name) throw new Error("Не удалось сформировать снимок тарифа");
  const allowedPeriods = [1, 3, 6, 12];
  if (!allowedPeriods.includes(Number(periodMonths))) throw new Error("Выберите период 1, 3, 6 или 12 месяцев");
  const periodPrices = tariff.periodPrices || { 1: tariff.monthlyPrice };
  const selectedPrice = Number(periodPrices[String(periodMonths)]);
  if (!Number.isFinite(selectedPrice) || selectedPrice <= 0)
    throw new Error("Для выбранного периода не задана положительная стоимость");
  return {
    schemaVersion: 2,
    tariffId: String(tariff.id),
    tariffName: String(tariff.name),
    periodPrices: Object.fromEntries(
      allowedPeriods.map((period) => [String(period), Number(periodPrices[String(period)]) || 0])
    ),
    amount: Number(selectedPrice.toFixed(2)),
    periodMonths: Number(periodMonths),
    paymentType: "one_time",
    userLimit: Number(tariff.userLimit),
    availableTemplates: Array.isArray(tariff.availableTemplates) ? [...tariff.availableTemplates] : [],
    analyticsLevel: String(tariff.analyticsLevel || "basic"),
    snapshotAt: new Date(createdAt).toISOString()
  };
}

function serializeOrder(row) {
  return {
    id: row.id,
    status: row.status,
    amount: Number(row.amount),
    periodMonths: row.period_months,
    paymentType: row.payment_type,
    snapshot: row.snapshot || {},
    createdAt: row.created_at
  };
}

module.exports = {
  normalizeOrderEmail,
  normalizeIdempotencyKey,
  createOrderSnapshot,
  serializeOrder
};
