"use strict";

// Files from server/public on a real server: content types, caching with ETag and 304 answers,
// the 404 page, path escape protection, and the redirect from www with and without a port.

const assert = require("node:assert/strict");
const http = require("node:http");
const { startTestServer } = require("./server-harness");

function request(baseUrl, pathname, { method = "GET", headers = {} } = {}) {
  const url = new URL(pathname, baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: url.hostname, port: url.port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

const FILES = {
  "/style.css": ["text/css; charset=utf-8", "no-cache"],
  "/cabinet.js": ["text/javascript; charset=utf-8", "no-cache"],
  "/robots.txt": ["text/plain; charset=utf-8", "no-cache"],
  "/sitemap.xml": ["application/xml; charset=utf-8", "no-cache"],
  "/favicon.svg": ["image/svg+xml", "public, max-age=86400"],
  "/favicon.ico": ["image/x-icon", "public, max-age=86400"],
  "/apple-touch-icon.png": ["image/png", "public, max-age=86400"],
  "/fonts/Montserrat-Regular.ttf": ["font/ttf", "public, max-age=86400"]
};

async function main() {
  const server = await startTestServer({ name: "static" });
  try {
    const { baseUrl } = server;
    for (const [pathname, [type, cache]] of Object.entries(FILES)) {
      const first = await request(baseUrl, pathname);
      assert.equal(first.status, 200, pathname);
      assert.equal(first.headers["content-type"], type, pathname + ": content type");
      assert.equal(first.headers["cache-control"], cache, pathname + ": caching");
      assert.ok(first.body.length > 0, pathname + ": file body");
      const etag = first.headers.etag;
      assert.match(etag, /^"[A-Za-z0-9_-]+"$/, pathname + ": ETag");

      // The browser asks again with its version: unchanged files answer 304 without a body.
      const again = await request(baseUrl, pathname, { headers: { "If-None-Match": etag } });
      assert.equal(again.status, 304, pathname + ": unchanged file");
      assert.equal(again.body.length, 0);
      const weak = await request(baseUrl, pathname, { headers: { "If-None-Match": 'W/"other", W/' + etag } });
      assert.equal(weak.status, 304, pathname + ": weak and listed versions are recognised");
      const stale = await request(baseUrl, pathname, { headers: { "If-None-Match": '"old-version"' } });
      assert.equal(stale.status, 200, pathname + ": a changed file is sent again");
      assert.deepEqual(stale.body, first.body);
    }
    const sitemap = await request(baseUrl, "/sitemap.xml");
    assert.match(sitemap.body.toString("utf8"), /<urlset/);

    // A version parameter in the address does not change the file.
    const versioned = await request(baseUrl, "/style.css?v=1.2.3");
    assert.equal(versioned.status, 200);
    assert.equal(versioned.headers.etag, (await request(baseUrl, "/style.css")).headers.etag);

    for (const pathname of ["/no-such-file.css", "/fonts/", "/404-page"]) {
      const missing = await request(baseUrl, pathname);
      assert.equal(missing.status, 404, pathname);
      assert.equal(missing.headers["content-type"], "text/html; charset=utf-8");
      assert.equal(missing.headers["cache-control"], "no-store");
    }
    const escape = await request(baseUrl, "/..%2f..%2fpackage.json");
    assert.ok([403, 404].includes(escape.status), "files outside public/ are not served");
    assert.doesNotMatch(escape.body.toString("utf8"), /tour-selection-server/);

    // www redirects to the main domain, also when the Host header carries a port.
    for (const host of ["www.tourboard.online", "www.tourboard.online:443", "WWW.TourBoard.online:8080"]) {
      const redirect = await request(baseUrl, "/tariffs?x=1", { headers: { Host: host } });
      assert.equal(redirect.status, 301, host);
      assert.equal(redirect.headers.location, "https://tourboard.online/tariffs?x=1", host);
    }
    const main = await request(baseUrl, "/robots.txt", { headers: { Host: "tourboard.online:443" } });
    assert.equal(main.status, 200, "the main domain with a port is not redirected");

    console.log(
      "Static file tests passed: content types, ETag and 304, caching rules, 404 page, path protection, www redirect with ports."
    );
  } catch (error) {
    if (server.output.length) console.error("Server output:\n" + server.output.join(""));
    throw error;
  } finally {
    await server.stop();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
