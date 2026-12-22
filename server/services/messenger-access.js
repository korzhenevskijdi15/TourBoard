"use strict";

const { crmAccessState } = require("../crm/access");

async function messengerAllowed(pool, read, userId, organizationId, provider) {
  if (!["telegram", "max"].includes(provider)) return false;
  const state = read();
  const user = state.users?.[userId];
  if (!user || user.disabled) return false;
  const access = crmAccessState(state, user);
  if (!access.canWrite || access.organizationId !== organizationId) return false;
  const tariffId = state.organizations?.[organizationId]?.tariffId;
  if (!tariffId) return false;
  const result = await pool.query(
    `SELECT p.enabled AND CASE WHEN p.provider='telegram' THEN t.telegram_enabled ELSE t.max_enabled END AS allowed
     FROM messenger_platform_settings p CROSS JOIN tariffs t WHERE p.provider=$1 AND t.id=$2`,
    [provider, tariffId]
  );
  return result.rows[0]?.allowed === true;
}

module.exports = { messengerAllowed };
