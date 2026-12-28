"use strict";

// The template generators live in the public browser script. Evaluate only the
// pure generation helpers in an isolated VM, with neutral data and a mock DOM;
// no API calls, network or mail transport is used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { compactEmailHtmlStyles } = require("../services/email");

const source = fs.readFileSync(path.join(__dirname, "../public/client.js"), "utf8");
const between = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start) + 1));
const settings = {
  companyName: "Агентство Север",
  name: "Анна Соколова",
  phone: "+7 999 123-45-67",
  email: "office@example.test",
  website: "https://example.test/",
  address: "Россия, город N",
  managerPhoto: "https://example.test/portrait.jpg",
  telegram: "https://example.test/telegram",
  whatsapp: "https://example.test/whatsapp",
  max: "https://example.test/max",
  vk: "https://example.test/vk",
  welcomeText: "Помогу выбрать подходящий вариант."
};
const base = {
  hotel: "Гранд-отель «Северное сияние»",
  location: "Россия, курорт N",
  image: "https://example.test/landscape.jpg",
  description: "Описание отеля и территории. ".repeat(20),
  descriptionLink: "https://example.test/hotel",
  date: "с 15.07.2027 по 29.07.2027",
  nights: "14",
  adults: "2",
  children: "2",
  childAges: ["5 лет", "10 лет"],
  departureCity: "Москва",
  room: "Семейный двухкомнатный номер повышенной комфортности",
  meal: "Завтрак, обед и ужин",
  flightIncluded: "yes",
  tariff: "Невозвратный туристический тариф",
  comment: "Информация менеджера <script>не исполняется</script>",
  cancellation: "Бесплатная отмена при бронировании не позднее 15 дней до заезда.",
  price: "12 345 678",
  currency: "RUB",
  discountPercent: 17
};
function fixture(template, offers, badFirstPhoto = false, badManagerPhoto = false) {
  const collection = { id: "demo", title: "Семейный отдых", template, offers };
  const dom = {
    getElementById(id) {
      return id === "clientOrgLogo" ? { src: "https://example.test/logo.png", complete: true, naturalWidth: 140 } : {};
    },
    querySelector(selector) {
      if (selector === ".atlas-manager" && badManagerPhoto) return { dataset: { managerPhotoError: "1" } };
      return { complete: true, naturalWidth: 52 };
    },
    querySelectorAll() {
      return offers.map((_, i) => ({
        querySelector() {
          return { complete: true, naturalWidth: i === 0 && badFirstPhoto ? 0 : 100 };
        }
      }));
    }
  };
  const context = vm.createContext({
    URL,
    URLSearchParams,
    location: { pathname: "/c/demo", origin: "https://example.test", href: "https://example.test/c/demo", search: "" },
    document: dom,
    managerSettings: settings,
    currentCollection: collection,
    currentTemplate: template
  });
  const helpers =
    source.slice(0, source.indexOf("let managerSettings")) +
    between("function primaryContact()", "function socialIcon(") +
    between("function bookingInquiryUrl(", "function journalEmailBodyHtml(") +
    between("function journalEmailBodyHtml(", "function premiumManagerContactLinks()") +
    between("function premiumEmailBodyHtml(", "function recolorPremiumMarkup(") +
    between("function journalGuests(", "function journalOfferHtml(") +
    between("const collectionTableEmailStyle =", "function defaultEmailBodyHtml()") +
    between("function defaultEmailBodyHtml()", '  const shell = document.querySelector(".client-shell");') +
    "\n}";
  vm.runInContext(helpers, context);
  return vm.runInContext("defaultEmailBodyHtml()", context);
}
const wrap = (html) =>
  compactEmailHtmlStyles(html)
    .replace(/>\s+</g, "><")
    .replace(/<!--[\s\S]*?-->/g, "");
for (const template of ["simple", "detailed"]) {
  const sample = wrap(
    fixture(
      template,
      [
        { ...base },
        { ...base, image: "" },
        { ...base, hotel: "НеразрывноеНазвание".repeat(5), location: "ОченьДлинныйАдрес".repeat(4) }
      ],
      true
    )
  );
  assert.match(sample, /class="tb-table-email"/);
  assert.match(sample, /<style\b[^>]*>.*@media.*tb-email-header-cell/);
  assert.equal((sample.match(/Фотография объекта недоступна/g) || []).length, 2);
  assert.equal((sample.match(/>Забронировать<\/a>/g) || []).length, 3);
  assert.match(sample, /10[\s\u00a0]246[\s\u00a0]913/);
  assert.match(sample, /−17%/);
  assert.match(sample, /<wbr>/);
  assert.match(sample, /overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word/);
  assert.match(sample, /&lt;script&gt;/);
  assert.doesNotMatch(sample, /<script\b|\bonerror\s*=|↗|display:inline-flex|data-full=/i);
  for (let i = 0; i < 3; i++) {
    assert.match(sample, new RegExp("collectionId=demo&amp;offerIndex=" + i));
  }
  assert.match(wrap(fixture(template, [])), /В подборке пока нет предложений/);
  const ten = wrap(
    fixture(
      template,
      Array.from({ length: 10 }, () => ({ ...base }))
    )
  );
  // Reserve room for MIME/transport-added headers, booking tracking URLs and pixel.
  assert.ok(Buffer.byteLength(ten, "utf8") < 100 * 1024, `${template} size: ${Buffer.byteLength(ten, "utf8")}`);
  assert.equal((ten.match(/>Забронировать<\/a>/g) || []).length, 10);
}
// Real manager settings store portraits as data URLs. Preserve the supported
// image in Universal so the existing server upload can replace it with a URL.
const previousManagerPhoto = settings.managerPhoto;
const inlinePortrait =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+r66kAAAAASUVORK5CYII=";
settings.managerPhoto = inlinePortrait;
assert.ok(fixture("detailed", [base]).includes('src="' + inlinePortrait + '"'));
assert.ok(!fixture("simple", [base]).includes(inlinePortrait));
settings.managerPhoto = "data:image/svg+xml;base64,PHN2Zz4=";
assert.ok(!fixture("detailed", [base]).includes(settings.managerPhoto));
settings.managerPhoto = previousManagerPhoto;
// Modern and Sea Breeze retain their original content/palettes, with a
// dedicated responsive style, simple discount markup and explicit fallbacks.
for (const template of ["modern", "travel"]) {
  const sample = wrap(
    fixture(
      template,
      [
        { ...base },
        { ...base, image: "" },
        { ...base, hotel: "НеразрывноеНазвание".repeat(5), location: "ОченьДлинныйАдрес".repeat(4) }
      ],
      true
    )
  );
  assert.match(sample, /class="tb-email-outer tb-modern-email"/);
  assert.match(sample, /<style\b[^>]*>.*@media.*tb-modern-header-cell/);
  assert.equal((sample.match(/Фотография объекта недоступна/g) || []).length, 2);
  assert.equal((sample.match(/>Забронировать<\/a>/g) || []).length, 3);
  assert.match(sample, /10[\s\u00a0]246[\s\u00a0]913/);
  assert.match(sample, /−17%/);
  assert.match(sample, /<wbr>/);
  assert.match(sample, /&lt;script&gt;/);
  assert.doesNotMatch(sample, /<script\b|\bonerror\s*=|↗|display:inline-flex|data-full=/i);
  assert.match(sample, template === "travel" ? /background:#c45b27/ : /background:#1769b2/);
  assert.match(sample, template === "travel" ? /background:#0b4f5c/ : /background:#173d65/);
  if (template === "travel") assert.doesNotMatch(sample, /Предложения для вас/);
  else assert.match(sample, /Предложения для вас/);
  for (let i = 0; i < 3; i++) assert.match(sample, new RegExp("collectionId=demo&amp;offerIndex=" + i));
  assert.match(wrap(fixture(template, [])), /В подборке пока нет предложений/);
  assert.equal((wrap(fixture(template, [base])).match(/>Забронировать<\/a>/g) || []).length, 1);
  const ten = wrap(
    fixture(
      template,
      Array.from({ length: 10 }, () => ({ ...base }))
    )
  );
  assert.ok(Buffer.byteLength(ten, "utf8") < 100 * 1024, `${template} size: ${Buffer.byteLength(ten, "utf8")}`);
  assert.equal((ten.match(/>Забронировать<\/a>/g) || []).length, 10);
  // A real, validated manager portrait is hosted by the existing send route.
  const prior = settings.managerPhoto;
  settings.managerPhoto = inlinePortrait;
  assert.ok(fixture(template, [base]).includes('src="' + inlinePortrait + '"'));
  settings.managerPhoto = "data:image/svg+xml;base64,PHN2Zz4=";
  assert.ok(!fixture(template, [base]).includes(settings.managerPhoto));
  settings.managerPhoto = prior;
}
// Modern / Sea Breeze manager contact buttons are grouped in fixed two-column
// presentation rows, with an empty half-row for an odd number of links.
const socialKeys = ["telegram", "whatsapp", "max", "vk"];
const originalSocials = Object.fromEntries(socialKeys.map((key) => [key, settings[key]]));
for (const template of ["modern", "travel"]) {
  for (const active of [[], ["vk"], ["telegram", "max"], ["telegram", "max", "vk"], socialKeys]) {
    for (const key of socialKeys) settings[key] = active.includes(key) ? originalSocials[key] : "";
    const html = wrap(fixture(template, [base]));
    const grid = html.match(/<table class="tb-modern-manager-socials"[^>]*>([\s\S]*?)<\/table>/);
    if (!active.length) {
      assert.equal(grid, null);
      continue;
    }
    assert.ok(grid, template);
    const rows = [...grid[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((match) => match[1]);
    assert.equal(rows.length, Math.ceil(active.length / 2));
    for (const [index, row] of rows.entries()) {
      assert.equal((row.match(/<td width="50%"/g) || []).length, 2);
      assert.equal((row.match(/<a href=/g) || []).length, Math.min(2, active.length - index * 2));
      // Explicit nonbreaking spaces survive compaction and email clients that
      // ignore margins on images; keep the icon and label visually separated.
      assert.equal((row.match(/<img[^>]*>&nbsp;&nbsp;/g) || []).length, Math.min(2, active.length - index * 2));
    }
    const links = [...grid[1].matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(
      links,
      active.map((key) => originalSocials[key])
    );
  }
}
Object.assign(settings, originalSocials);
// Journal and Premium explicitly use their own palettes (no HTML-global
// replacement of font strings). Validate intact text colors and safe markup.
for (const template of ["journal", "premium"]) {
  const premium = template === "premium";
  const sample = wrap(
    fixture(
      template,
      [
        { ...base },
        { ...base, image: "" },
        { ...base, hotel: "НеразрывноеНазвание".repeat(5), location: "ОченьДлинныйАдрес".repeat(4) }
      ],
      true
    )
  );
  assert.match(sample, /class="tb-editorial-email"/);
  assert.match(sample, /<style\b[^>]*>.*@media.*tb-editorial-price-cell/);
  assert.equal((sample.match(/Фотография объекта недоступна/g) || []).length, 2);
  assert.equal((sample.match(/>Забронировать<\/a>/g) || []).length, 3);
  assert.match(sample, /10[\s\u00a0]246[\s\u00a0]913/);
  assert.match(sample, /−17%/);
  assert.match(sample, /<wbr>/);
  assert.match(sample, /&lt;script&gt;/);
  assert.doesNotMatch(
    sample,
    /<script\b|\bonerror\s*=|↗|display:inline-flex|data-full=|times=""|new=""|Georgia,"Times New Roman"/i
  );
  assert.match(
    sample,
    premium
      ? /font:25px\/1\.2 Georgia,Times New Roman,serif;color:#f3eee2/
      : /font:25px\/1\.2 Georgia,Times New Roman,serif;color:#231f1c/
  );
  assert.match(
    sample,
    premium
      ? /font:30px\/1\.2 Georgia,Times New Roman,serif;color:#cfae6d/
      : /font:30px\/1\.2 Georgia,Times New Roman,serif;color:#b3261e/
  );
  assert.match(sample, premium ? /background:#cfae6d;color:#10231f/ : /background:#b0432a;color:#fff/);
  if (premium) assert.doesNotMatch(sample, /ВАРИАНТ 1/);
  else assert.match(sample, /ВАРИАНТ 1/);
  for (let i = 0; i < 3; i++) assert.match(sample, new RegExp("collectionId=demo&amp;offerIndex=" + i));
  assert.match(wrap(fixture(template, [])), /В подборке пока нет предложений/);
  assert.equal((wrap(fixture(template, [base])).match(/>Забронировать<\/a>/g) || []).length, 1);
  const ten = wrap(
    fixture(
      template,
      Array.from({ length: 10 }, () => ({ ...base }))
    )
  );
  assert.ok(Buffer.byteLength(ten, "utf8") < 100 * 1024, `${template} size: ${Buffer.byteLength(ten, "utf8")}`);
  assert.equal((ten.match(/>Забронировать<\/a>/g) || []).length, 10);
  // Premium messenger links are text-only; Journal keeps icon/text spacing.
  // Both preserve optional link order and two equal-width cells.
  for (const active of [[], ["vk"], ["telegram", "max"], ["telegram", "max", "vk"], socialKeys]) {
    for (const key of socialKeys) settings[key] = active.includes(key) ? originalSocials[key] : "";
    const html = wrap(fixture(template, [base]));
    const grid = html.match(/<table class="tb-editorial-socials"[^>]*>([\s\S]*?)<\/table>/);
    if (!active.length) {
      assert.equal(grid, null);
      continue;
    }
    assert.ok(grid, template);
    const rows = [...grid[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((match) => match[1]);
    assert.equal(rows.length, Math.ceil(active.length / 2));
    for (const [index, row] of rows.entries()) {
      assert.equal((row.match(/<td width="50%"/g) || []).length, 2);
      const expectedLinks = Math.min(2, active.length - index * 2);
      assert.equal((row.match(/<a href=/g) || []).length, expectedLinks);
      assert.equal((row.match(/<img[^>]*>&nbsp;&nbsp;/g) || []).length, premium ? 0 : expectedLinks);
      if (premium) assert.doesNotMatch(row, /<img\b|<svg\b|&nbsp;&nbsp;/i);
    }
    const links = [...grid[1].matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(
      links,
      active.map((key) => originalSocials[key])
    );
  }
  Object.assign(settings, originalSocials);
}
// Atlas retains the former cards-scroll ID, but generates its own vertical list.
const atlas = wrap(
  fixture("cards-scroll", [base, { ...base, image: "" }, { ...base, hotel: "НеразрывноеНазвание".repeat(5) }], true)
);
assert.match(atlas, /class="tb-atlas-email"/);
// Photo always occupies its own block above the full-width description;
// the single-column structure also works with no media query support.
const atlasPhoto = wrap(fixture("cards-scroll", [base]));
assert.match(
  atlasPhoto,
  /<div class="tb-atlas-photo"><a href="[^"]+"><img[^>]*width="100%"[^>]*height:auto[^>]*><\/a><\/div><div class="tb-atlas-description"[^>]*><div class="tb-atlas-hotel"/
);
assert.match(atlasPhoto, /<a href="https:\/\/example\.test\/hotel"[^>]*>Подробнее об отеле<\/a>/);
assert.doesNotMatch(atlasPhoto, /width="46%"|width="54%"/);
// A missing Atlas organization logo must not copy the shared web fallback.
assert.match(atlasPhoto, /Агентство Север/);
assert.doesNotMatch(atlasPhoto, /alt="Логотип организации"/);
settings.logo = "https://example.test/organization-logo.png";
assert.match(wrap(fixture("cards-scroll", [base])), /src="https:\/\/example\.test\/organization-logo.png"/);
delete settings.logo;
assert.match(atlas, /background:#edebf1/);
assert.match(atlas, /background:#62647d/);
assert.equal((atlas.match(/Фотография объекта недоступна/g) || []).length, 2);
assert.equal((atlas.match(/>Забронировать<\/a>/g) || []).length, 3);
assert.equal((atlas.match(/<img[^>]*>&nbsp;&nbsp;/g) || []).length, 4);
assert.match(atlas, /−17%/);
assert.match(atlas, /<wbr>/);
assert.match(atlas, /Информация от менеджера/);
assert.match(atlas, /Условия/);
assert.match(atlas, /Даты поездки/);
assert.match(atlas, /Тариф/);
assert.doesNotMatch(atlas, /↗|Листайте вправо|display:inline-flex|data-full=|<script\b|\bonerror\s*=/i);
for (let i = 0; i < 3; i++) assert.match(atlas, new RegExp("collectionId=demo&amp;offerIndex=" + i));
assert.match(wrap(fixture("cards-scroll", [])), /В подборке пока нет предложений/);
assert.equal((wrap(fixture("cards-scroll", [base])).match(/>Забронировать<\/a>/g) || []).length, 1);
const atlasMeta = (offers) => wrap(fixture("cards-scroll", offers)).match(/class="tb-atlas-meta"[^>]*>(.*?)<\/div>/)[1];
assert.match(atlasMeta([base, base]), /15\.07\.2027/);
assert.match(atlasMeta([base, base]), /2 взрослых/);
assert.doesNotMatch(atlasMeta([base, { ...base, date: "25.08.2027" }]), /15\.07\.2027/);
assert.match(atlasMeta([base, { ...base, date: "25.08.2027" }]), /2 взрослых/);
assert.doesNotMatch(atlasMeta([base, { ...base, adults: "1" }]), /взрослых/);
assert.match(atlasMeta([base, { ...base, adults: "1" }]), /15\.07\.2027/);
const tenAtlas = wrap(
  fixture(
    "cards-scroll",
    Array.from({ length: 10 }, () => ({ ...base }))
  )
);
assert.ok(Buffer.byteLength(tenAtlas, "utf8") < 100 * 1024, Buffer.byteLength(tenAtlas, "utf8"));
assert.equal((tenAtlas.match(/>Забронировать<\/a>/g) || []).length, 10);
settings.managerPhoto = inlinePortrait;
assert.ok(fixture("cards-scroll", [base]).includes('src="' + inlinePortrait + '"'));
settings.managerPhoto = "https://example.test/unavailable-portrait.png";
assert.doesNotMatch(fixture("cards-scroll", [base], false, true), /alt="Фото менеджера"/);
settings.managerPhoto = "data:image/svg+xml;base64,PHN2Zz4=";
assert.ok(!fixture("cards-scroll", [base]).includes(settings.managerPhoto));
settings.managerPhoto = previousManagerPhoto;
for (const active of [[], ["vk"], ["telegram", "max"], ["telegram", "max", "vk"], socialKeys]) {
  for (const key of socialKeys) settings[key] = active.includes(key) ? originalSocials[key] : "";
  const html = wrap(fixture("cards-scroll", [base]));
  const grid = html.match(/<table[^>]*class="tb-atlas-socials"[^>]*>([\s\S]*?)<\/table>/);
  if (!active.length) {
    assert.equal(grid, null);
    continue;
  }
  assert.ok(grid);
  const rows = [...grid[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]);
  assert.equal(rows.length, Math.ceil(active.length / 2));
  for (let i = 0; i < rows.length; i++) {
    assert.equal((rows[i].match(/<td width="50%"/g) || []).length, 2);
    assert.equal((rows[i].match(/<img[^>]*>&nbsp;&nbsp;/g) || []).length, Math.min(2, active.length - i * 2));
  }
}
Object.assign(settings, originalSocials);
// Shared compaction must not change the remaining existing template formats.
const old =
  '<table style="height:auto;object-fit:cover;word-break:break-word;overflow-wrap:anywhere;width:100%;display:flex;gap:7px"></table>';
assert.equal(compactEmailHtmlStyles(old), '<table style="overflow-wrap:anywhere;width:100%;display:flex"></table>');
const dedicated = old.replace("<table ", '<table class="tb-table-email" ');
assert.equal(
  compactEmailHtmlStyles(dedicated),
  '<table class="tb-table-email" style="height:auto;object-fit:cover;word-break:break-word;overflow-wrap:anywhere;width:100%;display:flex"></table>'
);
const modern = old.replace("<table ", '<table class="tb-email-outer tb-modern-email" ');
assert.equal(
  compactEmailHtmlStyles(modern),
  '<table class="tb-email-outer tb-modern-email" style="height:auto;object-fit:cover;word-break:break-word;overflow-wrap:anywhere;width:100%;display:flex"></table>'
);
// The actual delivery route must remove known generated styles and WBR tags
// from the text/plain alternative, while preserving old template behaviour.
const route = fs.readFileSync(path.join(__dirname, "../routes/collections.js"), "utf8");
const plain = vm.runInNewContext(
  route.slice(route.indexOf("const plainFromHtml ="), route.indexOf("const text = plainFromHtml(html)")) +
    "plainFromHtml"
);
assert.equal(
  plain('<style>@media { .x{} }</style><table class="tb-modern-email"><tr><td>Название<wbr>Отеля</td></tr></table>'),
  "НазваниеОтеля"
);
assert.equal(
  plain("<style>@media legacy</style><table><tr><td>Название<wbr>Отеля</td></tr></table>"),
  "@media legacy Название Отеля"
);
assert.equal(
  plain('<style>@media { .x{} }</style><table class="tb-editorial-email"><tr><td>Название<wbr>Отеля</td></tr></table>'),
  "НазваниеОтеля"
);
assert.equal(
  compactEmailHtmlStyles(
    '<table class="tb-editorial-email" style="letter-spacing:2px;text-transform:uppercase;height:auto"></table>'
  ),
  '<table class="tb-editorial-email" style="letter-spacing:2px;text-transform:uppercase;height:auto"></table>'
);
assert.equal(
  compactEmailHtmlStyles(
    '<table class="tb-modern-email" style="letter-spacing:2px;text-transform:uppercase;height:auto"></table>'
  ),
  '<table class="tb-modern-email" style="height:auto"></table>'
);
assert.equal(
  plain('<style>@media { .x{} }</style><table class="tb-atlas-email"><tr><td>Название<wbr>Отеля</td></tr></table>'),
  "НазваниеОтеля"
);
console.log("Universal, Strict, Modern, Sea Breeze, Journal, Premium and Atlas collection email layout tests passed");

// The eighth template is an independent email-native ticket layout.
const routeSample = wrap(
  fixture("route", [base, { ...base, image: "" }, { ...base, hotel: "ДлинноеНазвание".repeat(12) }], true)
);
assert.match(routeSample, /class="tb-route-email"/);
assert.equal((routeSample.match(/class="tb-route-hotel"/g) || []).length, 3);
assert.equal((routeSample.match(/>Забронировать<\/a>/g) || []).length, 3);
assert.match(routeSample, /background:#293344/);
assert.match(routeSample, /background:#e9b33e/);
assert.match(routeSample, /15\.07\.2027/);
assert.match(routeSample, /29\.07\.2027/);
assert.match(routeSample, /Подробнее об отеле/);
const routeDateTable = routeSample.match(/<table class="tb-route-dates"[^>]*>[\s\S]*?<\/table>/)[0];
assert.match(routeDateTable, /background:#fff;border:1px solid #e5dbc9/);
assert.match(routeDateTable, /class="tb-route-date" width="36%" align="left" valign="middle"/);
assert.match(routeDateTable, /class="tb-route-date-duration" width="28%" align="center" valign="middle"/);
assert.match(
  routeDateTable,
  /class="tb-route-duration-badge" style="display:inline-block;background:#f4ce79;border-radius:3px[^"]*">14 ночей<\/span>/
);
assert.match(routeDateTable, /class="tb-route-date" width="36%" align="right" valign="middle"/);
assert.doesNotMatch(routeDateTable, /Продолжительность/);
const nightsOnly = wrap(fixture("route", [{ ...base, date: "", nights: "8" }]));
assert.match(nightsOnly, /class="tb-route-date-duration" width="100%" align="center"/);
assert.match(nightsOnly, />8 ночей<\/span>/);
assert.doesNotMatch(nightsOnly, /Продолжительность/);
const periodOnly = wrap(fixture("route", [{ ...base, date: "май 2027", nights: "" }]));
assert.match(periodOnly, /class="tb-route-date" width="100%" align="left"/);
assert.doesNotMatch(periodOnly, /class="tb-route-date-duration"/);
assert.doesNotMatch(wrap(fixture("route", [{ ...base, date: "", nights: "" }])), /class="tb-route-dates"/);

assert.match(routeSample, /word-wrap:break-word/);
assert.match(routeSample, /height:auto/);
assert.doesNotMatch(routeSample, /Паспорт поездки|↗|<a[^>]*>Предложение<\/a>/);
assert.equal((routeSample.match(/Фотография объекта недоступна/g) || []).length, 2);
assert.match(wrap(fixture("route", [{ ...base, date: "28.02.2028", nights: "2" }])), /01\.03\.2028/);
assert.doesNotMatch(wrap(fixture("route", [{ ...base, date: "31.02.2028", nights: "2" }])), /04\.03\.2028/);
assert.match(wrap(fixture("route", [])), /В подборке пока нет предложений/);
const routeTen = wrap(
  fixture(
    "route",
    Array.from({ length: 10 }, () => base)
  )
);
assert.ok(Buffer.byteLength(routeTen, "utf8") < 100 * 1024, Buffer.byteLength(routeTen, "utf8"));
assert.equal((routeTen.match(/>Забронировать<\/a>/g) || []).length, 10);
console.log(
  "Route email: correct numbering, dates, missing photos, booking and layout",
  Buffer.byteLength(routeTen, "utf8"),
  "bytes."
);
