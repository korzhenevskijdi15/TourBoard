(() => {
  "use strict";
  if (!/(^|\.)pegast\.ru$/i.test(location.hostname)) return;
  if (document.documentElement.dataset.tourboardPegastLoaded) return;
  document.documentElement.dataset.tourboardPegastLoaded = "1";

  const BUTTON_CLASS = "tsp-add-button tsp-pegast-button";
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
  const currencyFromText = (s) =>
    /₽|руб|\bRUB\b|р\./i.test(s) ? "RUB" : /€|\bEUR\b/i.test(s) ? "EUR" : /\$|\bUSD\b/i.test(s) ? "USD" : "";
  function dateValue(s) {
    const m = norm(s).match(/(\d{1,2})[.\/](\d{1,2})(?:[.\/](\d{4}))?/);
    if (!m) return "";
    let y = Number(m[3] || new Date().getFullYear()),
      mo = Number(m[2]),
      d = Number(m[1]);
    if (
      !m[3] &&
      new Date(y, mo - 1, d) < new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())
    )
      y++;
    return String(d).padStart(2, "0") + "." + String(mo).padStart(2, "0") + "." + y;
  }
  function dateRange(card) {
    // Dates come from the visible search form, but nights must be read from
    // the selected result card: Pegas shows e.g. "9 ночей в отеле + 1 ночь в пути".
    // A broad [class*='holiday-search'] scan can match hidden/stale controls and
    // accidentally take an unrelated night count (for example, 27).
    const candidates = [...document.querySelectorAll(".holiday-search__item")].filter(visible).map(text);
    const combined = candidates.join(" ");
    const m = combined.match(/(\d{1,2}[.\/]\d{1,2}(?:[.\/]\d{4})?)\s*[-–—]\s*(\d{1,2}[.\/]\d{1,2}(?:[.\/]\d{4})?)/);
    const date = dateValue(m?.[1] || combined);
    const endDate = dateValue(m?.[2] || "");
    let nights = "";
    const duration = text(card?.querySelector(".card__single-flight, .card__right-side .card__single-flight"));
    const nightParts = [...duration.matchAll(/(\d{1,2})\s*ноч(?:ь|и|ей)(?=\s|$|[,+])/gi)].map((match) =>
      Number(match[1])
    );
    if (nightParts.length) nights = String(nightParts.reduce((sum, value) => sum + value, 0));
    if (!nights) {
      const searchNights = combined.match(/(\d{1,2})\s*(?:ноч(?:ь|и|ей)|ноч\.)/i);
      if (searchNights) nights = searchNights[1];
    }
    if (!nights && date && endDate) {
      const [d1, m1, y1] = date.split(".").map(Number),
        [d2, m2, y2] = endDate.split(".").map(Number);
      nights = String(Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000));
    }
    return { date, endDate, nights };
  }
  function guestData() {
    const summaries = [...document.querySelectorAll(".holiday-search__item, [class*='holiday-search']")]
      .filter(visible)
      .map(text)
      .join(" ");
    let adults = summaries.match(/(\d+)\s*(?:взр\.?|взросл)/i)?.[1] || "";
    let children = summaries.match(/(\d+)\s*(?:реб|дет)/i)?.[1] || "";
    const ages = [
      ...document.querySelectorAll(
        ".tourists-selector__child-age-selector input, .tourists-selector__child-age-selector .select__value, [class*='child-age'] input"
      )
    ]
      .map((el) => norm(el.value || el.getAttribute("value") || text(el)))
      .filter(Boolean)
      .map((v) => {
        const m = v.match(/\d{1,2}\s*(?:лет|года?|год|месяц(?:а|ев)?)/i);
        return m ? m[0] : "";
      })
      .filter(Boolean);
    if (!children && ages.length) children = String(ages.length);
    const ageKey = "tourboard.pegast.guestSnapshot";
    let cached = { adults: "", children: "", childAges: [], savedAt: 0 };
    try {
      const v = JSON.parse(sessionStorage.getItem(ageKey) || "null");
      if (v && Date.now() - v.savedAt < 12 * 60 * 60 * 1000) cached = v;
    } catch {}
    const ageControls = document.querySelectorAll(
      ".tourists-selector__child-age-selector input, .tourists-selector__child-age-selector .select__value, [class*='child-age'] input"
    );
    if (ageControls.length || adults || children) {
      cached = {
        adults: adults || cached.adults,
        children: children || cached.children,
        childAges: ageControls.length ? ages : cached.childAges,
        savedAt: Date.now()
      };
      try {
        sessionStorage.setItem(ageKey, JSON.stringify(cached));
      } catch {}
    }
    return {
      adults: adults || cached.adults || "",
      children: children || cached.children || "",
      childAges: ageControls.length ? ages : cached.childAges || []
    };
  }
  function departureCity() {
    const selectors = [
      "[data-qa='departure_input']",
      ".holiday-search__item_location .holiday-search__item_input",
      ".holiday-search__item_input[data-qa*='departure']"
    ];
    for (const s of selectors)
      for (const el of document.querySelectorAll(s)) {
        const v = norm(el.value || text(el));
        if (v && !/^(откуда|город вылета|выберите город)$/i.test(v)) return v;
      }
    const item = [...document.querySelectorAll(".holiday-search__item")].find((el) => /откуда/i.test(text(el)));
    const v = norm(item?.querySelector("input")?.value || text(item).replace(/^откуда/i, ""));
    return v && !/^(откуда|выберите город)$/i.test(v) ? v : "";
  }
  function hotelFor(row) {
    let n = row;
    for (let i = 0; i < 8 && n && n !== document.body; i++, n = n.parentElement) {
      if (
        n.querySelector(".hotel-card-header__hotel-name") &&
        n.querySelector(".card__right-side .base-button--primary")
      )
        return n;
    }
    return row.closest(".tour-result-list__item") || row;
  }
  function hotelTitle(card) {
    return text(card?.querySelector(".hotel-card-header__hotel-name")) || text(card?.querySelector("h3 a, h2 a"));
  }
  function imageOf(card) {
    // Pegas result-card photos are CSS background images, not <img> elements.
    // Read the dedicated photo container first; fall back to a real image only
    // when the page uses an <img> variant.
    const photoNodes = [...(card?.querySelectorAll(".card-photo__image-bg, .card-photo__image, .card__photo") || [])];
    const extractUrl = (value) => {
      const s = String(value || "")
        .replace(/&quot;/g, '"')
        .replace(/&#34;/g, '"');
      const match =
        s.match(/url\(\s*["']?(https?:\/\/[^"'\s)]+)["']?\s*\)/i) ||
        s.match(/(https:\/\/[^"'\s)]+\.(?:jpg|jpeg|png|webp)(?:\?[^"'\s)]*)?)/i);
      return match?.[1] || "";
    };
    for (const node of photoNodes) {
      const style = getComputedStyle(node);
      const raw = extractUrl(style.backgroundImage) || extractUrl(node.getAttribute("style"));
      try {
        if (raw) {
          const u = new URL(raw, location.href);
          if (/^https?:$/.test(u.protocol)) {
            u.protocol = "https:";
            return u.href;
          }
        }
      } catch {}
    }
    const img = [...(card?.querySelectorAll("img") || [])]
      .filter(
        (x) =>
          visible(x) &&
          (!x.naturalWidth || x.naturalWidth > 100) &&
          !/(logo|icon|flag)/i.test((x.currentSrc || x.src) + " " + x.alt)
      )
      .sort((a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight)[0];
    const raw = img?.currentSrc || img?.src || "";
    // Без фото в карточке new URL("", location.href) вернул бы адрес самой страницы.
    if (!raw) return "";
    try {
      const u = new URL(raw, location.href);
      if (/^https?:$/.test(u.protocol)) {
        u.protocol = "https:";
        return u.href;
      }
    } catch {}
    return "";
  }
  function fieldFromCard(card, patterns) {
    // Pegas keeps the room and meal values in separate icon-text rows. Their
    // descriptive text is a sibling of the "Показать" link; never read the
    // complete row, because that would append the link label to the value.
    const nodes = [...card.querySelectorAll(".card__middle-part .card__row-info-text")];
    const values = nodes.map((node) => text(node)).filter(Boolean);
    for (const value of values) {
      if (patterns.some((re) => re.test(value))) return value;
    }
    const isMeal = patterns.some((re) => /питан|завтрак|\bAI\b|\bUAI\b|\bBB\b|\bHB\b|\bFB\b/i.test(re.source));
    const mealLike =
      /без питания|все включено|ультра|питани|завтрак|полный пансион|полупансион|обед|ужин|\b(?:AI|UAI|BB|HB|FB)\b/i;
    if (isMeal) {
      const meal = values.find((value) => mealLike.test(value));
      if (meal) return meal;
      return values[1] || "";
    }
    // The first icon-text row is the room category (e.g. "Superior Corridor"),
    // even when its wording does not contain "номер", "размещение", or "room".
    return values[0] || "";
  }
  function cleanValue(value, label) {
    return norm(value)
      .replace(new RegExp("^" + label + "\\s*:?\\s*", "i"), "")
      .trim();
  }
  function offerData(row) {
    const card = hotelFor(row),
      all = text(card),
      dates = dateRange(card),
      guests = guestData(),
      from = departureCity();
    const priceButton = card.querySelector(".card__right-side .base-button--primary") || row;
    const price =
      text(priceButton).match(/(?:от\s*)?[\d\s\u00a0]+(?:[.,]\d+)?\s*(?:₽|руб\.?|р\.)?/i)?.[0] || text(priceButton);
    const middle = text(card.querySelector(".card__middle-part"));
    const room = cleanValue(fieldFromCard(card, [/номер|размещени|room/i]), "номер");
    const meal = cleanValue(fieldFromCard(card, [/питан|завтрак|\bAI\b|\bUAI\b|\bBB\b|\bHB\b|\bFB\b/i]), "питание");
    // Pegas tariff is intentionally not collected.
    const tariff = "";
    const img = imageOf(card);
    const offer = {
      source: "Pegas Touristik",
      sourceUrl: location.href,
      hotel: hotelTitle(card) || "Отель",
      location: text(card.querySelector(".hotel-card-header__location")) || "",
      adults: guests.adults,
      children: guests.children,
      childAges: guests.childAges,
      date: dates.date,
      endDate: dates.endDate,
      nights: dates.nights,
      departureCity: from,
      flightIncluded: from ? "yes" : "no",
      room,
      meal,
      tariff,
      price,
      currency: currencyFromText(price) || "RUB",
      description: "",
      descriptionLink: "",
      comment: "",
      image: img,
      sourceImage: img,
      customImage: "",
      offerText: [hotelTitle(card), middle, price].filter(Boolean).join(" | ").slice(0, 1200),
      createdAt: new Date().toISOString()
    };
    const id = row.getAttribute("data-qa") || row.querySelector("[data-qa]")?.getAttribute("data-qa") || "";
    offer.fingerprint = [
      "pegast",
      id,
      location.href,
      offer.hotel,
      offer.date,
      offer.nights,
      offer.adults,
      offer.children,
      offer.childAges.join(","),
      offer.room,
      offer.meal,
      offer.tariff,
      offer.price
    ].join("|");
    return offer;
  }
  function bindRow(row) {
    if (!row || row.dataset.tspPegastBound) return;
    const card = hotelFor(row);
    const priceButton = card.querySelector(".card__right-side .base-button--primary");
    if (!priceButton || !priceButton.parentElement || !text(priceButton)) return;
    row.dataset.tspPegastBound = "1";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = BUTTON_CLASS;
    btn.textContent = "＋ В подборку";
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.disabled = true;
      btn.textContent = "Добавляем…";
      try {
        const offer = offerData(row);
        if (!offer.hotel || offer.hotel === "Отель")
          throw new Error("Не удалось определить отель в выбранном предложении.");
        if (!offer.price) throw new Error("Не удалось определить цену выбранного предложения.");
        if (!globalThis.chrome?.storage?.local)
          throw new Error("Chrome Storage API недоступен. Перезагрузите расширение и страницу.");
        const { offers = [] } = await chrome.storage.local.get({ offers: [] });
        if (!offers.some((x) => x.fingerprint === offer.fingerprint)) {
          offers.push(offer);
          await chrome.storage.local.set({ offers });
        }
        btn.textContent = "✓ Добавлено";
        btn.classList.add("is-added");
      } catch (err) {
        console.error("[TourBoard] Pegas save failed", err);
        btn.textContent = "Ошибка сохранения";
        btn.title = String(err?.message || err);
        btn.classList.add("tsp-error");
      } finally {
        btn.disabled = false;
        setTimeout(() => {
          btn.textContent = "＋ В подборку";
          btn.classList.remove("is-added", "tsp-error");
          btn.title = "";
        }, 3500);
      }
    });
    // Place directly above the price CTA in each distinct result card.
    btn.classList.add("tsp-pegast-button");
    priceButton.insertAdjacentElement("beforebegin", btn);
  }
  function scan() {
    const rows = [...document.querySelectorAll(".tour-result-list__item, [data-qa='tours-results-list-item']")];
    rows.forEach(bindRow);
    if (!rows.length) document.querySelectorAll(".card-wrapper").forEach(bindRow);
  }
  let timer;
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(scan, 300);
  });
  document.addEventListener(
    "click",
    () => {
      const g = guestData();
      void g;
    },
    true
  );
  document.addEventListener(
    "change",
    () => {
      const g = guestData();
      void g;
    },
    true
  );
  document.addEventListener(
    "input",
    () => {
      const g = guestData();
      void g;
    },
    true
  );
  guestData();
  scan();
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
