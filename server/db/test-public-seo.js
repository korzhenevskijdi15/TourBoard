"use strict";

// Search engine tags on the public pages, as the real server sends them: one title, one canonical
// link and one description per page, the Open Graph and Twitter tags, and the structured data.
// The server rewrites these tags in the page source, so the test guards that rewrite.

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { startTestServer, session, expectStatus } = require("./server-harness");
const { renderPublicSeoContent } = require("../seo-pages");
const { PUBLIC_EXAMPLES } = require("../public-examples");

const PAGES = [
  "/",
  "/features",
  "/tariffs",
  "/start",
  "/examples",
  "/faq",
  "/offer",
  "/crm-dlya-turagentstva",
  "/privacy",
  "/payment-terms"
];

function count(html, pattern) {
  return (html.match(new RegExp(pattern.source, "gi")) || []).length;
}

function attribute(tag, name) {
  const match = tag.match(new RegExp("\\b" + name + '="([^"]*)"', "i"));
  return match ? match[1] : null;
}

async function main() {
  const server = await startTestServer({ name: "seo" });
  try {
    const guest = session(server.baseUrl);
    for (const pathname of PAGES) {
      const page = await expectStatus(guest, "GET", pathname, 200);
      const html = page.text;
      const head = html.slice(0, html.search(/<\/head>/i));
      assert.ok(head.length > 0, pathname + ": the page has a head");

      assert.equal(count(html, /<title>/), 1, pathname + ": one title");
      const title = html.match(/<title>([^<]*)<\/title>/i)[1];
      assert.ok(title.trim(), pathname + ": the title is not empty");

      assert.equal(count(head, /<link\s+rel="canonical"/), 1, pathname + ": one canonical link");
      assert.equal(
        attribute(head.match(/<link\s+rel="canonical"[^>]*>/i)[0], "href"),
        "https://tourboard.online" + pathname,
        pathname + ": the canonical link points to the page itself"
      );

      assert.equal(count(head, /<meta\s+name="description"/), 1, pathname + ": one description");
      const description = attribute(head.match(/<meta\s+name="description"[^>]*>/i)[0], "content");
      assert.ok(description && description.length > 20, pathname + ": the description is filled in");

      for (const [attr, key] of [
        ["property", "og:title"],
        ["property", "og:description"],
        ["property", "og:url"],
        ["property", "og:type"],
        ["name", "twitter:card"],
        ["name", "twitter:title"],
        ["name", "twitter:description"]
      ]) {
        const pattern = new RegExp("<meta\\s+" + attr + '="' + key + '"[^>]*>', "gi");
        const tags = head.match(pattern) || [];
        assert.equal(tags.length, 1, pathname + ": one " + key + " tag");
      }
      const ogUrl = head.match(/<meta\s+property="og:url"[^>]*>/i)[0];
      assert.equal(attribute(ogUrl, "content"), "https://tourboard.online" + pathname);
      const ogDescription = head.match(/<meta\s+property="og:description"[^>]*>/i)[0];
      assert.equal(attribute(ogDescription, "content"), description, pathname + ": Open Graph repeats the description");

      for (const block of head.match(/<script type="application\/ld\+json">[\s\S]*?<\/script>/gi) || [])
        assert.doesNotThrow(
          () => JSON.parse(block.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "")),
          pathname + ": structured data is valid JSON"
        );
    }
    const emptyGallery = (await expectStatus(guest, "GET", "/examples", 200)).text;
    assert.doesNotMatch(emptyGallery, /class="ex-open"/, "fresh test database must not advertise missing demo links");
    const examples = renderPublicSeoContent("/examples", { examples: PUBLIC_EXAMPLES });
    const exampleLinks = [...examples.matchAll(/<a class="ex-open"([^>]*)>([^<]*)<\/a>/g)];
    const expectedIds = [
      "4646d7b8bbc3",
      "51d789376e90",
      "b70a69e4a919",
      "763df570292d",
      "e1ae83d8d28a",
      "82da065b25dc",
      "e1e0605ad52a",
      "0bafc5ef18c2"
    ];
    assert.deepEqual(
      exampleLinks.map((m) => attribute(m[1], "href")),
      expectedIds.map((id) => "https://tourboard.online/c/" + id),
      "All eight distinct examples link to the intended collections in order"
    );
    assert.match(examples, /8 примеров · 8 шаблонов/);
    const cards = [...examples.matchAll(/<article class="ex-card">([\s\S]*?)<\/article>/g)];
    assert.equal(cards.length, 8);
    for (const [index, title, region, template, image] of [
      [
        6,
        "Зимовка под солнцем Вьетнама",
        "Вьетнам",
        "Маршрут",
        "/images/examples-podbor/vietnam/palmy-phu-quoc-resort-spa.webp"
      ],
      [
        7,
        "Отдых на Средиземном море",
        "Средиземноморье",
        "Атлас",
        "/images/examples-podbor/mediterranean/4r-salou-park-resort.webp"
      ]
    ]) {
      const card = cards[index][1];
      assert.ok(card.includes("<h2>" + title + "</h2>"));
      assert.ok(card.includes("<span>" + region + "</span><span>Шаблон «" + template + "»</span>"));
      assert.equal(attribute(card.match(/<img[^>]*>/)[0], "src"), image, "Use first offer photo");
      assert.ok(card.includes('href="https://tourboard.online/c/' + expectedIds[index] + '"'));
      const response = await fetch(server.baseUrl + image);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type"), /^image\/webp/);
      const bytes = Buffer.from(await response.arrayBuffer());
      // The supplied asset URLs use .webp, but existing uploads can contain JPEG bytes.
      // Compare against the actual first-offer asset rather than requiring transcoding.
      assert.deepEqual(bytes, readFileSync(path.join(__dirname, "../public", image)));
      assert.ok(
        bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
          (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP")
      );
    }
    for (const [, attrs, label] of exampleLinks) {
      assert.equal(label, "Открыть подборку");
      assert.match(attribute(attrs, "href"), /^https:\/\/tourboard\.online\/c\/[a-f0-9]+$/);
      assert.equal(attribute(attrs, "target"), "_blank");
      assert.equal(attribute(attrs, "rel"), "noopener noreferrer");
    }

    const home = (await expectStatus(guest, "GET", "/", 200)).text;
    const main = home.slice(home.search(/<main\b/i), home.search(/<\/main>/i));
    assert.equal(count(main, /<h1\b/), 1, "/: the home page has one h1");
    assert.match(
      main,
      /<h1[^>]*>[\s\S]*?Сервис подборок туров и CRM для турагентства<\/h1>/,
      "/: the h1 names the service"
    );
    assert.match(main, /Только расширение для Google Chrome/, "/: FAQ answers are in the server HTML");
    assert.match(main, /data-pains="after"[\s\S]*Заявка уже в CRM/, "/: both before/after tabs are in the server HTML");
    assert.match(home, /"@type":"FAQPage"/, "/: the home page has FAQ structured data");
    console.log(
      "Public SEO tests passed: one title, canonical link, description and social tags on every public page."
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
