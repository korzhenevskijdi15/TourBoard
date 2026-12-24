"use strict";

const { normalizeTimeZone, localDateEndToISOString, localDateTimeToISOString } = require("../time-zone");

function organizationTimeZone(read, organizationId) {
  const org = (typeof read === "function" ? read() : {})?.organizations?.[organizationId] || {};
  return normalizeTimeZone(org.timeZone || org.timezone || org.time_zone || "Europe/Moscow");
}

// A date without a time means the end of that day in the organization's time zone.
// Preserve existing explicit timestamps; legacy timestamps cannot reliably reveal precision.
function parseTaskDeadline(input, timeZone, previous = {}) {
  if (Object.prototype.hasOwnProperty.call(input, "dueOn")) {
    if (input.dueAt || Object.prototype.hasOwnProperty.call(input, "dueLocal"))
      throw new Error("Укажите дату или точное время задачи");
    if (input.dueOn === null || input.dueOn === "") return { dueAt: null, dueOn: null };
    const dueOn = String(input.dueOn);
    return { dueAt: localDateEndToISOString(dueOn, timeZone), dueOn };
  }
  if (Object.prototype.hasOwnProperty.call(input, "dueLocal")) {
    if (input.dueAt) throw new Error("Укажите только один срок задачи");
    const text = String(input.dueLocal || "");
    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(text);
    if (!match) throw new Error("Укажите корректные дату и время задачи");
    const dueAt = localDateTimeToISOString(match[1], Number(match[2]), Number(match[3]), 0, 0, timeZone);
    // Reject nonexistent local times during the DST transition rather than silently shifting.
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
      })
        .formatToParts(new Date(dueAt))
        .map((p) => [p.type, p.value])
    );
    if (parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute !== text)
      throw new Error("Такого местного времени нет. Выберите другое время.");
    return { dueAt, dueOn: null };
  }
  if (Object.prototype.hasOwnProperty.call(input, "dueAt")) {
    if (!input.dueAt) return { dueAt: null, dueOn: null };
    const date = new Date(input.dueAt);
    if (!Number.isFinite(date.getTime())) throw new Error("Проверьте срок задачи");
    return { dueAt: date.toISOString(), dueOn: null };
  }
  return { dueAt: previous.due_at ? new Date(previous.due_at).toISOString() : null, dueOn: previous.due_on || null };
}

module.exports = { organizationTimeZone, parseTaskDeadline };
