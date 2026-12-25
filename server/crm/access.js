"use strict";

const { organizationIdForMember } = require("../services/organization-membership");

const { organizationAccessState } = require("../subscription-access");

function organizationIdForCrm(user) {
  if (!user || user.role === "creator") return null;
  return organizationIdForMember(user);
}

function hasCrmTariff(tariff) {
  if (!tariff) return false;
  // The Creator switches CRM on per tariff («CRM включена в тариф»).
  if (typeof tariff.crmEnabled === "boolean") return tariff.crmEnabled;
  // Fallback for records without the flag (before migration 025): decide by tariff family.
  const name = String(tariff.name || "")
    .trim()
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е");
  // Tariffs are named by family plus a size, e.g. «Команда 1.5» or «Агентство 5.0».
  const family = name.split(/\s+/)[0];
  return family === "команда" || family === "агентство";
}

function activePilotGrant(organization, now) {
  const grant = organization?.crmPilotAccess;
  if (!grant || grant.enabled !== true || !String(grant.reason || "").trim()) return null;
  const expiresAt = new Date(grant.expiresAt || "").getTime();
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return null;
  return grant;
}

function crmAccessState(db, user, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const hasCrmData = options.hasCrmData === true;
  const organizationId = organizationIdForCrm(user);
  const denied = (reason) => ({
    allowed: false,
    mode: "hidden",
    canRead: false,
    canWrite: false,
    reason,
    organizationId
  });
  if (!user || !["admin", "manager"].includes(user.role) || !organizationId) {
    return denied("role_not_allowed");
  }

  const organization = db?.organizations?.[organizationId];
  if (!organization) return denied("organization_not_found");

  const pilot = activePilotGrant(organization, now);
  const subscription = organizationAccessState(db, user, now);
  const tariff = db?.tariffs?.[organization.tariffId] || null;
  const fullEntitlement = organization.accessType === "trial" || !!pilot || hasCrmTariff(tariff);

  if (fullEntitlement) {
    return {
      allowed: true,
      mode: "full",
      canRead: true,
      canWrite: !subscription.restricted,
      reason: subscription.restricted
        ? "subscription_suspended"
        : pilot
          ? "pilot"
          : organization.accessType === "trial"
            ? "trial"
            : "tariff",
      organizationId,
      pilotExpiresAt: pilot?.expiresAt || null
    };
  }

  if (hasCrmData) {
    return {
      allowed: true,
      mode: "read_only",
      canRead: true,
      canWrite: false,
      reason: subscription.restricted ? "subscription_suspended" : "tariff_without_crm",
      organizationId
    };
  }

  return denied(subscription.restricted ? "subscription_suspended" : "tariff_without_crm_no_data");
}

function requireCrmAccess(db, user, res, options = {}) {
  const access = crmAccessState(db, user, options);
  if (!access.allowed) {
    res.writeHead(403, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ error: "CRM недоступна на текущем тарифе", code: "CRM_NOT_AVAILABLE" }));
    return null;
  }
  if (options.write === true && !access.canWrite) {
    res.writeHead(403, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ error: "CRM доступна только для чтения", code: "CRM_READ_ONLY", access }));
    return null;
  }
  return access;
}

module.exports = { crmAccessState, requireCrmAccess, hasCrmTariff, activePilotGrant, organizationIdForCrm };
