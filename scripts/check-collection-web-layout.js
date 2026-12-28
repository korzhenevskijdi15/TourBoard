"use strict";

// Optional browser regression test (same Playwright setup as screenshots.js):
// npm install --no-save playwright && npx playwright install chromium
// node scripts/check-collection-web-layout.js
// PLAYWRIGHT_CHROMIUM_PATH and SCREENSHOT_DIR are optional.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  throw Error("Playwright is required. Run npm install --no-save playwright && npx playwright install chromium");
}
const publicDir = path.resolve(__dirname, "../server/public");
const origin = "http://127.0.0.1:9876";
const templates = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium", "route"];
const modernTravel = (template) => template === "modern" || template === "travel";
const editorial = (template) => template === "journal" || template === "premium";
const atlas = (template) => template === "cards-scroll";
const routeTemplate = (template) => template === "route";
const checkExpandable = (template) =>
  modernTravel(template) || editorial(template) || atlas(template) || routeTemplate(template);
const priceSelector = (template) => (editorial(template) ? `.${template}-price` : ".client-price");
const mimeTypes = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
  ".webp": "image/webp"
};
const photo =
  "data:image/svg+xml;base64," +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="650"><rect width="1000" height="650" fill="#cfe5ea"/><path d="M0 400L250 190L400 340L620 150L1000 420V650H0Z" fill="#577c88"/><rect y="480" width="1000" height="170" fill="#8bc3c6"/><circle cx="850" cy="110" r="52" fill="#ffe1a0"/></svg>'
  ).toString("base64");
const description = "Уютный отель с зелёной территорией, бассейном и пляжем. В номере кондиционер и балкон. ".repeat(6);
const baseOffer = {
  hotel: "Отель «Лазурный берег» 4*",
  location: "Турция, Анталья, 200 м до пляжа",
  date: "02.06.2027",
  nights: "7",
  adults: "2",
  children: 1,
  childAges: ["5 лет"],
  meal: "Завтрак + Обед + Ужин",
  room: "Двухместный стандартный номер с балконом",
  departureCity: "Москва",
  flightIncluded: "yes",
  tariff: "Раннее бронирование",
  description,
  comment: "Удобный вариант для семьи с ребёнком.",
  cancellation: "Бесплатная отмена до указанной даты.",
  price: "129 709",
  currency: "RUB",
  discountPercent: 10,
  image: photo
};
function fixture(template, stress) {
  const settings = {
    name: "Анна Петрова",
    phone: "+7 (900) 000-00-00",
    email: stress ? `${"verylongmail".repeat(4)}@example.invalid` : "booking@example.invalid",
    telegram: "https://t.me/example_audit",
    whatsapp: "https://wa.me/79000000000",
    max: "https://max.ru/example-audit",
    vk: "https://vk.com/example_audit",
    logo: photo,
    companyName: "Тестовое агентство",
    address: "г. Москва, Тестовая улица, 100",
    website: "https://example.invalid",
    managerPhoto: stress ? "" : photo,
    welcomeText: "Подберу подходящий отдых и отвечу на ваши вопросы."
  };
  const longOffer = {
    ...baseOffer,
    hotel: "GrandResortInternational" + "QualityPremiumDeluxe".repeat(5),
    location: "Местоположение " + "СевероЗападный".repeat(6),
    room: "FamilyDeluxe" + "PremiumResidence".repeat(6),
    description: "Описание " + "X".repeat(120)
  };
  if (modernTravel(template)) {
    settings.name = "Мария Соколова";
    settings.companyName = "Учебное туристическое агентство";
    settings.welcomeText = "Помогу выбрать подходящий отель и ответить на вопросы.";
    longOffer.hotel = "SeasideHotel" + "InternationalFamilyDeluxe".repeat(4);
    longOffer.description = "Описание " + "X".repeat(420);
  }
  if (editorial(template) || atlas(template) || routeTemplate(template)) {
    settings.name = stress ? "Александра " + "МеждународныйКонсультант".repeat(4) : "Елена Смирнова";
    settings.companyName = stress ? "ТуристическоеАгентство".repeat(7) : "Учебное туристическое агентство";
    settings.logo = stress ? "" : photo;
    settings.welcomeText = stress
      ? "Помогу выбрать отель. " + "Достопримечательности".repeat(10)
      : "Помогу выбрать подходящий отдых.";
    settings.address = stress ? "Адрес " + "ОченьДлинноеНазвание".repeat(6) : settings.address;
    settings.website = stress ? "https://example.invalid/" + "longpage".repeat(18) : settings.website;
    longOffer.hotel = "Resort" + "InternationalFamilyDeluxe".repeat(7);
    longOffer.description = "Описание " + "X".repeat(349) + "🚀" + "Y".repeat(62);
    longOffer.comment = "Комментарий " + "СемейныйОтдых".repeat(10);
    longOffer.cancellation = "Условия " + "ПравилаБронирования".repeat(10);
  }
  const collection = {
    id: "local-fixture",
    title: stress ? "Семейная подборка " + "Международный".repeat(8) : "Отдых на море, июнь 2027",
    template,
    availableTemplates: templates,
    offers: [
      stress
        ? longOffer
        : editorial(template)
          ? { ...baseOffer, hotel: "Отель «Янтарный берег» 4*" }
          : modernTravel(template)
            ? { ...baseOffer, hotel: "Отель «Тихая бухта» 4*" }
            : baseOffer,
      {
        ...baseOffer,
        hotel: "Отель с недоступной фотографией",
        image: origin + "/missing-fixture.jpg",
        ...(checkExpandable(template)
          ? {
              description: (editorial(template) || atlas(template) || routeTemplate(template) ? "🚀" : "Я").repeat(360)
            }
          : {})
      },
      { hotel: "Апартаменты без фотографии", image: "", price: "99 999", currency: "RUB" }
    ]
  };
  return { collection, settings };
}

async function setupRoute(page, collection, settings, auth = null) {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    // Never connect to the live service, send email, record analytics or book.
    if (url.origin !== origin) return route.abort();
    let pathname = url.pathname;
    if (pathname.startsWith("/api/collections/")) return route.fulfill({ json: collection });
    if (pathname === "/api/public/settings" || pathname === "/api/preview/settings")
      return route.fulfill({ json: settings });
    if (pathname === "/api/auth/me")
      return auth ? route.fulfill({ json: auth }) : route.fulfill({ status: 401, json: {} });
    if (pathname.startsWith("/api/")) return route.fulfill({ json: {} });
    if (pathname === "/editor-fixture") {
      const payload = JSON.stringify({ type: "tb-preview", collection, settings }).replaceAll("<", "\\u003c");
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:0}</style><script>window.addEventListener("message",function(e){if(e.origin===location.origin&&e.data.type==="tb-preview-ready")e.source.postMessage(${payload},location.origin)});</script><iframe src="/c/local-fixture?preview=1"></iframe>`
      });
    }
    if (pathname.startsWith("/c/")) pathname = "/client.html";
    const file = path.resolve(publicDir, "." + pathname);
    if (!file.startsWith(publicDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
      return route.fulfill({ status: 404, body: "" });
    return route.fulfill({
      body: fs.readFileSync(file),
      contentType: mimeTypes[path.extname(file)] || "application/octet-stream"
    });
  });
}
async function inspectAtlasBrand(surface, settings, hasLogo, hasPhoto) {
  const logo = surface.locator("#clientOrgLogo");
  const name = surface.locator(".client-header .atlas-brand-name");
  if (hasLogo) {
    await logo.waitFor({ state: "visible" });
    assert.ok(await logo.evaluate((img) => img.naturalWidth > 0));
    assert.equal(await name.count(), 0);
    assert.equal(await logo.getAttribute("src"), settings.logo.trim());
  } else {
    await name.waitFor({ state: "visible" });
    assert.equal(await name.textContent(), settings.companyName.trim());
    assert.equal(await name.evaluate((el) => getComputedStyle(el).wordBreak), "normal");
    assert.ok(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 2));
    assert.equal(await logo.isVisible(), false);
    assert.ok(!((await logo.getAttribute("src")) || "").includes("/logo/tourboard-logo.png"));
  }
  const photoBox = surface.locator("#app .atlas-manager .manager-photo-avatar");
  if (hasPhoto) {
    await photoBox.locator("img").waitFor({ state: "visible" });
    assert.ok(await photoBox.locator("img").evaluate((img) => img.naturalWidth > 0));
  } else {
    await photoBox.waitFor({ state: "detached" });
    assert.equal(await surface.locator("#app .atlas-initials").count(), 0);
  }
  const manager = surface.locator("#app .atlas-manager");
  assert.ok(await manager.locator(".client-manager-copy > strong").isVisible());
  assert.equal(await manager.locator(".client-manager-buttons a").count(), 4);
  const position = await manager.evaluate((el) => {
    const copy = el.querySelector(".client-manager-copy").getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const left = getComputedStyle(el).paddingLeft;
    return {
      copyLeft: copy.left,
      boxLeft: box.left,
      padding: parseFloat(left),
      width: el.clientWidth,
      scroll: el.scrollWidth
    };
  });
  assert.ok(position.scroll <= position.width + 2);
  if (!hasPhoto)
    assert.ok(Math.abs(position.copyLeft - position.boxLeft - position.padding) <= 2, "No reserved avatar space");
  assert.equal(await surface.locator("#app .atlas-kicker").textContent(), "Персональная подборка");
  assert.equal(await surface.locator("#app .atlas-detail-link").count(), 0);
  assert.ok(!(await surface.locator("#app .atlas-hero").textContent()).match(/\d+ вариант/));
  assert.match(await surface.locator("#app .atlas-section-bar span").textContent(), /\d+ вариант/);
}
async function inspect(surface, template, width, stress) {
  await surface.waitForSelector("body.client-template-" + template);
  await surface.evaluate(() => document.fonts.ready);
  // Scroll to trigger lazy image loading; wait for its fallback to appear.
  const second = surface.locator("#app article").nth(1);
  await second.scrollIntoViewIfNeeded();
  await surface.waitForSelector(
    template === "detailed"
      ? ".universal-image-cell.image-error .universal-image-placeholder"
      : editorial(template)
        ? `.${template}-photo-link.image-error .${template}-photo-error-placeholder`
        : ".client-photo-wrap.image-error .client-photo-fallback",
    { state: "visible" }
  );
  if (checkExpandable(template)) {
    const button = surface.locator("#app article").nth(0).locator(".client-description-toggle");
    await button.waitFor({ state: "visible" });
    assert.equal(await button.getAttribute("aria-expanded"), "false");
    assert.equal(
      await button.textContent(),
      template === "travel" || editorial(template) || atlas(template) || routeTemplate(template)
        ? "Подробнее"
        : "подробное описание"
    );
    const paragraph = surface
      .locator("#app article")
      .nth(0)
      .locator(editorial(template) ? `.${template}-description` : ".client-description");
    const excerpt = await paragraph.textContent();
    const full = await paragraph.getAttribute("data-full");
    assert.ok(full.length > 360 && excerpt.endsWith("…") && excerpt.length < full.length);
    assert.equal(
      await surface.locator("#app article").nth(1).locator(".client-description-toggle").count(),
      0,
      `${template}/${width}/${stress}: 360-character description must not toggle`
    );
    await button.click();
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.equal(await button.textContent(), "Свернуть");
    assert.equal(await paragraph.textContent(), full);
    const dimensions = await paragraph.evaluate((el) => ({ width: el.clientWidth, contentWidth: el.scrollWidth }));
    assert.ok(dimensions.contentWidth <= dimensions.width + 3, "Expanded description must wrap");
    await button.click();
    assert.equal(await button.getAttribute("aria-expanded"), "false");
    assert.equal(await paragraph.textContent(), excerpt);
    assert.equal(
      await button.textContent(),
      template === "travel" || editorial(template) || atlas(template) || routeTemplate(template)
        ? "Подробнее"
        : "подробное описание"
    );
    assert.equal(
      await surface
        .locator("#app article")
        .nth(0)
        .locator(priceSelector(template) + " s")
        .textContent(),
      "129 709 ₽"
    );
    assert.match(
      await surface
        .locator("#app article")
        .nth(0)
        .locator(priceSelector(template) + " strong")
        .textContent(),
      /116[\s\u00a0\u202f]738 ₽/
    );
    assert.match(await surface.locator("#app article").nth(0).locator(priceSelector(template)).textContent(), /−10%/);
  }
  const metrics = await surface.evaluate(
    ({ template, width }) => {
      const bounds = (el) => el.getBoundingClientRect();
      const isEditorial = template === "journal" || template === "premium";
      const avatar = document.querySelector(
        isEditorial ? `#app .${template}-manager > img` : "#app .manager-photo-avatar"
      );
      const avatarImg = isEditorial ? avatar : avatar?.querySelector("img");
      const social = [
        ...document.querySelectorAll(
          isEditorial ? `#app .${template}-manager-links a` : "#app .client-manager-buttons a"
        )
      ];
      const visible = (el) => !!el && !!el.getClientRects().length && bounds(el).width > 0 && bounds(el).height > 0;
      const boxes = social.map((el) => {
        const label = el.querySelector("span");
        return {
          top: Math.round(bounds(el).top),
          width: bounds(label).width,
          height: bounds(label).height,
          lineHeight: parseFloat(getComputedStyle(label).lineHeight),
          nowrap: getComputedStyle(label).whiteSpace,
          overflowing: el.scrollWidth > el.clientWidth + 2
        };
      });
      const main = document.querySelector("#app");
      const overflow = [
        ...main.querySelectorAll(
          "h1, h2, .client-location, .universal-details td, .strict-details td, .client-manager-copy, .universal-price, .client-price" +
            (template === "modern" || template === "travel"
              ? ", .client-description, .travel-object-detail strong, .client-chip, .client-price-caption"
              : template === "cards-scroll"
                ? ", .atlas-description, .atlas-location, .atlas-fact-value, .atlas-note, .atlas-price-info"
                : template === "route"
                  ? ", .route-hotel, .route-location, .route-description, .route-dates, .route-fact > div, .route-note, .route-price-info"
                  : isEditorial
                    ? `, .${template}-contacts, .${template}-contacts a, .${template}-brand, .${template}-location, .${template}-description, .${template}-offer-content, .${template}-detail strong, .${template}-price, .${template}-manager > div, .${template}-note`
                    : "")
        )
      ]
        .filter((el) => visible(el) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 3)
        .map((el) => el.className || el.tagName);
      const articles = [...main.querySelectorAll("article")];
      const placeholderSelector =
        template === "detailed"
          ? ".universal-image-placeholder"
          : isEditorial
            ? `.${template}-no-photo`
            : ".client-photo-fallback";
      const photos = articles.map((el) => {
        const placeholder = el.querySelector(placeholderSelector);
        const img = el.querySelector("img");
        const box = placeholder && bounds(placeholder);
        const wrap = placeholder && bounds(placeholder.parentElement);
        return {
          placeholder: visible(placeholder),
          image: visible(img),
          naturalWidth: img?.naturalWidth || 0,
          placeholderFits: !!box && box.width <= wrap.width + 2 && box.height <= wrap.height + 2
        };
      });
      const hero = template === "travel" ? document.querySelector("#app > .client-hero") : null;
      const style = hero && getComputedStyle(hero);
      return {
        hero: hero
          ? {
              width: bounds(hero).width,
              left: bounds(hero).left,
              right: bounds(hero).right,
              appLeft: bounds(main).left,
              appRight: bounds(main).right,
              appWidth: main.clientWidth,
              radii: [
                style.borderTopLeftRadius,
                style.borderTopRightRadius,
                style.borderBottomRightRadius,
                style.borderBottomLeftRadius
              ]
            }
          : null,
        viewport: document.documentElement.clientWidth,
        docWidth: document.documentElement.scrollWidth,
        overflow,
        avatar:
          avatar && visible(avatar)
            ? {
                w: bounds(avatar).width,
                h: bounds(avatar).height,
                wImg: bounds(avatarImg).width,
                hImg: bounds(avatarImg).height,
                fit: getComputedStyle(avatarImg).objectFit
              }
            : null,
        boxes,
        photos,
        cta: [...main.querySelectorAll("article .client-cta")].map((el) => ({
          text: el.textContent.trim(),
          url: el.href
        })),
        width
      };
    },
    { template, width }
  );
  const test = [template, width, stress ? "long" : "normal"].join("/");
  assert.ok(metrics.docWidth <= metrics.viewport + 1, `${test}: document overflow ${metrics.docWidth}`);
  assert.deepEqual(metrics.overflow, [], `${test}: content overflow`);
  if (atlas(template)) {
    assert.equal(await surface.locator("#offersPrev,#offersNext,.client-offers-scroll").count(), 0);
    assert.equal(await surface.locator("#app .atlas-facts").count(), 2);
    assert.equal(await surface.locator("#app article").nth(0).locator(".atlas-fact").count(), 8);
    const grid = await surface
      .locator("#app article")
      .nth(0)
      .locator(".atlas-split")
      .evaluate((el) => {
        const a = el.children[0].getBoundingClientRect(),
          b = el.children[1].getBoundingClientRect();
        return {
          equal: Math.abs(a.height - b.height) < 1 && Math.abs(a.top - b.top) < 1,
          stacked: Math.abs(a.width - b.width) < 1 && b.top >= a.bottom - 1
        };
      });
    assert.ok(width > 700 ? grid.equal : grid.stacked, `${test}: Atlas split layout ${JSON.stringify(grid)}`);
    // Old carousel CSS previously gave the booking button 100% width even on
    // desktop. Catch collapsed, character-by-character price rendering.
    for (const row of await surface.locator("#app .atlas-price-row").all()) {
      const px = await row.evaluate((el) => {
        const a = el.querySelector(".atlas-price-info").getBoundingClientRect();
        const b = el.querySelector(".client-cta").getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const price = el.querySelector(".client-price").getBoundingClientRect();
        return {
          row: r.width,
          info: a.width,
          infoHeight: a.height,
          button: b.width,
          priceHeight: price.height,
          stacked: b.top >= a.bottom - 1
        };
      });
      assert.ok(
        px.info > 120 && px.priceHeight < 120 && px.infoHeight < 160,
        `${test}: price column collapsed ${JSON.stringify(px)}`
      );
      assert.ok(
        width > 700 ? !px.stacked && px.button < px.row * 0.6 : px.stacked && Math.abs(px.info - px.button) < 1,
        `${test}: Atlas price layout ${JSON.stringify(px)}`
      );
    }
    assert.ok(!(await surface.locator("#app").textContent()).includes("↗"));
    const { settings } = fixture(template, stress);
    await inspectAtlasBrand(surface, settings, !stress, !stress);
    const firstOffer = surface.locator("#app article").nth(0);
    assert.equal(
      await firstOffer.locator("h2 a").getAttribute("href"),
      await firstOffer.locator(".client-photo-link").getAttribute("href")
    );
  }
  if (routeTemplate(template)) {
    assert.equal(await surface.locator("#app .route-ticket-head h2").count(), 3);
    assert.deepEqual(await surface.locator("#app .route-number").allTextContents(), ["01", "02", "03"]);
    assert.equal(await surface.locator("#app .route-ticket-body h2").count(), 0);
    assert.equal(await surface.locator("#app .route-detail-link").count(), 0);
    assert.ok(!(await surface.locator("#app").textContent()).includes("Подробнее об отеле"));
    assert.equal(
      await surface.locator("#app .route-hotel h2 a").first().getAttribute("href"),
      await surface.locator("#app .route-photo .client-photo-link").first().getAttribute("href")
    );

    assert.match(await surface.locator("#app .route-dates").first().textContent(), /09\.06\.2027/);
    assert.ok(!(await surface.locator("#app").textContent()).includes("Паспорт поездки"));
    assert.ok(!(await surface.locator("#app").textContent()).includes("↗"));
    assert.equal(await surface.locator("#app .route-manager .client-manager-buttons img").count(), 0);
    const split = await surface
      .locator("#app .route-ticket-body")
      .first()
      .evaluate((el) => {
        const a = el.children[0].getBoundingClientRect(),
          b = el.children[1].getBoundingClientRect();
        return {
          equal: Math.abs(a.top - b.top) < 1 && Math.abs(a.height - b.height) < 1,
          stacked: b.top >= a.bottom - 1
        };
      });
    assert.ok(width > 700 ? split.equal : split.stacked, JSON.stringify(split));
  }
  if (template === "travel") {
    const expectedRadius = width <= 640 ? "12px" : "16px";
    assert.ok(
      metrics.hero.width <= metrics.hero.appWidth + 1 &&
        metrics.hero.left >= metrics.hero.appLeft &&
        metrics.hero.right <= metrics.hero.appRight,
      `${test}: hero clipped by parent ${JSON.stringify(metrics.hero)}`
    );
    assert.deepEqual(metrics.hero.radii, Array(4).fill(expectedRadius), `${test}: inconsistent radius`);
  }
  if (template !== "simple" && !stress) {
    assert.ok(metrics.avatar, `${test}: missing manager avatar`);
    const maxAvatar = editorial(template) ? 64 : 52;
    assert.ok(
      metrics.avatar.w <= maxAvatar &&
        metrics.avatar.h <= maxAvatar &&
        metrics.avatar.wImg <= maxAvatar &&
        metrics.avatar.hImg <= maxAvatar,
      `${test}: unbounded avatar`
    );
    assert.equal(metrics.avatar.fit, "cover");
  } else assert.equal(metrics.avatar, null, `${test}: unexpected avatar`);
  assert.equal(metrics.boxes.length, 4);
  if (editorial(template)) {
    const manager = surface.locator(`#app .${template}-manager-links`);
    const footer = surface.locator(".client-footer-links");
    assert.equal(await manager.locator("a").count(), 4);
    assert.equal(await footer.locator("a").count(), 4);
    assert.equal(await manager.locator("img,svg").count(), template === "premium" ? 0 : 4);
    assert.equal(await footer.locator("img,svg").count(), template === "premium" ? 0 : 4);
    assert.deepEqual(await manager.locator("a").allTextContents(), ["Telegram", "WhatsApp", "MAX", "ВКонтакте"]);
  }
  if (template === "simple" && width <= 620) {
    assert.equal(new Set(metrics.boxes.map((b) => b.top)).size, 2, `${test}: socials must use two rows`);
    assert.ok(
      metrics.boxes.every((b) => b.nowrap === "nowrap" && !b.overflowing && b.height <= b.lineHeight + 1),
      `${test}: broken social label`
    );
  }
  if (checkExpandable(template)) {
    assert.ok(
      metrics.boxes.every((b) => !b.overflowing && b.height < 30),
      `${test}: broken social label`
    );
  }
  assert.equal(metrics.photos.length, 3);
  assert.equal(metrics.photos[0].placeholder, false);
  assert.ok(metrics.photos[0].image && metrics.photos[0].naturalWidth > 0);
  assert.ok(metrics.photos[1].placeholder && !metrics.photos[1].image, `${test}: broken photo fallback`);
  assert.ok(metrics.photos[2].placeholder && !metrics.photos[2].image, `${test}: missing photo fallback`);
  if (checkExpandable(template)) {
    assert.ok(
      metrics.photos.slice(1).every((p) => p.placeholderFits),
      `${test}: clipped photo placeholder`
    );
  }
  assert.equal(metrics.cta.length, 3);
  metrics.cta.forEach(({ text, url }, index) => {
    assert.equal(text, "Забронировать", `${test}: booking label`);
    const u = new URL(url);
    assert.equal(u.pathname, "/booking");
    assert.equal(u.searchParams.get("collectionId"), "local-fixture");
    assert.equal(u.searchParams.get("offerIndex"), String(index));
  });
  return metrics;
}
async function main() {
  const browser = await chromium.launch({
    ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  let checks = 0;
  try {
    for (const template of process.env.ONLY_TEMPLATE
      ? templates.filter((t) => t === process.env.ONLY_TEMPLATE)
      : templates) {
      for (const width of [320, 390, 768, 1440]) {
        for (const stress of [false, true]) {
          const { collection, settings } = fixture(template, stress);
          const context = await browser.newContext({ viewport: { width, height: 1000 } });
          try {
            const page = await context.newPage();
            const errors = [];
            page.on("pageerror", (e) => errors.push(e.message));
            await setupRoute(page, collection, settings);
            await page.goto(origin + "/c/local-fixture");
            await inspect(page, template, width, stress);
            assert.deepEqual(errors, []);
            if (process.env.SCREENSHOT_DIR && !stress && (width === 390 || width === 1440)) {
              await page.evaluate(() => window.scrollTo(0, 0));
              await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `${template}-${width}.png`) });
              if (template === "travel") {
                await page.locator("#app > .client-hero").screenshot({
                  path: path.join(process.env.SCREENSHOT_DIR, `travel-${width}-hero.png`)
                });
              }
              if (checkExpandable(template)) {
                const card = page.locator("#app article").nth(0);
                await card.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `${template}-${width}-card.png`) });
                if (width === 390) {
                  await page
                    .locator("#app article")
                    .nth(1)
                    .locator(editorial(template) ? `.${template}-photo-error-placeholder` : ".client-photo-wrap")
                    .screenshot({
                      path: path.join(process.env.SCREENSHOT_DIR, `${template}-${width}-photo-fallback.png`)
                    });
                }
                if (template === "travel" || editorial(template)) {
                  const toggle = card.locator(".client-description-toggle");
                  await toggle.click();
                  await card.screenshot({
                    path: path.join(process.env.SCREENSHOT_DIR, `${template}-${width}-expanded.png`)
                  });
                  await toggle.click();
                }
              }
            }
            checks++;
          } finally {
            await context.close();
          }
        }
      }
      // Exercise the existing mobile editor iframe protocol, not a second renderer.
      const { collection, settings } = fixture(template, false);
      const context = await browser.newContext({ viewport: { width: 390, height: 1000 } });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await setupRoute(page, collection, settings);
        await page.goto(origin + "/editor-fixture");
        const frame = page.frames().find((f) => f.url().includes("preview=1"));
        assert.ok(frame);
        await inspect(frame, template, 390, false);
        assert.equal(await frame.locator("#collectionControlBar").isVisible(), false);
        assert.deepEqual(errors, []);
        checks++;
      } finally {
        await context.close();
      }
    }
    for (const width of [320, 1440]) {
      for (const count of [0, 1, 10]) {
        const { collection, settings } = fixture("cards-scroll", false);
        collection.offers = Array.from({ length: count }, (_, i) => ({
          ...baseOffer,
          hotel: "Нейтральный вариант " + i,
          descriptionLink: i === 0 ? "javascript:alert(1)" : "https://example.invalid/hotel/" + i,
          image: i === 0 ? "" : photo,
          ...(i === 0 ? { flightIncluded: "no", departureCity: "" } : {})
        }));
        settings.telegram = "javascript:alert(1)";
        settings.website = "javascript:alert(1)";
        const page = await browser.newPage({ viewport: { width, height: 1000 } });
        try {
          await setupRoute(page, collection, settings);
          await page.goto(origin + "/c/local-fixture");
          await page.waitForSelector("#app .atlas-hero");
          assert.equal(await page.locator("#app article").count(), count);
          assert.equal(await page.locator("#app .client-cta").count(), count);
          assert.equal(await page.locator("a[href^='javascript:']").count(), 0);
          assert.ok(
            await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)
          );
          const cards = await page.locator("#app article").evaluateAll((els) =>
            els.map((el) => {
              const rect = el.getBoundingClientRect();
              return {
                top: rect.top,
                bottom: rect.bottom,
                book: el.querySelector(".client-cta").href,
                href: el.querySelector("h2 a").href
              };
            })
          );
          cards.forEach((card, i) => {
            assert.equal(new URL(card.book).searchParams.get("offerIndex"), String(i));
            assert.ok(card.href.startsWith("https://"));
            if (i) assert.ok(card.top >= cards[i - 1].bottom);
          });
          if (count) {
            assert.equal(
              await page.locator("#app article").nth(0).locator(".atlas-facts").getByText("Без перелёта").count(),
              1
            );
          } else assert.equal(await page.locator("#app .client-empty").count(), 1);
          checks++;
        } finally {
          await page.close();
        }
      }
    }
    // Actual public page + editor iframe protocol: organization logo/manager
    // avatar presence, broken assets, whitespace/default logo, template changes.
    for (const width of [320, 390, 1440]) {
      for (const [label, customLogo, managerPhoto, hasLogo, hasPhoto] of [
        ["custom", photo, photo, true, true],
        ["none", "", "", false, false],
        ["whitespace", "   ", "   ", false, false],
        ["default-relative", "/logo/tourboard-logo.png", "", false, false],
        ["default-absolute", "https://tourboard.online/logo/tourboard-logo.png?v=1", "", false, false],
        ["broken", origin + "/missing-logo.png", origin + "/missing-avatar.jpg", false, false]
      ]) {
        const { collection, settings } = fixture("cards-scroll", false);
        collection.offers = [{ ...baseOffer, descriptionLink: "https://example.invalid/hotel" }];
        collection.canManageCollection = true;
        settings.logo = customLogo;
        settings.managerPhoto = managerPhoto;
        const page = await browser.newPage({ viewport: { width, height: 1000 } });
        try {
          await setupRoute(page, collection, settings, { user: { role: "admin" }, access: { restricted: true } });
          await page.goto(origin + "/c/local-fixture");
          await page.waitForSelector("#app .atlas-hero");
          await inspectAtlasBrand(page, settings, hasLogo, hasPhoto);
          const heroMeta = await page.locator("#app .atlas-hero-meta").textContent();
          assert.ok(heroMeta.includes(baseOffer.date));
          assert.ok(heroMeta.includes("2 взрослых"));
          await page.locator("#chooseCollectionTemplate").click();
          await page.locator('#collectionTemplateMenu [data-template="modern"]').click();
          await page.waitForSelector("body.client-template-modern");
          await page.locator("#clientOrgLogo").waitFor({ state: "visible" });
          if (["none", "whitespace", "broken"].includes(label)) {
            await page.locator('#clientOrgLogo[src="/logo/tourboard-logo.png"]').waitFor({ state: "visible" });
          }
          assert.equal(await page.locator(".atlas-brand-name").count(), 0);
          await page.locator("#chooseCollectionTemplate").click();
          await page.locator('#collectionTemplateMenu [data-template="cards-scroll"]').click();
          await page.waitForSelector("#app .atlas-hero");
          await inspectAtlasBrand(page, settings, hasLogo, hasPhoto);
          if (process.env.SCREENSHOT_DIR && width !== 320 && ["custom", "none"].includes(label)) {
            await page.goto(origin + "/c/local-fixture");
            await page.waitForSelector("#app .atlas-hero");
            await inspectAtlasBrand(page, settings, hasLogo, hasPhoto);
            await page.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, `atlas-${width}-${label}.png`) });
          }
          // Check the editor's iframe message pathway, including unsaved blank
          // and broken settings replacing the previous API values.
          await page.goto(origin + "/editor-fixture");
          const frame = page.frames().find((f) => f.url().includes("preview=1"));
          assert.ok(frame);
          await frame.waitForSelector("#app .atlas-hero");
          await inspectAtlasBrand(frame, settings, hasLogo, hasPhoto);
          assert.equal(await frame.locator("#collectionControlBar").isVisible(), false);
          await page.evaluate(
            ({ collection, settings, origin }) => {
              document
                .querySelector("iframe")
                .contentWindow.postMessage(
                  { type: "tb-preview", collection: { ...collection, template: "modern" }, settings },
                  origin
                );
            },
            { collection, settings, origin }
          );
          await frame.waitForSelector("body.client-template-modern");
          await frame.locator("#clientOrgLogo").waitFor({ state: "visible" });
          const replacement = { ...settings, logo: hasLogo ? "" : photo, managerPhoto: hasPhoto ? "" : photo };
          await page.evaluate(
            ({ collection, settings, origin }) => {
              document
                .querySelector("iframe")
                .contentWindow.postMessage({ type: "tb-preview", collection, settings }, origin);
            },
            { collection, settings: replacement, origin }
          );
          await frame.waitForSelector("#app .atlas-hero");
          await inspectAtlasBrand(frame, replacement, !hasLogo, !hasPhoto);
          checks++;
        } finally {
          await page.close();
        }
      }
    }
    // Switching templates without refreshing must also restore/remove footer
    // icons appropriately, including the actual toolbar action.
    for (const width of [390, 1440]) {
      const { collection, settings } = fixture("premium", false);
      collection.canManageCollection = true;
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      try {
        await setupRoute(page, collection, settings, { user: { role: "admin" }, access: { restricted: true } });
        await page.goto(origin + "/c/local-fixture");
        await page.waitForSelector("body.client-template-premium");
        for (const next of ["journal", "premium"]) {
          await page.locator("#chooseCollectionTemplate").click();
          await page.locator(`#collectionTemplateMenu [data-template="${next}"]`).click();
          await page.waitForSelector("body.client-template-" + next);
          assert.equal(
            await page.locator(`.${next}-manager-links img, .${next}-manager-links svg`).count(),
            next === "premium" ? 0 : 4
          );
          assert.equal(
            await page.locator(".client-footer-links img, .client-footer-links svg").count(),
            next === "premium" ? 0 : 4
          );
          checks++;
        }
      } finally {
        await page.close();
      }
    }
    // Same public renderer, all seven templates, desktop and phone. A logged-in
    // foreign organization's admin/manager must look exactly like a guest.
    for (const template of ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium", "route"]) {
      for (const width of [390, 1440]) {
        for (const [role, permitted, visible] of [
          ["admin", true, true],
          ["manager", true, true],
          ["admin", false, false],
          ["manager", false, false],
          ["creator", false, false],
          [null, false, false],
          ["admin", undefined, false]
        ]) {
          const { collection, settings } = fixture(template, false);
          collection.canManageCollection = permitted;
          const page = await browser.newPage({ viewport: { width, height: 1000 } });
          try {
            await setupRoute(
              page,
              collection,
              settings,
              role ? { user: { role }, access: { restricted: true } } : null
            );
            await page.goto(origin + "/c/local-fixture");
            await page.waitForSelector("body.client-template-" + template);
            assert.equal(await page.locator("#collectionControlBar").isVisible(), visible);
            for (const id of [
              "chooseCollectionTemplate",
              "editCollectionButton",
              "sendCollectionSocial",
              "sendCollectionEmail"
            ])
              assert.equal(await page.locator("#" + id).isVisible(), visible);
            assert.equal(await page.locator("#app .client-cta").count(), 3);
            if (!visible) {
              await page.evaluate(() => document.getElementById("sendCollectionEmail").click());
              assert.equal(await page.locator("#emailPreviewModal").isVisible(), false);
            }
            checks++;
          } finally {
            await page.close();
          }
        }
      }
    }
  } finally {
    await browser.close();
  }
  console.log(`Collection web layout and access: ${checks} cases passed`);
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
