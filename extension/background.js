"use strict";
const API_BASE = "https://tourboard.online";
async function refreshBadge() {
  try {
    const { offers = [] } = await chrome.storage.local.get({ offers: [] });
    const n = offers.length;
    await chrome.action.setBadgeText({ text: n ? (n > 99 ? "99+" : String(n)) : "" });
    await chrome.action.setBadgeBackgroundColor({ color: "#1769e0" });
    await chrome.action.setBadgeTextColor({ color: "#ffffff" });
  } catch (e) {
    console.warn("[TourBoard] badge update failed", e);
  }
}
chrome.runtime.onInstalled.addListener(refreshBadge);
chrome.runtime.onStartup.addListener(refreshBadge);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.offers) refreshBadge();
});
refreshBadge();

// Отчёты о сбоях парсеров (см. shared.js). Content-скрипты работают на сайтах операторов
// и не могут сами обратиться к tourboard.online, поэтому отчёт отправляет background.
// Одинаковый сбой (сайт + тип + поля + версия) отправляется не чаще раза в сутки.
const REPORT_INTERVAL = 24 * 60 * 60 * 1000;
async function sendParserProblem(payload) {
  const key = [payload.site, payload.parser, payload.kind, (payload.fields || []).join(","), payload.version].join("|");
  const { parserReportsSent = {} } = await chrome.storage.local.get({ parserReportsSent: {} });
  const now = Date.now();
  for (const [k, at] of Object.entries(parserReportsSent)) if (now - at > REPORT_INTERVAL) delete parserReportsSent[k];
  if (parserReportsSent[key]) return;
  parserReportsSent[key] = now;
  await chrome.storage.local.set({ parserReportsSent });
  try {
    await fetch(API_BASE + "/api/extension/parser-reports", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  } catch (e) {
    console.warn("[TourBoard] parser report failed", e);
  }
}
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "tourboard:parser-problem" && message.payload) sendParserProblem(message.payload);
});
