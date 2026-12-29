const list = document.getElementById("list"),
  empty = document.getElementById("empty"),
  count = document.getElementById("count");
const titleInput = document.getElementById("collectionTitle"),
  saveStatus = document.getElementById("saveStatus");
const API_BASE = "https://tourboard.online";
let isAuthenticated = false;
async function loadOrganizationBrand() {
  const company = document.getElementById("companyName"),
    manager = document.getElementById("managerName");
  const logo = document.getElementById("companyLogo"),
    wrap = document.getElementById("companyLogoWrap");
  const cabinetButton = document.getElementById("cabinet");
  const applyLogo = (src) => {
    if (!logo) return;
    logo.src = src;
    logo.hidden = false;
    logo.onerror = () => {
      if (logo.dataset.fallback !== "1") {
        logo.dataset.fallback = "1";
        logo.src = API_BASE + "/logo/tourboard-logo.png";
      } else {
        logo.hidden = true;
        if (wrap) wrap.classList.remove("has-company-logo");
      }
    };
    logo.onload = () => {
      logo.style.width = "";
      logo.style.height = "";
    };
    if (wrap) wrap.classList.add("has-company-logo");
  };
  try {
    const response = await fetch(API_BASE + "/api/extension/branding", { credentials: "include", cache: "no-store" });
    const brand = response.ok ? await response.json() : { authenticated: false };
    isAuthenticated = !!brand.authenticated;
    if (company) company.textContent = brand.companyName || "TourBoard";
    if (manager)
      manager.textContent = isAuthenticated
        ? brand.user?.displayName || brand.user?.name || brand.user?.username || "Менеджер"
        : "";
    if (cabinetButton) {
      cabinetButton.textContent = isAuthenticated ? "Кабинет" : "Войти";
      cabinetButton.title = isAuthenticated ? "Открыть веб-кабинет" : "Войти в TourBoard";
    }
    applyLogo(brand.logo ? new URL(brand.logo, API_BASE).href : API_BASE + "/logo/tourboard-logo.png");
  } catch (e) {
    isAuthenticated = false;
    if (company) company.textContent = "TourBoard";
    if (manager) manager.textContent = "";
    if (cabinetButton) {
      cabinetButton.textContent = "Войти";
      cabinetButton.title = "Войти в TourBoard";
    }
    applyLogo(API_BASE + "/logo/tourboard-logo.png");
  }
}
function esc(s) {
  return String(s || "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
}

function formatPrice(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "—";
  const clean = raw
    .replace(/(?:руб(?:лей|ля|ль)?\.?|р\.?|₽|RUB|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH|\$|€|₸|₺|₾|֏|د\.إ)/gi, " ")
    .trim();
  const match = clean.match(/^(.*?)(\d[\d\s\u00a0\u202f]*)([.,]\d{1,2})?$/);
  if (!match) return clean || "—";
  const prefix = match[1].trim();
  const integer = match[2].replace(/\D/g, "").replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return (prefix ? prefix + " " : "") + integer + (match[3] || "");
}
function normalizeCurrency(value) {
  const raw = String(value ?? "")
    .trim()
    .toUpperCase();
  if (/^(RUB|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH)$/.test(raw)) return raw;
  if (/₽|руб|р\.?/.test(raw)) return "RUB";
  if (/\$|USD/.test(raw)) return "USD";
  if (/€|EUR/.test(raw)) return "EUR";
  if (/₸|KZT/.test(raw)) return "KZT";
  if (/BYN|\bBR\b/.test(raw)) return "BYN";
  if (/₺|TRY/.test(raw)) return "TRY";
  if (/د\.إ|AED/.test(raw)) return "AED";
  if (/₾|GEL/.test(raw)) return "GEL";
  if (/֏|AMD/.test(raw)) return "AMD";
  if (/₴|UAH/.test(raw)) return "UAH";
  return "";
}
function currencyLabel(code) {
  const labels = {
    RUB: "руб.",
    USD: "$",
    EUR: "€",
    KZT: "₸",
    BYN: "Br",
    TRY: "₺",
    AED: "د.إ",
    GEL: "₾",
    AMD: "֏",
    UAH: "₴"
  };
  const normalized = normalizeCurrency(code);
  return normalized ? labels[normalized] || normalized : "";
}
function formatOfferPrice(o) {
  const raw = String(o?.price ?? "").trim();
  if (!raw) return "—";
  const adjusted = discountedPriceText(raw, discountPercent(o));
  const formatted = formatPrice(adjusted);
  const currency = normalizeCurrency(o?.currency) || normalizeCurrency(raw);
  const suffix = currencyLabel(currency);
  return suffix ? formatted + " " + suffix : formatted;
}
function discountPercent(o) {
  const value = Number(o?.discountPercent || 0);
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}
function offerSortPrice(o) {
  const raw = discountedPriceText(String(o?.price ?? ""), discountPercent(o));
  const match = raw.match(/\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?/);
  if (!match) return null;
  const amount = Number(match[0].replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
  return Number.isFinite(amount) ? amount : null;
}
function sortOffersInPlace(items, mode) {
  const indexed = items.map((offer, index) => ({ offer, index, price: offerSortPrice(offer) }));
  indexed.sort((a, b) => {
    if (mode === "name-asc")
      return (
        String(a.offer.hotel || "").localeCompare(String(b.offer.hotel || ""), "ru", { sensitivity: "base" }) ||
        a.index - b.index
      );
    const aMissing = a.price === null,
      bMissing = b.price === null;
    if (aMissing || bMissing) return aMissing === bMissing ? a.index - b.index : aMissing ? 1 : -1;
    return (mode === "price-desc" ? b.price - a.price : a.price - b.price) || a.index - b.index;
  });
  items.splice(0, items.length, ...indexed.map((item) => item.offer));
}
function discountedPriceText(raw, percent) {
  const text = String(raw ?? "").trim(),
    rate = Number(percent) || 0;
  if (!text || rate <= 0) return text;
  const match = text.match(/\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?/);
  if (!match) return text;
  const matched = match[0].trimEnd();
  const amount = Number(matched.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
  if (!Number.isFinite(amount)) return text;
  const discounted = Math.round(amount * (1 - rate / 100));
  const formatted = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(discounted);
  return text.slice(0, match.index) + formatted + text.slice(match.index + matched.length);
}
function formatOfferPriceMarkup(o) {
  const percent = discountPercent(o),
    original = formatOfferPrice({ ...o, discountPercent: 0 }),
    current = formatOfferPrice(o);
  if (!percent || original === current) return esc(current);
  return (
    '<span style="display:inline-flex;align-items:baseline;gap:7px;flex-wrap:wrap"><s style="color:#85818c;font-size:.82em;font-weight:400">' +
    esc(original) +
    '</s><strong style="font-weight:750;color:#b3261e">' +
    esc(current) +
    '</strong><span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#fce8e6;color:#b3261e;font-size:.72em;font-weight:700;white-space:nowrap">−' +
    percent +
    "%</span></span>"
  );
}
function childrenLabel(o) {
  const n = Number(o.children || 0);
  if (!n) return "";
  const mod10 = n % 10,
    mod100 = n % 100;
  const word =
    mod10 === 1 && mod100 !== 11
      ? "ребёнок"
      : mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)
        ? "ребёнка"
        : "детей";
  const rawAges = Array.isArray(o.childAges) ? o.childAges : typeof o.childAges === "string" ? [o.childAges] : [];
  const ages = rawAges.filter(Boolean).flatMap((value) =>
    String(value)
      .split(/\s*[,;]\s*(?=\d)/)
      .map((x) => x.trim())
      .filter(Boolean)
  );
  const ageWord = (age) => {
    const v = Number(age),
      m10 = v % 10,
      m100 = v % 100;
    return m10 === 1 && m100 !== 11 ? "год" : m10 >= 2 && m10 <= 4 && !(m100 >= 12 && m100 <= 14) ? "года" : "лет";
  };
  let ageText = "";
  if (ages.length === 1) {
    const m = ages[0].match(/^(\d+)\s*(.*)$/);
    ageText = m ? m[1] + " " + (m[2] || ageWord(m[1])) : ages[0];
  } else if (ages.length > 1) {
    const parsed = ages.map((age) => age.match(/^(\d+)\s*(.*)$/));
    if (parsed.every(Boolean)) {
      const numbers = parsed.map((m) => m[1]);
      const lastUnit = parsed[parsed.length - 1][2] || ageWord(numbers[numbers.length - 1]);
      const joined =
        numbers.length === 2
          ? numbers.join(" и ")
          : numbers.slice(0, -1).join(", ") + " и " + numbers[numbers.length - 1];
      ageText = joined + " " + lastUnit;
    } else
      ageText = ages.length === 2 ? ages.join(" и ") : ages.slice(0, -1).join(", ") + " и " + ages[ages.length - 1];
  }
  return `${n} ${word}${ageText ? " (" + ageText + ")" : ""}`;
}

// ---------- Список туров ----------
const priceRange = document.getElementById("priceRange");
const sortChips = [...document.querySelectorAll(".sort-chips .chip")];
const expanded = new Set(); // ключи раскрытых карточек
const offerKey = (o, i) => o.fingerprint || "i" + i;
function plural(n, one, few, many) {
  const a = Math.abs(n) % 100,
    b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}
const toursWord = (n) => n + " " + plural(n, "тур", "тура", "туров");
const nightsWord = (n) => n + " " + plural(Number(n) || 0, "ночь", "ночи", "ночей");
function adultsLabel(o) {
  const n = Number(o.adults || 0);
  return n ? n + " взр." : "";
}
function shortDate(value) {
  const m = String(value || "").match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return String(value || "");
  const months = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
  return Number(m[1]) + " " + months[Number(m[2]) - 1];
}
function offerImage(o) {
  return o.customImage || o.image || "";
}
function sourceName(o) {
  return (
    o.source ||
    (() => {
      try {
        return new URL(o.sourceUrl).hostname.replace(/^www\./, "");
      } catch {
        return "";
      }
    })()
  );
}
function priceBlock(o) {
  const percent = discountPercent(o),
    current = formatOfferPrice(o),
    original = formatOfferPrice({ ...o, discountPercent: 0 });
  return (percent && original !== current ? `<s>${esc(original)}</s>` : "") + `<b>${esc(current)}</b>`;
}
const PHRASES = ["Лучшая цена", "Для семьи с детьми", "Первая линия", "Рядом с центром", "Отличные отзывы"];
function field(label, key, i, value, attrs = "") {
  return `<label class="field">${label}<input data-field="${key}" data-index="${i}" value="${esc(value ?? "")}" ${attrs}></label>`;
}
function editMarkup(o, i, total) {
  const flight = o.flightIncluded;
  const link = /^https?:\/\//i.test(o.sourceUrl || "")
    ? ` · <a href="${esc(o.sourceUrl)}" target="_blank" rel="noopener">открыть тур на сайте ↗</a>`
    : "";
  const percent = discountPercent(o),
    original = formatOfferPrice({ ...o, discountPercent: 0 }),
    current = formatOfferPrice(o);
  return `<div class="offer-edit">
  <div class="offer-source">${esc(sourceName(o) || "Источник не указан")}${o.tariff ? " · " + esc(o.tariff) : ""}${link}</div>
  <div class="grid">
    ${field("Дата заезда", "date", i, o.date, 'placeholder="дд.мм.гггг"')}
    ${field("Ночей", "nights", i, o.nights, 'inputmode="numeric"')}
    ${field("Город вылета", "departureCity", i, o.departureCity)}
    ${field("Номер", "room", i, o.room)}
    ${field("Питание", "meal", i, o.meal)}
    <label class="field">Перелёт<select data-field="flightIncluded" data-index="${i}">
      <option value="" ${!flight ? "selected" : ""}>Не указано</option>
      <option value="yes" ${flight === "yes" ? "selected" : ""}>С перелётом</option>
      <option value="no" ${flight === "no" ? "selected" : ""}>Без перелёта</option>
    </select></label>
  </div>
  <div class="price-box">
    ${field("Цена оператора", "price", i, o.price)}
    <label class="field small">Скидка, %<input type="number" min="0" max="100" step="1" data-field="discountPercent" data-index="${i}" value="${esc(o.discountPercent ?? "0")}"></label>
    <div class="client-price"><small>Клиент увидит</small>${percent && original !== current ? `<s>${esc(original)}</s>` : ""}<b>${esc(current)}</b></div>
  </div>
  <label class="field">Комментарий для клиента<textarea rows="2" data-field="comment" data-index="${i}" placeholder="Почему вы советуете этот тур">${esc(o.comment || "")}</textarea></label>
  <div class="phrases">${PHRASES.map((p) => `<button type="button" class="chip" data-phrase="${esc(p)}" data-index="${i}">+ ${esc(p)}</button>`).join("")}</div>
  <details class="more"><summary>Ещё поля: фото, тариф, описание, валюта</summary>
    <div class="grid">
      ${field("Фото отеля (ссылка на картинку)", "customImage", i, o.customImage, 'type="url" placeholder="https://…/hotel.jpg"')}
      ${field("Тариф", "tariff", i, o.tariff)}
      ${field("Ссылка на описание", "descriptionLink", i, o.descriptionLink, 'type="url" placeholder="https://…"')}
      ${field("Валюта (RUB, USD, EUR…)", "currency", i, o.currency)}
      <label class="field span-all">Описание<textarea rows="2" data-field="description" data-index="${i}">${esc(o.description || "")}</textarea></label>
    </div>
  </details>
  <div class="edit-tools">
    <button type="button" class="text-button" data-move="-1" data-index="${i}" ${i === 0 ? "disabled" : ""}>↑ Выше</button>
    <button type="button" class="text-button" data-move="1" data-index="${i}" ${i === total - 1 ? "disabled" : ""}>↓ Ниже</button>
    <span class="spacer"></span>
    <button type="button" class="text-button" data-toggle="${i}">Свернуть</button>
  </div>
</div>`;
}
function offerMarkup(o, i, total) {
  const key = offerKey(o, i),
    open = expanded.has(key);
  const image = offerImage(o);
  const meta = [
    o.date ? shortDate(o.date) : "",
    o.nights ? nightsWord(o.nights) : "",
    o.meal,
    o.departureCity ? o.departureCity + " ✈" : o.flightIncluded === "no" ? "без перелёта" : ""
  ]
    .filter(Boolean)
    .join(" · ");
  const sub = [
    o.room,
    [adultsLabel(o), childrenLabel(o).replace(/ребён(ок|ка)|детей/, "реб.")].filter(Boolean).join(" + ")
  ]
    .filter(Boolean)
    .join(" · ");
  const thumb = image
    ? `<img class="thumb" src="${esc(image)}" alt="">`
    : `<button type="button" class="thumb-missing" data-photo="${i}" title="Нет фото: добавьте ссылку на картинку">+ фото</button>`;
  return `<article class="offer${open ? " expanded" : ""}" data-index="${i}">
  <div class="offer-row">
    <span class="drag-handle" draggable="true" data-drag="${i}" title="Перетащите, чтобы изменить порядок" aria-hidden="true">⋮⋮</span>
    ${thumb}
    <div class="offer-main">
      <div class="offer-title">${esc(o.hotel || "Отель")}</div>
      <div class="offer-meta">${esc(meta || "Даты не указаны")}</div>
      <div class="offer-sub">${esc(sub)}</div>
    </div>
    <div class="offer-price">${priceBlock(o)}<small>${esc(sourceName(o))}</small></div>
    <button type="button" class="icon-button toggle" data-toggle="${i}" aria-expanded="${open}" aria-label="${open ? "Свернуть" : "Подробнее и изменить"}">${open ? "▴" : "▾"}</button>
    <button type="button" class="icon-button remove" data-remove="${i}" aria-label="Убрать из подборки">✕</button>
  </div>
  ${open ? editMarkup(o, i, total) : ""}
</article>`;
}
function amount(o) {
  return offerSortPrice(o);
}
async function render() {
  const listScrollTop = main.scrollTop;
  const {
    offers = [],
    collectionTitle = "Моя подборка",
    offerSortMode = ""
  } = await chrome.storage.local.get({ offers: [], collectionTitle: "Моя подборка", offerSortMode: "" });
  if (document.activeElement !== titleInput) titleInput.value = collectionTitle;
  for (const chip of sortChips) chip.setAttribute("aria-pressed", String(chip.dataset.sort === offerSortMode));
  const n = offers.length;
  count.textContent = toursWord(n);
  const prices = offers.map(amount).filter((v) => v !== null);
  const currency = currencyLabel(offers[0]?.currency || offers[0]?.price);
  const fmt = (v) => formatPrice(String(v)) + (currency ? " " + currency : "");
  priceRange.textContent = !prices.length
    ? ""
    : prices.length === 1
      ? "· " + fmt(prices[0])
      : "· от " + fmt(Math.min(...prices)) + " до " + fmt(Math.max(...prices));
  empty.style.display = n ? "none" : "block";
  saveButton.disabled = !n;
  saveButton.textContent = n ? "Сохранить " + toursWord(n) + " для клиента" : "Сохранить для клиента";
  clearButton.disabled = !n;
  list.innerHTML = offers.map((o, i) => offerMarkup(o, i, n)).join("");
  main.scrollTop = listScrollTop;
}
const main = document.querySelector("main");
const saveButton = document.getElementById("save"),
  clearButton = document.getElementById("clear");

// Уведомление «… убран из подборки · Вернуть».
const toastEl = document.getElementById("toast"),
  toastText = document.getElementById("toastText"),
  toastUndo = document.getElementById("toastUndo");
let toastTimer = 0,
  undoAction = null;
function showToast(message, undo) {
  toastText.textContent = message;
  undoAction = undo;
  toastUndo.hidden = !undo;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 8000);
}
function hideToast() {
  toastEl.hidden = true;
  undoAction = null;
}
toastUndo.addEventListener("click", async () => {
  const action = undoAction;
  hideToast();
  if (action) await action();
  await render();
});

async function moveOffer(from, to) {
  const { offers = [] } = await chrome.storage.local.get({ offers: [] });
  if (from === to || from < 0 || to < 0 || from >= offers.length || to >= offers.length) return;
  const [item] = offers.splice(from, 1);
  offers.splice(to, 0, item);
  await chrome.storage.local.set({ offers, offerSortMode: "" });
  await render();
}
list.addEventListener("click", async (e) => {
  const target = e.target.closest("button");
  if (!target) return;
  const d = target.dataset;
  if (d.remove !== undefined) {
    const i = Number(d.remove);
    const { offers = [] } = await chrome.storage.local.get({ offers: [] });
    const [removed] = offers.splice(i, 1);
    if (!removed) return;
    await chrome.storage.local.set({ offers });
    await render();
    showToast((removed.hotel || "Тур") + " убран из подборки", async () => {
      const { offers: current = [] } = await chrome.storage.local.get({ offers: [] });
      current.splice(Math.min(i, current.length), 0, removed);
      await chrome.storage.local.set({ offers: current });
    });
    return;
  }
  if (d.toggle !== undefined || d.photo !== undefined) {
    const i = Number(d.toggle ?? d.photo);
    const { offers = [] } = await chrome.storage.local.get({ offers: [] });
    if (!offers[i]) return;
    const key = offerKey(offers[i], i);
    if (expanded.has(key) && d.photo === undefined) expanded.delete(key);
    else expanded.add(key);
    await render();
    if (d.photo !== undefined) {
      const card = list.querySelector(`.offer[data-index="${i}"]`);
      const more = card?.querySelector("details.more");
      if (more) more.open = true;
      card?.querySelector('[data-field="customImage"]')?.focus();
    }
    return;
  }
  if (d.move !== undefined) {
    const i = Number(d.index);
    await moveOffer(i, i + Number(d.move));
    list.querySelector(`.offer[data-index="${i + Number(d.move)}"] [data-move="${d.move}"]`)?.focus();
    return;
  }
  if (d.phrase !== undefined) {
    const i = Number(d.index);
    const { offers = [] } = await chrome.storage.local.get({ offers: [] });
    if (!offers[i]) return;
    const current = String(offers[i].comment || "").trim();
    offers[i].comment = current ? current.replace(/[.\s]*$/, "") + ". " + d.phrase + "." : d.phrase + ".";
    await chrome.storage.local.set({ offers });
    await render();
  }
});
// Перетаскивание за «⋮⋮».
let dragFrom = -1;
list.addEventListener("dragstart", (e) => {
  const handle = e.target.closest?.("[data-drag]");
  if (!handle) return;
  dragFrom = Number(handle.dataset.drag);
  const card = handle.closest(".offer");
  card.classList.add("dragging");
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", String(dragFrom));
  e.dataTransfer.setDragImage(card, 20, 20);
});
list.addEventListener("dragover", (e) => {
  if (dragFrom < 0) return;
  const card = e.target.closest(".offer");
  if (!card) return;
  e.preventDefault();
  for (const el of list.querySelectorAll(".drag-over")) if (el !== card) el.classList.remove("drag-over");
  card.classList.add("drag-over");
});
list.addEventListener("drop", async (e) => {
  const card = e.target.closest(".offer");
  if (dragFrom < 0 || !card) return;
  e.preventDefault();
  const to = Number(card.dataset.index),
    from = dragFrom;
  dragFrom = -1;
  await moveOffer(from, to);
});
list.addEventListener("dragend", () => {
  dragFrom = -1;
  for (const el of list.querySelectorAll(".dragging, .drag-over")) el.classList.remove("dragging", "drag-over");
});
function addDays(date, days) {
  const m = String(date || "").match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m || !days) return "";
  const dt = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]) + Number(days)));
  return (
    [dt.getUTCDate(), dt.getUTCMonth() + 1].map((v) => String(v).padStart(2, "0")).join(".") + "." + dt.getUTCFullYear()
  );
}
list.addEventListener("change", async (e) => {
  const key = e.target.dataset.field;
  if (!key) return;
  const i = Number(e.target.dataset.index),
    value = e.target.value.trim();
  e.target.setCustomValidity("");
  if ((key === "customImage" || key === "descriptionLink") && value && !/^https?:\/\//i.test(value)) {
    e.target.setCustomValidity("Введите ссылку, начинающуюся с http:// или https://");
    e.target.reportValidity();
    return;
  }
  if (
    key === "discountPercent" &&
    value !== "" &&
    (!Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 100)
  ) {
    e.target.setCustomValidity("Укажите скидку от 0 до 100%.");
    e.target.reportValidity();
    return;
  }
  if (key === "date" && value && !/^\d{2}\.\d{2}\.\d{4}$/.test(value)) {
    e.target.setCustomValidity("Дата в формате дд.мм.гггг, например 06.05.2027.");
    e.target.reportValidity();
    return;
  }
  if (key === "nights" && value && !/^\d{1,2}$/.test(value)) {
    e.target.setCustomValidity("Число ночей, например 7.");
    e.target.reportValidity();
    return;
  }
  const { offers = [] } = await chrome.storage.local.get({ offers: [] });
  const offer = offers[i];
  if (!offer) return;
  const oldKey = offerKey(offer, i);
  offer[key] = key === "discountPercent" ? (value === "" ? "0" : String(Number(value))) : value;
  if (key === "customImage") offer.image = value || offer.sourceImage || "";
  if ((key === "date" || key === "nights") && offer.date && offer.nights)
    offer.endDate = addDays(offer.date, offer.nights);
  if (expanded.has(oldKey)) {
    expanded.delete(oldKey);
    expanded.add(offerKey(offer, i));
  }
  await chrome.storage.local.set({ offers });
  await render();
});
for (const chip of sortChips)
  chip.addEventListener("click", async () => {
    const mode = chip.dataset.sort;
    const { offers = [] } = await chrome.storage.local.get({ offers: [] });
    if (mode) sortOffersInPlace(offers, mode);
    await chrome.storage.local.set({ offers, offerSortMode: mode });
    await render();
  });
titleInput.addEventListener("change", async () => {
  await chrome.storage.local.set({ collectionTitle: titleInput.value.trim() || "Моя подборка" });
});
clearButton.addEventListener("click", async () => {
  const snapshot = await chrome.storage.local.get({
    offers: [],
    serverCollectionId: null,
    collectionTitle: "Моя подборка"
  });
  if (!snapshot.offers.length) return;
  await chrome.storage.local.set({ offers: [], serverCollectionId: null, collectionTitle: "Моя подборка" });
  titleInput.value = "Моя подборка";
  expanded.clear();
  await render();
  showToast("Подборка очищена, " + toursWord(snapshot.offers.length) + " убрано", async () => {
    await chrome.storage.local.set(snapshot);
    titleInput.value = snapshot.collectionTitle;
  });
});

// ---------- Сохранение: один поиск по клиентам и подборкам ----------
async function syncCollection(clientId) {
  const { offers = [], serverCollectionId = null } = await chrome.storage.local.get({
    offers: [],
    serverCollectionId: null
  });
  const title = titleInput.value.trim() || "Моя подборка";
  if (!offers.length) throw new Error("Добавьте хотя бы одно предложение");
  const payload = { title, offers, clientId };
  const url = serverCollectionId
    ? `${API_BASE}/api/collections/${encodeURIComponent(serverCollectionId)}`
    : API_BASE + "/api/collections";
  const response = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Ошибка сервера");
  await chrome.storage.local.set({
    offers,
    collectionTitle: title,
    serverCollectionId: data.id || serverCollectionId,
    savedCollection: { title, offers: JSON.parse(JSON.stringify(offers)), clientId, savedAt: new Date().toISOString() }
  });
  const collectionId = data.id || serverCollectionId;
  if (!collectionId) throw new Error("Сервер не вернул ID сохранённой подборки");
  return { id: collectionId, url: data.url || `${API_BASE}/c/${collectionId}`, crm: data.crm || null };
}
function savedStatusText(crm) {
  if (crm?.dealCreated) return "Подборка сохранена, в CRM создана новая заявка.";
  if (crm?.dealId) return "Подборка сохранена и добавлена в открытую заявку клиента в CRM.";
  return "Подборка сохранена.";
}
const clientModal = document.getElementById("clientModal"),
  clientModalTitle = document.getElementById("clientModalTitle"),
  saveSearch = document.getElementById("saveSearch"),
  saveResults = document.getElementById("saveResults"),
  clientModalStatus = document.getElementById("clientModalStatus"),
  confirmSave = document.getElementById("confirmSave"),
  showCreateClient = document.getElementById("showCreateClient"),
  createClientForm = document.getElementById("popupCreateClientForm");
let clients = [],
  collections = [],
  choice = null; // {kind: "client"|"collection", id}
const initials = (name) =>
  String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || "?";
function collectionDate(c) {
  const d = new Date(c.updatedAt || c.createdAt || 0);
  return isNaN(d) ? "" : d.toLocaleDateString("ru-RU");
}
function matches(q, values) {
  return (
    !q ||
    values.some((v) =>
      String(v || "")
        .toLowerCase()
        .includes(q)
    )
  );
}
function renderSaveResults() {
  // Без поиска — по 2 последних клиента и подборки, с поиском — до 4 совпадений.
  const q = saveSearch.value.trim().toLowerCase(),
    limit = q ? 4 : 2;
  const foundClients = clients.filter((c) => matches(q, [c.name, c.phone, c.email])).slice(0, limit);
  const foundCollections = collections
    .filter((c) => matches(q, [c.title, c.client?.name, c.client?.phone, c.client?.email]))
    .slice(0, limit);
  if (choice && !(choice.kind === "client" ? foundClients : foundCollections).some((x) => x.id === choice.id))
    choice = null;
  const sel = (kind, id) => String(!!choice && choice.kind === kind && choice.id === id);
  let html = "";
  html += '<div class="save-section">Новая подборка для клиента</div>';
  html += foundClients.length
    ? foundClients
        .map(
          (c) =>
            `<button type="button" class="save-option" role="option" data-kind="client" data-id="${esc(c.id)}" aria-selected="${sel("client", c.id)}"><span class="avatar">${esc(initials(c.name))}</span><span class="body"><b>${esc(c.name || "Клиент без имени")}</b><small>${esc([c.phone, c.email].filter(Boolean).join(" · ") || "без контактов")}</small></span></button>`
        )
        .join("")
    : `<div class="save-empty">${clients.length ? "Клиент не найден. Создайте нового ниже." : "Клиентов пока нет."}</div>`;
  if (collections.length) {
    html += '<div class="save-section">Добавить в существующую подборку</div>';
    html += foundCollections.length
      ? foundCollections
          .map(
            (c) =>
              `<button type="button" class="save-option" role="option" data-kind="collection" data-id="${esc(c.id)}" aria-selected="${sel("collection", c.id)}"><span class="body"><b>${esc(c.title || "Подборка")}</b><small>${esc(c.client?.name || "Клиент без имени")} · ${esc(toursWord(Number(c.offerCount) || 0))} · ${esc(collectionDate(c))} · ${c.sent ? '<span class="sent">отправлена</span>' : "не отправлена"}</small></span><span class="tag">+ в конец</span></button>`
          )
          .join("")
      : '<div class="save-empty">Подборок с таким названием или клиентом нет.</div>';
  }
  saveResults.innerHTML = html;
  const q2 = saveSearch.value.trim();
  showCreateClient.textContent = q2 ? `+ Новый клиент «${q2}»` : "+ Новый клиент";
  updateConfirm();
}
function updateConfirm() {
  if (!choice) {
    confirmSave.disabled = true;
    confirmSave.textContent = "Выберите клиента или подборку";
    return;
  }
  confirmSave.disabled = false;
  if (choice.kind === "client") {
    const c = clients.find((x) => x.id === choice.id);
    confirmSave.textContent = "Сохранить для: " + (c?.name || "клиент без имени");
  } else {
    const c = collections.find((x) => x.id === choice.id);
    confirmSave.textContent = "Добавить в «" + (c?.title || "Подборка") + "»";
  }
}
saveResults.addEventListener("click", (e) => {
  const option = e.target.closest(".save-option");
  if (!option) return;
  choice = { kind: option.dataset.kind, id: option.dataset.id };
  for (const el of saveResults.querySelectorAll(".save-option"))
    el.setAttribute("aria-selected", String(el === option));
  clientModalStatus.textContent = "";
  updateConfirm();
});
saveSearch.addEventListener("input", renderSaveResults);
saveSearch.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !confirmSave.disabled) confirmSave.click();
});
async function openClientModal() {
  saveButton.disabled = true;
  saveStatus.textContent = "Загружаем клиентов…";
  clientModalStatus.textContent = "";
  try {
    const [clientsResponse, collectionsResponse] = await Promise.all([
      fetch(API_BASE + "/api/clients", { credentials: "include" }),
      fetch(API_BASE + "/api/collections", { credentials: "include" })
    ]);
    const clientsData = await clientsResponse.json();
    if (!clientsResponse.ok)
      throw Error(clientsData.error || "Не удалось загрузить клиентов. Войдите в личный кабинет.");
    clients = Array.isArray(clientsData) ? clientsData : [];
    const collectionsData = collectionsResponse.ok ? await collectionsResponse.json().catch(() => []) : [];
    collections = (Array.isArray(collectionsData) ? collectionsData : [])
      .filter((c) => !c.archivedAt)
      .sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
    // «Последние» клиенты: сначала те, с чьими подборками работали недавно, затем недавно созданные.
    const lastUsed = new Map();
    for (const c of collections) {
      const id = c.clientId || c.client?.id;
      if (id && !lastUsed.has(id)) lastUsed.set(id, c.updatedAt || c.createdAt || "");
    }
    const recency = (c) => String(lastUsed.get(c.id) || c.createdAt || "");
    clients = clients
      .map((c, i) => ({ c, i }))
      .sort((a, b) => recency(b.c).localeCompare(recency(a.c)) || a.i - b.i)
      .map((x) => x.c);
    const { savedCollection, offers = [] } = await chrome.storage.local.get({ savedCollection: null, offers: [] });
    choice =
      savedCollection?.clientId && clients.some((c) => c.id === savedCollection.clientId)
        ? { kind: "client", id: savedCollection.clientId }
        : null;
    clientModalTitle.textContent = "Кому сохранить " + toursWord(offers.length) + "?";
    saveSearch.value = "";
    createClientForm.hidden = true;
    showCreateClient.hidden = false;
    renderSaveResults();
    clientModal.hidden = false;
    saveSearch.focus();
    saveStatus.textContent = "Выберите клиента или подборку.";
  } catch (e) {
    saveStatus.textContent = "Не удалось открыть выбор клиента: " + e.message;
  } finally {
    saveButton.disabled = false;
  }
}
showCreateClient.addEventListener("click", () => {
  const q = saveSearch.value.trim();
  createClientForm.reset();
  if (q) {
    const name = /@/.test(q) ? "email" : /^[+\d][\d\s()-]{5,}$/.test(q) ? "phone" : "name";
    createClientForm.elements[name].value = q;
  }
  window.TBPhoneMask?.refresh(createClientForm, { preserveLegacy: false });
  createClientForm.hidden = false;
  showCreateClient.hidden = true;
  createClientForm.elements.name.focus();
});
document.getElementById("cancelPopupCreateClient").addEventListener("click", () => {
  createClientForm.reset();
  createClientForm.hidden = true;
  showCreateClient.hidden = false;
  clientModalStatus.textContent = "";
});
createClientForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(createClientForm),
    payload = { name: f.get("name"), phone: f.get("phone"), email: f.get("email") };
  if (!Object.values(payload).some((v) => String(v || "").trim())) {
    clientModalStatus.textContent = "Заполните хотя бы одно поле: имя, телефон или Email.";
    return;
  }
  clientModalStatus.textContent = "Создаём клиента…";
  try {
    const r = await fetch(API_BASE + "/api/clients", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }),
      d = await r.json();
    if (!r.ok) throw Error(d.error || "Не удалось создать клиента");
    clients.unshift(d);
    choice = { kind: "client", id: d.id };
    saveSearch.value = "";
    createClientForm.reset();
    createClientForm.hidden = true;
    showCreateClient.hidden = false;
    renderSaveResults();
    clientModalStatus.textContent = "Клиент создан и выбран.";
  } catch (err) {
    clientModalStatus.textContent = "Ошибка: " + err.message;
  }
});
document.getElementById("cancelClientModal").addEventListener("click", () => {
  clientModal.hidden = true;
  saveStatus.textContent = "Сохранение отменено.";
});
clientModal.addEventListener("click", (e) => {
  if (e.target === clientModal) clientModal.hidden = true;
});
async function finishSave(text, collectionId) {
  clientModal.hidden = true;
  expanded.clear();
  await chrome.storage.local.set({ offers: [], serverCollectionId: null, collectionTitle: "Моя подборка" });
  titleInput.value = "Моя подборка";
  saveStatus.textContent = text + " Открываем подборку…";
  await chrome.storage.local.set({ lastSaveNotice: { text, at: Date.now() } });
  await render();
  try {
    await chrome.tabs.create({ url: `${API_BASE}/c/${encodeURIComponent(collectionId)}` });
  } catch (tabError) {
    saveStatus.textContent = text + " Подборка не открылась, откройте её из веб-кабинета.";
  }
}
async function saveForClient(clientId) {
  clientModalStatus.textContent = "Сохраняем подборку…";
  const result = await syncCollection(clientId);
  await finishSave(savedStatusText(result.crm), result.id);
}
// Туры дописываются в конец выбранной подборки на сервере; название, клиент и шаблон
// подборки не меняются, повторы сервер пропускает.
async function addToCollection(collectionId) {
  const { offers = [] } = await chrome.storage.local.get({ offers: [] });
  if (!offers.length) throw Error("Добавьте хотя бы одно предложение.");
  clientModalStatus.textContent = "Добавляем туры…";
  const r = await fetch(`${API_BASE}/api/collections/${encodeURIComponent(collectionId)}/offers`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offers })
    }),
    data = await r.json();
  if (!r.ok) throw Error(data.error || "Ошибка сервера");
  const title = "«" + (data.title || "Подборка") + "»",
    added = Number(data.added) || 0,
    skipped = Number(data.skipped) || 0,
    total = Number(data.total) || 0;
  const text = added
    ? `В ${title} ${plural(added, "добавлен", "добавлено", "добавлено")} ${toursWord(added)}, теперь их ${total}.` +
      (skipped ? ` Уже были в подборке: ${skipped}.` : "")
    : `Все туры уже есть в ${title}, ничего не добавлено.`;
  await finishSave(text, data.id || collectionId);
}
confirmSave.addEventListener("click", async () => {
  if (!choice) return;
  confirmSave.disabled = true;
  saveButton.disabled = true;
  try {
    if (choice.kind === "client") await saveForClient(choice.id);
    else await addToCollection(choice.id);
  } catch (e) {
    clientModalStatus.textContent =
      (choice?.kind === "collection" ? "Не удалось добавить туры: " : "Не удалось сохранить подборку: ") + e.message;
  } finally {
    updateConfirm();
    saveButton.disabled = false;
  }
});
saveButton.addEventListener("click", openClientModal);

// ---------- Вход и кабинет ----------
document.getElementById("cabinet").addEventListener("click", () => {
  if (isAuthenticated) {
    chrome.tabs.create({ url: API_BASE + "/cabinet" });
    return;
  }
  const modal = document.getElementById("loginModal");
  const status = document.getElementById("loginStatus");
  if (status) status.textContent = "";
  if (modal) modal.hidden = false;
  document.getElementById("loginUsername")?.focus();
});
const loginModal = document.getElementById("loginModal");
const loginForm = document.getElementById("loginForm");
document.getElementById("recoverPasswordLink")?.addEventListener("click", (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: API_BASE + "/password-recovery" });
});
document.getElementById("cancelLogin")?.addEventListener("click", () => {
  loginModal.hidden = true;
  loginForm?.reset();
});
loginModal?.addEventListener("click", (e) => {
  if (e.target === loginModal) loginModal.hidden = true;
});
loginForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const submit = loginForm.querySelector('button[type="submit"]');
  const status = document.getElementById("loginStatus");
  const username = loginForm.elements.username.value.trim();
  const password = loginForm.elements.password.value;
  if (!username || !password) {
    status.textContent = "Введите логин и пароль.";
    return;
  }
  submit.disabled = true;
  submit.textContent = "Входим…";
  status.textContent = "";
  try {
    const response = await fetch(API_BASE + "/api/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Не удалось выполнить вход.");
    loginModal.hidden = true;
    loginForm.reset();
    await loadOrganizationBrand();
  } catch (error) {
    status.textContent = error.message || "Ошибка авторизации.";
  } finally {
    submit.disabled = false;
    submit.textContent = "Войти";
  }
});

// При каждом открытии popup заново читаем локальный черновик, чтобы предложения
// не оставались невидимыми до следующего изменения.
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes.offers)
    render().catch((err) => {
      saveStatus.textContent = "Не удалось показать предложения: " + (err?.message || err);
    });
});
loadOrganizationBrand();
// Popup закрывается, когда открывается вкладка подборки, поэтому итог сохранения
// показываем ещё раз при следующем открытии (в течение 10 минут, один раз).
chrome.storage.local
  .get({ lastSaveNotice: null })
  .then(({ lastSaveNotice }) => {
    if (!lastSaveNotice) return;
    chrome.storage.local.remove("lastSaveNotice");
    if (Date.now() - Number(lastSaveNotice.at || 0) < 10 * 60 * 1000 && lastSaveNotice.text)
      saveStatus.textContent = lastSaveNotice.text;
  })
  .catch(() => {});
render().catch((err) => {
  saveStatus.textContent = "Не удалось загрузить предложения: " + (err?.message || err);
  console.error("[TourBoard] popup render failed", err);
});
