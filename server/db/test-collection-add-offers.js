"use strict";

// «Добавить в существующую подборку» (расширение Chrome) на настоящем сервере: туры дописываются
// в конец, повторы пропускаются, название, клиент и шаблон не меняются, чужая и архивная подборки
// закрыты, в CRM не появляется новая сделка, а в истории сделки появляется запись «добавлены варианты».

const assert = require("node:assert/strict");
const { startTestServer, session, expectStatus } = require("./server-harness");

const ADMIN = { username: "add-offers-admin", password: "add-offers-admin-password" };
const MANAGER = { username: "add-offers-manager", password: "add-offers-manager-password" };

async function signIn(baseUrl, { username, password }) {
  const client = session(baseUrl);
  await expectStatus(client, "POST", "/api/auth/login", 200, { username, password });
  return client;
}

const offer = (hotel, extra = {}) => ({
  hotel,
  date: "10.01.2027",
  room: "Standard",
  price: "100 000",
  currency: "RUB",
  fingerprint: "fp-" + hotel,
  ...extra
});

async function runScenario(server) {
  const { baseUrl } = server;
  const creator = await signIn(baseUrl, { username: await server.creatorLogin(), password: server.creatorPassword });
  const tariff = (
    await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
      name: "Добавление туров",
      userLimit: 5,
      analyticsLevel: "basic",
      periodPrices: { 1: 1000, 3: 3000, 6: 6000, 12: 12000 },
      availableTemplates: ["modern", "simple"],
      crmEnabled: true
    })
  ).json;
  await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
    companyName: "Add Offers Travel",
    username: ADMIN.username,
    password: ADMIN.password,
    adminName: "Add Offers Admin",
    email: "add-offers@example.com",
    tariffId: (tariff.tariff || tariff).id,
    trialPeriod: false,
    periodMonths: 1
  });
  const admin = await signIn(baseUrl, ADMIN);
  await expectStatus(admin, "POST", "/api/managers", [200, 201], { ...MANAGER, name: "Менеджер" });
  const manager = await signIn(baseUrl, MANAGER);

  const client = (
    await expectStatus(admin, "POST", "/api/clients", [200, 201], { name: "Турист", phone: "+7 900 111-22-33" })
  ).json;
  const clientId = (client.client || client).id;
  const created = (
    await expectStatus(admin, "POST", "/api/collections", 201, {
      title: "Турция, январь",
      clientId,
      template: "simple",
      offers: [offer("A"), offer("B")]
    })
  ).json;
  const id = created.id;
  const dealsBefore = (await expectStatus(admin, "GET", "/api/crm/deals", 200)).json.items;
  assert.equal(dealsBefore.length, 1, "saving the collection opens one deal");

  // Добавление: в конец, повторы по fingerprint и по отелю/дате/номеру/цене пропускаются.
  const added = (
    await expectStatus(admin, "POST", "/api/collections/" + id + "/offers", 200, {
      title: "Другое название",
      clientId: "other",
      template: "modern",
      offers: [
        offer("B"),
        offer("C", { price: "85 500", image: "https://example.com/c.jpg" }),
        offer("D", { fingerprint: "" }),
        offer("D", { fingerprint: "" })
      ]
    })
  ).json;
  assert.deepEqual(
    { added: added.added, skipped: added.skipped, total: added.total, title: added.title },
    { added: 2, skipped: 2, total: 4, title: "Турция, январь" }
  );
  assert.ok(added.url.endsWith("/c/" + id));
  const saved = (await expectStatus(admin, "GET", "/api/collections/" + id, 200)).json;
  assert.deepEqual(
    saved.offers.map((x) => x.hotel),
    ["A", "B", "C", "D"],
    "new tours go to the end"
  );
  assert.equal(saved.title, "Турция, январь", "the title is kept");
  assert.equal(saved.template, "simple", "the template is kept");
  assert.equal(saved.clientId, clientId, "the client is kept");

  // Только повторы: ничего не меняется, записи в истории нет.
  const nothing = (
    await expectStatus(admin, "POST", "/api/collections/" + id + "/offers", 200, { offers: [offer("A")] })
  ).json;
  assert.deepEqual([nothing.added, nothing.skipped, nothing.total], [0, 1, 4]);

  // CRM: та же сделка, одна запись «добавлены варианты».
  const deals = (await expectStatus(admin, "GET", "/api/crm/deals", 200)).json.items;
  assert.equal(deals.length, 1, "adding tours does not open a new deal");
  const deal = (await expectStatus(admin, "GET", "/api/crm/deals/" + deals[0].id, 200)).json;
  const events = (deal.events || deal.deal?.events || []).filter((e) => e.type === "collection_offers_added");
  assert.equal(events.length, 1, "one history entry for the one real addition");
  assert.equal(events[0].payload.added, 2);
  assert.equal(events[0].payload.total, 4);
  const tasks = (deal.tasks || deal.deal?.tasks || []).length;
  assert.equal(tasks, 0, "no task is created");

  // Список для выбора в расширении: количество туров и отметка «отправлена».
  const list = (await expectStatus(admin, "GET", "/api/collections", 200)).json;
  const listed = list.find((x) => x.id === id);
  assert.equal(listed.offerCount, 4);
  assert.equal(listed.sent, false);
  // Данные для строки в кабинете: миниатюра, самая низкая цена, просмотры. На тарифе с базовой
  // статистикой нажатия «Забронировать» не отдаются.
  assert.equal(listed.image, "https://example.com/c.jpg");
  assert.deepEqual(listed.minPrice, { amount: 85500, currency: "RUB", single: false });
  assert.equal(listed.views, 0);
  assert.equal(listed.bookingClicks, null);

  // Просмотры по прямой и отслеживаемой ссылкам, включая исключение сотрудников.
  const guest = session(baseUrl);
  const view = { collectionId: id };
  assert.equal((await expectStatus(admin, "POST", "/api/analytics/view", 200, view)).json.counted, false);
  assert.equal((await expectStatus(manager, "POST", "/api/analytics/view", 200, view)).json.counted, false);
  assert.equal((await expectStatus(guest, "POST", "/api/analytics/view", 200, view)).json.counted, true);
  await expectStatus(guest, "POST", "/api/analytics/view", 404, { ...view, token: "invalid" });
  await expectStatus(guest, "POST", "/api/analytics/view", 404, { collectionId: "missing" });
  const directStats = (await expectStatus(admin, "GET", "/api/analytics/collection/" + id, 200)).json;
  assert.equal(directStats.summary.views, 1);
  assert.equal(directStats.summary.uniqueShareViews, 0);
  const directList = (await expectStatus(admin, "GET", "/api/collections", 200)).json.find((x) => x.id === id);
  assert.equal(directList.views, 1);
  assert.equal(directList.sent, false, "direct views do not create tracked shares");
  const share = (
    await expectStatus(admin, "POST", "/api/collections/" + id + "/shares", 201, {
      source: "telegram"
    })
  ).json;
  const trackedView = { ...view, token: share.trackingUrl.split("/").pop() };
  assert.equal((await expectStatus(admin, "POST", "/api/analytics/view", 200, trackedView)).json.counted, false);
  assert.equal((await expectStatus(guest, "POST", "/api/analytics/view", 200, trackedView)).json.counted, true);
  assert.equal(
    (await expectStatus(guest, "POST", "/api/analytics/view", 200, view, { "User-Agent": "TelegramBot" })).json.counted,
    false
  );
  const stats = (await expectStatus(admin, "GET", "/api/analytics/collection/" + id, 200)).json;
  assert.equal(stats.summary.views, 2);
  assert.equal(stats.summary.uniqueShareViews, 1);
  const updatedList = (await expectStatus(admin, "GET", "/api/collections", 200)).json;
  assert.equal(updatedList.find((x) => x.id === id).views, 2);

  // Ошибки и права.
  await expectStatus(admin, "POST", "/api/collections/" + id + "/offers", 400, { offers: [] });
  await expectStatus(admin, "POST", "/api/collections/" + id + "/offers", 400, {
    offers: Array.from({ length: 51 }, (_, i) => offer("X" + i))
  });
  await expectStatus(admin, "POST", "/api/collections/missing/offers", 404, { offers: [offer("E")] });
  await expectStatus(manager, "POST", "/api/collections/" + id + "/offers", 403, { offers: [offer("E")] });
  await expectStatus(session(baseUrl), "POST", "/api/collections/" + id + "/offers", 401, { offers: [offer("E")] });
  await expectStatus(admin, "DELETE", "/api/collections/" + id, 200);
  await expectStatus(admin, "POST", "/api/collections/" + id + "/offers", 404, { offers: [offer("E")] });

  // Менеджер дописывает в свою подборку.
  const own = (
    await expectStatus(manager, "POST", "/api/collections", 201, {
      title: "Своя",
      clientId,
      offers: [offer("M1")]
    })
  ).json;
  const managerAdded = (
    await expectStatus(manager, "POST", "/api/collections/" + own.id + "/offers", 200, { offers: [offer("M2")] })
  ).json;
  assert.deepEqual([managerAdded.added, managerAdded.total], [1, 2]);
}

async function main() {
  const server = await startTestServer({ name: "collection_add_offers" });
  try {
    await runScenario(server);
  } catch (error) {
    if (server.output.length) console.error("Server output:\n" + server.output.join(""));
    throw error;
  } finally {
    await server.stop();
  }
  console.log(
    "Collection add-offers tests passed: append to the end, duplicates skipped, title/client/template kept, CRM history entry without a new deal, access rules."
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
