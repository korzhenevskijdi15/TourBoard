"use strict";

const { publicExampleForId } = require("../public-examples");

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );

// Fail closed: only exact, clean links to existing public gallery entries.
// A share token, editor preview, missing collection, trailing slash or any other
// URL variant retains the existing noindex and the regular link-card metadata.
function exampleSeoForRequest(u, id, collection) {
  if (!collection || u.pathname !== "/c/" + id || u.search) return null;
  const entry = publicExampleForId(id);
  if (!entry) return null;
  const [heading, description, canonical, , template] = entry;
  const hotels = (Array.isArray(collection.offers) ? collection.offers : [])
    .map((offer) => (typeof offer?.hotel === "string" ? offer.hotel.trim().slice(0, 200) : ""))
    .filter(Boolean);
  return {
    heading,
    title: heading + " — пример подборки туров | TourBoard",
    description:
      description + " Пример оформления подборки туров для турагентства в TourBoard, шаблон «" + template + "».",
    canonical,
    template,
    hotels
  };
}

function applyExampleSeo(html, seo) {
  // The actual collection continues to render using its selected template.
  // Provide a useful initial summary rather than an empty loading shell:
  // /api/ is closed to search crawlers, so metadata alone is insufficient.
  const summary =
    '<section class="client-hero"><h1>' +
    escape(seo.heading) +
    "</h1><p>" +
    escape(seo.description) +
    "</p></section>" +
    (seo.hotels.length
      ? '<section class="client-offers"><h2>Варианты размещения в примере</h2><ul>' +
        seo.hotels.map((hotel) => "<li>" + escape(hotel) + "</li>").join("") +
        "</ul></section>"
      : "") +
    '<p><a href="/examples">Все примеры подборок TourBoard</a></p>';
  return (
    html
      .replace(/<meta\s+name="robots"[^>]*>/i, '<meta name="robots" content="index,follow">')
      .replace(/<title>[^<]*<\/title>/i, () => "<title>" + escape(seo.title) + "</title>")
      .replace(
        /<meta\s+name="description"[^>]*>/i,
        () => '<meta name="description" content="' + escape(seo.description) + '">'
      )
      .replace(/<\/head>/i, () => '<link rel="canonical" href="' + escape(seo.canonical) + '">\n</head>')
      .replace(
        /(<main\b[^>]*id="app"[^>]*>)[\s\S]*?(<\/main>)/i,
        (_, open, close) => open.replace(/>$/, ' data-example-seo="true">') + summary + close
      )
      // The base client document contains legacy contact placeholders, not actual
      // example-agency data. Keep the nodes for the existing JS to populate.
      .replace(/(<div class="client-header-contacts">)[\s\S]*?(<\/div>)/i, "$1$2")
      .replace(/(<div[^>]*id="clientOrgName"[^>]*>)[\s\S]*?(<\/div>)/i, "$1$2")
      .replace(/(<div[^>]*id="clientOrgAddress"[^>]*>)[\s\S]*?(<\/div>)/i, "$1$2")
      .replace(
        /<a\b([^>]*id="(?:footerVk|footerMax|footerTelegram|footerWhatsapp|clientOrgWebsite)"[^>]*)>[\s\S]*?<\/a\s*>/gi,
        (_, attrs) => "<a" + attrs.replace(/\s+href="[^"]*"/i, "") + " hidden></a>"
      )
  );
}

module.exports = { exampleSeoForRequest, applyExampleSeo };
