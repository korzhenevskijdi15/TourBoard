"use strict";
const API_BASE = "https://tourboard.online";
async function refreshBadge() {
  try {
    const { offers = [] } = await chrome.storage.local.get({ offers: [] });
    const n = offers.length;
    await chrome.action.setBadgeText({ text: n ? (n > 99 ? "99+" : String(n)) : "" });
    await chrome.action.setBadgeBackgroundColor({ color: "#6254a5" });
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

// Only an active, server-confirmed onboarding run may display a hint. The marker contains no user,
// client, or offer information. Revalidate it against the current authenticated browser session.
const FIRST_RUN_KEY = "firstRunGuide";
function firstRunCabinet(sender) {
  try {
    const url = new URL(sender.url);
    return url.origin === API_BASE && (url.pathname === "/cabinet" || url.pathname.startsWith("/edit"));
  } catch {
    return false;
  }
}
function firstRunTourvisor(sender) {
  try {
    const url = new URL(sender.url);
    return ["https:", "http:"].includes(url.protocol) && /^(?:www\.|pro\.)?tourvisor\.ru$/i.test(url.hostname);
  } catch {
    return false;
  }
}
function firstRunPopup(sender) {
  return sender.url === chrome.runtime.getURL("popup.html");
}
async function firstRunServer(action, runId) {
  const response = await fetch(API_BASE + "/api/auth/onboarding", {
    credentials: "include",
    cache: "no-store",
    ...(action
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, runId }) }
      : {})
  });
  if (!response.ok && response.status >= 500) throw new Error("Onboarding service unavailable");
  return response.ok ? response.json() : null;
}
async function firstRunStatus() {
  const marker = (await chrome.storage.local.get(FIRST_RUN_KEY))[FIRST_RUN_KEY];
  if (!marker || marker.expiresAt <= Date.now()) return { ready: false };
  const state = await firstRunServer();
  if (!state || state.step !== "collect" || state.mode !== "extension" || state.runId !== marker.runId) {
    await chrome.storage.local.remove(FIRST_RUN_KEY);
    return { ready: false };
  }
  return { ready: true, added: marker.added === true };
}
async function firstRunMessage(message, sender) {
  const action = message.type;
  if (action === "tourboard:first-run-begin" && firstRunCabinet(sender)) {
    const state = await firstRunServer();
    if (!state || state.step !== "collect" || state.mode !== "extension" || state.runId !== message.runId)
      return { ready: false };
    const old = (await chrome.storage.local.get(FIRST_RUN_KEY))[FIRST_RUN_KEY];
    await chrome.storage.local.set({
      [FIRST_RUN_KEY]: {
        runId: state.runId,
        added: old?.runId === state.runId && old.added === true,
        expiresAt: Date.now() + 86400000
      }
    });
    return { ready: true };
  }
  if (action === "tourboard:first-run-end" && firstRunCabinet(sender)) {
    // Removing a local marker is safe even if a different tab has already finished.
    await chrome.storage.local.remove(FIRST_RUN_KEY);
    return { ready: true };
  }
  if (!firstRunTourvisor(sender) && !firstRunPopup(sender)) return { ready: false };
  const status = await firstRunStatus();
  if (!status.ready) return status;
  const marker = (await chrome.storage.local.get(FIRST_RUN_KEY))[FIRST_RUN_KEY];
  if (!marker) return { ready: false };
  if (action === "tourboard:first-run-added" && firstRunTourvisor(sender)) {
    await chrome.storage.local.set({ [FIRST_RUN_KEY]: { ...marker, added: true } });
    return { ready: true, added: true };
  }
  if (action === "tourboard:first-run-skip") {
    const state = await firstRunServer("skip", marker.runId);
    if (!state || !["skipped", "done", "inactive"].includes(state.step))
      return { ready: true, failure: true, added: status.added };
    await chrome.storage.local.remove(FIRST_RUN_KEY);
    return { ready: false };
  }
  return action === "tourboard:first-run-status" ? status : { ready: false };
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message?.type?.startsWith("tourboard:first-run-")) return;
  firstRunMessage(message, sender)
    .then(respond)
    .catch(() => respond({ ready: false, failure: true }));
  return true;
});
