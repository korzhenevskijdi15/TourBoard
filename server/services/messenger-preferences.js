"use strict";

const DEFAULT_SIGNAL_TYPES = ["crm_share_first_opened", "crm_booking_request", "crm_contact_clicked"];
const SIGNAL_TYPES = Object.freeze([
  ...DEFAULT_SIGNAL_TYPES,
  "crm_share_reopened",
  "crm_share_high_interest",
  "crm_share_not_opened"
]);
const defaults = {
  signalTypes: DEFAULT_SIGNAL_TYPES,
  scope: "own",
  quietEnabled: false,
  quietStart: "22:00",
  quietEnd: "08:00",
  timeZone: "Europe/Moscow"
};

function validatePreferences(input, role) {
  if (!input || !Array.isArray(input.signalTypes) || input.signalTypes.some((type) => !SIGNAL_TYPES.includes(type)))
    throw new Error("Выберите допустимые типы уведомлений");
  if (!["own", "organization"].includes(input.scope) || (input.scope === "organization" && role !== "admin"))
    throw new Error("Недопустимый охват уведомлений");
  const validTime = (value) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (
    typeof input.quietEnabled !== "boolean" ||
    !validTime(input.quietStart) ||
    !validTime(input.quietEnd) ||
    (input.quietEnabled && input.quietStart === input.quietEnd)
  )
    throw new Error("Укажите корректные тихие часы");
  if (typeof input.timeZone !== "string" || input.timeZone.length > 100)
    throw new Error("Укажите корректный часовой пояс");
  try {
    new Intl.DateTimeFormat("en", { timeZone: input.timeZone }).format();
  } catch {
    throw new Error("Укажите корректный часовой пояс");
  }
  return {
    signalTypes: [...new Set(input.signalTypes)],
    scope: input.scope,
    quietEnabled: input.quietEnabled,
    quietStart: input.quietStart,
    quietEnd: input.quietEnd,
    timeZone: input.timeZone
  };
}

function inQuietHours(preferences, now = new Date()) {
  if (!preferences.quietEnabled) return false;
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: preferences.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).format(now);
  const { quietStart: start, quietEnd: end } = preferences;
  return start < end ? time >= start && time < end : time >= start || time < end;
}

async function getPreferences(pool, { userId, organizationId, role }) {
  const result = await pool.query(
    "SELECT * FROM messenger_preferences WHERE user_id=$1 AND organization_id=$2",
    [userId, organizationId]
  );
  const row = result.rows[0];
  if (!row) return { ...defaults, signalTypes: [...DEFAULT_SIGNAL_TYPES] };
  return {
    signalTypes: row.signal_types,
    scope: role === "admin" ? row.scope : "own",
    quietEnabled: row.quiet_enabled,
    quietStart: row.quiet_start,
    quietEnd: row.quiet_end,
    timeZone: row.time_zone
  };
}

async function savePreferences(pool, { userId, organizationId, role }, input) {
  const p = validatePreferences(input, role);
  const result = await pool.query(
    `INSERT INTO messenger_preferences(user_id,organization_id,signal_types,scope,quiet_enabled,quiet_start,quiet_end,time_zone)
     SELECT id,organization_id,$3,$4,$5,$6,$7,$8 FROM users
     WHERE id=$1 AND organization_id=$2 AND role=$9 AND COALESCE(payload->>'disabled','false')<>'true'
     ON CONFLICT(user_id) DO UPDATE SET organization_id=EXCLUDED.organization_id,
       signal_types=EXCLUDED.signal_types,scope=EXCLUDED.scope,quiet_enabled=EXCLUDED.quiet_enabled,
       quiet_start=EXCLUDED.quiet_start,quiet_end=EXCLUDED.quiet_end,time_zone=EXCLUDED.time_zone,updated_at=NOW()
     RETURNING user_id`,
    [userId, organizationId, p.signalTypes, p.scope, p.quietEnabled, p.quietStart, p.quietEnd, p.timeZone, role]
  );
  if (!result.rowCount) throw new Error("Учётная запись недоступна");
  return p;
}

module.exports = { SIGNAL_TYPES, validatePreferences, inQuietHours, getPreferences, savePreferences };
