"use strict";
// Background onboarding state machine: Chrome API and server are mocked; no external traffic.
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const store = {};
const callbacks = [];
let server = { step: "collect", mode: "extension", runId: "test-run" };
const calls = [];
const copy = (obj) => JSON.parse(JSON.stringify(obj));
const context = vm.createContext({
  console,
  URL,
  Date,
  chrome: {
    storage: {
      local: {
        get: async (key) => (typeof key === "string" ? { [key]: store[key] } : copy(store)),
        set: async (x) => Object.assign(store, copy(x)),
        remove: async (k) => delete store[k]
      },
      onChanged: { addListener() {} }
    },
    action: {
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
      setBadgeTextColor: async () => {}
    },
    runtime: {
      getURL: (x) => "chrome-extension://test/" + x,
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: { addListener: (fn) => callbacks.push(fn) }
    }
  },
  fetch: async (url, options) => {
    calls.push({ url, options });
    assert.ok(url.startsWith("https://tourboard.online/api/auth/onboarding"));
    if (options.method === "POST") {
      const body = JSON.parse(options.body);
      if (body.action === "skip" && body.runId === server.runId) server = { step: "skipped" };
    }
    return { ok: true, json: async () => copy(server) };
  }
});
vm.runInContext(fs.readFileSync(path.join(__dirname, "../extension-new/background.js"), "utf8"), context);
const handle = context.firstRunMessage;
const cabinet = { url: "https://tourboard.online/cabinet" };
const outside = { url: "https://example.com/cabinet" };
const tour = { url: "https://tourvisor.ru/search.php" };
const popup = { url: "chrome-extension://test/popup.html" };
const msg = (action, sender, extra = {}) => handle({ type: "tourboard:first-run-" + action, ...extra }, sender);
(async () => {
  assert.equal((await msg("status", tour)).ready, false);
  assert.equal((await msg("begin", outside, { runId: "test-run" })).ready, false);
  assert.equal((await msg("begin", cabinet, { runId: "wrong" })).ready, false);
  assert.equal((await msg("begin", cabinet, { runId: "test-run" })).ready, true);
  assert.equal((await msg("status", tour)).added, false);
  assert.equal((await msg("status", outside)).ready, false);
  assert.equal((await msg("added", tour)).added, true);
  assert.equal((await msg("status", popup)).added, true);
  assert.equal((await msg("begin", cabinet, { runId: "test-run" })).ready, true);
  assert.equal((await msg("status", popup)).added, true, "continuing an active run preserves progress");
  assert.equal((await msg("skip", popup)).ready, false);
  assert.equal(server.step, "skipped");
  assert.equal((await msg("begin", cabinet, { runId: "test-run" })).ready, false, "a skipped account cannot restart");
  assert.equal((await msg("status", tour)).ready, false);
  server = { step: "collect", mode: "extension", runId: "new-run" };
  assert.equal((await msg("begin", cabinet, { runId: "new-run" })).ready, true);
  server = { step: "collect", mode: "extension", runId: "another-user" };
  assert.equal((await msg("skip", tour)).ready, false, "a stale marker may not skip another user's run");
  assert.equal(server.step, "collect");
  assert.equal(store.firstRunGuide, undefined);
  assert.ok(calls.every((c) => c.options.credentials === "include"));
  // Test the first-party content-script bridge separately from the aggregator parsers.
  const messages = [],
    handlers = {},
    bridgeCalls = [];
  const window = {
    addEventListener: (type, fn) => {
      handlers[type] = fn;
    },
    postMessage: (data, origin) => messages.push({ data, origin })
  };
  window.top = window;
  const bridgeContext = vm.createContext({
    window,
    location: { origin: "https://tourboard.online" },
    chrome: {
      runtime: {
        sendMessage: async (m) => {
          bridgeCalls.push(m);
          return { ready: true };
        }
      }
    }
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../extension-new/onboarding-bridge.js"), "utf8"),
    bridgeContext
  );
  const event = (type, extra = {}) => ({
    source: window,
    origin: "https://tourboard.online",
    data: { type, nonce: "nonce", ...extra }
  });
  await handlers.message({ ...event("tb-first-run-ping"), origin: "https://example.com" });
  assert.equal(messages.length, 0);
  await handlers.message(event("tb-first-run-ping"));
  assert.equal(messages[0].data.ready, true);
  assert.equal(messages[0].data.protocol, 1);
  assert.equal(bridgeCalls.length, 0);
  await handlers.message(event("tb-first-run-begin", { runId: "new-run" }));
  assert.equal(bridgeCalls[0].runId, "new-run");
  assert.equal(messages[1].origin, "https://tourboard.online");
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../extension-new/manifest.json"), "utf8"));
  assert.ok(
    manifest.content_scripts.some(
      (x) =>
        x.js.length === 1 &&
        x.js[0] === "onboarding-bridge.js" &&
        x.matches.includes("https://tourboard.online/cabinet*")
    )
  );
  console.log(
    "Extension first run: initial state, authorized bridge, successful addition, skip/restart, user switch and sender isolation passed."
  );
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
