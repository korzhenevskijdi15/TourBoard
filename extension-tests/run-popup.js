#!/usr/bin/env node
"use strict";
// Автотест окна расширения (popup): сохранение новой подборки и «Добавить в существующую».
// popup.html открывается из папки extension, chrome.* и запросы к серверу подменяются,
// так что ни сеть, ни настоящий сервер не нужны.

const assert = require("assert/strict");
const path = require("path");
const { chromium } = require("playwright");

const POPUP = "file://" + path.join(__dirname, "..", "extension", "popup.html");

const COLLECTIONS = [
  {
    id: "col-turkey",
    title: "Турция, январь",
    offerCount: 3,
    updatedAt: "2026-11-30T10:00:00.000Z",
    sent: true,
    client: { name: "Иван Петров", phone: "+7 900 111-22-33" }
  },
  {
    id: "col-egypt",
    title: "Египет на майские",
    offerCount: 1,
    updatedAt: "2026-11-20T10:00:00.000Z",
    sent: false,
    client: { name: "Анна Смирнова", phone: "" }
  },
  { id: "col-old", title: "Старая", offerCount: 2, archivedAt: "2026-10-01T00:00:00.000Z", client: null }
];

// Подмена chrome.* и fetch внутри страницы popup.
function stubs({ offers, collections }) {
  const store = { offers, collectionTitle: "Моя подборка", serverCollectionId: null };
  window.__store = store;
  window.__tabs = [];
  window.__requests = [];
  window.chrome = {
    storage: {
      local: {
        get: async (defaults) => {
          const out = {};
          for (const key in defaults) out[key] = key in store ? store[key] : defaults[key];
          return out;
        },
        set: async (values) => Object.assign(store, JSON.parse(JSON.stringify(values))),
        remove: async (key) => delete store[key]
      },
      onChanged: { addListener() {} }
    },
    tabs: { create: async (tab) => window.__tabs.push(tab) },
    runtime: { getURL: (x) => x, sendMessage: async () => {} }
  };
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
  window.fetch = async (url, options = {}) => {
    const u = new URL(url),
      body = options.body ? JSON.parse(options.body) : null;
    window.__requests.push({ method: options.method || "GET", path: u.pathname, body });
    if (u.pathname === "/api/extension/branding") return reply({ authenticated: true, companyName: "Тест" });
    if (u.pathname === "/api/clients" && options.method === "POST") return reply({ id: "client-new", ...body }, 201);
    if (u.pathname === "/api/clients") return reply([{ id: "client-1", name: "Иван Петров" }]);
    if (u.pathname === "/api/collections" && !options.method) return reply(collections);
    if (u.pathname === "/api/collections" && options.method === "POST")
      return reply({ id: "new-col", url: u.origin + "/c/new-col", crm: { dealId: "d1", dealCreated: true } }, 201);
    const add = u.pathname.match(/^\/api\/collections\/([^/]+)\/offers$/);
    if (add) {
      const item = collections.find((c) => c.id === decodeURIComponent(add[1]));
      return reply({
        id: item.id,
        url: u.origin + "/c/" + item.id,
        title: item.title,
        added: body.offers.length - 1,
        skipped: 1,
        total: item.offerCount + body.offers.length - 1,
        crm: { dealId: "d1", dealCreated: false }
      });
    }
    return reply({ error: "not found" }, 404);
  };
}

const OFFERS = [
  { hotel: "Rixos", price: "245 300", currency: "RUB", fingerprint: "fp-1" },
  { hotel: "Titanic", price: "180 000", currency: "RUB", fingerprint: "fp-2" },
  { hotel: "Delphin", price: "199 000", currency: "RUB", fingerprint: "fp-3" }
];

async function openPopup(browser) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(stubs, { offers: OFFERS, collections: COLLECTIONS });
  await page.goto(POPUP);
  await page.waitForSelector(".offer");
  return { page, errors };
}

async function addToExisting(browser) {
  const { page, errors } = await openPopup(browser);
  await page.click("#save");
  await page.waitForSelector("#clientModal:not([hidden])");
  assert.equal(await page.isVisible("#newCollectionSection"), true, "the modal opens in the «new collection» mode");

  await page.click("#modeExistingCollection");
  await page.waitForSelector(".collection-option");
  const listed = await page.$$eval(".collection-option", (els) => els.map((el) => el.innerText.replace(/\s+/g, " ")));
  assert.equal(listed.length, 2, "archived collections are not offered");
  assert.match(listed[0], /Турция, январь Иван Петров · 30\.11\.2026 · 3 тура · отправлена/);
  assert.match(listed[1], /Египет на майские Анна Смирнова · 20\.11\.2026 · 1 тур · не отправлена/);
  assert.equal(await page.isDisabled("#confirmAddToCollection"), true, "nothing is chosen yet");

  await page.fill("#collectionSearch", "анна");
  assert.equal(await page.locator(".collection-option").count(), 1, "search by client name");
  await page.fill("#collectionSearch", "турц");
  assert.equal(await page.locator(".collection-option").count(), 1, "search by title");
  await page.click('.collection-option[data-id="col-turkey"]');
  await page.click("#confirmAddToCollection");
  await page.waitForFunction(() => window.__tabs.length === 1);

  const state = await page.evaluate(() => ({
    requests: window.__requests.filter((r) => r.method === "POST"),
    tabs: window.__tabs,
    store: window.__store,
    status: document.getElementById("saveStatus").textContent,
    modalHidden: document.getElementById("clientModal").hidden
  }));
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].path, "/api/collections/col-turkey/offers");
  assert.deepEqual(
    state.requests[0].body,
    { offers: OFFERS },
    "only the tours are sent: title, client and template stay as they are"
  );
  assert.equal(state.modalHidden, true);
  assert.deepEqual(state.store.offers, [], "the local draft is cleared");
  assert.equal(state.store.serverCollectionId, null);
  assert.match(state.tabs[0].url, /\/c\/col-turkey$/, "the collection is opened");
  const notice = "В «Турция, январь» добавлено 2 тура, теперь их 5. Уже были в подборке: 1.";
  assert.equal(state.status, notice + " Открываем подборку…");
  assert.equal(state.store.lastSaveNotice.text, notice, "the result is shown again on the next open");
  assert.deepEqual(errors, []);
  await page.close();
}

async function saveNew(browser) {
  const { page, errors } = await openPopup(browser);
  await page.click("#save");
  await page.waitForSelector("#clientModal:not([hidden])");
  // Переключение туда и обратно не ломает обычное сохранение.
  await page.click("#modeExistingCollection");
  await page.click("#modeNewCollection");
  assert.equal(await page.isVisible("#existingCollectionSection"), false);
  await page.selectOption("#saveClientSelect", "client-1");
  await page.click("#confirmSaveCollection");
  await page.waitForFunction(() => window.__tabs.length === 1);
  const state = await page.evaluate(() => ({
    request: window.__requests.find((r) => r.method === "POST"),
    status: document.getElementById("saveStatus").textContent
  }));
  assert.equal(state.request.path, "/api/collections");
  assert.equal(state.request.body.clientId, "client-1");
  assert.equal(state.request.body.offers.length, 3);
  assert.equal(state.status, "Подборка сохранена, в CRM создана новая заявка. Открываем подборку…");
  assert.deepEqual(errors, []);
  await page.close();
}

async function maskedPhone(browser) {
  const { page, errors } = await openPopup(browser);
  await page.click("#save");
  await page.waitForSelector("#clientModal:not([hidden])");
  await page.click("#showCreateClient");
  const phone = page.locator('#popupCreateClientForm input[name="phone"]');
  await phone.pressSequentially("89001234567");
  assert.equal(await phone.inputValue(), "+7 (900) 123-45-67");
  await phone.press("Backspace");
  assert.equal(await phone.inputValue(), "+7 (900) 123-45-6");
  await phone.pressSequentially("7");
  await page.fill('#popupCreateClientForm [name="name"]', "Тестовый клиент");
  await page.click('#popupCreateClientForm [type="submit"]');
  await page.waitForFunction(() => window.__requests.some((r) => r.method === "POST" && r.path === "/api/clients"));
  const request = await page.evaluate(() =>
    window.__requests.find((r) => r.method === "POST" && r.path === "/api/clients")
  );
  assert.equal(request.body.phone, "+7 (900) 123-45-67");
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  for (const [name, run] of [
    ["popup: новая подборка", saveNew],
    ["popup: добавить в существующую", addToExisting],
    ["popup: телефон клиента", maskedPhone]
  ]) {
    try {
      await run(browser);
      console.log("✓ " + name);
    } catch (error) {
      failed++;
      console.log("✗ " + name + "\n  " + error.message);
    }
  }
  await browser.close();
  if (failed) process.exit(1);
})();
