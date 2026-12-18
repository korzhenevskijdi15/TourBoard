(() => {
  "use strict";
  // Общие помощники из shared.js (подключается первым, см. manifest.json).
  const { norm, text, visible, ageUnit } = TourBoard.dom;
  const currencyFromText = TourBoard.currencyCode;
  if (!/(^|\.)anextour\.ru$/i.test(location.hostname)) return;
  if (document.documentElement.dataset.tourboardAnexTourLoaded) return;
  document.documentElement.dataset.tourboardAnexTourLoaded = "1";

  const BUTTON_CLASS = "tsp-add-button tsp-anextour-button";
  const cleanPrice = (value) => {
    const m = norm(value).match(
      /(?:\d[\d\s\u00a0\u202f]*)(?:[.,]\d{1,2})?\s*(?:₽|руб(?:лей|ля|ль)?\.?|р\.|\$|€|₸|₺|₾|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH)/i
    );
    return m ? m[0].replace(/\s+/g, " ").trim() : "";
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
  function parseDate(value) {
    const s = norm(value).toLowerCase().replace(/ё/g, "е");
    let m = s.match(/(?:^|[^\d])(\d{1,2})[./](\d{1,2})(?:[./](\d{4}))?(?=$|[^\d])/);
    if (m) {
      const day = Number(m[1]),
        month = Number(m[2]) - 1;
      let year = Number(m[3] || new Date().getFullYear());
      if (!m[3]) {
        const now = new Date();
        if (new Date(year, month, day) < new Date(now.getFullYear(), now.getMonth(), now.getDate())) year++;
      }
      return String(day).padStart(2, "0") + "." + String(month + 1).padStart(2, "0") + "." + year;
    }
    m = s.match(
      /(?:^|[^\d])(\d{1,2})\s*(января|янв|февраля|фев|марта|мар|апреля|апр|мая|май|июня|июн|июля|июл|августа|авг|сентября|сент|сен|октября|окт|ноября|ноя|декабря|дек)(?:\s+(\d{4}))?(?=$|[^а-я\d])/i
    );
    if (!m) return "";
    const day = Number(m[1]),
      monthName = m[2].replace(/е/g, "ё");
    const month = monthMap[monthName] ?? monthMap[m[2]];
    if (month == null) return "";
    // Год берём из текста («13 мая 2027» в кабинете агента), иначе ближайшую будущую дату.
    let year = Number(m[3]) || new Date().getFullYear();
    const now = new Date();
    if (!m[3] && new Date(year, month, day) < new Date(now.getFullYear(), now.getMonth(), now.getDate())) year++;
    return String(day).padStart(2, "0") + "." + String(month + 1).padStart(2, "0") + "." + year;
  }
  function addDays(date, days) {
    if (!date || !days) return "";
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
  function params() {
    return new URL(location.href).searchParams;
  }
  function guestData() {
    const p = params();
    const adults = p.get("ADULT") || p.get("adult") || p.get("adults") || "";
    const childrenCount = p.get("CHILD") || p.get("child") || p.get("children") || "0";
    const ageValues = [];
    const agesInput = document.querySelector('input[name="AGES" i], input[name*="AGE" i]');
    const agesRaw = agesInput?.value || p.get("AGES") || p.get("ages") || "";
    for (const token of String(agesRaw).split(/[;,| ]+/)) {
      if (/^\d{1,2}$/.test(token)) ageValues.push(Number(token));
    }
    const chipNodes = [...document.querySelectorAll('span.truncate, [class*="chip"] span, li span')].filter(visible);
    for (const el of chipNodes) {
      const value = text(el);
      const m = value.match(/реб[её]нок\s*,?\s*(\d{1,2})\s*(лет|года?|год|месяц(?:а|ев)?)/i);
      if (m) ageValues.push(Number(m[1]));
    }
    for (const [key, value] of p.entries()) {
      if (
        /(?:^|_)(?:AGES?|CHILDAGES?|KIDAGES?)(?:$|_)/i.test(key) ||
        /(?:CHILD.*AGE|AGE.*CHILD|CHILDAGE|KIDAGE)/i.test(key)
      ) {
        for (const token of String(value).split(/[;,| ]+/)) {
          if (/^\d{1,2}$/.test(token)) ageValues.push(Number(token));
        }
      }
    }
    const uniqueAges = [...new Set(ageValues)];
    return {
      adults,
      children: String(Number(childrenCount) || uniqueAges.length || 0),
      childAges: uniqueAges.map((n) => n + " " + ageUnit(n))
    };
  }
  function hotelData() {
    const heading = document.querySelector("h1[data-hotelinc], h1");
    const hotel = text(heading) || document.title.replace(/\s*[|—-]\s*Anex Tour.*$/i, "").trim();
    const descriptionNodes = [
      ...document.querySelectorAll(
        ".wysiwyg-data.wysiwyg-blue-links.hotel-description-richtext, " +
          ".hotel-description-richtext, [class*='hotel-description-richtext']"
      )
    ];
    const description =
      descriptionNodes
        .map((node) => norm(node.innerText || node.textContent || ""))
        .find((value) => value.length > 40) ||
      norm(document.querySelector("[data-testid*='hotel-description'], #hotel-description")?.textContent || "") ||
      norm(document.querySelector('meta[name="description"]')?.content || "") ||
      norm(document.querySelector('meta[property="og:description"]')?.content || "");
    const header = heading?.parentElement?.parentElement || document;
    const addressCandidates = [...header.querySelectorAll("p,span,div")]
      .filter(visible)
      .map(text)
      .filter(
        (s) =>
          s.length > 18 &&
          s.length < 220 &&
          /,\s*(?:Alanya|Antalya|Kemer|Side|Belek|Bodrum|Istanbul|Turkey|Турция)/i.test(s)
      );
    const locationText = addressCandidates.sort((a, b) => a.length - b.length)[0] || "";
    // Anex hotel pages render the real hotel gallery from files.anextour.ru.
    // Do not prefer og:image or the first visible image: either can be a map,
    // banner, recommendation, or another unrelated page image.
    const normalizeName = (value) =>
      norm(value)
        .toLowerCase()
        .replace(/ё/g, "е")
        .replace(/[^a-zа-я0-9]+/gi, " ")
        .trim();
    const hotelName = normalizeName(hotel);
    const galleryImages = [
      ...document.querySelectorAll(
        'img[src*="files.anextour.ru/hotel/hotels/"], img[currentSrc*="files.anextour.ru/hotel/hotels/"], img[data-src*="files.anextour.ru/hotel/hotels/"]'
      )
    ];
    const scoreImage = (img) => {
      const alt = normalizeName(img.getAttribute("alt") || "");
      const src = String(img.currentSrc || img.getAttribute("src") || img.getAttribute("data-src") || "").toLowerCase();
      let score = 0;
      if (alt && hotelName && (alt.includes(hotelName) || hotelName.includes(alt))) score += 100;
      if (src.includes("files.anextour.ru/hotel/hotels/")) score += 30;
      if (visible(img)) score += 10;
      if ((img.naturalWidth || img.width) > 150 && (img.naturalHeight || img.height) > 100) score += 5;
      if (/map|logo|banner|icon|avatar|placeholder/i.test(alt + " " + src)) score -= 100;
      return score;
    };
    const sortedGallery = galleryImages
      .map((img) => ({ img, score: scoreImage(img) }))
      .filter((item) => item.score >= 30)
      .sort((a, b) => b.score - a.score);
    const imageNode =
      sortedGallery[0]?.img ||
      [...document.querySelectorAll("img[alt]")]
        .filter(
          (img) =>
            visible(img) &&
            String(img.getAttribute("src") || img.getAttribute("data-src") || "")
              .toLowerCase()
              .includes("/hotel/hotels/")
        )
        .sort((a, b) => scoreImage(b) - scoreImage(a))[0];
    let image = imageNode?.currentSrc || imageNode?.getAttribute("src") || imageNode?.getAttribute("data-src") || "";
    try {
      if (image) {
        const u = new URL(image, location.href);
        if (/^https?:$/.test(u.protocol)) {
          u.protocol = "https:";
          image = u.href;
        } else image = "";
      }
    } catch {
      image = "";
    }
    return { hotel, description, location: locationText, image };
  }
  function offerRootFor(button) {
    // On AnexTour the no-flight result cards expose this analytics label directly
    // on the card wrapper; use it to keep each price tied to its own offer.
    const explicit = button.closest('[gtm-label="room-card-item-offer"], [data-gtm-label="room-card-item-offer"]');
    if (explicit) return explicit;
    let node = button;
    for (let i = 0; i < 10 && node && node !== document.body; i++, node = node.parentElement) {
      const buttons = node.querySelectorAll(
        'button[data-testid="room-card-item-offer-button"], button[class*="button-text-purple"], button[gtm-label*="room-card-item-offer"]'
      );
      const t = text(node);
      if (
        buttons.length === 1 &&
        /(?:Дата поездки|Даты проживания)/i.test(t) &&
        /Ночей/i.test(t) &&
        /Комната/i.test(t) &&
        /Питание/i.test(t)
      )
        return node;
    }
    return button.parentElement?.parentElement || button.parentElement || button;
  }
  function fieldValue(root, label) {
    const nodes = [...root.querySelectorAll("div,span,p")].filter(
      (el) =>
        el.children.length < 3 &&
        norm(
          el.childNodes.length
            ? [...el.childNodes]
                .filter((n) => n.nodeType === 3)
                .map((n) => n.textContent)
                .join(" ")
            : text(el)
        ) === label
    );
    for (const node of nodes) {
      const parent = node.parentElement;
      if (!parent) continue;
      const siblings = [...parent.children];
      const value = siblings.find((el) => el !== node && text(el));
      if (value) return text(value);
    }
    const match = [...root.querySelectorAll("div,span,p")].find((el) => text(el) === label);
    if (match?.parentElement) {
      const value = [...match.parentElement.children].find((el) => el !== match && text(el));
      if (value) return text(value);
    }
    return "";
  }
  function tariffData(root) {
    const candidates = [...root.querySelectorAll("span,div")]
      .filter((el) => el.children.length === 0 && visible(el))
      .map(text)
      .filter((s) =>
        /^(регулярный|charter|gds\s*standard|gds\s*standart|anex\s*light|anex\s*standard|эконом|регулярный)$/i.test(s)
      );
    const unique = [...new Set(candidates)];
    return unique.join(" / ");
  }
  function departureCity() {
    // Read the selected departure city from Anex's departure selector.
    // Empty values and selector placeholders must not be treated as a real city.
    const inputs = [
      ...document.querySelectorAll(
        'input[id*="TOWNFROM" i], input[name*="TOWNFROM" i], input[data-testid*="TOWNFROM" i]'
      )
    ];
    const ranked = inputs
      .map((el) => ({
        el,
        value: norm(el.value || el.getAttribute("value") || el.getAttribute("aria-label") || ""),
        score: (/select-id-TOWNFROM/i.test(el.id) ? 100 : 0) + (visible(el) ? 20 : 0) + (el.type !== "hidden" ? 5 : 0)
      }))
      .filter((item) => item.value)
      .sort((a, b) => b.score - a.score);
    const raw = ranked[0]?.value || "";
    const city = raw.replace(/^город\s+вылета\s*[:—-]?\s*/i, "").trim();
    if (
      !city ||
      /^(?:город вылета|выберите(?: город)?|укажите(?: город)?|откуда|не выбрано|без перел[её]та|без авиа(?:перел[её]та)?)$/i.test(
        city
      )
    ) {
      return "";
    }
    return city;
  }
  function offerData(button) {
    const root = offerRootFor(button);
    const hotel = hotelData();
    const guests = guestData();
    const tripText = (() => {
      const candidates = [...root.querySelectorAll("div,span,p")]
        .filter((el) => el.children.length === 0 && visible(el))
        .map(text)
        .filter((value) => /\b\d{1,2}\s*ноч(?:ь|и|ей)\s+с\s+\d{1,2}\s+[а-яё]+/i.test(value));
      if (candidates.length) return candidates[0];
      const label = [...root.querySelectorAll("div,span,p")].find((el) => text(el) === "Дата поездки");
      let node = label;
      for (let i = 0; i < 4 && node; i++, node = node.parentElement) {
        const value = [...(node?.querySelectorAll?.("div,span,p") || [])]
          .filter((el) => el.children.length === 0 && visible(el))
          .map(text)
          .find((value) => /\b\d{1,2}\s*ноч(?:ь|и|ей)\s+с\s+\d{1,2}\s+[а-яё]+/i.test(value));
        if (value) return value;
      }
      return fieldValue(root, "Дата поездки") || fieldValue(root, "Даты проживания");
    })();
    const nightsText = fieldValue(root, "Ночей");
    const room = fieldValue(root, "Комната") || text(root.querySelector("h3[class*='cursor-pointer']"));
    const meal = fieldValue(root, "Питание");
    const nightsMatch = (tripText + " " + nightsText).match(/(\d{1,2})\s*ноч/i);
    const nights = nightsMatch?.[1] || "";
    const date = parseDate(tripText) || parseDate(nightsText);
    const endDate = date && nights ? addDays(date, Number(nights)) : "";
    const price = cleanPrice(text(button));
    const tariff = tariffData(root);
    // A selected departure city means a package with flight; an empty field means without flight.
    const city = departureCity();
    const flightIncluded = city ? "С перелётом" : "Без перелёта";
    const offer = {
      source: "Anex Tour",
      sourceUrl: location.href,
      hotel: hotel.hotel || "Отель",
      location: hotel.location,
      description: hotel.description,
      descriptionLink: "",
      adults: guests.adults,
      children: guests.children,
      childAges: guests.childAges,
      date,
      endDate,
      nights,
      room,
      meal,
      tariff,
      cancellation: "",
      price,
      currency: currencyFromText(price),
      departureCity: city,
      flightIncluded,
      comment: "",
      image: hotel.image,
      sourceImage: hotel.image,
      customImage: "",
      offerText: text(root).slice(0, 3000),
      createdAt: new Date().toISOString()
    };
    offer.fingerprint = [
      "anextour",
      location.href,
      offer.hotel,
      offer.date,
      offer.endDate,
      offer.adults,
      offer.children,
      offer.room,
      offer.meal,
      offer.tariff,
      offer.price
    ].join("|");
    return offer;
  }
  function bindButton(button) {
    if (!button || button.dataset.tspAnextourBound) return;
    const root = offerRootFor(button);
    if (root.querySelector(":scope > .tsp-anextour-button")) {
      button.dataset.tspAnextourBound = "1";
      return;
    }
    button.dataset.tspAnextourBound = "1";
    const add = document.createElement("button");
    add.type = "button";
    add.className = BUTTON_CLASS;
    add.textContent = "＋ В подборку";
    add.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      TourBoard.busy(add);
      try {
        const offer = offerData(button);
        if (!offer.price) throw new Error("Не удалось определить цену выбранного предложения.");
        if (!offer.room) throw new Error("Не удалось определить категорию номера выбранного предложения.");
        await TourBoard.saveOffer(offer, { parser: "anextour" });
        TourBoard.done(add);
      } catch (error) {
        TourBoard.failed(add, error, "anextour");
      }
    });
    TourBoard.track(add, () => offerData(button).fingerprint);
    const priceColumn = button.closest('div[class*="lg:w-1/4"]');
    if (priceColumn?.parentElement) {
      priceColumn.parentElement.insertBefore(add, priceColumn);
    } else {
      button.insertAdjacentElement("beforebegin", add);
    }
  }

  // Кабинет агента agent.anextour.ru: результаты поиска — список строк (дата, ночи, перелёт,
  // отель, питание, номер, размещение, цена). Фото и описания отеля в строке нет.
  const AGENT_PRICE_RE = /^\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?\s*(?:₽|руб\.?|\$|€|₸)$/i;
  const firstText = (root, selector) => {
    const nodes = [...root.querySelectorAll(selector)].filter((el) => text(el));
    return text(nodes.find(visible) || nodes[0]);
  };
  function agentRowFor(button) {
    let node = button.parentElement;
    for (let i = 0; i < 10 && node && node !== document.body; i++, node = node.parentElement) {
      if (node.querySelectorAll("a[data-hotelinc]").length > 1) return null;
      if (node.matches("li") && node.querySelector("a[data-hotelinc]")) return node;
    }
    return null;
  }
  function agentHotel(row) {
    const link = row.querySelector("a[data-hotelinc]");
    if (!link) return "";
    const name = norm(
      [...link.childNodes]
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent)
        .join(" ")
    );
    const stars = text(link).match(/(\d(?:[.,]\d)?)\s*\*/);
    return stars ? name + " " + Math.round(Number(stars[1].replace(",", "."))) + "*" : name;
  }
  function agentNights(row) {
    const label = [...row.querySelectorAll("span")].find((el) => /^ноч(?:ь|и|ей)$/i.test(text(el)));
    const value = text(label?.previousElementSibling).match(/^\d{1,2}$/)?.[0];
    if (value) return value;
    try {
      const href = row.querySelector("a[data-hotelinc]")?.href;
      return new URL(href, location.href).searchParams.get("NIGHTS") || "";
    } catch {
      return "";
    }
  }
  function rowText(row) {
    // Текст строки без нашей кнопки: её надпись меняется («Добавляем…», «✓ В подборке»).
    const parts = [];
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = norm(node.textContent);
      if (value && !node.parentElement?.closest(".tsp-add-button") && visible(node.parentElement)) parts.push(value);
    }
    return parts.join(" ");
  }
  function agentOfferData(button) {
    const row = agentRowFor(button);
    if (!row) throw new Error("Не удалось найти строку выбранного тура.");
    const guests = guestData();
    const hotel = agentHotel(row);
    const region = text(row.querySelector("a[data-hotelinc]")?.parentElement?.querySelector(":scope > span"));
    const country = norm(document.querySelector('input[id*="STATEINC"]')?.value || "");
    const dateText = [...row.querySelectorAll("span")]
      .map(text)
      .find((value) => /^\d{1,2}\s+[а-яё]+\s+\d{4}$/i.test(value));
    const date = parseDate(dateText || "");
    const nights = agentNights(row);
    const endDate = date && nights ? addDays(date, Number(nights)) : "";
    const meal = firstText(row, 'div.break-words[class*="max-lines-4"]');
    const room = firstText(row, 'div[class*="max-lines-3"]');
    const placement = firstText(row, 'div.text-carbon[class*="flex-shrink-0"]');
    const route = firstText(row, 'a[href*="TAB_ACTIVE=package_composition"]');
    const tariff = text(
      [...row.querySelectorAll("a[data-ptype]")].find((a) => !/TAB_ACTIVE=/i.test(a.getAttribute("href") || ""))
    );
    const price = cleanPrice(text(button));
    const city = departureCity();
    const offer = {
      source: "Anex Tour",
      sourceUrl: location.href,
      hotel: hotel || "Отель",
      location: [region, country].filter(Boolean).join(", "),
      description: "",
      descriptionLink: "",
      adults: guests.adults,
      children: guests.children,
      childAges: guests.childAges,
      date,
      endDate,
      nights,
      room,
      meal,
      tariff,
      cancellation: "",
      price,
      currency: currencyFromText(price),
      departureCity: city,
      flightIncluded: route || city ? "С перелётом" : "Без перелёта",
      comment: "",
      image: "",
      sourceImage: "",
      customImage: "",
      offerText: [rowText(row), placement && "Размещение: " + placement].filter(Boolean).join(" ").slice(0, 3000),
      createdAt: new Date().toISOString()
    };
    offer.fingerprint = [
      "anextour-agent",
      hotel,
      date,
      nights,
      guests.adults,
      guests.children,
      room,
      meal,
      tariff,
      price
    ].join("|");
    return offer;
  }
  function bindAgentButton(button) {
    if (button.dataset.tspAnextourBound) return;
    button.dataset.tspAnextourBound = "1";
    const add = document.createElement("button");
    add.type = "button";
    add.className = BUTTON_CLASS + " tsp-anextour-agent-button";
    add.textContent = "＋ В подборку";
    add.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      TourBoard.busy(add);
      try {
        const offer = agentOfferData(button);
        if (!offer.price) throw new Error("Не удалось определить цену выбранного тура.");
        if (!offer.date) throw new Error("Не удалось определить дату выбранного тура.");
        await TourBoard.saveOffer(offer, { parser: "anextour-agent" });
        TourBoard.done(add);
      } catch (error) {
        TourBoard.failed(add, error, "anextour-agent");
      }
    });
    TourBoard.track(add, () => agentOfferData(button).fingerprint);
    // Рядом с ценой места нет: кнопка выдавливает цену за край карточки. Ставим её
    // в верхнюю строку карточки (СПО, рейтинг, отзывы), справа, где строка пустая.
    const body = button.parentElement?.parentElement;
    const header = body?.previousElementSibling;
    if (header) {
      header.appendChild(add);
    } else {
      button.insertAdjacentElement("beforebegin", add);
    }
  }
  function scanAgent() {
    for (const button of document.querySelectorAll("li button")) {
      if (button.dataset.tspAnextourBound || button.classList.contains("tsp-add-button")) continue;
      if (!AGENT_PRICE_RE.test(text(button)) || !agentRowFor(button)) continue;
      bindAgentButton(button);
    }
  }
  function scan() {
    if (/^agent\./i.test(location.hostname)) scanAgent();
    const candidates = new Set([
      ...document.querySelectorAll('button[data-testid="room-card-item-offer-button"]'),
      ...document.querySelectorAll('button[class*="button-text-purple"]'),
      ...document.querySelectorAll("button[data-rac-id]")
    ]);
    candidates.forEach((button) => {
      const buttonText = text(button);
      if (!visible(button) || !cleanPrice(buttonText) || /^от\s*/i.test(buttonText)) return;
      const root = offerRootFor(button);
      const rootText = text(root);
      if (
        /(?:Дата поездки|Даты проживания)/i.test(rootText) &&
        /Ночей/i.test(rootText) &&
        /Комната/i.test(rootText) &&
        /Питание/i.test(rootText)
      )
        bindButton(button);
    });
  }
  let timer;
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(scan, 350);
  });
  scan();
  observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
})();
