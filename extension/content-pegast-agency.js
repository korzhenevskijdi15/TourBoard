(() => {
  "use strict";
  // Кабинет агента Pegas Touristik (agency.pegast.ru): выдача поиска туров — строки
  // .package-search-result-item (дата, тур, ночи, отель, номер, питание, перелёт, цена).
  // Туристы, город вылета и страна берутся из формы поиска над выдачей.
  const { norm, text, ageUnit } = TourBoard.dom;
  const currencyFromText = TourBoard.currencyCode;
  if (!/^agency\.pegast\.ru$/i.test(location.hostname)) return;
  if (document.documentElement.dataset.tourboardPegastAgencyLoaded) return;
  document.documentElement.dataset.tourboardPegastAgencyLoaded = "1";

  const BUTTON_CLASS = "tsp-add-button tsp-pegast-agency-button";
  const ITEM = ".package-search-result-item";

  const cleanPrice = (value) => {
    const m = norm(value).match(/\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?\s*(?:₽|руб\.?|\$|€|₸)/i);
    return m ? m[0].replace(/\s+/g, " ").trim() : "";
  };
  // «08.05.27, Сб» → «08.05.2027».
  function parseDate(value) {
    const m = norm(value).match(/(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})(?!\d)/);
    if (!m) return "";
    const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return m[1].padStart(2, "0") + "." + m[2].padStart(2, "0") + "." + year;
  }
  function addDays(date, days) {
    if (!date || !days) return "";
    const [d, m, y] = date.split(".").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return (
      [dt.getUTCDate(), dt.getUTCMonth() + 1].map((n) => String(n).padStart(2, "0")).join(".") +
      "." +
      dt.getUTCFullYear()
    );
  }
  // Значения полей формы поиска по подписи («Город вылета», «Взрослых», «Возраст ребенка»…).
  function formValues(label) {
    return [...document.querySelectorAll(".control-header")]
      .filter((header) => label.test(text(header)))
      .map((header) =>
        // У города вылета и страны общий контейнер: берём первое значение после подписи.
        text(
          [...(header.parentElement?.querySelectorAll(".single-select__selected-item") || [])].find(
            (el) => header.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING
          )
        )
      )
      .filter(Boolean);
  }
  function guests() {
    const adults = formValues(/^Взрослых$/i)[0] || "";
    const children = formValues(/^Детей$/i)[0] || "0";
    // Одно поле на каждого ребёнка; при двух и больше подпись «Возраста детей», поэтому
    // читаем все поля блока возрастов, а подпись — только запасной путь.
    const ageFields = [
      ...document.querySelectorAll(".package-search-accommodation__children .single-select__selected-item")
    ].map(text);
    const ages = (ageFields.length ? ageFields : formValues(/^Возраст/i))
      .slice(0, Number(children) || 0)
      .filter((v) => /^\d{1,2}$/.test(v))
      .map((v) => v + " " + ageUnit(Number(v)));
    return { adults, children: String(Number(children) || 0), childAges: ages };
  }
  // Текст строки без нашей кнопки: её надпись меняется («Добавляем…», «✓ В подборке»).
  function rowText(item) {
    const parts = [];
    const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = norm(node.textContent);
      if (value && !node.parentElement?.closest(".tsp-add-button")) parts.push(value);
    }
    return parts.join(" ");
  }
  function offerData(button) {
    const item = button.closest(ITEM);
    if (!item) throw new Error("Не удалось найти строку выбранного тура.");
    const pick = (selector) => text(item.querySelector(selector));
    const hotelName = pick(".col-hotel-category a[href*='/Hotel/'], .col-hotel-category a");
    if (!hotelName) throw new Error("Не удалось определить отель в выбранном туре.");
    const stars = [...item.querySelectorAll(".col-hotel-category div")]
      .map(text)
      .find((v) => /^\d(?:[.,]\d)?\s*\*$/.test(v));
    const hotel = stars ? hotelName + " " + stars.replace(/\s+/g, "") : hotelName;
    const region = pick(".col-hotel__location");
    const country = formValues(/^Страна отдыха$/i)[0] || "";
    const date = parseDate(pick(".package-search-result-item__col_time .departure"));
    const nights = (pick(".col-tour-duration__duration").match(/\d{1,2}/) || [""])[0];
    const room = pick(".col-room-and-meal__room");
    const placement = pick(".col-room-and-meal__acc");
    const meal = pick(".col-room-and-meal__meal");
    const tariff = pick(".package-search-result-item__package-spo-name");
    const route = pick(".package-search-result-item__package");
    const transfer = pick(".package-search-result-item__transfer-name");
    const price = cleanPrice(text(button));
    const city = formValues(/^Город вылета$/i)[0] || (route.match(/\(([^)]+)\)/) || [])[1] || "";
    const g = guests();
    const offer = {
      source: "Pegas Touristik",
      sourceUrl: location.href,
      hotel,
      location: [region, country].filter(Boolean).join(", "),
      description: "",
      descriptionLink: "",
      adults: g.adults,
      children: g.children,
      childAges: g.childAges,
      date,
      endDate: addDays(date, Number(nights)),
      nights,
      room,
      meal,
      tariff,
      cancellation: "",
      price,
      currency: currencyFromText(price),
      departureCity: city,
      flightIncluded: route || /перел[её]т/i.test(text(item)) ? "С перелётом" : "Без перелёта",
      comment: "",
      image: "",
      sourceImage: "",
      customImage: "",
      offerText: [rowText(item), placement && "Размещение: " + placement, transfer && "Трансфер: " + transfer]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 3000),
      createdAt: new Date().toISOString()
    };
    offer.fingerprint = [
      "pegast-agency",
      hotel,
      date,
      nights,
      g.adults,
      g.children,
      room,
      placement,
      meal,
      tariff,
      price
    ].join("|");
    return offer;
  }
  function bind(button) {
    if (button.dataset.tspPegastAgencyBound) return;
    const item = button.closest(ITEM);
    if (!item || item.querySelector(".tsp-pegast-agency-button")) return;
    button.dataset.tspPegastAgencyBound = "1";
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
        if (!offer.price) throw new Error("Не удалось определить цену выбранного тура.");
        if (!offer.date) throw new Error("Не удалось определить дату выбранного тура.");
        await TourBoard.saveOffer(offer, { parser: "pegast-agency" });
        TourBoard.done(add);
      } catch (error) {
        TourBoard.failed(add, error, "pegast-agency");
      }
    });
    TourBoard.track(add, () => offerData(button).fingerprint);
    // Под номером и питанием есть свободное место — там кнопка не сдвигает цену и перелёт.
    const column = item.querySelector(".col-room-and-meal");
    if (column) column.appendChild(add);
    else button.insertAdjacentElement("beforebegin", add);
  }
  function scan() {
    document.querySelectorAll(ITEM + " .price-button").forEach((button) => {
      if (cleanPrice(text(button))) bind(button);
    });
  }
  let timer;
  new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(scan, 350);
  }).observe(document.documentElement, { childList: true, subtree: true });
  scan();
})();
