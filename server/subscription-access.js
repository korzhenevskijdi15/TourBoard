"use strict";

const GRACE_PERIOD_MS = 3 * 24 * 60 * 60 * 1000;
const DEFAULT_TIME_ZONE = "Europe/Moscow";

function organizationAccessState(db, user, now = Date.now()) {
  if (!user || user.role === "creator") return { restricted:false,status:"active",expiresAt:null,graceEndsAt:null,tariffName:null,organizationId:null,timeZone:DEFAULT_TIME_ZONE };
  const adminId = user.role === "admin" ? user.id : user.adminId;
  const organization = db.organizations?.[adminId];
  const expiresAt = organization?.accessExpiresAt || null;
  const tariffName = db.tariffs?.[organization?.tariffId]?.name || null;
  const timeZone = organization?.settings?.timeZone || DEFAULT_TIME_ZONE;
  if (!expiresAt) return { restricted:false,status:"active",expiresAt:null,graceEndsAt:null,tariffName,organizationId:adminId||null,timeZone };
  const timestamp = new Date(expiresAt).getTime();
  if (!Number.isFinite(timestamp)) return { restricted:false,status:"active",expiresAt,graceEndsAt:null,tariffName,organizationId:adminId||null,timeZone };
  const graceEnd = timestamp + GRACE_PERIOD_MS;
  const graceEndsAt = new Date(graceEnd).toISOString();
  const inGracePeriod = now > timestamp && now <= graceEnd;
  const restricted = now > graceEnd;
  return { restricted,status:restricted?"suspended":inGracePeriod?"grace":"active",expiresAt,graceEndsAt,tariffName,organizationId:adminId||null,timeZone };
}
function blocksSubscriptionWrite(access, method) {
  return !!access?.restricted && !["GET","HEAD","OPTIONS"].includes(String(method||"").toUpperCase());
}
module.exports = { organizationAccessState, blocksSubscriptionWrite, GRACE_PERIOD_MS };
