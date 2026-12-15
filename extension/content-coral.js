(() => {
  "use strict";
  if (!/(^|\.)coral\.ru$/i.test(location.hostname)) return;
  if (document.documentElement.dataset.tourboardCoralLoaded) return;
  document.documentElement.dataset.tourboardCoralLoaded = "1";

  const BUTTON = "tsp-add-button tsp-coral-button";
  const norm = (v) =>
    String(v || "")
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
  const currency = (s) =>
    /₽|руб|\brub\b|\bр\./i.test(s)
      ? "RUB"
      : /\$|\busd\b|доллар/i.test(s)
        ? "USD"
        : /€|\beur\b|евро/i.test(s)
          ? "EUR"
          : /₸|\bkzt\b|тенге/i.test(s)
            ? "KZT"
            : /₺|\btry\b|лир/i.test(s)
              ? "TRY"
              : /₾|\bgel\b|лари/i.test(s)
                ? "GEL"
                : /د\.إ|\baed\b|дирхам/i.test(s)
                  ? "AED"
                  : "";
  const imageUrl = (raw) => {
    try {
      const u = new URL(raw, location.href);
      if (!/^https?:$/.test(u.protocol)) return "";
      u.protocol = "https:";
      return u.href;
    } catch {
      return "";
    }
  };
  const months = {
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
  function parseDate(v, year) {
    const s = norm(v).toLowerCase().replace(/ё/g, "е");
    let m = s.match(/(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?/);
    if (m) {
      let y = Number(m[3] || year || new Date().getFullYear()),
        mo = Number(m[2]) - 1,
        d = Number(m[1]);
      if (!m[3] && !year) {
        const n = new Date();
        if (new Date(y, mo, d) < new Date(n.getFullYear(), n.getMonth(), n.getDate())) y++;
      }
      return `${String(d).padStart(2, "0")}.${String(mo + 1).padStart(2, "0")}.${y}`;
    }
    m = s.match(
      /(\d{1,2})\s*(января|янв|февраля|фев|марта|мар|апреля|апр|мая|май|июня|июн|июля|июл|августа|авг|сентября|сент|сен|октября|окт|ноября|ноя|декабря|дек)/
    );
    if (!m) return "";
    const mo = months[m[2]];
    if (mo == null) return "";
    let y = Number(year || new Date().getFullYear());
    if (!year) {
      const n = new Date();
      if (new Date(y, mo, Number(m[1])) < new Date(n.getFullYear(), n.getMonth(), n.getDate())) y++;
    }
    return `${m[1].padStart(2, "0")}.${String(mo + 1).padStart(2, "0")}.${y}`;
  }
  function dateRange(v) {
    const m = norm(v).match(
      /(\d{1,2}[./]\d{1,2}(?:[./]\d{4})?)\s*(?:-|–|—|по|до)\s*(\d{1,2}[./]\d{1,2}(?:[./]\d{4})?)/i
    );
    if (!m) return null;
    const end = parseDate(m[2]),
      year = end.match(/\d{4}$/)?.[0];
    const start = parseDate(m[1], year);
    return start && end ? { date: start, endDate: end } : null;
  }
  const SNAP = "tourboard.coral.guestSnapshot";
  function cachedGuests() {
    try {
      const x = JSON.parse(sessionStorage.getItem(SNAP) || "null");
      return x && Date.now() - Number(x.savedAt || 0) < 43200000
        ? {
            adults: String(x.adults || ""),
            children: String(x.children || ""),
            childAges: Array.isArray(x.childAges) ? x.childAges : []
          }
        : { adults: "", children: "", childAges: [] };
    } catch {
      return { adults: "", children: "", childAges: [] };
    }
  }
  let guestCache = cachedGuests();
  function guests() {
    const body = text(document.body);
    const m =
      body.match(/Взрослых\s*:?\s*(\d+)[,;\s]+Детей\s*:?\s*(\d+)/i) ||
      body.match(/(\d+)\s*(?:взрослых|взр\.?)[,\s]+(\d+)\s*(?:детей|дети|реб[её]?нка?)/i);
    const ages = [
      ...new Set(
        [
          ...document.querySelectorAll(
            '[class*="QSPassengerPopoverContent_age"],[data-testid*="passenger-child-age"],[class*="childAge"]'
          )
        ]
          .map(text)
          .map((v) => {
            const a = v.match(/(\d{1,2})\s*(лет|года?|год|месяца?|месяцев)?/i);
            if (!a) return "";
            const n = Number(a[1]),
              unit =
                a[2] ||
                (n % 10 === 1 && n % 100 !== 11
                  ? "год"
                  : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14)
                    ? "года"
                    : "лет");
            return `${n} ${unit}`;
          })
          .filter(Boolean)
      )
    ];
    const result = {
      adults: m?.[1] || guestCache.adults,
      children: m?.[2] || (ages.length ? String(ages.length) : guestCache.children),
      childAges: ages.length ? ages : guestCache.childAges
    };
    if (result.adults || result.children || result.childAges.length) {
      guestCache = result;
      try {
        sessionStorage.setItem(SNAP, JSON.stringify({ ...result, savedAt: Date.now() }));
      } catch {}
    }
    return result;
  }
  function hotel() {
    const crumbs = [
      ...document.querySelectorAll(
        '[class*="BreadcrumbItem_breadcrumbLink"],[class*="breadcrumb-link"],nav[aria-label*="breadcrumb"] a'
      )
    ]
      .map(text)
      .filter(Boolean);
    const hs = [...document.querySelectorAll("h1")].map(text);
    const name =
      hs.find((v) => v && !/^забронировать\b/i.test(v)) ||
      (hs.find((v) => /^забронировать\b/i.test(v)) || "").replace(/^забронировать\s*/i, "") ||
      crumbs.at(-1) ||
      norm(document.querySelector('meta[property="og:title"]')?.content).replace(/\s*[|—-].*$/, "");
    const description = norm(
      document.querySelector('meta[name="description"]')?.content ||
        document.querySelector('meta[property="og:description"]')?.content ||
        text(
          document.querySelector(
            '[class*="HotelDescription"],[class*="hotel-description"],[data-testid*="hotel-description"]'
          )
        )
    );
    const imgs = [...document.querySelectorAll("img")].filter(
      (i) =>
        visible(i) &&
        (i.currentSrc || i.src) &&
        (!i.naturalWidth || i.naturalWidth >= 120) &&
        (!i.naturalHeight || i.naturalHeight >= 70) &&
        !/logo|icon|avatar|flag|chat|phone/i.test((i.alt || "") + " " + (i.currentSrc || i.src))
    );
    imgs.sort((a, b) => b.naturalWidth * b.naturalHeight - a.naturalWidth * a.naturalHeight);
    return {
      name: name || "Отель",
      description,
      location: crumbs.length > 1 ? crumbs.at(-2) : "",
      image: imageUrl(
        document.querySelector('meta[property="og:image"]')?.content || imgs[0]?.currentSrc || imgs[0]?.src || ""
      )
    };
  }
  function roomRoot(btn) {
    let best = null;
    for (let n = btn.parentElement, d = 0; n && n !== document.body && d < 14; n = n.parentElement, d++) {
      const headings = [...n.querySelectorAll('h3[class*="B2CHeading"],h3,[class*="roomType"] h2,h2')]
        .map(text)
        .filter((v) => v && !/забронировать|питание и размещение|выбрать номер/i.test(v));
      const body = text(n);
      const hasPrice = /\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?\s*(?:₽|руб\.?|р\.)/i.test(body);
      const hasMeal = /питание и размещение|без питания|взрослых\s*:/i.test(body);
      if (headings.length && hasPrice) {
        best = n;
        if (hasMeal) break;
      }
    }
    return best || btn.parentElement || btn;
  }
  function roomName(root) {
    return (
      [...root.querySelectorAll('h3[class*="B2CHeading"],h3,[class*="roomType"] h2,h2')]
        .map(text)
        .find((v) => v && !/забронировать|питание и размещение/i.test(v)) || ""
    );
  }
  function priceOf(root) {
    const n = root.querySelector('[class*="PrimaryPrice_primaryPrice"]');
    if (n) return text(n);
    return (
      [...root.querySelectorAll('[data-testid*="price"],[class*="primaryPrice"],[class*="PriceBlock"]')]
        .filter(visible)
        .map(text)
        .filter((v) => /\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?\s*(?:₽|руб\.?|р\.)/i.test(v))
        .sort((a, b) => a.length - b.length)[0] || ""
    );
  }
  function mealOf(root) {
    const scopes = [
      ...root.querySelectorAll(
        '[class*="roomTravelerInformation"],[class*="roomTypeInformation"],[class*="room-information"],[class*="meal"]'
      )
    ];
    for (const node of scopes) {
      let s = text(node)
        .replace(/^Питание и размещение\s*/i, "")
        .replace(/\s*[-–—]\s*Взрослых\s*:.+$/i, "")
        .trim();
      s = s.replace(/^Питание и размещение\s*/i, "").trim();
      if (s && /без питания|питани|all\s*inclusive|\b(ai|uai|hb|fb|bb|ro)\b|завтрак/i.test(s)) return s;
    }
    const raw = text(root);
    const m = raw.match(/Питание и размещение\s*([^\n]*?)(?:\s*[-–—]\s*Взрослых\s*:|$)/i);
    if (m?.[1]) return m[1].trim();
    const fallback = raw.match(
      /(Без питания|Все включено|Ультра всё включено|Завтрак(?:и)?|Полупансион|Полный пансион|\b(?:AI|UAI|HB|FB|BB|RO)\b)/i
    );
    return fallback?.[1]?.trim() || "";
  }
  function departure() {
    for (const n of document.querySelectorAll('[data-testid="target-departure"],[class*="target-departure"]')) {
      const v = text(n.querySelector(".departure") || n)
        .replace(/^Вылет\s*:?\s*/i, "")
        .trim();
      if (v && !/^(вылет|выберите город|город вылета)$/i.test(v)) return v;
    }
    return (
      text(document.body)
        .match(/Вылет\s*:\s*([^\n]+)/i)?.[1]
        ?.trim() || ""
    );
  }
  function dates(root) {
    let d = null;
    for (const scope of [root, document.querySelector('[class*="SelectRoomCard"]'), document.body].filter(Boolean)) {
      for (const v of [...scope.querySelectorAll("input")]
        .map((i) => i.value)
        .filter(Boolean)
        .concat(text(scope))) {
        d = dateRange(v);
        if (d) break;
      }
      if (d) break;
    }
    if (!d) {
      const vals = [...document.querySelectorAll("input")].map((i) => parseDate(i.value)).filter(Boolean);
      if (vals.length >= 2) d = { date: vals[0], endDate: vals[1] };
      else if (vals.length) d = { date: vals[0], endDate: "" };
    }
    const active = [
      ...document.querySelectorAll(
        '.ant-radio-button-wrapper-checked,.ant-tabs-tab-active,[aria-checked="true"],[aria-selected="true"]'
      )
    ]
      .filter(visible)
      .map(text);
    let nights = "";
    for (const v of [...active, text(root), text(document.body)]) {
      const m = v.match(/(?:^|\D)(\d{1,2})\s*ноч(?:ь|и|ей)\b/i);
      if (m) {
        nights = m[1];
        break;
      }
    }
    if (!d) {
      const m = text(document.body).match(
        /(\d{1,2}[./]\d{1,2}(?:[./]\d{4})?)\s*(?:-|–|—|по|до)\s*(\d{1,2}[./]\d{1,2}(?:[./]\d{4})?)/
      );
      if (m) d = dateRange(m[0]);
    }
    if (!nights && d?.date && d?.endDate) {
      const t = (v) => {
        const [a, b, c] = v.split(".").map(Number);
        return Date.UTC(c, b - 1, a);
      };
      nights = String(Math.max(0, Math.round((t(d.endDate) - t(d.date)) / 86400000)));
    }
    return { date: d?.date || "", endDate: d?.endDate || "", nights };
  }
  function tariff(root) {
    return (
      [...root.querySelectorAll("span,div,p")]
        .filter((e) => e.children.length === 0 && visible(e))
        .map(text)
        .find((v) => /^(раннее бронирование|горящее предложение|специальное предложение|акция|промо)$/i.test(v)) || ""
    );
  }
  function offerData(btn) {
    const root = roomRoot(btn),
      h = hotel(),
      g = guests(),
      d = dates(root),
      city = departure(),
      price = priceOf(root);
    const offer = {
      source: "Coral Travel",
      sourceUrl: location.href,
      hotel: h.name,
      location: h.location,
      description: h.description,
      descriptionLink: "",
      adults: g.adults,
      children: g.children,
      childAges: g.childAges,
      date: d.date,
      endDate: d.endDate,
      nights: d.nights,
      departureCity: city,
      flightIncluded: city ? "yes" : "no",
      room: roomName(root),
      meal: mealOf(root),
      tariff: tariff(root),
      price,
      currency: currency(price) || "RUB",
      cancellation: "",
      comment: "",
      image: h.image,
      sourceImage: h.image,
      customImage: "",
      offerText: text(root).slice(0, 3000),
      createdAt: new Date().toISOString()
    };
    offer.fingerprint = [
      "coral",
      location.href,
      offer.hotel,
      offer.date,
      offer.endDate,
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
  function bind(btn) {
    if (btn.dataset.tspCoralBound) return;
    const root = roomRoot(btn);
    if (root.querySelector(":scope > .tsp-coral-button")) {
      btn.dataset.tspCoralBound = "1";
      return;
    }
    btn.dataset.tspCoralBound = "1";
    const add = document.createElement("button");
    add.type = "button";
    add.className = BUTTON;
    add.textContent = "＋ В подборку";
    add.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      add.disabled = true;
      add.textContent = "Добавляем…";
      try {
        const o = offerData(btn);
        if (!o.hotel || o.hotel === "Отель") throw Error("Не удалось определить название отеля.");
        if (!o.room) throw Error("Не удалось определить категорию номера.");
        if (!o.price) throw Error("Не удалось определить цену предложения.");
        if (!globalThis.chrome?.storage?.local)
          throw Error("Chrome Storage API недоступен. Перезагрузите расширение и страницу.");
        const { offers = [] } = await chrome.storage.local.get({ offers: [] });
        if (!offers.some((x) => x.fingerprint === o.fingerprint)) {
          offers.push(o);
          await chrome.storage.local.set({ offers });
        }
        add.textContent = "✓ Добавлено";
        add.classList.add("is-added");
      } catch (err) {
        console.error("[TourBoard] Coral Travel save failed", err);
        add.textContent = "Ошибка сохранения";
        add.title = String(err?.message || err);
        add.classList.add("tsp-error");
      } finally {
        add.disabled = false;
        setTimeout(() => {
          add.textContent = "＋ В подборку";
          add.classList.remove("is-added", "tsp-error");
          add.title = "";
        }, 3500);
      }
    });
    const anchor = btn.closest(".btn-child-wrapper") || btn;
    anchor.insertAdjacentElement("afterend", add);
  }
  function scan() {
    const selectors = [
      'button[name="select-room-btn"]',
      'button[id^="SelectRoomButton"]',
      'button[data-testid="srl-card-room-type-drawer-btn"]',
      'button[name="showDrawer"]'
    ];
    const buttons = new Set(selectors.flatMap((s) => [...document.querySelectorAll(s)]));
    if (!buttons.size) {
      [...document.querySelectorAll("button")]
        .filter((b) => /выбрать номер/i.test(text(b)))
        .forEach((b) => buttons.add(b));
    }
    buttons.forEach((btn) => {
      if (!visible(btn) || !/выбрать номер/i.test(text(btn))) return;
      const root = roomRoot(btn);
      if (!roomName(root) || !priceOf(root)) return;
      bind(btn);
    });
  }
  function captureGuestSnapshot() {
    guests();
  }
  let timer;
  const observer = new MutationObserver(() => {
    guests();
    clearTimeout(timer);
    timer = setTimeout(scan, 350);
  });
  document.addEventListener("pointerdown", captureGuestSnapshot, true);
  document.addEventListener("click", captureGuestSnapshot, true);
  document.addEventListener("change", captureGuestSnapshot, true);
  document.addEventListener("input", captureGuestSnapshot, true);
  document.addEventListener("focusout", captureGuestSnapshot, true);
  guests();
  scan();
  observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
})();
