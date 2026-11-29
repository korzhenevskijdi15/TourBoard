(() => {
"use strict";
if (!/(^|\.)tourvisor\.ru$/i.test(location.hostname)) return;
if (document.documentElement.dataset.tourboardTourvisorLoaded) return;
document.documentElement.dataset.tourboardTourvisorLoaded = "1";

const BUTTON_CLASS = "tsp-add-button";
const norm = value => String(value || "").replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
const text = el => norm(el?.innerText || el?.textContent || "");
const visible = el => {
  if (!el) return false;
  const r = el.getBoundingClientRect(), s = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
};
const imageUrl = raw => {
  if (!raw) return "";
  try {
    const u = new URL(raw, location.href);
    if (!/^https?:$/.test(u.protocol)) return "";
    u.protocol = "https:";
    return u.href;
  } catch { return ""; }
};
const monthMap = {янв:0, фев:1, мар:2, апр:3, май:4, июн:5, июл:6, авг:7, сен:8, окт:9, ноя:10, дек:11};
function parseDateRange(value) {
  const matches = [...String(value || "").toLowerCase().matchAll(/(\d{1,2})\s*(янв|фев|мар|апр|май|июн|июл|авг|сен|окт|ноя|дек)/g)];
  if (!matches.length) return {date:"", endDate:""};
  const now = new Date();
  let year = now.getFullYear();
  const firstMonth = monthMap[matches[0][2]];
  if (firstMonth < now.getMonth() && now.getMonth() - firstMonth > 1) year++;
  const make = (m, y) => {
    const d = String(m[1]).padStart(2, "0"), mo = String(monthMap[m[2]] + 1).padStart(2, "0");
    return d + "." + mo + "." + y;
  };
  const first = make(matches[0], year);
  let second = "";
  if (matches[1]) {
    let secondYear = year;
    if (monthMap[matches[1][2]] < firstMonth) secondYear++;
    second = make(matches[1], secondYear);
  }
  return {date:first, endDate:second};
}
function pseudoText(el, pseudo) {
  if (!el) return "";
  const value = getComputedStyle(el, pseudo).content || "";
  return value.replace(/^["']|["']$/g, "").replace(/\\\\(["'])/g, "$1").trim();
}
function guestData() {
  // Tourvisor renders the selected passenger labels through CSS pseudo-elements:
  // adults in .TVTouristCount::after and child ages in .TVTouristChild::before.
  const tooltip = document.querySelector(
    ".TVTooltipTip.TVTouristsSelectTooltip, .TVTouristsSelectTooltip, .TVTouristsSelectTooltipContent"
  );
  const root = tooltip || document;
  const adultNode = root.querySelector(".TVTouristCount.TVtouristAll") ||
    root.querySelector(".TVTouristAll .TVTouristCount") ||
    root.querySelector(".TVTouristStatic");
  const adultCandidates = [
    pseudoText(adultNode, "::after"),
    pseudoText(adultNode, "::before"),
    text(adultNode),
    text(root.querySelector(".TVTouristsSelect")),
    text(document.querySelector(".TVMainSelectContent"))
  ];
  let adults = "";
  for (const value of adultCandidates) {
    const match = value.match(/(\\d+)\\s*взросл/i);
    if (match) { adults = match[1]; break; }
  }

  const childItems = [...root.querySelectorAll(".TVTouristChildItem")];
  const childAges = childItems.map(item => {
    const ageNode = item.querySelector(".TVTouristChild") || item;
    const candidates = [
      pseudoText(ageNode, "::before"),
      pseudoText(ageNode, "::after"),
      text(ageNode),
      pseudoText(item, "::before"),
      pseudoText(item, "::after"),
      text(item)
    ];
    for (const value of candidates) {
      const match = value.match(/(\\d+)\\s*(лет|года?|год|месяц(?:а|ев)?)/i);
      if (match) return match[1] + " " + match[2].toLowerCase();
    }
    return "";
  }).filter(Boolean);

  const summary = text(document.querySelector(".TVMainSelectContent"));
  const summaryChildren = summary.match(/(\\d+)\\s*(?:реб[её]?н|дет)/i)?.[1] || "";
  const dynamicText = text(root.querySelector(".TVTouristDynamic"));
  const dynamicCount = dynamicText.match(/\\d+/)?.[0] || "";
  const childCount = Math.max(childItems.length, childAges.length, Number(summaryChildren), Number(dynamicCount));
  return {
    adults,
    children: childCount ? String(childCount) : "",
    childAges
  };
}
function hotelFor(row) {
  return row.closest(".TVHotelResultItem") ||
    row.closest("t-tr")?.parentElement?.closest(".TVHotelResultItem") ||
    row.closest(".TVResultListViewItem") || row.parentElement;
}
function hotelTitle(card) {
  const link = card?.querySelector(".TVResultItemTitle a, .TVResultItemTitle, a[href*='/countries/']");
  return text(link).replace(/\s+/g, " ");
}
function descriptionOf(card) {
  const node = card?.querySelector(".TVResultItemDescription");
  return text(node);
}
function imageOf(card) {
  const imgs = [...(card?.querySelectorAll(".TVResultItemImageWrapper img, img") || [])]
    .filter(img => img.currentSrc && img.naturalWidth >= 100 && img.naturalHeight >= 60 &&
      !/logo|icon|avatar|flag/i.test((img.alt || "") + " " + img.src));
  imgs.sort((a,b) => b.naturalWidth*b.naturalHeight - a.naturalWidth*a.naturalHeight);
  return imageUrl(imgs[0]?.currentSrc || imgs[0]?.src || "");
}
function locationOf(card) {
  return text(card?.querySelector(".TVResultItemSubTitle, .TVResultItemSubtitle"));
}
function dateAndNights(row) {
  const dateText = text(row.querySelector(".TVTourResultItemDate"));
  const dates = parseDateRange(dateText);
  const nights = text(row.querySelector(".TVTourResultItemNights")).match(/\d+/)?.[0] ||
    dateText.match(/\((\d+)\s*нч\)/i)?.[1] || "";
  return {...dates, nights};
}
function offerData(row) {
  const card = hotelFor(row);
  const dates = dateAndNights(row);
  const guests = guestData();
  const room = text(row.querySelector(".TVTourResultItemRoom"));
  const tourists = text(row.querySelector(".TVTourResultItemTourists"));
  const meal = text(row.querySelector(".TVTourResultItemMeal"));
  const price = text(row.querySelector(".TVResultPriceButtonValue"));
  const operatorNode = row.querySelector("img[alt], [title]");
  const operator = operatorNode?.getAttribute("alt") || operatorNode?.getAttribute("title") || "";
  const description = descriptionOf(card);
  const image = imageOf(card);
  const hotel = hotelTitle(card) || "Отель";
  const offer = {
    source:"Турвизор", sourceUrl:location.href, hotel, location:locationOf(card),
    description, descriptionLink:"", adults:guests.adults, children:guests.children,
    childAges:guests.childAges, date:dates.date, endDate:dates.endDate, nights:dates.nights,
    room, meal, tariff:"", price, currency:"RUB", operator,
    comment:"", image, sourceImage:image, customImage:"",
    offerText:text(row).slice(0,1800), createdAt:new Date().toISOString()
  };
  const id = row.getAttribute("data-qq-tour-id") || row.querySelector("[data-qq-tour-id]")?.getAttribute("data-qq-tour-id") || "";
  offer.fingerprint = ["tourvisor", id, location.href, hotel, dates.date, room, meal, price, operator].join("|");
  return offer;
}
function bindRow(row) {
  if (!row || row.dataset.tspTourvisorBound || row.querySelector("." + BUTTON_CLASS)) return;
  const priceWrap = row.querySelector(".TVResultPriceButtonValueWrapper, .TVResultPriceButtonInstant, .TVResultPriceButtonValue");
  const price = text(row.querySelector(".TVResultPriceButtonValue"));
  if (!price || !priceWrap) return;
  row.dataset.tspTourvisorBound = "1";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = BUTTON_CLASS;
  btn.textContent = "＋ В подборку";
  btn.style.margin = "6px 0 0 0";
  btn.addEventListener("click", async event => {
    event.preventDefault();
    event.stopPropagation();
    btn.disabled = true;
    btn.textContent = "Добавляем…";
    try {
      const offer = offerData(row);
      if (!globalThis.chrome?.storage?.local) throw new Error("Chrome Storage API недоступен. Перезагрузите расширение и страницу.");
      const {offers = []} = await chrome.storage.local.get({offers:[]});
      if (!offers.some(item => item.fingerprint === offer.fingerprint)) {
        offers.push(offer);
        await chrome.storage.local.set({offers});
      }
      btn.textContent = "✓ Добавлено";
      btn.classList.add("is-added");
    } catch (error) {
      console.error("[TourBoard] Tourvisor save failed", error);
      btn.textContent = "Ошибка сохранения";
      btn.title = String(error?.message || error);
    } finally {
      btn.disabled = false;
      setTimeout(() => {
        btn.textContent = "＋ В подборку";
        btn.classList.remove("is-added", "tsp-error");
        btn.title = "";
      }, 3500);
    }
  });
  priceWrap.insertAdjacentElement("afterend", btn);
}
function scan() {
  document.querySelectorAll("tr.TVTourResultItem, t-tr.TVTourResultItem, .TVTourResultItem").forEach(bindRow);
}
let timer;
const observer = new MutationObserver(() => {
  clearTimeout(timer);
  timer = setTimeout(scan, 300);
});
scan();
observer.observe(document.documentElement, {childList:true, subtree:true});
})();