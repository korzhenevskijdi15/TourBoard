// Общий модуль для всех парсеров TourBoard. Подключается первым в каждом content_scripts
// (см. manifest.json) и даёт парсерам объект globalThis.TourBoard:
//  - normalizeOffer: приводит предложение с любого сайта к одному формату;
//  - saveOffer: нормализует, сохраняет в chrome.storage без дублей и проверяет полноту;
//  - track: показывает на кнопке «✓ В подборке», если предложение уже добавлено;
//  - reportProblem: сообщает в TourBoard о сбое парсера (через background.js).
(() => {
  "use strict";
  if (globalThis.TourBoard) return;

  const VERSION = (() => {
    try {
      return chrome.runtime.getManifest().version;
    } catch {
      return "";
    }
  })();
  const ADD_TEXT = "＋ В подборку",
    IN_TEXT = "✓ В подборке";

  // ---------- Помощники для разбора страниц (TourBoard.dom) ----------

  // Текст без неразрывных пробелов и лишних пробелов, переводы строк сохраняются.
  const norm = (value) =>
    String(value ?? "")
      .replace(/[\u00a0\u202f]/g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\s*\n\s*/g, "\n")
      .trim();
  const text = (el) => norm(el?.innerText || el?.textContent || "");
  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect(),
      s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
  };
  // Абсолютный https-адрес картинки; data:, blob: и javascript: отбрасываются.
  const imageUrl = (raw, base = location.href) => {
    const value = String(raw ?? "").trim();
    if (!value || /^(?:data:|blob:|javascript:)/i.test(value)) return "";
    try {
      const url = new URL(value, base);
      if (!/^https?:$/i.test(url.protocol)) return "";
      url.protocol = "https:";
      return url.href;
    } catch {
      return "";
    }
  };

  // ---------- Единый формат предложения ----------

  const CURRENCY_RULES = [
    ["RUB", /^rub$|₽|руб|^р\.?$|(?:^|[\s\d])р\./i],
    ["USD", /^usd$|\$|доллар/i],
    ["EUR", /^eur$|€|евро/i],
    ["KZT", /^kzt$|₸|тенге/i],
    ["BYN", /^byn$|бел(?:орус)?\.?\s*руб|(?:^|[\s\d])br(?:\s|\.|$)/i],
    ["TRY", /^try$|₺|лир/i],
    ["AED", /^aed$|د\.إ|дирхам/i],
    ["GEL", /^gel$|₾|лари/i],
    ["AMD", /^amd$|֏|драм/i],
    ["UAH", /^uah$|₴|гривн/i]
  ];
  function currencyCode(value) {
    const raw = String(value ?? "")
      .replace(/[  ]/g, " ")
      .trim();
    if (!raw) return "";
    const upper = raw.toUpperCase();
    if (/^(RUB|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH)$/.test(upper)) return upper;
    // Белорусский рубль проверяем раньше российского: в нём тоже есть «руб».
    const order = [CURRENCY_RULES[4], ...CURRENCY_RULES.filter((_, i) => i !== 4)];
    for (const [code, re] of order) if (re.test(raw)) return code;
    const word = upper.match(/\b(RUB|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH)\b/);
    return word ? word[1] : "";
  }

  // «245300», «245 300 ₽», «от 245 300 руб.» → «245 300»; копейки сохраняются: «1 250,50».
  // Если числа нет («Цена уточняется»), текст остаётся как есть.
  function normalizePrice(value) {
    const raw = String(value ?? "")
      .replace(/[  ]/g, " ")
      .trim();
    const m = raw.match(/\d[\d ]*(?:[.,]\d{1,2})?/);
    if (!m) return raw;
    const [, int = "", frac] = m[0].trim().match(/^([\d ]+?)(?:[.,](\d{1,2}))?$/) || [];
    const digits = int.replace(/\D/g, "");
    if (!digits) return raw;
    return (
      digits.replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, " ") + (frac ? "," + frac.padEnd(2, "0") : "")
    );
  }

  function pad(n) {
    return String(n).padStart(2, "0");
  }
  // Первая дата из строки в виде ДД.ММ.ГГГГ: «12.09.2027», «2027-09-12», «12.09.2027 — 22.09.2027».
  function normalizeDate(value) {
    const raw = String(value ?? "").trim();
    let m = raw.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return pad(m[3]) + "." + pad(m[2]) + "." + m[1];
    m = raw.match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
    if (m) return pad(m[1]) + "." + pad(m[2]) + "." + m[3];
    return raw;
  }
  function secondDate(value) {
    const all = [...String(value ?? "").matchAll(/(\d{1,2})[./](\d{1,2})[./](\d{4})|(\d{4})-(\d{1,2})-(\d{1,2})/g)];
    const m = all[1];
    if (!m) return "";
    return m[1] ? pad(m[1]) + "." + pad(m[2]) + "." + m[3] : pad(m[6]) + "." + pad(m[5]) + "." + m[4];
  }
  function toUtc(date) {
    const m = String(date).match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : NaN;
  }
  function fromUtc(ms) {
    const d = new Date(ms);
    return pad(d.getUTCDate()) + "." + pad(d.getUTCMonth() + 1) + "." + d.getUTCFullYear();
  }

  function digits(value) {
    const m = String(value ?? "").match(/\d+/);
    return m ? String(Number(m[0])) : "";
  }
  function ageUnit(n) {
    const a = n % 10,
      b = n % 100;
    return a === 1 && b !== 11 ? "год" : a >= 2 && a <= 4 && !(b >= 12 && b <= 14) ? "года" : "лет";
  }
  // «7», «7 лет», «Ребёнок: 7 лет», «11 месяцев» → «7 лет», «11 месяцев».
  function normalizeAge(value) {
    const raw = String(value ?? "").trim();
    const m = raw.match(/(\d{1,2})\s*(месяц(?:а|ев)?|мес\.?)?/i);
    if (!m) return raw;
    const n = Number(m[1]);
    if (m[2]) {
      const a = n % 10,
        b = n % 100;
      return (
        n + " " + (a === 1 && b !== 11 ? "месяц" : a >= 2 && a <= 4 && !(b >= 12 && b <= 14) ? "месяца" : "месяцев")
      );
    }
    return n + " " + ageUnit(n);
  }

  // «yes», «С перелётом», «Перелёт включён» → «yes»; «no», «Без перелёта» → «no».
  function normalizeFlight(value) {
    const raw = String(value ?? "")
      .trim()
      .toLowerCase();
    if (!raw) return "";
    if (/^(?:no|нет|false)$|без\s*(?:авиа)?перел|не\s*включ/.test(raw)) return "no";
    if (/^(?:yes|да|true)$|перел[её]т|включ/.test(raw)) return "yes";
    return "";
  }

  const TEXT_FIELDS = [
    "source",
    "sourceUrl",
    "hotel",
    "location",
    "description",
    "descriptionLink",
    "room",
    "meal",
    "tariff",
    "cancellation",
    "departureCity",
    "comment",
    "image",
    "sourceImage",
    "customImage",
    "offerText"
  ];

  function normalizeOffer(input) {
    const offer = { ...input };
    for (const key of TEXT_FIELDS)
      offer[key] = String(offer[key] ?? "")
        .replace(/[  ]/g, " ")
        .trim();

    // Цена — только число, валюта — только код в поле currency.
    const priceText = String(input.price ?? "");
    offer.price = normalizePrice(priceText);
    offer.currency =
      currencyCode(input.currency) || currencyCode(priceText.replace(/\d/g, " ")) || (offer.price ? "RUB" : "");

    // Даты — ДД.ММ.ГГГГ; ночи — число; дата выезда считается, если её нет.
    const rawDate = String(input.date ?? "");
    offer.date = normalizeDate(rawDate);
    offer.nights = digits(input.nights);
    let endDate = normalizeDate(input.endDate || input.checkOutDate || secondDate(rawDate));
    if (!/^\d{2}\.\d{2}\.\d{4}$/.test(endDate)) endDate = "";
    const start = toUtc(offer.date);
    if (!endDate && offer.nights && !Number.isNaN(start)) endDate = fromUtc(start + Number(offer.nights) * 86400000);
    if (!offer.nights && endDate && !Number.isNaN(start)) {
      const days = Math.round((toUtc(endDate) - start) / 86400000);
      if (days > 0 && days < 366) offer.nights = String(days);
    }
    offer.endDate = endDate;
    delete offer.checkOutDate;

    // Туристы — числа; пустое число детей вместо «0».
    offer.childAges = (Array.isArray(input.childAges) ? input.childAges : []).map(normalizeAge).filter(Boolean);
    offer.adults = digits(input.adults);
    const children = Number(digits(input.children) || 0) || offer.childAges.length;
    offer.children = children ? String(children) : "";

    // Перелёт — yes / no / пусто; указанный город вылета означает тур с перелётом.
    offer.flightIncluded = normalizeFlight(input.flightIncluded) || (offer.departureCity ? "yes" : "");

    if (!offer.sourceImage) offer.sourceImage = offer.image;
    if (!offer.createdAt) offer.createdAt = new Date().toISOString();
    return offer;
  }

  // ---------- Проверка полноты и отчёты о сбоях ----------

  // Поля, без которых предложение в подборке выглядит сломанным.
  const REQUIRED = { hotel: "отель", price: "цена", room: "номер", date: "дата", nights: "ночи" };
  const PLACEHOLDER_HOTELS = /^(?:отель|объект размещения)$/i;
  function missingFields(offer, optional = []) {
    return Object.keys(REQUIRED).filter((key) => {
      if (optional.includes(key)) return false;
      const value = String(offer[key] ?? "").trim();
      if (key === "hotel") return !value || PLACEHOLDER_HOTELS.test(value);
      if (key === "price") return !/\d/.test(value);
      return !value;
    });
  }

  function reportProblem(problem) {
    try {
      const payload = {
        site: location.hostname.replace(/^www\./, ""),
        parser: String(problem.parser || ""),
        kind: problem.kind === "error" ? "error" : "missing_fields",
        fields: (problem.fields || []).map(String).slice(0, 10),
        message: String(problem.message || "").slice(0, 300),
        // Только путь: в параметрах адреса бывают даты и состав туристов, они не нужны.
        page: location.pathname.slice(0, 200),
        version: VERSION
      };
      chrome.runtime.sendMessage({ type: "tourboard:parser-problem", payload }).catch?.(() => {});
    } catch {}
  }

  // Сохраняет предложение. Возвращает {added, offer, missing}.
  // options.optional — поля, которых на этом сайте может не быть (например, дат на странице без поиска).
  async function saveOffer(rawOffer, options = {}) {
    if (!globalThis.chrome?.storage?.local)
      throw new Error("Chrome Storage API недоступен. Перезагрузите расширение и страницу.");
    const offer = normalizeOffer(rawOffer);
    const missing = missingFields(offer, options.optional || []);
    if (missing.length) reportProblem({ parser: options.parser, kind: "missing_fields", fields: missing });
    const { offers = [] } = await chrome.storage.local.get({ offers: [] });
    const exists = offer.fingerprint && offers.some((item) => item.fingerprint === offer.fingerprint);
    if (!exists) {
      offers.push(offer);
      await chrome.storage.local.set({ offers });
      toast(
        `<b>${escapeHtml(offer.hotel || "Тур")}</b> добавлен · в подборке ${toursWord(offers.length)}`,
        async () => {
          await removeByFingerprint(offer.fingerprint);
        }
      );
    }
    refreshSoon();
    return { added: !exists, offer, missing };
  }
  async function removeByFingerprint(fingerprint) {
    const { offers = [] } = await chrome.storage.local.get({ offers: [] });
    const index = offers.findIndex((item) => item.fingerprint === fingerprint);
    if (index < 0) return null;
    const [removed] = offers.splice(index, 1);
    await chrome.storage.local.set({ offers });
    refreshSoon();
    return { removed, index, left: offers.length };
  }

  // ---------- Уведомление на странице сайта ----------
  // Плашка внизу справа: что добавлено, сколько туров в подборке и кнопка отмены.
  // Живёт в Shadow DOM, чтобы стили сайта её не ломали.
  const escapeHtml = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
    );
  function toursWord(n) {
    const a = n % 100,
      b = n % 10;
    return n + " " + (a > 10 && a < 20 ? "туров" : b === 1 ? "тур" : b >= 2 && b <= 4 ? "тура" : "туров");
  }
  let toastHost = null,
    toastTimer = 0;
  function toast(html, undo, undoLabel = "Отменить") {
    try {
      if (!toastHost || !toastHost.isConnected) {
        toastHost = document.createElement("div");
        toastHost.className = "tsp-toast-host";
        const root = toastHost.attachShadow({ mode: "open" });
        root.innerHTML = `<style>
          :host{all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483647}
          .t{display:flex;align-items:center;gap:12px;max-width:420px;padding:12px 14px;border-radius:14px;
             background:#1c1b20;color:#fff;font:14px/1.35 Arial,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25)}
          .ok{flex:0 0 22px;height:22px;border-radius:50%;background:#2e9d5b;display:flex;align-items:center;justify-content:center;font-weight:700}
          .x{flex:1}
          button{border:0;background:transparent;color:#d3c6ff;font:700 13px Arial,sans-serif;cursor:pointer;padding:4px 6px;border-radius:6px}
          button:focus-visible{outline:2px solid #d3c6ff}
        </style><div class="t" role="status"><span class="ok" aria-hidden="true">✓</span><span class="x"></span><button type="button"></button></div>`;
        document.documentElement.appendChild(toastHost);
      }
      const root = toastHost.shadowRoot;
      root.querySelector(".x").innerHTML = html;
      const button = root.querySelector("button");
      button.hidden = !undo;
      button.textContent = undoLabel;
      button.onclick = async () => {
        toastHost.remove();
        if (undo) await undo();
      };
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastHost?.remove(), 6000);
    } catch {}
  }

  // ---------- Кнопка «✓ В подборке» ----------

  const tracked = new Map(); // кнопка → функция, возвращающая fingerprint её предложения
  let fingerprints = new Set(),
    refreshTimer = 0;

  function setState(button, inCollection) {
    if (button.dataset.tspBusy) return;
    button.classList.toggle("tsp-in-collection", inCollection);
    button.classList.remove("is-added", "tsp-error");
    button.textContent = inCollection ? IN_TEXT : ADD_TEXT;
    button.title = inCollection ? "Тур уже в подборке. Нажмите, чтобы убрать" : "";
  }
  async function refresh() {
    refreshTimer = 0;
    try {
      const { offers = [] } = await chrome.storage.local.get({ offers: [] });
      fingerprints = new Set(offers.map((o) => o.fingerprint).filter(Boolean));
    } catch {
      return;
    }
    for (const [button, fingerprintOf] of tracked) {
      if (!button.isConnected) {
        tracked.delete(button);
        continue;
      }
      let fp = "";
      try {
        fp = fingerprintOf();
      } catch {}
      setState(button, !!fp && fingerprints.has(fp));
    }
  }
  function refreshSoon() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 150);
  }

  // Подключает кнопку «＋ В подборку» к общему состоянию.
  function track(button, fingerprintOf) {
    if (!button || tracked.has(button)) return;
    tracked.set(button, fingerprintOf);
    // Повторное нажатие на «✓ В подборке» убирает тур из подборки (с отменой в уведомлении).
    button.addEventListener(
      "click",
      async (event) => {
        if (!button.classList.contains("tsp-in-collection")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        let fp = "";
        try {
          fp = fingerprintOf();
        } catch {}
        if (!fp) return;
        const result = await removeByFingerprint(fp);
        if (!result) return;
        toast(
          `<b>${escapeHtml(result.removed.hotel || "Тур")}</b> убран из подборки`,
          async () => {
            const { offers = [] } = await chrome.storage.local.get({ offers: [] });
            if (!offers.some((item) => item.fingerprint === fp)) {
              offers.splice(Math.min(result.index, offers.length), 0, result.removed);
              await chrome.storage.local.set({ offers });
            }
            refreshSoon();
          },
          "Вернуть"
        );
      },
      true
    );
    refreshSoon();
  }

  // Состояние кнопки на время сохранения и после ошибки.
  function busy(button) {
    button.dataset.tspBusy = "1";
    button.disabled = true;
    button.textContent = "Добавляем…";
  }
  function done(button) {
    delete button.dataset.tspBusy;
    button.disabled = false;
    refreshSoon();
  }
  function failed(button, error, parser) {
    console.error("[TourBoard] " + (parser || "parser") + " save failed", error);
    const message = String(error?.message || error);
    if (!/Extension context invalidated|Chrome Storage API/i.test(message))
      reportProblem({ parser, kind: "error", message });
    button.textContent = "Ошибка сохранения";
    button.title = message;
    button.classList.add("tsp-error");
    button.disabled = false;
    setTimeout(() => {
      delete button.dataset.tspBusy;
      refresh();
    }, 3500);
  }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.offers) refreshSoon();
    });
  } catch {}

  globalThis.TourBoard = {
    dom: { norm, text, visible, imageUrl, ageUnit },
    normalizeOffer,
    normalizePrice,
    currencyCode,
    missingFields,
    saveOffer,
    reportProblem,
    track,
    busy,
    done,
    failed,
    refresh,
    ADD_TEXT,
    IN_TEXT
  };
})();
