#!/usr/bin/env node
"use strict";
// Автотест окна расширения в новом дизайне (extension-new/popup.html): компактный список,
// удаление с «Вернуть», сортировка, раскрытая карточка и сохранение через общий поиск.
// chrome.* и запросы к серверу подменяются, сеть не нужна.

const assert = require("assert/strict");
const path = require("path");
const { chromium } = require("playwright");

const POPUP = "file://" + path.join(__dirname, "..", "extension-new", "popup.html");

const COLLECTIONS = [
  {
    id: "col-turkey",
    title: "Турция, январь",
    offerCount: 3,
    updatedAt: "2026-11-30T10:00:00.000Z",
    sent: true,
    clientId: "client-1",
    client: { id: "client-1", name: "Иван Петров", phone: "+7 900 111-22-33" }
  },
  {
    id: "col-egypt",
    title: "Египет на майские",
    offerCount: 1,
    updatedAt: "2026-11-20T10:00:00.000Z",
    sent: false,
    clientId: "client-2",
    client: { id: "client-2", name: "Анна Смирнова", phone: "" }
  },
  { id: "col-old", title: "Старая", offerCount: 2, archivedAt: "2026-10-01T00:00:00.000Z", client: null }
];

// Подмена chrome.* и fetch внутри страницы popup.
function stubs({ offers, collections, guide = false }) {
  let guideActive = guide;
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
    runtime: {
      getURL: (x) => x,
      sendMessage: async (message) => {
        if (message?.type === "tourboard:first-run-skip") guideActive = false;
        if (message?.type?.startsWith("tourboard:first-run-")) return { ready: guideActive, added: guideActive };
      }
    }
  };
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
  window.fetch = async (url, options = {}) => {
    const u = new URL(url),
      body = options.body ? JSON.parse(options.body) : null;
    window.__requests.push({ method: options.method || "GET", path: u.pathname, body });
    if (u.pathname === "/api/extension/branding") return reply({ authenticated: true, companyName: "Тест" });
    if (u.pathname === "/api/clients" && options.method === "POST")
      return reply({ id: "client-new", name: body.name, phone: body.phone, email: body.email }, 201);
    if (u.pathname === "/api/clients")
      return reply([
        { id: "client-3", name: "Олег Новиков", createdAt: "2026-10-01T10:00:00.000Z" },
        { id: "client-1", name: "Иван Петров", phone: "+7 900 111-22-33" },
        { id: "client-2", name: "Анна Смирнова", email: "anna@example.ru" }
      ]);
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
  {
    hotel: "Rixos",
    price: "245 300",
    currency: "RUB",
    fingerprint: "fp-1",
    date: "14.06.2027",
    nights: "7",
    meal: "UAI",
    departureCity: "Москва",
    room: "Deluxe",
    adults: "2",
    children: "1",
    childAges: ["7 лет"],
    source: "Турвизор"
  },
  { hotel: "Titanic", price: "180 000", currency: "RUB", fingerprint: "fp-2" },
  { hotel: "Delphin", price: "199 000", currency: "RUB", fingerprint: "fp-3" }
];

async function openPopup(browser, guide = false) {
  const page = await browser.newPage({ viewport: { width: 720, height: 492 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(stubs, { offers: OFFERS, collections: COLLECTIONS, guide });
  await page.goto(POPUP);
  await page.waitForSelector(".offer");
  return { page, errors };
}
const stored = (page) => page.evaluate(() => window.__store);

async function listAndUndo(browser) {
  const { page, errors } = await openPopup(browser);
  assert.equal(await page.textContent("#count"), "3 тура");
  assert.equal(await page.textContent("#priceRange"), "· от 180 000 руб. до 245 300 руб.");
  assert.equal(await page.textContent("#save"), "Сохранить 3 тура для клиента");
  const meta = await page.textContent('.offer[data-index="0"] .offer-meta');
  assert.equal(meta, "14 июн · 7 ночей · UAI · Москва ✈");
  assert.equal(await page.textContent('.offer[data-index="0"] .offer-sub'), "Deluxe · 2 взр. + 1 реб. (7 лет)");
  assert.equal(await page.locator(".thumb-missing").count(), 3, "tours without a photo are marked");
  // Удаление без подтверждения, с «Вернуть».
  await page.click('.offer[data-index="1"] [data-remove]');
  await page.waitForSelector("#toast:not([hidden])");
  assert.equal(await page.textContent("#toastText"), "Titanic убран из подборки");
  assert.deepEqual(
    (await stored(page)).offers.map((o) => o.hotel),
    ["Rixos", "Delphin"]
  );
  await page.click("#toastUndo");
  await page.waitForFunction(() => window.__store.offers.length === 3);
  assert.deepEqual(
    (await stored(page)).offers.map((o) => o.hotel),
    ["Rixos", "Titanic", "Delphin"]
  );
  // Очистка тоже отменяется.
  await page.click("#clear");
  await page.waitForFunction(() => window.__store.offers.length === 0);
  assert.equal(await page.isVisible(".empty"), true);
  await page.click("#toastUndo");
  await page.waitForFunction(() => window.__store.offers.length === 3);
  // Сортировка по цене.
  await page.click('.chip[data-sort="price-asc"]');
  await page.waitForFunction(() => window.__store.offerSortMode === "price-asc");
  assert.deepEqual(
    (await stored(page)).offers.map((o) => o.hotel),
    ["Titanic", "Delphin", "Rixos"]
  );
  assert.equal(await page.getAttribute('.chip[data-sort="price-asc"]', "aria-pressed"), "true");
  assert.deepEqual(errors, []);
  await page.close();
}

async function editCard(browser) {
  const { page, errors } = await openPopup(browser);
  await page.click('.offer[data-index="0"] [data-toggle]');
  await page.waitForSelector('.offer[data-index="0"].expanded');
  await page.fill('.offer[data-index="0"] [data-field="discountPercent"]', "10");
  await page.press('.offer[data-index="0"] [data-field="discountPercent"]', "Tab");
  await page.waitForFunction(() => window.__store.offers[0].discountPercent === "10");
  assert.equal(await page.textContent('.offer[data-index="0"] .client-price b'), "220 770 руб.");
  await page.fill('.offer[data-index="0"] [data-field="nights"]', "10");
  await page.press('.offer[data-index="0"] [data-field="nights"]', "Tab");
  await page.waitForFunction(() => window.__store.offers[0].nights === "10");
  assert.equal((await stored(page)).offers[0].endDate, "24.06.2027", "the end date follows the nights");
  await page.click('.offer[data-index="0"] [data-phrase="Лучшая цена"]');
  await page.waitForFunction(() => window.__store.offers[0].comment === "Лучшая цена.");
  assert.equal(await page.isVisible('.offer[data-index="0"].expanded'), true, "the card stays open after edits");
  // «+ фото» раскрывает карточку на поле ссылки на фото.
  await page.click('.offer[data-index="2"] [data-photo]');
  await page.waitForSelector('.offer[data-index="2"] details.more[open]');
  await page.fill('.offer[data-index="2"] [data-field="customImage"]', "https://example.com/delphin.jpg");
  await page.press('.offer[data-index="2"] [data-field="customImage"]', "Tab");
  await page.waitForFunction(() => window.__store.offers[2].image === "https://example.com/delphin.jpg");
  assert.equal(await page.locator('.offer[data-index="2"] img.thumb').count(), 1);
  assert.deepEqual(errors, []);
  await page.close();
}

async function saveForClient(browser) {
  const { page, errors } = await openPopup(browser);
  await page.click("#save");
  await page.waitForSelector("#clientModal:not([hidden])");
  assert.equal(await page.textContent("#clientModalTitle"), "Кому сохранить 3 тура?");
  assert.equal(await page.isDisabled("#confirmSave"), true);
  // Без поиска — два последних клиента (по недавним подборкам) и две последние подборки.
  const shown = await page.$$eval(".save-option", (els) => els.map((el) => el.dataset.kind + ":" + el.dataset.id));
  assert.deepEqual(shown, ["client:client-1", "client:client-2", "collection:col-turkey", "collection:col-egypt"]);
  await page.fill("#saveSearch", "петров");
  assert.equal(await page.locator('.save-option[data-kind="client"]').count(), 1);
  assert.equal(await page.locator('.save-option[data-kind="collection"]').count(), 1, "collections of that client too");
  await page.click('.save-option[data-kind="client"]');
  assert.equal(await page.textContent("#confirmSave"), "Сохранить для: Иван Петров");
  await page.click("#confirmSave");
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

async function addToExisting(browser) {
  const { page, errors } = await openPopup(browser);
  await page.click("#save");
  await page.waitForSelector("#clientModal:not([hidden])");
  assert.equal(await page.locator('.save-option[data-id="col-old"]').count(), 0, "archived collections are hidden");
  await page.fill("#saveSearch", "турц");
  await page.click('.save-option[data-id="col-turkey"]');
  assert.equal(await page.textContent("#confirmSave"), "Добавить в «Турция, январь»");
  await page.click("#confirmSave");
  await page.waitForFunction(() => window.__tabs.length === 1);
  const state = await page.evaluate(() => ({
    requests: window.__requests.filter((r) => r.method === "POST"),
    store: window.__store,
    status: document.getElementById("saveStatus").textContent
  }));
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].path, "/api/collections/col-turkey/offers");
  assert.deepEqual(state.requests[0].body, { offers: OFFERS });
  assert.deepEqual(state.store.offers, []);
  assert.equal(
    state.status,
    "В «Турция, январь» добавлено 2 тура, теперь их 5. Уже были в подборке: 1. Открываем подборку…"
  );
  assert.deepEqual(errors, []);
  await page.close();
}

async function createClient(browser) {
  const { page, errors } = await openPopup(browser);
  await page.click("#save");
  await page.waitForSelector("#clientModal:not([hidden])");
  await page.fill("#saveSearch", "8 999 123-45-67");
  assert.equal(await page.textContent("#showCreateClient"), "+ Новый клиент «8 999 123-45-67»");
  await page.click("#showCreateClient");
  assert.equal(await page.inputValue('#popupCreateClientForm [name="phone"]'), "+7 (999) 123-45-67");
  await page.fill('#popupCreateClientForm [name="name"]', "Олег");
  await page.click('#popupCreateClientForm [type="submit"]');
  await page.waitForFunction(() => document.getElementById("confirmSave").textContent === "Сохранить для: Олег");
  const request = await page.evaluate(() =>
    window.__requests.find((r) => r.method === "POST" && r.path === "/api/clients")
  );
  assert.equal(request.body.phone, "+7 (999) 123-45-67");
  assert.deepEqual(errors, []);
  await page.close();
}

async function onboardingPopup(browser) {
  const ordinary = await openPopup(browser);
  assert.equal(await ordinary.page.locator(".tb-popup-guide").count(), 0);
  await ordinary.page.close();
  const { page, errors } = await openPopup(browser, true);
  await page.waitForSelector(".tb-popup-guide");
  assert.match(await page.textContent(".tb-popup-guide"), /Сохраните подборку/);
  await page.locator(".tb-popup-guide button").click();
  await page.waitForSelector(".tb-popup-guide", { state: "detached" });
  await page.click("#save");
  await page.waitForSelector("#clientModal:not([hidden])");
  assert.deepEqual(errors, []);
  await page.close();
}
(async () => {
  const browser = await chromium.launch();
  let failed = 0;
  for (const [name, run] of [
    ["новый popup: список, удаление и очистка с «Вернуть», сортировка", listAndUndo],
    ["новый popup: раскрытая карточка", editCard],
    ["новый popup: сохранение для клиента через поиск", saveForClient],
    ["новый popup: добавить в существующую через поиск", addToExisting],
    ["новый popup: новый клиент из строки поиска", createClient],
    ["новый popup: однократное обучение и пропуск", onboardingPopup]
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
