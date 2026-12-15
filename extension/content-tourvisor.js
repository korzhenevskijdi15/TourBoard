(() => {
  "use strict";
  if (!/(^|\.)tourvisor\.ru$/i.test(location.hostname)) return;
  if (document.documentElement.dataset.tourboardTourvisorLoaded) return;
  document.documentElement.dataset.tourboardTourvisorLoaded = "1";

  const BUTTON_CLASS = "tsp-add-button";
  function currencyFromText(raw) {
    const text = String(raw || "").toLowerCase();
    if (/₽|руб|\bр\./i.test(text)) return "RUB";
    if (/\$|\busd\b|доллар/i.test(text)) return "USD";
    if (/€|\beur\b|евро/i.test(text)) return "EUR";
    if (/₸|\bkzt\b|тенге/i.test(text)) return "KZT";
    if (/\bbyn\b|белорус.*руб/i.test(text)) return "BYN";
    if (/₺|\btry\b|лир/i.test(text)) return "TRY";
    if (/\baed\b|د\.إ|дирхам/i.test(text)) return "AED";
    if (/₾|\bgel\b|лари/i.test(text)) return "GEL";
    if (/֏|\bamd\b|драм/i.test(text)) return "AMD";
    if (/₴|\buah\b|гривн/i.test(text)) return "UAH";
    return "";
  }

  // Tourvisor's /search and /tours pages both expose the departure city
  // in the search form. /poisk-otelej remains a separate hotel-only flow.
  const isFlightSearch = /^\/(?:search(?:\.php)?\/?$|tours(?:\/|$))/i.test(location.pathname);

  function departureCityOf() {
    if (!isFlightSearch) return "";
    const node = document.querySelector(
      ".TVDepartureSelect .TVMainSelectContent, .TVDepartureSelect [title], .TVDepartureSelect"
    );
    const city = norm(node?.getAttribute("title") || text(node))
      .replace(/^Город\s+вылета\s*/i, "")
      .trim();
    // Tourvisor can put the literal "Без перелёта" into the departure selector.
    // It is a flight-mode label, not a departure city: keep the city empty so
    // offerData() stores flightIncluded="no" and the cabinet renders "Без перелёта".
    if (/^(?:без\s+перел[её]та|без\s+авиа(?:перел[её]та)?)$/i.test(city)) return "";
    return /^(?:город вылета|выберите(?: город)?|укажите(?: город)?|откуда)$/i.test(city) ? "" : city;
  }

  const norm = (value) =>
    String(value || "")
      .replace(/\u00a0/g, " ")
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
  function parseDateRange(value, referenceYear) {
    const matches = [
      ...String(value || "")
        .toLowerCase()
        .matchAll(
          /(\d{1,2})\s*(сентября|сент|сент|января|февраля|марта|апреля|мая|июня|июля|августа|октября|ноября|декабря|янв|фев|мар|апр|май|июн|июл|авг|сен|окт|ноя|дек)/g
        )
    ];
    if (!matches.length) {
      const fullDate = String(value || "").match(/\b(\d{2}\.\d{2}\.\d{4})\b/);
      return { date: fullDate?.[1] || "", endDate: "" };
    }
    const now = new Date();
    let year = Number(referenceYear) || now.getFullYear();
    const firstMonth = monthMap[matches[0][2]];
    if (!referenceYear && firstMonth < now.getMonth() && now.getMonth() - firstMonth > 1) year++;
    const make = (m, y) => {
      const day = String(m[1]).padStart(2, "0"),
        month = String(monthMap[m[2]] + 1).padStart(2, "0");
      return day + "." + month + "." + y;
    };
    const first = make(matches[0], year);
    let second = "";
    if (matches[1]) {
      let secondYear = year;
      if (monthMap[matches[1][2]] < firstMonth) secondYear++;
      second = make(matches[1], secondYear);
    }
    return { date: first, endDate: second };
  }
  function readTourvisorGuestDom() {
    const containers = [
      ...document.querySelectorAll(".TVTouristsSelectTooltipContent .TVTouristStatic, .TVTouristStatic")
    ];

    const parsed = containers.map((container) => {
      const adultsText = container.querySelector(".TVTouristCount.TVTouristAll")?.textContent || "";
      const adultsMatch = adultsText.match(/\d+/);
      const adults = adultsMatch ? adultsMatch[0] : "";

      const childNodes = [...container.querySelectorAll(".TVTouristChildItem .TVTouristChild")];
      const childAges = childNodes
        .map((node) => {
          const value = (node.textContent || "").replace(/\u00a0/g, " ").trim();
          const match = value.match(/\d+\s*(?:лет|года?|год|месяца?|месяцев)?/i);
          return match ? match[0].trim() : "";
        })
        .filter(Boolean);

      return {
        score: (visible(container) ? 1000 : 0) + (adults ? 10 : 0) + childAges.length,
        adults,
        children: String(childNodes.length),
        childAges
      };
    });

    parsed.sort((a, b) => b.score - a.score);
    return parsed[0] || null;
  }

  let cachedTourvisorGuests = { adults: "", children: "", childAges: [] };

  function updateTourvisorGuestCache() {
    const current = readTourvisorGuestDom();
    if (!current) return;

    if (current.adults || Number(current.children) > 0 || current.childAges.length) {
      cachedTourvisorGuests = {
        adults: current.adults || cachedTourvisorGuests.adults,
        children: current.children,
        childAges: current.childAges
      };
    }
  }

  function guestData() {
    updateTourvisorGuestCache();

    const summary = [...document.querySelectorAll(".TVMainSelectContent")].map((node) => text(node)).join(" ");

    const adultFromSummary = summary.match(/(\d+)\s*(?:взросл(?:ых|ый|ого)?|взр\.?)/i)?.[1] || "";
    const childrenFromSummary = summary.match(/(\d+)\s*(?:реб[её]?н(?:ок|ка)?|дет(?:ей|и)?|реб\.?)/i)?.[1] || "";

    // Tourvisor's /tours/ pages can keep the selected guest ages in the URL
    // rather than in the visible .TVTouristStatic tooltip used on /search.
    const params = new URLSearchParams(location.search);
    const ageParams = [...params.entries()]
      .map(([key, value]) => {
        const match = key.match(/^(?:s_)?child_age(?:\[(\d+)\]|_(\d+))$/i);
        return match ? { index: Number(match[1] || match[2]), value: String(value).trim() } : null;
      })
      .filter((item) => item && item.value !== "")
      .sort((a, b) => a.index - b.index);
    const urlChildAges = ageParams.map((item) => {
      if (!/^\d+$/.test(item.value)) return item.value;
      const age = Number(item.value);
      const lastTwo = age % 100,
        last = age % 10;
      const unit =
        last === 1 && lastTwo !== 11
          ? "год"
          : last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14)
            ? "года"
            : "лет";
      return age + " " + unit;
    });

    const urlAdults = params.get("s_adults") || params.get("adults") || "";
    const urlChildren = params.get("s_child") || params.get("children") || "";
    const childAges = cachedTourvisorGuests.childAges.length ? [...cachedTourvisorGuests.childAges] : urlChildAges;

    return {
      adults: cachedTourvisorGuests.adults || adultFromSummary || urlAdults,
      children:
        cachedTourvisorGuests.children ||
        childrenFromSummary ||
        (urlChildren ? String(urlChildren) : childAges.length ? String(childAges.length) : ""),
      childAges
    };
  }
  function hotelFor(row) {
    return (
      row.closest(".TVHotelResultItem") ||
      row.closest("t-tr")?.parentElement?.closest(".TVHotelResultItem") ||
      row.closest(".TVResultListViewItem") ||
      row.parentElement
    );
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
    if (!card) return "";

    // Tourvisor often renders the hotel cover as a CSS background rather than <img>.
    // Example from the live DOM:
    // .TVPhotoGalleryImage[style*="background-image"]
    const backgroundNodes = [
      ...card.querySelectorAll(
        ".TVPhotoGalleryImage, .TVGalleryList [style*='background-image'], [style*='background-image']"
      )
    ];

    for (const node of backgroundNodes) {
      const css = getComputedStyle(node).backgroundImage || node.style.backgroundImage || "";
      const match = css.match(/url\((.*?)\)/i);
      const url = imageUrl((match?.[1] || "").replace(/^["\']|["\']$/g, ""));
      if (url && !/logo|icon|avatar|flag/i.test(url)) return url;
    }

    // Fallback for versions of Tourvisor that use ordinary or lazy-loaded images.
    const imgs = [...card.querySelectorAll(".TVResultItemImageWrapper img, .TVPhotoGalleryImage img, img")].filter(
      (img) =>
        (img.currentSrc || img.src || img.dataset.src || img.getAttribute("data-src")) &&
        (!img.naturalWidth || img.naturalWidth >= 100) &&
        (!img.naturalHeight || img.naturalHeight >= 60) &&
        !/logo|icon|avatar|flag/i.test((img.alt || "") + " " + (img.currentSrc || img.src || ""))
    );

    imgs.sort((a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight);
    const img = imgs[0];
    return imageUrl(img?.currentSrc || img?.src || img?.dataset.src || img?.getAttribute("data-src") || "");
  }
  function locationOf(card) {
    return text(card?.querySelector(".TVResultItemSubTitle, .TVResultItemSubtitle"));
  }
  function dateAndNights(row) {
    // Read date and duration from the exact offer row where the button was clicked.
    const dateNode = row.querySelector(".TVTourResultItemDate");
    const nightsNode = row.querySelector(".TVTourResultItemNights");
    const dateText = text(dateNode);
    const nightsText = text(nightsNode);
    const params = new URLSearchParams(location.search);
    const queryDate =
      [
        params.get("s_j_date_from"),
        params.get("j_date_from"),
        params.get("s_date_from"),
        params.get("date_from"),
        params.get("date")
      ].find((value) => /^\d{2}\.\d{2}\.\d{4}$/.test(String(value || "").trim())) || "";
    const referenceYear = queryDate ? queryDate.slice(-4) : "";
    const dates = parseDateRange(dateText, referenceYear);
    const nights = nightsText.match(/\d+/)?.[0] || dateText.match(/\((\d+)\s*нч\)/i)?.[1] || "";
    return { ...dates, nights };
  }
  function offerData(row) {
    const card = hotelFor(row);
    const dates = dateAndNights(row);
    const guests = guestData();
    const departureCity = departureCityOf();
    const room = text(row.querySelector(".TVTourResultItemRoom"));
    const tourists = text(row.querySelector(".TVTourResultItemTourists"));
    const meal = text(row.querySelector(".TVTourResultItemMeal"));
    const price = text(row.querySelector(".TVResultPriceButtonValue"));
    // Tourvisor renders the currency in a dedicated sibling element (e.g. "РУБ").
    const currencyLabel = text(row.querySelector(".TVResultPriceButtonCurrency"));
    const operatorNode = row.querySelector("img[alt], [title]");
    const operator = operatorNode?.getAttribute("alt") || operatorNode?.getAttribute("title") || "";
    const description = descriptionOf(card);
    const image = imageOf(card);
    const hotel = hotelTitle(card) || "Отель";
    const offer = {
      source: "Турвизор",
      sourceUrl: location.href,
      hotel,
      location: locationOf(card),
      description,
      descriptionLink: "",
      adults: guests.adults,
      children: guests.children,
      childAges: guests.childAges,
      date: dates.date,
      endDate: dates.endDate,
      nights: dates.nights,
      departureCity,
      flightIncluded: departureCity ? "yes" : "no",
      room,
      meal,
      tariff: "",
      price,
      currency:
        currencyFromText(currencyLabel) ||
        currencyFromText(row.getAttribute("data-qq-currency")) ||
        currencyFromText(price) ||
        "",
      operator,
      comment: "",
      image,
      sourceImage: image,
      customImage: "",
      offerText: text(row).slice(0, 1800),
      createdAt: new Date().toISOString()
    };
    const id =
      row.getAttribute("data-qq-tour-id") ||
      row.querySelector("[data-qq-tour-id]")?.getAttribute("data-qq-tour-id") ||
      "";
    offer.fingerprint = ["tourvisor", id, location.href, hotel, dates.date, room, meal, price, operator].join("|");
    return offer;
  }
  function bindRow(row) {
    if (!row || row.dataset.tspTourvisorBound || row.querySelector("." + BUTTON_CLASS)) return;
    const priceWrap = row.querySelector(
      ".TVResultPriceButtonValueWrapper, .TVResultPriceButtonInstant, .TVResultPriceButtonValue"
    );
    const price = text(row.querySelector(".TVResultPriceButtonValue"));
    if (!price || !priceWrap) return;
    row.dataset.tspTourvisorBound = "1";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = BUTTON_CLASS;
    btn.textContent = "＋ В подборку";
    btn.style.margin = "6px 0 0 0";
    btn.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      btn.disabled = true;
      btn.textContent = "Добавляем…";
      try {
        const offer = offerData(row);
        if (!globalThis.chrome?.storage?.local)
          throw new Error("Chrome Storage API недоступен. Перезагрузите расширение и страницу.");
        const { offers = [] } = await chrome.storage.local.get({ offers: [] });
        if (!offers.some((item) => item.fingerprint === offer.fingerprint)) {
          offers.push(offer);
          await chrome.storage.local.set({ offers });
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
    updateTourvisorGuestCache();
    clearTimeout(timer);
    timer = setTimeout(scan, 300);
  });
  updateTourvisorGuestCache();
  scan();
  observer.observe(document.documentElement, {
    childList: true,
    characterData: true,
    subtree: true
  });
})();
