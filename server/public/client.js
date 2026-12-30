const id = location.pathname.split("/").filter(Boolean).pop();
const trackingToken = new URLSearchParams(location.search).get("tb") || "";
const app = document.getElementById("app");
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );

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
  const ages = Array.isArray(o.childAges) ? o.childAges.filter(Boolean) : [];
  let ageText = "";
  if (ages.length === 1) ageText = ages[0];
  else if (ages.length > 1) {
    const last = ages[ages.length - 1].match(/^(\d+)\s*(.*)$/);
    const unit = last?.[2] || "лет";
    const numbers = ages.map((age) => age.match(/^(\d+)/)?.[1]).filter(Boolean);
    if (numbers.length === ages.length) {
      const joined =
        numbers.length === 2
          ? numbers.join(" и ")
          : numbers.slice(0, -1).join(", ") + " и " + numbers[numbers.length - 1];
      ageText = joined + " " + unit;
    } else
      ageText = ages.length === 2 ? ages.join(" и ") : ages.slice(0, -1).join(", ") + " и " + ages[ages.length - 1];
  }
  return `${n} ${word}${ageText ? " (" + ageText + ")" : ""}`;
}
const value = (s, fallback = "") => String(s ?? fallback).trim();
function formatOfferPrice(o) {
  const raw = value(o?.price, "Цена уточняется"),
    currency = String(o?.currency || "")
      .trim()
      .toUpperCase();
  const adjusted = discountedPriceText(raw, discountPercent(o));
  if (!currency || /₽|руб(?:лей|ля|ль)?\.?|[$€₸₺₾֏]|\b(?:RUB|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH)\b/i.test(adjusted))
    return adjusted;
  const labels = {
    RUB: "₽",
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
  return adjusted + " " + (labels[currency] || currency);
}
function discountPercent(o) {
  const value = Number(o?.discountPercent || 0);
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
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
    '<span class="tb-discount-price" style="display:inline-flex;align-items:baseline;gap:7px;flex-wrap:wrap"><s style="color:#85818c;font-size:.82em;font-weight:400;text-decoration:line-through">' +
    esc(original) +
    '</s><strong style="font-weight:750;color:#b3261e">' +
    esc(current) +
    '</strong><span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#fce8e6;color:#b3261e;font-size:.72em;font-weight:700;white-space:nowrap">−' +
    percent +
    "%</span></span>"
  );
}
function objectDescriptionUrl(o) {
  const specified = value(o.descriptionLink);
  if (/^https?:\/\//i.test(specified)) return specified;
  return "https://www.google.com/search?q=" + encodeURIComponent(value(o.hotel, "Отель"));
}
function objectTitleLink(o, hotel) {
  return `<a class="client-object-link" href="${esc(objectDescriptionUrl(o))}" target="_blank" rel="noopener">${esc(hotel)}</a>`;
}
function chips(o) {
  const items = [];
  if (o.date) items.push(`<span class="client-chip">${esc(o.date)}</span>`);
  if (o.nights) items.push(`<span class="client-chip"><b>${esc(o.nights)} ночей</b></span>`);
  if (o.adults)
    items.push(
      `<span class="client-chip">${esc(o.adults)} взрослых${childrenLabel(o) ? ` · ${esc(childrenLabel(o))}` : ""}</span>`
    );
  if (o.departureCity) items.push(`<span class="client-chip">Город вылета: ${esc(o.departureCity)}</span>`);
  if (o.meal) items.push(`<span class="client-chip">Питание: ${esc(o.meal)}</span>`);
  if (o.flightIncluded === "yes") items.push(`<span class="client-chip">С перелётом</span>`);
  if (o.flightIncluded === "no") items.push(`<span class="client-chip">Без перелёта</span>`);
  if (o.room) items.push(`<span class="client-chip">${esc(o.room)}</span>`);
  if (o.tariff) items.push(`<span class="client-chip">${esc(o.tariff)}</span>`);
  return items.length ? `<div class="client-chips">${items.join("")}</div>` : "";
}
let managerSettings = {
  name: "Корженевский Дмитрий",
  phone: "+7 978 550-03-00",
  email: "",
  telegram: "",
  whatsapp: "",
  max: "https://max.ru/u/f9LHodD0cOK8RdqaCnUtHKiJmyXJ0IAIXk5Vf3rNh9LRhvKIG94lDfi9ZBc",
  vk: "https://vk.com/bag_travels"
};
function primaryContact() {
  return (
    managerSettings.telegram ||
    managerSettings.whatsapp ||
    managerSettings.max ||
    managerSettings.vk ||
    (managerSettings.email ? `mailto:${managerSettings.email}` : "") ||
    (managerSettings.phone ? `tel:${managerSettings.phone.replace(/[^\+\d]/g, "")}` : "#")
  );
}
function socialIcon(key) {
  const files = { telegram: "telegram.png", vk: "vk.png", whatsapp: "whatsapp.png", max: "max.png" };
  return `<img class="client-social-icon" src="/icons/${files[key]}" alt="" aria-hidden="true">`;
}
function managerContactLinks() {
  const entries = [
    ["telegram", "Telegram"],
    ["whatsapp", "WhatsApp"],
    ["max", "MAX"],
    ["vk", "ВКонтакте"]
  ];
  const links = entries
    .filter(([key]) => /^https?:\/\//i.test(String(managerSettings[key] || "")))
    .map(
      ([key, label]) =>
        `<a class="client-social-link" href="${esc(managerSettings[key])}" target="_blank" rel="noopener">${socialIcon(key)}<span>${label}</span></a>`
    );
  return links.join("");
}

function updateSharedHeaderLogo(logo) {
  logo.onload = null;
  logo.onerror = () => {
    if (logo.dataset.fallback !== "1") {
      logo.dataset.fallback = "1";
      logo.src = "/logo/tourboard-logo.png";
      logo.alt = "TourBoard";
    } else logo.hidden = true;
  };
  logo.dataset.fallback = "";
  logo.src = managerSettings.logo || "/logo/tourboard-logo.png";
  logo.alt = managerSettings.logo ? managerSettings.companyName || "Логотип организации" : "TourBoard";
  logo.hidden = false;
}
function updateHeaderContacts() {
  const area = document.querySelector(".client-header-contacts");
  if (!area) return;
  const phone = managerSettings.phone || "",
    email = managerSettings.email || "";
  const phoneHref = phone.replace(/[^+\d]/g, "");
  area.innerHTML = `${phone ? `<a class="client-phone" href="tel:${esc(phoneHref)}">${esc(phone)}</a>` : ""}${email ? `<a href="mailto:${esc(email)}">${esc(email)}</a>` : ""}`;
  const name = document.getElementById("clientOrgName");
  if (name) name.textContent = managerSettings.companyName || "";
  const address = document.getElementById("clientOrgAddress");
  if (address) address.textContent = managerSettings.address || "";
  const website = document.getElementById("clientOrgWebsite");
  if (website) {
    website.href = managerSettings.website || "#";
    website.textContent = (managerSettings.website || "").replace(/^https?:\/\//, "");
    website.hidden = !managerSettings.website;
  }
}
function updateFooterSocialLinks(template) {
  [
    ["footerVk", "vk"],
    ["footerMax", "max"],
    ["footerTelegram", "telegram"],
    ["footerWhatsapp", "whatsapp"]
  ].forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (!el) return;
    const url = String(managerSettings[key] || "").trim();
    if (!/^https?:\/\//i.test(url)) {
      el.remove();
      return;
    }
    el.hidden = false;
    el.href = url;
    el.innerHTML = `${template === "premium" || template === "route" ? "" : socialIcon(key)}<span>${el.dataset.label || el.textContent.trim()}</span>`;
  });
}

function offerCard(o, i) {
  const image = value(o.customImage || o.image || o.sourceImage);
  const price = formatOfferPrice(o);
  const hotel = value(o.hotel, "Вариант размещения");
  const detail = o.comment
    ? `<div class="client-manager-note"><strong>Информация от менеджера</strong><div>${esc(o.comment)}</div></div>`
    : "";
  const description = value(o.description);
  const descriptionExcerpt = description.length > 360 ? description.slice(0, 357).trimEnd() + "…" : description;
  const descriptionMarkup = description
    ? `<p class="client-description client-description-limited" data-full="${esc(description)}">${esc(descriptionExcerpt)}</p>${description.length > 360 ? `<button type="button" class="client-description-toggle" aria-expanded="false">подробное описание</button>` : ""}`
    : "";
  const cancellation = o.cancellation
    ? `<div class="client-terms"><strong>Условия</strong><div>${esc(o.cancellation)}</div></div>`
    : "";
  const contactHref = primaryContact();
  return `<article class="client-offer">
  ${image ? `<div class="client-photo-wrap"><a class="client-object-link client-photo-link" href="${esc(objectDescriptionUrl(o))}" target="_blank" rel="noopener"><img class="client-photo" src="${esc(image)}" alt="${esc(hotel)}" loading="${i > 0 ? "lazy" : "eager"}" onerror="this.closest('.client-photo-wrap').classList.add('image-error');this.style.display='none'"></a><div class="client-photo-fallback">Фото отеля</div></div>` : '<div class="client-photo-wrap no-photo"><div class="client-photo-fallback">Фото отеля</div></div>'}
  <div class="client-offer-body">
   <div class="client-offer-title-row"><h2>${objectTitleLink(o, hotel)}</h2><span class="client-offer-mark" aria-hidden="true">✦</span></div>
   ${o.location ? `<div class="client-location">${esc(o.location)}</div>` : ""}
   ${chips(o)}
   ${descriptionMarkup}
   ${detail}
   ${cancellation}
   <div class="client-price-panel">
    <div class="client-price-block"><div class="client-price">${formatOfferPriceMarkup(o)}</div><div class="client-price-caption">${o.nights ? `за ${esc(o.nights)} ночей` : "Стоимость проживания"}${o.adults ? `, ${esc(o.adults)} взрослых` : ""}${childrenLabel(o) ? ` + ${esc(childrenLabel(o))}` : ""}${o.meal ? `, питание: ${esc(o.meal).toLowerCase()}` : ""}</div></div>
    <a class="client-cta" href="${contactHref}" target="_blank" rel="noopener">Забронировать</a>
   </div>
  </div>
 </article>`;
}

function travelOffer(o, i) {
  const image = value(o.customImage || o.image || o.sourceImage),
    hotel = value(o.hotel, "Вариант размещения"),
    description = value(o.description),
    price = formatOfferPrice(o);
  const descriptionExcerpt = description.length > 360 ? description.slice(0, 357).trimEnd() + "…" : description;
  const detail = o.comment
    ? '<section class="travel-manager-comment"><strong>Комментарий менеджера</strong><div>' +
      esc(o.comment) +
      "</div></section>"
    : "";
  const date = value(o.date),
    meal = value(o.meal),
    room = value(o.room),
    nights = value(o.nights);
  const nightCount = Number.parseInt(nights, 10),
    nightWord = nightCount === 1 ? "ночь" : nightCount >= 2 && nightCount <= 4 ? "ночи" : "ночей";
  const dates = date
    ? '<div class="travel-object-detail"><span>Даты</span><strong>' +
      esc(date) +
      (nights ? " на " + esc(nights) + " " + nightWord : "") +
      "</strong></div>"
    : "";
  const departureRow = o.departureCity
    ? '<div class="travel-object-detail"><span>Город вылета</span><strong>' + esc(o.departureCity) + "</strong></div>"
    : "";
  const flightRow =
    o.flightIncluded === "yes"
      ? '<div class="travel-object-detail"><span>Перелёт</span><strong>С перелётом</strong></div>'
      : o.flightIncluded === "no"
        ? '<div class="travel-object-detail"><span>Перелёт</span><strong>Без перелёта</strong></div>'
        : "";
  const cleanMeal = meal
    .replace(/\s*\binfo\b[\s\S]*$/i, "")
    .replace(/[\s|,;·-]+$/, "")
    .trim();
  const mealRow = cleanMeal
    ? '<div class="travel-object-detail"><span>Питание</span><strong>' + esc(cleanMeal) + "</strong></div>"
    : "";
  const roomRow = room
    ? '<div class="travel-object-detail"><span>Номер</span><strong>' + esc(room) + "</strong></div>"
    : "";
  const priceCaption =
    (nights ? "за " + esc(nights) + " ночей" : "Стоимость проживания") +
    (o.adults ? ", " + esc(o.adults) + " взрослых" : "") +
    (childrenLabel(o) ? " + " + esc(childrenLabel(o)) : "");
  return (
    '<article class="client-offer travel-object-card">' +
    (image
      ? '<div class="client-photo-wrap travel-object-photo"><a class="client-object-link client-photo-link" href="' +
        esc(objectDescriptionUrl(o)) +
        '" target="_blank" rel="noopener"><img class="client-photo" src="' +
        esc(image) +
        '" alt="' +
        esc(hotel) +
        '" loading="' +
        (i > 0 ? "lazy" : "eager") +
        "\" onerror=\"this.closest('.client-photo-wrap').classList.add('image-error');this.style.display='none'\"></a><div class=\"client-photo-fallback\">Фото отеля</div></div>"
      : '<div class="client-photo-wrap travel-object-photo no-photo"><div class="client-photo-fallback">Фото отеля</div></div>') +
    '<div class="client-offer-body travel-object-body"><div class="client-offer-title-row"><h2>' +
    objectTitleLink(o, hotel) +
    "</h2></div>" +
    (o.location ? '<div class="client-location">' + esc(o.location) + "</div>" : "") +
    (description
      ? '<p class="client-description travel-object-description' +
        (description.length > 360 ? " travel-description-expandable" : "") +
        '" data-full="' +
        esc(description) +
        '">' +
        esc(descriptionExcerpt) +
        "</p>" +
        (description.length > 360
          ? '<button type="button" class="client-description-toggle travel-description-toggle" aria-expanded="false">Подробнее</button>'
          : "")
      : "") +
    '<div class="travel-object-details">' +
    dates +
    departureRow +
    flightRow +
    mealRow +
    roomRow +
    "</div>" +
    '<div class="client-price-panel travel-object-price"><div class="client-price-block"><div class="client-price">' +
    formatOfferPriceMarkup(o) +
    '</div><div class="client-price-caption">' +
    priceCaption +
    '</div></div><a class="client-cta" href="' +
    primaryContact() +
    '" target="_blank" rel="noopener">Забронировать</a></div>' +
    detail +
    "</div></article>"
  );
}
function universalOffer(o, i) {
  const image = value(o.customImage || o.image || o.sourceImage),
    hotel = value(o.hotel, "Вариант размещения"),
    price = formatOfferPrice(o),
    locationText = value(o.location),
    description = value(o.description);
  const date = value(o.date),
    nights = value(o.nights),
    room = value(o.room),
    meal = value(o.meal),
    adults = value(o.adults),
    guests = [adults ? adults + " взрослых" : "", childrenLabel(o)].filter(Boolean).join(" + "),
    comment = value(o.comment),
    cancellation = value(o.cancellation);
  const fields = [
    ["Дата начала тура", date],
    ["Количество ночей", nights],
    ["Туристы", guests],
    ["Номер", room],
    ["Питание", meal],
    ["Город вылета", o.departureCity],
    ["Перелёт", o.flightIncluded === "yes" ? "Включён" : o.flightIncluded === "no" ? "Не включён" : ""],
    ["Тариф", o.tariff]
  ].filter(([, v]) => value(v));
  const rows = fields
    .map(
      ([label, v]) =>
        '<tr><td style="width:39%;padding:7px 8px 7px 0;border-bottom:1px solid #e3e8ef;color:#68788c;font:700 12px/1.4 Arial,Helvetica,sans-serif;vertical-align:top">' +
        esc(label) +
        '</td><td style="padding:7px 0;border-bottom:1px solid #e3e8ef;color:#263b59;font:400 13px/1.45 Arial,Helvetica,sans-serif;vertical-align:top;overflow-wrap:anywhere">' +
        esc(value(v)) +
        "</td></tr>"
    )
    .join("");
  const descriptionExcerpt =
    description.length > 360 ? Array.from(description).slice(0, 359).join("").trimEnd() + "…" : description;
  const descriptionHtml = description
    ? '<section class="universal-description-block"><div class="universal-section-label">Об объекте</div><div class="client-description universal-description" data-full="' +
      esc(description) +
      '">' +
      esc(descriptionExcerpt) +
      "</div>" +
      (description.length > 360
        ? '<button type="button" class="client-description-toggle universal-description-toggle" aria-expanded="false">Подробнее</button>'
        : "") +
      "</section>"
    : "";
  const commentHtml = comment
    ? '<section class="universal-comment"><div class="universal-section-label">Комментарий менеджера</div><div>' +
      esc(comment) +
      "</div></section>"
    : "";
  const termsHtml = cancellation
    ? '<section class="universal-terms"><strong>Условия:</strong> ' + esc(cancellation) + "</section>"
    : "";
  const photoPlaceholder = '<div class="universal-image-placeholder">Фотография объекта не добавлена</div>';
  const photoHtml = image
    ? '<a class="universal-image-link" href="' +
      esc(objectDescriptionUrl(o)) +
      '" target="_blank" rel="noopener"><img src="' +
      esc(image) +
      '" alt="' +
      esc(hotel) +
      '" loading="' +
      (i > 0 ? "lazy" : "eager") +
      "\" onerror=\"this.closest('.universal-image-cell').classList.add('image-error')\"></a>" +
      photoPlaceholder
    : photoPlaceholder;
  return (
    '<article class="client-offer universal-offer"><div class="universal-offer-inner">' +
    '<header class="universal-offer-heading"><h2>' +
    objectTitleLink(o, hotel) +
    "</h2>" +
    (locationText ? '<div class="client-location">' + esc(locationText) + "</div>" : "") +
    "</header>" +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="universal-layout" style="width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 18px"><tbody><tr>' +
    '<td class="universal-image-cell" width="42%" valign="top" style="width:42%;padding:0;vertical-align:top">' +
    photoHtml +
    "</td>" +
    '<td class="universal-gutter-cell" width="20" style="width:20px;min-width:20px;padding:0;font-size:0;line-height:0">&nbsp;</td>' +
    '<td class="universal-params-cell" valign="top" style="padding:0;vertical-align:top"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="universal-details" style="width:100%;border-collapse:collapse;table-layout:fixed">' +
    rows +
    "</table></td>" +
    "</tr></tbody></table>" +
    descriptionHtml +
    commentHtml +
    termsHtml +
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="universal-price-row" style="width:100%;border-collapse:collapse;margin:18px 0 0;border-top:1px solid #dce2e9"><tbody><tr>' +
    '<td class="universal-price-cell" width="58%" valign="middle" style="width:58%;padding:16px 10px 0 0;vertical-align:middle"><div class="universal-price" style="color:#14243b;font:30px/1.2 Georgia,serif">' +
    formatOfferPriceMarkup(o) +
    '</div><div class="universal-price-caption" style="margin-top:5px;color:#68788c;font:12px/1.4 Arial,Helvetica,sans-serif">Стоимость всего предложения</div></td>' +
    '<td class="universal-cta-cell" width="42%" align="right" valign="middle" style="width:42%;padding:16px 0 0;vertical-align:middle;text-align:right"><a class="client-cta universal-cta" href="' +
    esc(primaryContact()) +
    '" target="_blank" rel="noopener" style="display:inline-block;padding:13px 17px;background:#14243b;border-radius:6px;color:#fff;text-decoration:none;font:600 13px/1.3 Arial,Helvetica,sans-serif;text-align:center">Забронировать</a></td>' +
    "</tr></tbody></table></div></article>"
  );
}

function strictOffer(o, i) {
  const image = value(o.customImage || o.image || o.sourceImage),
    hotel = value(o.hotel, "Вариант размещения"),
    price = formatOfferPrice(o),
    description = value(o.description);
  const excerpt = description.length > 360 ? description.slice(0, 357).trimEnd() + "…" : description;
  const descriptionMarkup = description
    ? '<p class="client-description strict-description" data-full="' +
      esc(description) +
      '">' +
      esc(excerpt) +
      "</p>" +
      (description.length > 360
        ? '<button type="button" class="client-description-toggle" aria-expanded="false">подробное описание</button>'
        : "")
    : "";
  const detail = o.comment
    ? '<div class="strict-comment"><strong>Комментарий менеджера:</strong> ' + esc(o.comment) + "</div>"
    : "";
  const terms = o.cancellation
    ? '<div class="strict-comment strict-terms"><strong>Условия:</strong> ' + esc(o.cancellation) + "</div>"
    : "";
  const fields = [
    ["Номер", o.room],
    ["Питание", o.meal],
    ["Тариф", o.tariff],
    ["Начало тура", o.date],
    ["Ночей", o.nights],
    ["Туристы", [o.adults ? o.adults + " взрослых" : "", childrenLabel(o)].filter(Boolean).join(" + ")],
    ["Город вылета", o.departureCity],
    ["Перелёт", o.flightIncluded === "yes" ? "С перелётом" : o.flightIncluded === "no" ? "Без перелёта" : ""]
  ].filter(([, v]) => value(v));
  const rows = fields
    .map(([label, v]) => "<tr><td>" + esc(label) + "</td><td><strong>" + esc(v) + "</strong></td></tr>")
    .join("");
  return (
    '<article class="client-offer strict-offer">' +
    (image
      ? '<div class="client-photo-wrap strict-photo"><a class="client-object-link client-photo-link" href="' +
        esc(objectDescriptionUrl(o)) +
        '" target="_blank" rel="noopener"><img class="client-photo" src="' +
        esc(image) +
        '" alt="' +
        esc(hotel) +
        '" loading="' +
        (i > 0 ? "lazy" : "eager") +
        "\" onerror=\"this.closest('.client-photo-wrap').classList.add('image-error');this.style.display='none'\"></a><div class=\"client-photo-fallback\">Фото отеля</div></div>"
      : '<div class="client-photo-wrap strict-photo no-photo"><div class="client-photo-fallback">Фото отеля</div></div>') +
    '<div class="client-offer-body strict-offer-body"><div class="strict-offer-number">Вариант ' +
    (i + 1) +
    '</div><div class="client-offer-title-row"><h2>' +
    objectTitleLink(o, hotel) +
    "</h2></div>" +
    (o.location ? '<div class="client-location">' + esc(o.location) + "</div>" : "") +
    descriptionMarkup +
    detail +
    terms +
    (rows ? '<table class="strict-details"><tbody>' + rows + "</tbody></table>" : "") +
    '<div class="client-price-panel strict-price-panel"><div class="strict-price-copy"><div class="client-price">' +
    formatOfferPriceMarkup(o) +
    '</div><div class="client-price-caption">' +
    (o.nights ? '<span class="client-price-caption-nights">за ' + esc(o.nights) + " ночей</span>" : "") +
    '</div></div><a class="client-cta" href="' +
    primaryContact() +
    '" target="_blank" rel="noopener">Забронировать</a></div></div></article>'
  );
}
function atlasIcon(key) {
  const paths = {
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    moon: '<path d="M21 13a8.6 8.6 0 0 1-10-10 9 9 0 1 0 10 10Z"/>',
    guests: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2"/>',
    room: '<path d="M3 18V7m18 11V11M3 14h18M5 10h5a2 2 0 0 1 2 2v2m0-4h5a4 4 0 0 1 4 4M3 18v2m18-2v2"/>',
    meal: '<path d="M6 3v7m-3-7v4a3 3 0 0 0 6 0V3m-3 7v11m12-18c-2 2-3 5-3 9h3v9m0-18v9"/>',
    flight: '<path d="m3 13 7 1 3 7 2-1-1-6 7-5c1-1 1-3 0-3s-2 0-3 1l-6 5-7-2Z"/>',
    tariff: '<path d="M20 13 11 22 2 13V4h9l9 9Z"/><circle cx="7" cy="8" r="1"/>',
    terms: '<path d="m5 12 4 4L19 6"/>',
    location: '<path d="M20 9c0 6-8 12-8 12S4 15 4 9a8 8 0 1 1 16 0Z"/><circle cx="12" cy="9" r="2.5"/>'
  };
  return (
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    paths[key] +
    "</svg>"
  );
}
function atlasCount(count) {
  const word =
    count % 10 === 1 && count % 100 !== 11
      ? "вариант"
      : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14)
        ? "варианта"
        : "вариантов";
  return count + " " + word;
}
function atlasNights(raw) {
  const n = Number.parseInt(raw, 10);
  const word =
    Number.isFinite(n) && n % 10 === 1 && n % 100 !== 11
      ? "ночь"
      : Number.isFinite(n) && n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)
        ? "ночи"
        : "ночей";
  return value(raw) + " " + word;
}
function atlasGuests(o) {
  return [o.adults ? value(o.adults) + " взрослых" : "", childrenLabel(o)].filter(Boolean).join(" · ");
}
function atlasHttpUrl(raw) {
  try {
    const url = new URL(value(raw));
    return /^(https?:)$/.test(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}
function atlasContact() {
  const social = ["telegram", "whatsapp", "max", "vk"].map((key) => atlasHttpUrl(managerSettings[key])).find(Boolean);
  return (
    social ||
    (managerSettings.email ? "mailto:" + managerSettings.email : "") ||
    (managerSettings.phone ? "tel:" + managerSettings.phone.replace(/[^+\d]/g, "") : "#")
  );
}
function atlasObjectUrl(o) {
  return (
    atlasHttpUrl(o.descriptionLink) || "https://www.google.com/search?q=" + encodeURIComponent(value(o.hotel, "Отель"))
  );
}
function atlasExcerpt(description) {
  const chars = Array.from(description);
  return chars.length > 360 ? chars.slice(0, 359).join("").trimEnd() + "…" : description;
}
function atlasOffer(o, i) {
  const image = value(o.customImage || o.image || o.sourceImage);
  const hotel = value(o.hotel, "Вариант размещения");
  const description = value(o.description);
  const excerpt = atlasExcerpt(description);
  const href = esc(atlasObjectUrl(o));
  const flight = [
    value(o.departureCity),
    o.flightIncluded === "yes" ? "С перелётом" : o.flightIncluded === "no" ? "Без перелёта" : ""
  ]
    .filter(Boolean)
    .join(" · ");
  const info = [
    ["calendar", "Даты поездки", value(o.date)],
    ["moon", "Продолжительность", o.nights ? atlasNights(o.nights) : ""],
    ["guests", "Туристы", atlasGuests(o)],
    ["room", "Номер", value(o.room)],
    ["meal", "Питание", value(o.meal)],
    ["flight", "Вылет", flight],
    ["tariff", "Тариф", value(o.tariff)],
    ["terms", "Условия", value(o.cancellation)]
  ]
    .filter(([, , text]) => text)
    .map(
      ([icon, label, text]) =>
        '<div class="atlas-fact"><span class="atlas-fact-icon">' +
        atlasIcon(icon) +
        '</span><div class="atlas-fact-value"><span>' +
        esc(label) +
        "</span><strong>" +
        esc(text) +
        "</strong></div></div>"
    )
    .join("");
  return `<article class="client-offer atlas-offer">
   <div class="atlas-offer-top">Вариант ${String(i + 1).padStart(2, "0")}</div>
   <div class="atlas-split">
    <div class="atlas-photo client-photo-wrap ${image ? "" : "no-photo"}">
      ${image ? `<a class="client-object-link client-photo-link" href="${href}" target="_blank" rel="noopener noreferrer"><img class="client-photo" src="${esc(image)}" alt="${esc(hotel)}" loading="${i ? "lazy" : "eager"}" onerror="this.closest('.client-photo-wrap').classList.add('image-error');this.style.display='none'"></a>` : ""}
      <div class="client-photo-fallback">Фотография объекта не добавлена</div>
    </div>
    <div class="atlas-description">
     <h2><a class="client-object-link" href="${href}" target="_blank" rel="noopener noreferrer">${esc(hotel)}</a></h2>
     ${o.location ? `<p class="atlas-location">${atlasIcon("location")}<span>${esc(o.location)}</span></p>` : ""}
     ${description ? `<p class="client-description atlas-description-text" data-full="${esc(description)}">${esc(excerpt)}</p>${description !== excerpt ? '<button type="button" class="client-description-toggle" aria-expanded="false">Подробнее</button>' : ""}` : ""}
    </div>
   </div>
   ${info ? `<div class="atlas-facts">${info}</div>` : ""}
   ${o.comment ? `<div class="atlas-note"><strong>Комментарий менеджера</strong><div>${esc(o.comment)}</div></div>` : ""}
   <div class="atlas-price-row"><div class="atlas-price-info"><span>Стоимость всего предложения</span><div class="client-price">${formatOfferPriceMarkup(o)}</div></div><a class="client-cta" href="#" target="_blank" rel="noopener noreferrer">Забронировать</a></div>
  </article>`;
}
function atlasCollectionHtml(collection, offers) {
  const first = offers[0] || {};
  const name = value(managerSettings.name);
  const common = (key) => offers.length && first[key] && offers.every((o) => value(o[key]) === value(first[key]));
  const guests = atlasGuests(first);
  const commonGuests = guests && offers.every((o) => atlasGuests(o) === guests);
  const meta = [
    common("date") ? `<span>${atlasIcon("calendar")}${esc(first.date)}</span>` : "",
    commonGuests ? `<span>${atlasIcon("guests")}${esc(guests)}</span>` : ""
  ]
    .filter(Boolean)
    .join("");
  return `<section class="atlas-hero">
   <div class="atlas-kicker">Персональная подборка</div><h1>${esc(value(collection.title, "Подбор отдыха"))}</h1>
   ${meta ? `<div class="atlas-hero-meta">${meta}</div>` : ""}
  </section>
  <section class="client-manager-intro atlas-manager">
   ${value(managerSettings.managerPhoto) ? `<div class="client-manager-avatar manager-photo-avatar"><img src="${esc(value(managerSettings.managerPhoto))}" alt="Фото менеджера" onerror="this.closest('.atlas-manager').dataset.managerPhotoError='1';this.closest('.manager-photo-avatar').remove()"></div>` : ""}
   <div class="client-manager-copy"><div class="atlas-manager-label">Ваш менеджер</div><strong>${esc(name || "Ваш менеджер")}</strong><p>${esc(value(managerSettings.welcomeText) || "Помогу выбрать подходящий вариант и отвечу на вопросы. Если предложенные варианты не подошли, подберу другие.")}</p></div>
   <div class="client-manager-buttons">${managerContactLinks()}</div>
  </section>
  <div class="atlas-section-bar"><h2>Предложения для вас</h2><span>${atlasCount(offers.length)}</span></div>
  <section class="atlas-offers">${offers.length ? offers.map(atlasOffer).join("") : '<div class="client-empty">В подборке пока нет предложений.</div>'}</section>
  <section class="atlas-last-cta"><h2>Не нашли подходящий вариант?</h2><p>Напишите менеджеру — подберём отдых под ваши пожелания.</p><a href="${esc(atlasContact())}" target="_blank" rel="noopener noreferrer">Связаться с менеджером</a></section>`;
}
function routeOffer(o, i) {
  const hotel = value(o.hotel, "Вариант размещения");
  const href = esc(atlasObjectUrl(o));
  const image = value(o.customImage || o.image || o.sourceImage);
  const description = value(o.description);
  const excerpt = atlasExcerpt(description);
  const dates = routeDateFields(o);
  const facts = routeFactFields(o);
  const details = facts
    .map(
      ([key, label, text]) =>
        `<div class="route-fact"><span class="route-fact-icon">${atlasIcon(key)}</span><div><span>${esc(label)}</span><strong>${esc(text)}</strong></div></div>`
    )
    .join("");
  return `<article class="client-offer route-offer">
    <div class="route-ticket-head"><span class="route-number">${String(i + 1).padStart(2, "0")}</span><div class="route-hotel"><h2><a class="client-object-link" href="${href}" target="_blank" rel="noopener noreferrer">${esc(hotel)}</a></h2>${o.location ? `<p class="route-location">${esc(o.location)}</p>` : ""}</div></div>
    <div class="route-ticket-body"><div class="route-left">
      <div class="route-photo client-photo-wrap ${image ? "" : "no-photo"}">${image ? `<a class="client-object-link client-photo-link" href="${href}" target="_blank" rel="noopener noreferrer"><img class="client-photo" src="${esc(image)}" alt="${esc(hotel)}" loading="${i ? "lazy" : "eager"}" onerror="this.closest('.client-photo-wrap').classList.add('image-error');this.style.display='none'"></a>` : ""}<div class="client-photo-fallback">Фотография объекта не добавлена</div></div>
      ${description ? `<p class="client-description route-description" data-full="${esc(description)}">${esc(excerpt)}</p>${description !== excerpt ? '<button type="button" class="client-description-toggle" aria-expanded="false">Подробнее</button>' : ""}` : ""}
    </div>${
      dates.length || details || o.comment
        ? `<div class="route-right">
      ${dates.length ? `<div class="route-dates">${dates.map(([label, text]) => `<div class="${label === "Продолжительность" ? "route-duration" : ""}"><span>${esc(label)}</span><strong>${esc(text)}</strong></div>`).join("")}</div>` : ""}
      ${details ? `<div class="route-facts">${details}</div>` : ""}
      ${o.comment ? `<div class="route-note"><strong>Комментарий менеджера</strong><div>${esc(o.comment)}</div></div>` : ""}
    </div>`
        : ""
    }</div>
    <div class="route-price-row"><div class="route-price-info"><span>Стоимость всего предложения</span><div class="client-price">${formatOfferPriceMarkup(o)}</div></div><a class="client-cta" href="#" target="_blank" rel="noopener noreferrer">Забронировать</a></div>
  </article>`;
}
function routeCollectionHtml(c, offers) {
  const first = offers[0] || {};
  const common = (read) => (read(first) && offers.every((o) => read(o) === read(first)) ? read(first) : "");
  const meta = [common((o) => value(o.date)), common(atlasGuests)].filter(Boolean).join(" · ");
  const name = value(managerSettings.name);
  const social = [
    ["telegram", "Telegram"],
    ["whatsapp", "WhatsApp"],
    ["max", "MAX"],
    ["vk", "ВКонтакте"]
  ]
    .filter(([key]) => atlasHttpUrl(managerSettings[key]))
    .map(
      ([key, label]) =>
        `<a class="client-social-link" href="${esc(atlasHttpUrl(managerSettings[key]))}" target="_blank" rel="noopener noreferrer"><span>${label}</span></a>`
    )
    .join("");
  return `<section class="route-hero"><div><div class="route-kicker">Ваша подборка туров</div><h1>${esc(value(c.title, "Подбор отдыха"))}</h1>${meta ? `<p>${esc(meta)}</p>` : ""}</div><div class="route-summary"><strong>${String(offers.length).padStart(2, "0")}</strong><span>${esc(atlasCount(offers.length).replace(/^\d+ /, ""))} отдыха<br> на выбор</span></div></section>
  <section class="client-manager-intro route-manager">${value(managerSettings.managerPhoto) ? `<div class="manager-photo-avatar client-manager-avatar"><img src="${esc(value(managerSettings.managerPhoto))}" alt="Фото менеджера" onerror="this.closest('.route-manager').dataset.managerPhotoError='1';this.closest('.manager-photo-avatar').remove()"></div>` : ""}
  <div class="client-manager-copy"><div class="route-manager-label">Ваш менеджер</div><strong>${esc(name || "Ваш менеджер")}</strong><p>${esc(value(managerSettings.welcomeText) || "Помогу выбрать подходящий вариант и отвечу на вопросы.")}</p></div><div class="client-manager-buttons">${social}</div></section>
  <div class="route-section-bar"><h2>Ваши варианты</h2></div>
  <section class="route-offers">${offers.length ? offers.map(routeOffer).join("") : '<div class="client-empty">В подборке пока нет предложений.</div>'}</section>
  <section class="route-last"><h2>Не нашли подходящий вариант?</h2><p>Напишите менеджеру — подберём отдых под ваши пожелания.</p><a href="${esc(atlasContact())}" target="_blank" rel="noopener noreferrer">Связаться с менеджером</a></section>`;
}

function atlasCustomLogo(raw) {
  const logo = value(raw);
  if (!logo) return "";
  try {
    const url = new URL(logo, location.origin);
    if (
      url.pathname === "/logo/tourboard-logo.png" &&
      (url.origin === location.origin || ["tourboard.online", "www.tourboard.online"].includes(url.hostname))
    )
      return "";
    return /^(https?:)$/.test(url.protocol) || /^data:image\//i.test(logo) ? logo : "";
  } catch {
    return "";
  }
}
function updateAtlasHeader(active) {
  const brand = document.querySelector(".client-header .client-brand");
  if (!brand) return;
  const wasAtlas = brand.dataset.atlasHeader === "1";
  // A fresh image node makes pending load/error events from previous templates
  // harmless, including a settings preview that switches before a logo loads.
  const previous = document.getElementById("clientOrgLogo");
  let logo = previous;
  if (previous && (active || wasAtlas)) {
    logo = document.createElement("img");
    logo.id = previous.id;
    previous.replaceWith(logo);
  }
  brand.querySelector(".atlas-brand-name")?.remove();
  if (active) brand.dataset.atlasHeader = "1";
  else delete brand.dataset.atlasHeader;
  brand.href = active
    ? atlasHttpUrl(managerSettings.website) || "https://tourboard.online/"
    : managerSettings.website || "https://tourboard.online/";
  const website = document.getElementById("clientOrgWebsite");
  if (website) {
    const url = active ? atlasHttpUrl(managerSettings.website) : managerSettings.website;
    website.href = url || "#";
    website.hidden = !url;
  }
  if (!logo) return;
  if (!active) {
    updateSharedHeaderLogo(logo);
    return;
  }
  const companyName = value(managerSettings.companyName);
  const showName = () => {
    logo.hidden = true;
    if (!companyName || brand.querySelector(".atlas-brand-name")) return;
    const name = document.createElement("strong");
    name.className = "atlas-brand-name";
    name.textContent = companyName;
    brand.append(name);
  };
  const src = atlasCustomLogo(managerSettings.logo);
  if (!src) {
    showName();
    return;
  }
  // Display the actual image only after successful decoding; do not use
  // TourBoard's logo when an organization's image is absent or unavailable.
  logo.hidden = true;
  logo.alt = companyName || "Логотип организации";
  logo.onload = () => {
    if (!logo.isConnected) return;
    brand.querySelector(".atlas-brand-name")?.remove();
    logo.hidden = false;
  };
  logo.onerror = () => {
    if (logo.isConnected) showName();
  };
  logo.src = src;
}
let currentCollection = null,
  currentTemplate = "modern",
  managerMode = false;
const templateLabels = {
  detailed: "Универсальный",
  simple: "Строгий",
  "cards-scroll": "Атлас",
  modern: "Современный",
  travel: "Морской бриз",
  journal: "Журнал",
  premium: "Премиум",
  route: "Маршрут"
};
const socialLabels = { telegram: "Telegram", whatsapp: "WhatsApp", max: "MAX", vk: "ВКонтакте" };
function initCollectionControls(collection) {
  currentCollection = collection;
  currentTemplate = collection.template || "modern";
  const bar = document.getElementById("collectionControlBar"),
    menu = document.getElementById("collectionTemplateMenu"),
    choose = document.getElementById("chooseCollectionTemplate"),
    socialMenu = document.getElementById("collectionSocialMenu"),
    socialButton = document.getElementById("sendCollectionSocial"),
    status = document.getElementById("collectionControlStatus");
  if (!bar) return;
  bar.hidden = !managerMode;
  if (!managerMode) return;
  const editButton = document.getElementById("editCollectionButton");
  if (editButton)
    editButton.onclick = () => {
      location.href = "/edit/" + encodeURIComponent(id);
    };
  const controlTitle = document.getElementById("collectionControlTitle");
  if (controlTitle) controlTitle.textContent = value(collection.title, "Подборка");
  const allowedTemplates = Array.isArray(collection.availableTemplates) ? new Set(collection.availableTemplates) : null;
  menu.querySelectorAll("[data-template]").forEach((button) => {
    const key = button.dataset.template;
    const allowed = !allowedTemplates || allowedTemplates.has(key);
    button.hidden = !allowed;
  });
  const visibleTemplateButtons = [...menu.querySelectorAll("[data-template]")].filter((button) => !button.hidden);
  choose.disabled = visibleTemplateButtons.length === 0;
  if (!visibleTemplateButtons.length) choose.title = "По тарифу организации нет доступных шаблонов";
  function closeMenus() {
    menu.hidden = true;
    socialMenu.hidden = true;
    choose.setAttribute("aria-expanded", "false");
    socialButton.setAttribute("aria-expanded", "false");
  }
  function refreshTemplateMenu() {
    menu.querySelectorAll("[data-template]").forEach((button) => {
      const active = button.dataset.template === currentTemplate;
      button.setAttribute("aria-checked", String(active));
      button.classList.toggle("selected", active);
      button.innerHTML =
        '<span class="template-check" aria-hidden="true">' +
        (active ? "✓" : "") +
        "</span><span>" +
        esc(templateLabels[button.dataset.template]) +
        "</span>";
    });
    const templateName = document.getElementById("collectionTemplateName");
    if (templateName) templateName.textContent = templateLabels[currentTemplate] || "";
  }
  refreshTemplateMenu();
  choose.onclick = () => {
    const opening = menu.hidden;
    closeMenus();
    menu.hidden = !opening;
    choose.setAttribute("aria-expanded", String(opening));
  };
  menu.querySelectorAll("[data-template]").forEach(
    (button) =>
      (button.onclick = async () => {
        const next = button.dataset.template;
        closeMenus();
        if (next === currentTemplate) return;
        status.textContent = "Сохраняем шаблон…";
        try {
          const response = await fetch("/api/collections/" + encodeURIComponent(id), {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ template: next })
            }),
            data = await response.json();
          if (!response.ok) throw Error(data.error || "Не удалось изменить шаблон");
          currentTemplate = next;
          currentCollection.template = next;
          refreshTemplateMenu();
          render(currentCollection);
          status.textContent = "Шаблон применён";
        } catch (e) {
          status.textContent = e.message;
        }
      })
  );
  const socials = Object.entries(socialLabels).filter(([key]) =>
    /^https?:\/\//i.test(String(managerSettings[key] || ""))
  );
  socialMenu.innerHTML = socials.length
    ? socials
        .map(([key, label]) => `<button type="button" role="menuitem" data-social="${key}">${label}</button>`)
        .join("")
    : '<div class="collection-social-empty">Социальные сети не указаны в настройках</div>';
  socialButton.onclick = () => {
    const opening = socialMenu.hidden;
    closeMenus();
    socialMenu.hidden = !opening;
    socialButton.setAttribute("aria-expanded", String(opening));
  };
  socialMenu.querySelectorAll("[data-social]").forEach(
    (button) =>
      (button.onclick = () => {
        closeMenus();
        const url = new URL("/social-templates", location.origin);
        url.searchParams.set("collectionId", id);
        url.searchParams.set("network", button.dataset.social);
        window.open(url.toString(), "_blank", "noopener");
      })
  );
  // Email button is bound centrally in initEmailPreview to avoid being overwritten by collection controls.
  document.addEventListener(
    "click",
    (event) => {
      if (!bar.contains(event.target)) closeMenus();
    },
    { once: false }
  );
}
let emailPreviewClient = null;
function closeEmailPreview() {
  const modal = document.getElementById("emailPreviewModal");
  if (modal) modal.hidden = true;
}
async function openEmailPreview() {
  const modal = document.getElementById("emailPreviewModal"),
    recipient = document.getElementById("emailPreviewRecipient"),
    subject = document.getElementById("emailPreviewSubject"),
    status = document.getElementById("emailPreviewStatus");
  if (!managerMode || !modal || !currentCollection) return;
  status.textContent = "";
  subject.value = value(currentCollection.title, "Подборка отдыха");
  emailPreviewClient = null;
  recipient.value = "";
  recipient.disabled = true;
  // Show the dialog before building the HTML. If a template contains an
  // unsupported node or malformed image URL, keep the user in the preview
  // instead of leaving the page in an apparently blank/new-tab state.
  modal.hidden = false;
  // Let the dedicated overlay stylesheet control display and viewport layout.
  modal.style.removeProperty("display");
  modal.style.removeProperty("position");
  modal.style.removeProperty("inset");
  modal.style.removeProperty("z-index");
  modal.style.removeProperty("align-items");
  modal.style.removeProperty("justify-content");
  try {
    const html = defaultEmailBodyHtml();
    document.getElementById("emailBodyVisual").innerHTML = html;
    document.getElementById("emailBodySource").value = html;
    setEmailHtmlMode(false);
  } catch (error) {
    console.error("Email preview generation failed:", error);
    status.textContent = "Не удалось сформировать предпросмотр письма: " + (error?.message || "неизвестная ошибка");
    recipient.disabled = false;
    return;
  }
  try {
    if (currentCollection.clientId) {
      const response = await fetch("/api/clients"),
        clients = await response.json();
      if (!response.ok) throw Error(clients.error || "Не удалось загрузить клиента");
      emailPreviewClient = clients.find((c) => c.id === currentCollection.clientId) || null;
      recipient.value = emailPreviewClient?.email || "";
    }
    recipient.disabled = false;
    if (!currentCollection.clientId)
      status.textContent = "К этой подборке не привязан клиент. Укажите адрес получателя вручную.";
    else if (!recipient.value)
      status.textContent = "У клиента не указан Email. Введите адрес — он сохранится в карточке клиента.";
    recipient.focus();
  } catch (e) {
    recipient.disabled = false;
    status.textContent = e.message;
  }
}
async function saveCollectionClientEmail(showStatus = true) {
  if (!managerMode) return false;
  const recipient = document.getElementById("emailPreviewRecipient"),
    status = document.getElementById("emailPreviewStatus"),
    email = recipient.value.trim();
  if (!email) {
    if (showStatus) status.textContent = "Укажите Email получателя.";
    return false;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    if (showStatus) status.textContent = "Проверьте Email получателя.";
    return false;
  }
  if (!currentCollection?.clientId) {
    if (showStatus) status.textContent = "Адрес получателя введён вручную и не привязан к карточке клиента.";
    return true;
  }
  if (emailPreviewClient?.email === email) {
    if (showStatus) status.textContent = "Email клиента уже актуален.";
    return true;
  }
  try {
    const response = await fetch("/api/clients/" + encodeURIComponent(currentCollection.clientId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, collectionId: id })
      }),
      data = await response.json();
    if (!response.ok) throw Error(data.error || "Не удалось сохранить Email клиента");
    emailPreviewClient = { ...(emailPreviewClient || {}), ...data };
    if (showStatus) status.textContent = "Email сохранён в карточке клиента.";
    return true;
  } catch (e) {
    if (showStatus) status.textContent = e.message;
    return false;
  }
}
function bookingInquiryUrl(offerIndex) {
  const collectionId = currentCollection?.id || id;
  return `${location.origin}/booking?collectionId=${encodeURIComponent(collectionId)}&offerIndex=${offerIndex}`;
}
function emailSafeHref(raw) {
  const href = String(raw || "").trim();
  return /^(?:https?:\/\/|mailto:|tel:)/i.test(href) ? esc(href) : "#";
}
function emailImageUrl(raw) {
  const src = String(raw || "").trim();
  if (!src || /^(?:data:|blob:)/i.test(src)) return "";
  try {
    const url = new URL(src, location.href);
    if (!/^https?:$/i.test(url.protocol)) return "";
    url.protocol = "https:";
    return esc(url.href);
  } catch {
    return "";
  }
}
function emailLineText(raw) {
  return esc(raw).replace(/\r\n?|\n/g, "<br>");
}
// Only Modern and Sea Breeze use this scoped, known email stylesheet.
// Inline fixed-layout tables keep the message fluid even if a mail client
// strips media queries; no measurements of the sender's viewport are used.
const modernCollectionEmailStyle =
  '<style type="text/css">@media only screen and (max-width:620px){.tb-modern-email{width:100%!important}.tb-modern-email .tb-email-pad{padding:20px 14px!important}.tb-modern-email .tb-email-title{font-size:28px!important}.tb-modern-email .tb-email-header-pad,.tb-modern-email .tb-email-footer-pad{padding:18px 14px!important}.tb-modern-email .tb-modern-offer-pad{padding:16px 14px!important}}@media only screen and (max-width:420px){.tb-modern-email .tb-modern-header-cell{display:block!important;width:100%!important;padding:4px 0!important;text-align:left!important}.tb-modern-email .tb-modern-header-contacts,.tb-modern-email .tb-modern-header-contacts td{text-align:left!important}.tb-modern-email .tb-email-title{font-size:25px!important}.tb-modern-email .tb-modern-hotel{font-size:20px!important}.tb-modern-email .tb-modern-price{font-size:24px!important}}</style>';
function modernCollectionEmailPrice(o, ink) {
  const discount = discountPercent(o);
  const original = formatOfferPrice({ ...o, discountPercent: 0 });
  const price = formatOfferPrice(o);
  const discounted = discount > 0 && original !== price;
  // Avoid flexbox in email: the old-price line and discount badge can wrap.
  return (
    (discounted
      ? '<div style="font:14px/1.5 Arial,Helvetica,sans-serif;color:#85818c"><s>' +
        collectionTableEmailText(original) +
        '</s> <span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#fce8e6;color:#b3261e;font-size:12px;font-weight:700">−' +
        esc(discount) +
        "%</span></div>"
      : "") +
    '<div class="tb-modern-price" style="font:bold 28px/1.2 Arial,Helvetica,sans-serif;color:' +
    (discounted ? "#b3261e" : ink) +
    '">' +
    collectionTableEmailText(price) +
    "</div>"
  );
}
function modernEmailBodyHtml(collection, travel = false) {
  const txt = collectionTableEmailText;
  const wrap = "overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word";
  const ink = travel ? "#0b4f5c" : "#173d65",
    ctaColor = travel ? "#c45b27" : "#1769b2",
    accent = travel ? "#0b7180" : "#356cae",
    canvas = travel ? "#eef2f5" : "#f4f7fb",
    noteBg = travel ? "#f4f8f7" : "#fffaf0";
  const title = value(collection.title, "Подборка отдыха"),
    offers = Array.isArray(collection.offers) ? collection.offers : [];
  const settings = managerSettings || {},
    company = value(settings.companyName, "Рюкзак путешествий"),
    manager = value(settings.name, "Ваш менеджер");
  const logoNode = document.getElementById("clientOrgLogo");
  const logo = collectionTableEmailImage(settings.logo || logoNode?.src, logoNode);
  const phone = value(settings.phone),
    email = value(settings.email),
    website = value(settings.website),
    address = value(settings.address);
  const phoneHref = phone ? `tel:${phone.replace(/[^+\d]/g, "")}` : "";
  const headerContacts = [
    phone
      ? `<tr><td align="right" style="padding:0 0 5px;font: bold 16px/1.35 Arial,Helvetica,sans-serif;color:${ink}"><a href="${emailSafeHref(phoneHref)}" style="color:${ink};text-decoration:none">${txt(phone)}</a></td></tr>`
      : "",
    email
      ? `<tr><td align="right" style="padding:0;font:13px/1.45 Arial,Helvetica,sans-serif;word-break:break-word"><a href="${emailSafeHref(`mailto:${email}`)}" style="color:${accent};text-decoration:none">${txt(email)}</a></td></tr>`
      : ""
  ].join("");
  const logoCell = logo
    ? `<img src="${logo}" width="160" alt="Логотип организации" style="display:block;width:160px;max-width:100%;height:auto;border:0">`
    : `<div style="font:bold 18px/1.3 Arial,Helvetica,sans-serif;color:${ink}">${txt(company)}</div>`;
  const arrivalRaw = value(offers[0]?.date),
    arrival = arrivalRaw
      ? arrivalRaw
          .split(/\s+(?:по|–|—|-)\s+/i)[0]
          .replace(/^с\s*/i, "")
          .trim()
      : "";
  const nights = value(offers[0]?.nights);
  const meta = [arrival ? `🗓️ Заезд: ${arrival}` : "", nights ? `🌙 ${nights} ночей` : ""].filter(Boolean);
  const metaMarkup = meta.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse"><tr><td style="padding:14px 0 0;font:14px/1.5 Arial,Helvetica,sans-serif;color:#dceafa">${meta.map(txt).join(" · ")}</td></tr></table>`
    : "";
  const managerLinks = [
    ["telegram", "Telegram"],
    ["whatsapp", "WhatsApp"],
    ["max", "MAX"],
    ["vk", "ВКонтакте"]
  ]
    .filter(([key]) => /^https?:\/\//i.test(String(settings[key] || "").trim()))
    .reduce((rows, [key, label], index, links) => {
      const icons = { telegram: "telegram.png", whatsapp: "whatsapp.png", max: "max.png", vk: "vk.png" };
      const icon = emailImageUrl(new URL(`/icons/${icons[key]}`, location.origin).href);
      if (index % 2 === 0) rows.push("<tr>");
      rows.push(
        `<td width="50%" valign="top" style="width:50%;padding:4px 2px;box-sizing:border-box"><a href="${emailSafeHref(settings[key])}" style="display:block;max-width:100%;box-sizing:border-box;padding:8px 4px;border:1px solid #e2eaf2;border-radius:8px;background:#f6f9fd;color:${accent};text-decoration:none;text-align:center;font:12px/1.3 Arial,Helvetica,sans-serif;white-space:normal;overflow-wrap:anywhere;word-break:break-word">${icon ? `<img src="${icon}" width="16" height="16" alt="" style="display:inline-block;width:16px;height:16px;vertical-align:middle;border:0">&nbsp;&nbsp;` : ""}${txt(label)}</a></td>`
      );
      if (index % 2 === 1) rows.push("</tr>");
      else if (index === links.length - 1) rows.push('<td width="50%" style="width:50%"></td></tr>');
      return rows;
    }, [])
    .join("");
  const managerPhoto = collectionTableEmailImage(
    settings.managerPhoto,
    document.querySelector(".client-manager-avatar img"),
    true
  );
  const managerWelcome =
    String(settings.welcomeText || "").trim() ||
    "Помогу выбрать подходящий вариант и отвечу на вопросы. Если предложенные варианты не подошли, подберу другие.";
  const managerBlock = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;box-sizing:border-box;background:${canvas};border:1px solid #e4eaf2">
  ${managerPhoto ? `<tr><td align="left" style="padding:16px 16px 0;width:100%;max-width:100%;box-sizing:border-box"><img src="${managerPhoto}" width="48" height="48" alt="Фото менеджера" style="display:block;width:48px;height:48px;max-width:100%;border:0;border-radius:50%;object-fit:cover"></td></tr>` : ""}
  <tr><td style="padding:16px 16px 0;width:100%;max-width:100%;box-sizing:border-box;font:700 16px/1.4 Arial,Helvetica,sans-serif;color:${ink};overflow-wrap:anywhere;word-break:break-word">${txt(manager)}</td></tr>
  <tr><td style="padding:6px 16px 0;width:100%;max-width:100%;box-sizing:border-box;font:14px/1.55 Arial,Helvetica,sans-serif;color:#52657d;overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word">${txt(managerWelcome)}</td></tr>
  ${managerLinks ? `<tr><td style="padding:12px 16px 8px;width:100%;max-width:100%;box-sizing:border-box"><table class="tb-modern-manager-socials" role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse">${managerLinks}</table></td></tr>` : ""}
  <tr><td style="height:8px;padding:0;font-size:0;line-height:0">&nbsp;</td></tr>
 </table>`;
  const offerHtml = offers
    .map((o, i) => {
      const hotel = value(o.hotel, "Вариант размещения"),
        image = collectionTableEmailImage(
          o.customImage || o.image || o.sourceImage,
          document.querySelectorAll(".client-offer")[i]?.querySelector(".client-photo-wrap img")
        ),
        locationText = value(o.location),
        description = value(o.description),
        comment = value(o.comment),
        terms = value(o.cancellation);
      const descriptionChars = Array.from(description),
        emailDescription =
          descriptionChars.length > 400 ? `${descriptionChars.slice(0, 399).join("").trimEnd()}…` : description;
      const descriptionHtml = emailDescription
        ? `<div style="margin:14px 0 0;font:14px/1.65 Arial,Helvetica,sans-serif;color:#59677c">${txt(emailDescription)}</div>`
        : "";
      const detailRows = [
        ["Даты", o.date],
        ["Ночей", o.nights],
        ["Город вылета", o.departureCity],
        ["Номер", o.room],
        ["Питание", o.meal],
        ["Туристы", [o.adults ? `${o.adults} взрослых` : "", childrenLabel(o)].filter(Boolean).join(" + ")],
        ["Перелёт", o.flightIncluded === "yes" ? "С перелётом" : o.flightIncluded === "no" ? "Без перелёта" : ""],
        ["Тариф", o.tariff]
      ].filter(([, v]) => value(v));
      const rows = detailRows
        .map(
          ([label, v]) =>
            `<tr><td width="34%" valign="top" style="width:34%;padding:8px 10px 8px 0;border-bottom:1px solid #e8edf4;font:12px/1.45 Arial,Helvetica,sans-serif;color:#71839a">${txt(label)}</td><td valign="top" style="padding:8px 0;border-bottom:1px solid #e8edf4;font:bold 13px/1.45 Arial,Helvetica,sans-serif;color:#263b59;overflow-wrap:anywhere">${txt(value(v))}</td></tr>`
        )
        .join("");
      const photo = image
        ? `<tr><td style="padding:0"><a href="${emailSafeHref(objectDescriptionUrl(o))}" style="text-decoration:none"><img src="${image}" width="100%" alt="Фото объекта" style="display:block;width:100%;max-width:100%;height:auto;border:0;border-radius:14px 14px 0 0"></a></td></tr>`
        : `<tr><td style="padding:14px;background:${canvas};color:#71839a;text-align:center;font:12px/1.5 Arial,Helvetica,sans-serif">Фотография объекта недоступна</td></tr>`;
      const contact = bookingInquiryUrl(i);
      return `<tr><td style="padding:0 0 18px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border:1px solid #e2eaf2;border-collapse:separate;border-spacing:0;background:#fff;border-radius:16px;overflow:hidden">${photo}<tr><td class="tb-modern-offer-pad" style="padding:22px 22px 20px"><div class="tb-modern-hotel" style="font:bold 22px/1.25 Arial,Helvetica,sans-serif;color:${ink}"><a href="${emailSafeHref(objectDescriptionUrl(o))}" style="color:${ink};text-decoration:none">${txt(hotel)}</a></div>${locationText ? `<div style="margin:8px 0 0;font:13px/1.5 Arial,Helvetica,sans-serif;color:#3b78ad">${txt(locationText)}</div>` : ""}${descriptionHtml}${comment ? `<div style="margin:14px 0 0;padding:13px 14px;background:${noteBg};border:1px solid #f2e5c7;border-radius:10px;font:13px/1.55 Arial,Helvetica,sans-serif;color:#665532"><strong>Информация от менеджера</strong><br>${txt(comment)}</div>` : ""}${terms ? `<div style="margin:12px 0 0;padding:12px 14px;background:#f8fafc;border:1px solid #e7edf4;border-radius:10px;font:13px/1.55 Arial,Helvetica,sans-serif;color:#66758a"><strong>Условия</strong><br>${txt(terms)}</div>` : ""}${rows ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;margin:16px 0 0;border-collapse:collapse">${rows}</table>` : ""}<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;margin:18px 0 0;border-collapse:collapse"><tr><td style="padding:16px 0 0;border-top:1px solid #e4edf6">${modernCollectionEmailPrice(o, ink)}<div style="margin:5px 0 14px;font:12px/1.4 Arial,Helvetica,sans-serif;color:#71839a">${o.nights ? `за ${txt(o.nights)} ночей · ` : ""}стоимость всего предложения</div><a href="${emailSafeHref(contact)}" style="display:block;padding:14px 16px;background:${ctaColor};border-radius:10px;color:#fff;text-align:center;text-decoration:none;font:bold 14px/1.3 Arial,Helvetica,sans-serif">Забронировать</a></td></tr></table></td></tr></table></td></tr>`;
    })
    .join("");
  const footerLinks = [
    ["vk", "ВКонтакте"],
    ["max", "MAX"],
    ["telegram", "Telegram"],
    ["whatsapp", "WhatsApp"]
  ]
    .filter(([key]) => /^https?:\/\//i.test(String(settings[key] || "")))
    .map(
      ([key, label]) =>
        `<a href="${emailSafeHref(settings[key])}" style="color:${accent};text-decoration:none;padding:0 6px">${txt(label)}</a>`
    )
    .join(" · ");
  const web = website
    ? `<a href="${emailSafeHref(website)}" style="color:${accent};text-decoration:none">${txt(website.replace(/^https?:\/\//i, ""))}</a>`
    : "";
  return `${modernCollectionEmailStyle}<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" align="center" class="tb-email-outer tb-modern-email" style="width:100%;max-width:600px;margin:0 auto;table-layout:fixed;border-collapse:collapse;${wrap};background:${canvas};color:#263b59;font-family:Arial,Helvetica,sans-serif"><tr><td style="padding:18px 18px 14px" class="tb-email-header-pad"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse"><tr><td valign="middle" style="padding:0 8px 0 0;width:45%" class="tb-modern-header-cell" width="45%">${logoCell}</td><td valign="middle" align="right" style="width:55%" class="tb-modern-header-cell" width="55%"><table class="tb-modern-header-contacts" role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse">${headerContacts}</table></td></tr></table></td></tr><tr><td class="tb-email-pad" style="padding:28px 24px;background:${ink};border-radius:18px 18px 0 0"><div style="font:bold 10px/1.4 Arial,Helvetica,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#c8e6f7">ПОДБОРКА ДЛЯ ВАС</div><div class="tb-email-title" style="margin:12px 0 0;font:bold 32px/1.15 Arial,Helvetica,sans-serif;letter-spacing:-.5px;color:#fff">${txt(title)}</div>${metaMarkup}</td></tr><tr><td style="padding:20px 24px;background:#fff;border-left:1px solid #e4eaf2;border-right:1px solid #e4eaf2">${managerBlock}</td></tr>${travel ? "" : `<tr><td style="padding:22px 24px 8px;background:#fff;border-left:1px solid #e4eaf2;border-right:1px solid #e4eaf2"><div style="font:bold 19px/1.3 Arial,Helvetica,sans-serif;color:${ink}">Предложения для вас</div><div style="margin:5px 0 0;font:12px/1.4 Arial,Helvetica,sans-serif;color:#71839a">${offers.length} ${offers.length === 1 ? "вариант" : "варианта"}</div></td></tr>`}<tr><td style="padding:16px 16px 4px;background:#fff;border-left:1px solid #e4eaf2;border-right:1px solid #e4eaf2"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;table-layout:fixed;border-collapse:collapse">${offerHtml || `<tr><td style="padding:20px;font:14px Arial,sans-serif;color:#71839a">В подборке пока нет предложений.</td></tr>`}</table></td></tr><tr><td class="tb-email-pad" style="padding:24px;background:#fff;border-left:1px solid #e4eaf2;border-right:1px solid #e4eaf2;border-bottom:1px solid #e4eaf2;text-align:center"><div style="font:bold 19px/1.3 Arial,Helvetica,sans-serif;color:${ink}">Не нашли подходящий вариант?</div><div style="margin:8px 0 16px;font:13px/1.5 Arial,Helvetica,sans-serif;color:#66758a">Напишите менеджеру — подберём отдых под ваши пожелания.</div><a href="${emailSafeHref(primaryContact())}" style="display:inline-block;padding:13px 22px;background:${ctaColor};border-radius:10px;color:#fff;text-decoration:none;font:bold 14px/1.2 Arial,Helvetica,sans-serif">Связаться с менеджером</a></td></tr><tr><td class="tb-email-footer-pad" style="padding:22px 18px;text-align:center;font:12px/1.7 Arial,Helvetica,sans-serif;color:#71839a"><div style="font:bold 14px/1.4 Arial,Helvetica,sans-serif;color:${ink}">${txt(company)}</div>${address ? `<div>${txt(address)}</div>` : ""}${footerLinks ? `<div style="margin:7px 0">${footerLinks}</div>` : ""}${web ? `<div>${web}</div>` : ""}</td></tr></table>`;
}
function travelEmailBodyHtml(collection) {
  return modernEmailBodyHtml(collection, true);
}
// The editorial emails keep each palette explicitly, rather than rewriting the
// finished Journal HTML into Premium. The old replacements could introduce
// literal quote characters into style attributes and lose the text colors.
const editorialCollectionEmailStyle =
  '<style type="text/css">@media only screen and (max-width:620px){.tb-editorial-email{width:100%!important}.tb-editorial-email .tb-editorial-pad{padding:18px 14px!important}.tb-editorial-email .tb-editorial-offers-pad{padding:0 12px 18px!important}.tb-editorial-email .tb-editorial-offer-pad{padding:12px 14px!important}.tb-editorial-email .tb-editorial-heading{font-size:30px!important}.tb-editorial-email .tb-editorial-hotel{font-size:22px!important}.tb-editorial-email .tb-editorial-number{font-size:40px!important}.tb-editorial-email .tb-editorial-price{font-size:24px!important}}@media only screen and (max-width:420px){.tb-editorial-email .tb-editorial-header-cell,.tb-editorial-email .tb-editorial-price-cell{display:block!important;width:100%!important;box-sizing:border-box!important;text-align:left!important;padding:4px 0!important}.tb-editorial-email .tb-editorial-header-cell a{text-align:left!important}.tb-editorial-email .tb-editorial-cta-cell{display:block!important;width:100%!important;box-sizing:border-box!important;padding:8px 0 0!important}.tb-editorial-email .tb-editorial-cta-cell a{display:block!important;width:auto!important}.tb-editorial-email .tb-editorial-heading{font-size:27px!important}}</style>';
function editorialCollectionEmailPrice(o, premium, ink, muted, accent) {
  const discount = discountPercent(o);
  const original = formatOfferPrice({ ...o, discountPercent: 0 });
  const price = formatOfferPrice(o);
  const discounted = discount > 0 && original !== price;
  return (
    (discounted
      ? '<div style="font:14px/1.5 Arial,Helvetica,sans-serif;color:' +
        muted +
        '"><s>' +
        collectionTableEmailText(original) +
        '</s> <span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#fce8e6;color:#b3261e;font-size:12px;font-weight:700">−' +
        esc(discount) +
        "%</span></div>"
      : "") +
    '<div class="tb-editorial-price" style="font:30px/1.2 Georgia,Times New Roman,serif;color:' +
    (premium ? accent : discounted ? "#b3261e" : ink) +
    '">' +
    collectionTableEmailText(price) +
    "</div>"
  );
}
function journalEmailBodyHtml(collection, premium = false) {
  const offers = Array.isArray(collection.offers) ? collection.offers : [],
    settings = managerSettings || {},
    company = value(settings.companyName, "Туристическая компания"),
    manager = value(settings.name, "Ваш менеджер"),
    first = offers[0] || {},
    guests = journalGuests(first);
  const ink = premium ? "#f3eee2" : "#231f1c",
    muted = premium ? "#a9b8b1" : "#756c61",
    accent = premium ? "#cfae6d" : "#b0432a",
    canvas = premium ? "#10231f" : "#f6f1e7",
    paper = premium ? "#10231f" : "#fff",
    managerBg = premium ? "#0a1815" : "#231f1c",
    managerInk = premium ? "#f3eee2" : "#f6f1e7",
    managerAccent = premium ? "#cfae6d" : "#f0a58f",
    line = premium ? "#365049" : "#e6ded2",
    rule = premium ? "1px solid #365049" : "3px double #231f1c",
    buttonInk = premium ? "#10231f" : "#fff",
    descInk = premium ? "#f3eee2" : "#39332e",
    noteBg = premium ? "#0a1815" : "#fffaf0",
    noteInk = premium ? "#a9b8b1" : "#665532";
  const serif = "Georgia,Times New Roman,serif";
  const table = ' role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
  const fixed = "width:100%;table-layout:fixed;border-collapse:collapse";
  const wrap = "overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word";
  const txt = collectionTableEmailText;
  const logoNode = document.getElementById("clientOrgLogo");
  const logo = collectionTableEmailImage(settings.logo || logoNode?.src, logoNode);
  const phone = value(settings.phone),
    email = value(settings.email),
    address = value(settings.address),
    website = value(settings.website);
  const meta = [first.date ? "ЗАЕЗД " + first.date : "", first.nights ? first.nights + " НОЧЕЙ" : "", guests].filter(
    Boolean
  );
  const metaTable = meta.length
    ? "<table" +
      table +
      ' align="center" style="' +
      fixed +
      '"><tr>' +
      meta
        .map(
          (item) =>
            '<td width="' +
            Math.floor(100 / meta.length) +
            '%" valign="middle" style="padding:8px 5px;border-top:' +
            rule +
            ";border-bottom:" +
            rule +
            ";font:11px/1.5 Arial,Helvetica,sans-serif;color:" +
            ink +
            ";" +
            wrap +
            '">' +
            txt(item) +
            "</td>"
        )
        .join("") +
      "</tr></table>"
    : "";
  const socials = [
    ["telegram", "Telegram"],
    ["whatsapp", "WhatsApp"],
    ["max", "MAX"],
    ["vk", "ВКонтакте"]
  ].filter(([key]) => /^https?:\/\//i.test(String(settings[key] || "").trim()));
  const socialTable = socials.length
    ? '<table class="tb-editorial-socials"' +
      table +
      ' style="' +
      fixed +
      ';margin:12px 0 0">' +
      socials
        .reduce((rows, [key, label], index) => {
          const icon = premium ? "" : emailImageUrl(new URL("/icons/" + key + ".png", location.origin).href);
          if (index % 2 === 0) rows.push("<tr>");
          rows.push(
            '<td width="50%" valign="middle" style="width:50%;padding:5px 3px;text-align:center;' +
              wrap +
              '">' +
              '<a href="' +
              emailSafeHref(settings[key]) +
              '" style="display:inline-block;padding:6px 4px;color:' +
              managerAccent +
              ";font:12px/1.5 Arial,Helvetica,sans-serif;text-decoration:none;" +
              wrap +
              '">' +
              (icon
                ? '<img src="' +
                  icon +
                  '" width="16" height="16" alt="" style="display:inline-block;width:16px;height:16px;vertical-align:middle;border:0">&nbsp;&nbsp;'
                : "") +
              '<span style="vertical-align:middle">' +
              esc(label) +
              "</span></a></td>"
          );
          if (index % 2 === 1) rows.push("</tr>");
          else if (index === socials.length - 1) rows.push('<td width="50%" style="width:50%"></td></tr>');
          return rows;
        }, [])
        .join("") +
      "</table>"
    : "";
  const welcome = txt(
    value(settings.welcomeText, "Я ваш персональный менеджер. Помогу выбрать подходящий вариант и отвечу на вопросы.")
  );
  const managerRow =
    '<tr><td class="tb-editorial-pad" style="padding:' +
    (premium ? "36px 26px" : "22px 26px") +
    ";background:" +
    managerBg +
    ";color:" +
    managerInk +
    ";" +
    (premium ? "border:1px solid " + accent + ";text-align:center;" : "") +
    wrap +
    '">' +
    (premium
      ? '<div style="font:400 27px/1.2 ' +
        serif +
        ";color:" +
        managerInk +
        '">' +
        txt(manager) +
        '</div><div style="margin-top:14px;font:14px/1.6 Arial,Helvetica,sans-serif;color:' +
        managerInk +
        '">' +
        welcome +
        "</div>"
      : '<div style="font:italic 18px/1.55 ' +
        serif +
        ";color:" +
        managerInk +
        '">' +
        welcome +
        '</div><div style="margin-top:12px;font:13px/1.5 Arial,Helvetica,sans-serif">— <strong>' +
        txt(manager) +
        "</strong></div>") +
    socialTable +
    "</td></tr>";
  const offerRows = offers
    .map((o, i) => {
      const hotel = value(o.hotel, "Вариант размещения"),
        image = collectionTableEmailImage(
          o.customImage || o.image || o.sourceImage,
          document
            .querySelectorAll(premium ? ".premium-offer" : ".journal-offer")
            [i]?.querySelector(premium ? ".premium-photo-link img" : ".journal-photo-link img")
        ),
        description = value(o.description),
        guestText = journalGuests(o),
        objectUrl = emailSafeHref(objectDescriptionUrl(o));
      const details = [
        ["Даты заезда", o.date],
        ["Ночей", o.nights],
        ["Состав отдыхающих", guestText],
        ["Номер", o.room],
        ["Питание", o.meal],
        ["Город вылета", o.departureCity],
        ["Перелёт", o.flightIncluded === "yes" ? "Включён" : o.flightIncluded === "no" ? "Не включён" : ""],
        ["Тариф", o.tariff]
      ].filter(([, v]) => value(v));
      const detailRows = details
        .map(
          ([label, v]) =>
            '<tr><td width="38%" valign="top" style="width:38%;padding:7px 6px 7px 0;border-bottom:1px solid ' +
            line +
            ";font:10px/1.5 Arial,Helvetica,sans-serif;letter-spacing:.4px;text-transform:uppercase;color:" +
            muted +
            '">' +
            txt(label) +
            '</td><td valign="top" style="padding:7px 0;border-bottom:1px solid ' +
            line +
            ";font:14px/1.5 " +
            (premium ? "Arial,Helvetica,sans-serif;text-align:right" : serif) +
            ";color:" +
            ink +
            '">' +
            txt(value(v)) +
            "</td></tr>"
        )
        .join("");
      const heading =
        '<tr><td class="tb-editorial-offer-pad" style="padding:16px 24px 12px"><table' +
        table +
        ' style="' +
        fixed +
        '"><tr><td class="tb-editorial-number" width="48" valign="top" style="width:48px;font:italic 52px/1 ' +
        serif +
        ";color:" +
        accent +
        '">' +
        (i + 1) +
        '</td><td valign="top">' +
        (!premium
          ? '<div style="font:10px Arial,Helvetica,sans-serif;letter-spacing:2px;color:' +
            accent +
            '">ВАРИАНТ ' +
            (i + 1) +
            "</div>"
          : "") +
        '<div class="tb-editorial-hotel" style="padding-top:5px;font:25px/1.2 ' +
        serif +
        ";color:" +
        ink +
        '">' +
        txt(hotel) +
        "</div>" +
        (o.location
          ? '<div style="padding-top:6px;font:12px/1.5 Arial,Helvetica,sans-serif;color:' +
            muted +
            '">' +
            txt(o.location) +
            "</div>"
          : "") +
        "</td></tr></table></td></tr>";
      const photo = image
        ? '<tr><td style="padding:' +
          (premium ? "8px" : "0") +
          '"><a href="' +
          objectUrl +
          '"><img src="' +
          image +
          '" width="100%" alt="Фото объекта" style="display:block;width:100%;max-width:100%;height:auto;box-sizing:border-box;border:' +
          (premium ? "1px solid " + accent : "0") +
          '"></a></td></tr>'
        : '<tr><td class="tb-editorial-offer-pad" style="padding:14px;background:' +
          canvas +
          ";color:" +
          muted +
          ';text-align:center;font:12px/1.5 Arial,Helvetica,sans-serif">Фотография объекта недоступна</td></tr>';
      const chars = Array.from(description);
      const descriptionShort = chars.length > 360 ? chars.slice(0, 359).join("").trimEnd() + "…" : description;
      const desc = descriptionShort
        ? '<tr><td class="tb-editorial-offer-pad" style="padding:12px 24px 16px;font:15px/1.7 ' +
          serif +
          ";color:" +
          descInk +
          ";" +
          (premium ? "text-align:center;" : "") +
          '">' +
          txt(descriptionShort) +
          (chars.length > 360
            ? '<br><a href="' +
              objectUrl +
              '" style="display:inline-block;padding:8px 0 0;color:' +
              accent +
              ';font:12px Arial,Helvetica,sans-serif;text-decoration:underline">Подробнее</a>'
            : "") +
          "</td></tr>"
        : "";
      const notes =
        (o.comment
          ? '<tr><td class="tb-editorial-offer-pad" style="padding:12px 24px;background:' +
            noteBg +
            ";font:13px/1.6 Arial,Helvetica,sans-serif;color:" +
            noteInk +
            '"><strong>Комментарий менеджера</strong><br>' +
            txt(o.comment) +
            "</td></tr>"
          : "") +
        (o.cancellation
          ? '<tr><td class="tb-editorial-offer-pad" style="padding:12px 24px;font:13px/1.6 Arial,Helvetica,sans-serif;color:' +
            muted +
            '"><strong>Условия:</strong> ' +
            txt(o.cancellation) +
            "</td></tr>"
          : "");
      const detailsTable = detailRows
        ? '<tr><td class="tb-editorial-offer-pad" style="padding:14px 24px"><table' +
          table +
          ' style="' +
          fixed +
          ";border-top:1px solid " +
          (premium ? line : ink) +
          '">' +
          detailRows +
          "</table></td></tr>"
        : "";
      const price =
        '<tr><td class="tb-editorial-offer-pad" style="padding:16px 24px;border-top:1px solid ' +
        (premium ? line : ink) +
        ";border-bottom:" +
        rule +
        '"><table' +
        table +
        ' style="' +
        fixed +
        '"><tr><td class="tb-editorial-price-cell" width="58%" valign="middle" style="width:58%;padding:0 6px 0 0;' +
        '">' +
        editorialCollectionEmailPrice(o, premium, ink, muted, accent) +
        '<div style="margin:5px 0 0;font:10px/1.5 Arial,Helvetica,sans-serif;color:' +
        muted +
        '">СТОИМОСТЬ ВСЕГО ПРЕДЛОЖЕНИЯ</div></td>' +
        '<td class="tb-editorial-cta-cell" width="42%" align="right" valign="middle" style="width:42%;' +
        '"><a href="' +
        emailSafeHref(bookingInquiryUrl(i)) +
        '" style="display:inline-block;padding:12px 8px;background:' +
        accent +
        ";color:" +
        buttonInk +
        ";text-decoration:none;text-align:center;font:12px/1.4 Arial,Helvetica,sans-serif;text-transform:uppercase;" +
        '">Забронировать</a></td></tr></table></td></tr>';
      return (
        '<tr><td id="journal-email-' +
        i +
        '" style="padding:24px 0 0"><table' +
        table +
        ' style="' +
        fixed +
        ";background:" +
        paper +
        ";color:" +
        ink +
        '">' +
        heading +
        photo +
        desc +
        detailsTable +
        notes +
        price +
        "</table></td></tr>"
      );
    })
    .join("");
  const contacts =
    (phone
      ? '<a href="' +
        emailSafeHref("tel:" + phone.replace(/[^+\d]/g, "")) +
        '" style="display:block;color:' +
        ink +
        ";text-decoration:none;font:13px/1.5 Arial,Helvetica,sans-serif;" +
        wrap +
        '">' +
        txt(phone) +
        "</a>"
      : "") +
    (email
      ? '<a href="' +
        emailSafeHref("mailto:" + email) +
        '" style="display:block;color:' +
        accent +
        ";text-decoration:none;font:12px/1.5 Arial,Helvetica,sans-serif;" +
        wrap +
        '">' +
        txt(email) +
        "</a>"
      : "");
  return (
    editorialCollectionEmailStyle +
    "<table" +
    table +
    ' class="tb-editorial-email" align="center" style="' +
    fixed +
    ";max-width:" +
    (premium ? "620" : "600") +
    "px;margin:0 auto;background:" +
    canvas +
    ";color:" +
    ink +
    ";font-family:Arial,Helvetica,sans-serif;" +
    wrap +
    '">' +
    '<tr><td class="tb-editorial-pad" style="padding:18px 22px;border-bottom:1px solid ' +
    (premium ? line : ink) +
    '"><table' +
    table +
    ' style="' +
    fixed +
    '"><tr><td class="tb-editorial-header-cell" width="44%" valign="middle" style="width:44%;padding:0 8px 0 0;' +
    wrap +
    '">' +
    (logo
      ? '<img src="' +
        logo +
        '" width="130" alt="Логотип организации" style="display:block;width:130px;max-width:100%;height:auto;border:0">'
      : '<strong style="font:16px Arial,Helvetica,sans-serif;color:' +
        ink +
        ";" +
        wrap +
        '">' +
        txt(company) +
        "</strong>") +
    '</td><td class="tb-editorial-header-cell" width="56%" align="right" valign="middle" style="width:56%;' +
    wrap +
    '">' +
    contacts +
    '</td></tr></table></td></tr><tr><td class="tb-editorial-pad" style="padding:38px 26px 26px;text-align:center;' +
    wrap +
    '">' +
    '<div style="font:10px Arial,Helvetica,sans-serif;letter-spacing:3px;color:' +
    accent +
    '">ПОДБОРКА ТУРОВ</div>' +
    '<div class="tb-editorial-heading" style="padding:14px 0 18px;font:italic 38px/1.1 ' +
    serif +
    ";color:" +
    ink +
    ";" +
    wrap +
    '">' +
    txt(value(collection.title, "Подборка отдыха")) +
    "</div>" +
    metaTable +
    "</td></tr>" +
    managerRow +
    '<tr><td class="tb-editorial-offers-pad" style="padding:0 26px 24px"><table' +
    table +
    ' style="' +
    fixed +
    '">' +
    (offerRows ||
      '<tr><td style="padding:20px 12px;font:14px/1.5 Arial,Helvetica,sans-serif;color:' +
        muted +
        '">В подборке пока нет предложений.</td></tr>') +
    "</table></td></tr>" +
    '<tr><td class="tb-editorial-pad" style="padding:28px 26px;text-align:center;' +
    wrap +
    '"><div style="font:italic 24px/1.3 ' +
    serif +
    ";color:" +
    ink +
    '">Не нашли подходящий вариант?</div><p style="font:14px/1.6 ' +
    (premium ? "Arial,Helvetica,sans-serif" : serif) +
    ";color:" +
    ink +
    '">Напишите менеджеру — подберём отдых под ваши пожелания.</p><a href="' +
    emailSafeHref(primaryContact()) +
    '" style="display:inline-block;padding:12px 18px;border:1px solid ' +
    (premium ? accent : ink) +
    ";" +
    (premium ? "background:" + accent + ";" : "") +
    "color:" +
    (premium ? buttonInk : ink) +
    ";text-decoration:none;font:13px Arial,Helvetica,sans-serif;" +
    wrap +
    '">Связаться с менеджером</a></td></tr>' +
    '<tr><td class="tb-editorial-pad" style="padding:18px;text-align:center;border-top:1px solid ' +
    (premium ? line : ink) +
    ";font:11px/1.6 Arial,Helvetica,sans-serif;color:" +
    muted +
    ";" +
    wrap +
    '"><strong style="color:' +
    ink +
    '">' +
    txt(company) +
    "</strong>" +
    (address ? "<br>" + txt(address) : "") +
    (website
      ? '<br><a href="' +
        emailSafeHref(website) +
        '" style="color:' +
        accent +
        ";text-decoration:none;" +
        wrap +
        '">' +
        txt(website.replace(/^https?:\/\//i, "")) +
        "</a>"
      : "") +
    "</td></tr></table>"
  );
}
function premiumManagerContactLinks() {
  const entries = [
    ["telegram", "Telegram"],
    ["whatsapp", "WhatsApp"],
    ["max", "MAX"],
    ["vk", "ВКонтакте"]
  ];
  return entries
    .filter(([key]) => /^https?:\/\//i.test(String(managerSettings[key] || "").trim()))
    .map(
      ([key, label]) =>
        `<a class="client-social-link" href="${esc(String(managerSettings[key]).trim())}" target="_blank" rel="noopener"><span>${label}</span></a>`
    )
    .join("");
}
function premiumOfferPriceMarkup(o) {
  const percent = discountPercent(o);
  if (!percent) return formatOfferPriceMarkup(o);
  const premiumOffer = { ...o, currency: String(o?.currency || "").trim() || "RUB" };
  const original = formatOfferPrice({ ...premiumOffer, discountPercent: 0 }),
    current = formatOfferPrice(premiumOffer);
  return (
    '<span class="tb-discount-price" style="display:inline-flex;align-items:baseline;gap:7px;flex-wrap:wrap"><s style="color:#85818c;font-size:.82em;font-weight:400;text-decoration:line-through">' +
    esc(original) +
    '</s><strong style="font-weight:750;color:#b3261e">' +
    esc(current) +
    '</strong><span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#fce8e6;color:#b3261e;font-size:.72em;font-weight:700;white-space:nowrap">−' +
    percent +
    "%</span></span>"
  );
}
function premiumCollectionHtml(collection, offers) {
  const html = journalCollectionHtml(collection, offers, premiumOfferPriceMarkup).replaceAll("journal-", "premium-");
  const reordered = html
    .replace(
      /(<article class="premium-offer"[^>]*>)(<a class="premium-photo-link"[\s\S]*?<\/a>|<div class="premium-no-photo"[\s\S]*?<\/div>)(<div class="premium-offer-content"><div class="premium-offer-kicker">[\s\S]*?<\/div><h2>[\s\S]*?<\/h2>(?:<div class="premium-location">[\s\S]*?<\/div>)?)/g,
      "$1$3$2"
    )
    .replace(
      /<div class="premium-manager-links">[\s\S]*?<\/div>/,
      `<div class="premium-manager-links">${premiumManagerContactLinks()}</div>`
    );
  return recolorPremiumMarkup(reordered);
}
function premiumEmailBodyHtml(collection) {
  return journalEmailBodyHtml(collection, true);
}
function recolorPremiumMarkup(markup) {
  let html = String(markup)
    .replace(/background:\s*#231f1c/gi, "background:#0a1815")
    .replace(/background:\s*#fffaf0/gi, "background:#0a1815")
    .replace(/background:\s*#fff\b/gi, "background:#10231f")
    .replace(/color:\s*#fff\b/gi, "color:#10231f");
  const colors = {
    "#f6f1e7": "#10231f",
    "#231f1c": "#f3eee2",
    "#b0432a": "#cfae6d",
    "#756c61": "#a9b8b1",
    "#e8dfd1": "#365049",
    "#e6ded2": "#365049",
    "#eee8df": "#365049",
    "#f0a58f": "#cfae6d",
    "#39332e": "#f3eee2",
    "#665532": "#a9b8b1"
  };
  return html.replace(
    /#(?:f6f1e7|231f1c|b0432a|756c61|e8dfd1|e6ded2|eee8df|f0a58f|39332e|665532)/gi,
    (color) => colors[color.toLowerCase()] || color
  );
}
/*
 * Dedicated email markup for Universal and Strict. It must not depend on the
 * sender's viewport, live page styles or script-driven card/price layouts.
 * Fixed-layout presentation tables + inline wrapping form the fallback when
 * a mail client ignores the (optional) mobile stylesheet.
 */
const collectionTableEmailStyle =
  '<style type="text/css">@media only screen and (max-width:480px){.tb-table-email .tb-email-outer-pad{padding:0!important}.tb-table-email .tb-email-pad{padding:16px 12px!important}.tb-table-email .tb-email-heading{font-size:24px!important}.tb-table-email .tb-email-header-cell{display:block!important;width:100%!important;text-align:left!important;padding:5px 0!important}.tb-table-email .tb-email-header-cell img{margin:0!important}.tb-table-email .tb-email-header-cell a{text-align:left!important}.tb-table-email .tb-email-hotel{font-size:21px!important}.tb-table-email .tb-email-price{font-size:23px!important}}</style>';
function collectionTableEmailText(raw) {
  // Break exceptionally long words without changing their text or link target.
  // WBR is a fallback for clients with limited support for overflow-wrap.
  return String(raw ?? "")
    .split(/(\s+)/u)
    .map((part) => {
      const chars = Array.from(part);
      if (/\s/u.test(part)) return esc(part).replace(/\r\n?|\n/g, "<br>");
      if (chars.length <= 20) return esc(part);
      const pieces = [];
      for (let i = 0; i < chars.length; i += 12) pieces.push(esc(chars.slice(i, i + 12).join("")));
      return pieces.join("<wbr>");
    })
    .join("");
}
function collectionTableEmailImage(raw, previewImg, allowManagerPhoto = false) {
  // If the actual offer preview has already failed to load, omit its broken
  // image from the email. Recipients with images disabled still receive ALT.
  if (previewImg && previewImg.complete && !previewImg.naturalWidth) return "";
  const src = String(raw || "").trim();
  // Settings store the manager's portrait as a validated data URL. The send
  // endpoint already hosts supported inline images, keeping delivered MIME small.
  if (allowManagerPhoto && src.length <= 700000 && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src))
    return esc(src);
  return emailImageUrl(src);
}
function collectionTableEmailPrice(o, strict, ink) {
  const discount = discountPercent(o);
  const original = formatOfferPrice({ ...o, discountPercent: 0 });
  const price = formatOfferPrice(o);
  const discounted = discount > 0 && original !== price;
  return (
    (discounted
      ? '<div style="font:14px/1.5 Arial,sans-serif;color:#85818c"><s>' +
        collectionTableEmailText(original) +
        '</s> <span style="font-weight:700;color:#b3261e">−' +
        esc(discount) +
        "%</span></div>"
      : "") +
    '<div class="tb-email-price" style="font:' +
    (strict ? 26 : 30) +
    "px/1.25 Georgia,serif;color:" +
    (discounted ? "#b3261e" : ink) +
    ';overflow-wrap:anywhere;word-break:break-word">' +
    collectionTableEmailText(price) +
    "</div>"
  );
}
function collectionTableEmailBodyHtml(collection, strict = false) {
  const offers = Array.isArray(collection.offers) ? collection.offers : [],
    settings = managerSettings || {},
    ink = strict ? "#14243d" : "#14243b",
    muted = strict ? "#666d78" : "#68788c",
    border = strict ? "#d9dce1" : "#e3e8ef",
    accent = strict ? "#14243d" : "#315b83";
  const table = ' role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"';
  const fixed = "width:100%;table-layout:fixed;border-collapse:collapse";
  const wrap = "overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word";
  const txt = collectionTableEmailText;
  const title = value(collection.title, "Подборка отдыха"),
    company = value(settings.companyName, "Туристическая компания"),
    manager = value(settings.name, "Ваш менеджер"),
    phone = value(settings.phone),
    mail = value(settings.email),
    website = value(settings.website),
    address = value(settings.address),
    welcome =
      value(settings.welcomeText) ||
      "Помогу выбрать подходящий вариант и отвечу на вопросы. Если предложенные варианты не подошли, подберу другие.";
  const logoNode = document.getElementById("clientOrgLogo");
  const logo = collectionTableEmailImage(settings.logo || logoNode?.src, logoNode);
  const avatar = collectionTableEmailImage(
    settings.managerPhoto,
    document.querySelector(".client-manager-avatar img"),
    true
  );
  const headContacts =
    (phone
      ? '<div style="font:14px/1.5 Arial,sans-serif"><a href="' +
        emailSafeHref("tel:" + phone.replace(/[^+\d]/g, "")) +
        '" style="color:' +
        ink +
        ";text-decoration:none;" +
        wrap +
        '">' +
        txt(phone) +
        "</a></div>"
      : "") +
    (mail
      ? '<div style="font:12px/1.5 Arial,sans-serif"><a href="' +
        emailSafeHref("mailto:" + mail) +
        '" style="color:' +
        accent +
        ";text-decoration:none;" +
        wrap +
        '">' +
        txt(mail) +
        "</a></div>"
      : "");
  const socials = [
    ["telegram", "Telegram"],
    ["whatsapp", "WhatsApp"],
    ["max", "MAX"],
    ["vk", "ВКонтакте"]
  ].filter(([key]) => /^https?:\/\//i.test(String(settings[key] || "").trim()));
  const socialTable = socials.length
    ? "<table" +
      table +
      ' style="' +
      fixed +
      ';margin:10px 0 0">' +
      socials
        .reduce((rows, [key, label], index) => {
          const icon = emailImageUrl(new URL("/icons/" + key + ".png", location.origin).href);
          if (index % 2 === 0) rows.push("<tr>");
          rows.push(
            '<td width="50%" valign="top" style="width:50%;padding:4px 2px;font:700 12px/1.4 Arial,sans-serif;' +
              wrap +
              '">' +
              '<a href="' +
              emailSafeHref(settings[key]) +
              '" style="display:block;padding:7px 4px;color:' +
              accent +
              ";text-decoration:none;text-align:center;" +
              wrap +
              (strict ? ";background:#f3f4f6" : ";background:#eef2f7;border:1px solid #e2eaf2;border-radius:18px") +
              '">' +
              (icon
                ? '<img src="' +
                  icon +
                  '" width="16" height="16" alt="" style="display:inline-block;width:16px;height:16px;vertical-align:middle;border:0;margin:0 4px 0 0">'
                : "") +
              esc(label) +
              "</a></td>"
          );
          if (index % 2 === 1) rows.push("</tr>");
          else if (index === socials.length - 1) rows.push("<td></td></tr>");
          return rows;
        }, [])
        .join("") +
      "</table>"
    : "";
  const managerBlock =
    "<table" +
    table +
    ' style="' +
    fixed +
    ';margin:0 0 20px"><tr><td class="tb-email-pad" style="padding:16px;background:' +
    (strict ? "#f3f4f6;border-top:2px solid " + ink : "#f5f7fa;border:1px solid " + border + ";border-radius:10px") +
    ";" +
    wrap +
    '">' +
    (!strict && avatar
      ? '<img src="' +
        avatar +
        '" width="52" height="52" alt="Фото менеджера" style="display:block;width:52px;height:52px;max-width:100%;object-fit:cover;border:0;border-radius:50%;margin:0 0 9px">'
      : "") +
    '<div style="font:' +
    (strict ? "19px/1.4 Georgia,serif" : "700 18px/1.35 Arial,sans-serif") +
    ";color:" +
    ink +
    ";" +
    wrap +
    '">' +
    txt(manager) +
    '</div><div style="margin:8px 0 0;font:14px/1.55 Arial,sans-serif;color:' +
    (strict ? "#333" : muted) +
    ";" +
    wrap +
    '">' +
    txt(welcome) +
    "</div>" +
    socialTable +
    "</td></tr></table>";
  const cards = offers
    .map((o, i) => {
      const hotel = value(o.hotel, "Вариант размещения"),
        locationText = value(o.location),
        description = value(o.description),
        comment = value(o.comment),
        terms = value(o.cancellation),
        guestText = [o.adults ? o.adults + " взрослых" : "", childrenLabel(o)].filter(Boolean).join(" + "),
        flight =
          o.flightIncluded === "yes"
            ? strict
              ? "С перелётом"
              : "Включён"
            : o.flightIncluded === "no"
              ? strict
                ? "Без перелёта"
                : "Не включён"
              : "";
      const fields = strict
        ? [
            ["Номер", o.room],
            ["Питание", o.meal],
            ["Тариф", o.tariff],
            ["Начало тура", o.date],
            ["Ночей", o.nights],
            ["Туристы", guestText],
            ["Город вылета", o.departureCity],
            ["Перелёт", flight]
          ]
        : [
            ["Дата начала тура", o.date],
            ["Количество ночей", o.nights],
            ["Туристы", guestText],
            ["Номер", o.room],
            ["Питание", o.meal],
            ["Город вылета", o.departureCity],
            ["Перелёт", flight],
            ["Тариф", o.tariff]
          ];
      const details = fields
        .filter(([, val]) => value(val))
        .map(
          ([label, val]) =>
            '<tr><td width="38%" valign="top" style="width:38%;padding:7px 6px 7px 0;border-bottom:1px solid ' +
            border +
            ";font:12px/1.4 Arial,sans-serif;color:" +
            muted +
            ";" +
            wrap +
            '">' +
            txt(label) +
            '</td><td valign="top" style="padding:7px 0;border-bottom:1px solid ' +
            border +
            ";font:" +
            (strict ? "700 " : "") +
            "13px/1.45 Arial,sans-serif;color:#263b59;" +
            wrap +
            '">' +
            txt(value(val)) +
            "</td></tr>"
        )
        .join("");
      const previewCard = document.querySelectorAll(strict ? ".strict-offer" : ".universal-offer")[i];
      const previewImg = previewCard?.querySelector(strict ? ".strict-photo img" : ".universal-image-link img");
      const src = collectionTableEmailImage(o.customImage || o.image || o.sourceImage, previewImg);
      const objectUrl = emailSafeHref(objectDescriptionUrl(o));
      const photo = src
        ? '<a href="' +
          objectUrl +
          '" style="display:block;margin:0 0 12px;text-decoration:none"><img src="' +
          src +
          '" width="100%" alt="Фото объекта" style="display:block;width:100%;max-width:100%;height:auto;border:0;' +
          (strict ? "" : "border-radius:7px") +
          '"></a>'
        : '<div style="margin:0 0 12px;padding:13px;background:#f3f4f6;font:12px/1.5 Arial,sans-serif;color:' +
          muted +
          ';text-align:center">Фотография объекта недоступна</div>';
      const heading =
        (strict
          ? '<div style="margin:0 0 5px;color:' +
            muted +
            ';font:12px/1.5 Arial,sans-serif">Вариант ' +
            (i + 1) +
            "</div>"
          : "") +
        '<div class="tb-email-hotel" style="font:' +
        (strict ? "21" : "26") +
        "px/1.3 Georgia,serif;color:" +
        ink +
        ";margin:0 0 6px;" +
        wrap +
        '"><a href="' +
        objectUrl +
        '" style="color:' +
        ink +
        ";text-decoration:none;" +
        wrap +
        '">' +
        txt(hotel) +
        "</a></div>" +
        (locationText
          ? '<div style="font:13px/1.5 Arial,sans-serif;color:' +
            muted +
            ";margin:0 0 12px;" +
            wrap +
            '">' +
            txt(locationText) +
            "</div>"
          : "");
      const chars = Array.from(description);
      const excerpt = chars.length > 360 ? chars.slice(0, 359).join("").trimEnd() + "…" : description;
      const desc = excerpt
        ? '<div style="margin:0 0 14px;font:14px/1.55 Arial,sans-serif;color:' +
          (strict ? "#333" : "#536477") +
          ";" +
          wrap +
          '">' +
          (!strict
            ? '<div style="font:700 11px/1.4 Arial,sans-serif;color:' + muted + ';margin:0 0 7px">ОБ ОБЪЕКТЕ</div>'
            : "") +
          txt(excerpt) +
          "</div>"
        : "";
      const notes =
        (comment
          ? '<div style="margin:0 0 12px;padding:10px;background:#f5f7fa;font:13px/1.55 Arial,sans-serif;color:#536477;' +
            wrap +
            '"><strong style="color:' +
            accent +
            '">Комментарий менеджера:</strong> ' +
            txt(comment) +
            "</div>"
          : "") +
        (terms
          ? '<div style="margin:0 0 12px;font:13px/1.55 Arial,sans-serif;color:' +
            muted +
            ";" +
            wrap +
            '"><strong>Условия:</strong> ' +
            txt(terms) +
            "</div>"
          : "");
      const detailsTable = details
        ? "<table" + table + ' style="' + fixed + ';margin:0 0 14px">' + details + "</table>"
        : "";
      const caption = strict ? (o.nights ? "за " + value(o.nights) + " ночей" : "") : "Стоимость всего предложения";
      const price =
        "<table" +
        table +
        ' style="' +
        fixed +
        ";border-top:1px solid " +
        border +
        '"><tr><td style="padding:12px 0 10px;' +
        wrap +
        '">' +
        collectionTableEmailPrice(o, strict, ink) +
        (caption
          ? '<div style="font:12px/1.4 Arial,sans-serif;color:' +
            muted +
            ";margin:4px 0 0;" +
            wrap +
            '">' +
            txt(caption) +
            "</div>"
          : "") +
        '</td></tr><tr><td align="center" bgcolor="' +
        ink +
        '" style="background:' +
        ink +
        (strict ? "" : ";border-radius:6px") +
        '"><a href="' +
        emailSafeHref(bookingInquiryUrl(i)) +
        '" style="display:block;padding:13px 10px;color:#fff;text-decoration:none;text-align:center;font:700 13px/1.4 Arial,sans-serif;' +
        wrap +
        '">Забронировать</a></td></tr></table>';
      return (
        "<table" +
        table +
        ' style="' +
        fixed +
        ";margin:0 0 18px;background:#fff;" +
        (strict ? "border-top:1px solid " + border : "border:1px solid #e1e6ec;border-radius:10px") +
        '"><tr><td class="tb-email-pad" style="padding:16px;' +
        wrap +
        '">' +
        (strict ? photo + heading + desc + notes + detailsTable : heading + photo + detailsTable + desc + notes) +
        price +
        "</td></tr></table>"
      );
    })
    .join("");
  const first = offers[0] || {};
  const rawDate = value(first.date);
  const arrival = rawDate
    ? rawDate
        .split(/\s+(?:по|–|—|-)\s+/i)[0]
        .replace(/^с\s*/i, "")
        .trim()
    : "";
  const meta = strict
    ? [arrival ? "🗓️ Заезд: " + arrival : "", first.nights ? "🌙 " + first.nights + " ночей" : ""]
        .filter(Boolean)
        .join(" · ")
    : "";
  const footer =
    '<tr><td class="tb-email-pad" align="center" style="padding:18px 12px;border-top:1px solid ' +
    border +
    ";font:12px/1.6 Arial,sans-serif;color:" +
    muted +
    ";" +
    wrap +
    '">' +
    (company ? '<strong style="color:' + ink + '">' + txt(company) + "</strong>" : "") +
    (address ? "<br>" + txt(address) : "") +
    (strict && socials.length ? socialTable : "") +
    (website
      ? '<br><a href="' +
        emailSafeHref(website) +
        '" style="color:' +
        accent +
        ";" +
        wrap +
        '">' +
        txt(website.replace(/^https?:\/\//i, "")) +
        "</a>"
      : "") +
    "</td></tr>";
  const last =
    strict && primaryContact() !== "#"
      ? '<div style="margin:20px 0;font:14px/1.5 Arial,sans-serif;text-align:center;' +
        wrap +
        '"><strong>Не нашли подходящий вариант?</strong><br>Напишите менеджеру — подберём отдых под ваши пожелания.<br><a href="' +
        emailSafeHref(primaryContact()) +
        '" style="color:' +
        accent +
        ';font-weight:700">Связаться с менеджером</a></div>'
      : "";
  return (
    collectionTableEmailStyle +
    "<table" +
    table +
    ' class="tb-table-email" style="' +
    fixed +
    ";background:" +
    (strict ? "#e9eaed" : "#f3f5f8") +
    ';color:#263b59"><tr><td align="center" class="tb-email-outer-pad" style="padding:0 8px"><table' +
    table +
    ' style="' +
    fixed +
    ";max-width:" +
    (strict ? 600 : 680) +
    'px;margin:0 auto;background:#fff"><tr><td class="tb-email-pad" style="border-top:4px solid ' +
    ink +
    ";" +
    (strict ? "border-bottom:1px solid " + border + ";" : "") +
    'padding:18px"><table' +
    table +
    ' style="' +
    fixed +
    '"><tr><td class="tb-email-header-cell" width="42%" valign="middle" style="width:42%;padding:0 8px 0 0;' +
    wrap +
    '">' +
    (logo
      ? '<img src="' +
        logo +
        '" width="' +
        (strict ? 140 : 160) +
        '" alt="Логотип организации"' +
        ' style="display:block;width:' +
        (strict ? 140 : 160) +
        'px;max-width:100%;height:auto;border:0">'
      : '<strong style="font:700 15px/1.4 Arial,sans-serif;color:' +
        ink +
        ";" +
        wrap +
        '">' +
        txt(company) +
        "</strong>") +
    '</td><td class="tb-email-header-cell" align="right" width="58%" valign="middle" style="width:58%;' +
    wrap +
    '">' +
    headContacts +
    "</td></tr></table></td></tr>" +
    '<tr><td class="tb-email-pad" style="padding:22px 18px 0;text-align:' +
    (strict ? "left" : "center") +
    ";" +
    wrap +
    '"><div class="tb-email-heading" style="font:' +
    (strict ? "28" : "32") +
    "px/1.25 Georgia,serif;color:" +
    ink +
    ";margin:0 0 12px;" +
    wrap +
    '">' +
    txt(title) +
    "</div>" +
    (meta
      ? '<div style="margin:0 0 12px;font:14px/1.5 Arial,sans-serif;color:' +
        muted +
        ";" +
        wrap +
        '">' +
        txt(meta) +
        "</div>"
      : "") +
    '</td></tr><tr><td class="tb-email-pad" style="padding:0 18px 18px">' +
    managerBlock +
    (cards ||
      '<div style="font:14px/1.5 Arial,sans-serif;color:' + muted + '">В подборке пока нет предложений.</div>') +
    last +
    "</td></tr>" +
    footer +
    "</table></td></tr></table>"
  );
}
const atlasCollectionEmailStyle =
  '<style type="text/css">@media only screen and (max-width:480px){.tb-atlas-email .tb-atlas-pad{padding:14px 10px!important}.tb-atlas-email .tb-atlas-title{font-size:25px!important}.tb-atlas-email .tb-atlas-hotel{font-size:20px!important}.tb-atlas-email .tb-atlas-stack{display:block!important;width:100%!important;box-sizing:border-box!important}.tb-atlas-email .tb-atlas-head{text-align:left!important;padding:4px 0!important}.tb-atlas-email .tb-atlas-price{padding:0 0 12px!important}.tb-atlas-email .tb-atlas-cta a{display:block!important}}</style>';

// Atlas is an email-native vertical list, never a copy of the horizontal rail
// or the sender's computed viewport styles. Fixed tables and inline wrapping
// keep all offers readable even when a mail client removes the media rules.
function atlasEmailBodyHtml(collection) {
  const offers = Array.isArray(collection.offers) ? collection.offers : [];
  const settings = managerSettings || {};
  const txt = collectionTableEmailText;
  const fixed =
    'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse"';
  const ink = "#333541",
    accent = "#62647d",
    muted = "#666779",
    surface = "#f4f4f5",
    border = "#e2e1e6";
  const wrap = "overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word";
  const company = value(settings.companyName, "Туристическая компания");
  const manager = value(settings.name, "Ваш менеджер");
  const logoNode = document.getElementById("clientOrgLogo");
  // Atlas has no default service logo: use the organization name instead.
  const logo = logoNode?.hidden ? "" : collectionTableEmailImage(settings.logo, logoNode);
  // The web renderer removes a failed avatar; preserve that error state for
  // the mail generator so an unavailable external portrait is not re-added.
  const avatar =
    document.querySelector(".atlas-manager")?.dataset?.managerPhotoError === "1"
      ? ""
      : collectionTableEmailImage(settings.managerPhoto, document.querySelector(".client-manager-avatar img"), true);
  const phone = value(settings.phone),
    mail = value(settings.email),
    address = value(settings.address),
    website = value(settings.website);
  const contacts = [
    phone
      ? `<a href="${emailSafeHref("tel:" + phone.replace(/[^+\d]/g, ""))}" style="color:${ink};text-decoration:none">${txt(phone)}</a>`
      : "",
    mail
      ? `<a href="${emailSafeHref("mailto:" + mail)}" style="color:${accent};text-decoration:none">${txt(mail)}</a>`
      : ""
  ]
    .filter(Boolean)
    .join("<br>");
  const socialRows = [
    ["telegram", "Telegram"],
    ["whatsapp", "WhatsApp"],
    ["max", "MAX"],
    ["vk", "ВКонтакте"]
  ]
    .filter(([key]) => /^https?:\/\//i.test(String(settings[key] || "").trim()))
    .reduce((rows, [key, label], i, links) => {
      if (i % 2 === 0) rows.push("<tr>");
      const icon = emailImageUrl(new URL("/icons/" + key + ".png", location.origin).href);
      rows.push(
        `<td width="50%" style="padding:4px 3px"><a href="${emailSafeHref(settings[key])}" style="display:block;padding:7px 4px;border:1px solid #e1e0e8;background:#faf9fb;border-radius:6px;color:#55586e;text-align:center;text-decoration:none;font:12px/1.5 Arial,sans-serif">${icon ? `<img src="${icon}" width="16" height="16" alt="" style="display:inline-block;width:16px;height:16px;vertical-align:middle;border:0">&nbsp;&nbsp;` : ""}<span style="vertical-align:middle">${txt(label)}</span></a></td>`
      );
      if (i % 2 === 1) rows.push("</tr>");
      else if (i === links.length - 1) rows.push('<td width="50%"></td></tr>');
      return rows;
    }, [])
    .join("");
  const first = offers[0] || {};
  const common = (read) => {
    const initial = read(first);
    return initial && offers.every((offer) => read(offer) === initial) ? initial : "";
  };
  const meta = [common((offer) => value(offer.date)), common(journalGuests)].filter(Boolean).map(txt).join(" · ");
  const welcome = value(settings.welcomeText, "Помогу выбрать подходящий вариант и отвечу на вопросы.");
  const offerRows = offers
    .map((o, i) => {
      const hotel = value(o.hotel, "Вариант размещения");
      const objectUrl = emailSafeHref(objectDescriptionUrl(o));
      const image = collectionTableEmailImage(
        o.customImage || o.image || o.sourceImage,
        document.querySelectorAll(".client-offer")[i]?.querySelector(".client-photo-wrap img")
      );
      const description = Array.from(value(o.description));
      const excerpt =
        description.length > 360 ? description.slice(0, 359).join("").trimEnd() + "…" : description.join("");
      const fields = [
        ["Даты поездки", o.date],
        ["Ночей", o.nights],
        ["Туристы", journalGuests(o)],
        ["Номер", o.room],
        ["Питание", o.meal],
        ["Город вылета", o.departureCity],
        ["Перелёт", o.flightIncluded === "yes" ? "С перелётом" : o.flightIncluded === "no" ? "Без перелёта" : ""],
        ["Тариф", o.tariff]
      ].filter(([, v]) => value(v));
      const facts = fields
        .reduce((rows, [label, v], index) => {
          if (index % 2 === 0) rows.push("<tr>");
          rows.push(
            `<td width="50%" valign="top" style="padding:4px"><div style="background:#f8f8fa;border:1px solid #e9e9ee;border-radius:6px;padding:8px">${txt(label)}<br><strong style="font-size:13px;color:${ink}">${txt(value(v))}</strong></div></td>`
          );
          if (index % 2 === 1) rows.push("</tr>");
          else if (index === fields.length - 1) rows.push('<td width="50%"></td></tr>');
          return rows;
        }, [])
        .join("");
      const photo = image
        ? `<a href="${objectUrl}"><img src="${image}" width="100%" alt="Фото объекта" style="display:block;width:100%;max-width:100%;height:auto;border:0;border-radius:8px"></a>`
        : `<div style="padding:18px 8px;background:#ebeaf0;color:${muted};text-align:center;font:12px/1.4 Arial,sans-serif">Фотография объекта недоступна</div>`;
      return `<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;background:#fff;border:1px solid ${border};border-radius:12px"><tr><td class="tb-atlas-pad" style="padding:16px"><div style="font:700 11px/1.4 Arial,sans-serif;color:${muted};margin:0 0 10px">ВАРИАНТ ${String(i + 1).padStart(2, "0")}</div><div class="tb-atlas-photo">${photo}</div><div class="tb-atlas-description" style="background:#f6f5f8;padding:12px"><div class="tb-atlas-hotel" style="font:700 22px/1.25 Arial,sans-serif"><a href="${objectUrl}" style="color:${ink};text-decoration:none">${txt(hotel)}</a></div>${o.location ? `<div style="margin:6px 0 0;font:12px/1.5 Arial,sans-serif;color:${muted}">${txt(o.location)}</div>` : ""}${excerpt ? `<div style="margin:10px 0 0;font:13px/1.55 Arial,sans-serif;color:#555766">${txt(excerpt)}</div>` : ""}<div style="margin:10px 0 0;font:700 12px/1.4 Arial,sans-serif"><a href="${objectUrl}" style="color:${accent};text-decoration:underline">Подробнее об отеле</a></div></div>${facts ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="tb-atlas-facts" style="width:100%;table-layout:fixed;border-collapse:collapse;font:12px/1.4 Arial,sans-serif;color:${muted}">${facts}</table>` : ""}${o.comment ? `<div style="margin:10px 0 0;padding:10px;background:#f3f2f6;border:1px solid #e4e3e9;border-radius:6px;color:#535569;font:13px/1.5 Arial,sans-serif"><strong>Информация от менеджера</strong><br>${txt(o.comment)}</div>` : ""}${o.cancellation ? `<div style="margin:10px 0 0;padding:10px;background:#f8f8fa;border-radius:6px;color:#535569;font:13px/1.5 Arial,sans-serif"><strong>Условия</strong><br>${txt(o.cancellation)}</div>` : ""}<div style="margin:14px 0 0;border-top:1px solid #e4e3e9;padding:12px 0 0"><table ${fixed}><tr><td class="tb-atlas-stack tb-atlas-price" width="56%" valign="middle" style="width:56%"><div style="font:12px/1.4 Arial,sans-serif;color:${muted}">Стоимость всего предложения</div>${modernCollectionEmailPrice(o, "#38394c")}</td><td class="tb-atlas-stack tb-atlas-cta" width="44%" valign="middle" style="width:44%"><a href="${emailSafeHref(bookingInquiryUrl(i))}" style="display:block;background:${accent};border-radius:8px;padding:12px 6px;text-align:center;text-decoration:none;color:#fff;font:700 14px/1.4 Arial,sans-serif">Забронировать</a></td></tr></table></div></td></tr></table></td></tr>`;
    })
    .join("");
  return `${atlasCollectionEmailStyle}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" align="center" class="tb-atlas-email" style="width:100%;max-width:620px;margin:0 auto;table-layout:fixed;border-collapse:collapse;background:${surface};font-family:Arial,sans-serif;color:${ink};${wrap}"><tr><td class="tb-atlas-pad" style="padding:18px"><table ${fixed}><tr><td class="tb-atlas-stack tb-atlas-head" width="44%" valign="middle" style="width:44%">${logo ? `<img src="${logo}" width="130" alt="Логотип организации" style="display:block;width:130px;max-width:100%;height:auto;border:0">` : `<strong style="color:#3f4054;font:700 18px/1.3 Arial,sans-serif">${txt(company)}</strong>`}</td><td class="tb-atlas-stack tb-atlas-head" width="56%" valign="middle" align="right" style="width:56%;font:13px/1.6 Arial,sans-serif">${contacts}</td></tr></table></td></tr><tr><td class="tb-atlas-pad" style="padding:0 16px 14px"><div style="background:#edebf1;border:1px solid #e1dfe8;border-radius:12px;padding:20px 16px"><div style="font:700 11px/1.4 Arial,sans-serif;color:${muted}">ПЕРСОНАЛЬНАЯ ПОДБОРКА ОТДЫХА</div><div class="tb-atlas-title" style="margin:8px 0 0;font:700 32px/1.2 Arial,sans-serif;color:#35354a">${txt(value(collection.title, "Подборка отдыха"))}</div><div class="tb-atlas-meta" style="margin:10px 0 0;font:13px/1.5 Arial,sans-serif;color:#636579">${meta ? meta + " · " : ""}Вариантов: ${offers.length}</div></div></td></tr><tr><td class="tb-atlas-pad" style="padding:0 16px 14px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;background:#fff;border:1px solid #e0e0e5;border-radius:10px"><tr><td style="padding:14px"><table ${fixed}><tr>${avatar ? `<td width="56" valign="top"><img src="${avatar}" width="48" height="48" alt="Фото менеджера" style="display:block;width:48px;height:48px;border-radius:50%;object-fit:cover;border:0"></td>` : ""}<td valign="top"><div style="font:700 10px/1.4 Arial,sans-serif;color:${muted}">ВАШ МЕНЕДЖЕР</div><div style="margin:4px 0;font:700 16px/1.4 Arial,sans-serif">${txt(manager)}</div><div style="font:13px/1.5 Arial,sans-serif;color:#535667">${txt(welcome)}</div></td></tr></table>${socialRows ? `<table ${fixed} class="tb-atlas-socials">${socialRows}</table>` : ""}</td></tr></table></td></tr><tr><td class="tb-atlas-pad" style="padding:8px 16px 0"><div style="font:700 17px/1.4 Arial,sans-serif;margin:0 0 10px">Предложения для вас</div><table ${fixed}>${offerRows || '<tr><td style="padding:20px;font:14px/1.5 Arial,sans-serif">В подборке пока нет предложений.</td></tr>'}</table></td></tr><tr><td class="tb-atlas-pad" style="padding:12px 16px;text-align:center;font:13px/1.5 Arial,sans-serif"><strong>Не нашли подходящий вариант?</strong><div style="margin:8px 0 12px">Напишите менеджеру — подберём отдых под ваши пожелания.</div><a href="${emailSafeHref(primaryContact())}" style="display:inline-block;background:${accent};border-radius:8px;padding:12px 16px;color:#fff;text-decoration:none;font:700 13px/1.4 Arial,sans-serif">Связаться с менеджером</a></td></tr><tr><td class="tb-atlas-pad" style="padding:18px;text-align:center;color:#777986;font:12px/1.6 Arial,sans-serif"><strong>${txt(company)}</strong>${address ? "<br>" + txt(address) : ""}${website ? `<br><a href="${emailSafeHref(website)}" style="color:${accent};text-decoration:none">${txt(website.replace(/^https?:\/\//i, ""))}</a>` : ""}</td></tr></table>`;
}

// The itinerary is derived only from dates and duration actually supplied.
// Explicit ranges retain their endpoints; a valid full start date plus an
// integer number of nights can be used to calculate the checkout date in UTC.
function routeDateFields(o) {
  const raw = value(o.date);
  const nights = value(o.nights);
  const count = /^\d+$/.test(nights) ? Number(nights) : 0;
  let start = "",
    end = "";
  const parts = raw.replace(/^с\s+/i, "").split(/\s+(?:по|до|–|—|-)\s+/i);
  if (parts.length === 2 && parts.every(Boolean)) [start, end] = parts;
  else if (/^\d{2}\.\d{2}\.\d{4}$/.test(raw) && count > 0 && count <= 3650) {
    const [day, month, year] = raw.split(".").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCDate() === day && date.getUTCMonth() === month - 1 && date.getUTCFullYear() === year) {
      start = raw;
      date.setUTCDate(date.getUTCDate() + count);
      end = [date.getUTCDate(), date.getUTCMonth() + 1, date.getUTCFullYear()]
        .map((n, i) => String(n).padStart(i === 2 ? 4 : 2, "0"))
        .join(".");
    }
  }
  const word =
    count % 10 === 1 && count % 100 !== 11
      ? "ночь"
      : count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14)
        ? "ночи"
        : "ночей";
  const duration = nights ? (count ? nights + " " + word : nights) : "";
  return [
    start ? ["Заезд", start] : raw ? ["Даты поездки", raw] : null,
    duration ? ["Продолжительность", duration] : null,
    end ? ["Выезд", end] : null
  ].filter(Boolean);
}
function routeFactFields(o) {
  return [
    ["guests", "Туристы", journalGuests(o)],
    ["room", "Номер", value(o.room)],
    ["meal", "Питание", value(o.meal)],
    [
      "flight",
      "Вылет",
      [
        value(o.departureCity),
        o.flightIncluded === "yes" ? "С перелётом" : o.flightIncluded === "no" ? "Без перелёта" : ""
      ]
        .filter(Boolean)
        .join(" · ")
    ],
    ["tariff", "Тариф", value(o.tariff)],
    ["terms", "Условия", value(o.cancellation)]
  ].filter(([, , text]) => text);
}
const routeCollectionEmailStyle =
  '<style type="text/css">@media only screen and (max-width:480px){.tb-route-email .tb-route-pad{padding:10px!important}.tb-route-email .tb-route-title{font-size:24px!important}.tb-route-email .tb-route-hotel{font-size:17px!important}.tb-route-email .tb-route-stack{display:block!important;width:100%!important;box-sizing:border-box!important}.tb-route-email .tb-route-head{text-align:left!important;padding:4px 0!important}.tb-route-email .tb-route-date{padding:9px 5px!important}.tb-route-email .tb-route-date strong{font-size:13px!important}.tb-route-email .tb-route-duration-badge{padding:5px 6px!important;font-size:11px!important}}</style>';
function routeEmailBodyHtml(collection) {
  const offers = Array.isArray(collection.offers) ? collection.offers : [];
  const settings = managerSettings || {};
  const txt = collectionTableEmailText;
  const fixed =
    'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse"';
  const dark = "#293344",
    gold = "#e9b33e",
    ink = "#292f3b",
    muted = "#69635a",
    surface = "#f8f6f1",
    border = "#ded9cc";
  const wrap = "overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word";
  const company = value(settings.companyName, "Туристическая компания");
  const manager = value(settings.name, "Ваш менеджер");
  const logoNode = document.getElementById("clientOrgLogo");
  const logo = logoNode?.hidden ? "" : collectionTableEmailImage(settings.logo, logoNode);
  const avatar =
    document.querySelector(".route-manager")?.dataset?.managerPhotoError === "1"
      ? ""
      : collectionTableEmailImage(settings.managerPhoto, document.querySelector(".client-manager-avatar img"), true);
  const phone = value(settings.phone),
    mail = value(settings.email);
  const address = value(settings.address),
    website = value(settings.website);
  const contacts = [
    phone
      ? `<a href="${emailSafeHref("tel:" + phone.replace(/[^+\d]/g, ""))}" style="color:${ink};text-decoration:none">${txt(phone)}</a>`
      : "",
    mail
      ? `<a href="${emailSafeHref("mailto:" + mail)}" style="color:${ink};text-decoration:none">${txt(mail)}</a>`
      : ""
  ]
    .filter(Boolean)
    .join("<br>");
  const socialRows = [
    ["telegram", "Telegram"],
    ["whatsapp", "WhatsApp"],
    ["max", "MAX"],
    ["vk", "ВКонтакте"]
  ]
    .filter(([key]) => /^https?:\/\//i.test(value(settings[key])))
    .reduce((rows, [key, label], i, links) => {
      if (i % 2 === 0) rows.push("<tr>");
      rows.push(
        `<td width="50%" style="padding:3px"><a href="${emailSafeHref(settings[key])}" style="display:block;text-align:center;padding:8px 4px;color:${ink};border-bottom:1px solid #b6aba0;text-decoration:none;font:700 12px/1.4 Arial,sans-serif">${txt(label)}</a></td>`
      );
      if (i % 2 === 1) rows.push("</tr>");
      else if (i === links.length - 1) rows.push('<td width="50%"></td></tr>');
      return rows;
    }, [])
    .join("");
  const first = offers[0] || {};
  const common = (read) => (read(first) && offers.every((o) => read(o) === read(first)) ? read(first) : "");
  const meta = [common((o) => value(o.date)), common(journalGuests)].filter(Boolean).map(txt).join(" · ");
  const welcome = value(settings.welcomeText, "Помогу выбрать подходящий вариант и отвечу на вопросы.");
  const offerRows = offers
    .map((o, i) => {
      const hotel = value(o.hotel, "Вариант размещения");
      const href = emailSafeHref(objectDescriptionUrl(o));
      const image = collectionTableEmailImage(
        o.customImage || o.image || o.sourceImage,
        document.querySelectorAll(".client-offer")[i]?.querySelector(".client-photo-wrap img")
      );
      const chars = Array.from(value(o.description));
      const description = chars.length > 360 ? chars.slice(0, 359).join("").trimEnd() + "…" : chars.join("");
      const dates = routeDateFields(o);
      const dateCells = dates
        .map(([label, text]) => {
          const duration = label === "Продолжительность";
          const align = duration ? "center" : label === "Выезд" ? "right" : "left";
          const width = dates.length === 3 ? (duration ? 28 : 36) : 100 / dates.length;
          if (duration)
            return `<td class="tb-route-date-duration" width="${width}%" align="center" valign="middle" style="padding:8px 3px;text-align:center"><span class="tb-route-duration-badge" style="display:inline-block;background:#f4ce79;border-radius:3px;padding:6px 8px;color:#58400a;font:700 12px/1.4 Arial,sans-serif">${txt(text)}</span></td>`;
          return `<td class="tb-route-date" width="${width}%" align="${align}" valign="middle" style="padding:11px 8px;text-align:${align};font:11px/1.4 Arial,sans-serif;color:${muted}">${txt(label)}<br><strong style="display:block;margin:4px 0 0;font:700 16px/1.2 Arial,sans-serif;color:${ink}">${txt(text)}</strong></td>`;
        })
        .join("");
      const dateTable = dateCells
        ? `<table class="tb-route-dates" role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;border-collapse:collapse;background:#fff;border:1px solid #e5dbc9;margin:0 0 12px"><tr>${dateCells}</tr></table>`
        : "";
      const fields = routeFactFields(o);
      const facts = fields
        .reduce((rows, [, label, text], j) => {
          if (j % 2 === 0) rows.push("<tr>");
          rows.push(
            `<td width="50%" valign="top" style="padding:8px 6px;border-bottom:1px solid #e9e1d3;font:11px/1.4 Arial,sans-serif;color:${muted}">${txt(label)}<br><strong style="font-size:13px;color:${ink}">${txt(text)}</strong></td>`
          );
          if (j % 2 === 1) rows.push("</tr>");
          else if (j === fields.length - 1) rows.push('<td width="50%"></td></tr>');
          return rows;
        }, [])
        .join("");
      const photo = image
        ? `<a href="${href}"><img src="${image}" alt="Фото объекта" width="100%" style="display:block;width:100%;height:auto;border:0"></a>`
        : `<div style="background:#eee9dd;text-align:center;padding:16px;color:${muted};font:12px/1.4 Arial,sans-serif">Фотография объекта недоступна</div>`;
      return `<tr><td style="padding:0 0 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;table-layout:fixed;background:#fff;border:1px solid ${border};border-radius:4px"><tr><td style="background:${dark};padding:14px 12px"><table ${fixed}><tr><td width="37" valign="middle" style="color:#f6d17d;font:700 20px/1.2 Arial,sans-serif;border-right:1px solid #596170">${String(i + 1).padStart(2, "0")}</td><td valign="middle" style="padding-left:12px;color:#fff"><div class="tb-route-hotel" style="font:700 21px/1.25 Arial,sans-serif"><a href="${href}" style="color:#fff;text-decoration:none">${txt(hotel)}</a></div>${o.location ? `<div style="color:#dce1eb;font:12px/1.5 Arial,sans-serif;margin:5px 0 0">${txt(o.location)}</div>` : ""}</td></tr></table></td></tr><tr><td class="tb-route-pad" style="padding:14px">${photo}${description ? `<div style="margin:10px 0;font:13px/1.55 Arial,sans-serif;color:#555f69">${txt(description)}</div>` : ""}<div style="margin:10px 0 0;font:700 12px/1.4 Arial,sans-serif"><a href="${href}" style="color:#94630c;text-decoration:underline">Подробнее об отеле</a></div></td></tr>${dates.length || facts || o.comment ? `<tr><td class="tb-route-pad" style="padding:12px;background:#faf7ed;border-top:1px dashed #d9cdb6">${dateTable}${facts ? `<table ${fixed}>${facts}</table>` : ""}${o.comment ? `<div style="margin:10px 0 0;background:#f9efcf;border-left:3px solid #e5b953;padding:10px;font:12px/1.5 Arial,sans-serif;color:#5a5043"><strong>Комментарий менеджера</strong><br>${txt(o.comment)}</div>` : ""}</td></tr>` : ""}<tr><td class="tb-route-pad" style="padding:14px;border-top:1px dashed #d9cdb6"><table ${fixed}><tr><td class="tb-route-stack" width="56%" valign="middle" style="padding:0 0 8px"><div style="font:12px/1.4 Arial,sans-serif;color:${muted}">Стоимость всего предложения</div>${modernCollectionEmailPrice(o, dark)}</td><td class="tb-route-stack" width="44%" valign="middle"><a href="${emailSafeHref(bookingInquiryUrl(i))}" style="display:block;background:${gold};border-radius:4px;padding:13px 5px;text-align:center;color:#2b2924;text-decoration:none;font:700 14px/1.4 Arial,sans-serif">Забронировать</a></td></tr></table></td></tr></table></td></tr>`;
    })
    .join("");
  return `${routeCollectionEmailStyle}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" align="center" class="tb-route-email" style="width:100%;max-width:620px;margin:0 auto;table-layout:fixed;border-collapse:collapse;background:${surface};font-family:Arial,sans-serif;color:${ink};${wrap}"><tr><td class="tb-route-pad" style="padding:18px"><table ${fixed}><tr><td class="tb-route-stack tb-route-head" width="45%" valign="middle">${logo ? `<img src="${logo}" width="130" alt="Логотип организации" style="width:130px;max-width:100%;height:auto;display:block;border:0">` : `<strong style="font:700 18px/1.3 Arial,sans-serif">${txt(company)}</strong>`}</td><td class="tb-route-stack tb-route-head" width="55%" align="right" valign="middle" style="font:13px/1.5 Arial,sans-serif">${contacts}</td></tr></table></td></tr><tr><td class="tb-route-pad" style="padding:18px;border-top:1px solid #dcd7cc;border-bottom:1px solid #dcd7cc"><div style="color:#916108;font:700 11px/1.4 Arial,sans-serif">ВАША ПОДБОРКА ТУРОВ</div><div class="tb-route-title" style="margin:8px 0;font:700 31px/1.2 Arial,sans-serif;color:${ink}">${txt(value(collection.title, "Подбор отдыха"))}</div>${meta ? `<div style="font:13px/1.5 Arial,sans-serif;color:${muted}">${meta}</div>` : ""}<div style="margin:10px 0 0;padding:8px;background:#f4ce79;font:700 13px/1.4 Arial,sans-serif">Вариантов отдыха: ${offers.length}</div></td></tr><tr><td class="tb-route-pad" style="padding:14px"><table ${fixed}><tr>${avatar ? `<td width="54" valign="top"><img src="${avatar}" width="44" height="44" alt="Фото менеджера" style="width:44px;height:44px;object-fit:cover;border:0"></td>` : ""}<td valign="top"><div style="font:700 10px/1.4 Arial,sans-serif;color:#916108">ВАШ МЕНЕДЖЕР</div><strong style="font:700 16px/1.5 Arial,sans-serif">${txt(manager)}</strong><div style="font:13px/1.5 Arial,sans-serif;color:${muted}">${txt(welcome)}</div></td></tr></table>${socialRows ? `<table ${fixed} class="tb-route-socials">${socialRows}</table>` : ""}</td></tr><tr><td class="tb-route-pad" style="padding:12px"><div style="margin:0 0 10px;font:700 17px/1.4 Arial,sans-serif">Ваши варианты</div><table ${fixed}>${offerRows || '<tr><td style="padding:16px">В подборке пока нет предложений.</td></tr>'}</table></td></tr><tr><td style="padding:14px;text-align:center;font:13px/1.5 Arial,sans-serif"><strong>Не нашли подходящий вариант?</strong><div style="margin:8px 0 12px">Напишите менеджеру — подберём отдых под ваши пожелания.</div><a href="${emailSafeHref(primaryContact())}" style="display:inline-block;background:${gold};padding:12px 16px;text-decoration:none;color:#2b2924;font-weight:700">Связаться с менеджером</a></td></tr><tr><td style="padding:16px;text-align:center;color:${muted};font:12px/1.5 Arial,sans-serif"><strong>${txt(company)}</strong>${address ? "<br>" + txt(address) : ""}${website ? `<br><a href="${emailSafeHref(website)}" style="color:#94630c;text-decoration:none">${txt(website.replace(/^https?:\/\//i, ""))}</a>` : ""}</td></tr></table>`;
}

function defaultEmailBodyHtml() {
  if (currentCollection && (currentTemplate === "detailed" || currentTemplate === "simple"))
    return collectionTableEmailBodyHtml(currentCollection, currentTemplate === "simple");
  if (currentTemplate === "journal" && currentCollection) return journalEmailBodyHtml(currentCollection);
  if (currentTemplate === "premium" && currentCollection) return premiumEmailBodyHtml(currentCollection);
  if (currentTemplate === "modern" && currentCollection) return modernEmailBodyHtml(currentCollection);
  if (currentTemplate === "travel" && currentCollection) return travelEmailBodyHtml(currentCollection);
  if (currentTemplate === "cards-scroll" && currentCollection) return atlasEmailBodyHtml(currentCollection);
  if (currentTemplate === "route" && currentCollection) return routeEmailBodyHtml(currentCollection);
  const shell = document.querySelector(".client-shell");
  if (!shell)
    return `<div style="font-family:Arial,sans-serif">${esc(value(currentCollection?.title, "Подборка отдыха"))}</div>`;
  const clone = shell.cloneNode(true);
  const originals = [shell, ...shell.querySelectorAll("*")],
    clones = [clone, ...clone.querySelectorAll("*")];
  const styleProps = [
    "display",
    "box-sizing",
    "width",
    "max-width",
    "min-width",
    "height",
    "min-height",
    "max-height",
    "margin",
    "padding",
    "background",
    "background-color",
    "background-image",
    "color",
    "font-family",
    "font-size",
    "font-weight",
    "font-style",
    "line-height",
    "letter-spacing",
    "text-align",
    "text-decoration",
    "text-transform",
    "vertical-align",
    "border",
    "border-top",
    "border-right",
    "border-bottom",
    "border-left",
    "border-radius",
    "box-shadow",
    "flex",
    "flex-direction",
    "flex-wrap",
    "flex-grow",
    "flex-shrink",
    "align-items",
    "align-content",
    "align-self",
    "justify-content",
    "gap",
    "grid-template-columns",
    "grid-template-rows",
    "grid-column",
    "grid-row",
    "position",
    "top",
    "right",
    "bottom",
    "left",
    "overflow",
    "white-space",
    "object-fit",
    "object-position",
    "opacity"
  ];
  originals.forEach((source, index) => {
    const target = clones[index];
    if (!target) return;
    const computed = getComputedStyle(source);
    styleProps.forEach((prop) => {
      const val = computed.getPropertyValue(prop);
      if (val) target.style.setProperty(prop, val);
    });
  });
  clone.querySelector("#collectionControlBar")?.remove();
  clone.querySelector("#emailPreviewModal")?.remove();
  clone.querySelectorAll(".client-description-toggle,.cards-description-toggle").forEach((button) => button.remove());
  // Keep the Strict template description within 360 characters in preview and sent email.
  // Other templates retain their existing 400-character email limit.
  clone.querySelectorAll(".client-description,.cards-description").forEach((paragraph) => {
    const full = String(paragraph.dataset.full || paragraph.textContent || "").trim();
    const limit = currentTemplate === "simple" ? 360 : 400;
    const chars = Array.from(full);
    paragraph.textContent =
      chars.length > limit
        ? chars
            .slice(0, limit - 1)
            .join("")
            .trimEnd() + "…"
        : full;
    paragraph.removeAttribute("data-full");
  });
  clone.querySelectorAll("#offersPrev,#offersNext").forEach((button) => button.remove());
  clone.querySelectorAll(".client-offers-scroll").forEach((el) => {
    el.style.display = "block";
    el.style.overflow = "visible";
    el.style.width = "100%";
    el.style.padding = "0";
  });
  clone.querySelectorAll(".cards-scroll-offer").forEach((el) => {
    el.style.width = "100%";
    el.style.minWidth = "0";
    el.style.maxWidth = "100%";
    el.style.margin = "0 0 16px";
  });
  clone.querySelectorAll("img").forEach((img) => {
    img.removeAttribute("onerror");
    img.removeAttribute("loading");
    const src = img.getAttribute("src");
    if (!src) return;
    if (/^data:|^blob:/i.test(src)) {
      img.removeAttribute("src");
      return;
    }
    try {
      const url = new URL(src, location.origin);
      if (/^https?:$/i.test(url.protocol)) {
        url.protocol = "https:";
        img.setAttribute("src", url.href);
      } else img.removeAttribute("src");
    } catch {
      img.removeAttribute("src");
    }
  });
  clone.querySelectorAll("a[href]").forEach((a) => {
    const href = a.getAttribute("href");
    if (href && !/^(?:https?:|mailto:|tel:|#)/i.test(href)) {
      try {
        a.setAttribute("href", new URL(href, location.href).href);
      } catch {}
    }
  });
  // Social icons must have explicit HTML dimensions: Gmail often ignores the
  // stylesheet class and otherwise renders the source PNG at its native size.
  clone.querySelectorAll("img.client-social-icon").forEach((img) => {
    img.setAttribute("width", "18");
    img.setAttribute("height", "18");
    img.setAttribute(
      "style",
      "display:inline-block;width:18px;height:18px;max-width:18px;max-height:18px;object-fit:contain;border:0;vertical-align:middle"
    );
  });
  const emailMaxWidth =
    currentTemplate === "simple" || currentTemplate === "modern"
      ? "600px"
      : currentTemplate === "detailed"
        ? "700px"
        : "880px";
  clone.style.cssText = `width:100%;max-width:${emailMaxWidth};margin:0 auto;padding:0;background:#fff;color:#263b59;font-family:Arial,sans-serif;box-sizing:border-box`;
  const emailShell = clone.querySelector(".client-shell");
  if (emailShell) {
    emailShell.style.setProperty("width", "100%", "important");
    emailShell.style.setProperty(
      "max-width",
      currentTemplate === "simple" || currentTemplate === "modern"
        ? "600px"
        : currentTemplate === "detailed"
          ? "700px"
          : "880px",
      "important"
    );
    emailShell.style.setProperty("margin-left", "auto", "important");
    emailShell.style.setProperty("margin-right", "auto", "important");
    emailShell.style.setProperty("box-sizing", "border-box", "important");
  }
  const emailMain = clone.querySelector(".client-main");
  if (emailMain) {
    emailMain.style.setProperty("margin-left", "auto", "important");
    emailMain.style.setProperty("margin-right", "auto", "important");
    emailMain.style.setProperty("width", "100%", "important");
  }
  // Universal template email normalization: padded manager panel, stacked address,
  // and image height matched to the rendered parameter column.
  if (currentTemplate === "detailed") {
    clone.querySelectorAll(".universal-offer-heading").forEach((header) => {
      header.style.cssText = "display:block;width:100%;margin:0 0 18px;padding:0;clear:both;box-sizing:border-box";
      const title = header.querySelector("h2");
      if (title)
        title.style.cssText =
          "display:block;width:100%;margin:0 0 6px;padding:0;color:#14243b;font:26px/1.25 Georgia,'Times New Roman',serif;white-space:normal;overflow-wrap:anywhere;box-sizing:border-box";
      const address = header.querySelector(".client-location");
      if (address)
        address.style.cssText =
          "display:block;width:100%;max-width:100%;clear:both;margin:0;padding:0;color:#68788c;font:13px/1.5 Arial,Helvetica,sans-serif;white-space:normal;overflow-wrap:anywhere;word-break:break-word;box-sizing:border-box";
    });
    const manager = clone.querySelector(".client-manager-intro");
    if (manager) {
      // Use auto width and symmetric margins: email clients may ignore box-sizing.
      manager.style.cssText =
        "display:block;width:auto;max-width:none;min-width:0;margin:0 16px 18px;padding:16px 14px;background:#f5f7fa;border:1px solid #e3e8ef;border-radius:10px;overflow:hidden";
      const avatar = manager.querySelector(".client-manager-avatar");
      if (avatar) {
        avatar.style.cssText = "display:block;width:48px;height:48px;margin:0 0 10px;padding:0";
        const avatarImg = avatar.querySelector("img");
        if (avatarImg)
          avatarImg.style.cssText =
            "display:block;width:48px;height:48px;max-width:48px;border:0;border-radius:50%;object-fit:cover";
      }
      const copy = manager.querySelector(".client-manager-copy");
      if (copy) copy.style.cssText = "display:block;width:auto;max-width:100%;min-width:0;margin:0;padding:0";
      const name = manager.querySelector(".client-manager-copy>strong");
      if (name)
        name.style.cssText =
          "display:block;width:auto;margin:0 0 6px;padding:0;color:#263b59;font:700 18px/1.35 Arial,Helvetica,sans-serif;white-space:normal;overflow-wrap:anywhere";
      const welcome = manager.querySelector(".client-manager-copy>p");
      if (welcome)
        welcome.style.cssText =
          "display:block;width:auto;margin:0;padding:0;color:#68788c;font:14px/1.6 Arial,Helvetica,sans-serif;white-space:normal;overflow-wrap:anywhere;word-wrap:break-word;word-break:break-word";
      const socials = manager.querySelector(".client-manager-buttons");
      if (socials) {
        const links = [...socials.querySelectorAll("a")].filter((a) => {
          const href = a.getAttribute("href") || "";
          return href.startsWith("https://") || href.startsWith("http://");
        });
        if (links.length) {
          const contactTable = document.createElement("table");
          contactTable.setAttribute("role", "presentation");
          contactTable.setAttribute("cellpadding", "0");
          contactTable.setAttribute("cellspacing", "0");
          contactTable.setAttribute("border", "0");
          contactTable.setAttribute("align", "left");
          contactTable.setAttribute("width", "auto");
          contactTable.style.cssText =
            "width:auto;max-width:100%;border-collapse:collapse;table-layout:auto;margin:12px 0 0";
          const row = document.createElement("tr");
          links.forEach((link, index) => {
            const td = document.createElement("td");
            td.setAttribute("align", "left");
            td.setAttribute("valign", "middle");
            td.style.cssText =
              "padding:0 " +
              (index === links.length - 1 ? "0" : "8px") +
              " 0 0;text-align:left;vertical-align:middle;white-space:nowrap";
            const a = link.cloneNode(true);
            a.style.cssText =
              "display:inline-block;width:auto;max-width:100%;margin:0;padding:7px 10px;background:#eef2f7;border:1px solid #e2eaf2;border-radius:18px;color:#315b83;text-decoration:none;font:700 12px/1.3 Arial,Helvetica,sans-serif;white-space:nowrap";
            a.querySelectorAll("img").forEach((img) => {
              img.setAttribute("width", "18");
              img.setAttribute("height", "18");
              img.style.cssText =
                "display:inline-block;width:18px;height:18px;max-width:18px;max-height:18px;border:0;vertical-align:middle;margin-right:5px";
            });
            td.appendChild(a);
            row.appendChild(td);
          });
          const tbody = document.createElement("tbody");
          tbody.appendChild(row);
          contactTable.appendChild(tbody);
          socials.replaceWith(contactTable);
        } else socials.remove();
      }
    }
    clone.querySelectorAll(".universal-comment .universal-section-label").forEach((label) => {
      label.style.cssText =
        "display:block;width:100%;margin:0 0 8px;padding:0;text-align:left;color:#315b83;font:700 12px/1.4 Arial,Helvetica,sans-serif;letter-spacing:.04em";
    });
    clone.querySelectorAll(".universal-comment").forEach((comment) => {
      comment.style.setProperty("width", "100%", "important");
      comment.style.setProperty("max-width", "100%", "important");
      comment.style.setProperty("min-width", "0", "important");
      comment.style.setProperty("box-sizing", "border-box", "important");
    });
    clone.querySelectorAll(".universal-layout").forEach((oldTable) => {
      // Rebuild as a clean two-row email table. Reparenting existing TD nodes
      // and forcing display:block on TDs can make Gmail/Outlook drop the photo.
      const imageCell = oldTable.querySelector(".universal-image-cell");
      const paramsCell = oldTable.querySelector(".universal-params-cell");
      const imageLink = imageCell?.querySelector(".universal-image-link");
      const image = imageLink?.querySelector("img");
      const emailTable = document.createElement("table");
      emailTable.setAttribute("role", "presentation");
      emailTable.setAttribute("cellpadding", "0");
      emailTable.setAttribute("cellspacing", "0");
      emailTable.setAttribute("border", "0");
      emailTable.setAttribute("width", "100%");
      emailTable.setAttribute("class", "universal-layout");
      emailTable.style.cssText =
        "width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 18px";
      const body = document.createElement("tbody");
      if (imageCell) {
        const imageRow = document.createElement("tr"),
          imageTd = document.createElement("td");
        imageTd.setAttribute("width", "100%");
        imageTd.setAttribute("valign", "top");
        imageTd.style.cssText = "width:100%;padding:0 0 14px;vertical-align:top";
        if (imageLink && image) {
          // Do not copy the original universal-image-link class/styles into email.
          // On the client page it can inherit positioning/width rules that make
          // the anchor escape its TD and collapse the table row in the email editor.
          const link = document.createElement("a");
          const href = imageLink.getAttribute("href");
          if (href) link.setAttribute("href", href);
          link.setAttribute("target", "_blank");
          link.setAttribute("rel", "noopener");
          link.style.cssText =
            "position:static!important;display:block!important;width:100%!important;max-width:600px!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;overflow:hidden!important;border-radius:8px;text-decoration:none;box-sizing:border-box!important";
          const picture = image.cloneNode(true);
          let source =
            picture.getAttribute("src") ||
            picture.getAttribute("data-src") ||
            picture.getAttribute("data-original") ||
            "";
          try {
            if (source) {
              const resolved = new URL(source, location.href);
              if (resolved.protocol === "http:") resolved.protocol = "https:";
              if (resolved.protocol === "https:") source = resolved.href;
            }
          } catch {}
          if (source) picture.setAttribute("src", source);
          picture.removeAttribute("class");
          picture.removeAttribute("id");
          picture.removeAttribute("srcset");
          picture.removeAttribute("sizes");
          picture.removeAttribute("loading");
          picture.removeAttribute("onerror");
          picture.setAttribute("width", "600");
          picture.removeAttribute("height");
          picture.style.cssText =
            "position:static!important;display:block!important;width:100%!important;max-width:600px!important;height:auto!important;max-height:none!important;min-width:0!important;margin:0!important;padding:0!important;border:0!important;outline:none;text-decoration:none;object-fit:cover;box-sizing:border-box!important";
          link.appendChild(picture);
          imageTd.appendChild(link);
        } else {
          const placeholder = imageCell.querySelector(".universal-image-placeholder");
          if (placeholder) imageTd.appendChild(placeholder.cloneNode(true));
        }
        imageRow.appendChild(imageTd);
        body.appendChild(imageRow);
      }
      if (paramsCell) {
        const paramsRow = document.createElement("tr"),
          paramsTd = document.createElement("td");
        paramsTd.setAttribute("width", "100%");
        paramsTd.setAttribute("valign", "top");
        paramsTd.style.cssText = "width:100%;padding:0;vertical-align:top";
        const details = paramsCell.querySelector(".universal-details");
        if (details) {
          const detailsCopy = details.cloneNode(true);
          detailsCopy.setAttribute("width", "100%");
          detailsCopy.style.cssText = "width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed";
          detailsCopy.querySelectorAll("td").forEach((td) => {
            td.style.setProperty("max-width", "100%", "important");
            td.style.setProperty("overflow-wrap", "anywhere", "important");
            td.style.setProperty("word-break", "break-word", "important");
          });
          paramsTd.appendChild(detailsCopy);
        }
        paramsRow.appendChild(paramsTd);
        body.appendChild(paramsRow);
      }
      emailTable.appendChild(body);
      oldTable.replaceWith(emailTable);
      const descriptionLabel = emailTable.parentElement?.querySelector(
        ".universal-description-block .universal-section-label"
      );
      if (descriptionLabel) descriptionLabel.style.textAlign = "left";
    });
  }
  if (currentTemplate === "detailed") {
    // Keep the universal email layout inside its 700px canvas. Some mail
    // editors preserve source table widths and ignore the responsive CSS,
    // which can otherwise push the price/action column beyond the right edge.
    clone
      .querySelectorAll(
        ".universal-offer,.universal-offer-inner,.universal-description-block,.universal-comment,.universal-terms"
      )
      .forEach((el) => {
        el.style.setProperty("display", "block", "important");
        el.style.setProperty("width", "auto", "important");
        el.style.setProperty("max-width", "100%", "important");
        el.style.setProperty("min-width", "0", "important");
        el.style.setProperty("box-sizing", "border-box", "important");
        el.style.setProperty("margin-left", "0", "important");
        el.style.setProperty("margin-right", "0", "important");
      });
    clone.querySelectorAll(".universal-price-row").forEach((table) => {
      table.setAttribute("width", "100%");
      table.style.cssText =
        "display:table;width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;box-sizing:border-box";
    });
    clone.querySelectorAll(".universal-price-cell,.universal-cta-cell").forEach((cell) => {
      cell.style.setProperty("max-width", "100%", "important");
      cell.style.setProperty("min-width", "0", "important");
      cell.style.setProperty("box-sizing", "border-box", "important");
      cell.style.setProperty("overflow", "hidden", "important");
    });
    clone.querySelectorAll(".universal-price-cell").forEach((cell) => {
      cell.setAttribute("width", "58%");
      cell.style.setProperty("width", "58%", "important");
      cell.style.setProperty("text-align", "left", "important");
      cell.style.setProperty("padding-right", "8px", "important");
    });
    clone.querySelectorAll(".universal-cta-cell").forEach((cell) => {
      cell.setAttribute("width", "42%");
      cell.style.setProperty("width", "42%", "important");
      cell.style.setProperty("text-align", "right", "important");
      cell.style.setProperty("padding-left", "4px", "important");
    });
    clone.querySelectorAll(".universal-cta").forEach((button) => {
      button.style.setProperty("display", "inline-block", "important");
      button.style.setProperty("width", "auto", "important");
      button.style.setProperty("max-width", "100%", "important");
      button.style.setProperty("min-width", "0", "important");
      button.style.setProperty("padding", "11px 10px", "important");
      button.style.setProperty("white-space", "normal", "important");
      button.style.setProperty("overflow-wrap", "anywhere", "important");
      button.style.setProperty("word-break", "break-word", "important");
      button.style.setProperty("box-sizing", "border-box", "important");
    });
  }
  if (currentTemplate === "simple") {
    // The template contains inline fixed widths (often 600px) copied from the
    // live page. Those widths keep cards/photo/body pinned to the left in the
    // email editor even when the outer shell is centered. Normalize the whole
    // strict layout to a single centered, fluid column in the email HTML.
    clone.style.setProperty("display", "block", "important");
    clone.style.setProperty("width", "100%", "important");
    clone.style.setProperty("max-width", "600px", "important");
    clone.style.setProperty("margin-left", "auto", "important");
    clone.style.setProperty("margin-right", "auto", "important");
    clone.style.setProperty("float", "none", "important");
    clone.style.setProperty("position", "relative", "important");
    clone.style.setProperty("box-sizing", "border-box", "important");
    const strictShell = clone.querySelector(".client-shell");
    if (strictShell) {
      strictShell.style.setProperty("display", "block", "important");
      strictShell.style.setProperty("width", "100%", "important");
      strictShell.style.setProperty("max-width", "600px", "important");
      strictShell.style.setProperty("margin", "0 auto", "important");
      strictShell.style.setProperty("padding", "12px 0 22px", "important");
      strictShell.style.setProperty("float", "none", "important");
      strictShell.style.setProperty("box-sizing", "border-box", "important");
    }
    const strictHeader = clone.querySelector(".client-header");
    if (strictHeader) {
      strictHeader.style.setProperty("width", "100%", "important");
      strictHeader.style.setProperty("max-width", "600px", "important");
      strictHeader.style.setProperty("margin", "0 auto", "important");
      strictHeader.style.setProperty("box-sizing", "border-box", "important");
    }
    const strictMain = clone.querySelector(".client-main");
    if (strictMain) {
      strictMain.style.setProperty("display", "block", "important");
      strictMain.style.setProperty("width", "100%", "important");
      strictMain.style.setProperty("max-width", "600px", "important");
      strictMain.style.setProperty("margin", "24px auto", "important");
      strictMain.style.setProperty("padding", "0", "important");
      strictMain.style.setProperty("overflow", "visible", "important");
      strictMain.style.setProperty("box-sizing", "border-box", "important");
    }
    clone
      .querySelectorAll(
        ".client-hero,.client-hero h1,.client-hero-meta,.client-offers,.strict-offer,.strict-offer-body,.strict-photo,.strict-photo .client-photo-link,.strict-photo .client-photo,.client-manager-intro,.client-footer"
      )
      .forEach((el) => {
        el.style.setProperty("width", "100%", "important");
        el.style.setProperty("max-width", "100%", "important");
        el.style.setProperty("margin-left", "auto", "important");
        el.style.setProperty("margin-right", "auto", "important");
        el.style.setProperty("box-sizing", "border-box", "important");
      });
    // Keep the offer information (not its photo) and footer at the same 600px
    // centered width as the strict email header. Explicit inline styles survive
    // HTML email preview/editor serialization where stylesheet rules may not.
    clone.querySelectorAll(".strict-offer").forEach((el) => {
      el.style.setProperty("width", "100%", "important");
      el.style.setProperty("max-width", "600px", "important");
    });
    clone.querySelectorAll(".strict-offer-body").forEach((el) => {
      el.style.setProperty("width", "100%", "important");
      el.style.setProperty("max-width", "600px", "important");
      el.style.setProperty("padding", "24px 32px 28px", "important");
      el.style.setProperty("box-sizing", "border-box", "important");
    });
    const strictFooter = clone.querySelector(".client-footer");
    if (strictFooter) {
      strictFooter.style.setProperty("width", "100%", "important");
      strictFooter.style.setProperty("max-width", "600px", "important");
      strictFooter.style.setProperty("margin-left", "auto", "important");
      strictFooter.style.setProperty("margin-right", "auto", "important");
      strictFooter.style.setProperty("box-sizing", "border-box", "important");
    }
    const strictManager = clone.querySelector(".client-manager-intro");
    if (strictManager) {
      strictManager.style.setProperty("width", "100%", "important");
      strictManager.style.setProperty("max-width", "600px", "important");
      strictManager.style.setProperty("margin-left", "auto", "important");
      strictManager.style.setProperty("margin-right", "auto", "important");
      strictManager.style.setProperty("box-sizing", "border-box", "important");
    }
    const strictOffers = clone.querySelector(".client-offers");
    if (strictOffers) {
      strictOffers.style.setProperty("display", "block", "important");
      strictOffers.style.setProperty("padding", "0", "important");
      strictOffers.style.setProperty("margin", "0 auto", "important");
    }
    clone.querySelectorAll(".strict-offer").forEach((card) => {
      card.style.setProperty("display", "block", "important");
      card.style.setProperty("margin-top", "0", "important");
      card.style.setProperty("margin-bottom", "0", "important");
      card.style.setProperty("box-sizing", "border-box", "important");
    });
    clone.querySelectorAll(".strict-photo .client-photo,.strict-photo .client-photo-link").forEach((el) => {
      el.style.setProperty("display", "block", "important");
      el.style.setProperty("width", "100%", "important");
      el.style.setProperty("height", "auto", "important");
      el.style.setProperty("max-width", "100%", "important");
    });
    clone.querySelectorAll(".strict-photo .client-photo").forEach((el) => {
      el.style.setProperty("object-fit", "cover", "important");
    });
    // Keep arrival and nights on the same desktop row and prevent the hero
    // divider from crossing the nights text in the email preview.
    clone.querySelectorAll(".client-hero").forEach((hero) => {
      hero.style.setProperty("height", "auto", "important");
      hero.style.setProperty("min-height", "0", "important");
      hero.style.setProperty("overflow", "visible", "important");
      hero.style.setProperty("padding-bottom", "18px", "important");
      hero.style.setProperty("box-sizing", "border-box", "important");
    });
    clone.querySelectorAll(".client-hero-meta").forEach((meta) => {
      meta.style.cssText =
        "display:block;width:100%;max-width:100%;height:auto;min-height:0;margin:8px 0 0;padding:0 0 8px;line-height:1.5;white-space:nowrap;overflow:visible;position:static;float:none;clear:both;box-sizing:border-box";
      meta.querySelectorAll(".travel-meta-arrival,.travel-meta-nights").forEach((span) => {
        span.style.cssText =
          "display:inline-block;width:auto;max-width:none;height:auto;min-height:0;margin:0 18px 0 0;padding:0;white-space:nowrap;position:static;float:none;vertical-align:middle;line-height:1.5;box-sizing:border-box";
      });
    });
  }
  if (currentTemplate === "modern") {
    const brand = clone.querySelector(".client-brand"),
      contacts = clone.querySelector(".client-header-contacts");
    if (brand) brand.style.marginLeft = "12px";
    if (contacts) contacts.style.marginRight = "12px";
  }
  // Strict template email compatibility: use table-based layout instead of
  // flexbox. Gmail/Outlook may ignore flex sizing and margins copied from CSS.
  if (currentTemplate === "simple") {
    const header = clone.querySelector(".client-header");
    if (header) {
      const brand = header.querySelector(".client-brand"),
        logo = brand?.querySelector("img"),
        contacts = header.querySelector(".client-header-contacts"),
        links = [...(contacts?.querySelectorAll("a") || [])];
      const logoHtml = brand ? brand.outerHTML : "";
      const contactRows = links
        .map((a) => {
          const link = a.cloneNode(true);
          link.setAttribute(
            "style",
            "display:inline-block;color:#14243d;text-decoration:none;font:14px/1.45 Arial,Helvetica,sans-serif;white-space:normal;overflow-wrap:anywhere"
          );
          return `<tr><td align="right" style="padding:0 0 5px;text-align:right;white-space:normal;overflow-wrap:anywhere;font:14px/1.45 Arial,Helvetica,sans-serif;color:#14243d">${link.outerHTML}</td></tr>`;
        })
        .join("");
      header.innerHTML = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed"><tr><td class="strict-header-brand-cell" width="40%" valign="middle" align="left" style="width:40%;padding:8px 8px 18px 0;vertical-align:middle;box-sizing:border-box">${logoHtml}</td><td class="strict-header-contact-cell" width="60%" valign="middle" align="right" style="width:60%;padding:8px 0 18px 8px;vertical-align:middle;box-sizing:border-box"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse">${contactRows}</table></td></tr></table>`;
      header.style.cssText =
        "display:block;width:100%;max-width:600px;margin:0 auto;padding:0 0 12px;border-bottom:1px solid #d9dce1;box-sizing:border-box";
      const newLogo = header.querySelector(".client-brand img");
      if (newLogo) newLogo.style.cssText = "display:block;width:150px;max-width:100%;height:auto;border:0";
    }
    clone.querySelectorAll(".client-offer-title-row").forEach((row) => {
      row.style.cssText = "display:block;width:100%;margin:0;padding:0;clear:both";
      const h = row.querySelector("h2");
      if (h)
        h.style.cssText =
          "display:block;margin:0 0 7px;padding:0;font:21px/1.35 Georgia,'Times New Roman',serif;color:#14243d;white-space:normal;overflow-wrap:anywhere";
    });
    clone.querySelectorAll(".client-offer-title-row h2 a").forEach((a) => {
      a.style.setProperty("display", "inline", "important");
      a.style.setProperty("max-width", "100%", "important");
      a.style.setProperty("white-space", "normal", "important");
      a.style.setProperty("overflow-wrap", "anywhere", "important");
    });
    clone.querySelectorAll(".client-location").forEach((el) => {
      el.style.cssText =
        "display:block;width:100%;max-width:100%;clear:both;margin:0 0 12px;padding:0;font:13px/1.5 Arial,Helvetica,sans-serif;color:#666d78;text-decoration:none;white-space:normal;overflow-wrap:anywhere;word-break:break-word;box-sizing:border-box";
    });
    clone.querySelectorAll(".client-hero h1").forEach((h) => {
      h.style.setProperty("display", "block", "important");
      h.style.setProperty("width", "100%", "important");
      h.style.setProperty("max-width", "100%", "important");
      h.style.setProperty("white-space", "normal", "important");
      h.style.setProperty("overflow-wrap", "anywhere", "important");
      h.style.setProperty("word-break", "break-word", "important");
      h.style.setProperty("box-sizing", "border-box", "important");
    });
    clone.querySelectorAll(".client-hero").forEach((hero) => {
      hero.style.setProperty("width", "100%", "important");
      hero.style.setProperty("max-width", "100%", "important");
      hero.style.setProperty("box-sizing", "border-box", "important");
      hero.style.setProperty("overflow", "hidden", "important");
    });
    clone
      .querySelectorAll(".client-location")
      .forEach(
        (el) =>
          (el.style.cssText =
            "display:block;width:100%;max-width:100%;clear:both;margin:0 0 12px;padding:0;font:13px/1.5 Arial,Helvetica,sans-serif;color:#666d78;text-decoration:none;white-space:normal;overflow-wrap:anywhere;word-break:break-word;box-sizing:border-box")
      );
    clone.querySelectorAll(".strict-details").forEach((table) => {
      table.style.cssText =
        "width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;overflow-wrap:anywhere;word-break:break-word";
      table.querySelectorAll("td").forEach((td, index) => {
        td.style.setProperty("max-width", "100%", "important");
        td.style.setProperty("overflow-wrap", "anywhere", "important");
        td.style.setProperty("word-break", "break-word", "important");
        td.style.setProperty("box-sizing", "border-box", "important");
        td.style.setProperty("width", index % 2 === 0 ? "30%" : "70%", "important");
      });
    });
    clone.querySelectorAll(".strict-price-panel").forEach((panel) => {
      const priceBox = panel.firstElementChild,
        cta = panel.querySelector(".client-cta");
      if (!priceBox || !cta) return;
      const priceHtml = priceBox.outerHTML.replace(/ style="[^"]*"/g, "");
      const ctaHtml = cta.outerHTML.replace(/ style="[^"]*"/g, "");
      panel.innerHTML = `<table class="strict-price-layout" role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed"><tr><td class="strict-price-info-cell" width="60%" valign="middle" align="left" style="width:60%;max-width:100%;padding:14px 12px 12px 0;vertical-align:middle;text-align:left;overflow-wrap:anywhere;word-break:break-word;box-sizing:border-box">${priceHtml}</td><td class="strict-price-cta-cell" width="40%" valign="middle" align="right" style="width:40%;max-width:100%;padding:14px 0 12px 8px;vertical-align:middle;text-align:right;box-sizing:border-box">${ctaHtml}</td></tr></table>`;
      panel.style.cssText =
        "display:block;width:100%;max-width:100%;margin:16px 0 0;padding:0;border-top:1px solid #d9dce1;background:#fff;box-shadow:none;box-sizing:border-box;overflow:hidden";
      const button = panel.querySelector(".client-cta");
      if (button) {
        button.textContent = "Забронировать";
        button.style.cssText =
          "display:inline-block;width:auto;max-width:100%;padding:13px 14px;background:#14243d;border:1px solid #14243d;color:#fff;text-decoration:none;font:700 14px/1.35 Arial,Helvetica,sans-serif;text-align:center;white-space:nowrap;overflow-wrap:normal;word-break:normal;box-sizing:border-box";
      }
    });
    const manager = clone.querySelector(".client-manager-intro");
    if (manager) {
      manager.style.cssText =
        "display:block;width:100%;max-width:600px;margin:0;padding:18px 12px;background:#f3f4f6;border-top:2px solid #14243d;box-sizing:border-box;overflow:hidden";
      const avatar = manager.querySelector(".client-manager-avatar");
      if (avatar) avatar.style.display = "none";
      const copy = manager.querySelector(".client-manager-copy");
      if (copy) copy.style.cssText = "display:block;width:100%;max-width:100%;min-width:0;box-sizing:border-box";
      const buttons = manager.querySelector(".client-manager-buttons");
      if (buttons) {
        const links = [...buttons.querySelectorAll("a")].filter(
          (a) => !a.hidden && /^https?:\/\//i.test(a.getAttribute("href") || "")
        );
        if (links.length) {
          const cells = links
            .map((a, index) => {
              const link = a.cloneNode(true);
              link.setAttribute(
                "style",
                "display:inline-block;width:auto!important;max-width:none!important;margin:0;padding:0;background:transparent;color:#14243d;text-decoration:none;font:700 11px/1.35 Arial,Helvetica,sans-serif;white-space:nowrap!important;word-break:keep-all;overflow-wrap:normal;vertical-align:middle"
              );
              link
                .querySelectorAll("img")
                .forEach((img) =>
                  img.setAttribute(
                    "style",
                    "display:inline-block;width:16px;height:16px;max-width:16px;max-height:16px;object-fit:contain;border:0;vertical-align:middle;margin-right:3px"
                  )
                );
              return `<td align="left" valign="middle" style="width:auto;padding:3px ${index === links.length - 1 ? 0 : 8}px 3px 0;white-space:nowrap!important;text-align:left;vertical-align:middle">${link.outerHTML}</td>`;
            })
            .join("");
          buttons.innerHTML = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="left" width="auto" style="width:auto;max-width:100%;table-layout:auto;border-collapse:collapse;margin:8px 0 0"><tr>${cells}</tr></table>`;
        } else buttons.remove();
        buttons.style.cssText =
          "display:block;width:100%;max-width:100%;margin:8px 0 0;padding:0;box-sizing:border-box;overflow:hidden";
      }
    }
    const footer = clone.querySelector(".client-footer");
    if (footer) {
      footer.style.cssText =
        "display:block;visibility:visible;width:100%;max-width:600px;margin:0 auto;padding:22px 8px 24px;text-align:center;color:#666d78;font:12px/1.8 Arial,Helvetica,sans-serif;box-sizing:border-box";
      footer.querySelectorAll("div").forEach((el) => {
        el.style.setProperty("display", "block", "important");
        el.style.setProperty("visibility", "visible", "important");
        el.style.setProperty("max-width", "100%", "important");
      });
    }
    const main = clone.querySelector(".client-main");
    if (main) {
      main.style.setProperty("overflow", "visible", "important");
      main.style.setProperty("width", "100%", "important");
      main.style.setProperty("max-width", "600px", "important");
      main.style.setProperty("box-sizing", "border-box", "important");
    }
    // Remove fixed-width remnants copied from the live page. They are the source
    // of horizontal clipping in Gmail mobile; retain small fixed image/icon sizes.
    clone.querySelectorAll(".client-template-simple *").forEach((el) => {
      el.style.setProperty("box-sizing", "border-box", "important");
      el.style.setProperty("min-width", "0", "important");
      el.style.setProperty("overflow-wrap", "anywhere", "important");
      el.style.setProperty("max-width", "100%", "important");
      const width = el.style.getPropertyValue("width").trim();
      const match = width.match(/^(\d+(?:\.\d+)?)px$/i);
      if (match && Number(match[1]) > 160) el.style.setProperty("width", "100%", "important");
      const attrWidth = Number.parseFloat(el.getAttribute("width") || "");
      if (Number.isFinite(attrWidth) && attrWidth > 160) el.setAttribute("width", "100%");
      el.style.setProperty("min-width", "0", "important");
      if (el.style.getPropertyValue("max-width") === "none") el.style.setProperty("max-width", "100%", "important");
    });
  }

  // Strict description wrapping is also set inline for the editor preview and
  // for clients that ignore the stylesheet (Mail.ru, Gmail, Yandex Mail).
  if (currentTemplate === "simple") {
    clone.querySelectorAll(".strict-description,.strict-comment").forEach((el) => {
      el.style.setProperty("display", "block", "important");
      el.style.setProperty("width", "100%", "important");
      el.style.setProperty("max-width", "100%", "important");
      el.style.setProperty("min-width", "0", "important");
      el.style.setProperty("white-space", "pre-wrap", "important");
      el.style.setProperty("overflow-wrap", "anywhere", "important");
      el.style.setProperty("word-break", "break-word", "important");
      el.style.setProperty("box-sizing", "border-box", "important");
    });
    clone.querySelectorAll(".strict-offer-body").forEach((el) => {
      el.style.setProperty("width", "100%", "important");
      el.style.setProperty("max-width", "100%", "important");
      el.style.setProperty("min-width", "0", "important");
      el.style.setProperty("box-sizing", "border-box", "important");
    });
  }
  // Modern template: use email-safe tables for the price panel and manager socials.
  // Some mobile mail clients ignore flex/grid and retain fixed heights from page CSS.
  if (currentTemplate === "modern") {
    // Normalize the Modern email to the same 600px canvas at every level.
    // Computed desktop styles copied above can contain wide pixel dimensions;
    // email clients may ignore max-width on nested divs and expand the message.
    clone.style.cssText =
      "display:block;width:100%;max-width:600px;margin:0 auto;padding:0;background:#fff;color:#263b59;font-family:Arial,Helvetica,sans-serif;box-sizing:border-box";
    const modernShell = clone.querySelector(".client-shell");
    if (modernShell)
      modernShell.style.cssText =
        "display:block;width:100%;max-width:600px;margin:0 auto;padding:12px 0 22px;box-sizing:border-box";
    const modernMain = clone.querySelector(".client-main");
    if (modernMain)
      modernMain.style.cssText =
        "display:block;width:100%;max-width:600px;margin:0 auto;padding:0;background:#fff;border-radius:0;box-sizing:border-box;overflow:hidden";
    const modernHeader = clone.querySelector(".client-header"),
      modernBrand = modernHeader?.querySelector(".client-brand"),
      modernLogo = modernBrand?.querySelector("img"),
      modernContacts = modernHeader?.querySelector(".client-header-contacts");
    if (modernHeader) {
      if (modernLogo) {
        modernLogo.setAttribute("width", "168");
        modernLogo.removeAttribute("height");
        modernLogo.style.cssText = "display:block;width:168px;max-width:100%;height:auto;border:0";
      }
      if (modernBrand)
        modernBrand.style.cssText = "display:block;width:168px;max-width:40%;margin:0;padding:0;box-sizing:border-box";
      if (modernContacts) {
        modernContacts.style.cssText =
          "display:block;width:100%;max-width:100%;margin:0;padding:0;text-align:right;font:14px/1.4 Arial,Helvetica,sans-serif;white-space:normal;overflow-wrap:anywhere;word-break:break-word;box-sizing:border-box";
        modernContacts
          .querySelectorAll("a")
          .forEach(
            (a) =>
              (a.style.cssText =
                "display:block;width:100%;max-width:100%;margin:2px 0;color:#176d9f;text-decoration:none;font:14px/1.4 Arial,Helvetica,sans-serif;white-space:normal;overflow-wrap:anywhere;word-break:break-word;box-sizing:border-box")
          );
      }
      modernHeader.innerHTML = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;max-width:600px;border-collapse:collapse;table-layout:fixed"><tr><td width="42%" valign="middle" align="left" style="width:42%;padding:8px 8px 18px 0;vertical-align:middle;box-sizing:border-box">${modernBrand?.outerHTML || ""}</td><td width="58%" valign="middle" align="right" style="width:58%;padding:8px 0 18px 8px;vertical-align:middle;box-sizing:border-box">${modernContacts?.outerHTML || ""}</td></tr></table>`;
      modernHeader.style.cssText =
        "display:block;width:100%;max-width:600px;margin:0 auto;padding:0 12px 12px;border-bottom:1px solid #e1e7ef;box-sizing:border-box";
    }
    clone
      .querySelectorAll(
        ".client-hero,.client-manager-intro,.client-offers-heading,.client-offers,.client-offer,.client-offer-body,.client-last-cta,.client-footer"
      )
      .forEach((el) => {
        el.style.setProperty("width", "100%", "important");
        el.style.setProperty("max-width", "600px", "important");
        el.style.setProperty("min-width", "0", "important");
        el.style.setProperty("box-sizing", "border-box", "important");
      });
    clone.querySelectorAll(".client-photo-wrap,.client-photo-wrap a,.client-photo").forEach((el) => {
      el.style.setProperty("display", "block", "important");
      el.style.setProperty("width", "100%", "important");
      el.style.setProperty("max-width", "600px", "important");
      el.style.setProperty("height", "auto", "important");
      el.style.setProperty("box-sizing", "border-box", "important");
    });
    clone.querySelectorAll("img").forEach((img) => {
      if (img === modernLogo) return;
      if (img.classList.contains("client-social-icon")) return;
      img.style.setProperty("max-width", "100%", "important");
      img.style.setProperty("height", "auto", "important");
    });
    clone.querySelectorAll(".client-price-panel").forEach((panel) => {
      const priceBlock = panel.querySelector(".client-price-block"),
        cta = panel.querySelector(".client-cta");
      if (!priceBlock || !cta) return;
      const price = priceBlock.querySelector(".client-price"),
        caption = priceBlock.querySelector(".client-price-caption");
      if (price)
        price.style.cssText =
          "display:block;margin:0;color:#173b5b;font:700 30px/1.15 Arial,Helvetica,sans-serif;white-space:nowrap;overflow-wrap:normal;word-break:normal;box-sizing:border-box";
      if (caption)
        caption.style.cssText =
          "display:block;margin:8px 0 0;color:#657487;font:14px/1.45 Arial,Helvetica,sans-serif;white-space:normal;overflow-wrap:anywhere;word-break:break-word;box-sizing:border-box";
      const priceHtml = priceBlock.outerHTML;
      const button = cta.cloneNode(true);
      button.textContent = "Забронировать";
      button.style.cssText =
        "display:block;width:100%;max-width:100%;height:auto;min-height:0;margin:0;padding:18px 12px;background:#206eb0;border:1px solid #206eb0;border-radius:12px;color:#fff;text-decoration:none;font:700 15px/1.35 Arial,Helvetica,sans-serif;text-align:center;white-space:normal;overflow-wrap:anywhere;word-break:normal;box-sizing:border-box";
      panel.innerHTML = `<table class="modern-email-price-layout" role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;max-width:100%;border-collapse:collapse;table-layout:fixed"><tr><td class="modern-email-price-cell" width="50%" valign="middle" align="center" style="width:50%;max-width:100%;padding:14px 8px 14px 0;vertical-align:middle;text-align:center;box-sizing:border-box;overflow-wrap:anywhere">${priceHtml}</td><td class="modern-email-cta-cell" width="50%" valign="stretch" align="center" style="width:50%;max-width:100%;padding:14px 0 14px 8px;vertical-align:middle;text-align:center;box-sizing:border-box">${button.outerHTML}</td></tr></table>`;
      panel.style.cssText =
        "display:block;width:100%;max-width:100%;min-width:0;height:auto;min-height:0;margin:16px 0 0;padding:0;background:#f1f7fc;border:1px solid #dce8f2;border-radius:16px;box-shadow:none;box-sizing:border-box;overflow:hidden";
    });
    const manager = clone.querySelector(".client-manager-intro"),
      socials = manager?.querySelector(".client-manager-buttons");
    if (socials) {
      const links = [...socials.querySelectorAll("a")].filter(
        (a) => !a.hidden && /^https?:\/\//i.test(a.getAttribute("href") || "")
      );
      if (links.length) {
        const cells = links
          .map((a, i) => {
            const link = a.cloneNode(true);
            link.style.cssText =
              "display:inline-block;max-width:100%;margin:0;padding:7px 5px;background:#f4f8fc;border:1px solid #e0eaf2;border-radius:20px;color:#176d9f;text-decoration:none;font:700 12px/1.25 Arial,Helvetica,sans-serif;text-align:center;white-space:normal;overflow-wrap:anywhere;word-break:break-word;box-sizing:border-box";
            link
              .querySelectorAll("img")
              .forEach(
                (img) =>
                  (img.style.cssText =
                    "display:inline-block;width:20px;height:20px;max-width:20px;max-height:20px;object-fit:contain;border:0;vertical-align:middle;margin-right:3px")
              );
            return `<td class="modern-email-social-cell" width="${Math.floor(100 / links.length)}%" valign="middle" align="center" style="width:${Math.floor(100 / links.length)}%;padding:3px 3px;vertical-align:middle;text-align:center;box-sizing:border-box;overflow-wrap:anywhere">${link.outerHTML}</td>`;
          })
          .join("");
        socials.innerHTML = `<table class="modern-email-social-layout" role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;max-width:100%;table-layout:fixed;border-collapse:collapse;margin:8px 0"><tr>${cells}</tr></table>`;
      }
      socials.style.cssText =
        "display:block;width:100%;max-width:100%;margin:8px 0 0;padding:0;box-sizing:border-box;overflow:visible";
    }
  }
  // Email social/contact links: keep them in one email-safe table row for every template.
  const emailFooter = clone.querySelector(".client-footer");
  if (emailFooter) {
    emailFooter.style.setProperty("display", "block", "important");
    emailFooter.style.setProperty("visibility", "visible", "important");
    const linkContainer = emailFooter.querySelector(".client-footer-links");
    if (linkContainer) {
      const anchors = [...linkContainer.querySelectorAll("a")].filter(
        (a) => !a.hidden && /^https?:\/\//i.test(a.getAttribute("href") || "")
      );
      linkContainer.querySelectorAll("a").forEach((a) => {
        if (a.hidden || !/^https?:\/\//i.test(a.getAttribute("href") || "")) a.remove();
      });
      if (anchors.length) {
        const cells = anchors
          .map((a) => {
            const link = a.cloneNode(true);
            link.setAttribute(
              "style",
              "display:inline-block;max-width:100%;white-space:normal;overflow-wrap:anywhere;word-break:break-word;margin:0;color:#14243d;text-decoration:none;font:12px/1.7 Arial,Helvetica,sans-serif;box-sizing:border-box"
            );
            link
              .querySelectorAll("span")
              .forEach((span) =>
                span.setAttribute(
                  "style",
                  "display:inline!important;visibility:visible!important;max-width:100%;white-space:normal;overflow-wrap:anywhere;word-break:break-word;font:12px/1.7 Arial,Helvetica,sans-serif;vertical-align:middle"
                )
              );
            link.querySelectorAll("img").forEach((img) => {
              img.setAttribute("width", "18");
              img.setAttribute("height", "18");
              img.setAttribute(
                "style",
                "display:inline-block;width:18px;height:18px;max-width:18px;max-height:18px;object-fit:contain;border:0;vertical-align:middle"
              );
            });
            return `<td class="strict-footer-social-cell" width="${Math.floor(100 / anchors.length)}%" valign="middle" align="center" style="width:${Math.floor(100 / anchors.length)}%;padding:0 2px;white-space:normal;text-align:center;vertical-align:middle;overflow:hidden;box-sizing:border-box">${link.outerHTML}</td>`;
          })
          .join("");
        linkContainer.innerHTML = `<table class="strict-footer-socials-layout" role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" width="100%" style="width:100%;max-width:100%;border-collapse:collapse;margin:6px auto;table-layout:fixed"><tr>${cells}</tr></table>`;
      }
      linkContainer.style.cssText = "display:block;margin:6px 0;text-align:center";
    }
  }

  // «Морской бриз»: заголовок и счетчик вариантов не включаем в письмо.
  if (currentTemplate === "travel") clone.querySelector(".client-offers-heading")?.remove();
  const rootClass = esc(document.body.className || "client-page");
  const outerMax =
    currentTemplate === "simple" || currentTemplate === "modern"
      ? "600px"
      : currentTemplate === "detailed"
        ? "700px"
        : "880px";
  const emailStyle =
    currentTemplate === "simple" || currentTemplate === "modern" || currentTemplate === "detailed"
      ? `<style>
@media only screen and (max-width:600px){
 .email-outer-canvas{width:100%!important;max-width:600px!important}
 .client-template-simple,.client-template-simple .client-shell,.client-template-simple .client-main,.client-template-simple .strict-offer,.client-template-simple .strict-offer-body,.client-template-simple .client-manager-intro,.client-template-simple .client-footer{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important}
 .client-template-simple .client-shell{padding:0!important}
 .client-template-simple .client-header{width:100%!important;max-width:100%!important;padding:10px 12px!important;box-sizing:border-box!important}
 .client-template-simple .client-header table,.client-template-simple .client-header tbody,.client-template-simple .client-header tr{display:block!important;width:100%!important;max-width:100%!important;table-layout:fixed!important}
 .client-template-simple .strict-header-brand-cell,.client-template-simple .strict-header-contact-cell{display:block!important;width:100%!important;max-width:100%!important;padding:5px 0!important;text-align:left!important;box-sizing:border-box!important}
 .client-template-simple .strict-header-brand-cell img{width:125px!important;max-width:100%!important;height:auto!important}
 .client-template-simple .strict-header-contact-cell,.client-template-simple .strict-header-contact-cell table,.client-template-simple .strict-header-contact-cell td{text-align:left!important;width:100%!important;max-width:100%!important}
 .client-template-simple .client-header-contacts,.client-template-simple .client-header-contacts a{font-size:12px!important;line-height:1.35!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-simple .client-hero{width:100%!important;max-width:100%!important;padding:18px 14px!important;box-sizing:border-box!important}
 .client-template-simple .client-hero h1{width:100%!important;max-width:100%!important;font-size:23px!important;line-height:1.2!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-simple .client-hero-meta{display:block!important;width:100%!important;max-width:100%!important;white-space:normal!important;overflow-wrap:anywhere!important}
 .client-template-simple .client-hero-meta>*{display:inline-block!important;max-width:100%!important;margin:0 8px 5px 0!important;white-space:normal!important}
 .client-template-simple .client-offers-heading{margin:0 14px!important}
 .client-template-simple .strict-offer{width:100%!important;max-width:100%!important;min-width:0!important}
 .client-template-simple .strict-photo,.client-template-simple .strict-photo a,.client-template-simple .strict-photo img{display:block!important;width:100%!important;max-width:100%!important;height:auto!important}
 .client-template-simple .strict-offer-body{width:100%!important;max-width:100%!important;min-width:0!important;padding:18px 14px 22px!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-simple .client-offer-title-row,.client-template-simple .client-offer-title-row h2,.client-template-simple .client-offer-title-row a,.client-template-simple .client-location,.client-template-simple .strict-description,.client-template-simple .strict-comment{width:100%!important;max-width:100%!important;min-width:0!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-simple .strict-details{width:100%!important;max-width:100%!important;table-layout:fixed!important;border-collapse:collapse!important}
 .client-template-simple .strict-details tr{width:100%!important;max-width:100%!important}
 .client-template-simple .strict-details td{max-width:100%!important;padding:7px 4px 7px 0!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-simple .strict-details td:first-child{width:32%!important;padding-right:8px!important}
 .client-template-simple .strict-details td+td{width:68%!important}
 .client-template-simple .strict-price-panel{width:100%!important;max-width:100%!important;min-width:0!important;overflow:hidden!important;box-sizing:border-box!important}
 .client-template-simple .strict-price-layout,.client-template-simple .strict-price-layout tbody,.client-template-simple .strict-price-layout tr{display:block!important;width:100%!important;max-width:100%!important;min-width:0!important;table-layout:auto!important}
 .client-template-simple .strict-price-info-cell,.client-template-simple .strict-price-cta-cell{display:block!important;width:100%!important;max-width:100%!important;min-width:0!important;padding:10px 0!important;text-align:left!important;box-sizing:border-box!important}
 .client-template-simple .strict-price-cta-cell{text-align:left!important}
 .client-template-simple .strict-price-panel .client-cta{display:block!important;width:100%!important;max-width:100%!important;padding:13px 12px!important;text-align:center!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-simple .client-price-caption-label,.client-template-simple .client-price-caption-nights{display:block!important;width:100%!important;max-width:100%!important}
 .client-template-simple .client-price-caption-separator{display:none!important}
 .client-template-simple .client-manager-intro{display:block!important;width:100%!important;max-width:100%!important;padding:18px 14px!important;box-sizing:border-box!important;overflow:hidden!important}
 .client-template-simple .client-manager-copy{display:block!important;width:100%!important;max-width:100%!important;min-width:0!important;box-sizing:border-box!important}
 .client-template-simple .client-manager-buttons{display:block!important;width:100%!important;max-width:100%!important;overflow:hidden!important}
 .client-template-simple .strict-footer-socials-layout{display:table!important;width:100%!important;max-width:100%!important;table-layout:fixed!important}
 .client-template-simple .strict-footer-socials-layout tr{display:table-row!important;width:100%!important;max-width:100%!important}
 .client-template-simple .strict-footer-social-cell{display:table-cell!important;width:auto!important;max-width:100%!important;padding:3px 2px!important;text-align:center!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-simple .strict-footer-social-cell a{display:inline-block!important;max-width:100%!important;font-size:11px!important;line-height:1.25!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-simple .strict-footer-social-cell img,.client-template-simple .client-social-icon{display:inline-block!important;width:16px!important;height:16px!important;max-width:16px!important;max-height:16px!important}
 .client-template-simple .client-footer{width:100%!important;max-width:100%!important;padding:18px 12px 22px!important;box-sizing:border-box!important}
 .client-template-simple .client-footer *{max-width:100%!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
}
@media only screen and (max-width:600px){
 .client-template-modern,.client-template-modern .client-shell,.client-template-modern .client-main,.client-template-modern .client-hero,.client-template-modern .client-manager-intro,.client-template-modern .client-offers,.client-template-modern .client-offer,.client-template-modern .client-offer-body,.client-template-modern .client-last-cta,.client-template-modern .client-footer{width:100%!important;max-width:100%!important;min-width:0!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important}
 .client-template-modern .client-shell{padding:0!important}
 .client-template-modern .client-main{border-radius:0!important;overflow:visible!important}
 .client-template-modern .client-header{display:block!important;width:100%!important;max-width:100%!important;padding:12px 14px!important;box-sizing:border-box!important}
 .client-template-modern .client-brand{display:block!important;width:auto!important;max-width:100%!important;margin:0 0 10px!important}
 .client-template-modern .client-brand img{display:block!important;width:125px!important;max-width:100%!important;height:auto!important}
 .client-template-modern .client-header-contacts{display:block!important;width:100%!important;max-width:100%!important;text-align:left!important;font-size:12px!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-modern .client-header-contacts a{display:block!important;max-width:100%!important;margin:3px 0!important;font-size:12px!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-modern .client-header-contacts .client-phone{font-size:14px!important}
 .client-template-modern .client-hero{padding:22px 16px!important;border-radius:0!important;overflow:hidden!important}
 .client-template-modern .client-hero h1{width:100%!important;max-width:100%!important;margin:12px 0 0!important;font-size:25px!important;line-height:1.2!important;letter-spacing:normal!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-modern .client-hero-meta{display:block!important;width:100%!important;max-width:100%!important;font-size:13px!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-modern .client-hero-meta>*{display:inline-block!important;max-width:100%!important;margin:0 8px 5px 0!important;white-space:normal!important}
 .client-template-modern .client-manager-intro{display:block!important;padding:18px 14px!important;overflow:visible!important}
 .client-template-modern .client-manager-avatar{margin:0 0 10px!important}
 .client-template-modern .client-manager-copy{display:block!important;width:100%!important;max-width:100%!important;min-width:0!important}
 .client-template-modern .client-manager-copy>strong,.client-template-modern .client-manager-copy>span,.client-template-modern .client-manager-copy p{display:block!important;width:100%!important;max-width:100%!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-modern .client-manager-buttons{display:flex!important;width:100%!important;max-width:100%!important;flex-wrap:wrap!important;gap:6px!important;overflow:visible!important}
 .client-template-modern .client-manager-buttons a{display:inline-block!important;max-width:100%!important;padding:7px 10px!important;font-size:11px!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-modern .client-offers-heading{display:block!important;width:auto!important;max-width:100%!important;margin:0 14px!important;padding:18px 0 12px!important}
 .client-template-modern .client-offers-heading h2{font-size:19px!important;white-space:normal!important;overflow-wrap:anywhere!important}
 .client-template-modern .client-offers-heading>span{display:inline-block!important;margin-top:6px!important;white-space:normal!important}
 .client-template-modern .client-offers{display:block!important;padding:0 10px 20px!important}
 .client-template-modern .client-offer{display:block!important;margin:0 0 16px!important;border-radius:12px!important;overflow:hidden!important;transform:none!important}
 .client-template-modern .client-photo-wrap,.client-template-modern .client-photo-wrap a{display:block!important;width:100%!important;max-width:100%!important}
 .client-template-modern .client-photo{display:block!important;width:100%!important;max-width:100%!important;height:auto!important;max-height:none!important;object-fit:contain!important}
 .client-template-modern .client-offer-body{display:block!important;padding:16px 14px!important;overflow:visible!important}
 .client-template-modern .client-offer-title-row{display:block!important;width:100%!important;max-width:100%!important;min-width:0!important}
 .client-template-modern .client-offer-title-row h2,.client-template-modern .client-offer-title-row h2 a{display:block!important;width:100%!important;max-width:100%!important;min-width:0!important;font-size:19px!important;line-height:1.25!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-modern .client-offer-mark{display:none!important}
 .client-template-modern .client-location,.client-template-modern .client-description,.client-template-modern .client-manager-note,.client-template-modern .client-terms{width:100%!important;max-width:100%!important;min-width:0!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-modern .client-chips{display:flex!important;width:100%!important;max-width:100%!important;flex-wrap:wrap!important;gap:5px!important}
 .client-template-modern .client-chip{max-width:100%!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-modern .client-price-panel{display:block!important;width:100%!important;max-width:100%!important;min-width:0!important;margin-top:16px!important;padding:14px!important;text-align:left!important;box-sizing:border-box!important;overflow:visible!important}
 .client-template-modern .client-price-block,.client-template-modern .client-price-caption{display:block!important;width:100%!important;max-width:100%!important;min-width:0!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-modern .client-price{font-size:25px!important}
 .client-template-modern .client-cta{display:block!important;width:100%!important;max-width:100%!important;margin:12px 0 0!important;padding:12px 10px!important;text-align:center!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-modern .client-last-cta{padding:20px 14px!important;text-align:left!important}
 .client-template-modern .client-last-cta h2,.client-template-modern .client-last-cta p{width:100%!important;max-width:100%!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-modern .client-last-cta>a{display:block!important;width:100%!important;max-width:100%!important;text-align:center!important;box-sizing:border-box!important}
 .client-template-modern .client-footer{padding:18px 12px 22px!important;text-align:center!important}
 .client-template-modern .client-footer *{max-width:100%!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-modern .client-footer-links{display:flex!important;justify-content:center!important;flex-wrap:wrap!important;gap:8px!important}
 .client-template-modern img{max-width:100%!important;height:auto!important}
 .client-template-modern table{width:100%!important;max-width:100%!important;table-layout:fixed!important}
 .client-template-modern td{max-width:100%!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-modern .modern-email-price-layout,.client-template-modern .modern-email-price-layout tbody,.client-template-modern .modern-email-price-layout tr{display:block!important;width:100%!important;max-width:100%!important;min-width:0!important;table-layout:auto!important}
 .client-template-modern .modern-email-price-cell,.client-template-modern .modern-email-cta-cell{display:block!important;width:100%!important;max-width:100%!important;min-width:0!important;padding:12px 0!important;text-align:center!important;box-sizing:border-box!important}
 .client-template-modern .modern-email-price-cell .client-price{white-space:nowrap!important;font-size:29px!important;line-height:1.15!important;}
 .client-template-modern .modern-email-cta-cell .client-cta{display:block!important;width:100%!important;max-width:100%!important;height:auto!important;min-height:0!important;margin:0!important;padding:15px 10px!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:normal!important;box-sizing:border-box!important}
 .client-template-modern .modern-email-social-layout{display:table!important;width:100%!important;max-width:100%!important;table-layout:fixed!important}
 .client-template-modern .modern-email-social-layout tr{display:table-row!important;width:100%!important;max-width:100%!important}
 .client-template-modern .modern-email-social-cell{display:table-cell!important;width:auto!important;max-width:100%!important;padding:3px 2px!important;vertical-align:middle!important;box-sizing:border-box!important}
 .client-template-modern .modern-email-social-cell a{display:inline-block!important;max-width:100%!important;padding:6px 3px!important;font-size:10px!important;line-height:1.2!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;box-sizing:border-box!important}
 .client-template-modern .modern-email-social-cell img{display:inline-block!important;width:18px!important;height:18px!important;max-width:18px!important;max-height:18px!important;vertical-align:middle!important}
 .client-template-modern .client-header-contacts,.client-template-modern .client-header-contacts a{width:100%!important;max-width:100%!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
 .client-template-modern .client-header-contacts .client-phone{font-size:14px!important;line-height:1.35!important;white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important}
}@media only screen and (max-width:640px){
 .client-template-detailed .client-shell{width:100%!important;max-width:100%!important;padding:0!important}
 .client-template-detailed .client-header{margin:0!important;padding:18px 16px!important}
 .client-template-detailed .client-main{width:100%!important;max-width:100%!important}
 .client-template-detailed .client-hero{padding:24px 18px 18px!important}
 .client-template-detailed .client-manager-intro{margin:0 16px 18px!important}
 .client-template-detailed .client-offers-heading{margin:0 16px!important}
 .client-template-detailed .client-offers{padding:0 16px 8px!important}
 .client-template-detailed .universal-offer{width:100%!important;max-width:100%!important;margin:0 0 18px!important}
 .client-template-detailed .universal-offer-inner{padding:18px 14px!important}
 .client-template-detailed .universal-layout,.client-template-detailed .universal-layout tbody,.client-template-detailed .universal-layout tr{display:block!important;width:100%!important;max-width:100%!important}
 .client-template-detailed .universal-image-cell,.client-template-detailed .universal-params-cell{display:block!important;width:100%!important;max-width:100%!important;padding:0!important}
 .client-template-detailed .universal-image-cell{margin-bottom:14px!important}
 .client-template-detailed .universal-image-link{position:static!important;display:block!important;width:100%!important;max-width:100%!important;height:auto!important;min-height:0!important}\n .client-template-detailed .universal-image-link img{display:block!important;width:100%!important;max-width:100%!important;height:auto!important}
 .client-template-detailed .universal-price-row{table-layout:fixed!important}
 .client-template-detailed .universal-price-cell{width:55%!important;padding-right:6px!important}
 .client-template-detailed .universal-cta-cell{width:45%!important}
 .client-template-detailed .universal-price{font-size:23px!important;overflow-wrap:anywhere!important}
 .client-template-detailed .universal-cta{display:block!important;padding:11px 6px!important;font-size:12px!important;white-space:normal!important}
}

</style>`
      : "";
  return `${emailStyle}<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" width="100%" class="email-outer-canvas" style="width:100%;max-width:${outerMax};margin:0 auto;border-collapse:collapse;table-layout:fixed;background:#fff"><tr><td align="center" style="width:100%;max-width:100%;padding:0;text-align:center;box-sizing:border-box"><div class="${rootClass}" style="display:block;width:100%;max-width:${outerMax};min-width:0;margin:0 auto;padding:0;background:#fff;font-family:Arial,Helvetica,sans-serif;text-align:left;overflow:visible;box-sizing:border-box">${clone.outerHTML}</div></td></tr></table>`;
}
function sanitizeEmailHtml(html) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  doc.querySelectorAll("script,iframe,frame,object,embed,form,meta,base,link").forEach((el) => el.remove());
  doc.querySelectorAll("*").forEach((el) => {
    [...el.attributes].forEach((attr) => {
      const name = attr.name.toLowerCase(),
        val = attr.value.trim();
      if (name.startsWith("on") || name === "srcdoc") el.removeAttribute(attr.name);
      else if (["href", "src", "xlink:href", "action", "formaction"].includes(name) && /^\s*javascript:/i.test(val))
        el.removeAttribute(attr.name);
    });
  });
  if (
    (currentTemplate === "simple" || currentTemplate === "detailed") &&
    doc.body.querySelector("table.tb-table-email")
  ) {
    // DOMParser moves initial style tags into HEAD. Preserve the known scoped
    // responsive stylesheet, not arbitrary CSS supplied in edited source.
    doc.querySelectorAll("style").forEach((el) => el.remove());
    return collectionTableEmailStyle + doc.body.innerHTML;
  }
  if (
    (currentTemplate === "modern" || currentTemplate === "travel") &&
    doc.body.querySelector("table.tb-modern-email")
  ) {
    doc.querySelectorAll("style").forEach((el) => el.remove());
    return modernCollectionEmailStyle + doc.body.innerHTML;
  }
  if (
    (currentTemplate === "journal" || currentTemplate === "premium") &&
    doc.body.querySelector("table.tb-editorial-email")
  ) {
    doc.querySelectorAll("style").forEach((el) => el.remove());
    return editorialCollectionEmailStyle + doc.body.innerHTML;
  }
  if (currentTemplate === "route" && doc.body.querySelector("table.tb-route-email")) {
    doc.querySelectorAll("style").forEach((el) => el.remove());
    return routeCollectionEmailStyle + doc.body.innerHTML;
  }
  if (currentTemplate === "cards-scroll" && doc.body.querySelector("table.tb-atlas-email")) {
    doc.querySelectorAll("style").forEach((el) => el.remove());
    return atlasCollectionEmailStyle + doc.body.innerHTML;
  }
  return doc.body.innerHTML;
}
function normalizeStrictEmailForMobile(html) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  const page = doc.querySelector(".client-template-simple");
  if (!page) return html;
  // Explicitly wrap strict-template descriptions in the email/editor HTML.
  // The copied page styles can otherwise retain a fixed desktop text width.
  page.querySelectorAll(".strict-description,.strict-comment").forEach((el) => {
    el.style.setProperty("display", "block", "important");
    el.style.setProperty("width", "100%", "important");
    el.style.setProperty("max-width", "100%", "important");
    el.style.setProperty("min-width", "0", "important");
    el.style.setProperty("white-space", "pre-wrap", "important");
    el.style.setProperty("overflow-wrap", "anywhere", "important");
    el.style.setProperty("word-break", "break-word", "important");
    el.style.setProperty("box-sizing", "border-box", "important");
  });
  page.querySelectorAll(".strict-offer-body").forEach((el) => {
    el.style.setProperty("width", "100%", "important");
    el.style.setProperty("max-width", "100%", "important");
    el.style.setProperty("min-width", "0", "important");
    el.style.setProperty("box-sizing", "border-box", "important");
  });
  page.style.setProperty("width", "100%", "important");
  page.style.setProperty("max-width", "100%", "important");
  page.style.setProperty("margin", "0 auto", "important");
  page.style.setProperty("overflow", "visible", "important");
  const shell = page.querySelector(".client-shell");
  if (shell) {
    shell.style.setProperty("width", "100%", "important");
    shell.style.setProperty("max-width", "600px", "important");
    shell.style.setProperty("padding", "12px 0 22px", "important");
  }
  const main = page.querySelector(".client-main");
  if (main) {
    main.style.setProperty("width", "100%", "important");
    main.style.setProperty("max-width", "600px", "important");
    main.style.setProperty("margin", "18px auto", "important");
    main.style.setProperty("padding", "0", "important");
  }
  // Reset computed desktop pixel widths copied from the live preview. They cause
  // Gmail mobile to shrink the whole message to a narrow strip.
  page
    .querySelectorAll(
      ".strict-offer-number,.strict-description,.strict-details,.strict-details tbody,.strict-details tr,.strict-details td,.client-manager-intro,.client-manager-copy > p,.client-manager-copy > strong,.client-footer,.client-footer *,.client-hero-meta,.client-hero-meta *"
    )
    .forEach((el) => {
      const w = el.style.getPropertyValue("width");
      if (/^-?\d+(?:\.\d+)?px$/i.test(w)) el.style.setProperty("width", "100%", "important");
      const ml = el.style.getPropertyValue("margin-left");
      if (/^-?\d+(?:\.\d+)?px$/i.test(ml)) el.style.setProperty("margin-left", "0", "important");
      const max = el.style.getPropertyValue("max-width");
      if (max === "none") el.style.setProperty("max-width", "100%", "important");
    });
  page.querySelectorAll(".client-hero").forEach((hero) => {
    hero.style.setProperty("height", "auto", "important");
    hero.style.setProperty("min-height", "0", "important");
    hero.style.setProperty("overflow", "visible", "important");
    hero.style.setProperty("padding-bottom", "18px", "important");
    hero.style.setProperty("box-sizing", "border-box", "important");
  });
  page.querySelectorAll(".client-hero-meta").forEach((el) => {
    el.style.cssText =
      "display:block;width:100%;max-width:100%;height:auto;min-height:0;margin:8px 0 0;padding:0 0 8px;line-height:1.5;white-space:nowrap;overflow:visible;position:static;float:none;clear:both;box-sizing:border-box";
    el.querySelectorAll(".travel-meta-arrival,.travel-meta-nights").forEach((span) => {
      span.style.cssText =
        "display:inline-block;width:auto;max-width:none;height:auto;min-height:0;margin:0 18px 0 0;padding:0;white-space:nowrap;position:static;float:none;vertical-align:middle;line-height:1.5;box-sizing:border-box";
    });
  });
  page.querySelectorAll(".strict-details").forEach((table) => {
    table.style.setProperty("display", "table", "important");
    table.style.setProperty("width", "100%", "important");
    table.style.setProperty("max-width", "100%", "important");
    table.style.setProperty("table-layout", "fixed", "important");
    table.style.setProperty("border-collapse", "collapse", "important");
    table.querySelectorAll("td").forEach((td, i) => {
      td.style.setProperty("width", i % 2 === 0 ? "30%" : "70%", "important");
      td.style.setProperty("max-width", "100%", "important");
      td.style.setProperty("overflow-wrap", "anywhere", "important");
      td.style.setProperty("word-break", "break-word", "important");
    });
  });
  page
    .querySelectorAll(
      ".client-offer,.strict-offer-body,.client-offer-title-row,.client-offer-title-row h2,.client-location,.strict-description,.strict-comment,.strict-details,.strict-price-panel,.strict-price-copy,.client-price,.client-price-caption,.client-manager-note,.client-terms"
    )
    .forEach((el) => {
      el.style.setProperty("width", "100%", "important");
      el.style.setProperty("max-width", "100%", "important");
      el.style.setProperty("min-width", "0", "important");
      el.style.setProperty("box-sizing", "border-box", "important");
      el.style.setProperty("white-space", "normal", "important");
      el.style.setProperty("overflow-wrap", "anywhere", "important");
      el.style.setProperty("word-break", "break-word", "important");
    });
  page.querySelectorAll(".strict-price-panel").forEach((panel) => {
    panel.style.setProperty("display", "block", "important");
    panel.style.setProperty("overflow", "visible", "important");
  });
  page.querySelectorAll(".strict-price-copy,.client-cta").forEach((el) => {
    el.style.setProperty("display", "block", "important");
    el.style.setProperty("width", "100%", "important");
    el.style.setProperty("max-width", "100%", "important");
  });
  page.querySelectorAll(".client-header .client-brand").forEach((el) => {
    el.style.setProperty("width", "auto", "important");
    el.style.setProperty("max-width", "100%", "important");
  });
  page.querySelectorAll(".client-social-icon").forEach((img) => {
    img.setAttribute("width", "20");
    img.setAttribute("height", "20");
    img.setAttribute(
      "style",
      "display:inline-block;width:20px;height:20px;max-width:20px;max-height:20px;object-fit:contain;border:0;vertical-align:middle"
    );
  });
  page.querySelectorAll(".client-manager-buttons a,.client-footer-links a").forEach((a) => {
    a.style.setProperty("display", "inline-block", "important");
    a.style.setProperty("width", "auto", "important");
    a.style.setProperty("max-width", "none", "important");
    a.style.setProperty("white-space", "nowrap", "important");
    a.style.setProperty("overflow-wrap", "normal", "important");
    a.style.setProperty("word-break", "keep-all", "important");
    a.querySelectorAll("img").forEach((img) => {
      img.setAttribute("width", "20");
      img.setAttribute("height", "20");
      img.setAttribute(
        "style",
        "display:inline-block;width:20px;height:20px;max-width:20px;max-height:20px;object-fit:contain;border:0;vertical-align:middle"
      );
    });
  });
  page.querySelectorAll(".client-manager-buttons table").forEach((table) => {
    table.style.setProperty("width", "auto", "important");
    table.style.setProperty("max-width", "100%", "important");
    table.style.setProperty("table-layout", "auto", "important");
  });
  page
    .querySelectorAll(".client-manager-buttons td,.client-footer-links td")
    .forEach((td) => td.style.setProperty("white-space", "nowrap", "important"));
  page.querySelectorAll(".client-footer,.client-footer div").forEach((el) => {
    el.style.setProperty("width", "100%", "important");
    el.style.setProperty("max-width", "100%", "important");
  });
  page.querySelectorAll("*").forEach((el) => {
    el.style.setProperty("box-sizing", "border-box", "important");
    el.style.setProperty("max-width", "100%", "important");
    el.style.setProperty("min-width", "0", "important");
    const width = el.style
      .getPropertyValue("width")
      .trim()
      .match(/^(\d+(?:\.\d+)?)px$/i);
    if (width && Number(width[1]) > 160) el.style.setProperty("width", "100%", "important");
    const attrWidth = Number.parseFloat(el.getAttribute("width") || "");
    if (Number.isFinite(attrWidth) && attrWidth > 160) el.setAttribute("width", "100%");
  });
  doc.querySelectorAll("img").forEach((img) => {
    if (img.classList.contains("client-social-icon")) {
      img.setAttribute("width", "20");
      img.setAttribute("height", "20");
    }
  });
  // Final mobile-safe overrides for Strict email cards. Avoid width:100% plus
  // horizontal padding on content-box clients (notably Gmail mobile), which makes
  // the offer body exceed the message viewport.
  page.querySelectorAll(".strict-offer").forEach((card) => {
    card.style.setProperty("display", "block", "important");
    card.style.setProperty("width", "100%", "important");
    card.style.setProperty("max-width", "100%", "important");
    card.style.setProperty("min-width", "0", "important");
    card.style.setProperty("margin", "0 0 16px", "important");
    card.style.setProperty("padding", "0", "important");
    card.style.setProperty("box-sizing", "border-box", "important");
    card.style.setProperty("overflow", "hidden", "important");
  });
  page.querySelectorAll(".strict-photo,.strict-photo a,.strict-photo img").forEach((el) => {
    el.style.setProperty("display", "block", "important");
    el.style.setProperty("width", "100%", "important");
    el.style.setProperty("max-width", "100%", "important");
    el.style.setProperty("height", "auto", "important");
    el.style.setProperty("margin", "0", "important");
    el.style.setProperty("box-sizing", "border-box", "important");
  });
  page.querySelectorAll(".strict-offer-body").forEach((body) => {
    // auto width leaves room for left/right padding even when box-sizing is ignored.
    body.style.setProperty("display", "block", "important");
    body.style.setProperty("width", "auto", "important");
    body.style.setProperty("max-width", "100%", "important");
    body.style.setProperty("min-width", "0", "important");
    body.style.setProperty("margin", "0", "important");
    body.style.setProperty("padding", "18px 14px 22px", "important");
    body.style.setProperty("box-sizing", "border-box", "important");
    body.style.setProperty("overflow", "hidden", "important");
    body.style.setProperty("white-space", "normal", "important");
    body.style.setProperty("overflow-wrap", "anywhere", "important");
    body.style.setProperty("word-break", "break-word", "important");
  });
  page
    .querySelectorAll(
      ".strict-offer-body .client-offer-title-row,.strict-offer-body .client-offer-title-row h2,.strict-offer-body .client-offer-title-row a,.strict-offer-body .client-location,.strict-offer-body .strict-description,.strict-offer-body .strict-comment,.strict-offer-body .strict-terms,.strict-offer-body .strict-price-copy,.strict-offer-body .client-price,.strict-offer-body .client-price-caption"
    )
    .forEach((el) => {
      el.style.setProperty("display", "block", "important");
      el.style.setProperty("width", "auto", "important");
      el.style.setProperty("max-width", "100%", "important");
      el.style.setProperty("min-width", "0", "important");
      el.style.setProperty("white-space", "normal", "important");
      el.style.setProperty("overflow-wrap", "anywhere", "important");
      el.style.setProperty("word-wrap", "break-word", "important");
      el.style.setProperty("word-break", "break-word", "important");
      el.style.setProperty("box-sizing", "border-box", "important");
    });
  page.querySelectorAll(".strict-details").forEach((table) => {
    table.setAttribute("width", "100%");
    table.style.setProperty("display", "table", "important");
    table.style.setProperty("width", "100%", "important");
    table.style.setProperty("max-width", "100%", "important");
    table.style.setProperty("min-width", "0", "important");
    table.style.setProperty("table-layout", "fixed", "important");
    table.style.setProperty("border-collapse", "collapse", "important");
    table.querySelectorAll("td").forEach((td, index) => {
      td.style.setProperty("width", index % 2 === 0 ? "30%" : "70%", "important");
      td.style.setProperty("max-width", "100%", "important");
      td.style.setProperty("min-width", "0", "important");
      td.style.setProperty("white-space", "normal", "important");
      td.style.setProperty("overflow-wrap", "anywhere", "important");
      td.style.setProperty("word-wrap", "break-word", "important");
      td.style.setProperty("word-break", "break-word", "important");
      td.style.setProperty("box-sizing", "border-box", "important");
    });
  });
  page.querySelectorAll(".strict-price-panel").forEach((panel) => {
    panel.style.setProperty("display", "block", "important");
    panel.style.setProperty("width", "auto", "important");
    panel.style.setProperty("max-width", "100%", "important");
    panel.style.setProperty("min-width", "0", "important");
    panel.style.setProperty("margin", "16px 0 0", "important");
    panel.style.setProperty("padding", "12px 0 0", "important");
    panel.style.setProperty("box-sizing", "border-box", "important");
    panel.style.setProperty("overflow", "hidden", "important");
  });
  page.querySelectorAll(".strict-price-copy,.strict-price-panel .client-cta").forEach((el) => {
    el.style.setProperty("display", "block", "important");
    el.style.setProperty("width", "auto", "important");
    el.style.setProperty("max-width", "100%", "important");
    el.style.setProperty("min-width", "0", "important");
    el.style.setProperty("margin", "0", "important");
    el.style.setProperty("white-space", "normal", "important");
    el.style.setProperty("overflow-wrap", "anywhere", "important");
    el.style.setProperty("word-break", "break-word", "important");
    el.style.setProperty("box-sizing", "border-box", "important");
  });
  page.querySelectorAll(".strict-price-panel .client-cta").forEach((button) => {
    button.style.setProperty("padding", "13px 12px", "important");
    button.style.setProperty("text-align", "center", "important");
  });
  // Put embedded responsive styles in the document head, like the reference email.
  doc.body.querySelectorAll("style").forEach((style) => doc.head.appendChild(style));
  return doc.head.innerHTML + doc.body.innerHTML;
}
function setEmailHtmlMode(enabled) {
  const visual = document.getElementById("emailBodyVisual"),
    source = document.getElementById("emailBodySource"),
    actions = document.getElementById("emailHtmlActions"),
    toolbar = document.getElementById("emailEditorToolbar");
  if (enabled) {
    source.value = visual.innerHTML;
    visual.hidden = true;
    source.hidden = false;
    actions.hidden = false;
    toolbar.querySelectorAll('button,select,input[type="color"]').forEach((b) => (b.disabled = true));
    document.getElementById("emailHtmlMode").disabled = true;
    source.focus();
  } else {
    visual.innerHTML = sanitizeEmailHtml(source.value);
    visual.hidden = false;
    source.hidden = true;
    actions.hidden = true;
    toolbar.querySelectorAll('button,select,input[type="color"]').forEach((b) => (b.disabled = false));
    document.getElementById("emailHtmlMode").disabled = false;
    visual.focus();
  }
}
function initEmailPreview() {
  const modalRoot = document.getElementById("emailPreviewModal");
  // Keep the fixed dialog outside the transformed/clipped client shell.
  // Otherwise some browsers can paint its editable image content as a standalone layer.
  if (modalRoot && modalRoot.parentElement !== document.body) document.body.appendChild(modalRoot);
  const sendButton = document.getElementById("sendCollectionEmail");
  if (sendButton && !sendButton.dataset.emailPreviewBound) {
    sendButton.dataset.emailPreviewBound = "1";
    sendButton.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        openEmailPreview();
      },
      true
    );
  }
  const modal = document.getElementById("emailPreviewModal"),
    recipient = document.getElementById("emailPreviewRecipient"),
    form = document.getElementById("emailPreviewForm"),
    visual = document.getElementById("emailBodyVisual"),
    toolbar = document.getElementById("emailEditorToolbar"),
    imageFile = document.getElementById("emailImageFile");
  document.getElementById("closeEmailPreview").onclick = closeEmailPreview;
  document.getElementById("cancelEmailPreview").onclick = closeEmailPreview;
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeEmailPreview();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.hidden) closeEmailPreview();
  });
  recipient.addEventListener("blur", () => saveCollectionClientEmail(true));
  const runEmailCommand = (command, valueArg = null) => {
    visual.focus();
    document.execCommand(command, false, valueArg);
  };
  toolbar
    .querySelectorAll("[data-command]")
    .forEach((button) => button.addEventListener("mousedown", (event) => event.preventDefault()));
  toolbar
    .querySelectorAll("[data-command]")
    .forEach((button) => button.addEventListener("click", () => runEmailCommand(button.dataset.command)));
  document
    .getElementById("emailBlockFormat")
    .addEventListener("change", (event) => runEmailCommand("formatBlock", event.target.value));
  document
    .getElementById("emailFontName")
    .addEventListener("change", (event) => runEmailCommand("fontName", event.target.value));
  document
    .getElementById("emailFontSize")
    .addEventListener("change", (event) => runEmailCommand("fontSize", event.target.value));
  document
    .getElementById("emailTextColor")
    .addEventListener("input", (event) => runEmailCommand("foreColor", event.target.value));
  document
    .getElementById("emailHighlightColor")
    .addEventListener("input", (event) => runEmailCommand("hiliteColor", event.target.value));
  document.getElementById("emailInsertLink").onclick = () => {
    const url = prompt("Введите URL ссылки:", "https://");
    if (url && /^https?:\/\//i.test(url)) {
      visual.focus();
      document.execCommand("createLink", false, url);
    }
  };
  document.getElementById("emailInsertImage").onclick = () => imageFile.click();
  imageFile.addEventListener("change", () => {
    const file = imageFile.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      document.getElementById("emailPreviewStatus").textContent = "Выберите файл изображения.";
      imageFile.value = "";
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      document.getElementById("emailPreviewStatus").textContent = "Изображение должно быть не больше 5 МБ.";
      imageFile.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      visual.focus();
      document.execCommand(
        "insertHTML",
        false,
        `<img src="${reader.result}" alt="" style="max-width:100%;height:auto">`
      );
    };
    reader.readAsDataURL(file);
    imageFile.value = "";
  });
  document.getElementById("emailHtmlMode").onclick = () => setEmailHtmlMode(true);
  document.getElementById("emailApplyHtml").onclick = () => setEmailHtmlMode(false);
  document.getElementById("emailBackToVisual").onclick = () => setEmailHtmlMode(false);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!managerMode) return;
    const status = document.getElementById("emailPreviewStatus"),
      submit = form.querySelector('button[type="submit"]'),
      to = recipient.value.trim(),
      subject = document.getElementById("emailPreviewSubject").value.trim();
    let html = document.getElementById("emailBodySource").hidden
      ? visual.innerHTML
      : document.getElementById("emailBodySource").value;
    if (!to || !subject) {
      status.textContent = "Заполните Email получателя и тему письма.";
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      status.textContent = "Проверьте Email получателя.";
      return;
    }
    submit.disabled = true;
    submit.textContent = "Отправляем…";
    status.textContent = "Отправляем письмо через SMTP…";
    try {
      if (currentCollection?.clientId) {
        const saved = await saveCollectionClientEmail(false);
        if (!saved) throw Error("Не удалось сохранить Email клиента.");
      }
      if (currentTemplate === "simple" || currentTemplate === "detailed") {
        const parsed = new DOMParser().parseFromString(html, "text/html");
        if (parsed.body.querySelector("table.tb-table-email")) html = sanitizeEmailHtml(html);
        else if (currentTemplate === "simple") html = normalizeStrictEmailForMobile(html);
      } else if (currentTemplate === "modern" || currentTemplate === "travel") {
        const parsed = new DOMParser().parseFromString(html, "text/html");
        if (parsed.body.querySelector("table.tb-modern-email")) html = sanitizeEmailHtml(html);
      } else if (currentTemplate === "journal" || currentTemplate === "premium") {
        const parsed = new DOMParser().parseFromString(html, "text/html");
        if (parsed.body.querySelector("table.tb-editorial-email")) html = sanitizeEmailHtml(html);
      } else if (currentTemplate === "route") {
        const parsed = new DOMParser().parseFromString(html, "text/html");
        if (parsed.body.querySelector("table.tb-route-email")) html = sanitizeEmailHtml(html);
      } else if (currentTemplate === "cards-scroll") {
        const parsed = new DOMParser().parseFromString(html, "text/html");
        if (parsed.body.querySelector("table.tb-atlas-email")) html = sanitizeEmailHtml(html);
      }
      const response = await fetch("/api/collections/" + encodeURIComponent(id) + "/email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ to, subject, html })
        }),
        data = await response.json();
      if (!response.ok) throw Error(data.error || "Не удалось отправить письмо.");
      status.textContent = data.warning || "Письмо успешно отправлено на " + to + ".";
    } catch (error) {
      status.textContent = error.message || "Ошибка отправки письма.";
    } finally {
      submit.disabled = false;
      submit.textContent = "Отправить";
    }
  });
}
function journalGuests(o) {
  const adults = o.adults ?? o.adultsCount ?? o.adultCount ?? o.touristsAdults ?? "";
  const children = o.children ?? o.childrenCount ?? o.childCount ?? o.touristsChildren ?? 0;
  const ages = Array.isArray(o.childAges)
    ? o.childAges
    : Array.isArray(o.childrenAges)
      ? o.childrenAges
      : Array.isArray(o.child_ages)
        ? o.child_ages
        : [];
  return [adults ? String(adults) + " взрослых" : "", childrenLabel({ ...o, adults, children, childAges: ages })]
    .filter(Boolean)
    .join(" + ");
}
function journalOfferHtml(o, i, priceMarkup = formatOfferPriceMarkup) {
  const hotel = value(o.hotel, "Вариант размещения"),
    image = value(o.customImage || o.image || o.sourceImage),
    description = value(o.description),
    descriptionChars = Array.from(description),
    descriptionExcerpt =
      descriptionChars.length > 360 ? descriptionChars.slice(0, 359).join("").trimEnd() + "…" : description,
    guests = journalGuests(o);
  const detail = [
    ["Даты заезда", o.date],
    ["Ночей", o.nights],
    ["Состав отдыхающих", guests],
    ["Номер", o.room],
    ["Питание", o.meal],
    ["Город вылета", o.departureCity],
    ["Перелёт", o.flightIncluded === "yes" ? "Включён" : o.flightIncluded === "no" ? "Не включён" : ""],
    ["Тариф", o.tariff]
  ].filter((x) => value(x[1]));
  const rows = detail
    .map(
      (x) => '<div class="journal-detail"><span>' + esc(x[0]) + "</span><strong>" + esc(value(x[1])) + "</strong></div>"
    )
    .join("");
  return (
    '<article class="journal-offer" id="journal-offer-' +
    i +
    '">' +
    (image
      ? '<a class="journal-photo-link" href="' +
        esc(objectDescriptionUrl(o)) +
        '" target="_blank"><img class="journal-photo" src="' +
        esc(image) +
        '" alt="' +
        esc(hotel) +
        '" loading="' +
        (i > 0 ? "lazy" : "eager") +
        '" onerror="this.parentElement.classList.add(\'image-error\')"><span class="journal-no-photo journal-photo-error-placeholder">Фотография объекта не добавлена</span></a>'
      : '<div class="journal-no-photo">Фотография объекта не добавлена</div>') +
    '<div class="journal-offer-content"><div class="journal-offer-kicker">ВАРИАНТ ' +
    (i + 1) +
    "</div><h2>" +
    objectTitleLink(o, hotel) +
    "</h2>" +
    (o.location ? '<div class="journal-location">' + esc(o.location) + "</div>" : "") +
    (description
      ? '<div class="journal-description" data-full="' +
        esc(description) +
        '">' +
        esc(descriptionExcerpt) +
        "</div>" +
        (descriptionChars.length > 360
          ? '<button type="button" class="client-description-toggle journal-description-toggle" aria-expanded="false">Подробнее</button>'
          : "")
      : "") +
    '<div class="journal-details">' +
    rows +
    "</div>" +
    (o.comment
      ? '<div class="journal-note"><strong>Комментарий менеджера</strong><div>' + esc(o.comment) + "</div></div>"
      : "") +
    (o.cancellation
      ? '<div class="journal-note journal-terms"><strong>Условия</strong><div>' + esc(o.cancellation) + "</div></div>"
      : "") +
    '<div class="journal-price-row"><div><div class="journal-price">' +
    priceMarkup(o) +
    '</div><div class="journal-price-caption">Стоимость всего предложения</div></div><a class="client-cta journal-cta" href="' +
    bookingInquiryUrl(i) +
    '">Забронировать</a></div></div></article>'
  );
}
function journalCollectionHtml(collection, offers, priceMarkup = formatOfferPriceMarkup) {
  const first = offers[0] || {},
    settings = managerSettings || {},
    company = value(settings.companyName, "Туристическая компания"),
    logo = value(settings.logo),
    manager = value(settings.name, "Ваш менеджер"),
    guests = journalGuests(first);
  const toc = offers
    .map(
      (o, i) =>
        '<tr><td class="journal-index">' +
        (i + 1) +
        '</td><td><a href="#journal-offer-' +
        i +
        '">' +
        esc(value(o.hotel, "Вариант размещения")) +
        '</a></td><td class="journal-content-price">' +
        priceMarkup(o) +
        "</td></tr>"
    )
    .join("");
  const managerBlock =
    '<section class="journal-manager">' +
    (settings.managerPhoto ? '<img src="' + esc(settings.managerPhoto) + '" alt="">' : "") +
    "<div><strong>" +
    esc(manager) +
    "</strong><p>" +
    esc(
      value(settings.welcomeText, "Я ваш персональный менеджер. Помогу выбрать подходящий вариант и отвечу на вопросы.")
    ) +
    '</p><div class="journal-manager-links">' +
    managerContactLinks() +
    "</div></div></section>";
  return (
    '<div class="journal-page"><header class="journal-header"><div class="journal-brand">' +
    (logo
      ? '<a href="' +
        esc(settings.website || "https://tourboard.online") +
        '"><img src="' +
        esc(logo) +
        '" alt="' +
        esc(company) +
        '"></a>'
      : "<strong>" + esc(company) + "</strong>") +
    '</div><div class="journal-contacts">' +
    (settings.phone
      ? '<a href="tel:' + esc(String(settings.phone).replace(/[^+\d]/g, "")) + '">' + esc(settings.phone) + "</a>"
      : "") +
    (settings.email ? '<a href="mailto:' + esc(settings.email) + '">' + esc(settings.email) + "</a>" : "") +
    '</div></header><section class="journal-hero"><div class="journal-eyebrow">ПОДБОРКА ДЛЯ ВАС</div><h1>' +
    esc(value(collection.title, "Подборка отдыха")) +
    '</h1><div class="journal-trip-meta">' +
    (first.date ? "<span>ЗАЕЗД&nbsp;" + esc(first.date) + "</span>" : "") +
    (first.nights ? "<span>" + esc(first.nights) + " НОЧЕЙ</span>" : "") +
    (guests ? "<span>" + esc(guests) + "</span>" : "") +
    "</div></section>" +
    managerBlock +
    '<section class="journal-offers">' +
    (offers.length
      ? offers.map((o, i) => journalOfferHtml(o, i, priceMarkup)).join("")
      : "<p>В подборке пока нет предложений.</p>") +
    '</section><section class="journal-final"><h2>Не нашли подходящий вариант?</h2><p>Напишите менеджеру — подберём отдых под ваши пожелания.</p><a href="' +
    primaryContact() +
    '">Связаться с менеджером</a></section></div>'
  );
}
function render(c) {
  if (app.dataset.exampleSeo !== "true") document.title = value(c.title, "Подбор отдыха");
  const offers = c.offers || [];
  const rawTemplate = c.template || "modern";
  const template = ["detailed", "simple", "cards-scroll", "modern", "travel", "journal", "premium", "route"].includes(
    rawTemplate
  )
    ? rawTemplate
    : "modern";
  document.body.className = "client-page client-template-" + template;
  updateFooterSocialLinks(template);
  updateAtlasHeader(template === "cards-scroll" || template === "route");
  const first = offers[0] || {};
  const heading = value(c.title, "Подбор отдыха");
  const rawDate = value(first.date);
  const arrival = rawDate
    ? rawDate
        .split(/\s+(?:по|–|—|-)\s+/i)[0]
        .replace(/^с\s*/i, "")
        .trim()
    : "";
  const nightCount = Number.parseInt(first.nights, 10);
  const nightWord = Number.isFinite(nightCount)
    ? nightCount % 10 === 1 && nightCount % 100 !== 11
      ? "ночь"
      : nightCount % 10 >= 2 && nightCount % 10 <= 4 && (nightCount % 100 < 12 || nightCount % 100 > 14)
        ? "ночи"
        : "ночей"
    : "ночей";
  const travelMeta =
    template === "detailed"
      ? []
      : [
          arrival ? { kind: "arrival", text: `🗓️ Заезд: ${arrival}` } : null,
          first.nights ? { kind: "nights", text: `🌙 ${first.nights} ${nightWord}` } : null
        ].filter(Boolean);
  const offersHeading =
    template === "simple" || template === "travel"
      ? ""
      : `<div class="client-offers-heading"><h2>Предложения для вас</h2><span>${offers.length} вариантов</span></div>`;
  const managerIntro = `<section class="client-manager-intro ${managerSettings.managerPhoto ? "has-manager-photo" : "no-manager-photo"}">
  ${managerSettings.managerPhoto ? `<div class="client-manager-avatar manager-photo-avatar"><img src="${esc(managerSettings.managerPhoto)}" alt="Фото ${esc(managerSettings.name || "менеджера")}"></div>` : ""}
  <div class="client-manager-copy"><strong>${esc(managerSettings.name || "Ваш менеджер")}</strong><p>${esc(String(managerSettings.welcomeText || "").trim() || "Помогу выбрать подходящий вариант и отвечу на вопросы. Если предложенные варианты не подошли, подберу другие.")}</p>
   <div class="client-manager-buttons">${template === "premium" ? "" : managerContactLinks()}</div>
  </div>
 </section>`;
  if (template === "cards-scroll") app.innerHTML = atlasCollectionHtml(c, offers);
  else if (template === "route") app.innerHTML = routeCollectionHtml(c, offers);
  else if (template === "journal") app.innerHTML = journalCollectionHtml(c, offers);
  else if (template === "premium") app.innerHTML = premiumCollectionHtml(c, offers);
  else
    app.innerHTML = `<section class="client-hero">
  <h1>${esc(heading)}</h1>
  ${travelMeta.length ? `<div class="client-hero-meta cards-hero-meta">${travelMeta.map((x) => `<span class="travel-meta-${x.kind}">${esc(x.text)}</span>`).join("")}</div>` : ""}
 </section>
 ${managerIntro}
 ${offersHeading}
 <section class="client-offers">${offers.length ? offers.map(template === "simple" ? strictOffer : template === "detailed" ? universalOffer : template === "travel" ? travelOffer : offerCard).join("") : '<div class="client-empty">В подборке пока нет предложений.</div>'}</section>
 <section class="client-last-cta"><h2>Не нашли подходящий вариант?</h2><p>Напишите менеджеру — подберём отдых под ваши пожелания.</p><a href="${primaryContact()}" target="_blank" rel="noopener">Связаться с менеджером</a></section>`;
  app.querySelectorAll(".client-offer").forEach((article, index) => {
    const button = article.querySelector(".client-cta");
    if (button) {
      button.href = location.origin + "/booking?collectionId=" + encodeURIComponent(id) + "&offerIndex=" + index;
      button.target = "_blank";
      button.rel = "noopener noreferrer";
    }
  });
  {
    app.querySelectorAll(".client-description-toggle").forEach((button) =>
      button.addEventListener("click", () => {
        const paragraph = button.previousElementSibling,
          full = paragraph.dataset.full,
          expanded = button.getAttribute("aria-expanded") === "true";
        const editorial = template === "journal" || template === "premium";
        const excerpt =
          template === "cards-scroll" || template === "route"
            ? atlasExcerpt(full)
            : editorial
              ? Array.from(full).slice(0, 359).join("").trimEnd() + "…"
              : full.length > 360
                ? full.slice(0, 357).trimEnd() + "…"
                : full;
        paragraph.textContent = expanded ? excerpt : full;
        button.textContent = expanded
          ? template === "travel" || template === "cards-scroll" || template === "route" || editorial
            ? "Подробнее"
            : "подробное описание"
          : "Свернуть";
        button.setAttribute("aria-expanded", String(!expanded));
      })
    );
  }
}
// Превью в кабинете («Так увидит клиент»): страница открыта во фрейме кабинета с ?preview=1 и рисует
// подборку и настройки, которые ей присылает кабинет. Ничего не загружает с сервера, кроме настроек
// текущего пользователя, не считает просмотры и не открывает ссылки.
const previewMode = new URLSearchParams(location.search).get("preview") === "1" && window.parent !== window;
function initPreviewMode() {
  document.documentElement.classList.add("tb-preview");
  const footer = document.querySelector(".client-footer"),
    footerHtml = footer ? footer.innerHTML : "";
  const baseSettings = fetch("/api/preview/settings")
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  let lastKey = "";
  window.addEventListener("message", async (event) => {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    const data = event.data || {};
    if (data.type !== "tb-preview" || !data.collection) return;
    const key = JSON.stringify([data.collection, data.settings]);
    if (key === lastKey) return;
    lastKey = key;
    managerSettings = { ...(await baseSettings), ...(data.settings || {}) };
    managerMode = false;
    if (footer) footer.innerHTML = footerHtml;
    const scroll = window.scrollY;
    updateHeaderContacts();
    render(data.collection);
    window.scrollTo(0, scroll);
  });
  document.addEventListener(
    "click",
    (event) => {
      if (!event.target.closest?.("a[href]")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true
  );
  window.parent.postMessage({ type: "tb-preview-ready" }, location.origin);
}
initEmailPreview();
if (previewMode) initPreviewMode();
else
  Promise.all([
    fetch("/api/collections/" + encodeURIComponent(id)).then((r) => {
      if (!r.ok) throw Error("Подборка не найдена или ссылка устарела");
      return r.json();
    }),
    fetch("/api/public/settings?collectionId=" + encodeURIComponent(id))
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({})),
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
  ])
    .then(([collection, settings, auth]) => {
      managerSettings = { ...managerSettings, ...settings };
      managerMode = collection.canManageCollection === true && !!auth && ["admin", "manager"].includes(auth.user?.role);
      updateHeaderContacts();
      initCollectionControls(collection);
      render(collection);
      if (managerMode && !trackingToken && !auth?.access?.restricted && window.parent === window)
        window.TBFirstRun?.init("collection", collection.id);
      // Считаем только отрисованную, видимую клиентскую страницу, а не предпросмотр.
      const recordView = () => {
        if (document.visibilityState !== "visible") return;
        document.removeEventListener("visibilitychange", recordView);
        fetch("/api/analytics/view", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: trackingToken, collectionId: collection.id }),
          keepalive: true
        })
          .then((response) => {
            if (!response.ok) throw Error("HTTP " + response.status);
          })
          .catch((error) => console.warn("TourBoard analytics:", error.message));
      };
      if (window.parent === window) {
        if (document.visibilityState === "visible") recordView();
        else document.addEventListener("visibilitychange", recordView);
      }
    })
    .catch((e) => {
      app.innerHTML = `<div class="client-error"><h1>Не удалось открыть подборку</h1><p>${esc(e.message)}</p><a href="https://bagtravels.ru/">Перейти на сайт туроператора</a></div>`;
    });

document.addEventListener("click", (event) => {
  if (!trackingToken) return;
  const anchor = event.target.closest?.("a[href]");
  if (!anchor) return;
  let action = "outbound_click";
  if (anchor.matches(".client-cta") || (anchor.getAttribute("href") || "").includes("/booking"))
    action = "booking_click";
  else if (anchor.matches(".client-object-link")) action = "object_link_click";
  else if (
    /^(?:tel:|mailto:)/i.test(anchor.getAttribute("href") || "") ||
    /contact|social|telegram|whatsapp|footer/i.test((anchor.id || "") + " " + (anchor.className || ""))
  )
    action = "contact_click";
  fetch("/api/analytics/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: trackingToken, collectionId: id, action }),
    keepalive: true
  }).catch(() => {});
});

// Booking inquiry page: open the selected offer in a separate tab/page.
app.addEventListener("click", (event) => {
  const button = event.target.closest(".client-offer .client-cta");
  if (!button) return;
  event.preventDefault();
  const article = button.closest(".client-offer");
  const offerIndex = Array.from(app.querySelectorAll(".client-offer")).indexOf(article);
  if (offerIndex < 0) return;
  const target = "/booking?collectionId=" + encodeURIComponent(id) + "&offerIndex=" + offerIndex;
  window.open(target, "_blank", "noopener,noreferrer");
});
