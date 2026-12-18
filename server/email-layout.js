"use strict";

// Common layout of TourBoard service emails: a white card with the logo on a light background,
// in the style of the public site. Email clients ignore <style> and flexbox, so everything is
// built from tables with inline styles.

const { PUBLIC_URL } = require("./services/config");

const FONT = "Inter, 'Segoe UI', Roboto, Arial, sans-serif";
const COLORS = {
  ink: "#1f1f1f",
  text: "#3c4043",
  muted: "#5f6368",
  faint: "#80868b",
  primary: "#4b2fb5",
  tonal: "#f3f0fc",
  surface: "#f8f9fa",
  line: "#e8eaed",
  page: "#f1f3f4"
};
const CHIPS = {
  purple: ["#f3f0fc", "#4b2fb5"],
  green: ["#e6f4ea", "#137333"],
  amber: ["#fef7e0", "#9a5200"],
  red: ["#fce8e6", "#a50e0e"]
};

function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]
  );
}

// Text blocks take ready HTML: escape user data before passing it in.
function paragraph(html, { size = 16, color = COLORS.text, margin = "0 0 16px" } = {}) {
  return (
    '<p style="margin:' + margin + ";font-size:" + size + "px;line-height:1.6;color:" + color + '">' + html + "</p>"
  );
}

function fine(html) {
  return paragraph(html, { size: 13, color: COLORS.faint, margin: "24px 0 0" });
}

function button(text, url) {
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0"><tr><td style="border-radius:999px;background:' +
    COLORS.primary +
    '"><a href="' +
    escapeHtml(url) +
    '" style="display:inline-block;padding:14px 28px;border-radius:999px;background:' +
    COLORS.primary +
    ";color:#ffffff;font-family:" +
    FONT +
    ';font-size:16px;font-weight:500;line-height:1.2;text-decoration:none">' +
    escapeHtml(text) +
    "</a></td></tr></table>"
  );
}

function chip(text, kind = "purple") {
  const [background, color] = CHIPS[kind] || CHIPS.purple;
  return (
    '<p style="margin:0 0 16px"><span style="display:inline-block;padding:5px 12px;border-radius:999px;background:' +
    background +
    ";color:" +
    color +
    ';font-size:13px;font-weight:500;line-height:1.4">' +
    escapeHtml(text) +
    "</span></p>"
  );
}

function sectionLabel(text) {
  return (
    '<p style="margin:28px 0 4px;font-size:13px;font-weight:500;letter-spacing:0.02em;text-transform:uppercase;color:' +
    COLORS.primary +
    '">' +
    escapeHtml(text) +
    "</p>"
  );
}

// Rows of "label: value" pairs; both are plain text.
function infoRows(rows) {
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;font-size:15px;line-height:1.45">' +
    rows
      .map(
        ([label, value]) =>
          '<tr><td style="padding:10px 12px 10px 0;width:42%;vertical-align:top;color:' +
          COLORS.muted +
          ";border-bottom:1px solid " +
          COLORS.line +
          '">' +
          escapeHtml(label) +
          '</td><td style="padding:10px 0;vertical-align:top;font-weight:500;color:' +
          COLORS.ink +
          ";border-bottom:1px solid " +
          COLORS.line +
          ';word-break:break-word">' +
          escapeHtml(value) +
          "</td></tr>"
      )
      .join("") +
    "</table>"
  );
}

// A highlighted block: a big value with a small caption (an end date, a code).
function highlight({ label = "", value, note = "", tonal = false, code = false }) {
  const background = tonal ? COLORS.tonal : COLORS.surface;
  const valueStyle = code
    ? "font-size:40px;letter-spacing:14px;color:" + COLORS.primary + ";text-align:center"
    : "font-size:24px;color:" + COLORS.ink;
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:8px 0 24px;border-collapse:separate"><tr><td style="padding:20px 22px;border-radius:18px;background:' +
    background +
    '">' +
    (label
      ? '<div style="font-size:13px;line-height:1.4;color:' + COLORS.muted + '">' + escapeHtml(label) + "</div>"
      : "") +
    '<div style="margin-top:2px;font-weight:500;line-height:1.25;' +
    valueStyle +
    '">' +
    escapeHtml(value) +
    "</div>" +
    (note
      ? '<div style="margin-top:6px;font-size:12px;line-height:1.4;color:' +
        COLORS.muted +
        '">' +
        escapeHtml(note) +
        "</div>"
      : "") +
    "</td></tr></table>"
  );
}

// A soft gray box for a side note with a link.
function noteBox(html) {
  return (
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:separate"><tr><td style="padding:20px 22px;border-radius:18px;background:' +
    COLORS.surface +
    '">' +
    html +
    "</td></tr></table>"
  );
}

function link(text, url) {
  return (
    '<a href="' +
    escapeHtml(url) +
    '" style="color:' +
    COLORS.primary +
    ';font-weight:500;text-decoration:none">' +
    escapeHtml(text) +
    "</a>"
  );
}

function strong(text) {
  return '<strong style="font-weight:600;color:' + COLORS.ink + '">' + escapeHtml(text) + "</strong>";
}

// The whole email document. `body` is ready HTML, `title` and `footerNote` are plain text.
function emailLayout({
  title,
  preheader = "",
  body,
  footerNote = "Автоматическое уведомление сервиса TourBoard.",
  chipText,
  chipKind
}) {
  return (
    '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><style>@media (max-width:520px){.tb-card{padding:28px 22px !important;border-radius:22px !important}.tb-title{font-size:24px !important}}</style><title>' +
    escapeHtml(title) +
    '</title></head><body style="margin:0;padding:0;background:' +
    COLORS.page +
    '">' +
    (preheader
      ? '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">' +
        escapeHtml(preheader) +
        "</div>"
      : "") +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:' +
    COLORS.page +
    ";font-family:" +
    FONT +
    '"><tr><td align="center" style="padding:32px 12px 40px">' +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;border-collapse:separate"><tr><td class="tb-card" style="padding:40px;border-radius:28px;background:#ffffff;font-family:' +
    FONT +
    ";color:" +
    COLORS.text +
    '">' +
    '<a href="' +
    PUBLIC_URL +
    '/" style="text-decoration:none"><img src="' +
    PUBLIC_URL +
    '/logo/tourboard-logo.png" width="140" height="32" alt="TourBoard" style="display:block;width:140px;height:32px;border:0;margin:0 0 32px"></a>' +
    (chipText ? chip(chipText, chipKind) : "") +
    '<h1 class="tb-title" style="margin:0 0 16px;font-size:28px;line-height:1.2;letter-spacing:-0.02em;font-weight:500;color:' +
    COLORS.ink +
    '">' +
    escapeHtml(title) +
    "</h1>" +
    body +
    "</td></tr>" +
    '<tr><td align="center" style="padding:24px 16px 0;font-family:' +
    FONT +
    ";font-size:12px;line-height:1.6;color:" +
    COLORS.faint +
    '">' +
    escapeHtml(footerNote) +
    "<br>" +
    link("tourboard.online", PUBLIC_URL + "/") +
    " · " +
    link("Политика обработки персональных данных", PUBLIC_URL + "/privacy") +
    "<br>© " +
    new Date().getFullYear() +
    " TourBoard</td></tr></table>" +
    "</td></tr></table></body></html>"
  );
}

module.exports = {
  COLORS,
  emailLayout,
  escapeHtml,
  paragraph,
  fine,
  button,
  chip,
  sectionLabel,
  infoRows,
  highlight,
  noteBox,
  link,
  strong
};
