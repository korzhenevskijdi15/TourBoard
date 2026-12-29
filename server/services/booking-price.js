"use strict";

// Booking notifications must match the customer-visible booking page.
// Keep in sync with public/booking.js; test-booking-email-price checks both actual entry points.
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
  const amountText = String(raw ?? "").trim();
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
  const code = String(currency ?? "")
    .trim()
    .toUpperCase();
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

function bookingEmailPrice(collection, offer) {
  const currency =
    String(offer.currency ?? "").trim() ||
    (collection.template === "premium" && Number(offer.discountPercent) > 0 ? "RUB" : "");
  return formatBookingPrice(offer.price, currency, offer.discountPercent);
}

module.exports = { bookingEmailPrice };
