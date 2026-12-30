"use strict";

const assert = require("node:assert/strict");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { collectionPreviewMeta } = require("../services/collection-preview");

const headOf = (html) => html.split("</head>")[0];
function tag(html, key) {
  const match = headOf(html).match(new RegExp('<meta (?:property|name)="' + key + '" content="([^"]*)"\\s*/?>', "g"));
  if (!match) return null;
  assert.equal(match.length, 1, "one " + key + " tag");
  return match[0].match(/content="([^"]*)"/)[1];
}
function route(url) {
  const value = new URL(url);
  return value.pathname + value.search;
}

function unitCases() {
  const meta = (offers, extra = {}) =>
    collectionPreviewMeta({
      collection: { title: "Имя клиента и цена 999 000", offers },
      collectionId: "abcdef012345",
      publicUrl: "https://example.com",
      clientName: "Сергей Тестов",
      ...extra
    });
  for (const [count, word] of [
    [1, "вариант"],
    [2, "варианта"],
    [5, "вариантов"],
    [11, "вариантов"],
    [21, "вариант"],
    [22, "варианта"]
  ]) {
    assert.ok(
      meta(Array.from({ length: count }, () => ({}))).description.startsWith(count + " " + word + " размещения")
    );
  }
  assert.equal(meta([]).description, "Посмотреть подборку");
  for (const location of [
    "Сергей Тестов",
    "Тестов",
    "Анапа, улица Пушкина",
    "Анапа, 12",
    "contact@example.com",
    "<script>"
  ]) {
    assert.equal(meta([{ location }]).title, "Подборка отдыха");
  }
  assert.equal(meta([{ location: "Сочи" }, { location: "Анапа" }]).title, "Подборка отдыха");
  assert.equal(meta([{ location: "Сочи" }, { location: "сочи" }]).title, "Подборка отдыха — Сочи");
  for (const image of [
    "javascript:alert(1)",
    "data:image/png;base64,abc",
    "//example.com/a.png",
    "https://user:pass@cdn.example.com/image.jpg",
    "https://127.0.0.1/a.png",
    "https://localhost/a.png",
    "http://cdn.example.com/a.png",
    "/s/private-token",
    "/images/../api/secret.png",
    "/images/bad.svg"
  ])
    assert.equal(meta([{ image }]).image, "", image);
  assert.equal(
    meta([{ customImage: "/images/hotel.jpg", image: "https://cdn.example.com/second.jpg" }]).image,
    "https://example.com/images/hotel.jpg"
  );
  assert.equal(
    meta([{ customImage: "javascript:alert(1)", image: "https://cdn.example.com/hotel.jpg" }]).image,
    "https://cdn.example.com/hotel.jpg"
  );
  assert.equal(
    meta([{ image: "" }, { "image": "https://cdn.example.com/second.jpg" }]).image,
    "https://cdn.example.com/second.jpg"
  );
}

async function main() {
  unitCases();
  const server = await startTestServer({ name: "collection_preview" });
  try {
    const creator = session(server.baseUrl);
    const guest = session(server.baseUrl);
    const admin = session(server.baseUrl);
    await expectStatus(creator, "POST", "/api/auth/login", 200, {
      username: await server.creatorLogin(),
      password: server.creatorPassword
    });
    const tariff = (
      await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
        name: "Тестовый тариф",
        userLimit: 5,
        analyticsLevel: "basic",
        periodPrices: { 1: 1000, 3: 3000, 6: 6000, 12: 12000 },
        availableTemplates: ["modern"],
        crmEnabled: false
      })
    ).json;
    await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
      companyName: "Тестовая организация",
      username: "preview-admin",
      password: "preview-admin-password",
      adminName: "Тестовый администратор",
      email: "preview@example.com",
      tariffId: (tariff.tariff || tariff).id,
      trialPeriod: false,
      periodMonths: 1
    });
    await expectStatus(admin, "POST", "/api/auth/login", 200, {
      username: "preview-admin",
      password: "preview-admin-password"
    });
    const client = (
      await expectStatus(admin, "POST", "/api/clients", [200, 201], {
        name: "Сергей Тестов",
        phone: "+7 900 000-00-01",
        email: "private@example.com"
      })
    ).json;
    const clientId = (client.client || client).id;
    const offers = [
      {
        hotel: "Отель Северный",
        location: "Анапа",
        price: "77 777",
        comment: "Личный комментарий",
        customImage: "https://cdn.example.com/first.jpg?a=1&b=2"
      },
      { hotel: "Отель Южный", location: "Анапа", price: "88 888", image: "https://cdn.example.com/second.jpg" },
      { hotel: "Отель Западный", location: "Анапа", price: "99 999" }
    ];
    const create = async (input) =>
      (
        await expectStatus(admin, "POST", "/api/collections", 201, {
          title: "Сергей Тестов, private@example.com, 77777",
          clientId,
          template: "modern",
          offers,
          ...input
        })
      ).json.id;
    const id = await create(),
      direct = "/c/" + id;
    const other = await create({
      offers: [{ location: "Сочи", hotel: "Другой отель", image: "https://cdn.example.com/other.jpg" }]
    });
    const empty = await create({ offers: [] });
    const view = await expectStatus(guest, "GET", direct, 200);
    assert.equal(tag(view.text, "og:title"), "Подборка отдыха — Анапа");
    assert.equal(tag(view.text, "og:description"), "3 варианта размещения · Посмотреть предложения");
    assert.equal(tag(view.text, "og:image"), "https://cdn.example.com/first.jpg?a=1&amp;b=2");
    assert.equal(tag(view.text, "og:url"), server.baseUrl + direct);
    assert.equal(tag(view.text, "robots"), "noindex,nofollow");
    assert.equal(tag(view.text, "twitter:image"), tag(view.text, "og:image"));
    assert.doesNotMatch(headOf(view.text), /Сергей|Тестов|private@example.com|77 777|88 888|99 999|Личный комментарий/);
    const staticPage = await expectStatus(guest, "GET", "/", 200);
    assert.match(tag(staticPage.text, "og:title"), /TourBoard/);
    const otherPage = await expectStatus(guest, "GET", "/c/" + other, 200);
    assert.equal(tag(otherPage.text, "og:title"), "Подборка отдыха — Сочи");
    const emptyPage = await expectStatus(guest, "GET", "/c/" + empty, 200);
    assert.equal(tag(emptyPage.text, "og:image"), null);
    assert.equal(tag(emptyPage.text, "og:description"), "Посмотреть подборку");
    for (const pathname of ["/c/preview?preview=1", "/c/missing", "/c/__proto__", "/c/%", "/c/" + id + "?preview=1"]) {
      const page = await expectStatus(guest, "GET", pathname, pathname.includes("?preview=1") ? 200 : 404);
      assert.equal(tag(page.text, "og:title"), null, pathname);
    }

    const readStats = async () => (await expectStatus(admin, "GET", "/api/analytics/collection/" + id, 200)).json;
    const before = await readStats();
    // Fetching the actual collection HTML and image metadata does not record page views.
    await expectStatus(guest, "GET", direct, 200, undefined, { "User-Agent": "PreviewBot" });
    assert.deepEqual((await readStats()).summary, before.summary);
    const tokens = [];
    for (const source of ["max", "telegram", "whatsapp", "vk", "email"]) {
      const share = (await expectStatus(admin, "POST", "/api/collections/" + id + "/shares", 201, { source })).json;
      const link = share.trackingUrl,
        token = new URL(link).pathname.split("/").pop();
      tokens.push(token);
      const statsBeforeClick = await readStats();
      const response = await fetch(link, { redirect: "manual" });
      assert.equal(response.status, 302);
      const target = response.headers.get("location");
      assert.equal(target, server.baseUrl + direct + "?tb=" + token);
      const page = await expectStatus(guest, "GET", route(target), 200, undefined, { "User-Agent": "PreviewBot" });
      assert.equal(tag(page.text, "og:url"), link, "tracked URL preserved for " + source);
      assert.equal(tag(page.text, "og:image"), tag(view.text, "og:image"));
      assert.equal(tag(page.text, "og:description"), tag(view.text, "og:description"));
      const prior = await readStats();
      assert.equal(prior.summary.shareClicks, statsBeforeClick.summary.shareClicks + 1);
      assert.equal(prior.summary.views, statsBeforeClick.summary.views);
      await expectStatus(guest, "GET", route(target), 200, undefined, { "User-Agent": "PreviewBot" });
      const after = await readStats();
      assert.deepEqual(after.summary, prior.summary, "no new events for collection HTML");
      assert.deepEqual(
        (
          await expectStatus(
            guest,
            "POST",
            "/api/analytics/view",
            200,
            { collectionId: id, token },
            { "User-Agent": "PreviewBot" }
          )
        ).json,
        { ok: true, counted: false }
      );
    }
    const invalid = await expectStatus(guest, "GET", direct + "?tb=bad", 200);
    assert.equal(tag(invalid.text, "og:url"), server.baseUrl + direct);
    const mismatch = await expectStatus(guest, "GET", "/c/" + other + "?tb=" + tokens[0], 200);
    assert.equal(tag(mismatch.text, "og:url"), server.baseUrl + "/c/" + other);
    // Existing analytics entry point for real views remains operational.
    const beforeRealView = await readStats();
    assert.deepEqual(
      (
        await expectStatus(
          guest,
          "POST",
          "/api/analytics/view",
          200,
          { collectionId: id, token: tokens[0] },
          { "User-Agent": "Mozilla/5.0" }
        )
      ).json,
      { ok: true, counted: true }
    );
    assert.equal((await readStats()).summary.views, beforeRealView.summary.views + 1);
    await expectStatus(admin, "DELETE", "/api/collections/" + id, 200);
    assert.equal(tag((await expectStatus(guest, "GET", direct, 404)).text, "og:title"), null);
    await expectStatus(guest, "GET", "/s/" + tokens[0], 404);
    console.log(
      "Collection link previews: public HTML, all 5 share channels, privacy, images, deleted IDs, analytics passed"
    );
  } finally {
    await server.stop();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
