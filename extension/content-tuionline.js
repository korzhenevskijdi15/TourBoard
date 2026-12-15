(() => {
  "use strict";
  if (!/(^|\.)tuionline\.ru$/i.test(location.hostname)) return;
  if (document.documentElement.dataset.tourboardTuionlineLoaded) return;
  document.documentElement.dataset.tourboardTuionlineLoaded = "1";

  const BUTTON_CLASS = "tsp-add-button tsp-tuionline-button";
  const norm = (value) =>
    String(value || "")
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
  function currencyFromText(value) {
    const s = String(value || "").toLowerCase();
    if (/₽|руб|\brub\b|\bр\./i.test(s)) return "RUB";
    if (/\$|\busd\b|доллар/i.test(s)) return "USD";
    if (/€|\beur\b|евро/i.test(s)) return "EUR";
    if (/₸|\bkzt\b|тенге/i.test(s)) return "KZT";
    if (/₺|\btry\b|лир/i.test(s)) return "TRY";
    if (/₾|\bgel\b|лари/i.test(s)) return "GEL";
    if (/د\.إ|\baed\b|дирхам/i.test(s)) return "AED";
    if (/\bbyn\b|белорус.*руб/i.test(s)) return "BYN";
    return "";
  }
  const imageUrl = (raw) => {
    if (!raw) return "";
    try {
      const u = new URL(raw, location.href);
      if (!/^https?:$/.test(u.protocol)) return "";
      u.protocol = "https:";
      return u.href;
    } catch {
      return "";
    }
  };
  const monthMap = {
    янв: 0,
    января: 0,
    фев: 1,
    февраля: 1,
    мар: 2,
    марта: 2,
    апр: 3,
    апреля: 3,
    май: 4,
    мая: 4,
    июн: 5,
    июня: 5,
    июл: 6,
    июля: 6,
    авг: 7,
    августа: 7,
    сен: 8,
    сент: 8,
    сентября: 8,
    окт: 9,
    октября: 9,
    ноя: 10,
    ноября: 10,
    дек: 11,
    декабря: 11
  };
  function parseDate(value, referenceYear) {
    const s = norm(value).toLowerCase().replace(/ё/g, "е");
    let m = s.match(/(?:^|[^\d])(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?(?=$|[^\d])/);
    if (m) {
      const day = Number(m[1]),
        month = Number(m[2]) - 1;
      let year = Number(m[3] || referenceYear || new Date().getFullYear());
      if (!m[3] && !referenceYear) {
        const now = new Date();
        if (new Date(year, month, day) < new Date(now.getFullYear(), now.getMonth(), now.getDate())) year++;
      }
      return String(day).padStart(2, "0") + "." + String(month + 1).padStart(2, "0") + "." + year;
    }
    m = s.match(
      /(?:^|[^\d])(\d{1,2})\s*(января|янв|февраля|фев|марта|мар|апреля|апр|мая|май|июня|июн|июля|июл|августа|авг|сентября|сент|сен|октября|окт|ноября|ноя|декабря|дек)(?=$|[^а-я])/i
    );
    if (!m) return "";
    const day = Number(m[1]),
      month = monthMap[m[2]];
    if (month == null) return "";
    let year = Number(referenceYear || new Date().getFullYear());
    if (!referenceYear) {
      const now = new Date();
      if (new Date(year, month, day) < new Date(now.getFullYear(), now.getMonth(), now.getDate())) year++;
    }
    return String(day).padStart(2, "0") + "." + String(month + 1).padStart(2, "0") + "." + year;
  }
  function addDays(date, days) {
    if (!date || !Number.isFinite(days) || days < 0) return "";
    const [d, m, y] = date.split(".").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return (
      String(dt.getUTCDate()).padStart(2, "0") +
      "." +
      String(dt.getUTCMonth() + 1).padStart(2, "0") +
      "." +
      dt.getUTCFullYear()
    );
  }
  function departureCityOf() {
    const selectors = [".TVDepartureSelect .TVMainSelectContent", ".TVDepartureSelect [title]", ".TVDepartureSelect"];
    for (const selector of selectors) {
      const nodes = [...document.querySelectorAll(selector)].filter(visible);
      for (const node of nodes) {
        const value = norm(node.getAttribute("title") || text(node))
          .replace(/^Город\s+вылета\s*/i, "")
          .trim();
        if (value && !/^(?:город вылета|выберите(?: город)?|укажите(?: город)?|откуда)$/i.test(value)) return value;
      }
    }
    return "";
  }
  function readGuestDataFromDom() {
    const summary = [...document.querySelectorAll(".TVMainSelectContent")].filter(visible).map(text).join(" ");
    const adultFromSummary = summary.match(/(\d+)\s*(?:взросл(?:ых|ый|ого)?|взр\.?)/i)?.[1] || "";
    const childrenFromSummary = summary.match(/(\d+)\s*(?:реб[её]?н(?:ок|ка)?|дет(?:ей|и)?|реб\.?)/i)?.[1] || "";

    // TUI displays child ages in CSS ::before of .TVTouristChild.
    // Read every selected child row directly: the tooltip can be visually open
    // while its outer wrapper is clipped, so do not filter rows by visibility.
    const childItems = [
      ...document.querySelectorAll(".TVTouristsSelectTooltipContent .TVTouristChildItem, .TVTouristChildItem")
    ];
    const ageUnit = (age) => {
      const n10 = age % 10,
        n100 = age % 100;
      return n10 === 1 && n100 !== 11 ? "год" : n10 >= 2 && n10 <= 4 && !(n100 >= 12 && n100 <= 14) ? "года" : "лет";
    };
    const childAges = childItems
      .map((item) => {
        const node = item.querySelector(".TVTouristChild") || item;
        const pseudo = ["::before", "::after"]
          .map((selector) => {
            try {
              return getComputedStyle(node, selector).content || "";
            } catch {
              return "";
            }
          })
          .join(" ");
        const attributes = [
          node.getAttribute("title"),
          node.getAttribute("aria-label"),
          node.getAttribute("data-age"),
          item.getAttribute("data-age")
        ]
          .filter(Boolean)
          .join(" ");
        const value = [pseudo, attributes, text(node), text(item)].join(" ").replace(/["']/g, " ");
        const match = value.match(/(?:реб[её]?н(?:ок|ка)?\s*)?(\d{1,2})\s*(лет|года?|год|месяца?|месяцев)?/i);
        if (!match) return "";
        const age = Number(match[1]);
        return age + " " + (match[2] || ageUnit(age));
      })
      .filter(Boolean);

    const params = new URLSearchParams(location.search);
    const urlAdults = [...params.entries()].find(([k]) => /^(?:s_)?adults?$/i.test(k))?.[1] || "";
    const urlChildren = [...params.entries()].find(([k]) => /^(?:s_)?children?$/i.test(k))?.[1] || "";
    return {
      adults: adultFromSummary || urlAdults,
      children: childrenFromSummary || urlChildren || (childAges.length ? String(childAges.length) : ""),
      childAges
    };
  }

  const GUEST_SNAPSHOT_KEY = "tourboard.tui.guestSnapshot";
  function loadGuestSnapshot() {
    try {
      const value = JSON.parse(sessionStorage.getItem(GUEST_SNAPSHOT_KEY) || "null");
      if (!value || Date.now() - Number(value.savedAt || 0) > 12 * 60 * 60 * 1000)
        return { adults: "", children: "", childAges: [], savedAt: 0 };
      return {
        adults: String(value.adults || ""),
        children: String(value.children || ""),
        childAges: Array.isArray(value.childAges) ? value.childAges.filter(Boolean).map(String) : [],
        savedAt: Number(value.savedAt || 0)
      };
    } catch {
      return { adults: "", children: "", childAges: [], savedAt: 0 };
    }
  }
  let cachedGuestData = loadGuestSnapshot();
  function persistGuestSnapshot(value) {
    cachedGuestData = {
      adults: String(value.adults || ""),
      children: String(value.children || ""),
      childAges: Array.isArray(value.childAges) ? value.childAges.filter(Boolean).map(String) : [],
      savedAt: Date.now()
    };
    try {
      sessionStorage.setItem(GUEST_SNAPSHOT_KEY, JSON.stringify(cachedGuestData));
    } catch (error) {
      console.warn("[TourBoard] TUI guest snapshot could not be persisted", error);
    }
  }
  function touristTooltipIsOpen() {
    return [".TVTouristsSelectTooltip", ".TVTouristsSelectTooltipContent"].some((selector) =>
      [...document.querySelectorAll(selector)].some(visible)
    );
  }
  function captureGuestData() {
    const live = readGuestDataFromDom();
    const childRows = document.querySelectorAll(
      ".TVTouristsSelectTooltipContent .TVTouristChildItem, .TVTouristChildItem"
    ).length;
    const tooltipOpen = touristTooltipIsOpen();

    // The TUI widget removes all child-age nodes from the DOM when it closes.
    // Cache ages only while the widget is open; never replace a useful snapshot
    // with an empty list merely because the widget has been removed.
    if (!childRows && !tooltipOpen && !live.adults && !live.children) return cachedGuestData;

    const ages = childRows ? live.childAges : tooltipOpen ? [] : cachedGuestData.childAges;
    const children = live.children || (tooltipOpen && !childRows ? "0" : cachedGuestData.children);
    persistGuestSnapshot({
      adults: live.adults || cachedGuestData.adults,
      children,
      childAges: ages
    });
    return cachedGuestData;
  }
  function guestData() {
    const live = readGuestDataFromDom();
    const childRows = document.querySelectorAll(
      ".TVTouristsSelectTooltipContent .TVTouristChildItem, .TVTouristChildItem"
    ).length;
    const tooltipOpen = touristTooltipIsOpen();

    if (childRows || tooltipOpen || live.adults || live.children) captureGuestData();

    return {
      adults: live.adults || cachedGuestData.adults,
      children: live.children || cachedGuestData.children,
      childAges: childRows ? live.childAges : cachedGuestData.childAges
    };
  }

  function hotelFor(row) {
    let node = row;
    for (let i = 0; i < 12 && node && node !== document.body; i++, node = node.parentElement) {
      if (node.querySelector(".TVHotelInfoTitleLink") || node.querySelector(".TVResultItemTitle a")) return node;
    }
    return row.closest(".TVHotelResultItem, .TVResultListViewItem") || row.parentElement;
  }
  function hotelTitle(card) {
    const node = card?.querySelector(".TVHotelInfoTitleLink, .TVResultItemTitle a, .TVResultItemTitle");
    return text(node).replace(/\s+/g, " ");
  }
  function locationOf(card) {
    return text(card?.querySelector(".TVResultItemSubTitle, .TVResultItemSubtitle"));
  }
  function descriptionOf(card) {
    return text(card?.querySelector(".TVResultItemDescription"));
  }
  function imageOf(card) {
    if (!card) return "";
    const backgrounds = [...card.querySelectorAll("[style*='background-image']")];
    for (const node of backgrounds) {
      const css = getComputedStyle(node).backgroundImage || node.style.backgroundImage || "";
      const match = css.match(/url\((.*?)\)/i);
      const url = imageUrl((match?.[1] || "").replace(/^["']|["']$/g, ""));
      if (url && !/logo|icon|avatar|flag/i.test(url)) return url;
    }
    const imgs = [...card.querySelectorAll("img")].filter(
      (img) =>
        visible(img) &&
        (img.currentSrc || img.src || img.dataset.src) &&
        (!img.naturalWidth || img.naturalWidth >= 100) &&
        (!img.naturalHeight || img.naturalHeight >= 60) &&
        !/logo|icon|avatar|flag/i.test((img.alt || "") + " " + (img.currentSrc || img.src || ""))
    );
    imgs.sort((a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight);
    const img = imgs[0];
    return imageUrl(img?.currentSrc || img?.src || img?.dataset.src || img?.getAttribute("data-src") || "");
  }
  function dateAndNights(row) {
    const dateText = text(row.querySelector(".TVTourResultItemDate"));
    const nightsText = text(row.querySelector(".TVTourResultItemNights"));
    const params = new URLSearchParams(location.search);
    const queryDate =
      [...params.entries()].find(
        ([key, value]) => /(?:date|departure|date_from)/i.test(key) && /\d{2}[./]\d{2}[./]\d{4}/.test(value)
      )?.[1] || "";
    const referenceYear = queryDate.match(/\d{4}/)?.[0] || "";
    const date = parseDate(dateText, referenceYear) || parseDate(nightsText, referenceYear);
    const nights = (nightsText + " " + dateText).match(/(\d{1,2})\s*(?:нч|ноч(?:ь|и|ей))/i)?.[1] || "";
    const endDate = date && nights ? addDays(date, Number(nights)) : "";
    return { date, endDate, nights };
  }
  function tariffOf(row) {
    const direct = text(row.querySelector("[class*='Tariff'], [class*='tariff']"));
    if (direct) return direct.replace(/^тариф\s*:?\s*/i, "").trim();
    const raw = text(row);
    const match = raw.match(/тариф\s*:?\s*[«"']?([^»"'\n]+)/i);
    return match?.[1]?.trim() || "";
  }
  function offerData(row) {
    const card = hotelFor(row);
    const dates = dateAndNights(row);
    const guests = guestData();
    const departureCity = departureCityOf();
    const room = text(row.querySelector(".TVTourResultItemRoomInfo, .TVTourResultItemRoom"));
    const tourists = text(row.querySelector(".TVTourResultItemTourists"));
    const meal = text(row.querySelector(".TVTourResultItemMeal"));
    const price = text(row.querySelector(".TVResultPriceButtonValue"));
    const currencyLabel = text(row.querySelector(".TVResultPriceButtonCurrency"));
    const image = imageOf(card);
    const hotel = hotelTitle(card) || "Отель";
    const offer = {
      source: "TUI Online",
      sourceUrl: location.href,
      hotel,
      location: locationOf(card),
      description: descriptionOf(card),
      descriptionLink: "",
      adults: guests.adults || tourists.match(/(\d+)\s*(?:взр|взросл)/i)?.[1] || "",
      children: guests.children || tourists.match(/(\d+)\s*(?:дет|реб)/i)?.[1] || "",
      childAges: guests.childAges,
      date: dates.date,
      endDate: dates.endDate,
      nights: dates.nights,
      departureCity,
      flightIncluded: departureCity ? "yes" : "no",
      room,
      meal,
      tariff: tariffOf(row),
      price,
      currency:
        currencyFromText(currencyLabel) ||
        currencyFromText(row.getAttribute("data-qq-currency")) ||
        currencyFromText(price) ||
        "",
      comment: "",
      image,
      sourceImage: image,
      customImage: "",
      offerText: text(row).slice(0, 2000),
      createdAt: new Date().toISOString()
    };
    const id =
      row.getAttribute("data-qq-tour-id") ||
      row.getAttribute("data-qq-tourid") ||
      row.querySelector("[data-qq-tour-id], [data-qq-tourid]")?.getAttribute("data-qq-tour-id") ||
      row.querySelector("[data-qq-tourid]")?.getAttribute("data-qq-tourid") ||
      "";
    offer.fingerprint = [
      "tuionline",
      id,
      location.href,
      hotel,
      dates.date,
      dates.nights,
      room,
      meal,
      offer.tariff,
      price
    ].join("|");
    return offer;
  }
  function bindRow(row) {
    if (!row || row.dataset.tspTuionlineBound || row.querySelector("." + BUTTON_CLASS)) return;
    const priceButton = row.querySelector(".TVResultPriceButton");
    const price = text(row.querySelector(".TVResultPriceButtonValue"));
    if (!price || !priceButton || !priceButton.parentElement) return;
    row.dataset.tspTuionlineBound = "1";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = BUTTON_CLASS;
    btn.textContent = "＋ В подборку";
    btn.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      btn.disabled = true;
      btn.textContent = "Добавляем…";
      try {
        const offer = offerData(row);
        if (!globalThis.chrome?.storage?.local)
          throw new Error("Chrome Storage API недоступен. Перезагрузите расширение и страницу.");
        if (!offer.hotel || offer.hotel === "Отель") throw new Error("Не удалось определить название отеля.");
        if (!offer.price) throw new Error("Не удалось определить цену выбранного предложения.");
        const { offers = [] } = await chrome.storage.local.get({ offers: [] });
        if (!offers.some((item) => item.fingerprint === offer.fingerprint)) {
          offers.push(offer);
          await chrome.storage.local.set({ offers });
        }
        btn.textContent = "✓ Добавлено";
        btn.classList.add("is-added");
      } catch (error) {
        console.error("[TourBoard] TUI Online save failed", error);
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
    // Price column is a flex row: insert the action immediately before the price button.
    priceButton.parentElement.insertBefore(btn, priceButton);
  }
  function scan() {
    document.querySelectorAll("tr.TVTourResultItem, t-tr.TVTourResultItem, .TVTourResultItem").forEach(bindRow);
  }
  let timer;
  const observer = new MutationObserver(() => {
    // Capture before the TUI widget can disappear; keep the snapshot in this tab
    // across same-origin navigation/reloads until the next search changes guests.
    captureGuestData();
    clearTimeout(timer);
    timer = setTimeout(scan, 300);
  });
  document.addEventListener("click", captureGuestData, true);
  document.addEventListener("change", captureGuestData, true);
  document.addEventListener("input", captureGuestData, true);
  captureGuestData();
  scan();
  observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
})();
