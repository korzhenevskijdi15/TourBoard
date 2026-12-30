"use strict";

const { crmAccessState } = require("../crm/access");
const { organizationIdForMember } = require("./organization-membership");
const { organizationAccessState } = require("../subscription-access");
const { tariffSignalTypes } = require("./messenger-policy");

function accountTariff(state, organizationId) {
  const org = state.organizations?.[organizationId];
  return org ? state.tariffs?.[org.tariffId] || null : null;
}

function messengerMode(state, user, organizationId) {
  if (!user || user.disabled || organizationIdForMember(user) !== organizationId) return null;
  if (!accountTariff(state, organizationId) || organizationAccessState(state, user).restricted) return null;
  const access = crmAccessState(state, user);
  return access.canWrite && access.organizationId === organizationId ? "crm" : "collection";
}

function accountSignalTypes(state, organizationId) {
  return tariffSignalTypes(accountTariff(state, organizationId));
}

async function messengerAllowed(pool, read, userId, organizationId, provider, eventType = null, mode = null) {
  if (!["telegram", "max"].includes(provider)) return false;
  const state = read();
  const user = state.users?.[userId];
  const actualMode = messengerMode(state, user, organizationId);
  if (!actualMode || (mode && actualMode !== mode)) return false;
  if (eventType && !accountSignalTypes(state, organizationId).includes(eventType)) return false;
  const tariffId = state.organizations?.[organizationId]?.tariffId;
  if (!tariffId) return false;
  const result = await pool.query(
    `SELECT p.enabled AND CASE WHEN p.provider='telegram' THEN t.telegram_enabled ELSE t.max_enabled END AS allowed
     FROM messenger_platform_settings p CROSS JOIN tariffs t WHERE p.provider=$1 AND t.id=$2
       AND ($3::text IS NULL OR $3=ANY(t.messenger_signal_types))`,
    [provider, tariffId, eventType]
  );
  return result.rows[0]?.allowed === true;
}

module.exports = { messengerAllowed, messengerMode, accountSignalTypes, accountTariff };
