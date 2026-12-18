"use strict";

// Договор из сделки: шаблон Word с переменными {{раздел.поле}} заполняется данными сделки,
// реквизитами агентства и туроператора. Паспортные данные туристов и заказчика приходят
// только в запросе на формирование, попадают в файл и нигде не сохраняются.

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const DEFAULT_TEMPLATE_PATH = path.join(__dirname, "..", "templates", "contract-default.docx");
const DEFAULT_TEMPLATES = {
  contract: DEFAULT_TEMPLATE_PATH,
  invoice: path.join(__dirname, "..", "templates", "invoice-default.docx")
};
const KIND_NAMES = { contract: "договора", invoice: "счёта" };
const MAX_TEMPLATE_BYTES = 5 * 1024 * 1024;
const BLANK = "________";

const REQUISITE_FIELDS = {
  fullName: "Полное наименование",
  shortName: "Сокращённое наименование",
  registryNumber: "Реестровый номер турагента",
  signerPosition: "Должность подписанта",
  signerName: "ФИО подписанта",
  basis: "Действует на основании",
  inn: "ИНН",
  kpp: "КПП",
  ogrn: "ОГРН / ОГРНИП",
  address: "Юридический адрес",
  bank: "Банк",
  account: "Расчётный счёт",
  corrAccount: "Корр. счёт",
  bik: "БИК",
  phone: "Телефон",
  email: "Email",
  city: "Город заключения договора"
};
const OPERATOR_FIELDS = {
  fullName: "Полное наименование",
  shortName: "Сокращённое наименование",
  registryNumber: "Реестровый номер",
  inn: "ИНН",
  ogrn: "ОГРН",
  address: "Адрес (место нахождения)",
  postalAddress: "Почтовый адрес",
  phone: "Телефон",
  email: "Email",
  website: "Сайт",
  agencyAgreement: "Агентский договор с туроператором",
  financialGuarantee: "Финансовое обеспечение"
};
const REQUIRED_REQUISITES = ["fullName", "inn", "address", "signerName"];
const REQUIRED_OPERATOR = ["fullName", "registryNumber", "address", "financialGuarantee"];

// Переменные шаблона: имя → описание. Строки таблицы туристов и графика оплат — циклы.
const VARIABLES = [
  ["договор.номер", "Номер договора"],
  ["договор.дата", "Дата договора"],
  ["договор.город", "Город заключения"],
  ["агентство.наименование", "Полное наименование агентства"],
  ["агентство.краткое_наименование", "Сокращённое наименование"],
  ["агентство.реестровый_номер", "Реестровый номер турагента"],
  ["агентство.подписант_должность", "Должность подписанта (в родительном падеже)"],
  ["агентство.подписант_фио", "ФИО подписанта"],
  ["агентство.основание", "Основание (Устава, доверенности …)"],
  ["агентство.инн", "ИНН"],
  ["агентство.кпп", "КПП"],
  ["агентство.огрн", "ОГРН / ОГРНИП"],
  ["агентство.адрес", "Юридический адрес"],
  ["агентство.банк", "Банк"],
  ["агентство.рс", "Расчётный счёт"],
  ["агентство.кс", "Корр. счёт"],
  ["агентство.бик", "БИК"],
  ["агентство.телефон", "Телефон агентства"],
  ["агентство.email", "Email агентства"],
  ["агентство.адрес_офиса", "Адрес офиса (из настроек организации)"],
  ["туроператор.наименование", "Полное наименование туроператора"],
  ["туроператор.краткое_наименование", "Краткое наименование"],
  ["туроператор.реестровый_номер", "Реестровый номер"],
  ["туроператор.инн", "ИНН туроператора"],
  ["туроператор.огрн", "ОГРН туроператора"],
  ["туроператор.адрес", "Адрес"],
  ["туроператор.почтовый_адрес", "Почтовый адрес"],
  ["туроператор.телефон", "Телефон"],
  ["туроператор.email", "Email"],
  ["туроператор.сайт", "Сайт"],
  ["туроператор.агентский_договор", "Агентский договор"],
  ["туроператор.фин_обеспечение", "Финансовое обеспечение"],
  ["заказчик.фио", "ФИО заказчика"],
  ["заказчик.телефон", "Телефон"],
  ["заказчик.email", "Email"],
  ["заказчик.дата_рождения", "Дата рождения (вводится при формировании)"],
  ["заказчик.документ", "Паспорт (вводится при формировании, не хранится)"],
  ["заказчик.адрес", "Адрес (вводится при формировании)"],
  ["#туристы … /туристы", "Цикл по туристам: номер, фио, пол, дата_рождения, документ"],
  ["тур.направление", "Страна, курорт"],
  ["тур.дата_начала", "Дата начала"],
  ["тур.дата_окончания", "Дата окончания"],
  ["тур.ночей", "Ночей"],
  ["тур.отель", "Отель"],
  ["тур.категория_отеля", "Категория отеля"],
  ["тур.номер", "Номер, размещение"],
  ["тур.питание", "Питание"],
  ["тур.город_вылета", "Город вылета"],
  ["тур.перелет", "Рейсы"],
  ["тур.трансфер", "Трансфер"],
  ["тур.экскурсии", "Экскурсии"],
  ["тур.доп_услуги", "Дополнительные услуги"],
  ["тур.страховка", "Страховка"],
  ["тур.состав", "Что входит в тур одним текстом: отель, номер, питание, перелёт, трансфер, страховка"],
  ["тур.взрослых", "Взрослых"],
  ["тур.детей", "Детей"],
  ["оплата.цена", "Общая цена, например «245 000 руб.»"],
  ["оплата.цена_прописью", "Цена прописью"],
  ["#оплата.график … /оплата.график", "Цикл по графику оплат: этап, сумма, срок"],
  ["бронь.номер", "Номер заявки у туроператора"],
  ["менеджер.фио", "Менеджер сделки"],
  ["счет.номер", "Номер счёта"],
  ["счет.дата", "Дата счёта"],
  ["счет.оплатить_до", "Оплатить до"],
  ["счет.сумма", "Сумма счёта"],
  ["счет.сумма_прописью", "Сумма счёта прописью"],
  ["счет.позиций", "Количество позиций"],
  ["#позиции … /позиции", "Цикл по строкам счёта: номер, наименование, сумма"]
];
const LOOP_FIELDS = {
  туристы: ["номер", "фио", "пол", "дата_рождения", "документ"],
  "оплата.график": ["этап", "сумма", "срок"],
  позиции: ["номер", "наименование", "сумма"]
};
const KNOWN_TAGS = new Set(
  VARIABLES.map(([name]) => name)
    .filter((name) => !name.startsWith("#"))
    .concat(Object.keys(LOOP_FIELDS))
);
for (const fields of Object.values(LOOP_FIELDS)) for (const f of fields) KNOWN_TAGS.add(f);

function text(value, max = 500) {
  return String(value ?? "")
    .trim()
    .slice(0, max);
}
function cleanFields(input, fields, max = 1000) {
  const src = input && typeof input === "object" ? input : {};
  const out = {};
  for (const key of Object.keys(fields)) {
    const value = text(src[key], max);
    if (value) out[key] = value;
  }
  return out;
}
// PostgreSQL отдаёт DATE как полночь по времени сервера, поэтому дату берём из местных компонент.
function isoDay(value) {
  if (!value) return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    return (
      value.getFullYear() +
      "-" +
      String(value.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(value.getDate()).padStart(2, "0")
    );
  }
  return String(value).slice(0, 10);
}
function ruDate(value) {
  if (!value) return "";
  const s = value instanceof Date ? isoDay(value) : String(value);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(s)) return s;
  return s.slice(0, 20);
}
function money(kopecks) {
  if (kopecks == null || !Number.isFinite(Number(kopecks))) return "";
  const rub = Math.floor(Number(kopecks) / 100),
    kop = Math.round(Number(kopecks) % 100);
  const grouped = String(rub).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return grouped + (kop ? "," + String(kop).padStart(2, "0") : "") + " руб.";
}

const ONES_M = ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const ONES_F = ["", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const TEENS = [
  "десять",
  "одиннадцать",
  "двенадцать",
  "тринадцать",
  "четырнадцать",
  "пятнадцать",
  "шестнадцать",
  "семнадцать",
  "восемнадцать",
  "девятнадцать"
];
const TENS = [
  "",
  "",
  "двадцать",
  "тридцать",
  "сорок",
  "пятьдесят",
  "шестьдесят",
  "семьдесят",
  "восемьдесят",
  "девяносто"
];
const HUNDREDS = [
  "",
  "сто",
  "двести",
  "триста",
  "четыреста",
  "пятьсот",
  "шестьсот",
  "семьсот",
  "восемьсот",
  "девятьсот"
];
function plural(n, forms) {
  const a = n % 100,
    b = n % 10;
  if (a >= 11 && a <= 14) return forms[2];
  if (b === 1) return forms[0];
  if (b >= 2 && b <= 4) return forms[1];
  return forms[2];
}
function triad(n, feminine) {
  const out = [];
  out.push(HUNDREDS[Math.floor(n / 100)]);
  const rest = n % 100;
  if (rest >= 10 && rest < 20) out.push(TEENS[rest - 10]);
  else {
    out.push(TENS[Math.floor(rest / 10)]);
    out.push((feminine ? ONES_F : ONES_M)[rest % 10]);
  }
  return out.filter(Boolean).join(" ");
}
// 245000.5 → «двести сорок пять тысяч рублей 50 копеек»
function rublesInWords(kopecks) {
  if (kopecks == null || !Number.isFinite(Number(kopecks))) return "";
  const total = Math.round(Number(kopecks));
  let rub = Math.floor(total / 100);
  const kop = total % 100;
  if (rub === 0)
    return "ноль рублей " + String(kop).padStart(2, "0") + " " + plural(kop, ["копейка", "копейки", "копеек"]);
  const scales = [
    [null, false],
    [["тысяча", "тысячи", "тысяч"], true],
    [["миллион", "миллиона", "миллионов"], false],
    [["миллиард", "миллиарда", "миллиардов"], false]
  ];
  const parts = [];
  for (let i = 0; rub > 0 && i < scales.length; i++) {
    const n = rub % 1000;
    rub = Math.floor(rub / 1000);
    if (!n) continue;
    const [forms, feminine] = scales[i];
    parts.unshift(triad(n, feminine) + (forms ? " " + plural(n, forms) : ""));
  }
  const rubles = Math.floor(total / 100);
  return (
    parts.join(" ") +
    " " +
    plural(rubles, ["рубль", "рубля", "рублей"]) +
    " " +
    String(kop).padStart(2, "0") +
    " " +
    plural(kop, ["копейка", "копейки", "копеек"])
  );
}

function addNights(dateFrom, nights) {
  const m = isoDay(dateFrom).match(/^(\d{4}-\d{2}-\d{2})/);
  const n = Number(nights);
  if (!m || !Number.isInteger(n) || n <= 0) return "";
  const d = new Date(m[1] + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Всё, что попадает в договор. deal — строка crm_deals, client — payload клиента,
// tour — снимок тура, input — то, что менеджер ввёл в окне формирования.
function tourComposition(t, deal) {
  const nights = t.nights ? t.nights + " ноч." : "";
  const lines = [
    [t.hotel || t.hotelName || t.name, t.stars ? String(t.stars).replace(/\*+$/, "") + "*" : "", t.room, t.meal, nights]
      .filter(Boolean)
      .join(", "),
    !t.noFlight && t.flights
      ? "Перелёт: " + t.flights
      : !t.noFlight && t.departureCity
        ? "Перелёт из г. " + t.departureCity
        : "",
    t.transfer ? "Трансфер: " + t.transfer : "",
    t.insurance ? "Страховка: " + t.insurance : "",
    t.excursions ? "Экскурсии: " + t.excursions : "",
    t.extras ? "Дополнительно: " + t.extras : ""
  ].filter(Boolean);
  if (!lines.length && deal.destination) lines.push(deal.destination);
  return lines.join("\n");
}

function buildContractData({
  deal,
  client,
  tour,
  plans,
  requisites,
  operator,
  managerName,
  number,
  date,
  input,
  invoice
}) {
  const r = requisites || {};
  const op = operator || {};
  const t = tour || {};
  const i = input || {};
  const customer = i.customer || {};
  const dateFrom = deal.date_from || t.date || t.dateFrom;
  const nights = t.nights != null && t.nights !== "" ? Number(t.nights) : null;
  const dateTo = deal.date_to || addNights(dateFrom, nights);
  const derivedNights =
    nights ??
    (dateFrom && dateTo ? Math.round((new Date(isoDay(dateTo)) - new Date(isoDay(dateFrom))) / 86400000) : null);
  const tourists = (Array.isArray(i.tourists) ? i.tourists : [])
    .slice(0, 20)
    .map((x, index) => ({
      номер: index + 1,
      фио: text(x?.name, 200),
      пол: text(x?.gender, 10),
      дата_рождения: ruDate(text(x?.birthDate, 20)),
      документ: text(x?.document, 300)
    }))
    .filter((x) => x.фио || x.документ);
  const schedule = (plans || []).map((p) => ({
    этап: text(p.comment, 100) || "Оплата",
    сумма: money(p.amount),
    срок: ruDate(p.due_at)
  }));
  const stars = t.stars ? String(t.stars).replace(/\*+$/, "") + "*" : "";
  return {
    договор: { номер: number, дата: ruDate(date), город: r.city || "" },
    агентство: {
      наименование: r.fullName || "",
      краткое_наименование: r.shortName || r.fullName || "",
      реестровый_номер: r.registryNumber || "",
      подписант_должность: r.signerPosition || "",
      подписант_фио: r.signerName || "",
      основание: r.basis || "",
      инн: r.inn || "",
      кпп: r.kpp || "",
      огрн: r.ogrn || "",
      адрес: r.address || "",
      банк: r.bank || "",
      рс: r.account || "",
      кс: r.corrAccount || "",
      бик: r.bik || "",
      телефон: r.phone || "",
      email: r.email || "",
      адрес_офиса: r.officeAddress || ""
    },
    туроператор: {
      наименование: op.fullName || op.name || "",
      краткое_наименование: op.shortName || op.name || "",
      реестровый_номер: op.registryNumber || "",
      инн: op.inn || "",
      огрн: op.ogrn || "",
      адрес: op.address || "",
      почтовый_адрес: op.postalAddress || op.address || "",
      телефон: op.phone || "",
      email: op.email || "",
      сайт: op.website || "",
      агентский_договор: op.agencyAgreement || "",
      фин_обеспечение: op.financialGuarantee || ""
    },
    заказчик: {
      фио: text(customer.name, 200) || text(client?.name, 200),
      телефон: text(client?.phone, 50),
      email: text(client?.email, 200),
      дата_рождения: ruDate(text(customer.birthDate, 20)),
      документ: text(customer.document, 300),
      адрес: text(customer.address, 300)
    },
    туристы: tourists,
    тур: {
      направление: text(deal.destination || t.destination || t.location, 200),
      дата_начала: ruDate(dateFrom),
      дата_окончания: ruDate(dateTo),
      ночей: derivedNights != null && Number.isFinite(derivedNights) ? derivedNights : "",
      отель: text(t.hotel || t.hotelName || t.name, 300),
      категория_отеля: stars,
      номер: text(t.room, 200),
      питание: text(t.meal || t.food || t.board, 200),
      город_вылета: t.noFlight ? "" : text(t.departureCity || t.cityFrom, 100),
      перелет: t.noFlight ? "" : text(t.flights, 1000),
      трансфер: text(t.transfer, 500),
      экскурсии: text(t.excursions, 1000),
      доп_услуги: text(t.extras, 1000),
      страховка: text(t.insurance, 500),
      состав: tourComposition(t, deal),
      взрослых: deal.adults ?? tourists.length ?? "",
      детей: deal.children ?? 0
    },
    оплата: {
      цена: money(deal.sale_amount),
      цена_прописью: rublesInWords(deal.sale_amount),
      график: schedule
    },
    бронь: { номер: text(deal.booking_number, 100) },
    менеджер: { фио: text(managerName, 200) },
    счет: invoice
      ? {
          номер: invoice.number,
          дата: ruDate(invoice.date),
          оплатить_до: ruDate(invoice.dueDate),
          сумма: money(invoice.amount),
          сумма_прописью: rublesInWords(invoice.amount),
          позиций: invoice.items.length
        }
      : {},
    позиции: invoice
      ? invoice.items.map((item, index) => ({ номер: index + 1, наименование: item.name, сумма: money(item.amount) }))
      : []
  };
}

// Строка счёта по умолчанию: «Предоплата 30% за туристский продукт: Турция, Rixos, 10.01–17.01.2027».
function invoiceItemName(label, deal, tour) {
  const t = tour || {};
  const from = ruDate(deal.date_from || t.date),
    to = ruDate(deal.date_to || addNights(deal.date_from || t.date, t.nights));
  const what = [deal.destination, t.hotel || t.hotelName || t.name, from && to ? from + " — " + to : from]
    .filter(Boolean)
    .join(", ");
  return (label ? label + " за туристский продукт" : "Туристский продукт") + (what ? ": " + what : "");
}

// Что стоит заполнить до формирования договора (без этого в договоре останутся пропуски).
function missingForContract({ deal, tour, requisites, operator }) {
  const missing = [];
  for (const key of REQUIRED_REQUISITES)
    if (!requisites?.[key])
      missing.push({ area: "requisites", label: "Реквизиты агентства: " + REQUISITE_FIELDS[key] });
  if (!operator) missing.push({ area: "operator", label: "Туроператор из справочника" });
  else
    for (const key of REQUIRED_OPERATOR)
      if (!operator[key]) missing.push({ area: "operator", label: "Туроператор: " + OPERATOR_FIELDS[key] });
  if (!tour?.hotel) missing.push({ area: "tour", label: "Тур: отель" });
  if (!deal.date_from && !tour?.date) missing.push({ area: "tour", label: "Тур: дата начала" });
  if (deal.sale_amount == null) missing.push({ area: "tour", label: "Стоимость продажи" });
  return missing;
}

// Единый федеральный реестр туроператоров: общий для сервиса справочник, из которого организация
// копирует туроператора в свой справочник.
function registryEntry(row) {
  return {
    registryNumber: row.registry_number,
    name: row.brand,
    fullName: row.full_name,
    shortName: row.short_name,
    inn: row.inn,
    ogrn: row.ogrn,
    address: row.address,
    website: row.website,
    activity: row.activity,
    registryOrder: row.registry_order,
    status: row.status,
    checkedOn: row.checked_on ? isoDay(row.checked_on) : null,
    aliases: row.aliases || []
  };
}

const OPERATOR_NAME_NOISE = new Set(["ооо", "ао", "зао", "пао", "туроператор", "то"]);
function normalizeOperatorName(value) {
  return String(value || "")
    .toLocaleLowerCase("ru-RU")
    .replace(/[«»"'(),]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !OPERATOR_NAME_NOISE.has(w))
    .join(" ");
}

// Подбор туроператора из реестра по названию из сделки: «Анекс», «ANEX Tour», «ООО "Пегас Туристик"».
function matchRegistry(entries, name) {
  const key = normalizeOperatorName(name);
  if (key.length < 3) return null;
  const names = (e) => [e.name, e.shortName, e.fullName].concat(e.aliases).map(normalizeOperatorName).filter(Boolean);
  return (
    entries.find((e) => names(e).includes(key)) ||
    entries.find((e) =>
      names(e).some((n) => (n.length >= 4 && key.includes(n)) || (key.length >= 4 && n.includes(key)))
    ) ||
    null
  );
}

function loadDocxLib() {
  try {
    return { PizZip: require("pizzip"), Docxtemplater: require("docxtemplater") };
  } catch {
    const e = new Error("На сервере не установлены модули для договоров: выполните npm install в папке server.");
    e.statusCode = 503;
    e.code = "DOCX_LIB_MISSING";
    throw e;
  }
}

function dottedParser(tag) {
  const name = tag.trim();
  return {
    get(scope) {
      if (name === ".") return scope;
      return name.split(".").reduce((o, k) => (o == null ? undefined : o[k]), scope);
    }
  };
}

function renderDocx(templateBuffer, data, { blanks = true } = {}) {
  const { PizZip, Docxtemplater } = loadDocxLib();
  let doc;
  try {
    doc = new Docxtemplater(new PizZip(templateBuffer), {
      delimiters: { start: "{{", end: "}}" },
      paragraphLoop: true,
      linebreaks: true,
      parser: dottedParser,
      nullGetter: (part) => (part.module ? "" : blanks ? BLANK : "")
    });
    doc.render(data);
  } catch (error) {
    const e = new Error(templateErrorText(error));
    e.statusCode = 422;
    e.code = "TEMPLATE_INVALID";
    throw e;
  }
  return doc.getZip().generate({ type: "nodebuffer", compression: "DEFLATE" });
}

function templateErrorText(error) {
  const list = error?.properties?.errors;
  const items = Array.isArray(list) && list.length ? list : [error];
  const lines = items.slice(0, 5).map((x) => {
    const p = x?.properties || {};
    const where = p.xtag ? "«" + p.xtag + "»" : p.context ? "«" + String(p.context).slice(0, 40) + "»" : "";
    return (p.explanation || x?.message || "ошибка в шаблоне") + (where ? " " + where : "");
  });
  return "Шаблон не удалось заполнить: " + lines.join("; ");
}

// Все {{метки}} документа: текст без XML-разметки, чтобы метки, разбитые Word на куски, склеились.
function templateTags(templateBuffer) {
  const { PizZip } = loadDocxLib();
  let zip;
  try {
    zip = new PizZip(templateBuffer);
  } catch {
    const e = new Error("Файл не похож на документ Word (.docx).");
    e.statusCode = 422;
    e.code = "TEMPLATE_INVALID";
    throw e;
  }
  const parts = Object.keys(zip.files).filter((n) => /^word\/(document|header\d*|footer\d*)\.xml$/.test(n));
  if (!parts.includes("word/document.xml")) {
    const e = new Error("Файл не похож на документ Word (.docx).");
    e.statusCode = 422;
    e.code = "TEMPLATE_INVALID";
    throw e;
  }
  const tags = new Set();
  for (const name of parts) {
    const plain = zip
      .file(name)
      .asText()
      .replace(/<[^>]+>/g, "");
    for (const m of plain.matchAll(/\{\{\s*([#/^]?)\s*([^{}]+?)\s*\}\}/g)) tags.add(m[2].trim());
  }
  return [...tags];
}

function validateTemplate(templateBuffer) {
  if (!Buffer.isBuffer(templateBuffer) || !templateBuffer.length) {
    const e = new Error("Пустой файл шаблона.");
    e.statusCode = 400;
    throw e;
  }
  if (templateBuffer.length > MAX_TEMPLATE_BYTES) {
    const e = new Error("Шаблон больше 5 МБ.");
    e.statusCode = 413;
    throw e;
  }
  const tags = templateTags(templateBuffer);
  const unknown = tags.filter((t) => !KNOWN_TAGS.has(t));
  renderDocx(templateBuffer, sampleData());
  return { tags, unknown };
}

function sampleData() {
  return buildContractData({
    deal: {
      destination: "Турция, Анталья",
      date_from: "2027-01-10",
      date_to: "2027-01-17",
      adults: 2,
      children: 0,
      sale_amount: 24500000,
      booking_number: "123456"
    },
    client: { name: "Иванов Иван Иванович", phone: "+7 900 000-00-00", email: "client@example.ru" },
    tour: { hotel: "Hotel", stars: 5, room: "Standard", meal: "AI", nights: 7, departureCity: "Москва" },
    plans: [{ comment: "Полная оплата", amount: 24500000, due_at: "2026-12-30" }],
    requisites: { fullName: "ООО «Агентство»", inn: "0000000000" },
    operator: { name: "Оператор", fullName: "ООО «Оператор»" },
    managerName: "Менеджер",
    number: "2026-0001",
    date: "2026-12-18",
    input: { tourists: [{ name: "IVANOV IVAN", gender: "М", birthDate: "1985-01-01", document: "00 0000000" }] },
    invoice: {
      number: "2026-0001",
      date: "2026-12-18",
      dueDate: "2026-12-23",
      amount: 24500000,
      items: [{ name: "Туристский продукт", amount: 24500000 }]
    }
  });
}

function sofficePath() {
  const candidates = [
    process.env.SOFFICE_PATH,
    "/usr/bin/soffice",
    "/usr/bin/libreoffice",
    "/usr/local/bin/soffice",
    "/opt/libreoffice/program/soffice",
    "/Applications/LibreOffice.app/Contents/MacOS/soffice"
  ].filter(Boolean);
  return candidates.find((p) => {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

// PDF собирает LibreOffice на сервере. Временные файлы содержат паспортные данные,
// поэтому каталог удаляется сразу после конвертации, в том числе при ошибке.
async function convertToPdf(docxBuffer) {
  const bin = sofficePath();
  if (!bin) {
    const e = new Error("PDF пока недоступен: на сервере не установлен LibreOffice. Скачайте договор в Word.");
    e.statusCode = 501;
    e.code = "PDF_UNAVAILABLE";
    throw e;
  }
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "tb-contract-"));
  try {
    const src = path.join(dir, "contract.docx");
    await fs.promises.writeFile(src, docxBuffer, { mode: 0o600 });
    await new Promise((resolve, reject) => {
      execFile(
        bin,
        [
          "-env:UserInstallation=file://" + path.join(dir, "profile"),
          "--headless",
          "--norestore",
          "--convert-to",
          "pdf",
          "--outdir",
          dir,
          src
        ],
        { timeout: 60000 },
        (error) => (error ? reject(error) : resolve())
      );
    });
    return await fs.promises.readFile(path.join(dir, "contract.pdf"));
  } catch (error) {
    if (error.statusCode) throw error;
    console.error("Contract PDF conversion failed:", error.code || error.message);
    const e = new Error("Не удалось собрать PDF. Скачайте договор в Word.");
    e.statusCode = 500;
    e.code = "PDF_FAILED";
    throw e;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

function contentDisposition(fileName) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function newId(prefix) {
  return prefix + "_" + crypto.randomBytes(12).toString("hex");
}

function createCrmDocumentsHandler({ pool, read, send, body, auth, canSeeDeal }) {
  function sendFile(res, buffer, fileName, type) {
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": buffer.length,
      "Content-Disposition": contentDisposition(fileName),
      "Cache-Control": "no-store"
    });
    res.end(buffer);
    return true;
  }
  function fail(res, e) {
    if (e.statusCode) {
      send(res, e.statusCode, { error: e.message, code: e.code });
      return true;
    }
    throw e;
  }
  function adminOnly(res, authUser) {
    if (authUser.user.role === "admin") return true;
    send(res, 403, { error: "Документы настраивает администратор" });
    return false;
  }
  function orgDefaults(organizationId) {
    const state = read();
    const org = state.organizations?.[organizationId]?.settings || {};
    return {
      phone: org.phone || "",
      email: org.email || "",
      shortName: org.companyName || "",
      officeAddress: org.address || ""
    };
  }
  async function loadRequisites(db, organizationId) {
    const r = await db.query("SELECT requisites FROM crm_settings WHERE organization_id=$1", [organizationId]);
    return r.rows[0]?.requisites || {};
  }
  function withDefaults(requisites, organizationId) {
    const d = orgDefaults(organizationId);
    return {
      ...requisites,
      phone: requisites.phone || d.phone,
      email: requisites.email || d.email,
      shortName: requisites.shortName || d.shortName,
      officeAddress: d.officeAddress
    };
  }
  async function listOperators(db, organizationId) {
    const r = await db.query(
      "SELECT id,name,details,updated_at FROM crm_tour_operators WHERE organization_id=$1 ORDER BY LOWER(name)",
      [organizationId]
    );
    return r.rows.map((row) => ({ id: row.id, name: row.name, ...(row.details || {}), updatedAt: row.updated_at }));
  }
  async function loadRegistry(db) {
    const r = await db.query("SELECT * FROM tour_operator_registry WHERE status='Внесён' ORDER BY LOWER(brand)");
    return r.rows.map(registryEntry);
  }
  async function templateInfo(db, organizationId, kind) {
    const r = await db.query(
      "SELECT file_name,created_at FROM crm_document_templates WHERE organization_id=$1 AND kind=$2",
      [organizationId, kind]
    );
    return r.rows[0]
      ? { custom: true, fileName: r.rows[0].file_name, uploadedAt: r.rows[0].created_at }
      : { custom: false };
  }
  async function templateBuffer(db, organizationId, kind) {
    const r = await db.query("SELECT content FROM crm_document_templates WHERE organization_id=$1 AND kind=$2", [
      organizationId,
      kind
    ]);
    return r.rows[0]?.content || (await fs.promises.readFile(DEFAULT_TEMPLATES[kind]));
  }

  async function settings(req, res, authUser) {
    if (!adminOnly(res, authUser)) return true;
    const orgId = authUser.organizationId;
    if (req.method === "GET") {
      return send(res, 200, {
        requisites: withDefaults(await loadRequisites(pool, orgId), orgId),
        requisiteFields: REQUISITE_FIELDS,
        operators: await listOperators(pool, orgId),
        operatorFields: OPERATOR_FIELDS,
        registry: await loadRegistry(pool),
        template: await templateInfo(pool, orgId, "contract"),
        templates: {
          contract: await templateInfo(pool, orgId, "contract"),
          invoice: await templateInfo(pool, orgId, "invoice")
        },
        variables: VARIABLES.map(([name, label]) => ({ name, label })),
        pdfAvailable: !!sofficePath()
      });
    }
    const input = await body(req);
    const requisites = cleanFields(input.requisites, REQUISITE_FIELDS);
    await pool.query(
      `INSERT INTO crm_settings(id,organization_id,requisites) VALUES($1,$2,$3::jsonb)
       ON CONFLICT (organization_id) DO UPDATE SET requisites=EXCLUDED.requisites,updated_at=NOW()`,
      [newId("crm_settings"), orgId, JSON.stringify(requisites)]
    );
    return send(res, 200, { requisites: withDefaults(requisites, orgId) });
  }

  async function saveOperator(req, res, authUser, operatorId) {
    if (!adminOnly(res, authUser)) return true;
    const orgId = authUser.organizationId;
    if (req.method === "DELETE") {
      await pool.query("DELETE FROM crm_tour_operators WHERE id=$1 AND organization_id=$2", [operatorId, orgId]);
      return send(res, 200, { deleted: true });
    }
    let input = await body(req);
    if (!operatorId && input.registryNumber && !input.name) {
      const entry = (await loadRegistry(pool)).find((e) => e.registryNumber === text(input.registryNumber, 50));
      if (!entry) return send(res, 404, { error: "Туроператора нет в реестре" });
      input = { ...entry };
    }
    const name = text(input.name, 200);
    if (!name) return send(res, 400, { error: "Укажите название туроператора" });
    const details = cleanFields(input, OPERATOR_FIELDS, 2000);
    try {
      const result = operatorId
        ? await pool.query(
            "UPDATE crm_tour_operators SET name=$3,details=$4::jsonb,updated_at=NOW() WHERE id=$1 AND organization_id=$2 RETURNING id",
            [operatorId, orgId, name, JSON.stringify(details)]
          )
        : await pool.query(
            "INSERT INTO crm_tour_operators(id,organization_id,name,details) VALUES($1,$2,$3,$4::jsonb) RETURNING id",
            [newId("crm_operator"), orgId, name, JSON.stringify(details)]
          );
      if (!result.rowCount) return send(res, 404, { error: "Туроператор не найден" });
      return send(res, 200, { id: result.rows[0].id, name, ...details });
    } catch (e) {
      if (e.code === "23505") return send(res, 409, { error: "Туроператор с таким названием уже есть" });
      throw e;
    }
  }

  async function template(req, res, u, authUser) {
    if (!adminOnly(res, authUser)) return true;
    const orgId = authUser.organizationId;
    const kind = u.searchParams.get("kind") === "invoice" ? "invoice" : "contract";
    try {
      if (req.method === "GET") {
        const useDefault = u.searchParams.get("default") === "1";
        const info = await templateInfo(pool, orgId, kind);
        const buffer = useDefault
          ? await fs.promises.readFile(DEFAULT_TEMPLATES[kind])
          : await templateBuffer(pool, orgId, kind);
        const name = !useDefault && info.custom ? info.fileName : "Шаблон " + KIND_NAMES[kind] + " TourBoard.docx";
        return sendFile(res, buffer, name, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      }
      if (req.method === "DELETE") {
        await pool.query("DELETE FROM crm_document_templates WHERE organization_id=$1 AND kind=$2", [orgId, kind]);
        return send(res, 200, { template: { custom: false } });
      }
      const input = await body(req);
      const buffer = Buffer.from(String(input.contentBase64 || ""), "base64");
      const fileName = text(input.fileName, 200).replace(/[\\/]/g, "_") || "Шаблон " + KIND_NAMES[kind] + ".docx";
      if (!/\.docx$/i.test(fileName)) return send(res, 400, { error: "Загрузите файл Word в формате .docx" });
      const check = validateTemplate(buffer);
      await pool.query(
        `INSERT INTO crm_document_templates(id,organization_id,kind,file_name,content,uploaded_by)
         VALUES($1,$2,$6,$3,$4,$5)
         ON CONFLICT (organization_id,kind) DO UPDATE SET file_name=EXCLUDED.file_name,content=EXCLUDED.content,
           uploaded_by=EXCLUDED.uploaded_by,created_at=NOW()`,
        [newId("crm_template"), orgId, fileName, buffer, authUser.user.id, kind]
      );
      return send(res, 200, { template: await templateInfo(pool, orgId, kind), unknownTags: check.unknown });
    } catch (e) {
      return fail(res, e);
    }
  }

  async function loadDealContext(db, dealId, authUser, lock = false) {
    const visible = await canSeeDeal(db, dealId, authUser, lock);
    if (!visible) return null;
    const orgId = authUser.organizationId;
    const deal = (
      await db.query(
        "SELECT d.*, c.payload AS client_payload FROM crm_deals d JOIN clients c ON c.id=d.client_id AND c.organization_id=d.organization_id WHERE d.id=$1 AND d.organization_id=$2",
        [dealId, orgId]
      )
    ).rows[0];
    const tour = (
      await db.query("SELECT snapshot FROM crm_deal_tour WHERE deal_id=$1 AND organization_id=$2", [dealId, orgId])
    ).rows[0]?.snapshot;
    const plans = (
      await db.query(
        "SELECT id,amount,due_at,comment,status FROM crm_payment_plans WHERE deal_id=$1 AND organization_id=$2 AND direction='customer_to_agency' AND status<>'cancelled' ORDER BY due_at,created_at",
        [dealId, orgId]
      )
    ).rows;
    const paid = (
      await db.query(
        `SELECT COALESCE(SUM(CASE WHEN direction='customer_to_agency' THEN amount ELSE -amount END),0) AS net
         FROM crm_payments WHERE deal_id=$1 AND organization_id=$2 AND voided_at IS NULL
           AND direction IN ('customer_to_agency','agency_to_customer')`,
        [dealId, orgId]
      )
    ).rows[0].net;
    const requisites = withDefaults(await loadRequisites(db, orgId), orgId);
    const operators = await listOperators(db, orgId);
    const registry = await loadRegistry(db);
    return { deal, tour: tour || {}, plans, paid: Number(paid) || 0, requisites, operators, registry };
  }
  // Туроператор сделки в справочнике организации: по названию, а если менеджер написал его иначе
  // («Пегас» вместо «Pegas Touristik») — через реестр по реестровому номеру.
  function findOperator(ctx, name) {
    const direct = matchOperator(ctx.operators, name);
    if (direct) return direct;
    const entry = matchRegistry(ctx.registry, name);
    return entry ? ctx.operators.find((o) => o.registryNumber === entry.registryNumber) || null : null;
  }
  function matchOperator(operators, name) {
    const key = String(name || "")
      .trim()
      .toLocaleLowerCase("ru-RU");
    if (!key) return null;
    return (
      operators.find((o) => o.name.toLocaleLowerCase("ru-RU") === key) ||
      operators.find((o) => {
        const n = o.name.toLocaleLowerCase("ru-RU");
        return n.includes(key) || key.includes(n);
      }) ||
      null
    );
  }
  function nextNumber(counter, date) {
    return String(date).slice(0, 4) + "-" + String(counter).padStart(4, "0");
  }
  // Номер документа. Если менеджер оставил предложенный номер (или стёр его), счётчик двигается дальше,
  // свой номер счётчик не трогает. Для параллельных запросов счётчик выдаёт следующий свободный номер.
  async function takeNumber(db, orgId, column, wanted, today) {
    const current = (
      await db.query(`SELECT ${column} AS value FROM crm_settings WHERE organization_id=$1 FOR UPDATE`, [orgId])
    ).rows[0]?.value;
    if (wanted && wanted !== nextNumber((current || 0) + 1, today)) return wanted;
    const counter = await db.query(
      `INSERT INTO crm_settings(id,organization_id,${column}) VALUES($1,$2,1)
       ON CONFLICT (organization_id) DO UPDATE SET ${column}=crm_settings.${column}+1
       RETURNING ${column} AS value`,
      [newId("crm_settings"), orgId]
    );
    return nextNumber(counter.rows[0].value, today);
  }

  async function prepare(req, res, dealId, authUser) {
    const ctx = await loadDealContext(pool, dealId, authUser);
    if (!ctx) return send(res, 404, { error: "Сделка не найдена" });
    const operator = findOperator(ctx, ctx.deal.operator);
    const counter = (
      await pool.query("SELECT contract_counter FROM crm_settings WHERE organization_id=$1", [authUser.organizationId])
    ).rows[0]?.contract_counter;
    const today = isoDay(new Date());
    return send(res, 200, {
      number: ctx.deal.contract_number || nextNumber((counter || 0) + 1, today),
      numberAssigned: !!ctx.deal.contract_number,
      operators: ctx.operators.map((o) => ({ id: o.id, name: o.name })),
      operatorId: operator?.id || null,
      missing: missingForContract({ ...ctx, operator }),
      registrySuggestion: operator
        ? null
        : (() => {
            const e = matchRegistry(ctx.registry, ctx.deal.operator);
            return e ? { registryNumber: e.registryNumber, name: e.name, shortName: e.shortName } : null;
          })(),
      travellers: { adults: ctx.deal.adults || 0, children: ctx.deal.children || 0 },
      customerName: ctx.deal.client_payload?.name || "",
      pdfAvailable: !!sofficePath(),
      isAdmin: authUser.user.role === "admin"
    });
  }

  async function generate(req, res, dealId, authUser) {
    const input = await body(req);
    const format = input.format === "pdf" ? "pdf" : "docx";
    const orgId = authUser.organizationId;
    const db = await pool.connect();
    let docx, number;
    try {
      await db.query("BEGIN");
      const ctx = await loadDealContext(db, dealId, authUser, true);
      if (!ctx) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      const operator = ctx.operators.find((o) => o.id === input.operatorId) || findOperator(ctx, ctx.deal.operator);
      const today = isoDay(new Date());
      number = text(input.number, 50) || ctx.deal.contract_number;
      if (!number || number !== ctx.deal.contract_number)
        number = await takeNumber(db, orgId, "contract_counter", number, today);
      const date =
        ctx.deal.contract_number === number && ctx.deal.contract_date ? isoDay(ctx.deal.contract_date) : today;
      const managerName = read().users?.[ctx.deal.manager_id || authUser.user.id]?.name || authUser.user.name || "";
      const data = buildContractData({
        deal: ctx.deal,
        client: ctx.deal.client_payload || {},
        tour: ctx.tour,
        plans: ctx.plans,
        requisites: ctx.requisites,
        operator,
        managerName,
        number,
        date,
        input
      });
      docx = renderDocx(await templateBuffer(db, orgId, "contract"), data);
      await db.query(
        "UPDATE crm_deals SET contract_number=$3,contract_date=$4,operator=COALESCE(operator,$5),updated_at=NOW() WHERE id=$1 AND organization_id=$2",
        [dealId, orgId, number, date, operator?.name || null]
      );
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'contract_generated',$5,'user',$6::jsonb)",
        [newId("crm_event"), orgId, dealId, ctx.deal.client_id, authUser.user.id, JSON.stringify({ number, format })]
      );
      await db.query("COMMIT");
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      return fail(res, e);
    } finally {
      db.release();
    }
    const base = "Договор " + number;
    try {
      if (format === "pdf") return sendFile(res, await convertToPdf(docx), base + ".pdf", "application/pdf");
      return sendFile(
        res,
        docx,
        base + ".docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
    } catch (e) {
      return fail(res, e);
    }
  }

  function addDays(iso, days) {
    const d = new Date(iso + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
  // Что можно выставить: части плана платежей и остаток. Сумма в копейках.
  function invoiceOptions(ctx) {
    const options = ctx.plans.map((p) => ({
      id: "plan:" + p.id,
      label: text(p.comment, 100) || "Оплата",
      amount: Number(p.amount),
      dueDate: isoDay(p.due_at)
    }));
    const sale = ctx.deal.sale_amount == null ? null : Number(ctx.deal.sale_amount);
    if (sale != null && sale - ctx.paid > 0)
      options.push({
        id: "balance",
        label: ctx.paid > 0 ? "Доплата" : "Полная оплата",
        amount: sale - ctx.paid,
        dueDate: null
      });
    return options;
  }

  async function prepareInvoice(req, res, dealId, authUser) {
    const ctx = await loadDealContext(pool, dealId, authUser);
    if (!ctx) return send(res, 404, { error: "Сделка не найдена" });
    const counter = (
      await pool.query("SELECT invoice_counter FROM crm_settings WHERE organization_id=$1", [authUser.organizationId])
    ).rows[0]?.invoice_counter;
    const today = isoDay(new Date());
    const missing = REQUIRED_REQUISITES.concat(["bank", "account", "bik"])
      .filter((key) => !ctx.requisites[key])
      .map((key) => ({ area: "requisites", label: "Реквизиты агентства: " + REQUISITE_FIELDS[key] }));
    return send(res, 200, {
      number: nextNumber((counter || 0) + 1, today),
      date: today,
      defaultDueDate: addDays(today, 5),
      options: invoiceOptions(ctx).map((o) => ({ ...o, itemName: invoiceItemName(o.label, ctx.deal, ctx.tour) })),
      fallbackItemName: invoiceItemName("", ctx.deal, ctx.tour),
      saleAmount: ctx.deal.sale_amount == null ? null : Number(ctx.deal.sale_amount),
      paid: ctx.paid,
      contractNumber: ctx.deal.contract_number || null,
      missing,
      pdfAvailable: !!sofficePath(),
      isAdmin: authUser.user.role === "admin"
    });
  }

  async function generateInvoice(req, res, dealId, authUser) {
    const input = await body(req);
    const format = input.format === "pdf" ? "pdf" : "docx";
    const orgId = authUser.organizationId;
    const items = (Array.isArray(input.items) ? input.items : [])
      .slice(0, 20)
      .map((x) => ({ name: text(x?.name, 500), amount: Math.round(Number(x?.amount)) }))
      .filter((x) => x.name || x.amount);
    if (!items.length) return send(res, 400, { error: "Добавьте хотя бы одну строку счёта" });
    if (items.some((x) => !x.name || !Number.isSafeInteger(x.amount) || x.amount <= 0))
      return send(res, 400, { error: "У каждой строки счёта должны быть название и сумма больше нуля" });
    const amount = items.reduce((sum, x) => sum + x.amount, 0);
    const db = await pool.connect();
    let docx, number;
    try {
      await db.query("BEGIN");
      const ctx = await loadDealContext(db, dealId, authUser, true);
      if (!ctx) {
        await db.query("ROLLBACK");
        return send(res, 404, { error: "Сделка не найдена" });
      }
      const today = isoDay(new Date());
      number = await takeNumber(db, orgId, "invoice_counter", text(input.number, 50), today);
      const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(input.dueDate || "")) ? input.dueDate : addDays(today, 5);
      const managerName = read().users?.[ctx.deal.manager_id || authUser.user.id]?.name || authUser.user.name || "";
      const data = buildContractData({
        deal: ctx.deal,
        client: ctx.deal.client_payload || {},
        tour: ctx.tour,
        plans: ctx.plans,
        requisites: ctx.requisites,
        operator: findOperator(ctx, ctx.deal.operator),
        managerName,
        number: ctx.deal.contract_number || "",
        date: ctx.deal.contract_date || "",
        input: {},
        invoice: { number, date: today, dueDate, amount, items }
      });
      docx = renderDocx(await templateBuffer(db, orgId, "invoice"), data);
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'invoice_generated',$5,'user',$6::jsonb)",
        [
          newId("crm_event"),
          orgId,
          dealId,
          ctx.deal.client_id,
          authUser.user.id,
          JSON.stringify({ number, amount, format })
        ]
      );
      await db.query("COMMIT");
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      return fail(res, e);
    } finally {
      db.release();
    }
    const base = "Счёт " + number;
    try {
      if (format === "pdf") return sendFile(res, await convertToPdf(docx), base + ".pdf", "application/pdf");
      return sendFile(
        res,
        docx,
        base + ".docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      );
    } catch (e) {
      return fail(res, e);
    }
  }

  return async function handleDocuments(req, res, u) {
    const invoiceMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/invoice$/);
    if (invoiceMatch && ["GET", "POST"].includes(req.method)) {
      const a = await auth(req, res, req.method === "POST");
      if (!a) return true;
      const dealId = decodeURIComponent(invoiceMatch[1]);
      return req.method === "GET" ? prepareInvoice(req, res, dealId, a) : generateInvoice(req, res, dealId, a);
    }
    if (u.pathname === "/api/crm/documents/settings" && ["GET", "PUT"].includes(req.method)) {
      const a = await auth(req, res, req.method === "PUT");
      return a ? settings(req, res, a) : true;
    }
    if (u.pathname === "/api/crm/documents/operators" && req.method === "POST") {
      const a = await auth(req, res, true);
      return a ? saveOperator(req, res, a, null) : true;
    }
    const operatorMatch = u.pathname.match(/^\/api\/crm\/documents\/operators\/([^/]+)$/);
    if (operatorMatch && ["PUT", "DELETE"].includes(req.method)) {
      const a = await auth(req, res, true);
      return a ? saveOperator(req, res, a, decodeURIComponent(operatorMatch[1])) : true;
    }
    if (u.pathname === "/api/crm/documents/template" && ["GET", "PUT", "DELETE"].includes(req.method)) {
      const a = await auth(req, res, req.method !== "GET");
      return a ? template(req, res, u, a) : true;
    }
    const contractMatch = u.pathname.match(/^\/api\/crm\/deals\/([^/]+)\/contract$/);
    if (contractMatch && ["GET", "POST"].includes(req.method)) {
      const a = await auth(req, res, req.method === "POST");
      if (!a) return true;
      const dealId = decodeURIComponent(contractMatch[1]);
      return req.method === "GET" ? prepare(req, res, dealId, a) : generate(req, res, dealId, a);
    }
    return false;
  };
}

module.exports = {
  createCrmDocumentsHandler,
  buildContractData,
  missingForContract,
  renderDocx,
  templateTags,
  validateTemplate,
  rublesInWords,
  money,
  ruDate,
  isoDay,
  VARIABLES,
  KNOWN_TAGS,
  DEFAULT_TEMPLATE_PATH,
  DEFAULT_TEMPLATES,
  invoiceItemName,
  matchRegistry
};
