(() => {
  "use strict";
  if (!/(^|\.)ostrovok\.ru$/i.test(location.hostname)) return;
  if (document.documentElement.dataset.tourboardOstrovokLoaded) return;
  document.documentElement.dataset.tourboardOstrovokLoaded = "1";
  const BUTTON_CLASS = "tsp-add-button tsp-ostrovok-button";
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
  const currencyFromText = (value) => {
    const s = String(value || "").toLowerCase();
    if (/₽|руб|\brub\b/i.test(s)) return "RUB";
    if (/\$|\busd\b|доллар/i.test(s)) return "USD";
    if (/€|\beur\b|евро/i.test(s)) return "EUR";
    if (/₸|\bkzt\b|тенге/i.test(s)) return "KZT";
    if (/₺|\btry\b|лир/i.test(s)) return "TRY";
    if (/₾|\bgel\b|лари/i.test(s)) return "GEL";
    if (/د\.إ|\baed\b|дирхам/i.test(s)) return "AED";
    return "";
  };
  const cleanDate = (value) => {
    const m = String(value || "").match(/\b(\d{2}\.\d{2}\.\d{4})\b/);
    return m ? m[1] : "";
  };
  function dateData() {
    const params = new URL(location.href).searchParams,
      range = params.get("dates") || "",
      parts = range.split(/[-–—]/).map((x) => x.trim());
    let date = cleanDate(parts[0]),
      endDate = cleanDate(parts[1]);
    const dateButtons = [...document.querySelectorAll("[class*='Dates_date'], [class*='Dates_dateAndTime']")].filter(
      visible
    );
    if (!date && dateButtons.length) date = cleanDate(text(dateButtons[0]));
    if (!endDate && dateButtons.length > 1) endDate = cleanDate(text(dateButtons[1]));
    let nights = "";
    if (date && endDate) {
      const parse = (s) => {
        const [d, m, y] = s.split(".").map(Number);
        return Date.UTC(y, m - 1, d);
      };
      const days = Math.round((parse(endDate) - parse(date)) / 86400000);
      if (days > 0 && days < 100) nights = String(days);
    }
    if (!nights) {
      const summary = [...document.querySelectorAll("[class*='Header_description']")].map(text).join(" ");
      nights = summary.match(/на\s+(\d+)\s+ноч/i)?.[1] || "";
    }
    return { date, endDate, nights };
  }
  function guestData() {
    const params = new URL(location.href).searchParams;
    const summaries = [
      ...document.querySelectorAll("[class*='Header_description'], [class*='Guests'], [class*='guest']")
    ]
      .filter(visible)
      .map(text)
      .filter(Boolean);
    const summary = summaries.find((s) => /взросл|реб[её]н|детей/i.test(s)) || "";
    const adults = summary.match(/(\d+)\s*взросл/i)?.[1] || (params.get("guests") || "").match(/^(\d+)/)?.[1] || "";
    const children = summary.match(/(\d+)\s*(?:реб[её]н|дет)/i)?.[1] || "";
    const childAges = [...summary.matchAll(/(?:реб[её]нок\s*)?\((\d+)\s*(лет|года?|год|месяц(?:а|ев)?)\)/gi)].map(
      (m) => m[1] + " " + m[2].toLowerCase()
    );
    const encoded = (params.get("guests") || "").match(/^(\d+)(?:and(.+))?$/i);
    const urlAges = encoded?.[2] ? encoded[2].split(/[;,._-]/).filter((x) => /^\d+$/.test(x)) : [];
    const ages = childAges.length
      ? childAges
      : urlAges.map((age) => {
          const n = Number(age),
            last2 = n % 100,
            last = n % 10;
          const unit =
            last === 1 && last2 !== 11
              ? "год"
              : last >= 2 && last <= 4 && !(last2 >= 12 && last2 <= 14)
                ? "года"
                : "лет";
          return n + " " + unit;
        });
    return { adults, children: children || (ages.length ? String(ages.length) : ""), childAges: ages };
  }
  function hotelData() {
    const hotel =
      text(document.querySelector("h1[class*='DesktopHeader_name'], h1[class*='Header_name'], h1")) ||
      document.title.replace(/\s*[|—-]\s*Островок!?$/i, "").trim();
    const locationText = text(document.querySelector("[class*='DesktopHeader_address'], [class*='Header_address']"));
    const description = text(
      document.querySelector(
        "#hotel-description-text, [id*='hotel-description-text'], [class*='About_descriptionText']"
      )
    );
    const imageNode = document.querySelector(
      "[class*='DesktopHeader'] img[src], [class*='Gallery'] img[src], meta[property='og:image']"
    );
    let image = imageNode?.getAttribute("content") || imageNode?.currentSrc || imageNode?.src || "";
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
    return { hotel, location: locationText, description, image };
  }
  function bookingButtons() {
    return [...document.querySelectorAll("button, a, [role='button']")].filter(
      (el) => visible(el) && /^забронировать(?:\s|$)/i.test(text(el)) && !el.closest(".tsp-ostrovok-button")
    );
  }
  function roomGroupFor(button) {
    return (
      button.closest("[class*='RoomGroup_wrapper']") || button.closest("[class*='RoomGroup']") || button.parentElement
    );
  }
  function rateCells(group) {
    return [...group.querySelectorAll("[class*='Rates_row']")]
      .map((row) =>
        [...row.querySelectorAll("[class*='Rates_cell']")].filter(
          (cell) => !cell.matches("[class*='Rates_cell_label']")
        )
      )
      .filter((cells) => cells.length);
  }
  function columnFor(button, group) {
    const buttons = [...group.querySelectorAll("button, a, [role='button']")].filter(
      (el) => visible(el) && /^забронировать(?:\s|$)/i.test(text(el))
    );
    const index = Math.max(0, buttons.indexOf(button)),
      rows = rateCells(group),
      texts = rows.map((cells) => text(cells[index])).filter(Boolean);
    const priceCell = rows.flat().find((cell) => cell.contains(button)) || null;
    return { index, rows, texts, priceCell };
  }
  function priceFrom(value) {
    const match = norm(value).match(
      /(?:\d[\d\s\u00a0\u202f]*)(?:[.,]\d{1,2})?\s*(?:₽|руб(?:лей|ля|ль)?\.?|р\.|\$|€|₸|₺|₾|֏|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH)/i
    );
    return match ? match[0].replace(/\s+/g, " ").trim() : "";
  }
  function fieldByPattern(lines, pattern) {
    return lines.find((line) => pattern.test(line)) || "";
  }
  function offerData(button) {
    const group = roomGroupFor(button),
      col = columnFor(button, group),
      rateText = col.texts.join("\n"),
      localText = text(button.parentElement),
      combined = [rateText, localText].filter(Boolean).join("\n");
    const hotel = hotelData(),
      dates = dateData(),
      guests = guestData();
    const room =
      text(group.querySelector("[class*='RoomGroup_name']")) ||
      text(group.querySelector("[class*='RoomGroup_nameWrapper']"));
    const lines = combined.split("\n").map(norm).filter(Boolean);
    const meal = fieldByPattern(
      lines,
      /завтрак|обед|ужин|питани|без питания|всё включено|все включено|полупансион|полный пансион|all inclusive|breakfast|без завтрака/i
    );
    const cancellation = fieldByPattern(lines, /отмен|возврат|невозвращ|без штраф|штраф|бесплатн.*отмен/i);
    const payment = fieldByPattern(lines, /оплата сейчас|оплата на месте|предоплат|оплатить при заезд|оплата картой/i);
    const tariff = ""; // Поле «Тариф» на Островке оставляем пустым.
    const priceNode = col.priceCell?.querySelector("[class*='Price_baseAmount'], [class*='Price_amount']");
    const price = priceFrom(text(priceNode) || rateText || localText);
    const offer = {
      source: "Островок!",
      sourceUrl: location.href,
      hotel: hotel.hotel || "Отель",
      location: hotel.location,
      description: hotel.description,
      descriptionLink: "",
      adults: guests.adults,
      children: guests.children,
      childAges: guests.childAges,
      date: dates.date,
      endDate: dates.endDate,
      nights: dates.nights,
      room,
      meal,
      tariff,
      cancellation,
      price,
      currency: currencyFromText(price),
      departureCity: "",
      flightIncluded: "",
      comment: "",
      image: hotel.image,
      sourceImage: hotel.image,
      customImage: "",
      offerText: combined.slice(0, 2400),
      createdAt: new Date().toISOString()
    };
    offer.fingerprint = [
      "ostrovok",
      location.href,
      offer.hotel,
      offer.date,
      offer.endDate,
      offer.room,
      offer.meal,
      offer.tariff,
      offer.price,
      col.index
    ].join("|");
    return offer;
  }
  function bindButton(button) {
    if (
      !button ||
      button.dataset.tspOstrovokBound ||
      button.parentElement?.querySelector(":scope > .tsp-ostrovok-button")
    )
      return;
    button.dataset.tspOstrovokBound = "1";
    const add = document.createElement("button");
    add.type = "button";
    add.className = BUTTON_CLASS;
    add.textContent = "＋ В подборку";
    add.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      add.disabled = true;
      add.textContent = "Добавляем…";
      try {
        const offer = offerData(button);
        if (!offer.price)
          throw new Error("Не удалось определить цену выбранного тарифа. Обновите страницу и попробуйте ещё раз.");
        if (!globalThis.chrome?.storage?.local)
          throw new Error("Chrome Storage API недоступен. Перезагрузите расширение и страницу.");
        const { offers = [] } = await chrome.storage.local.get({ offers: [] });
        if (!offers.some((item) => item.fingerprint === offer.fingerprint)) {
          offers.push(offer);
          await chrome.storage.local.set({ offers });
        }
        add.textContent = "✓ Добавлено";
        add.classList.add("is-added");
      } catch (error) {
        console.error("[TourBoard] Ostrovok save failed", error);
        add.textContent = "Ошибка сохранения";
        add.title = String(error?.message || error);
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
    button.insertAdjacentElement("afterend", add);
  }
  function scan() {
    bookingButtons().forEach(bindButton);
  }
  let timer;
  const observer = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(scan, 400);
  });
  scan();
  observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
})();
