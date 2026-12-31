"use strict";

// Optional end-to-end layout regression test. Requires Playwright (WebKit recommended for iPhone)
// and DATABASE_URL pointing to an isolated local PostgreSQL instance; each run creates its own database.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit, devices } = require("playwright");
const { startTestServer, session, expectStatus } = require("../server/db/server-harness");

const admin = { username: "layout-admin", password: "layout-admin-password" };
const manager = { username: "layout-manager", password: "layout-manager-password" };
const widths = process.env.LAYOUT_WIDTHS
  ? process.env.LAYOUT_WIDTHS.split(",").map(Number)
  : [320, 375, 390, 430, 1440];
const engine = process.env.LAYOUT_ENGINE || "webkit";
const screenshots = process.env.LAYOUT_SCREENSHOTS;

async function login(base, account) {
  const request = session(base);
  await expectStatus(request, "POST", "/api/auth/login", 200, account);
  return request;
}
async function skipGuide(request) {
  const { json } = await expectStatus(request, "POST", "/api/auth/onboarding", 200, { action: "start" });
  if (json.runId)
    await expectStatus(request, "POST", "/api/auth/onboarding", 200, { action: "skip", runId: json.runId });
}
async function seed(server) {
  const base = server.baseUrl;
  const creator = await login(base, { username: await server.creatorLogin(), password: server.creatorPassword });
  const { json: tariff } = await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
    name: "Layout test",
    userLimit: 5,
    analyticsLevel: "advanced",
    periodPrices: { 1: 1000 },
    availableTemplates: ["modern"],
    crmEnabled: true,
    maxEnabled: true,
    telegramEnabled: true
  });
  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    ...admin,
    companyName: "Демо-агентство",
    adminName: "Анна",
    email: "layout@example.com",
    tariffId: (tariff.tariff || tariff).id,
    trialPeriod: false,
    periodMonths: 1
  });
  const a = await login(base, admin);
  await expectStatus(a, "POST", "/api/managers", [200, 201], { ...manager, name: "Мария" });
  await skipGuide(a);
  await skipGuide(await login(base, manager));
  const { json: client } = await expectStatus(a, "POST", "/api/clients", [200, 201], {
    name: "Александра Константиновна",
    email: "long-demonstration-address@example.com",
    phone: "+79001112233"
  });
  for (const [title, state] of [
    ["Семейный отдых в Турции", "opened"],
    ["Зимовка у моря", "unopened"],
    ["Демонстрационная подборка для клиента", "unsent"]
  ]) {
    const { json: c } = await expectStatus(a, "POST", "/api/collections", 201, {
      title,
      clientId: (client.client || client).id,
      template: "modern",
      offers: [
        { hotel: "Демо отель", price: "263806", currency: "RUB" },
        { hotel: "Демо отель 2", price: "280000", currency: "RUB" }
      ]
    });
    if (state !== "unsent")
      await expectStatus(a, "POST", "/api/collections/" + c.id + "/shares", 201, { source: "telegram" });
    if (state === "opened")
      await expectStatus(session(base), "POST", "/api/analytics/view", 200, { collectionId: c.id });
  }
  await expectStatus(a, "POST", "/api/crm/documents/operators", 200, {
    name: "Демонстрационный туроператор с длинным названием",
    registryNumber: "РТО 012345",
    fullName: "ООО Демо"
  });
}
async function context(browser, base, account, width) {
  const mobile = width < 701;
  const ctx = await browser.newContext({
    ...(mobile ? devices["iPhone 13"] : {}),
    viewport: { width, height: mobile ? 844 : 950 },
    deviceScaleFactor: 1,
    locale: "ru-RU"
  });
  const res = await ctx.request.post(base + "/api/auth/login", { data: account, headers: { Origin: base } });
  assert(res.ok(), await res.text());
  // Production uses Secure cookies. WebKit does not accept them on the HTTP-only
  // disposable loopback test server. Re-scope only this synthetic session locally.
  if (engine === "webkit") {
    const cookie = (await res.headersArray()).find((h) => h.name.toLowerCase() === "set-cookie");
    const match = cookie?.value.match(/^ts_session=([^;]+)/);
    assert(match, "Missing test login cookie");
    await ctx.clearCookies();
    await ctx.addCookies([
      { name: "ts_session", value: match[1], url: base, httpOnly: true, sameSite: "Lax", secure: false }
    ]);
  }
  return ctx;
}
async function within(page, parent, children) {
  const result = await page.locator(parent).evaluate((p, selector) => {
    const pr = p.getBoundingClientRect();
    const items = [...p.querySelectorAll(selector)].filter((el) => el.getClientRects().length);
    return {
      parent: { l: pr.left, r: pr.right },
      innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      items: items.map((el) => {
        const r = el.getBoundingClientRect();
        return {
          name: el.name || el.id || el.textContent.trim().slice(0, 40),
          l: r.left,
          r: r.right,
          t: r.top,
          b: r.bottom,
          w: r.width,
          h: r.height
        };
      })
    };
  }, children);
  assert(result.items.length > 0, parent + ": no visible elements");
  assert(result.scrollWidth <= result.innerWidth + 2, parent + ": document overflow " + JSON.stringify(result));
  for (const r of result.items) {
    assert(r.l >= result.parent.l - 1 && r.r <= result.parent.r + 1, parent + ": overflow " + JSON.stringify(result));
    assert(r.w > 0 && r.h > 0, parent + ": clipped element " + JSON.stringify(r));
  }
  for (let i = 0; i < result.items.length; i++) {
    for (let j = i + 1; j < result.items.length; j++) {
      const a = result.items[i],
        b = result.items[j];
      assert(
        !(Math.min(a.r, b.r) - Math.max(a.l, b.l) > 1 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 1),
        parent + ": controls overlap " + JSON.stringify(result)
      );
    }
  }
  return result.items;
}
async function shot(page, locator, name, width) {
  if (screenshots && (width === 390 || width === 1440)) {
    fs.mkdirSync(screenshots, { recursive: true });
    await page
      .locator(locator)
      .first()
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.screenshot({ path: path.join(screenshots, engine + "-" + name + "-" + width + ".png") });
  }
}
async function check(browser, base, width) {
  const ctx = await context(browser, base, admin, width);
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(15000);
    p.on("pageerror", (e) => console.error("Page error:", e.message));
    await p.goto(base + "/cabinet#collectionsPanel");
    await p.locator("#collections .tb10-collection-row").first().waitFor();
    assert.equal(await p.locator("#collections .tb10-collection-row").count(), 3);
    const filters = await within(p, "#collectionsPanel .collection-filters", "input,button");
    if (width <= 700) {
      assert(Math.abs(filters[0].t - filters[1].t) < 2, "collection date pair not aligned");
      assert(filters[0].h >= 44 && filters[1].h >= 44);
    }
    await p.locator("#collectionDateFrom").fill("2026-01-01");
    await p.locator("#collectionDateTo").fill("2027-12-31");
    assert.equal(await p.locator("#collectionDateFrom").inputValue(), "2026-01-01");
    await p.locator("#clearCollectionFilters").click();
    await p.locator("#collections .tb10-collection-row").first().waitFor();
    for (let i = 0; i < 3; i++) {
      const rows = p.locator("#collections .tb10-collection-row");
      const cur = rows.nth(i);
      await cur.evaluate((e) => e.setAttribute("data-layout-test", "row"));
      await within(
        p,
        '[data-layout-test="row"]',
        ".tb10-status, .tb10-cell-offers span, .tb10-price, .collection-actions button"
      );
      if (width <= 700) {
        const status = await cur.locator(".tb10-status").boundingBox();
        const actions = await cur.locator(".collection-actions").boundingBox();
        assert(status.y + status.height <= actions.y, "status should precede actions");
        const heights = await cur
          .locator(".collection-actions button")
          .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
        assert(
          heights.every((h) => h >= 44),
          "small touch target"
        );
      }
      await cur.evaluate((e) => e.removeAttribute("data-layout-test"));
    }
    await shot(p, "#collectionsPanel", "collections", width);
    await p.goto(base + "/cabinet?layout=quiet#messengerSettings");
    await p.locator("#messengerPreferencesForm:not([hidden])").waitFor();
    await within(p, "#messengerPreferencesForm", 'input[type="time"],input[name="timeZone"]');
    await p.locator('input[name="quietEnabled"]').check();
    await p.locator('input[name="quietStart"]').fill("21:30");
    await p.locator('input[name="quietEnd"]').fill("08:15");
    await p.locator('#messengerPreferencesForm button[type="submit"]').click();
    await p
      .locator("#messengerPreferencesResult")
      .filter({ hasText: /сохран/i })
      .waitFor();
    await shot(p, '#messengerPreferencesForm label:has(input[name="quietEnabled"])', "quiet", width);
    await p.goto(base + "/cabinet?layout=docs#settingsPanel");
    await p.locator("#crmDocumentsMount .crm-operator > summary").first().waitFor();
    const op = p
      .locator("#crmDocumentsMount .crm-operator")
      .filter({ hasText: "Демонстрационный туроператор с длинным названием" })
      .first();
    await op.locator("summary").click();
    assert(await op.evaluate((e) => e.open));
    assert.equal(await op.locator("summary").evaluate((e) => getComputedStyle(e).fontWeight), "600");
    await within(
      p,
      "#crmDocumentsMount",
      ".crm-operator > summary, .crm-operator[open] input, .crm-operator[open] textarea, .crm-operator[open] button"
    );
    await shot(p, "#crmDocumentsMount .crm-operator", "operators", width);
    await op.locator("summary").click();
    assert(!(await op.evaluate((e) => e.open)));
    await p.goto(base + "/crm#deals");
    await p.locator("#dealsView:not([hidden])").waitFor();
    if (width <= 700) await p.locator("#dealFiltersToggle").click();
    const deals = await within(p, "#dealFilters", "select,input,button");
    const depFrom = deals.find((e) => e.name === "departureFrom"),
      depTo = deals.find((e) => e.name === "departureTo");
    if (width <= 700) assert(Math.abs(depFrom.t - depTo.t) < 2, "deal date pair not aligned");
    await p.locator('input[name="departureFrom"]').fill("2026-01-01");
    await p.locator('input[name="departureTo"]').fill("2027-12-31");
    assert.equal(await p.locator('input[name="departureTo"]').inputValue(), "2027-12-31");
    await shot(p, "#dealFilters", "deals", width);
    await p.goto(base + "/crm?layout=report#reports");
    await p.locator("#reportFilters").waitFor();
    const report = await within(p, "#reportFilters", "input,button");
    if (width <= 700) {
      assert(Math.abs(report[0].t - report[1].t) < 2, "report date pair not aligned");
      assert(report[2].t >= report[0].b, "apply must be below dates");
    }
    await p.locator('#reportFilters input[name="from"]').fill("2026-01-01");
    await p.locator('#reportFilters input[name="to"]').fill("2027-12-31");
    const [reportResponse] = await Promise.all([
      p.waitForResponse((response) => response.url().includes("/api/crm/reports/summary")),
      p.locator('#reportFilters button:has-text("Применить")').click()
    ]);
    assert(reportResponse.ok());
    await within(p, "#reportFilters", "input,button");
    await shot(p, "#reportFilters", "reports", width);
    console.log(engine, width, "all five layouts and input/actions OK");
  } finally {
    await ctx.close();
  }
  if (width <= 700) {
    const ownContext = await context(browser, base, manager, width);
    try {
      const own = await ownContext.newPage();
      await own.goto(base + "/crm#reports");
      await own.locator("#reportFilters").waitFor();
      const items = await within(own, "#reportFilters", "input,button");
      assert.equal(items.length, 3, "manager reports have only the Apply button");
      assert(items[2].t >= items[0].b && items[2].w >= items[0].w * 1.8, "Apply fills the row below dates");
      await shot(own, "#reportFilters", "reports-manager", width);
      await own.goto(base + "/crm?layout=deals#deals");
      await own.locator("#dealFiltersToggle").click();
      const filters = await within(own, "#dealFilters", "select,input,button");
      const from = filters.find((f) => f.name === "departureFrom"),
        to = filters.find((f) => f.name === "departureTo");
      assert(Math.abs(from.t - to.t) < 2, "manager deal date pair not aligned");
    } finally {
      await ownContext.close();
    }
  }
}
(async () => {
  let server, browser;
  try {
    assert(["chromium", "webkit"].includes(engine), "LAYOUT_ENGINE must be webkit or chromium");
    server = await startTestServer({ name: "ios_layout", env: { MAX_BOT_TOKEN: "", TELEGRAM_BOT_TOKEN: "" } });
    await seed(server);
    browser = await (engine === "webkit" ? webkit : chromium).launch({
      headless: true,
      ...(process.env.LAYOUT_BROWSER_EXECUTABLE ? { executablePath: process.env.LAYOUT_BROWSER_EXECUTABLE } : {}),
      ...(engine === "chromium" ? { args: ["--no-sandbox", "--disable-dev-shm-usage"] } : {})
    });
    for (const width of widths) await check(browser, server.baseUrl, width);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await browser?.close();
    await server?.stop();
  }
})();
