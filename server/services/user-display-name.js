"use strict";

// The administrator's personal profile is distinct from the account name assigned
// when the organization was created. Keep the existing name as a fallback.
function userDisplayName(user) {
  const personal = user?.role === "admin" ? String(user.settings?.name || "").trim() : "";
  return personal || user?.name || "";
}

// SQL counterpart for CRM history, where the actor is resolved from the
// organization-scoped users join, not from the currently signed-in account.
function userDisplayNameSql(alias) {
  return `COALESCE(CASE WHEN ${alias}.role='admin' THEN NULLIF(BTRIM(${alias}.payload->'settings'->>'name'),'') END,
    NULLIF(${alias}.payload->>'name',''),NULLIF(${alias}.payload->>'username',''))`;
}

module.exports = { userDisplayName, userDisplayNameSql };
