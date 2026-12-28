"use strict";

// Почта: транспорт SMTP по каналам и сжатие inline-стилей HTML-писем.
// Перенесено из server.js без изменений логики.

const { createMailTransportFactory } = require("../mail");

const mailTransportFactory = createMailTransportFactory();
const resetMailTransport = (channel) => mailTransportFactory.getTransport(channel);
const mailFrom = (channel) => mailTransportFactory.getFrom(channel);
// The collection editor copies computed browser styles into the email HTML.
// That can inflate the message to 100+ KB and cause Gmail to clip the footer.
// Keep only properties that materially affect email rendering; discard editor
// layout/debug properties (flex/grid/inset/opacity/etc.) before sending.
const emailStyleProperties = new Set([
  "display",
  "width",
  "max-width",
  "margin",
  "padding",
  "background",
  "background-color",
  "color",
  "font",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "text-align",
  "text-decoration",
  "vertical-align",
  "border",
  "border-top",
  "border-bottom",
  "border-collapse",
  "table-layout",
  "border-radius",
  "white-space",
  "overflow-wrap"
]);
const collectionTableStyleProperties = new Set(["height", "word-break", "word-wrap", "box-sizing", "object-fit"]);
function compactEmailHtmlStyles(html) {
  const source = String(html);
  // Only the dedicated collection renderers need these extra properties.
  // Other templates retain the previously deployed style compaction.
  const tableEmail =
    /\bclass\s*=\s*["'][^"']*\b(?:tb-table-email|tb-modern-email|tb-editorial-email|tb-atlas-email|tb-route-email)\b[^"']*["']/i.test(
      source
    );
  const editorialEmail = /\bclass\s*=\s*["'][^"']*\btb-editorial-email\b[^"']*["']/i.test(source);
  return source.replace(/\sstyle\s*=\s*(["'])[\s\S]*?\1/gi, (match, quote) => {
    const raw = match.slice(match.indexOf(quote) + 1, -1),
      kept = [];
    for (const declaration of raw.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 1) continue;
      const name = declaration.slice(0, colon).trim().toLowerCase(),
        value = declaration.slice(colon + 1).trim();
      if (
        (!emailStyleProperties.has(name) &&
          !(tableEmail && collectionTableStyleProperties.has(name)) &&
          !(editorialEmail && ["letter-spacing", "text-transform", "padding-top", "margin-top"].includes(name))) ||
        !value ||
        /expression\s*\(|javascript\s*:/i.test(value)
      )
        continue;
      kept.push(name + ":" + value);
    }
    return kept.length ? " style=" + quote + kept.join(";") + quote : "";
  });
}

module.exports = { mailTransportFactory, resetMailTransport, mailFrom, emailStyleProperties, compactEmailHtmlStyles };
