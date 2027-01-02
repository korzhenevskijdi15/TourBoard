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
const tariffMessengers = require("../public/tariff-messenger-display");

const PAGES = [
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

const SOCIAL_PROFILES = [
  ["vk", "ВКонтакте", "https://vk.ru/tourboard_online"],
  ["telegram", "Telegram", "https://t.me/tourboard"],
  ["youtube", "YouTube", "https://youtube.com/@tourboard"],
  ["rutube", "RUTUBE", "https://rutube.ru/channel/84455901/"]
];

function count(html, pattern) {
  return (html.match(new RegExp(pattern.source, "gi")) || []).length;
}

function attribute(tag, name) {
  const match = tag.match(new RegExp("\\b" + name + '="([^"]*)"', "i"));
  return match ? match[1] : null;
}

function faqAnswerMap(html) {
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/i)[1])["@graph"];
  const faq = graph.find((node) => node["@type"] === "FAQPage" && node.url === "https://tourboard.online/faq");
  assert.ok(faq, "FAQ contains an indexable FAQPage graph");
  const text = (value) =>
    value
      .replace(/<[^>]*>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">");
  const visible = [
    ...html.matchAll(
      /<details class="fq-item"><summary>([\s\S]*?)<\/summary><div class="fq-answer"><p>([\s\S]*?)<\/p><\/div><\/details>/g
    )
  ].map((match) => [text(match[1]), text(match[2])]);
  const structured = faq.mainEntity.map((item) => [item.name, item.acceptedAnswer.text]);
  assert.deepEqual(visible, structured, "Visible FAQ answers and JSON-LD must be identical");
  const result = new Map(visible);
  assert.match(result.get("Есть ли ограничения на количество подборок?"), /45 дней[\s\S]*90 дней[\s\S]*восстановить/);
  assert.doesNotMatch(result.get("Есть ли ограничения на количество подборок?"), /60 дней/);
  assert.match(result.get("Нужно ли создавать сделку вручную после сохранения подборки?"), /при сохранении/);
  assert.match(result.get("Для чего нужно расширение?"), /вручную[\s\S]*без расширения/);
  assert.match(result.get("Можно ли отправлять подборки с собственной почты?"), /Основной администратор[\s\S]*SMTP/);
  assert.match(
    result.get("Можно ли получать уведомления о подборках в мессенджерах?"),
    /MAX или Telegram[\s\S]*без CRM/
  );
  assert.match(result.get("Можно ли сформировать договор и счёт из сделки?"), /договор и счёт/);
  const [basic, advanced] = result.get("Что входит в базовую и расширенную аналитику?").split("Расширенная");
  assert.doesNotMatch(basic, /каналам отправки/);
  assert.match(advanced, /каналам отправки/);
  return result;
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

      const graphs = (head.match(/<script type="application\/ld\+json">[\s\S]*?<\/script>/gi) || []).map((block) =>
        JSON.parse(block.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, ""))
      );
      const organizations = graphs
        .flatMap((graph) => graph["@graph"] || [])
        .filter((node) => node["@type"] === "Organization");
      assert.equal(organizations.length, 1, pathname + ": one organization graph");
      assert.deepEqual(
        organizations[0].sameAs,
        SOCIAL_PROFILES.map((profile) => profile[2]),
        pathname + ": official profiles in sameAs"
      );
      const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
      assert.equal(count(main, /class="public-video-lessons"/), pathname === "/start" ? 1 : 0);
      if (pathname === "/start") {
        const videos = main.match(/<section class="public-video-lessons"[\s\S]*?<\/section>/)?.[0];
        assert.ok(videos, "lessons links are in the initial response, without JavaScript");
        assert.match(videos, /Видеоуроки TourBoard/);
        assert.equal(count(videos, /class="public-video-link"/), 2);
        for (const [, name, url] of SOCIAL_PROFILES.filter(([key]) => key === "youtube" || key === "rutube")) {
          assert.ok(videos.includes('href="' + url + '"'));
          assert.ok(videos.includes(">" + name + "</span>"));
        }
        assert.doesNotMatch(videos, /vk\.ru|t\.me/);
        assert.equal(count(videos, /target="_blank" rel="noopener noreferrer"/), 2);
      }
    }
    const emptyFaq = faqAnswerMap((await expectStatus(guest, "GET", "/faq", 200)).text);
    assert.doesNotMatch(emptyFaq.get("Чем отличаются тарифы?"), /доступно соответственно/);
    assert.doesNotMatch(emptyFaq.get("Сколько стоит TourBoard?"), /от 460/);
    const crmPage = (await expectStatus(guest, "GET", "/crm-dlya-turagentstva", 200)).text;
    assert.match(crmPage, /Вы сохраняете подборку/);
    assert.doesNotMatch(crmPage, /при отправке CRM сама создаст сделку/);
    const extensionPage = (await expectStatus(guest, "GET", "/extension", 200)).text;
    const extensionMain = extensionPage.slice(extensionPage.search(/<main\b/i), extensionPage.search(/<\/main>/i));
    assert.equal(count(extensionMain, /<h1\b/), 1);
    assert.match(extensionMain, /Расширение Chrome <span>для турагентов<\/span>/);
    assert.match(extensionPage, /data-server-rendered="true"/);
    assert.match(extensionPage, /"@id":"https:\/\/tourboard\.online\/extension#software"/);
    assert.match(
      extensionMain,
      /href="https:\/\/chromewebstore\.google\.com\/detail\/tourboard\/pnhhakielfikginbamegicaednabcbmi"/
    );
    assert.match(extensionMain, /href="\/trial-request"/);
    assert.match(extensionMain, /Поддерживаемые сайты/);
    assert.match(extensionMain, /Tourvisor/);
    assert.equal(count(extensionMain, /<details\b/), 5);
    for (const asset of [
      "/extension-page.css",
      "/public-navigation.css",
      "/public-navigation.js",
      "/public-social.css"
    ])
      await expectStatus(guest, "GET", asset, 200);
    for (const file of ["tourvisor", "popup", "edit-offer", "collection", "add-offer"]) {
      const response = await fetch(server.baseUrl + "/images/extension/" + file + ".webp");
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type"), /^image\/webp/);
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
    }
    for (const [key] of SOCIAL_PROFILES) {
      const response = await fetch(server.baseUrl + "/images/public-social/" + key + ".svg");
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type"), /^image\/svg\+xml/);
      assert.match(await response.text(), /^<svg /);
    }
    const navPaths = ["/features", "/extension", "/crm-dlya-turagentstva", "/tariffs", "/start", "/examples", "/faq"];
    let commonBottomNav = null;
    let commonSocialFooter = null;
    for (const navigationPath of [...PAGES, "/trial-request", "/tariff-request", "/not-found-nav-test"]) {
      const html = (
        await expectStatus(guest, "GET", navigationPath, navigationPath === "/not-found-nav-test" ? 404 : 200)
      ).text;
      assert.match(html, /<body class="public-site">/);
      const nav = html.match(/<nav class="public-bottom-nav"[\s\S]*?<\/nav>/)?.[0];
      assert.ok(nav, navigationPath + ": mobile navigation is server HTML");
      assert.equal(count(nav, /<details\b/), 1);
      assert.equal(count(nav, /class="public-bottom-item" href=/), 3);
      assert.equal(count(nav, /<a\b/), 7);
      for (const linkPath of navPaths) {
        assert.match(nav, new RegExp('href="' + linkPath + '"'), navigationPath + ": mobile link " + linkPath);
        assert.ok(
          html.slice(0, html.indexOf("</header>")).includes('href="' + linkPath + '"'),
          "desktop link " + linkPath
        );
        assert.ok(
          html.slice(html.indexOf("<footer"), html.indexOf("</footer>")).includes('href="' + linkPath + '"'),
          "footer link " + linkPath
        );
      }
      if (commonBottomNav === null) commonBottomNav = nav;
      else assert.equal(nav, commonBottomNav, "same mobile navigation in every public template");
      const footer = html.slice(html.indexOf("<footer"), html.indexOf("</footer>"));
      const profiles = footer.match(/<div class="public-social-links"[\s\S]*?<\/div>/)?.[0];
      assert.ok(profiles, navigationPath + ": all social links are emitted as HTML without JS");
      assert.equal(count(profiles, /<a\b/), SOCIAL_PROFILES.length);
      assert.deepEqual(
        [...profiles.matchAll(/<a\b[\s\S]*?href="([^"]+)"/g)].map((match) => match[1]),
        SOCIAL_PROFILES.map((profile) => profile[2]),
        navigationPath + ": every profile link in the intended order"
      );
      for (const [key, name, url] of SOCIAL_PROFILES) {
        assert.ok(profiles.includes('href="' + url + '"'), navigationPath + ": official " + name);
        assert.ok(profiles.includes('alt="TourBoard — ' + name + '"'), "accessible icon link name");
        assert.ok(profiles.includes('title="TourBoard — ' + name + '"'), "desktop tooltip");
        assert.ok(profiles.includes('src="/images/public-social/' + key + '.svg"'));
      }
      assert.equal(count(profiles, /target="_blank"/), SOCIAL_PROFILES.length);
      assert.equal(count(profiles, /rel="noopener noreferrer"/), SOCIAL_PROFILES.length);
      assert.match(html, /href="\/public-social\.css"/);
      if (commonSocialFooter === null) commonSocialFooter = profiles;
      else assert.equal(profiles, commonSocialFooter, "same official profiles across public templates");
    }
    for (const privatePath of ["/login", "/cabinet", "/booking", "/c/preview?preview=1"]) {
      const html = (await expectStatus(guest, "GET", privatePath, 200)).text;
      assert.doesNotMatch(html, /class="public-bottom-nav"/, "never add public navigation to " + privatePath);
      assert.doesNotMatch(html, /class="public-social-links"/, "never add public profile links to " + privatePath);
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
    // Messenger comparison uses the configured tariff flags, independently
    // from CRM availability, which determines the notification types.
    const creator = session(server.baseUrl);
    await expectStatus(creator, "POST", "/api/auth/login", 200, {
      username: await server.creatorLogin(),
      password: server.creatorPassword
    });
    const plans = [
      { name: "Старт 0.2", userLimit: 2, crmEnabled: false, maxEnabled: true, telegramEnabled: false },
      { name: "Старт 0.5", userLimit: 5, crmEnabled: false, maxEnabled: true, telegramEnabled: false },
      { name: "Команда 1.0", userLimit: 10, crmEnabled: true, maxEnabled: true, telegramEnabled: true },
      { name: "Команда 1.5", userLimit: 15, crmEnabled: true, maxEnabled: true, telegramEnabled: true },
      { name: "Агентство 2.5", userLimit: 25, crmEnabled: true, maxEnabled: true, telegramEnabled: true },
      { name: "Агентство 5.0", userLimit: 50, crmEnabled: true, maxEnabled: true, telegramEnabled: true }
    ];
    const startTemplates = ["detailed", "simple", "cards-scroll", "modern"];
    const teamTemplates = [...startTemplates, "travel", "journal"];
    const agencyTemplates = [...teamTemplates, "premium", "route"];
    const posted = [];
    for (const [index, plan] of plans.entries()) {
      const availableTemplates = index < 2 ? startTemplates : index < 4 ? teamTemplates : agencyTemplates;
      const price = [460, 1050, 1900, 2550, 3750, 6000][index];
      const input = {
        ...plan,
        publishOnSite: true,
        periodPrices: { 1: price, 3: price * 3 },
        analyticsLevel: index < 4 ? "basic" : "advanced",
        availableTemplates
      };
      const created = (await expectStatus(creator, "POST", "/api/tariffs", 201, input)).json;
      posted.push({ id: (created.tariff || created).id, input });
    }
    let faqWithTariffs = faqAnswerMap((await expectStatus(guest, "GET", "/faq", 200)).text);
    assert.match(faqWithTariffs.get("Чем отличаются тарифы?"), /4, 6 и 8 шаблонов/);
    assert.match(faqWithTariffs.get("Сколько стоит TourBoard?"), /от 460 руб/);
    const pricing = (await expectStatus(guest, "GET", "/tariffs", 200)).text;
    const messengerRow = pricing.match(/<tr><th scope="row">Уведомление в мессенджерах<\/th>([\s\S]*?)<\/tr>/);
    assert.ok(messengerRow, "messenger comparison row is SSR-rendered");
    assert.match(messengerRow[1], /data-label="Старт">MAX<\/td>/);
    assert.match(messengerRow[1], /data-label="Команда">MAX \/ Telegram<\/td>/);
    assert.match(messengerRow[1], /data-label="Агентство">MAX \/ Telegram<\/td>/);
    assert.match(pricing, /Для получения уведомлений подключите мессенджер. Доступные типы определяются тарифом./);
    const pricingCards = [...pricing.matchAll(/<article class="price-card family-card [^"]*">([\s\S]*?)<\/article>/g)];
    assert.equal(pricingCards.length, 3);
    assert.match(pricingCards[0][1], /Уведомления в MAX<\/span>/);
    assert.match(pricingCards[0][1], /Подборка не открыта 48 часов/);
    assert.doesNotMatch(pricingCards[0][1], /Запрос на бронирование|Повышенная активность по подборке/);
    assert.match(pricingCards[1][1], /Уведомления в MAX \/ Telegram/);
    assert.match(pricingCards[2][1], /Уведомления в MAX \/ Telegram/);
    assert.match(
      pricingCards[0][1],
      /Статистика по каналам отправки, клики «Забронировать» и показатели по отдельным предложениям входят только в расширенную аналитику/
    );
    assert.match(pricingCards[2][1], /Также доступны статистика по каналам отправки/);
    // Change the real creator settings. The FAQ must not preserve old counts/price.
    for (const [index, plan] of posted.slice(0, 2).entries()) {
      await expectStatus(creator, "PATCH", "/api/tariffs/" + plan.id, 200, {
        ...plan.input,
        availableTemplates: ["detailed", "simple", "modern"],
        periodPrices: { 1: index ? 1050 : 510, 3: index ? 3150 : 1530 }
      });
      faqWithTariffs = faqAnswerMap((await expectStatus(guest, "GET", "/faq", 200)).text);
      if (index === 0) assert.doesNotMatch(faqWithTariffs.get("Чем отличаются тарифы?"), /доступно соответственно/);
    }
    assert.match(faqWithTariffs.get("Чем отличаются тарифы?"), /3, 6 и 8 шаблонов/);
    assert.match(faqWithTariffs.get("Сколько стоит TourBoard?"), /от 510 руб/);
    const esc = (s) => String(s).replace(/</g, "&lt;").replace(/>/g, "&gt;");
    for (const [plan, expected] of [
      [{ crmEnabled: false, maxEnabled: true, telegramEnabled: true }, "MAX / Telegram"],
      [{ crmEnabled: false, maxEnabled: true, telegramEnabled: false }, "MAX"],
      [{ crmEnabled: true, maxEnabled: false, telegramEnabled: false }, ""],
      [{ crmEnabled: true, maxEnabled: true, telegramEnabled: false }, "MAX"],
      [{ crmEnabled: true, maxEnabled: false, telegramEnabled: true }, "Telegram"],
      [{ crmEnabled: true, maxEnabled: true, telegramEnabled: true }, "MAX / Telegram"]
    ])
      assert.equal(tariffMessengers.label(plan), expected);
    assert.equal(tariffMessengers.cell([{ crmEnabled: true, maxEnabled: true }], esc), "MAX");
    assert.equal(tariffMessengers.cell([{ crmEnabled: true, telegramEnabled: true }], esc), "Telegram");
    const mixed = tariffMessengers.cell(
      [
        { name: "Команда <1.0>", crmEnabled: true, maxEnabled: true },
        { name: "Команда 1.5", crmEnabled: true, telegramEnabled: true }
      ],
      esc
    );
    assert.equal(mixed, "<span>Команда &lt;1.0&gt;: MAX<br>Команда 1.5: Telegram</span>");
    await expectStatus(guest, "GET", "/tariff-messenger-display.js", 200);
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
