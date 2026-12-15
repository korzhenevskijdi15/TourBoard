"use strict";

const { normalizeTimeZone, localDateTimeToISOString } = require("./time-zone");

function normalizeTrialEmail(value) {
  const email = String(value || "")
    .trim()
    .toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Для пробного периода укажите корректный email организации или email-логин администратора");
  }
  return email;
}

function addCalendarDays(value, days, requestedTimeZone = "Europe/Moscow") {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp) || !Number.isInteger(days))
    throw new Error("Не удалось определить дату пробного периода");
  const timeZone = normalizeTimeZone(requestedTimeZone);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  });
  const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
  const shifted = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) + days));
  const date = shifted.toISOString().slice(0, 10);
  return localDateTimeToISOString(date, Number(parts.hour), Number(parts.minute), Number(parts.second), 0, timeZone);
}

function createTrialPeriod(startedAt = new Date(), timeZone = "Europe/Moscow") {
  const start = new Date(startedAt);
  if (!Number.isFinite(start.getTime())) throw new Error("Не удалось определить начало пробного периода");
  return {
    startedAt: start.toISOString(),
    expiresAt: addCalendarDays(start, 7, timeZone),
    initialDays: 7,
    maxDays: 14
  };
}

function extendTrialPeriod({
  startedAt,
  expiresAt,
  extendedDays = 0,
  requestedDays,
  maxDays = 14,
  now = Date.now(),
  timeZone = "Europe/Moscow"
}) {
  const start = new Date(startedAt),
    currentExpiry = new Date(expiresAt);
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(currentExpiry.getTime()) ||
    currentExpiry.getTime() <= Number(now)
  ) {
    throw new Error("Пробный период уже завершён или его даты некорректны");
  }
  if (!Number.isInteger(requestedDays) || requestedDays < 1 || requestedDays > 7)
    throw new Error("Продлить пробный период можно на 1–7 дней за одно действие");
  const usedDays = Number(extendedDays);
  if (!Number.isInteger(usedDays) || usedDays < 0) throw new Error("Некорректная история продления пробного периода");
  const remainingDays = Math.max(0, Number(maxDays) - 7 - usedDays);
  if (!remainingDays) throw new Error("Достигнута максимальная продолжительность пробного периода — 14 дней");
  const days = Math.min(requestedDays, remainingDays);
  const nextExpiry = addCalendarDays(currentExpiry, days, timeZone);
  const maximumExpiry = addCalendarDays(start, Number(maxDays), timeZone);
  const expiry = new Date(nextExpiry).getTime() > new Date(maximumExpiry).getTime() ? maximumExpiry : nextExpiry;
  return { expiresAt: expiry, addedDays: days, extendedDays: usedDays + days, remainingDays: remainingDays - days };
}

module.exports = { normalizeTrialEmail, addCalendarDays, createTrialPeriod, extendTrialPeriod };
