const list = document.getElementById("list"),
  empty = document.getElementById("empty"),
  count = document.getElementById("count");
const titleInput = document.getElementById("collectionTitle"),
  saveStatus = document.getElementById("saveStatus"),
  sortSelect = document.getElementById("offerSort");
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
      cabinetButton.textContent = isAuthenticated ? "В личный кабинет" : "Войти";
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
const editable = [
  ["price", "Стоимость"],
  ["discountPercent", "Скидка, %"],
  ["currency", "Валюта (код: RUB, USD, EUR…)"],
  ["tariff", "Тариф"],
  ["room", "Номер"],
  ["meal", "Питание"],
  ["departureCity", "Город вылета"],
  ["flightIncluded", "Перелёт"],
  ["description", "Описание"],
  ["descriptionLink", "Ссылка на описание"]
];
async function render() {
  const expandedDetails = [...list.querySelectorAll("details.edit-offer-fields")].map((details) => details.open);
  const listScrollTop = list.scrollTop,
    windowScrollY = window.scrollY;
  const {
    offers = [],
    collectionTitle = "Моя подборка",
    offerSortMode = ""
  } = await chrome.storage.local.get({ offers: [], collectionTitle: "Моя подборка", offerSortMode: "" });
  if (document.activeElement !== titleInput) titleInput.value = collectionTitle;
  if (sortSelect && document.activeElement !== sortSelect) sortSelect.value = offerSortMode;
  const n = offers.length,
    mod10 = n % 10,
    mod100 = n % 100;
  const noun =
    mod10 === 1 && mod100 !== 11
      ? "объект"
      : mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)
        ? "объекта"
        : "объектов";
  count.textContent = n + " " + noun + " в подборке";
  empty.style.display = offers.length ? "none" : "block";
  list.innerHTML = offers
    .map(
      (o, i) => `<article class="offer" data-index="${i}">
 <div class="offer-head"><h3>${esc(o.hotel || "Отель")}</h3><div class="card-tools"><button class="move" data-move="-1" data-index="${i}" ${i === 0 ? "disabled" : ""} title="Выше">↑</button><button class="move" data-move="1" data-index="${i}" ${i === offers.length - 1 ? "disabled" : ""} title="Ниже">↓</button><button class="remove" data-remove="${i}" title="Удалить">✕</button></div></div>
 <div class="offer-data">
 <p class="trip-meta"><b>Дата:</b> ${esc(o.date || "—")} · <b>Ночей:</b> ${esc(o.nights || "—")} · <b>Туристы:</b> ${esc(o.adults || "—")} взрослых${childrenLabel(o) ? `, ${esc(childrenLabel(o))}` : ""}</p>
 <p><b>Стоимость:</b> ${formatOfferPriceMarkup(o)}</p>
 <p><b>Тариф:</b> ${esc(o.tariff || "—")}</p><p><b>Номер:</b> ${esc(o.room || "—")}</p><p><b>Питание:</b> ${esc(o.meal || "—")}</p>${o.departureCity ? `<p><b>Город вылета:</b> ${esc(o.departureCity)}</p>` : ""}<p><b>Перелёт:</b> ${o.flightIncluded === "yes" ? "С перелётом" : o.flightIncluded === "no" ? "Без перелёта" : "Не указано"}</p>

 ${o.comment ? `<p><b>Комментарий:</b> ${esc(o.comment)}</p>` : ""}
 ${o.cancellation ? `<p><b>Условия:</b> ${esc(o.cancellation)}</p>` : ""}
 </div>
 <label class="edit-label">Комментарий для клиента:<textarea class="edit-field client-comment" data-field="comment" data-index="${i}" rows="3" placeholder="Комментарий для клиента">${esc(o.comment || "")}</textarea></label>
 <details class="edit-offer-fields"><summary>Редактировать данные</summary>
 ${editable.map(([key, label]) => (key === "discountPercent" ? `<label class="edit-label">${label}:<input class="edit-field" type="number" min="0" max="100" step="1" data-field="${key}" data-index="${i}" value="${esc(o[key] ?? "0")}" placeholder="0"></label>` : key === "flightIncluded" ? `<label class="edit-label">${label}:<select class="edit-field" data-field="${key}" data-index="${i}"><option value="" ${!o[key] ? "selected" : ""}>Не указано</option><option value="yes" ${o[key] === "yes" ? "selected" : ""}>С перелётом</option><option value="no" ${o[key] === "no" ? "selected" : ""}>Без перелёта</option></select></label>` : `<label class="edit-label">${label}:<input class="edit-field" ${key === "descriptionLink" ? 'type="url"' : ""} data-field="${key}" data-index="${i}" value="${esc(o[key] || "")}" placeholder="${key === "descriptionLink" ? "https://..." : label}"></label>`)).join("")}
 <label class="edit-label">Своё фото отеля (URL картинки):<input class="edit-field" type="url" data-field="customImage" data-index="${i}" value="${esc(o.customImage || "")}" placeholder="https://example.com/hotel.jpg"></label>
 </details>
 ${o.cancellation ? `<p class="conditions"><b>Условия:</b> ${esc(o.cancellation)}</p>` : ""}
 </article>`
    )
    .join("");
  list.querySelectorAll("details.edit-offer-fields").forEach((details, index) => {
    details.open = expandedDetails[index] ?? false;
  });
  list.scrollTop = listScrollTop;
  window.scrollTo(0, windowScrollY);
}
function animateOfferSwap(fromPositions) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  requestAnimationFrame(() => {
    for (const [index, fromTop] of fromPositions) {
      const card = list.querySelector(`.offer[data-index="${index}"]`);
      if (!card) continue;
      const delta = fromTop - card.getBoundingClientRect().top;
      if (Math.abs(delta) < 1) continue;
      card.animate([{ transform: `translateY(${delta}px) scale(.985)` }, { transform: "translateY(0) scale(1)" }], {
        duration: 420,
        easing: "cubic-bezier(.2,.8,.2,1)"
      });
    }
  });
}
list.addEventListener("click", async (e) => {
  const remove = e.target.dataset.remove,
    move = e.target.dataset.move;
  const { offers = [] } = await chrome.storage.local.get({ offers: [] });
  if (remove !== undefined) {
    offers.splice(Number(remove), 1);
    await chrome.storage.local.set({ offers });
    render();
    return;
  }
  if (move !== undefined) {
    const i = Number(e.target.dataset.index),
      j = i + Number(move);
    if (j < 0 || j >= offers.length) return;
    const first = list.querySelector(`.offer[data-index="${i}"]`);
    const second = list.querySelector(`.offer[data-index="${j}"]`);
    const firstTop = first?.getBoundingClientRect().top;
    const secondTop = second?.getBoundingClientRect().top;
    [offers[i], offers[j]] = [offers[j], offers[i]];
    await chrome.storage.local.set({ offers });
    await render();
    const positions = new Map();
    if (secondTop !== undefined) positions.set(i, secondTop);
    if (firstTop !== undefined) positions.set(j, firstTop);
    animateOfferSwap(positions);
  }
});
list.addEventListener("change", async (e) => {
  const key = e.target.dataset.field;
  if (!key) return;
  const i = Number(e.target.dataset.index),
    value = e.target.value.trim();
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
  e.target.setCustomValidity("");
  const { offers = [] } = await chrome.storage.local.get({ offers: [] });
  if (!offers[i]) return;
  offers[i][key] = key === "discountPercent" ? (value === "" ? "0" : String(Number(value))) : value;
  if (key === "customImage") offers[i].image = value || offers[i].sourceImage || "";
  await chrome.storage.local.set({ offers });
  render();
});
sortSelect?.addEventListener("change", async () => {
  const mode = sortSelect.value;
  const { offers = [] } = await chrome.storage.local.get({ offers: [] });
  sortOffersInPlace(offers, mode);
  await chrome.storage.local.set({ offers, offerSortMode: mode });
  await render();
});
titleInput.addEventListener("change", async () => {
  await chrome.storage.local.set({ collectionTitle: titleInput.value.trim() || "Моя подборка" });
});
document.getElementById("clear").addEventListener("click", async () => {
  if (
    !confirm("Начать новую подборку? Текущие предложения будут очищены. Уже сохранённая подборка в кабинете останется.")
  )
    return;
  await chrome.storage.local.set({ offers: [], serverCollectionId: null, collectionTitle: "Моя подборка" });
  titleInput.value = "Моя подборка";
  saveStatus.textContent = "Новая подборка";
  render();
});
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
const saveButton = document.getElementById("save");
const clientModal = document.getElementById("clientModal"),
  clientSelect = document.getElementById("saveClientSelect"),
  clientModalStatus = document.getElementById("clientModalStatus"),
  confirmSave = document.getElementById("confirmSaveCollection"),
  createClientForm = document.getElementById("popupCreateClientForm");
async function openClientModal() {
  saveButton.disabled = true;
  saveStatus.textContent = "Загружаем клиентов…";
  clientModalStatus.textContent = "";
  try {
    const r = await fetch(API_BASE + "/api/clients", { credentials: "include" }),
      data = await r.json();
    if (!r.ok) throw Error(data.error || "Не удалось загрузить клиентов. Войдите в личный кабинет.");
    clientSelect.innerHTML =
      '<option value="">Выберите клиента…</option>' +
      data
        .map(
          (c) =>
            `<option value="${esc(c.id)}">${esc(c.name || "Клиент без имени")}${c.phone ? " · " + esc(c.phone) : ""}${c.email ? " · " + esc(c.email) : ""}</option>`
        )
        .join("");
    const { savedCollection } = await chrome.storage.local.get({ savedCollection: null });
    if (savedCollection?.clientId) clientSelect.value = savedCollection.clientId;
    confirmSave.disabled = !clientSelect.value;
    setSaveMode(false);
    clientModal.hidden = false;
    saveStatus.textContent = "Выберите клиента или подборку.";
  } catch (e) {
    saveStatus.textContent = "Не удалось открыть выбор клиента: " + e.message;
  } finally {
    saveButton.disabled = false;
  }
}
clientSelect.addEventListener("change", () => (confirmSave.disabled = !clientSelect.value));
document.getElementById("showCreateClient").addEventListener("click", () => {
  createClientForm.hidden = false;
  createClientForm.elements.name.focus();
});
document.getElementById("cancelPopupCreateClient").addEventListener("click", () => {
  createClientForm.reset();
  createClientForm.hidden = true;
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
    const option = document.createElement("option");
    option.value = d.id;
    option.textContent = [d.name || "Клиент без имени", d.phone, d.email].filter(Boolean).join(" · ");
    clientSelect.append(option);
    clientSelect.value = d.id;
    confirmSave.disabled = false;
    createClientForm.reset();
    createClientForm.hidden = true;
    clientModalStatus.textContent = "Клиент создан и выбран.";
  } catch (err) {
    clientModalStatus.textContent = "Ошибка: " + err.message;
  }
});
document.getElementById("cancelClientModal").addEventListener("click", () => {
  clientModal.hidden = true;
  saveStatus.textContent = "Сохранение отменено.";
});
confirmSave.addEventListener("click", async () => {
  if (!clientSelect.value) {
    clientModalStatus.textContent = "Выберите клиента.";
    return;
  }
  confirmSave.disabled = true;
  saveButton.disabled = true;
  clientModalStatus.textContent = "Сохраняем подборку…";
  try {
    const result = await syncCollection(clientSelect.value);
    clientModal.hidden = true;
    await chrome.storage.local.set({ offers: [], serverCollectionId: null, collectionTitle: "Моя подборка" });
    titleInput.value = "Моя подборка";
    const savedText = savedStatusText(result.crm);
    saveStatus.textContent = savedText + " Открываем подборку…";
    await chrome.storage.local.set({ lastSaveNotice: { text: savedText, at: Date.now() } });
    await render();
    try {
      await chrome.tabs.create({ url: `${API_BASE}/c/${encodeURIComponent(result.id)}` });
    } catch (tabError) {
      saveStatus.textContent = savedText + " Редактор не открылся, откройте подборку из веб-кабинета.";
    }
  } catch (e) {
    clientModalStatus.textContent = "Не удалось сохранить подборку: " + e.message;
  } finally {
    confirmSave.disabled = !clientSelect.value;
    saveButton.disabled = false;
  }
});
// «Добавить в существующую»: туры дописываются в конец выбранной подборки на сервере,
// название, клиент и шаблон подборки не меняются, повторы сервер пропускает.
const modeNew = document.getElementById("modeNewCollection"),
  modeExisting = document.getElementById("modeExistingCollection"),
  newSection = document.getElementById("newCollectionSection"),
  existingSection = document.getElementById("existingCollectionSection"),
  collectionSearch = document.getElementById("collectionSearch"),
  collectionList = document.getElementById("collectionList"),
  confirmAdd = document.getElementById("confirmAddToCollection");
let existingCollections = null,
  chosenCollectionId = "";
function plural(n, one, few, many) {
  const a = Math.abs(n) % 100,
    b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}
const toursWord = (n) => n + " " + plural(n, "тур", "тура", "туров");
function setSaveMode(existing) {
  modeNew.classList.toggle("active", !existing);
  modeExisting.classList.toggle("active", existing);
  modeNew.setAttribute("aria-selected", String(!existing));
  modeExisting.setAttribute("aria-selected", String(existing));
  newSection.hidden = existing;
  existingSection.hidden = !existing;
  clientModalStatus.textContent = "";
  if (existing) loadExistingCollections();
}
async function loadExistingCollections() {
  if (existingCollections) return renderCollectionList();
  collectionList.innerHTML = '<div class="collection-list-empty">Загружаем подборки…</div>';
  try {
    const r = await fetch(API_BASE + "/api/collections", { credentials: "include" }),
      data = await r.json();
    if (!r.ok) throw Error(data.error || "Не удалось загрузить подборки. Войдите в личный кабинет.");
    existingCollections = (Array.isArray(data) ? data : []).filter((c) => !c.archivedAt);
    renderCollectionList();
    collectionSearch.focus();
  } catch (e) {
    collectionList.innerHTML = '<div class="collection-list-empty">' + esc(e.message) + "</div>";
  }
}
function collectionDate(c) {
  const d = new Date(c.updatedAt || c.createdAt || 0);
  return isNaN(d) ? "" : d.toLocaleDateString("ru-RU");
}
function renderCollectionList() {
  const q = collectionSearch.value.trim().toLowerCase(),
    items = existingCollections.filter(
      (c) =>
        !q ||
        [c.title, c.client?.name, c.client?.phone, c.client?.email].some((v) =>
          String(v || "")
            .toLowerCase()
            .includes(q)
        )
    );
  if (!items.some((c) => c.id === chosenCollectionId)) chosenCollectionId = "";
  confirmAdd.disabled = !chosenCollectionId;
  if (!items.length) {
    collectionList.innerHTML =
      '<div class="collection-list-empty">' +
      (existingCollections.length ? "Ничего не нашлось." : "Сохранённых подборок пока нет.") +
      "</div>";
    return;
  }
  collectionList.innerHTML = items
    .slice(0, 100)
    .map(
      (c) =>
        `<button type="button" class="collection-option" role="option" data-id="${esc(c.id)}" aria-selected="${c.id === chosenCollectionId}"><b>${esc(c.title || "Подборка")}</b><small>${esc(c.client?.name || "Клиент без имени")} · ${esc(collectionDate(c))} · ${esc(toursWord(Number(c.offerCount) || 0))} · ${c.sent ? '<span class="sent">отправлена</span>' : "не отправлена"}</small></button>`
    )
    .join("");
}
modeNew.addEventListener("click", () => setSaveMode(false));
modeExisting.addEventListener("click", () => setSaveMode(true));
collectionSearch.addEventListener("input", renderCollectionList);
collectionList.addEventListener("click", (e) => {
  const option = e.target.closest(".collection-option");
  if (!option) return;
  chosenCollectionId = option.dataset.id;
  for (const el of collectionList.querySelectorAll(".collection-option"))
    el.setAttribute("aria-selected", String(el === option));
  confirmAdd.disabled = false;
});
confirmAdd.addEventListener("click", async () => {
  if (!chosenCollectionId) {
    clientModalStatus.textContent = "Выберите подборку.";
    return;
  }
  const { offers = [] } = await chrome.storage.local.get({ offers: [] });
  if (!offers.length) {
    clientModalStatus.textContent = "Добавьте хотя бы одно предложение.";
    return;
  }
  confirmAdd.disabled = true;
  saveButton.disabled = true;
  clientModalStatus.textContent = "Добавляем туры…";
  try {
    const r = await fetch(`${API_BASE}/api/collections/${encodeURIComponent(chosenCollectionId)}/offers`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offers })
      }),
      data = await r.json();
    if (!r.ok) throw Error(data.error || "Ошибка сервера");
    clientModal.hidden = true;
    existingCollections = null;
    await chrome.storage.local.set({ offers: [], serverCollectionId: null, collectionTitle: "Моя подборка" });
    titleInput.value = "Моя подборка";
    const title = "«" + (data.title || "Подборка") + "»",
      added = Number(data.added) || 0,
      skipped = Number(data.skipped) || 0,
      total = Number(data.total) || 0;
    const text = added
      ? `В ${title} ${plural(added, "добавлен", "добавлено", "добавлено")} ${toursWord(added)}, теперь их ${total}.` +
        (skipped ? ` Уже были в подборке: ${skipped}.` : "")
      : `Все туры уже есть в ${title}, ничего не добавлено.`;
    saveStatus.textContent = text + " Открываем подборку…";
    await chrome.storage.local.set({ lastSaveNotice: { text, at: Date.now() } });
    await render();
    try {
      await chrome.tabs.create({ url: data.url || `${API_BASE}/c/${encodeURIComponent(chosenCollectionId)}` });
    } catch (tabError) {
      saveStatus.textContent = text + " Подборка не открылась, откройте её из веб-кабинета.";
    }
  } catch (e) {
    clientModalStatus.textContent = "Не удалось добавить туры: " + e.message;
  } finally {
    confirmAdd.disabled = !chosenCollectionId;
    saveButton.disabled = false;
  }
});
saveButton.addEventListener("click", openClientModal);
// Быстрый переход в веб-кабинет в новой вкладке Chrome.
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
