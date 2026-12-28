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
function fixture(template, offers, badFirstPhoto = false) {
  const collection = { id: "demo", title: "Семейный отдых", template, offers };
  const dom = {
    getElementById(id) {
      return id === "clientOrgLogo" ? { src: "https://example.test/logo.png", complete: true, naturalWidth: 140 } : {};
    },
    querySelector() {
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
    between("function bookingInquiryUrl(", "function modernEmailBodyHtml(") +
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
// Shared compaction must not change the five existing template formats.
const old =
  '<table style="height:auto;object-fit:cover;word-break:break-word;overflow-wrap:anywhere;width:100%;display:flex;gap:7px"></table>';
assert.equal(compactEmailHtmlStyles(old), '<table style="overflow-wrap:anywhere;width:100%;display:flex"></table>');
const dedicated = old.replace("<table ", '<table class="tb-table-email" ');
assert.equal(
  compactEmailHtmlStyles(dedicated),
  '<table class="tb-table-email" style="height:auto;object-fit:cover;word-break:break-word;overflow-wrap:anywhere;width:100%;display:flex"></table>'
);
console.log("Universal and Strict collection email layout tests passed");
