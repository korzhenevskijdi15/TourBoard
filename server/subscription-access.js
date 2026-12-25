"use strict";

const { organizationIdForMember } = require("./services/organization-membership");

const GRACE_PERIOD_MS = 3 * 24 * 60 * 60 * 1000;
const { DEFAULT_TIME_ZONE, normalizeTimeZone } = require("./time-zone");

function organizationAccessState(db, user, now = Date.now()) {
  if (!user || user.role === "creator")
    return {
      restricted: false,
      status: "active",
      accessType: null,
      expiresAt: null,
      graceEndsAt: null,
      tariffName: null,
      organizationId: null,
      timeZone: DEFAULT_TIME_ZONE
    };
  const adminId = organizationIdForMember(user);
  const organization = db.organizations?.[adminId];
  const expiresAt = organization?.accessExpiresAt || null;
  const accessType =
    organization?.accessType === "free" ? "free" : organization?.accessType === "trial" ? "trial" : "paid";
  const tariff = db.tariffs?.[organization?.tariffId] || null;
  const tariffName = tariff?.name || null;
  const availableTemplates = tariff
    ? Array.isArray(tariff.availableTemplates)
      ? tariff.availableTemplates
      : []
    : null;
  let timeZone = DEFAULT_TIME_ZONE;
  try {
    timeZone = normalizeTimeZone(organization?.settings?.timeZone || DEFAULT_TIME_ZONE);
  } catch {}
  if (organization?.accessSuspensionMode === "immediate" && organization?.accessSuspendedImmediatelyAt)
    return {
      restricted: true,
      status: "suspended",
      accessType,
      expiresAt,
      graceEndsAt: null,
      tariffName,
      availableTemplates,
      organizationId: adminId || null,
      timeZone
    };
  if (!expiresAt)
    return {
      restricted: false,
      status: "active",
      accessType,
      expiresAt: null,
      graceEndsAt: null,
      tariffName,
      availableTemplates,
      organizationId: adminId || null,
      timeZone
    };
  const timestamp = new Date(expiresAt).getTime();
  if (!Number.isFinite(timestamp))
    return {
      restricted: false,
      status: "active",
      accessType,
      expiresAt,
      graceEndsAt: null,
      tariffName,
      availableTemplates,
      organizationId: adminId || null,
      timeZone
    };
  const graceEnd = timestamp + GRACE_PERIOD_MS;
  const graceEndsAt = new Date(graceEnd).toISOString();
  const inGracePeriod = now > timestamp && now <= graceEnd;
  const restricted = now > graceEnd;
  return {
    restricted,
    status: restricted ? "suspended" : inGracePeriod ? "grace" : "active",
    accessType,
    expiresAt,
    graceEndsAt,
    tariffName,
    availableTemplates,
    organizationId: adminId || null,
    timeZone
  };
}
function blocksSubscriptionWrite(access, method) {
  return !!access?.restricted && !["GET", "HEAD", "OPTIONS"].includes(String(method || "").toUpperCase());
}
module.exports = { organizationAccessState, blocksSubscriptionWrite, GRACE_PERIOD_MS };
