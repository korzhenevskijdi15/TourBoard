"use strict";

const { publicPageMeta } = require("./http");
const { existingPublicExamples, publicExampleForId } = require("../public-examples");
const { sendStaticPayload } = require("./static-files");

const CANONICAL_ORIGIN = "https://tourboard.online";
const PUBLIC_ALIASES = new Map([
  ["/index.html", "/"],
  ["/site.html", "/"],
  ["/privacy.html", "/privacy"],
  ["/payment-terms.html", "/payment-terms"]
]);

// Parse an HTTP origin-form target as a path, not as a protocol-relative URL.
// A target such as //features must never be treated as an external host.
function parseOriginTarget(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/") || /[\r\n]/.test(raw) || /\\/.test(raw.split("?", 1)[0]))
    return null;
  try {
    return new URL("http://localhost" + raw);
  } catch {
    return null;
  }
}

// Only known public HTML URLs are redirected. Do not alter auth, booking,
// tracking, API, or arbitrary unknown URLs; never reflect an external host.
function canonicalPublicPath(u, collections) {
  const clean = u.pathname.replace(/\/{2,}/g, "/").replace(/\/+$/, "") || "/";
  const target = PUBLIC_ALIASES.get(clean) || clean;
  if (Object.hasOwn(publicPageMeta, target)) return target;
  if (!u.search && target.startsWith("/c/")) {
    const id = target.slice(3);
    if (publicExampleForId(id) && Object.hasOwn(collections || {}, id) && collections[id]) return target;
  }
  return null;
}

function sendPublicSitemap(req, res, collections) {
  const urls = [
    ...Object.keys(publicPageMeta).map((pathname) => CANONICAL_ORIGIN + pathname),
    ...existingPublicExamples(collections).map((entry) => entry[2])
  ];
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map((url) => "  <url><loc>" + url + "</loc></url>").join("\n") +
    "\n</urlset>\n";
  return sendStaticPayload(req, res, Buffer.from(xml, "utf8"), ".xml");
}

module.exports = { CANONICAL_ORIGIN, parseOriginTarget, canonicalPublicPath, sendPublicSitemap };
