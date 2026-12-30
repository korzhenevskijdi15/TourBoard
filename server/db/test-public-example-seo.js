"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { Client } = require("pg");
const {
  createDatabase,
  databaseUrl,
  dropDatabase,
  startTestServer,
  session,
  expectStatus
} = require("./server-harness");
const { PUBLIC_EXAMPLES } = require("../public-examples");
const { exampleSeoForRequest } = require("../services/example-seo");
const IDS = [
  "4646d7b8bbc3",
  "51d789376e90",
  "b70a69e4a919",
  "763df570292d",
  "e1ae83d8d28a",
  "82da065b25dc",
  "e1e0605ad52a",
  "0bafc5ef18c2"
];
const head = (html) => html.split("</head>")[0];
const meta = (html, name) =>
  head(html).match(new RegExp('<meta (?:name|property)="' + name + '" content="([^"]*)"'))?.[1];
const canonical = (html) => head(html).match(/<link rel="canonical" href="([^"]*)"/)?.[1];
const pathFor = (id) => "/c/" + id;

async function main() {
  const name = "tourboard_example_seo_" + crypto.randomBytes(4).toString("hex");
  await createDatabase(name);
  let server;
  try {
    server = await startTestServer({ name: "example_seo", database: name });
    const creator = session(server.baseUrl);
    const admin = session(server.baseUrl);
    await expectStatus(creator, "POST", "/api/auth/login", 200, {
      username: await server.creatorLogin(),
      password: server.creatorPassword
    });
    const tariff = (
      await expectStatus(creator, "POST", "/api/tariffs", [200, 201], {
        name: "Демо",
        userLimit: 5,
        analyticsLevel: "basic",
        periodPrices: { 1: 1000 },
        availableTemplates: ["modern"],
        crmEnabled: false
      })
    ).json;
    await expectStatus(creator, "POST", "/api/organizations", [200, 201], {
      companyName: "Демо",
      username: "example-admin",
      password: "example-admin-password",
      adminName: "Демо",
      email: "example-admin@example.com",
      tariffId: (tariff.tariff || tariff).id,
      trialPeriod: false,
      periodMonths: 1
    });
    await expectStatus(admin, "POST", "/api/auth/login", 200, {
      username: "example-admin",
      password: "example-admin-password"
    });
    const client = (
      await expectStatus(admin, "POST", "/api/clients", [200, 201], {
        name: "PRIVATE_CLIENT",
        email: "private@example.com"
      })
    ).json;
    const created = (
      await expectStatus(admin, "POST", "/api/collections", 201, {
        title: "PRIVATE_TITLE",
        template: "modern",
        clientId: (client.client || client).id,
        offers: [
          {
            hotel: "Отель <тест> & спа",
            location: "Анапа",
            price: "99999",
            image: "https://cdn.example.com/hotel.jpg",
            comment: "PRIVATE_COMMENT"
          }
        ]
      })
    ).json;
    const privateId = created.id;
    await server.stop();
    server = null;
    // Duplicate the fictional collection in the isolated database, never on production,
    // with the exact IDs of the eight public gallery entries to exercise the real GET route.
    const pg = new Client({ connectionString: databaseUrl(name) });
    await pg.connect();
    try {
      const aged = "2020-01-01T00:00:00.000Z";
      for (const [index, id] of [...IDS, "old-normal", "old-archived"].entries()) {
        const archived = index === 7 || id === "old-archived" ? aged : null;
        const patch = archived ? { updatedAt: aged, archivedAt: archived } : { updatedAt: aged };
        await pg.query(
          "INSERT INTO collections(id,organization_id,owner_id,client_id,created_at,payload) SELECT $1,organization_id,owner_id,client_id,$3::timestamptz,payload || $4::jsonb FROM collections WHERE id=$2",
          [id, privateId, aged, JSON.stringify(patch)]
        );
      }
    } finally {
      await pg.end();
    }
    server = await startTestServer({ name: "example_seo", database: name });
    const guest = session(server.baseUrl);
    // Retention runs at startup. Exact allowlisted IDs survive both thresholds.
    const oldNormal = (await expectStatus(guest, "GET", "/api/collections/old-normal", 200)).json;
    assert.ok(oldNormal.archivedAt, "ordinary old collection still auto-archives");
    await expectStatus(guest, "GET", "/api/collections/old-archived", 404);
    for (const id of IDS) {
      const row = (await expectStatus(guest, "GET", "/api/collections/" + id, 200)).json;
      if (id !== IDS[7]) assert.ok(!row.archivedAt, "demo must not auto-archive");
      else assert.ok(row.archivedAt, "already archived demo must not be auto-deleted");
    }
    assert.deepEqual(
      PUBLIC_EXAMPLES.map((entry) => new URL(entry[2]).pathname),
      IDS.map(pathFor)
    );
    const sitemap = (await expectStatus(guest, "GET", "/sitemap.xml", 200)).text;
    assert.deepEqual(
      [...sitemap.matchAll(/<loc>https:\/\/tourboard\.online\/c\/([^<]+)<\/loc>/g)].map((m) => m[1]),
      IDS
    );
    assert.equal((sitemap.match(/<loc>/g) || []).length, 19);
    assert.ok(sitemap.includes("<loc>https://tourboard.online/payment-terms</loc>"));
    assert.ok(sitemap.includes("<loc>https://tourboard.online/extension</loc>"));
    const gallery = (await expectStatus(guest, "GET", "/examples", 200)).text;
    assert.deepEqual(
      [...gallery.matchAll(/class="ex-open" href="https:\/\/tourboard\.online\/c\/([^"]+)"/g)].map((m) => m[1]),
      IDS
    );
    assert.match(gallery, /8 примеров · 8 шаблонов/);
    const titles = new Set(),
      descriptions = new Set();
    for (const id of IDS) {
      const page = (await expectStatus(guest, "GET", pathFor(id), 200)).text;
      assert.equal(meta(page, "robots"), "index,follow");
      assert.equal(canonical(page), "https://tourboard.online" + pathFor(id));
      assert.equal((head(page).match(/name="robots"/g) || []).length, 1);
      assert.equal((head(page).match(/name="description"/g) || []).length, 1);
      assert.equal((head(page).match(/rel="canonical"/g) || []).length, 1);
      titles.add(head(page).match(/<title>(.*?)<\/title>/)[1]);
      descriptions.add(meta(page, "description"));
      const alias = await fetch(server.baseUrl + pathFor(id) + "/", { redirect: "manual" });
      assert.equal(alias.status, 301);
      assert.equal(alias.headers.get("location"), "https://tourboard.online" + pathFor(id));
      const headResponse = await fetch(server.baseUrl + pathFor(id), { method: "HEAD" });
      assert.equal(headResponse.status, 200);
      assert.equal(await headResponse.text(), "");
      assert.equal(headResponse.headers.get("x-robots-tag"), null);
      assert.match(meta(page, "description"), /TourBoard/);
      assert.equal(meta(page, "og:title"), "Подборка отдыха — Анапа");
      assert.equal(meta(page, "og:image"), "https://cdn.example.com/hotel.jpg");
      assert.match(page, /data-example-seo="true"/);
      for (const id of ["footerVk", "footerMax", "footerTelegram", "footerWhatsapp", "clientOrgWebsite"])
        assert.equal((page.match(new RegExp('id="' + id + '"', "g")) || []).length, 1, "preserve " + id);
      assert.match(page, /<li>Отель &lt;тест&gt; &amp; спа<\/li>/);
      assert.doesNotMatch(
        page,
        /PRIVATE_TITLE|PRIVATE_CLIENT|PRIVATE_COMMENT|private@example\.com|99999|reservation@bagtravels\.ru|Рюкзак путешествий/
      );
      for (const suffix of ["?tb=bad", "?preview=1", "?utm_source=test", "/?tb=bad"]) {
        const variant = (await expectStatus(guest, "GET", pathFor(id) + suffix, 200)).text;
        assert.equal(meta(variant, "robots"), "noindex,nofollow", suffix);
        assert.equal(canonical(variant), undefined);
        assert.doesNotMatch(variant, /data-example-seo/);
      }
    }
    assert.equal(titles.size, 8);
    assert.equal(descriptions.size, 8);
    for (const pathname of [pathFor(privateId), "/c/unknown", "/c/preview?preview=1", "/client.html"]) {
      const page = (await expectStatus(guest, "GET", pathname, pathname === "/c/unknown" ? 404 : 200)).text;
      assert.equal(meta(page, "robots"), "noindex,nofollow", pathname);
      assert.equal(canonical(page), undefined);
      assert.doesNotMatch(page, /data-example-seo/);
    }
    assert.equal(exampleSeoForRequest(new URL("https://tourboard.online" + pathFor(IDS[0])), IDS[0], null), null);
    const loggedIn = session(server.baseUrl);
    await expectStatus(loggedIn, "POST", "/api/auth/login", 200, {
      username: "example-admin",
      password: "example-admin-password"
    });
    const share = (
      await expectStatus(loggedIn, "POST", "/api/collections/" + IDS[0] + "/shares", 201, { source: "max" })
    ).json;
    const redirected = await fetch(share.trackingUrl, { redirect: "manual" });
    assert.equal(redirected.status, 302);
    const target = new URL(redirected.headers.get("location"));
    const tracked = (await expectStatus(guest, "GET", target.pathname + target.search, 200)).text;
    assert.equal(meta(tracked, "robots"), "noindex,nofollow");
    assert.equal(meta(tracked, "og:url"), share.trackingUrl);
    await expectStatus(loggedIn, "DELETE", "/api/collections/" + IDS[0], 200);
    const deleted = (await expectStatus(guest, "GET", pathFor(IDS[0]), 404)).text;
    const updatedSitemap = (await expectStatus(guest, "GET", "/sitemap.xml", 200)).text;
    assert.equal((updatedSitemap.match(/<loc>/g) || []).length, 18);
    assert.ok(!updatedSitemap.includes(pathFor(IDS[0])));
    const updatedGallery = (await expectStatus(guest, "GET", "/examples", 200)).text;
    assert.ok(!updatedGallery.includes('href="https://tourboard.online' + pathFor(IDS[0]) + '"'));
    assert.match(updatedGallery, /7 примеров · 7 шаблонов/);
    assert.equal(meta(deleted, "robots"), "noindex,nofollow");
    assert.equal(canonical(deleted), undefined);
    console.log(
      "Public examples SEO: exactly eight live URLs, SSR content and privacy, unique metadata, sitemap, tracked links, aliases and deletion passed."
    );
  } finally {
    if (server) await server.stop();
    await dropDatabase(name);
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
