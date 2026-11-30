"use strict";

function organizationAccessState(db, user, now = Date.now()) {
  if (!user || user.role === "creator") {
    return { restricted: false, expiresAt: null, organizationId: null };
  }

  const adminId = user.role === "admin" ? user.id : user.adminId;
  const organization = db.organizations?.[adminId];
  const expiresAt = organization?.accessExpiresAt || null;

  if (!expiresAt) {
    return { restricted: false, expiresAt: null, organizationId: adminId || null };
  }

  const timestamp = new Date(expiresAt).getTime();
  return {
    restricted: Number.isFinite(timestamp) && timestamp <= now,
    expiresAt,
    organizationId: adminId || null
  };
}

function blocksSubscriptionWrite(access, method) {
  return !!access?.restricted && !["GET", "HEAD", "OPTIONS"].includes(String(method || "").toUpperCase());
}

module.exports = { organizationAccessState, blocksSubscriptionWrite };
