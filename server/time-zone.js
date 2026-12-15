"use strict";

const DEFAULT_TIME_ZONE = "Europe/Moscow";

function normalizeTimeZone(value) {
  const timeZone = String(value || DEFAULT_TIME_ZONE).trim() || DEFAULT_TIME_ZONE;
  if (timeZone.length > 100) throw new Error("Часовой пояс должен быть указан в формате IANA, например Europe/Moscow");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
  } catch {
    throw new Error("Укажите корректный часовой пояс IANA, например Europe/Moscow");
  }
  return timeZone;
}

function localDateTimeToISOString(
  value,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
  requestedTimeZone = DEFAULT_TIME_ZONE
) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) throw new Error("Укажите корректную дату");
  const year = Number(match[1]),
    month = Number(match[2]),
    day = Number(match[3]);
  const dateCheck = new Date(Date.UTC(year, month - 1, day));
  if (dateCheck.getUTCFullYear() !== year || dateCheck.getUTCMonth() !== month - 1 || dateCheck.getUTCDate() !== day)
    throw new Error("Укажите корректную дату");
  if (
    ![hour, minute, second, millisecond].every(Number.isInteger) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59 ||
    millisecond < 0 ||
    millisecond > 999
  )
    throw new Error("Укажите корректное локальное время");
  const timeZone = normalizeTimeZone(requestedTimeZone);
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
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
  let guess = targetUtc;
  for (let attempt = 0; attempt < 5; attempt++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
    const representedAsUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
      millisecond
    );
    const next = targetUtc - (representedAsUtc - guess);
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess).toISOString();
}

function localDateEndToISOString(value, requestedTimeZone = DEFAULT_TIME_ZONE) {
  return localDateTimeToISOString(value, 23, 59, 59, 999, requestedTimeZone);
}

module.exports = { DEFAULT_TIME_ZONE, normalizeTimeZone, localDateTimeToISOString, localDateEndToISOString };
