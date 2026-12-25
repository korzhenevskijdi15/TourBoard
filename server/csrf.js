"use strict";

// ID расширения TourBoard в Chrome Web Store. Другие расширения не получают доступ к API с cookie
// пользователя. Дополнительные ID (например, распакованной сборки для разработки) — через
// TOURBOARD_EXTENSION_IDS в .env, через запятую.
const STORE_EXTENSION_ID = "pnhhakielfikginbamegicaednabcbmi";
// Одноразовый допуск распакованной сборки для проверки обучения.
// После 27.12.2026 12:10 МСК он автоматически перестаёт действовать.
const TEMPORARY_TEST_EXTENSION_ID = "gaejegcfjkaegmfhfdmnnboaoiebidfg";
const TEMPORARY_TEST_EXTENSION_UNTIL = Date.parse("2026-12-27T09:10:00Z");

function extensionIds(options = {}) {
  if (Array.isArray(options.extensionIds)) return options.extensionIds;
  const extra = String(process.env.TOURBOARD_EXTENSION_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => /^[a-p]{32}$/.test(id));
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  return [STORE_EXTENSION_ID, ...extra, ...(now < TEMPORARY_TEST_EXTENSION_UNTIL ? [TEMPORARY_TEST_EXTENSION_ID] : [])];
}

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
  const extension = origin.match(/^chrome-extension:\/\/([a-p]{32})$/);
  if (extension) return extensionIds(options).includes(extension[1]);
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

module.exports = { STORE_EXTENSION_ID, allowedOrigin, requestOrigin, validateRequestOrigin };
