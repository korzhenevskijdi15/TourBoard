"use strict";

// Link cards are read by external crawlers before the client page's JS runs.
// Use only public offer information, never the editable collection title,
// client details, comments, prices, dates or contact information.
function sharedLocation(offers, clientName) {
  if (!offers.length) return "";
  const places = offers.map((offer) =>
    typeof offer?.location === "string" ? offer.location.trim().replace(/\s+/g, " ") : ""
  );
  const first = places[0];
  if (!first || first.length > 55 || places.some((place) => place.toLowerCase() !== first.toLowerCase())) return "";
  // The location field can contain a detailed address or arbitrary text.
  // Limit previews to a short geographic label without numbers, URLs or contacts.
  if (!/^\p{L}[\p{L}\p{M} ,’'\-–]+$/u.test(first) || /\b(?:street|road|avenue)\b/i.test(first)) return "";
  const normalized = first.toLowerCase().replace(/ё/g, "е");
  if (/(?:^|[ ,])(?:ул|улица|проспект|переулок|дом)(?:[ ,]|$)/i.test(normalized)) return "";
  // A manually entered location should not accidentally repeat the client's name.
  const nameParts =
    String(clientName || "")
      .toLowerCase()
      .replace(/ё/g, "е")
      .match(/\p{L}+/gu) || [];
  const placeParts = normalized.match(/\p{L}+/gu) || [];
  if (nameParts.some((part) => part.length >= 2 && placeParts.includes(part))) return "";
  return first;
}

function safeImageUrl(value, publicUrl) {
  if (typeof value !== "string") return "";
  const raw = value.trim();
  if (!raw || raw.length > 2000 || /[\u0000-\u0020\u007f\\]/.test(raw)) return "";
  if (!/^https?:\/\//i.test(raw) && !/^\/(?!\/)/.test(raw)) return "";
  try {
    const base = new URL(publicUrl);
    const url = new URL(raw, base);
    if (url.username || url.password) return "";
    // Do not instruct the preview crawler to read intranet addresses or
    // non-HTTPS external resources. Relative URLs must resolve to our site.
    if (url.origin !== base.origin) {
      if (url.protocol !== "https:" || !url.hostname.includes(".") || /^(?:\d+\.|\[)/.test(url.hostname)) return "";
      if (/(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(url.hostname)) return "";
    } else {
      if (!["http:", "https:"].includes(url.protocol)) return "";
      // Only our static image assets, not analytics or other dynamic routes.
      if (!url.pathname.startsWith("/images/") || !/\.(?:jpe?g|png|webp|gif|avif)$/i.test(url.pathname)) return "";
    }
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

function collectionPreviewMeta({ collection, collectionId, publicUrl, shareToken, clientName }) {
  const offers = Array.isArray(collection?.offers)
    ? collection.offers.filter((offer) => offer && typeof offer === "object")
    : [];
  const location = sharedLocation(offers, clientName);
  const title = location ? "Подборка отдыха — " + location : "Подборка отдыха";
  const count = offers.length;
  const last = count % 10,
    lastTwo = count % 100;
  const word =
    last === 1 && lastTwo !== 11
      ? "вариант"
      : last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)
        ? "варианта"
        : "вариантов";
  const description = count ? count + " " + word + " размещения · Посмотреть предложения" : "Посмотреть подборку";
  let image = "";
  for (const offer of offers) {
    for (const candidate of [offer.customImage, offer.image, offer.sourceImage]) {
      image = safeImageUrl(candidate, publicUrl);
      if (image) break;
    }
    if (image) break;
  }
  // The URL used by the card must keep the original tracked link, if any.
  // The caller validates that the token belongs to this collection.
  const url =
    publicUrl + (shareToken ? "/s/" + encodeURIComponent(shareToken) : "/c/" + encodeURIComponent(collectionId));
  return { title, description, image, url };
}

function applyCollectionPreview(html, meta) {
  const safe = (value) =>
    String(value).replace(
      /[&<>"']/g,
      (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
    );
  const tags = [
    ["name", "description", meta.description],
    ["property", "og:title", meta.title],
    ["property", "og:description", meta.description],
    ["property", "og:type", "website"],
    ["property", "og:url", meta.url],
    ["name", "twitter:card", meta.image ? "summary_large_image" : "summary"],
    ["name", "twitter:title", meta.title],
    ["name", "twitter:description", meta.description]
  ];
  if (meta.image) tags.push(["property", "og:image", meta.image], ["name", "twitter:image", meta.image]);
  return html
    .replace(/<title>[^<]*<\/title>/i, () => "<title>" + safe(meta.title) + "</title>")
    .replace(
      /<\/head>/i,
      () =>
        tags.map(([attr, key, value]) => `<meta ${attr}="${key}" content="${safe(value)}">`).join("\n") + "\n</head>"
    );
}

module.exports = { collectionPreviewMeta, applyCollectionPreview };
