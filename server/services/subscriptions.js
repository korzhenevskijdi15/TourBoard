"use strict";

const { isPrimaryAdmin } = require("./organization-membership");

// Жизненный цикл подписок: окончание доступа, уведомления, автопродление.
// Перенесено из server.js без изменений логики.

const { prepareDueRenewalOrders } = require("../auto-renewal");
const { createOrderSnapshot } = require("../order-service");
const { organizationAccessState } = require("../subscription-access");
const { runtime } = require("./runtime");
const { read } = require("./data-store");
const { recordAccessEvent, recordSystemEvent } = require("./events");
const { orgSettingsFor } = require("./organizations");

const SUBSCRIPTION_CHECK_INTERVAL_MS = 15 * 60 * 1000;
async function runSubscriptionLifecycle() {
  if (!runtime.pgStore || !runtime.subscriptionNotifications) return;
  await runtime.subscriptionNotifications.runLifecycle({ db: read(), recordAccessEvent, recordSystemEvent });
  try {
    await prepareDueRenewalOrders({ pool: runtime.pgStore.pool, createOrderSnapshot, recordSystemEvent });
  } catch (error) {
    console.error("Auto-renewal preparation error:", error.message);
  }
  const currentDb = read(),
    now = Date.now();
  for (const admin of Object.values(currentDb.users || {}).filter(isPrimaryAdmin)) {
    const org = currentDb.organizations?.[admin.id];
    if (!org?.accessExpiresAt) continue;
    const expiry = new Date(org.accessExpiresAt).getTime();
    if (!Number.isFinite(expiry)) continue;
    const settings = orgSettingsFor(currentDb, admin),
      organizationName = settings.companyName || "Организация";
    const access = organizationAccessState(currentDb, admin, now);
    if ((org.accessType || "paid") === "paid" && expiry <= now && !org.paidAccessTerminationMode) {
      await runtime.creatorNotifications?.enqueue("paid_period_ended", {
        organizationId: admin.id,
        organizationName,
        details: { expiresAt: org.accessExpiresAt },
        eventKey: "paid-period-ended:" + admin.id + ":" + new Date(expiry).toISOString()
      });
    }
    if (access.status === "suspended" && org.accessSuspensionMode !== "immediate") {
      await runtime.creatorNotifications?.enqueue("access_suspended", {
        organizationId: admin.id,
        organizationName,
        details: { expiresAt: org.accessExpiresAt },
        eventKey: "access-suspended:" + admin.id + ":" + new Date(expiry).toISOString()
      });
    }
  }
  await runtime.creatorNotifications?.deliverPending();
}

module.exports = { SUBSCRIPTION_CHECK_INTERVAL_MS, runSubscriptionLifecycle };
