"use strict";

function allowedOrigin(origin, options = {}) {
  if (!origin || origin === "null") return false;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  const normalized = parsed.origin;
  const publicUrl = String(options.publicUrl || "").trim();
  if (publicUrl) {
    try {
      if (normalized === new URL(publicUrl).origin) return true;
    } catch {}
  }
  if (/^chrome-extension:\/\/[a-p]{32}$/.test(origin)) return true;
  if (options.allowLocalhost === true && /^http:\/\/(?:localhost|127\.0\.0\.1):8787$/.test(origin)) return true;
  return false;
}

function requestOrigin(req) {
  const origin = String(req?.headers?.origin || "").trim();
  if (origin) return origin;
  const referer = String(req?.headers?.referer || "").trim();
  if (!referer) return "";
  try {
    return new URL(referer).origin;
  } catch {
    return "invalid";
  }
}

function validateRequestOrigin(req, options = {}) {
  const origin = requestOrigin(req);
  if (!origin) return { allowed: false, reason: "missing_origin" };
  if (!allowedOrigin(origin, options)) return { allowed: false, reason: "origin_not_allowed", origin };
  return { allowed: true, origin };
}

module.exports = { allowedOrigin, requestOrigin, validateRequestOrigin };
