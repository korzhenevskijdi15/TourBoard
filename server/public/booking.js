const params = new URLSearchParams(location.search);
const collectionId = params.get("collectionId") || "";
const indexParam = params.get("offerIndex");
const offerIndex = /^\d+$/.test(indexParam || "") ? Number(indexParam) : NaN;
const summary = document.getElementById("bookingSummary");
const brandLogo = document.getElementById("bookingBrandLogo");
brandLogo.addEventListener(
  "error",
  () => {
    brandLogo.src = "/logo/tourboard-logo.png";
  },
  { once: true }
);
const bookingBack = document.getElementById("bookingBack");
const readonlyNote = document.getElementById("bookingReadonlyNote");
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
const text = (value, fallback = "Не указано") => String(value ?? "").trim() || fallback;
function row(label, value) {
  return `<div class="booking-detail-row"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
}
function guestComposition(offer) {
  const parts = [];
  if (offer.adults) parts.push(text(offer.adults) + " взрослых");
  const count = Number(offer.children || 0);
  if (count > 0) {
    const mod10 = count % 10,
      mod100 = count % 100;
    const noun =
      mod10 === 1 && mod100 !== 11
        ? "ребёнок"
        : mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)
          ? "ребёнка"
          : "детей";
    const ages = Array.isArray(offer.childAges)
      ? offer.childAges.map((x) => String(x ?? "").trim()).filter(Boolean)
      : [];
    parts.push(count + " " + noun + (ages.length ? " (" + ages.join(", ") + ")" : ""));
  }
  return parts.join(" · ") || "Не указано";
}
// Match the customer-visible collection price, including its discount. A price
// already containing a currency must not acquire a second symbol.
const currencyLabels = {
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
function formatBookingPrice(raw, currency, percent = 0) {
  const amountText = text(raw, "");
  if (!amountText) return "Цена уточняется";
  const match = amountText.match(/\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?/);
  if (!match) return amountText;
  const rate = Number(percent);
  let result = amountText;
  if (Number.isFinite(rate) && rate > 0) {
    const matched = match[0].trimEnd();
    const amount = Number(matched.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
    if (Number.isFinite(amount)) {
      const current = Math.round(amount * (1 - Math.min(100, rate) / 100));
      result =
        amountText.slice(0, match.index) +
        new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(current) +
        amountText.slice(match.index + matched.length);
    }
  }
  const code = text(currency, "").toUpperCase();
  if (
    !code ||
    /₽|руб(?:лей|ля|ль)?\.?|[$€₸₺₾֏₴¥£₹]|د\.إ|\b(?:RUB|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH|CNY|JPY|GBP|CHF|INR|THB|VND|Br)\b/i.test(
      result
    )
  )
    return result;
  // Also avoid duplicating a non-listed ISO currency already present in the price.
  if (code.length === 3 && /^[A-Z]{3}$/.test(code) && new RegExp("\\b" + code + "\\b", "i").test(result)) return result;
  return result + " " + (currencyLabels[code] || code);
}
function renderOffer(collection, offer) {
  const hotel = text(offer.hotel || offer.name, "Объект размещения");
  const date = text(offer.date);
  const nights = text(offer.nights);
  const guests = guestComposition(offer);
  const currency =
    text(offer.currency, "") || (collection.template === "premium" && Number(offer.discountPercent) > 0 ? "RUB" : "");
  const originalPrice = formatBookingPrice(offer.price, currency);
  const price = formatBookingPrice(offer.price, currency, offer.discountPercent);
  const image = text(offer.customImage || offer.image || offer.sourceImage, "");
  const location = text(offer.address || offer.location, "");
  const rows = [
    ["Дата заезда", date],
    ["Количество ночей", nights],
    ["Состав гостей", guests],
    ["Номер", text(offer.room)],
    ...(offer.meal ? [["Питание", text(offer.meal)]] : [])
  ];
  summary.innerHTML = `${image ? '<div class="booking-object-image"><img src="' + esc(image) + '" alt="' + esc(hotel) + '"></div>' : ""}
  <div class="booking-object-title"><h3>${esc(hotel)}</h3>${location ? "<p>" + esc(location) + "</p>" : ""}</div>
  <dl class="booking-details">${rows.map(([label, value]) => row(label, value)).join("")}</dl>
  <div class="booking-price"><span>Стоимость</span><div class="booking-price-value">${originalPrice !== price ? "<s>" + esc(originalPrice) + "</s>" : ""}<strong>${esc(price)}</strong></div></div>`;
  const photo = summary.querySelector(".booking-object-image img");
  if (photo) photo.addEventListener("error", () => photo.closest(".booking-object-image").remove(), { once: true });
  readonlyNote.hidden = false;
  document.title = "Запрос на бронирование — " + hotel;
}
async function load() {
  if (!collectionId || !Number.isInteger(offerIndex) || offerIndex < 0) {
    summary.innerHTML =
      '<div class="booking-error">Ссылка на выбранный вариант некорректна. Вернитесь в подборку и нажмите «Забронировать» ещё раз.</div>';
    return;
  }
  try {
    const response = await fetch("/api/collections/" + encodeURIComponent(collectionId));
    if (!response.ok) throw Error("Подборка не найдена или ссылка устарела.");
    const collection = await response.json(),
      offer = collection.offers?.[offerIndex];
    if (collection.organizationLogo) brandLogo.src = collection.organizationLogo;
    bookingBack.href = "/c/" + encodeURIComponent(collectionId);
    bookingBack.hidden = false;
    if (!offer) throw Error("Выбранный вариант не найден в подборке.");
    renderOffer(collection, offer);
    bookingSubmit.disabled = false;
  } catch (error) {
    summary.innerHTML =
      '<div class="booking-error">' + esc(error.message || "Не удалось загрузить вариант.") + "</div>";
  }
}
const bookingForm = document.getElementById("bookingRequestForm");
const bookingSubmit = bookingForm.querySelector('button[type="submit"]');
const privacyConsent = document.getElementById("bookingPrivacyConsent");
const bookingStatus = document.createElement("p");
bookingStatus.className = "booking-status";
bookingStatus.setAttribute("role", "status");
bookingStatus.setAttribute("aria-live", "polite");
bookingStatus.hidden = true;
bookingForm.appendChild(bookingStatus);
const successDialog = document.getElementById("bookingSuccessDialog");
const successClose = document.getElementById("bookingSuccessClose");
successClose.addEventListener("click", () => successDialog.close());
successDialog.addEventListener("close", () => bookingSubmit.focus());
function showBookingSuccess() {
  bookingForm.reset();
  if (typeof successDialog.showModal === "function") {
    try {
      successDialog.showModal();
      return;
    } catch {
      // If the browser cannot open a modal, still acknowledge the successful request.
    }
  }
  bookingStatus.textContent = document.getElementById("bookingSuccessText").textContent.trim().replace(/\s+/g, " ");
  bookingStatus.className = "booking-status is-success";
  bookingStatus.hidden = false;
}
bookingForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (bookingSubmit.disabled || !bookingForm.reportValidity()) return;
  if (!privacyConsent.checked) {
    privacyConsent.focus();
    return;
  }
  bookingSubmit.disabled = true;
  bookingSubmit.textContent = "Отправляем запрос…";
  bookingStatus.hidden = true;
  try {
    const response = await fetch("/api/booking-request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        collectionId,
        offerIndex,
        name: document.getElementById("bookingName").value.trim(),
        phone: document.getElementById("bookingPhone").value.trim(),
        email: document.getElementById("bookingEmail").value.trim(),
        privacyConsent: privacyConsent.checked
      })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.ok !== true) throw new Error(result.error || "Не удалось отправить запрос");
    showBookingSuccess();
  } catch (error) {
    bookingStatus.textContent = error.message || "Ошибка отправки. Попробуйте ещё раз.";
    bookingStatus.className = "booking-status is-error";
    bookingStatus.hidden = false;
  } finally {
    bookingSubmit.disabled = false;
    bookingSubmit.textContent = "Отправить запрос";
  }
});
load();
