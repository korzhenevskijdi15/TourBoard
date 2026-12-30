"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const { startTestServer } = require("./server-harness");
const { publicPageMeta } = require("../services/http");

const ORIGIN = "https://tourboard.online";
const expectedPublicPaths = [
  "/",
  "/features",
  "/extension",
  "/tariffs",
  "/start",
  "/examples",
  "/faq",
  "/offer",
  "/crm-dlya-turagentstva",
  "/privacy",
  "/payment-terms"
];
function request(baseUrl, pathname, method = "GET", headers = {}) {
  const base = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: base.hostname, port: base.port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () =>
        resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") })
      );
    });
    req.on("error", reject);
    req.end();
  });
}
function head(html) {
  return html.split("</head>")[0];
}

async function main() {
  const server = await startTestServer({ name: "seo_foundation" });
  try {
    assert.deepEqual(new Set(Object.keys(publicPageMeta)), new Set(expectedPublicPaths));
    for (const pathname of expectedPublicPaths) {
      const get = await request(server.baseUrl, pathname);
      const h = await request(server.baseUrl, pathname, "HEAD");
      assert.equal(get.status, 200, pathname);
      assert.equal(h.status, get.status, pathname);
      assert.equal(h.text, "", "HEAD must not return a body");
      assert.equal(h.headers["content-type"], get.headers["content-type"]);
      assert.equal(get.headers["x-robots-tag"], undefined, pathname + " indexable");
      assert.ok(head(get.text).includes('href="' + ORIGIN + pathname + '"'));
    }
    const terms = await request(server.baseUrl, "/payment-terms");
    assert.match(head(terms.text), /<title>Условия оплаты и возврата — TourBoard<\/title>/);
    assert.doesNotMatch(head(terms.text), /"@type":"SoftwareApplication"/);
    assert.match(terms.text, /Условия оплаты и возврата/);
    const sitemap = await request(server.baseUrl, "/sitemap.xml");
    assert.deepEqual(
      new Set([...sitemap.text.matchAll(/<loc>https:\/\/tourboard\.online([^<]*)<\/loc>/g)].map((m) => m[1])),
      new Set(expectedPublicPaths)
    );
    const sitemapHead = await request(server.baseUrl, "/sitemap.xml", "HEAD");
    assert.equal(sitemapHead.status, 200);
    assert.equal(sitemapHead.headers.etag, sitemap.headers.etag);
    assert.equal(sitemapHead.text, "");
    for (const p of [
      "/login",
      "/cabinet",
      "/crm",
      "/setup",
      "/edit",
      "/analytics/fake",
      "/booking",
      "/social-templates",
      "/trial-request",
      "/tariff-request?tariffId=fake",
      "/payment-result",
      "/create-password",
      "/password-recovery",
      "/trial-reminders/stop"
    ]) {
      const r = await request(server.baseUrl, p);
      assert.equal(r.status, 200, p);
      assert.equal(r.headers["x-robots-tag"], "noindex, nofollow", p);
      const h = head(r.text);
      assert.match(h, /<meta\s+name="robots"[^>]*noindex/i, p);
      assert.doesNotMatch(
        h,
        /<link\s+rel="canonical"|application\/ld\+json|<title>TourBoard — подборки туров для туристических агентств<\/title>/i,
        p
      );
    }
    for (const p of [
      "/analytics.html",
      "/crm.html",
      "/cabinet.html",
      "/setup.html",
      "/trial-request.html",
      "/tariff-request.html",
      "/payment-result.html",
      "/create-password.html",
      "/password-recovery.html",
      "/client.html"
    ]) {
      const r = await request(server.baseUrl, p);
      assert.equal(r.status, 200, p);
      assert.equal(r.headers["x-robots-tag"], "noindex, nofollow", p);
      const cached = await request(server.baseUrl, p, "GET", { "If-None-Match": r.headers.etag });
      assert.equal(cached.status, 304, p);
      assert.equal(cached.headers["x-robots-tag"], "noindex, nofollow");
    }
    const aliases = [
      ["/////", "/"],
      ["//features", "/features"],
      ["/features//?utm_source=test", "/features?utm_source=test"],
      ["/index.html", "/"],
      ["/site.html?utm_source=vk", "/?utm_source=vk"],
      ["/tariffs/", "/tariffs"],
      ["/extension/?utm_source=test", "/extension?utm_source=test"],
      ["/examples/", "/examples"],
      ["/privacy/", "/privacy"],
      ["/privacy.html", "/privacy"],
      ["/payment-terms.html", "/payment-terms"],
      ["/crm-dlya-turagentstva/", "/crm-dlya-turagentstva"],
      ["/features?utm_source=test", null]
    ];
    for (const [pathname, target] of aliases) {
      for (const method of ["GET", "HEAD"]) {
        const r = await request(server.baseUrl, pathname, method);
        assert.equal(r.status, target ? 301 : 200, pathname);
        if (target) assert.equal(r.headers.location, ORIGIN + target, pathname);
      }
    }
    for (const pathname of [
      "/not-found-example",
      "//external.example",
      "/c/missing-seo-example",
      "/c/preview",
      "/c/missing-seo-example?preview=1"
    ]) {
      const r = await request(server.baseUrl, pathname);
      assert.equal(r.status, 404, pathname);
      assert.match(r.headers["x-robots-tag"], /noindex/);
      assert.equal(r.headers.location, undefined);
    }
    const preview = await request(server.baseUrl, "/c/preview?preview=1");
    assert.equal(preview.status, 200);
    assert.match(preview.headers["x-robots-tag"], /noindex/);
    const www = await request(server.baseUrl, "//features/?utm_source=test", "GET", { Host: "www.tourboard.online" });
    assert.equal(www.status, 301);
    assert.equal(www.headers.location, ORIGIN + "/features?utm_source=test");
    console.log(
      "SEO foundation: public/utility HTML, static noindex and 304, sitemap, HEAD, legal page, safe normalization, 404/preview passed."
    );
  } finally {
    await server.stop();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
