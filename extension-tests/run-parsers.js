#!/usr/bin/env node
"use strict";
// Автотесты парсеров расширения TourBoard.
//
// Каждый случай из cases.js открывает сохранённую страницу сайта (extension-tests/fixtures)
// по её настоящему адресу: Playwright перехватывает запрос и отдаёт файл,
// картинки подменяются заглушкой, остальные запросы блокируются, так что сеть не нужна. Затем на страницу
// подключаются content-скрипты из manifest.json (как это делает Chrome),
// тест нажимает «+ В подборку» и сверяет предложение, записанное в chrome.storage.
//
// Запуск:  npm test                     — все случаи
//          npm test -- ostrovok          — только случаи, в названии которых есть «ostrovok»
//          npm test -- --print ostrovok  — напечатать полученные предложения целиком

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const zlib = require("zlib");
const cases = require("./cases");

// Картинки сайтов подменяются серым PNG 400×300: парсеры отбрасывают фото
// меньше ~180×100, поэтому без настоящего размера фото отеля не нашлось бы.
const PLACEHOLDER_PNG = (() => {
  const width = 400,
    height = 300;
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 0;
  const raw = Buffer.alloc((width + 1) * height, 0xcc);
  for (let y = 0; y < height; y++) raw[y * (width + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
})();

// EXTENSION_DIR=extension-new проверяет копию расширения в новом дизайне теми же случаями.
const ROOT = path.resolve(__dirname, "..", process.env.EXTENSION_DIR || "extension");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
const args = process.argv.slice(2);
const print = args.includes("--print");
const filters = args.filter((a) => !a.startsWith("--"));

// Простейшее сопоставление шаблонов manifest.json ("https://*.site.ru/*").
function matchPattern(pattern, url) {
  const m = pattern.match(/^(\*|https?):\/\/([^/]+)(\/.*)$/);
  if (!m) return false;
  const u = new URL(url);
  if (m[1] !== "*" && m[1] + ":" !== u.protocol) return false;
  const host = m[2];
  if (host.startsWith("*.")) {
    const base = host.slice(2);
    if (u.hostname !== base && !u.hostname.endsWith("." + base)) return false;
  } else if (host !== u.hostname) return false;
  const re = new RegExp("^" + m[3].replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
  return re.test(u.pathname + u.search);
}

function contentScriptsFor(url) {
  const entries = manifest.content_scripts.filter((cs) => cs.matches.some((p) => matchPattern(p, url)));
  return {
    js: entries.flatMap((cs) => cs.js || []),
    css: entries.flatMap((cs) => cs.css || [])
  };
}

// Заглушка chrome.storage.local: хранит данные в window.__tbStorage.
function chromeStub() {
  const store = {};
  window.__tbStorage = store;
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const local = {
    async get(defaults) {
      if (typeof defaults === "string") defaults = { [defaults]: undefined };
      if (Array.isArray(defaults)) defaults = Object.fromEntries(defaults.map((k) => [k, undefined]));
      const out = {};
      for (const [k, v] of Object.entries(defaults || store)) out[k] = k in store ? clone(store[k]) : v;
      return out;
    },
    async set(values) {
      Object.assign(store, clone(values));
    },
    async remove(keys) {
      for (const k of [].concat(keys)) delete store[k];
    }
  };
  const listeners = [];
  local.set = async (values) => {
    const changes = Object.fromEntries(
      Object.entries(values).map(([k, v]) => [k, { oldValue: store[k], newValue: v }])
    );
    Object.assign(store, clone(values));
    for (const fn of listeners) fn(changes, "local");
  };
  // Отчёты о сбоях, которые content-скрипт отправил бы в background.js.
  window.__tbMessages = [];
  window.chrome = {
    storage: { local, onChanged: { addListener: (fn) => listeners.push(fn) } },
    runtime: {
      id: "tourboard-test",
      getManifest: () => ({ version: "test" }),
      sendMessage: async (m) => {
        window.__tbMessages.push(m);
      }
    }
  };
  // Предложения, которые уже лежат в подборке до открытия страницы (случай c.stored).
  if (window.__tbInitialOffers) store.offers = window.__tbInitialOffers;
}

// Сравнивает только поля из expect; строки — точно, RegExp — по шаблону.
function compare(actual, expected, prefix = "") {
  const errors = [];
  for (const [key, want] of Object.entries(expected)) {
    const got = actual?.[key];
    const name = prefix + key;
    if (want instanceof RegExp) {
      if (!want.test(String(got ?? ""))) errors.push(`${name}: ожидали ${want}, получили ${JSON.stringify(got)}`);
    } else if (JSON.stringify(got) !== JSON.stringify(want))
      errors.push(`${name}: ожидали ${JSON.stringify(want)}, получили ${JSON.stringify(got)}`);
  }
  return errors;
}

async function runCase(browser, c) {
  const { js, css } = contentScriptsFor(c.url);
  if (!js.length) return [`для адреса ${c.url} в manifest.json нет content-скриптов`];
  const html = fs.readFileSync(path.join(__dirname, "fixtures", c.fixture), "utf8");
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 }, locale: "ru-RU" });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("dialog", (d) => d.dismiss());
  if (c.stored)
    await page.addInitScript((offers) => {
      window.__tbInitialOffers = offers;
    }, c.stored);
  await page.addInitScript(chromeStub);
  // Даты без года парсеры относят к ближайшему будущему, поэтому «сегодня» фиксировано.
  await page.clock.setFixedTime(new Date(c.now || "2026-12-01T12:00:00+03:00"));
  await page.route("**/*", (route) => {
    const req = route.request();
    if (req.isNavigationRequest() && req.url() === c.url)
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
    if (req.resourceType() === "image")
      return route.fulfill({ status: 200, contentType: "image/png", body: PLACEHOLDER_PNG });
    return route.abort();
  });
  try {
    await page.goto(c.url, { waitUntil: "load" });
    await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode().catch(() => {}))));
    for (const file of css) await page.addStyleTag({ path: path.join(ROOT, file) });
    for (const file of js) await page.addScriptTag({ path: path.join(ROOT, file) });
    if (c.before) await c.before(page);

    const buttons = page.locator(".tsp-add-button");
    await buttons
      .first()
      .waitFor({ state: "attached", timeout: 5000 })
      .catch(() => {});
    const count = await buttons.count();
    const errors = [];
    if (c.buttons !== undefined && count !== c.buttons)
      errors.push(`кнопок «В подборку»: ожидали ${c.buttons}, получили ${count}`);
    const clicks = c.offers || [];
    for (let i = 0; i < clicks.length; i++) {
      const index = clicks[i].button ?? i;
      if (index >= count) {
        errors.push(`нет кнопки «В подборку» №${index + 1}`);
        continue;
      }
      await buttons.nth(index).click();
      await page
        .waitForFunction((n) => (window.__tbStorage.offers || []).length >= n, (c.stored || []).length + i + 1, {
          timeout: c.saved === undefined ? 3000 : 600
        })
        .catch(() => {});
    }
    const offers = await page.evaluate(() => window.__tbStorage.offers || []);
    if (print) console.log(JSON.stringify(offers, null, 1));
    const wantSaved = c.saved ?? clicks.length;
    if (offers.length !== wantSaved) {
      const status = await buttons.evaluateAll((list) => list.map((b) => b.title).filter(Boolean));
      errors.push(
        `сохранено предложений: ${offers.length}, ожидали ${wantSaved}${status.length ? " (" + status.join("; ") + ")" : ""}`
      );
    }
    clicks.forEach((want, i) => {
      if (want.expect) errors.push(...compare(offers[i], want.expect, `предложение ${i + 1} → `));
    });

    // После сохранения нажатые кнопки становятся «✓ В подборке», остальные остаются «＋ В подборку».
    const pressed = new Set(clicks.filter((want) => want.expect).map((want) => want.button ?? clicks.indexOf(want)));
    if (c.inCollection) for (const i of c.inCollection) pressed.add(i);
    await page.waitForTimeout(400);
    const states = await buttons.evaluateAll((list) =>
      list.map((b) => ({ text: b.textContent, green: b.classList.contains("tsp-in-collection") }))
    );
    const failedButtons = new Set(
      clicks.filter((want) => !want.expect).map((want) => want.button ?? clicks.indexOf(want))
    );
    states.forEach((state, i) => {
      if (failedButtons.has(i)) {
        if (state.text !== "Ошибка сохранения")
          errors.push(`кнопка №${i + 1}: ожидали «Ошибка сохранения», на кнопке «${state.text}»`);
        return;
      }
      const want = pressed.has(i);
      if (state.green !== want || state.text !== (want ? "✓ В подборке" : "＋ В подборку"))
        errors.push(
          `кнопка №${i + 1}: ожидали «${want ? "✓ В подборке" : "＋ В подборку"}», на кнопке «${state.text}»`
        );
    });

    // Отчёты о сбоях: по умолчанию их быть не должно.
    const reports = await page.evaluate(() => window.__tbMessages.map((m) => m.payload));
    const wantReports = c.reports || [];
    if (reports.length !== wantReports.length)
      errors.push(`отчётов о сбоях: ${reports.length}, ожидали ${wantReports.length}: ${JSON.stringify(reports)}`);
    wantReports.forEach((want, i) => errors.push(...compare(reports[i], want, `отчёт ${i + 1} → `)));
    // after — необязательная проверка (page) => [ошибки] после основных, например уведомление на странице.
    if (c.after) errors.push(...(await c.after(page)));
    errors.push(...pageErrors.map((e) => "ошибка JS на странице: " + e));
    return errors;
  } finally {
    await context.close();
  }
}

(async () => {
  // only — случай только для одной папки расширения («extension» или «extension-new»).
  const dir = path.basename(ROOT);
  const selected = cases.filter(
    (c) => (!c.only || c.only === dir) && (!filters.length || filters.some((f) => c.name.includes(f)))
  );
  if (!selected.length) {
    console.error("Нет подходящих случаев");
    process.exit(1);
  }
  // Каждый парсер из manifest.json должен быть покрыт случаем. Мост обучения проверяет run-onboarding.js.
  const parserEntries = manifest.content_scripts.filter(
    (cs) => !(cs.js.length === 1 && cs.js[0] === "onboarding-bridge.js")
  );
  let failed = 0,
    uncovered = 0;
  if (!filters.length) {
    const covered = new Set(cases.flatMap((c) => contentScriptsFor(c.url).js));
    const sitesOf = (cs) => cs.matches.map((m) => m.replace(/^https?:\/\/(?:www\.)?|\/\*$/g, ""));
    for (const cs of parserEntries)
      for (const file of cs.js)
        if (!covered.has(file)) {
          uncovered++;
          console.log(`✗ ${file}: нет ни одного теста (сайты: ${[...new Set(sitesOf(cs))].join(", ")})`);
        }
    const hosts = new Set(cases.map((c) => new URL(c.url).hostname.replace(/^www\./, "")));
    for (const cs of parserEntries)
      for (const site of new Set(sitesOf(cs)))
        if (!hosts.has(site)) {
          uncovered++;
          console.log(`✗ ${site}: сайт есть в manifest.json, но тестов для него нет`);
        }
  }
  const browser = await chromium.launch();
  for (const c of selected) {
    let errors;
    try {
      errors = await runCase(browser, c);
    } catch (e) {
      errors = [e.stack || String(e)];
    }
    if (errors.length) {
      failed++;
      console.log(`✗ ${c.name}`);
      errors.forEach((e) => console.log("    " + e));
    } else console.log(`✓ ${c.name}`);
  }
  await browser.close();
  console.log(`\n${selected.length - failed} из ${selected.length} прошли`);
  process.exit(failed || uncovered ? 1 : 0);
})();
