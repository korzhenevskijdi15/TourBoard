"use strict";

function normalizeOrderEmail(value) {
  const email = String(value || "").trim().toLowerCase();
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

function createOrderSnapshot(tariff, createdAt = new Date().toISOString()) {
  if (!tariff || !tariff.id || !tariff.name) throw new Error("Не удалось сформировать снимок тарифа");
  const monthlyPrice = Number(tariff.monthlyPrice);
  if (!Number.isFinite(monthlyPrice) || monthlyPrice <= 0) throw new Error("Заказ доступен только для тарифа с положительной стоимостью");
  return {
    schemaVersion: 1,
    tariffId: String(tariff.id),
    tariffName: String(tariff.name),
    monthlyPrice: Number(monthlyPrice.toFixed(2)),
    amount: Number(monthlyPrice.toFixed(2)),
    periodMonths: 1,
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
