"use strict";

// Smoke test: starts the real server.js against a fresh PostgreSQL database and checks
// that the public pages, static files and the main API routes still answer as before.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const vm = require("node:vm");
const { startTestServer, session, expectStatus } = require("./server-harness");

const ADMIN_USERNAME = "smoke-admin";
const ADMIN_PASSWORD = "smoke-admin-" + crypto.randomBytes(6).toString("hex");

async function main() {
  const server = await startTestServer({ name: "smoke" });
  try {
    await runChecks(server);
  } catch (error) {
    if (server.output.length) console.error("Server output:\n" + server.output.join(""));
    throw error;
  } finally {
    await server.stop();
  }
}

async function runChecks(server) {
  const { baseUrl } = server;
  const guest = session(baseUrl);

  // Public pages answer with HTML.
  const pages = [
    "/",
    "/login",
    "/tariffs",
    "/tariff-request",
    "/trial-request",
    "/privacy",
    "/payment-terms",
    "/password-recovery",
    "/create-password",
    "/payment-result",
    "/booking",
    "/social-templates",
    "/setup"
  ];
  for (const page of pages) {
    const result = await expectStatus(guest, "GET", page, 200);
    assert.match(result.type, /text\/html/, page + " must be HTML");
  }
  // Booking uses the public site's styles; check the actual served formatter,
  // including explicit currencies, existing symbols, discounts and missing prices.
  const bookingPage = await expectStatus(guest, "GET", "/booking", 200);
  assert.match(bookingPage.text, /src="\/phone-mask\.js\?v=1"/);
  const phoneScript = await expectStatus(guest, "GET", "/phone-mask.js?v=1", 200);
  const phoneModule = { exports: {} };
  vm.runInNewContext(phoneScript.text, { module: phoneModule });
  const { formatComplete, parse, formatNational } = phoneModule.exports;
  for (const raw of [
    "89001234567",
    "8 (900) 123-45-67",
    "+79001234567",
    "7 900 1234567",
    "9001234567",
    "+7 (900) 123-45-67"
  ])
    assert.equal(formatComplete(raw), "+7 (900) 123-45-67");
  for (const raw of [
    "",
    "8",
    "+7",
    "+7 900",
    "+44 7700 900123",
    "+7 900 123 45 678",
    "123",
    "8 900 123 45 67 / 123",
    "+7 900 123 45 67 доб. 10"
  ])
    assert.equal(formatComplete(raw), null);
  assert.equal(formatComplete("8001234567"), "+7 (800) 123-45-67");
  assert.equal(formatNational(parse("8", true).digits), "+7");
  assert.equal(formatNational(parse("+7 (900) 12", true).digits), "+7 (900) 12");
  for (const formId of ["orgSettingsForm", "crmRequisitesForm", "organizationCreateForm"]) {
    assert.equal(
      phoneModule.exports.isPhoneInput({
        matches: () => true,
        closest: (selector) => (selector.includes("#" + formId) ? {} : null)
      }),
      false
    );
  }
  assert.equal(phoneModule.exports.isPhoneInput({ matches: () => true, closest: () => null }), true);
  assert.match(bookingPage.text, /href="\/site\.css"/);
  assert.match(bookingPage.text, /class="lp-button booking-submit" disabled/);
  assert.match(bookingPage.text, /id="bookingPrivacyConsent"[^>]*required/);
  assert.match(bookingPage.text, /<dialog[^>]+id="bookingSuccessDialog"[^>]+aria-labelledby="bookingSuccessText"/);
  assert.match(
    bookingPage.text,
    /Заявка успешно отправлена,<\/strong>\s*<span>менеджер свяжется с Вами в ближайшее время<\/span>/
  );
  assert.match(bookingPage.text, /id="bookingSuccessClose"[^>]*autofocus/);
  const bookingScript = await expectStatus(guest, "GET", "/booking.js?v=2.0.1", 200);
  await expectStatus(guest, "GET", "/booking.css?v=2.0.1", 200);
  const mockElement = {
    addEventListener() {},
    setAttribute() {},
    appendChild() {},
    querySelector() {
      return this;
    }
  };
  const formatPrice = vm.runInNewContext(bookingScript.text + "\nformatBookingPrice", {
    location: { search: "" },
    URLSearchParams,
    document: { getElementById: () => mockElement, createElement: () => mockElement }
  });
  for (const [price, currency, discount, expected] of [
    ["120 000", "RUB", 0, "120 000 ₽"],
    ["950", "EUR", 0, "950 €"],
    ["1 250", "usd", 0, "1 250 $"],
    ["1 250 USD", "USD", 0, "1 250 USD"],
    ["120 000 ₽", "RUB", 0, "120 000 ₽"],
    ["€ 950", "EUR", 10, "€ 855"],
    ["120 000", "RUB", 10, "108\u00a0000 ₽"],
    ["155 Br", "BYN", 0, "155 Br"],
    ["155", "BYN", 0, "155 Br"],
    ["100", "CHF", 0, "100 CHF"],
    ["100 CHF", "CHF", 0, "100 CHF"],
    ["100", "", 0, "100"],
    ["", "RUB", 0, "Цена уточняется"],
    ["Цена по запросу", "EUR", 5, "Цена по запросу"]
  ])
    assert.equal(formatPrice(price, currency, discount), expected);
  // Pages behind login must not crash for a guest.
  for (const page of ["/cabinet", "/crm", "/edit"]) await expectStatus(guest, "GET", page, [200, 302, 303]);

  // Static files from server/public.
  for (const file of [
    "/style.css",
    "/site.css",
    "/crm.css",
    "/cabinet.js",
    "/client.js",
    "/crm.js",
    "/site.js",
    "/robots.txt"
  ]) {
    await expectStatus(guest, "GET", file, 200);
  }
  await expectStatus(guest, "GET", "/no-such-page-" + Date.now(), 404);
  await expectStatus(guest, "GET", "/../server.js", [403, 404]);

  // Public API.
  await expectStatus(guest, "GET", "/api/auth/status", 200);
  await expectStatus(guest, "GET", "/api/public/tariffs", 200);
  await expectStatus(guest, "GET", "/api/public/settings", 404);
  await expectStatus(guest, "GET", "/api/auth/me", 401);
  await expectStatus(guest, "GET", "/api/collections", 401);
  await expectStatus(guest, "POST", "/api/auth/login", 401, { username: "nobody", password: "wrong-password" });

  // Creator: sign in and open the main Creator screens.
  const creator = session(baseUrl);
  const creatorUsername = await server.creatorLogin();
  await expectStatus(creator, "POST", "/api/auth/login", 200, {
    username: creatorUsername,
    password: server.creatorPassword
  });
  const me = await expectStatus(creator, "GET", "/api/auth/me", 200);
  assert.equal(me.json.user.role, "creator");
  for (const route of [
    "/api/tariffs",
    "/api/organizations",
    "/api/creator/orders",
    "/api/creator/events",
    "/api/creator/notification-settings",
    "/api/notifications/unread-count",
    "/api/notification-deliveries",
    "/api/settings"
  ]) {
    await expectStatus(creator, "GET", route, 200);
  }

  // Creator creates an organization; its administrator works with collections and CRM.
  const tariffCreated = await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
    name: "Агентство Smoke",
    userLimit: 5,
    analyticsLevel: "basic",
    periodPrices: { 1: 1000, 3: 2700, 6: 5000, 12: 9000 },
    availableTemplates: ["detailed", "cards-scroll", "modern"],
    publishOnSite: true,
    crmEnabled: true
  });
  const tariff = tariffCreated.json.tariff || tariffCreated.json;
  assert.ok(tariff && tariff.id, "tariff is created");
  // The replacement template keeps the persisted cards-scroll key. All
  // public names (server HTML + browser scripts) now use the Atlas label.
  assert.ok(tariff.availableTemplates.includes("cards-scroll"));
  const oldName = new RegExp(["Карточки", "с", "прокруткой"].join(" "), "i");
  for (const route of ["/tariffs", "/faq", "/site.js", "/cabinet.js", "/client.js"]) {
    const page = await expectStatus(guest, "GET", route, 200);
    assert.match(page.text, /Атлас/, route + ": Atlas is named");
    assert.doesNotMatch(page.text, oldName);
  }
  const published = (await expectStatus(guest, "GET", "/api/public/tariffs", 200)).json;
  assert.ok(published.some((t) => t.id === tariff.id && t.availableTemplates.includes("cards-scroll")));
  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    companyName: "Smoke Travel",
    username: ADMIN_USERNAME,
    password: ADMIN_PASSWORD,
    adminName: "Smoke Admin",
    tariffId: tariff.id,
    trialPeriod: false,
    periodMonths: 1
  });

  const admin = session(baseUrl);
  await expectStatus(admin, "POST", "/api/auth/login", 200, { username: ADMIN_USERNAME, password: ADMIN_PASSWORD });
  for (const route of [
    "/api/auth/me",
    "/api/collections",
    "/api/settings",
    "/api/organization",
    "/api/managers",
    "/api/clients",
    "/api/crm/access",
    "/api/organization/notifications",
    "/api/notifications/unread-count",
    "/api/extension/branding"
  ]) {
    await expectStatus(admin, "GET", route, 200);
  }
  for (const page of ["/cabinet", "/crm"]) {
    const html = await expectStatus(admin, "GET", page, 200);
    assert.match(html.text, /src="\/phone-mask\.js\?v=1"/);
  }

  const clientCreated = await expectStatus(admin, "POST", "/api/clients", [200, 201], {
    name: "Smoke Client",
    phone: "+7 900 000-00-00",
    email: "client@example.com"
  });
  const tourist = clientCreated.json.client || clientCreated.json;
  assert.ok(tourist && tourist.id, "client is created");

  const created = await expectStatus(admin, "POST", "/api/collections", [200, 201], {
    title: "Smoke collection",
    clientId: tourist.id,
    template: "modern",
    offers: [{ id: "offer_smoke", hotel: "Smoke Hotel", price: "100000", currency: "RUB" }]
  });
  const collection = created.json.collection || created.json;
  assert.ok(collection && collection.id, "collection is created");
  const collectionPath = "/api/collections/" + encodeURIComponent(collection.id);
  const own = (await expectStatus(admin, "GET", collectionPath, 200)).json;
  assert.ok(own.availableTemplates.includes("cards-scroll"));
  await expectStatus(admin, "PATCH", collectionPath, 200, { template: "cards-scroll" });
  const retained = (await expectStatus(guest, "GET", collectionPath, 200)).json;
  assert.equal(retained.id, collection.id);
  assert.equal(retained.template, "cards-scroll");
  assert.deepEqual(retained.offers, own.offers);
  assert.equal(retained.canManageCollection, false);
  const publicPage = await expectStatus(guest, "GET", "/c/" + encodeURIComponent(collection.id), 200);
  assert.match(publicPage.text, /data-template="cards-scroll">Атлас<\/button>/);
  assert.doesNotMatch(publicPage.text, oldName);
  const cabinetPage = await expectStatus(admin, "GET", "/cabinet", 200);
  assert.match(cabinetPage.text, /<option value="cards-scroll">Атлас<\/option>/);
  assert.match(cabinetPage.text, /name="templates" value="cards-scroll" \/>Атлас/);
  assert.doesNotMatch(cabinetPage.text, oldName);
  await expectStatus(guest, "GET", "/api/public/settings?collectionId=" + encodeURIComponent(collection.id), 200);

  // Explicit entitlement: existing tariffs are not silently expanded.
  assert.ok(!own.availableTemplates.includes("route"));
  assert.match(publicPage.text, /data-template="route">Маршрут<\/button>/);
  assert.match(cabinetPage.text, /name="templates" value="route" \/>Маршрут/);
  assert.match(cabinetPage.text, /<option value="route">Маршрут<\/option>/);
  await expectStatus(admin, "PATCH", collectionPath, 403, { template: "route" });
  await expectStatus(admin, "POST", "/api/collections", 403, {
    title: "New route",
    clientId: tourist.id,
    template: "route",
    offers: own.offers
  });
  const routeTariff = {
    name: tariff.name,
    userLimit: tariff.userLimit,
    analyticsLevel: tariff.analyticsLevel,
    periodPrices: tariff.periodPrices,
    availableTemplates: [...tariff.availableTemplates, "route"],
    publishOnSite: true,
    crmEnabled: true
  };
  await expectStatus(creator, "PATCH", "/api/tariffs/" + tariff.id, 200, routeTariff);
  await expectStatus(admin, "PATCH", collectionPath, 200, { template: "route" });
  const routePublic = (await expectStatus(guest, "GET", collectionPath, 200)).json;
  assert.equal(routePublic.template, "route");
  assert.deepEqual(routePublic.offers, own.offers);
  assert.ok(routePublic.availableTemplates.includes("route"));
  assert.equal(routePublic.canManageCollection, false);
  const routeCreated = await expectStatus(admin, "POST", "/api/collections", [200, 201], {
    title: "Route selection",
    clientId: tourist.id,
    template: "route",
    offers: own.offers
  });
  assert.equal((routeCreated.json.collection || routeCreated.json).template, "route");
  await expectStatus(creator, "PATCH", "/api/tariffs/" + tariff.id, 200, {
    ...routeTariff,
    availableTemplates: tariff.availableTemplates
  });
  const expiredRoute = (await expectStatus(guest, "GET", collectionPath, 200)).json;
  assert.equal(expiredRoute.template, "route");
  assert.ok(!expiredRoute.availableTemplates.includes("route"));
  await expectStatus(admin, "POST", "/api/collections", 403, {
    title: "Blocked route",
    clientId: tourist.id,
    template: "route",
    offers: own.offers
  });

  // Saving a collection opens a CRM deal for the client.
  const deals = await expectStatus(admin, "GET", "/api/crm/deals", 200);
  assert.ok(
    deals.json.items.some((deal) => deal.clientId === tourist.id),
    "a CRM deal is opened for the collection client"
  );
  await expectStatus(admin, "GET", "/api/crm/clients", 200);

  await expectStatus(admin, "POST", "/api/auth/logout", 200, {});
  await expectStatus(admin, "GET", "/api/auth/me", 401);
}

main()
  .then(() =>
    console.log(
      "Smoke test passed: server starts, public pages, static files, Creator, administrator, collections and CRM routes answer."
    )
  )
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
