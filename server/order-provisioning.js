"use strict";

const crypto = require("node:crypto");

function addCalendarMonths(value, months) {
  const count = Number(months);
  if (!Number.isInteger(count) || ![1, 3, 6, 12].includes(count)) {
    throw new Error("Период заказа должен составлять 1, 3, 6 или 12 месяцев");
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Некорректная дата начала доступа");
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + count);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString();
}

function createAccountSetupToken() {
  const token = crypto.randomBytes(32).toString("hex");
  return {
    token,
    tokenHash: crypto.createHash("sha256").update(token).digest("hex"),
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
  };
}

function hashAccountSetupToken(token) {
  const value = String(token || "");
  if (!/^[a-f0-9]{64}$/i.test(value)) return "";
  return crypto.createHash("sha256").update(value).digest("hex");
}

module.exports = { addCalendarMonths, createAccountSetupToken, hashAccountSetupToken };
