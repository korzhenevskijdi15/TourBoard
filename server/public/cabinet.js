(async () => {
  const authResponse = await fetch("/api/auth/me");
  if (!authResponse.ok) {
    location.replace("/login");
    return;
  }
  const authData = await authResponse.json(),
    currentUser = authData.user,
    subscriptionAccess = authData.access || null;
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) return;
    try {
      const response = await fetch("/api/auth/me", { cache: "no-store" });
      if (response.ok && (await response.json()).user.role !== currentUser.role) location.reload();
    } catch {}
  });
  const $ = (id) => document.getElementById(id);
  if (currentUser.role === "admin" && subscriptionAccess?.organizationId) {
    const info = $("organizationSubscriptionInfo");
    if (info) {
      const date = (value) =>
        value
          ? new Date(value).toLocaleString("ru-RU", { timeZone: subscriptionAccess.timeZone || "Europe/Moscow" })
          : "";
      info.hidden = false;
      const accessLabel =
        subscriptionAccess.accessType === "free"
          ? "Бесплатный доступ"
          : subscriptionAccess.accessType === "trial"
            ? "Пробный период"
            : "Оплаченный доступ";
      info.textContent =
        accessLabel +
        " · Тариф «" +
        (subscriptionAccess.tariffName || "Не назначен") +
        "» · " +
        (subscriptionAccess.status === "suspended"
          ? "Доступ приостановлен"
          : subscriptionAccess.status === "grace"
            ? "Льготный период до " + date(subscriptionAccess.graceEndsAt)
            : subscriptionAccess.expiresAt
              ? "Действует до " + date(subscriptionAccess.expiresAt)
              : "без указанного срока окончания");
      if (subscriptionAccess.status === "grace") info.classList.add("is-grace");
      if (subscriptionAccess.status === "suspended") info.classList.add("is-suspended");
    }
  }
  let collectionData = [],
    archivedCollectionData = [],
    clientData = [];
  const badge = $("currentUserBadge");
  if (badge) {
    badge.replaceChildren();
    const roleLine = document.createElement("span"),
      nameLine = document.createElement("strong");
    roleLine.textContent =
      currentUser.role === "creator" ? "Создатель" : currentUser.role === "admin" ? "Администратор" : "Менеджер";
    nameLine.textContent = currentUser.name || currentUser.username;
    badge.append(roleLine, nameLine);
    badge.classList.add("role-user-badge");
  }

  if (subscriptionAccess?.restricted) {
    document.body.classList.add("subscription-readonly");
    const notice = $("subscriptionAccessNotice");
    if (notice) {
      notice.hidden = false;
      const expiry = subscriptionAccess.expiresAt
        ? new Date(subscriptionAccess.expiresAt).toLocaleDateString("ru-RU", {
            timeZone: subscriptionAccess.timeZone || "Europe/Moscow"
          })
        : "";
      const strong = document.createElement("strong");
      strong.textContent =
        subscriptionAccess.accessType === "free"
          ? "Срок бесплатного доступа истёк."
          : subscriptionAccess.accessType === "trial"
            ? "Пробный период завершился."
            : "Срок оплаченного доступа истёк.";
      notice.append(
        strong,
        document.createTextNode(
          " Кабинет работает в режиме просмотра. Создание и изменение данных временно недоступно. Для продления обратитесь к Создателю TourBoard." +
            (expiry ? " Дата окончания: " + expiry + "." : "")
        )
      );
    }
    document
      .querySelectorAll(
        "main form input, main form textarea, main form select, main form button[type=submit], #editor input, #editor textarea, #editor select"
      )
      .forEach((control) => {
        control.disabled = true;
      });
  }
  $("logoutButton").addEventListener("click", async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    location.replace("/login");
  });
  $("cabinetTabs").classList.toggle("stretch-role-tabs", ["admin", "manager"].includes(currentUser.role));
  if (currentUser.role === "admin") {
    $("adminTariffTab").hidden = false;
    $("adminTariffTab").style.display = "";
    // Каждый раздел настроек администратора открывается отдельно; «Настройки CRM» появятся, если CRM доступна.
    $("adminSettingsTab").hidden = true;
    $("adminSettingsTab").style.display = "none";
    $("managerSettingsTab").hidden = false;
    $("managerSettingsTab").style.display = "";
    $("clientsTab").hidden = false;
    $("clientsTab").style.display = "";
    $("organizationTab").hidden = false;
    $("organizationTab").style.display = "";
    $("managersTab").hidden = false;
    $("managersTab").style.display = "";
    $("organizationsTab").hidden = true;
    $("organizationsTab").style.display = "none";
    $("creatorOrdersTab").hidden = true;
    $("creatorOrdersTab").style.display = "none";
    $("tariffsTab").hidden = true;
    $("tariffsTab").style.display = "none";
    $("tariffsPanel").hidden = true;
    $("tariffsPanel").style.display = "none";
    $("databaseControlTab").hidden = true;
    $("databaseControlTab").style.display = "none";
    $("databaseControlPanel").hidden = true;
    $("databaseControlPanel").style.display = "none";
    $("userCreationTab").hidden = true;
    $("userCreationTab").style.display = "none";
    $("userCreationPanel").hidden = true;
    $("userCreationPanel").style.display = "none";
    $("creatorEventsTab").hidden = true;
    $("creatorEventsTab").style.display = "none";
    $("creatorEventsPanel").hidden = true;
    $("creatorEventsPanel").style.display = "none";
    $("parserReportsTab").hidden = true;
    $("parserReportsTab").style.display = "none";
    $("parserReportsPanel").hidden = true;
    $("parserReportsPanel").style.display = "none";
  } else if (currentUser.role === "creator") {
    ["adminTariffTab", "adminSettingsTab"].forEach((id) => {
      $(id).hidden = true;
      $(id).style.display = "none";
    });
    ["collectionsTab", "clientsTab", "organizationTab", "managersTab"].forEach((id) => {
      $(id).hidden = true;
      $(id).style.display = "none";
    });
    ["collectionsPanel", "organizationSettings", "managersPanel", "clientsPanel"].forEach((id) => {
      $(id).hidden = true;
      $(id).style.display = "none";
    });
    $("organizationsTab").hidden = false;
    $("organizationsTab").style.display = "";
    $("creatorIntegrationsTab").hidden = false;
    $("tariffsTab").hidden = false;
    $("tariffsTab").style.display = "";
    $("creatorEventsTab").hidden = false;
    $("creatorEventsTab").style.display = "";
    $("parserReportsTab").hidden = false;
    $("parserReportsTab").style.display = "";
    $("databaseControlTab").hidden = false;
    $("databaseControlTab").style.display = "";
    $("userCreationTab").hidden = false;
    $("userCreationTab").style.display = "";
    $("creatorOrdersTab").hidden = false;
    $("creatorOrdersTab").style.display = "";
    loadTariffs();
    $("platformMenu").append(
      $("organizationsTab"),
      $("creatorOrdersTab"),
      $("tariffsTab"),
      $("creatorIntegrationsTab"),
      $("creatorEventsTab"),
      $("parserReportsTab"),
      $("databaseControlTab"),
      $("userCreationTab")
    );
    $("platformMenuWrap").hidden = false;
    document.body.classList.add("tb10-creator-nav");
    $("headerNewCollection").hidden = true;
    $("creatorAccountSettings").hidden = false;
  } else {
    ["adminTariffTab", "adminSettingsTab"].forEach((id) => {
      $(id).hidden = true;
      $(id).style.display = "none";
    });
    if (currentUser.role === "manager") {
      document.querySelector('[data-tab="managerSettings"] span').textContent = "Настройки";
      const personalDetails = $("managerSettings").querySelector("details.admin-personal-settings");
      if (personalDetails) {
        personalDetails.open = true;
        const summary = personalDetails.querySelector("summary");
        if (summary) {
          summary.hidden = true;
          summary.style.display = "none";
        }
      }
    }
    $("clientsTab").hidden = false;
    $("clientsTab").style.display = "";
    [
      "organizationTab",
      "managersTab",
      "organizationsTab",
      "creatorOrdersTab",
      "tariffsTab",
      "databaseControlTab",
      "userCreationTab",
      "creatorEventsTab",
      "parserReportsTab"
    ].forEach((id) => {
      $(id).hidden = true;
      $(id).style.display = "none";
    });
    [
      "organizationSettings",
      "managersPanel",
      "organizationsPanel",
      "creatorOrdersPanel",
      "tariffsPanel",
      "userCreationPanel",
      "creatorEventsPanel",
      "parserReportsPanel"
    ].forEach((id) => {
      $(id).hidden = true;
      $(id).style.display = "none";
    });
    $("creatorAccountSettings").hidden = true;
  }
  $("passwordChangeSettings").hidden = currentUser.role === "creator";
  $("messengerSettingsTab").hidden = !["admin", "manager"].includes(currentUser.role);
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
    );

  if (["admin", "manager"].includes(currentUser.role)) {
    window.TBNotificationMenu.init({
      bell: $("notificationsBell"),
      badge: $("notificationsBellCount"),
      menu: $("notificationsBellMenu"),
      crmAccess: fetch("/api/crm/access")
        .then((r) => (r.ok ? r.json() : null))
        .then((a) => !!a?.allowed)
        .catch(() => false)
    });
  } else if (currentUser.role === "creator") {
    refreshNotificationBell();
    setInterval(() => {
      if (!document.hidden) refreshNotificationBell();
    }, 60000);
    window.addEventListener("focus", refreshNotificationBell);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshNotificationBell();
    });
  }
  function offerPriceLabel(o) {
    const raw = String(o?.price || "").trim(),
      code = String(o?.currency || "")
        .trim()
        .toUpperCase();
    if (!raw) return "Цена не указана";
    const adjusted = discountedPriceText(raw, discountPercent(o));
    if (!code || /₽|руб|[$€₸₺₾֏]|\b(?:RUB|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH)\b/i.test(adjusted)) return adjusted;
    const labels = {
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
    return adjusted + " " + (labels[code] || code);
  }
  function discountPercent(o) {
    const value = Number(o?.discountPercent || 0);
    return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
  }
  function offerSortPrice(o) {
    const raw = discountedPriceText(String(o?.price ?? ""), discountPercent(o));
    const match = raw.match(/\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?/);
    if (!match) return null;
    const amount = Number(match[0].replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
    return Number.isFinite(amount) ? amount : null;
  }
  function sortOffersInPlace(items, mode) {
    const indexed = items.map((offer, index) => ({ offer, index, price: offerSortPrice(offer) }));
    indexed.sort((a, b) => {
      if (mode === "name-asc")
        return (
          String(a.offer.hotel || "").localeCompare(String(b.offer.hotel || ""), "ru", { sensitivity: "base" }) ||
          a.index - b.index
        );
      const aMissing = a.price === null,
        bMissing = b.price === null;
      if (aMissing || bMissing) return aMissing === bMissing ? a.index - b.index : aMissing ? 1 : -1;
      return (mode === "price-desc" ? b.price - a.price : a.price - b.price) || a.index - b.index;
    });
    items.splice(0, items.length, ...indexed.map((item) => item.offer));
  }
  function discountedPriceText(raw, percent) {
    const text = String(raw ?? "").trim(),
      rate = Number(percent) || 0;
    if (!text || rate <= 0) return text;
    const match = text.match(/\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?/);
    if (!match) return text;
    const matched = match[0].trimEnd();
    const amount = Number(matched.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
    if (!Number.isFinite(amount)) return text;
    const discounted = Math.round(amount * (1 - rate / 100));
    const formatted = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(discounted);
    return text.slice(0, match.index) + formatted + text.slice(match.index + matched.length);
  }
  function offerPriceMarkup(o) {
    const percent = discountPercent(o),
      original = offerPriceLabel({ ...o, discountPercent: 0 }),
      current = offerPriceLabel(o);
    if (!percent || original === current) return esc(current);
    return (
      '<span style="display:inline-flex;align-items:baseline;gap:7px;flex-wrap:wrap"><s style="color:#85818c;font-size:.82em;font-weight:400">' +
      esc(original) +
      '</s><strong style="font-weight:750;color:#b3261e">' +
      esc(current) +
      '</strong><span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#fce8e6;color:#b3261e;font-size:.72em;font-weight:700;white-space:nowrap">−' +
      percent +
      "%</span></span>"
    );
  }
  let editingId = null,
    offers = [],
    collectionTemplate = "modern",
    offerSortMode = "";
  const fields = [
    ["hotel", "Название объекта"],
    ["location", "Адрес"],
    ["customImage", "URL фото отеля"],
    ["descriptionLink", "Ссылка на описание"],
    ["price", "Стоимость"],
    ["discountPercent", "Скидка, %"],
    ["currency", "Валюта (код: RUB, USD, EUR…)"],
    ["tariff", "Тариф"],
    ["room", "Номер"],
    ["meal", "Питание"],
    ["flightIncluded", "Перелёт"],
    ["departureCity", "Город вылета"],
    ["description", "Описание"],
    ["comment", "Комментарий для клиента"]
  ];
  const templateOptions = [
    ["detailed", "Универсальный"],
    ["simple", "Строгий"],
    ["cards-scroll", "Атлас"],
    ["modern", "Современный"],
    ["travel", "Морской бриз"],
    ["journal", "Журнал"],
    ["premium", "Премиум"],
    ["route", "Маршрут"]
  ];
  const templateNames = Object.fromEntries(templateOptions);
  const allowedCollectionTemplates = Array.isArray(subscriptionAccess?.availableTemplates)
    ? new Set(subscriptionAccess.availableTemplates)
    : null;
  function configureCollectionTemplateOptions(selectedValue, keepUnavailable = false) {
    const select = $("collectionTemplate");
    if (!select) return;
    const available = allowedCollectionTemplates
      ? templateOptions.filter(([key]) => allowedCollectionTemplates.has(key))
      : templateOptions;
    const preferred = selectedValue || "modern";
    const selected =
      available.some(([key]) => key === preferred) || keepUnavailable ? preferred : available[0]?.[0] || "";
    const options = available.map(([key, label]) => new Option(label, key));
    if (selected && !available.some(([key]) => key === selected) && keepUnavailable) {
      const legacy = templateOptions.find(([key]) => key === selected);
      if (legacy) {
        const option = new Option(legacy[1] + " (не входит в текущий тариф)", selected);
        option.disabled = true;
        options.unshift(option);
      }
    }
    if (!options.length) options.push(new Option("Нет доступных шаблонов по текущему тарифу", ""));
    select.replaceChildren(...options);
    select.value = selected;
    select.disabled = available.length === 0 && !keepUnavailable;
    renderTemplateCards();
  }
  // Шаблоны карточками: выбор пишется в прежний select, который и читает сохранение подборки.
  function renderTemplateCards() {
    const select = $("collectionTemplate"),
      box = $("templateCards");
    if (!select || !box) return;
    box.replaceChildren(
      ...[...select.options]
        .filter((option) => option.value)
        .map((option) => {
          const card = document.createElement("button");
          card.type = "button";
          card.className = "tb10-template-card tb10-template-" + option.value;
          card.setAttribute("role", "radio");
          card.setAttribute("aria-checked", String(option.value === select.value));
          card.disabled = option.disabled || select.disabled;
          card.dataset.template = option.value;
          const thumb = document.createElement("span");
          thumb.className = "tb10-template-thumb";
          thumb.setAttribute("aria-hidden", "true");
          thumb.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
          const name = document.createElement("span");
          name.className = "tb10-template-name";
          name.textContent = option.textContent;
          card.append(thumb, name);
          card.addEventListener("click", () => {
            if (card.disabled) return;
            select.value = option.value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
            renderTemplateCards();
          });
          return card;
        })
    );
  }
  function setResult(msg, link) {
    const el = $("result");
    el.textContent = "";
    el.className = "result";
    if (msg) el.append(document.createTextNode(msg + " "));
    if (link) {
      const a = document.createElement("a");
      a.href = link;
      a.target = "_blank";
      a.textContent = link;
      el.append(a);
    }
  }
  function syncCount() {
    $("offerCount").textContent = offers.length;
  }
  // Превью «Так увидит клиент»: клиентская страница во фрейме, которой кабинет присылает подборку
  // и настройки. Используется в редакторе и в настройках.
  function createClientPreview(screen, getState) {
    let frame = null,
      ready = false,
      timer = null;
    const post = () => {
      if (!frame || !ready) return;
      const state = getState();
      if (state) frame.contentWindow.postMessage({ type: "tb-preview", ...state }, location.origin);
    };
    const fit = () => {
      if (!frame) return;
      const scale = screen.clientWidth / 390;
      frame.style.transform = "scale(" + scale + ")";
      frame.style.height = Math.ceil(screen.clientHeight / scale) + "px";
    };
    window.addEventListener("message", (event) => {
      if (!frame || event.source !== frame.contentWindow || event.origin !== location.origin) return;
      if (event.data?.type === "tb-preview-ready") {
        ready = true;
        post();
      }
    });
    if (window.ResizeObserver) new ResizeObserver(fit).observe(screen);
    return {
      update() {
        if (!screen.offsetParent) return;
        if (!frame) {
          frame = document.createElement("iframe");
          frame.title = "Так увидит клиент";
          frame.tabIndex = -1;
          frame.setAttribute("aria-hidden", "true");
          frame.src = "/c/preview?preview=1";
          screen.appendChild(frame);
          fit();
        }
        clearTimeout(timer);
        timer = setTimeout(post, 250);
      }
    };
  }
  const editorPreview = $("editorPreviewScreen")
    ? createClientPreview($("editorPreviewScreen"), () => ({
        collection: {
          id: editingId || "preview",
          title: $("title").value.trim() || "Моя подборка",
          template: $("collectionTemplate").value || "modern",
          offers
        }
      }))
    : { update() {} };
  if ($("editor")) {
    $("editor").addEventListener("input", () => editorPreview.update());
    $("editor").addEventListener("change", () => editorPreview.update());
    $("editor").addEventListener("click", () => editorPreview.update());
    new MutationObserver(() => editorPreview.update()).observe($("editor"), {
      attributes: true,
      attributeFilter: ["hidden"]
    });
  }
  function drawOffers() {
    syncCount();
    editorPreview.update();
    const box = $("offerCards");
    const expandedDetails = [...box.querySelectorAll("details.more-fields")].map((details) => details.open);
    const openOfferFields = [...box.querySelectorAll("details.tb10-offer-fields")].map((details) => details.open);
    if (!offers.length) {
      box.innerHTML =
        '<div class="empty">Пока нет предложений. Добавьте новое или откройте сохранённую подборку.</div>';
      return;
    }
    box.innerHTML = offers
      .map(
        (o, i) => `<article class="offer-edit-card" data-i="${i}">
 <div class="offer-card-head"><div><span class="offer-number">Предложение ${i + 1}</span><h4>${esc(o.hotel || "Отель не указан")}</h4></div><div class="offer-card-actions"><button class="secondary" data-up="${i}" ${i === 0 ? "disabled" : ""} title="Выше">↑</button><button class="secondary" data-down="${i}" ${i === offers.length - 1 ? "disabled" : ""} title="Ниже">↓</button><button class="danger" data-remove="${i}">Удалить</button></div></div>
 <div class="offer-preview">${o.customImage || o.image ? `<img src="${esc(o.customImage || o.image)}" alt="Фото отеля" onerror="this.style.display='none';this.nextElementSibling.style.display='block'"><div class="image-fallback" style="display:none">Не удалось загрузить изображение</div>` : '<div class="image-fallback">Фото отеля не добавлено</div>'}
 <div class="preview-info"><strong>${esc(o.hotel || "Отель")}</strong><span>${esc(o.date || "Дата не указана")} · ${esc(o.nights || "—")} ночей · ${esc(o.adults || "—")} взрослых</span><b>${offerPriceMarkup(o)}</b></div></div>
 <details class="tb10-offer-fields"${o.hotel ? "" : " open"}><summary>Изменить данные тура</summary><div class="field-grid">${fields.map(([key, label]) => `<label>${label}${key === "discountPercent" ? `<input type="number" min="0" max="100" step="1" data-field="${key}" data-i="${i}" value="${esc(o[key] ?? "0")}" placeholder="0">` : key === "flightIncluded" ? `<select data-field="${key}" data-i="${i}"><option value="" ${!o[key] ? "selected" : ""}>Не указано</option><option value="yes" ${o[key] === "yes" ? "selected" : ""}>С перелётом</option><option value="no" ${o[key] === "no" ? "selected" : ""}>Без перелёта</option></select>` : key === "description" || key === "comment" ? `<textarea rows="3" data-field="${key}" data-i="${i}" placeholder="${label}">${esc(o[key] || "")}</textarea>` : `<input ${key === "customImage" || key === "descriptionLink" ? 'type="url"' : ""} data-field="${key}" data-i="${i}" value="${esc(o[key] || "")}" placeholder="${key === "customImage" ? "https://example.com/hotel.jpg" : key === "descriptionLink" ? "https://example.com/hotel-description" : label}">`}</label>`).join("")}</div>
 <details class="more-fields"><summary>Данные поездки и дополнительные условия</summary><div class="field-grid">${[
   ["date", "Дата заезда"],
   ["nights", "Ночей"],
   ["adults", "Взрослых"],
   ["children", "Детей"],
   ["cancellation", "Условия отмены"],
   ["sourceUrl", "Ссылка на агрегатор"]
 ]
   .map(([k, l]) =>
     k === "children"
       ? `<label>${l}<input type="number" min="0" max="8" step="1" data-field="children" data-i="${i}" value="${Math.min(8, Math.max(0, Number(o.children) || 0))}" placeholder="${l}"></label>${Array.from({ length: Math.min(8, Math.max(0, Number(o.children) || 0)) }, (_, ageIndex) => `<label>Возраст ${ageIndex + 1} ребенка<input type="text" data-child-age="${ageIndex}" data-i="${i}" value="${esc(Array.isArray(o.childAges) ? o.childAges[ageIndex] || "" : "")}" placeholder="Например, 7 лет"></label>`).join("")}`
       : `<label>${l}<input data-field="${k}" data-i="${i}" value="${esc(o[k] || "")}" placeholder="${l}"></label>`
   )
   .join("")}</div></details></details></article>`
      )
      .join("");
    box.querySelectorAll("details.more-fields").forEach((details, index) => {
      details.open = expandedDetails[index] ?? false;
    });
    box.querySelectorAll("details.tb10-offer-fields").forEach((details, index) => {
      if (openOfferFields[index]) details.open = true;
    });
    box.querySelectorAll("[data-field]").forEach((el) =>
      el.addEventListener("change", () => {
        const i = +el.dataset.i,
          key = el.dataset.field,
          val = el.value.trim();
        if ((key === "customImage" || key === "descriptionLink") && val && !/^https?:\/\//i.test(val)) {
          el.setCustomValidity("Укажите URL с http:// или https://");
          el.reportValidity();
          return;
        }
        if (
          key === "discountPercent" &&
          val !== "" &&
          (!Number.isFinite(Number(val)) || Number(val) < 0 || Number(val) > 100)
        ) {
          el.setCustomValidity("Укажите скидку от 0 до 100%.");
          el.reportValidity();
          return;
        }
        el.setCustomValidity("");
        if (key === "children") {
          const count = Math.min(8, Math.max(0, Number.parseInt(val, 10) || 0));
          offers[i].children = String(count);
          offers[i].childAges = Array.isArray(offers[i].childAges) ? offers[i].childAges.slice(0, count) : [];
        } else {
          offers[i][key] = key === "discountPercent" ? (val === "" ? "0" : String(Number(val))) : val;
          if (key === "customImage") offers[i].image = val || offers[i].sourceImage || "";
        }
        drawOffers();
      })
    );
    box.querySelectorAll("[data-child-age]").forEach((el) =>
      el.addEventListener("change", () => {
        const i = +el.dataset.i,
          ageIndex = +el.dataset.childAge;
        if (!offers[i]) return;
        offers[i].childAges = Array.isArray(offers[i].childAges) ? offers[i].childAges : [];
        offers[i].childAges[ageIndex] = el.value.trim();
        drawOffers();
      })
    );
    box.querySelectorAll("[data-remove]").forEach(
      (b) =>
        (b.onclick = () => {
          offers.splice(+b.dataset.remove, 1);
          drawOffers();
        })
    );
    box.querySelectorAll("[data-up]").forEach(
      (b) =>
        (b.onclick = () => {
          let i = +b.dataset.up;
          [offers[i - 1], offers[i]] = [offers[i], offers[i - 1]];
          drawOffers();
        })
    );
    box.querySelectorAll("[data-down]").forEach(
      (b) =>
        (b.onclick = () => {
          let i = +b.dataset.down;
          [offers[i + 1], offers[i]] = [offers[i], offers[i + 1]];
          drawOffers();
        })
    );
  }
  function blankOffer() {
    return {
      hotel: "",
      price: "",
      discountPercent: "0",
      tariff: "",
      room: "",
      meal: "",
      flightIncluded: "",
      departureCity: "",
      description: "",
      descriptionLink: "",
      comment: "",
      customImage: "",
      date: "",
      nights: "",
      adults: "2",
      children: "",
      childAges: [],
      cancellation: "",
      sourceUrl: ""
    };
  }
  function resetForm() {
    editingId = null;
    offers = [];
    offerSortMode = "";
    if ($("offerSort")) $("offerSort").value = "";
    configureCollectionTemplateOptions("modern");
    collectionTemplate = $("collectionTemplate").value || "";
    $("title").value = "Моя подборка";
    if ($("collectionClientSelect")) $("collectionClientSelect").value = "";
    $("formTitle").textContent = "Новая подборка";
    $("create").hidden = false;
    $("save").hidden = true;
    setResult("");
    drawOffers();
  }
  let collectionsPage = 1,
    collectionStatusFilter = "all";
  const COLLECTIONS_PER_PAGE = 10;
  // Статус подборки по данным статистики: нажали «Забронировать», открыли, отправили или ещё нет.
  function collectionStatus(c) {
    if (c.bookingClicks > 0) return { key: "booking", label: "Хочет забронировать", tone: "amber" };
    if (c.views > 0) return { key: "opened", label: "Открыта " + c.views + " " + timesWord(c.views), tone: "green" };
    if (c.sent) return { key: "unopened", label: "Не открыта", tone: "muted" };
    return { key: "unsent", label: "Не отправлена", tone: "muted" };
  }
  function timesWord(n) {
    const a = Math.abs(n) % 100,
      b = a % 10;
    return b > 1 && b < 5 && (a < 10 || a > 20) ? "раза" : "раз";
  }
  const COLLECTION_STATUS_CHIPS = [
    ["all", "Все"],
    ["booking", "Хотят забронировать"],
    ["opened", "Открыты"],
    ["unopened", "Не открыты"],
    ["unsent", "Не отправлены"]
  ];
  function renderCollectionStatusChips() {
    const box = $("collectionStatusChips");
    if (!box) return;
    const counts = { all: collectionData.length };
    collectionData.forEach((c) => {
      const key = collectionStatus(c).key;
      counts[key] = (counts[key] || 0) + 1;
    });
    if (collectionStatusFilter !== "all" && !counts[collectionStatusFilter]) collectionStatusFilter = "all";
    box.innerHTML = COLLECTION_STATUS_CHIPS.filter(([key]) => key === "all" || counts[key])
      .map(
        ([key, label]) =>
          `<button type="button" class="quiet tb10-status-chip${key === collectionStatusFilter ? " active" : ""}" data-status-filter="${key}" aria-pressed="${key === collectionStatusFilter}">${label} · ${counts[key] || 0}</button>`
      )
      .join("");
    box.hidden = !collectionData.length;
    box.querySelectorAll("[data-status-filter]").forEach(
      (b) =>
        (b.onclick = () => {
          collectionStatusFilter = b.dataset.statusFilter;
          collectionsPage = 1;
          renderCollections();
        })
    );
  }
  function formatMinPrice(price) {
    if (!price) return "";
    const signs = { RUB: "₽", USD: "$", EUR: "€", KZT: "₸", BYN: "Br", TRY: "₺", GEL: "₾", AMD: "֏", UAH: "₴" };
    const amount = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(price.amount);
    return (price.single ? "" : "от ") + amount + " " + (signs[price.currency] || price.currency);
  }
  function collectionThumb(c) {
    const letter = esc(
      String(c.title || "П")
        .trim()
        .charAt(0)
        .toUpperCase() || "П"
    );
    return c.image
      ? `<span class="tb10-thumb" data-letter="${letter}"><img src="${esc(c.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" /></span>`
      : `<span class="tb10-thumb" data-letter="${letter}"></span>`;
  }
  const TB10_ICONS = {
    open: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>',
    eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>',
    stats: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg>',
    trash:
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>'
  };
  function offerWord(n) {
    const a = Math.abs(n) % 100,
      b = a % 10;
    return a > 10 && a < 20 ? "туров" : b > 1 && b < 5 ? "тура" : b === 1 ? "тур" : "туров";
  }
  function renderCollections() {
    const box = $("collections"),
      from = $("collectionDateFrom").value,
      to = $("collectionDateTo").value,
      clientQuery = $("collectionClientSearch").value.trim().toLowerCase(),
      titleQuery = $("collectionTitleSearch").value.trim().toLowerCase();
    const list = collectionData.filter((c) => {
      const stamp = new Date(c.createdAt || 0).getTime(),
        start = from ? new Date(from + "T00:00:00").getTime() : null,
        end = to ? new Date(to + "T23:59:59.999").getTime() : null,
        client = c.client || {},
        contacts = [client.name, client.phone, client.email].join(" ").toLowerCase();
      return (
        (!start || stamp >= start) &&
        (!end || stamp <= end) &&
        (!clientQuery || contacts.includes(clientQuery)) &&
        (!titleQuery ||
          String(c.title || "")
            .toLowerCase()
            .includes(titleQuery)) &&
        (collectionStatusFilter === "all" || collectionStatus(c).key === collectionStatusFilter)
      );
    });
    renderCollectionStatusChips();
    const pagination = $("collectionPagination");
    if (!list.length) {
      box.innerHTML = collectionData.length
        ? '<div class="empty-state">По заданным фильтрам подборки не найдены.</div>'
        : '<div class="empty-state">Пока нет сохранённых подборок. Создайте её из расширения или добавьте предложения в редакторе.</div>';
      if (pagination) {
        pagination.hidden = true;
        pagination.innerHTML = "";
      }
      return;
    }
    const pageCount = Math.ceil(list.length / COLLECTIONS_PER_PAGE);
    collectionsPage = Math.max(1, Math.min(collectionsPage, pageCount));
    const pageItems = list.slice((collectionsPage - 1) * COLLECTIONS_PER_PAGE, collectionsPage * COLLECTIONS_PER_PAGE);
    box.innerHTML =
      '<div class="tb10-list-head" aria-hidden="true"><span>Подборка и клиент</span><span>Туры</span><span>Статус</span><span>Просмотры</span><span>Изменена</span><span></span></div>' +
      pageItems
        .map((c) => {
          const client = c.client || {},
            contact = [client.name, client.phone, client.email].filter(Boolean).map(esc).join(", ");
          const updated = new Date(c.updatedAt || c.createdAt).toLocaleString("ru-RU", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit"
          });
          const status = collectionStatus(c),
            price = formatMinPrice(c.minPrice);
          return `<div class="collection-row tb10-collection-row"><div class="collection-row-main tb10-row-main">${collectionThumb(c)}<div class="tb10-row-text"><div class="collection-row-heading"><h4><a class="tb10-row-title" href="/c/${encodeURIComponent(c.id)}" target="_blank" rel="noopener" title="Открыть подборку">${esc(c.title)}</a></h4></div><div class="meta collection-client-line">${contact ? `<span class="collection-client">${contact}</span>` : '<span class="collection-client">Клиент не выбран</span>'}</div></div></div><div class="tb10-cell tb10-cell-offers"><span>${c.offerCount} ${offerWord(c.offerCount)}</span>${price ? `<small class="tb10-price">${esc(price)}</small>` : `<small>ID: ${esc(c.id)}</small>`}</div><div class="tb10-cell tb10-cell-status"><span class="tb10-status tb10-status-${status.tone}">${status.label}</span></div><div class="tb10-cell tb10-cell-views" title="Просмотры">${TB10_ICONS.eye}<span>${c.views || 0}</span></div><div class="tb10-cell tb10-cell-date"><span>${updated}</span><small class="collection-manager">${esc(c.managerName || "Администратор")}</small></div><div class="collection-actions-wrap"><div class="collection-actions"><button class="secondary tb10-icon-btn" data-link="${esc(c.id)}" title="Открыть подборку" aria-label="Открыть подборку">${TB10_ICONS.open}</button><button class="secondary tb10-icon-btn" data-stats="${esc(c.id)}" title="Статистика" aria-label="Статистика">${TB10_ICONS.stats}</button><button class="tb10-edit-btn" data-edit="${esc(c.id)}">Редактировать</button><button class="danger tb10-icon-btn" data-delete="${esc(c.id)}" title="Удалить" aria-label="Удалить">${TB10_ICONS.trash}</button></div></div></div>`;
        })
        .join("");
    if (pagination) {
      if (pageCount <= 1) {
        pagination.hidden = true;
        pagination.innerHTML = "";
      } else {
        pagination.hidden = false;
        let pages = [];
        for (let p = 1; p <= pageCount; p++) {
          if (p === 1 || p === pageCount || Math.abs(p - collectionsPage) <= 2) pages.push(p);
        }
        let sequence = [];
        let last = 0;
        for (const p of pages) {
          if (p - last > 1) sequence.push(`<span class="pagination-ellipsis">…</span>`);
          sequence.push(
            `<button type="button" class="pagination-page${p === collectionsPage ? " active" : ""}" data-page="${p}"${p === collectionsPage ? ' aria-current="page"' : ""}>${p}</button>`
          );
          last = p;
        }
        pagination.innerHTML = `<button type="button" class="pagination-prev" data-page="${Math.max(1, collectionsPage - 1)}" ${collectionsPage === 1 ? "disabled" : ""}>‹</button>${sequence.join("")}<button type="button" class="pagination-next" data-page="${Math.min(pageCount, collectionsPage + 1)}" ${collectionsPage === pageCount ? "disabled" : ""}>›</button><span class="pagination-count">Всего: ${list.length}</span>`;
        pagination.querySelectorAll("[data-page]").forEach(
          (b) =>
            (b.onclick = () => {
              collectionsPage = Number(b.dataset.page);
              renderCollections();
              $("collectionsPanel").scrollIntoView({ behavior: "smooth", block: "start" });
            })
        );
      }
    }
    box.querySelectorAll("[data-edit]").forEach(
      (b) =>
        (b.onclick = () => {
          location.href = "/edit/" + encodeURIComponent(b.dataset.edit);
        })
    );
    box
      .querySelectorAll("[data-link]")
      .forEach((b) => (b.onclick = () => window.open(location.origin + "/c/" + b.dataset.link, "_blank")));
    box.querySelectorAll("[data-stats]").forEach(
      (b) =>
        (b.onclick = () => {
          location.href = "/analytics/" + encodeURIComponent(b.dataset.stats);
        })
    );
    box.querySelectorAll("[data-delete]").forEach((b) => (b.onclick = () => deleteCollection(b.dataset.delete)));
  }
  async function loadList() {
    const box = $("collections");
    box.textContent = "Загружаем…";
    try {
      const r = await fetch("/api/collections", { cache: "no-store" });
      if (!r.ok) throw Error("Не удалось получить список");
      collectionData = await r.json();
      renderCollections();
      loadArchivedList();
    } catch (e) {
      box.textContent = "Ошибка: " + e.message;
    }
  }
  function renderArchivedCollections() {
    const box = $("archivedCollections");
    if (!archivedCollectionData.length) {
      box.innerHTML = '<div class="empty-state">Архив пуст.</div>';
      return;
    }
    box.innerHTML = archivedCollectionData
      .map((c) => {
        const client = c.client || {},
          contact = [client.name, client.phone, client.email].filter(Boolean).map(esc).join(", ");
        const archivedAt = c.archivedAt ? new Date(c.archivedAt).toLocaleDateString("ru-RU") : "—";
        return `<div class="collection-row tb10-collection-row tb10-archived-row"><div class="collection-row-main"><div class="collection-row-heading"><h4>${esc(c.title)}</h4></div><div class="meta collection-client-line">${contact || "Клиент не выбран"}</div></div><div class="tb10-cell tb10-cell-offers"><span>${c.offerCount} ${offerWord(c.offerCount)}</span><small>ID: ${esc(c.id)}</small></div><div class="tb10-cell tb10-cell-date"><span>В архиве с ${archivedAt}</span></div><div class="collection-actions-wrap"><div class="collection-actions"><button class="secondary" data-archive-open="${esc(c.id)}">Открыть</button><button data-restore="${esc(c.id)}">Восстановить</button></div></div></div>`;
      })
      .join("");
    box
      .querySelectorAll("[data-archive-open]")
      .forEach((b) => (b.onclick = () => window.open(location.origin + "/c/" + b.dataset.archiveOpen, "_blank")));
    box.querySelectorAll("[data-restore]").forEach((b) => (b.onclick = () => restoreCollection(b.dataset.restore)));
  }
  async function loadArchivedList() {
    const box = $("archivedCollections");
    if (!box) return;
    try {
      const r = await fetch("/api/collections?status=archived", { cache: "no-store" });
      if (!r.ok) throw Error("Не удалось получить архив");
      archivedCollectionData = await r.json();
      renderArchivedCollections();
    } catch (e) {
      box.textContent = "Ошибка: " + e.message;
    }
  }
  async function restoreCollection(id) {
    if (!confirm("Восстановить подборку в основной список?")) return;
    try {
      const r = await fetch("/api/collections/" + encodeURIComponent(id) + "/restore", { method: "POST" }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Ошибка восстановления");
      await loadList();
    } catch (e) {
      alert("Не удалось восстановить подборку: " + e.message);
    }
  }
  async function editCollection(id) {
    try {
      const r = await fetch("/api/collections/" + id),
        c = await r.json();
      if (!r.ok) throw Error(c.error);
      editingId = id;
      $("title").value = c.title;
      await loadClientOptions(c.clientId || "");
      collectionTemplate = c.template || "modern";
      configureCollectionTemplateOptions(collectionTemplate, true);
      offerSortMode = "";
      if ($("offerSort")) $("offerSort").value = "";
      offers = JSON.parse(JSON.stringify(c.offers || []));
      offers.forEach((o) => {
        if (!o.customImage) o.customImage = o.image || "";
      });
      $("formTitle").textContent = "Редактирование подборки";
      $("create").hidden = true;
      $("save").hidden = false;
      setResult("");
      drawOffers();
      $("editor").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      $("editor").hidden = false;
      $("formTitle").textContent = "Не удалось открыть подборку";
      setResult("Ошибка загрузки подборки: " + e.message);
      console.error("[TourBoard] editCollection failed", e);
    }
  }
  async function deleteCollection(id) {
    if (!confirm("Удалить подборку? Клиентская ссылка перестанет работать.")) return;
    try {
      const r = await fetch("/api/collections/" + id, { method: "DELETE" }),
        d = await r.json();
      if (!r.ok) throw Error(d.error);
      if (editingId === id) resetForm();
      loadList();
    } catch (e) {
      alert("Ошибка удаления: " + e.message);
    }
  }
  async function submit(isUpdate) {
    if (!offers.length) {
      setResult("Добавьте хотя бы одно предложение.");
      return;
    }
    if (
      ["admin", "manager"].includes(currentUser.role) &&
      $("collectionClientSelect") &&
      ($("collectionClientSelect").disabled || !$("collectionClientSelect").value)
    ) {
      setResult("Выберите клиента для этой подборки.");
      return;
    }
    collectionTemplate = $("collectionTemplate").value || "";
    if (!collectionTemplate) {
      setResult("По текущему тарифу организации не доступен ни один шаблон подборки.");
      return;
    }
    const payload = {
      title: $("title").value.trim() || "Моя подборка",
      template: collectionTemplate,
      offers,
      clientId: $("collectionClientSelect")?.value || ""
    };
    setResult("Сохраняем…");
    try {
      const url = isUpdate ? "/api/collections/" + editingId : "/api/collections";
      const r = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Ошибка сервера");
      editingId = d.id || editingId;
      const link = location.origin + "/c/" + editingId;
      $("formTitle").textContent = "Редактирование подборки";
      $("create").hidden = true;
      $("save").hidden = false;
      setResult("Сохранено. Клиентская ссылка:", link);
      loadList();
      window.TBFirstRun?.refresh();
    } catch (e) {
      setResult("Не удалось сохранить: " + e.message);
    }
  }
  configureCollectionTemplateOptions("modern");
  collectionTemplate = $("collectionTemplate").value || "";
  $("create").onclick = () => submit(false);
  $("save").onclick = () => submit(true);
  $("new").onclick = () => {
    resetForm();
    loadClientOptions();
  };
  function startNewCollection(clientId = "") {
    resetForm();
    activateCabinetTab("editor");
    $("formTitle").textContent = "Новая подборка";
    loadClientOptions(clientId, !!clientId);
  }
  $("startNewCollection").onclick = () => startNewCollection();
  $("headerNewCollection").onclick = () => {
    if (editRoute) location.href = "/cabinet#new";
    else $("startNewCollection").click();
  };
  $("refresh").onclick = loadList;
  $("archiveToggleButton").onclick = async () => {
    await loadArchivedList();
    $("activeCollectionsContent").hidden = true;
    $("archivedPanel").hidden = false;
    $("archiveToggleButton").hidden = true;
  };
  $("backToActiveCollections").onclick = () => {
    $("archivedPanel").hidden = true;
    $("activeCollectionsContent").hidden = false;
    $("archiveToggleButton").hidden = false;
  };
  ["collectionDateFrom", "collectionDateTo", "collectionClientSearch", "collectionTitleSearch"].forEach((id) =>
    $(id).addEventListener("input", () => {
      collectionsPage = 1;
      renderCollections();
    })
  );
  $("clearCollectionFilters").onclick = () => {
    ["collectionDateFrom", "collectionDateTo", "collectionClientSearch", "collectionTitleSearch"].forEach(
      (id) => ($(id).value = "")
    );
    collectionStatusFilter = "all";
    collectionsPage = 1;
    renderCollections();
  };
  $("offerSort").onchange = () => {
    offerSortMode = $("offerSort").value;
    if (offerSortMode) sortOffersInPlace(offers, offerSortMode);
    drawOffers();
  };
  $("addOffer").onclick = () => {
    offers.push(blankOffer());
    drawOffers();
    const added = document.querySelector(".offer-edit-card:last-child .tb10-offer-fields");
    if (added) added.open = true;
    document.querySelector(".offer-edit-card:last-child")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const editRoute = location.pathname.match(/^\/edit\/([^/]+)\/?$/);
  const cabinetTabSections = [
    "collectionsPanel",
    "tariffPanel",
    "managerSettings",
    "messengerSettings",
    "organizationSettings",
    "managersPanel",
    "clientsPanel",
    "organizationsPanel",
    "creatorOrdersPanel",
    "creatorOrderDetailPanel",
    "tariffsPanel",
    "creatorIntegrationsPanel",
    "creatorEventsPanel",
    "parserReportsPanel",
    "databaseControlPanel",
    "notificationReviewPanel",
    "userCreationPanel",
    "editor"
  ];
  function activateCabinetTab(id) {
    if (id === "creatorIntegrationsPanel" && currentUser.role !== "creator") return;
    if (id === "messengerSettings" && !["admin", "manager"].includes(currentUser.role)) return;
    if (id === "creatorEventsPanel" && currentUser.role !== "creator") return;
    if (id === "parserReportsPanel" && currentUser.role !== "creator") return;
    cabinetTabSections.forEach((sectionId) => {
      const el = $(sectionId);
      if (el) el.hidden = sectionId !== id;
    });
    if (currentUser.role === "admin") {
      const crmBox = $("crmSettingsSection");
      if (crmBox) crmBox.hidden = !(id === "settingsPanel" && window.__tbCrmAdmin);
      const docsBox = $("crmDocumentsSection");
      if (docsBox) docsBox.hidden = !(id === "settingsPanel" && window.__tbCrmAdmin);
      if (id === "settingsPanel" && window.__tbCrmAdmin && window.__tbLoadCrmSettings) window.__tbLoadCrmSettings();
    }
    document.querySelectorAll(".cabinet-tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.tab === id));
    // Раздел настроек открыт целиком: заголовок раздела уже стоит над формой.
    document
      .querySelectorAll(".manager-settings:not([hidden]) details.admin-personal-settings")
      .forEach((details) => (details.open = true));
  }
  document.querySelectorAll(".cabinet-tab").forEach((tab) =>
    tab.addEventListener("click", () => {
      if (tab.dataset.tab === "editor" && !editingId) {
        if (!offers.length) offers.push(blankOffer());
        drawOffers();
      }
      activateCabinetTab(tab.dataset.tab);
      if (tab.dataset.tab === "managerSettings" || tab.dataset.tab === "settingsPanel") loadManagerSettings();
      if (tab.dataset.tab === "messengerSettings") void loadMessengerSettings();
      if (tab.dataset.tab === "managerSettings" && currentUser.role === "creator") loadCreatorNotificationSettings();
      if (
        (tab.dataset.tab === "organizationSettings" ||
          tab.dataset.tab === "settingsPanel" ||
          tab.dataset.tab === "tariffPanel") &&
        currentUser.role === "admin"
      )
        loadOrgSettings();
      if (tab.dataset.tab === "tariffPanel" && currentUser.role === "admin") {
        loadAutoRenewalSettings();
        loadTariffSwitchOptions();
      }
      if (tab.dataset.tab === "managersPanel" && currentUser.role === "admin") loadManagers();
      if (tab.dataset.tab === "clientsPanel" && ["admin", "manager"].includes(currentUser.role)) loadClients();
      if (tab.dataset.tab === "organizationsPanel" && currentUser.role === "creator") loadOrganizations();
      if (tab.dataset.tab === "creatorOrdersPanel" && currentUser.role === "creator") loadCreatorOrders(1);
      if (tab.dataset.tab === "tariffsPanel" && currentUser.role === "creator") loadTariffs();
      if (tab.dataset.tab === "creatorIntegrationsPanel" && currentUser.role === "creator")
        void loadCreatorIntegrations();
      if (tab.dataset.tab === "creatorEventsPanel" && currentUser.role === "creator") loadCreatorEvents(1);
      if (tab.dataset.tab === "parserReportsPanel" && currentUser.role === "creator") loadParserReports();
      if (tab.dataset.tab === "databaseControlPanel" && currentUser.role === "creator") loadDatabaseControl();
      if (tab.dataset.tab === "notificationReviewPanel" && currentUser.role === "creator") loadNotificationReview();
      if (tab.dataset.tab === "userCreationPanel" && currentUser.role === "creator") loadUsers();
    })
  );
  if (editRoute) {
    const id = decodeURIComponent(editRoute[1]);
    $("editor").hidden = false;
    document.querySelector(".hero").hidden = true;
    // The header menu stays; its tabs open the cabinet itself instead of panels on this page.
    document.addEventListener(
      "click",
      (e) => {
        const tab = e.target.closest && e.target.closest(".cabinet-tab[data-tab]");
        if (!tab) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        location.href = "/cabinet#" + tab.dataset.tab;
      },
      true
    );
    $("managerSettings").hidden = true;
    $("collectionsPanel").hidden = true;
    $("backToCabinet").hidden = false;
    $("backToCabinetBottom").hidden = false;
    document.querySelector("header p").textContent = "Редактирование подборки";
    $("formTitle").textContent = "Загружаем подборку…";
    $("new").hidden = true;
    editCollection(id).then(() => {}); // load selected collection directly in this tab
  } else if (currentUser.role === "creator") {
    activateCabinetTab("organizationsPanel");
    loadOrganizations();
  } else {
    activateCabinetTab("collectionsPanel");
    loadList();
    drawOffers();
  }
  // Version 0.10: manager contact settings
  const settingKeys = ["name", "phone", "email", "telegram", "whatsapp", "max", "vk", "welcomeText"];
  let managerPhotoData = "";
  function showManagerPhoto(data) {
    managerPhotoData = data || "";
    window.dispatchEvent(new Event("tb10-settings-preview"));
    const preview = $("managerPhotoPreview"),
      img = $("managerPhotoPreviewImg"),
      remove = $("removeManagerPhoto");
    if (managerPhotoData) {
      img.src = managerPhotoData;
      preview.hidden = false;
      remove.hidden = false;
    } else {
      img.removeAttribute("src");
      preview.hidden = true;
      remove.hidden = true;
    }
  }
  $("managerPhotoFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      $("settingsResult").textContent = "Выберите файл изображения.";
      e.target.value = "";
      return;
    }
    try {
      const source = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(Error("Не удалось прочитать файл"));
        reader.readAsDataURL(file);
      });
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(Error("Не удалось открыть изображение"));
        image.src = source;
      });
      const max = 500,
        scale = Math.min(1, max / Math.max(img.width, img.height)),
        canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      showManagerPhoto(canvas.toDataURL("image/jpeg", 0.82));
      $("settingsResult").textContent = "Фото готово к сохранению. Не забудьте сохранить настройки.";
    } catch (err) {
      $("settingsResult").textContent = err.message;
    }
  });
  $("removeManagerPhoto").addEventListener("click", () => {
    showManagerPhoto("");
    $("managerPhotoFile").value = "";
    $("settingsResult").textContent = "Фото удалено. Сохраните настройки, чтобы применить изменение.";
  });
  const settingIds = {
    name: "managerName",
    phone: "managerPhone",
    email: "managerEmail",
    telegram: "managerTelegram",
    whatsapp: "managerWhatsapp",
    max: "managerMax",
    vk: "managerVk",
    welcomeText: "managerWelcomeText"
  };
  // Messenger settings are independent from the manager's public contact details.
  const messengerPanel = $("messengerSettings");
  const messengerResult = $("messengerSettingsResult");

  function createMessengerControls(provider, label, prefix, hostname) {
    let busy = false;
    let linkExpires = 0;
    let state = null;
    const element = (suffix) => $(prefix + suffix);
    const buttons = ["Link", "Test", "Disconnect", "Refresh"].map(element);

    function clearLink() {
      linkExpires = 0;
      element("Open").removeAttribute("href");
      element("Pending").hidden = true;
    }

    async function request(suffix = "", method = "GET") {
      const response = await fetch("/api/messengers/" + provider + suffix, {
        method,
        cache: "no-store",
        ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: "{}" } : {})
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.error || "Не удалось выполнить запрос");
      return data;
    }

    function render() {
      const available = state?.available === true;
      const connected = state?.connected === true;
      element("Status").textContent = !state
        ? "Не удалось проверить подключение"
        : connected
          ? available
            ? "Подключён"
            : "Подключён · уведомления временно недоступны"
          : available
            ? "Не подключён"
            : "Пока недоступен";
      element("Link").hidden = !available || connected;
      element("Test").hidden = !available || !connected;
      element("Disconnect").hidden = !connected;
      if (connected || !available || Date.now() >= linkExpires) clearLink();
    }

    async function withAction(action) {
      if (busy) return;
      busy = true;
      buttons.forEach((button) => (button.disabled = true));
      try {
        await action();
      } catch (error) {
        messengerResult.textContent = label + ": " + (error.message || "Не удалось выполнить запрос");
      } finally {
        busy = false;
        buttons.forEach((button) => (button.disabled = false));
      }
    }

    async function refresh() {
      try {
        state = await request();
      } catch (error) {
        state = null;
        throw error;
      } finally {
        render();
      }
    }

    element("Link").addEventListener("click", () =>
      withAction(async () => {
        messengerResult.textContent = "";
        clearLink();
        const data = await request("/link", "POST");
        const url = new URL(data.url);
        if (url.protocol !== "https:" || url.hostname !== hostname || url.username || url.password || url.port)
          throw Error("Получена некорректная ссылка на бота");
        element("Open").href = url.href;
        linkExpires = Date.now() + 10 * 60 * 1000;
        element("Pending").hidden = false;
      })
    );
    element("Open").addEventListener("click", (event) => {
      if (Date.now() >= linkExpires) {
        event.preventDefault();
        clearLink();
        messengerResult.textContent = label + ": срок ссылки истёк. Нажмите «Подключить» ещё раз.";
      }
    });
    element("Refresh").addEventListener("click", () =>
      withAction(async () => {
        messengerResult.textContent = "";
        await refresh();
        messengerResult.textContent = state?.connected
          ? label + " успешно подключён."
          : label + ": подключение пока не подтверждено. Запустите бота по ссылке.";
      })
    );
    element("Test").addEventListener("click", () =>
      withAction(async () => {
        messengerResult.textContent = "";
        const result = await request("/test", "POST");
        messengerResult.textContent =
          label +
          ": " +
          (result.status === "sent"
            ? "Тестовое сообщение отправлено."
            : result.status === "unknown"
              ? "Доставка не подтверждена. Проверьте сообщения в мессенджере."
              : "Не удалось отправить тестовое сообщение. Попробуйте позже.");
      })
    );
    element("Disconnect").addEventListener("click", () => {
      if (!confirm("Отключить уведомления в " + label + "?")) return;
      void withAction(async () => {
        messengerResult.textContent = "";
        await request("/disconnect", "POST");
        clearLink();
        await refresh();
        messengerResult.textContent = label + " отключён.";
      });
    });
    return {
      load: () => withAction(refresh),
      refreshPending: () => {
        if (linkExpires) void withAction(refresh);
      }
    };
  }

  const messengerControls = [
    createMessengerControls("telegram", "Telegram", "messengerTelegram", "t.me"),
    createMessengerControls("max", "MAX", "messengerMax", "max.ru")
  ];
  const messengerPreferencesForm = $("messengerPreferencesForm");
  async function preferencesRequest(input) {
    const response = await fetch("/api/messengers/preferences", {
      cache: "no-store",
      ...(input ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) } : {})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || "Не удалось загрузить настройки уведомлений");
    return data;
  }
  function renderMessengerPreferences(data) {
    const form = messengerPreferencesForm;
    form.querySelectorAll('input[name="signalTypes"]').forEach((input) => {
      const available = !Array.isArray(data.availableSignalTypes) || data.availableSignalTypes.includes(input.value);
      input.checked = available && data.signalTypes.includes(input.value);
      input.disabled = !available;
      input.closest("label").hidden = !available;
    });
    const collectionOnly = data.collectionOnly === true;
    $("messengerSettingsHint").textContent = collectionOnly
      ? "Получайте сигналы об активности клиентов по отслеживаемым ссылкам подборок."
      : "Получайте сигналы об активности клиентов по вашим сделкам.";
    form.elements.scope.options[0].textContent = collectionOnly
      ? "Только по своим подборкам"
      : "Только по своим сделкам";
    form.elements.scope.options[1].textContent = collectionOnly
      ? "По всем подборкам организации"
      : "По всем сделкам организации";
    form.elements.scope.value = currentUser.role === "admin" ? data.scope : "own";
    form.elements.quietEnabled.checked = data.quietEnabled;
    form.elements.quietStart.value = data.quietStart;
    form.elements.quietEnd.value = data.quietEnd;
    form.elements.timeZone.value = data.timeZone;
    $("messengerScopeField").hidden = currentUser.role !== "admin";
    form.hidden = false;
  }
  async function loadMessengerPreferences() {
    try {
      renderMessengerPreferences(await preferencesRequest());
    } catch (error) {
      $("messengerSettingsResult").textContent = error.message;
    }
  }
  messengerPreferencesForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = messengerPreferencesForm;
    const result = $("messengerPreferencesResult");
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    result.textContent = "";
    try {
      const input = {
        signalTypes: Array.from(
          form.querySelectorAll('input[name="signalTypes"]:checked:not(:disabled)'),
          (item) => item.value
        ),
        scope: currentUser.role === "admin" ? form.elements.scope.value : "own",
        quietEnabled: form.elements.quietEnabled.checked,
        quietStart: form.elements.quietStart.value,
        quietEnd: form.elements.quietEnd.value,
        timeZone: form.elements.timeZone.value.trim()
      };
      renderMessengerPreferences(await preferencesRequest(input));
      result.textContent = "Настройки уведомлений сохранены.";
    } catch (error) {
      result.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  function loadMessengerSettings() {
    if (!["admin", "manager"].includes(currentUser.role)) return;
    void loadMessengerPreferences();
    return Promise.all(messengerControls.map((control) => control.load()));
  }
  window.addEventListener("focus", () => {
    if (!messengerPanel.hidden) messengerControls.forEach((control) => control.refreshPending());
  });

  async function loadManagerSettings() {
    try {
      const r = await fetch("/api/settings"),
        s = await r.json();
      if (!r.ok) throw Error(s.error || "Не удалось загрузить настройки");
      settingKeys.forEach((k) => ($(settingIds[k]).value = s[k] || ""));
      window.TBPhoneMask?.refresh($("settingsForm"));
      $("settingsForm").dataset.loaded = "1";
      window.dispatchEvent(new Event("tb10-settings-preview"));
      const welcomeField = $("managerWelcomeText").closest(".welcome-text-field");
      if (welcomeField) {
        const hideWelcomeField = currentUser.role === "manager" && !s.allowManagerWelcomeText;
        welcomeField.hidden = hideWelcomeField;
        welcomeField.style.display = hideWelcomeField ? "none" : "";
      }
      $("managerWelcomeText").disabled = currentUser.role === "manager" && !s.allowManagerWelcomeText;
      $("managerWelcomeText").title = $("managerWelcomeText").disabled
        ? "Администратор организации запретил менять приветственный текст"
        : "";
      if (currentUser.role === "creator") $("creatorAccountUsername").value = currentUser.username;
      document
        .querySelectorAll(".manager-social-field")
        .forEach((el) => (el.hidden = currentUser.role === "manager" && !s.allowManagerSocials));
      showManagerPhoto(s.managerPhoto || "");
    } catch (e) {
      $("settingsResult").textContent = "Не удалось загрузить настройки: " + e.message;
    }
  }
  $("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {};
    settingKeys.forEach((k) => (payload[k] = $(settingIds[k]).value.trim()));
    payload.managerPhoto = managerPhotoData;
    const result = $("settingsResult");
    result.textContent = "Сохраняем…";
    try {
      const r = await fetch("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Ошибка сохранения");
      if (d.user && currentUser.name !== d.user.name) {
        currentUser.name = d.user.name;
        const nameLine = badge?.querySelector("strong");
        if (nameLine) nameLine.textContent = currentUser.name || currentUser.username;
        void loadList();
      }
      result.textContent = "Персональные настройки сохранены.";
    } catch (err) {
      result.textContent = "Не удалось сохранить: " + err.message;
    }
  });

  async function loadCreatorNotificationSettings() {
    const result = $("creatorNotificationSettingsResult");
    if (result) result.textContent = "Загружаем настройки…";
    try {
      const r = await fetch("/api/creator/notification-settings"),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось загрузить настройки");
      $("creatorNotificationEmail").value = d.email || "";
      $("creatorNotifyPaidPeriodEnded").checked = d.paidPeriodEnded !== false;
      $("creatorNotifyPaymentFailed").checked = d.paymentFailed !== false;
      $("creatorNotifyNewOrganization").checked = d.newOrganization !== false;
      $("creatorNotifyNewOrder").checked = d.newOrder !== false;
      $("creatorNotifyPaymentReceived").checked = d.paymentReceived !== false;
      if (result) result.textContent = "";
    } catch (error) {
      if (result) result.textContent = "Не удалось загрузить настройки: " + error.message;
    }
  }
  $("creatorNotificationSettingsForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const result = $("creatorNotificationSettingsResult");
    result.textContent = "Сохраняем…";
    try {
      const payload = {
        email: $("creatorNotificationEmail").value.trim(),
        paidPeriodEnded: $("creatorNotifyPaidPeriodEnded").checked,
        paymentFailed: $("creatorNotifyPaymentFailed").checked,
        newOrganization: $("creatorNotifyNewOrganization").checked,
        newOrder: $("creatorNotifyNewOrder").checked,
        paymentReceived: $("creatorNotifyPaymentReceived").checked
      };
      const r = await fetch("/api/creator/notification-settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось сохранить настройки");
      result.textContent = "Настройки уведомлений сохранены.";
    } catch (error) {
      result.textContent = "Ошибка: " + error.message;
    }
  });
  $("creatorAccountForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      result = $("creatorAccountResult");
    result.textContent = "Сохраняем…";
    try {
      const r = await fetch("/api/account", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: f.get("username"),
            currentPassword: f.get("currentPassword"),
            newPassword: f.get("newPassword")
          })
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось изменить учётную запись");
      currentUser.username = d.user.username;
      result.textContent = "Логин и пароль обновлены.";
      e.currentTarget.elements.currentPassword.value = "";
      e.currentTarget.elements.newPassword.value = "";
    } catch (err) {
      result.textContent = "Ошибка: " + err.message;
    }
  });
  $("passwordChangeForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget,
      f = new FormData(form),
      currentPassword = String(f.get("currentPassword") || ""),
      newPassword = String(f.get("newPassword") || ""),
      confirmPassword = String(f.get("confirmPassword") || ""),
      result = $("passwordChangeResult");
    result.textContent = "";
    if (newPassword !== confirmPassword) {
      result.textContent = "Новые пароли не совпадают.";
      return;
    }
    if (newPassword.length < 10 || newPassword.length > 200) {
      result.textContent = "Новый пароль должен содержать от 10 до 200 символов.";
      return;
    }
    result.textContent = "Изменяем пароль…";
    try {
      const r = await fetch("/api/account/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ currentPassword, newPassword, confirmPassword })
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось изменить пароль");
      result.textContent = "Пароль успешно изменён.";
      form.reset();
    } catch (err) {
      result.textContent = "Ошибка: " + err.message;
    }
  });
  const orgKeys = [
    "companyName",
    "logo",
    "phone",
    "email",
    "telegram",
    "whatsapp",
    "max",
    "vk",
    "address",
    "website",
    "welcomeText",
    "timeZone"
  ];
  const orgIds = {
    companyName: "orgName",
    logo: "orgLogo",
    phone: "orgPhone",
    email: "orgEmail",
    telegram: "orgTelegram",
    whatsapp: "orgWhatsapp",
    max: "orgMax",
    vk: "orgVk",
    address: "orgAddress",
    website: "orgWebsite",
    welcomeText: "orgWelcomeText",
    timeZone: "orgTimeZone"
  };
  // Превью «Так увидит клиент» в настройках профиля и организации: пример подборки с несохранёнными
  // значениями из форм. Значения складываются по тем же правилам, что и на сервере (publicSettings).
  const SETTINGS_PREVIEW_COLLECTION = {
    id: "preview",
    title: "Пример подборки",
    template: "modern",
    offers: [
      {
        hotel: "Пример отеля 5*",
        location: "Турция, Кемер",
        date: "05.05.2027",
        nights: 7,
        adults: 2,
        meal: "Всё включено",
        price: "150 000",
        currency: "RUB",
        image: "/images/examples-podbor/crimea/planeta.webp"
      }
    ]
  };
  let settingsPreviewParts = null,
    settingsPreviewLoading = null;
  function settingsPreviewValues() {
    if (!settingsPreviewParts) return null;
    const role = settingsPreviewParts.role,
      organization = { ...settingsPreviewParts.organization },
      personal = { ...settingsPreviewParts.personal };
    if (role === "admin" && $("orgSettingsForm")?.dataset.loaded === "1") {
      Object.keys(organization).forEach((k) => {
        if (orgIds[k] && $(orgIds[k])) organization[k] = $(orgIds[k]).value.trim();
      });
      organization.allowManagerSocials = $("allowManagerSocials").checked;
      organization.allowManagerWelcomeText = $("allowManagerWelcomeText").checked;
    }
    if ($("settingsForm")?.dataset.loaded === "1") {
      Object.keys(personal).forEach((k) => {
        if (settingIds[k] && $(settingIds[k])) personal[k] = $(settingIds[k]).value.trim();
      });
      personal.managerPhoto = managerPhotoData;
    }
    if (role === "manager" && !organization.allowManagerSocials)
      ["telegram", "whatsapp", "max", "vk"].forEach((k) => (personal[k] = ""));
    if (role === "manager" && !organization.allowManagerWelcomeText) personal.welcomeText = "";
    const result = { ...organization, ...personal };
    result.welcomeText = String(personal.welcomeText || "").trim() || String(organization.welcomeText || "").trim();
    ["phone", "email", "telegram", "whatsapp", "max", "vk"].forEach(
      (k) => (result[k] = String(personal[k] || "").trim() || String(organization[k] || "").trim())
    );
    return result;
  }
  const settingsPreview = $("settingsPreviewScreen")
    ? createClientPreview($("settingsPreviewScreen"), () => {
        const settings = settingsPreviewValues();
        return settings ? { collection: SETTINGS_PREVIEW_COLLECTION, settings } : null;
      })
    : { update() {} };
  function syncSettingsPreview() {
    const box = $("settingsPreview");
    if (!box) return;
    const visible =
      ["admin", "manager"].includes(currentUser?.role) &&
      (!$("managerSettings").hidden || !$("organizationSettings").hidden);
    box.hidden = !visible;
    document.body.classList.toggle("tb10-has-settings-preview", visible);
    if (!visible) return;
    if (!settingsPreviewLoading)
      settingsPreviewLoading = fetch("/api/preview/settings")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          settingsPreviewParts = d?.previewParts || null;
          settingsPreview.update();
        })
        .catch(() => {});
    settingsPreview.update();
  }
  ["managerSettings", "organizationSettings"].forEach((id) => {
    if ($(id))
      new MutationObserver(syncSettingsPreview).observe($(id), { attributes: true, attributeFilter: ["hidden"] });
  });
  window.addEventListener("tb10-settings-preview", () => settingsPreview.update());
  ["settingsForm", "orgSettingsForm"].forEach((id) => {
    if (!$(id)) return;
    $(id).addEventListener("input", () => settingsPreview.update());
    $(id).addEventListener("change", () => settingsPreview.update());
  });
  function renderOrganizationUserUsage(usage = {}) {
    const box = $("orgUserUsage");
    if (!box) return;
    const count = Number(usage.userCount) || 0,
      limit = usage.userLimit,
      unlimited = usage.unlimited === true || limit === null || limit === undefined;
    const percent = unlimited ? 0 : Math.min(100, limit > 0 ? (count / limit) * 100 : 100);
    box.className =
      "organization-user-usage" +
      (usage.overLimit || (!unlimited && count >= limit) ? " is-limit" : "") +
      (unlimited ? " is-unlimited" : "");
    box.innerHTML = unlimited
      ? `<div class="organization-user-usage-heading"><strong>Доступное количество пользователей</strong><span>${count} пользователей · без ограничений</span></div><p>Для организации не установлен лимит пользователей.</p>`
      : `<div class="organization-user-usage-heading"><strong>Доступное количество пользователей</strong><span><b>${count}</b> из <b>${limit}</b></span></div><div class="organization-user-usage-track"><span style="width:${percent}%"></span></div><p>${usage.overLimit ? `Текущее количество пользователей превышает установленный лимит. Новых пользователей добавить нельзя.` : count >= limit ? `Лимит достигнут. Для добавления пользователей обратитесь к Создателю.` : percent >= 80 ? `Использовано ${Math.round(percent)}% лимита. Осталось мест: ${limit - count}.` : `Можно добавить ещё ${limit - count} ${limit - count === 1 ? "пользователя" : "пользователей"}.`}</p>`;
  }
  const mailProviders = {
    yandex: "Яндекс Почта",
    mail: "Почта Mail",
    gmail: "Gmail",
    custom: "Корпоративная почта (SMTP)"
  };
  let orgMailState = null,
    orgMailBusy = false;
  function renderOrgMail() {
    const s = orgMailState;
    const canEdit = !!currentUser.primaryAdmin && !orgMailBusy && !!s;
    const connected = !!s?.connected,
      enabled = connected && s.enabled;
    $("orgMailStatus").textContent = !s ? "Загрузка…" : connected ? "✓ Подключено" : "Не подключено";
    $("orgMailStatus").classList.toggle("on", connected);
    $("orgMailDefault").checked = !enabled;
    $("orgMailOwn").checked = enabled;
    $("orgMailDefault").disabled = !canEdit || !connected;
    $("orgMailOwn").disabled = !canEdit || !connected || !s.available;
    $("orgMailDefaultCard").classList.toggle("selected", !enabled);
    $("orgMailOwnCard").classList.toggle("selected", enabled);
    $("orgMailAccount").textContent = connected
      ? s.email + " · " + mailProviders[s.provider]
      : "Подключите почтовый ящик, чтобы отправлять письма со своего адреса.";
    $("orgMailConnect").hidden = connected || !currentUser.primaryAdmin;
    $("orgMailConnect").disabled = !canEdit || !s.available;
    $("orgMailActions").hidden = !connected || !currentUser.primaryAdmin;
    $("orgMailCheck").disabled = !canEdit || !s.available;
    $("orgMailChange").disabled = !canEdit || !s.available;
    $("orgMailDisconnect").disabled = !canEdit;
    $("orgMailHint").textContent = !currentUser.primaryAdmin
      ? "Подключение может изменить только основной администратор."
      : s && !s.available
        ? "Подключение почты временно недоступно. Обратитесь в поддержку TourBoard."
        : connected
          ? "Менеджеры не получают доступ к паролю. При отправке со своей почты ответы клиентов поступают на подключённый адрес."
          : "Настройка изменяет только отправителя подборок. Системные письма TourBoard останутся без изменений.";
  }
  async function mailRequest(method, payload) {
    const r = await fetch("/api/organization/mail", {
      method,
      cache: "no-store",
      ...(payload ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {})
    });
    const data = await r.json();
    if (!r.ok) throw Error(data.error || "Не удалось выполнить действие.");
    return data;
  }
  async function loadOrgMail() {
    try {
      orgMailState = await mailRequest("GET");
      $("orgMailResult").textContent = "";
    } catch (e) {
      orgMailState = null;
      $("orgMailResult").textContent = e.message;
    }
    renderOrgMail();
  }
  async function changeOrgMail(method, payload, message, result = $("orgMailResult")) {
    if (orgMailBusy) return false;
    orgMailBusy = true;
    result.textContent = "Пожалуйста, подождите…";
    renderOrgMail();
    try {
      orgMailState = await mailRequest(method, payload);
      result.textContent = message;
      return true;
    } catch (e) {
      result.textContent = e.message;
      return false;
    } finally {
      orgMailBusy = false;
      renderOrgMail();
    }
  }
  const orgMailDialog = $("orgMailDialog");
  function syncOrgMailDialog() {
    const provider = $("orgMailProvider").value,
      custom = provider === "custom";
    orgMailDialog.classList.toggle("is-custom", custom);
    $("orgMailCustomFields").hidden = !custom;
    for (const id of ["orgMailSmtpHost", "orgMailSmtpPort", "orgMailSmtpUser"]) $(id).disabled = !custom;
    $("orgMailSmtpHost").required = custom;
    $("orgMailHelp").hidden = custom;
    $("orgMailPasswordLabel").textContent = custom ? "Пароль SMTP" : "Пароль приложения";
    $("orgMailPassword").placeholder = custom ? "Введите пароль для SMTP" : "Введите пароль приложения";
    $("orgMailPassword").minLength = custom ? 1 : 8;
    $("orgMailTestPrefix").textContent = custom
      ? "Отправим тестовое письмо на "
      : "При подключении отправим тестовое письмо на ";
    $("orgMailTestSuffix").textContent = custom
      ? ". Если проверка пройдёт, подключим этот адрес."
      : ". Если проверка пройдёт, этот адрес станет отправителем подборок.";
    $("orgMailHelp").href =
      {
        mail: "https://help.mail.ru/mail/login/mailer/",
        yandex: "https://www.yandex.ru/support/yandex-360/business/mail/ru/mail-clients/others",
        gmail: "https://support.google.com/accounts/answer/185833?hl=ru"
      }[provider] || "https://tourboard.online/faq";
    $("orgMailPasswordHint").textContent = custom
      ? "Параметры и пароль SMTP уточните у провайдера. Только защищённое подключение. TourBoard не читает входящие письма."
      : provider === "gmail"
        ? "Включите двухэтапную аутентификацию Google и создайте пароль приложения из 16 символов. Не вводите обычный пароль от почты. TourBoard не будет читать входящие письма."
        : "Не вводите обычный пароль от почты. TourBoard не будет читать входящие письма.";
    $("orgMailTestAddress").textContent = $("orgMailAddress").value.trim() || "указанный адрес";
  }
  function showOrgMailDialog() {
    $("orgMailDialogTitle").textContent = orgMailState?.connected
      ? "Изменить подключение"
      : "Подключить почту организации";
    $("orgMailProvider").value = orgMailState?.provider || "yandex";
    $("orgMailAddress").value = orgMailState?.email || $("orgEmail").value;
    $("orgMailPassword").value = "";
    $("orgMailSmtpHost").value = orgMailState?.smtpHost || "";
    $("orgMailSmtpPort").value = String(orgMailState?.smtpPort || 465);
    $("orgMailSmtpUser").value = orgMailState?.smtpUser || "";
    $("orgMailDialogResult").textContent = "";
    syncOrgMailDialog();
    orgMailDialog.showModal();
  }
  $("orgMailConnect").onclick = $("orgMailChange").onclick = showOrgMailDialog;
  $("orgMailProvider").onchange = () => {
    $("orgMailPassword").value = "";
    syncOrgMailDialog();
  };
  $("orgMailAddress").oninput = syncOrgMailDialog;
  $("orgMailClose").onclick = $("orgMailCancel").onclick = () => {
    if (!orgMailBusy) orgMailDialog.close();
  };
  orgMailDialog.addEventListener("cancel", (e) => {
    if (orgMailBusy) e.preventDefault();
  });
  orgMailDialog.addEventListener("close", () => {
    $("orgMailPassword").value = "";
  });
  $("orgMailConnectForm").onsubmit = async (e) => {
    e.preventDefault();
    $("orgMailSubmit").disabled = true;
    const payload = {
      action: "connect",
      provider: $("orgMailProvider").value,
      email: $("orgMailAddress").value,
      password: $("orgMailPassword").value,
      ...($("orgMailProvider").value === "custom"
        ? {
            smtpHost: $("orgMailSmtpHost").value,
            smtpPort: Number($("orgMailSmtpPort").value),
            smtpUser: $("orgMailSmtpUser").value
          }
        : {})
    };
    $("orgMailPassword").value = "";
    const success = await changeOrgMail("POST", payload, "Подключено.", $("orgMailDialogResult"));
    $("orgMailSubmit").disabled = false;
    if (success) {
      orgMailDialog.close();
      $("orgMailResult").textContent = "Проверочное письмо принято почтовым сервером. Почта подключена.";
    } else $("orgMailPassword").focus();
  };
  $("orgMailDefault").onchange = () =>
    changeOrgMail("POST", { action: "mode", enabled: false }, "Подборки будут отправляться через TourBoard.");
  $("orgMailOwn").onchange = () =>
    changeOrgMail("POST", { action: "mode", enabled: true }, "Подборки будут отправляться с почты организации.");
  $("orgMailCheck").onclick = () =>
    changeOrgMail("POST", { action: "check" }, "Проверочное письмо принято почтовым сервером. Проверьте ящик.");
  $("orgMailDisconnect").onclick = () => {
    if (
      confirm(
        "Отключить почту? Сохранённый пароль подключения будет удалён, подборки будут отправляться через TourBoard."
      )
    )
      changeOrgMail(
        "DELETE",
        null,
        "Почта отключена. Для полной отмены доступа отзовите отдельный пароль SMTP или пароль приложения в настройках почты."
      );
  };
  async function loadOrgSettings() {
    try {
      const r = await fetch("/api/organization"),
        s = await r.json();
      if (!r.ok) throw Error(s.error);
      orgKeys.forEach((k) => ($(orgIds[k]).value = s[k] || ""));
      if (!currentUser.primaryAdmin) {
        $("orgEmail").readOnly = true;
        $("orgEmail").title = "Email организации может изменить только основной администратор.";
        $("orgEmailOwnerHint").hidden = false;
      }
      $("allowManagerSocials").checked = !!s.allowManagerSocials;
      $("emailCollectionBcc").checked = !!s.emailCollectionBcc;
      $("allowManagerWelcomeText").checked = !!s.allowManagerWelcomeText;
      $("orgSettingsForm").dataset.loaded = "1";
      window.dispatchEvent(new Event("tb10-settings-preview"));
      renderOrganizationUserUsage(s.userUsage);
      await loadOrgMail();
    } catch (e) {
      $("orgResult").textContent = "Не удалось загрузить: " + e.message;
    }
  }

  let tariffSwitchData = null,
    selectedTariffId = "";
  function formatTariffPrice(value) {
    return Number(value || 0).toLocaleString("ru-RU") + " ₽";
  }
  function renderTariffSwitchOptions() {
    const box = $("tariffSwitchOptions"),
      current = $("tariffSwitchCurrent"),
      button = $("createTariffChangeOrder");
    if (!box || !tariffSwitchData) return;
    const data = tariffSwitchData,
      period = Number(data.periodMonths || 1),
      currentTariff = data.currentTariff;
    current.textContent = currentTariff
      ? "Текущий тариф: " +
        currentTariff.name +
        " · период оплаты: " +
        period +
        " " +
        (period === 1 ? "месяц" : period < 5 ? "месяца" : "месяцев")
      : "Текущий тариф не определён.";
    const options = data.tariffs.filter((t) => t.id !== data.currentTariffId);
    if (!options.length) {
      box.innerHTML = '<p class="settings-hint">Других доступных тарифов пока нет.</p>';
      button.disabled = true;
      return;
    }
    box.innerHTML = options
      .map((t) => {
        const price = Number(t.periodPrices?.[String(period)] || 0),
          limit = Number(t.userLimit) || 0,
          templates = Array.isArray(t.availableTemplates) ? t.availableTemplates.length : 0;
        return (
          '<label class="tariff-switch-option' +
          (selectedTariffId === t.id ? " selected" : "") +
          '"><input type="radio" name="organizationTariffChoice" value="' +
          String(t.id).replace(
            /["&<>']/g,
            (c) => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;", "'": "&#39;" })[c]
          ) +
          '" ' +
          (selectedTariffId === t.id ? "checked" : "") +
          '><span class="tariff-switch-option-copy"><strong>' +
          String(t.name).replace(
            /[&<>"']/g,
            (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
          ) +
          "</strong><small>" +
          limit.toLocaleString("ru-RU") +
          " пользователей · " +
          templates +
          " шаблонов · " +
          (t.analyticsLevel === "advanced" ? "расширенная аналитика" : "базовая аналитика") +
          "</small></span><b>" +
          formatTariffPrice(price) +
          " <small>/ " +
          period +
          " мес.</small></b></label>"
        );
      })
      .join("");
    box.querySelectorAll('input[name="organizationTariffChoice"]').forEach((input) =>
      input.addEventListener("change", () => {
        selectedTariffId = input.value;
        renderTariffSwitchOptions();
      })
    );
    button.disabled = !selectedTariffId || !!data.pendingOrder || !!data.scheduledChange;
    if (data.pendingOrder) {
      button.disabled = true;
      button.textContent = "Заказ уже создан";
    } else if (data.scheduledChange) {
      button.disabled = true;
      button.textContent = "Изменение запланировано";
    } else button.textContent = "Создать заказ";
    const pending = $("tariffSwitchPending");
    if (data.pendingOrder) {
      pending.hidden = false;
      pending.innerHTML =
        "<strong>Заказ №" +
        String(data.pendingOrder.id).replace(/[&<>"']/g, "") +
        "</strong><p>Тариф: " +
        String(data.pendingOrder.tariffName || "Выбранный тариф").replace(/[&<>"']/g, "") +
        " · " +
        formatTariffPrice(data.pendingOrder.amount) +
        " · " +
        data.pendingOrder.periodMonths +
        ' мес.</p><p>Статус: ожидает оплаты.</p><button type="button" class="secondary" data-pay-order="' +
        String(data.pendingOrder.id).replace(/[^a-zA-Z0-9_-]/g, "") +
        '">Оплатить</button>';
      const payButton = pending.querySelector("[data-pay-order]");
      payButton?.addEventListener("click", async () => {
        payButton.disabled = true;
        payButton.textContent = "Открываем оплату…";
        try {
          const response = await fetch(
              "/api/organization/orders/" + encodeURIComponent(data.pendingOrder.id) + "/payment",
              { method: "POST", headers: { Accept: "application/json" } }
            ),
            payment = await response.json();
          if (!response.ok) throw Error(payment.error || "Не удалось начать оплату");
          location.assign(payment.paymentUrl);
        } catch (error) {
          payButton.disabled = false;
          payButton.textContent = "Повторить оплату";
          $("tariffSwitchResult").textContent = error.message;
        }
      });
    } else {
      pending.hidden = true;
      pending.innerHTML = "";
    }
    if (data.scheduledChange) {
      const scheduled = data.tariffs.find((t) => t.id === data.scheduledChange.tariffId);
      current.textContent +=
        " Запланировано изменение на тариф «" +
        (scheduled?.name || "") +
        "» с " +
        new Date(data.scheduledChange.effectiveAt).toLocaleDateString("ru-RU") +
        ".";
    }
  }
  async function loadTariffSwitchOptions() {
    const box = $("tariffSwitchOptions");
    if (!box) return;
    try {
      const r = await fetch("/api/organization/tariff-change"),
        data = await r.json();
      if (!r.ok) throw Error(data.error);
      tariffSwitchData = data;
      selectedTariffId = "";
      renderTariffSwitchOptions();
      if (data.pendingOrder) {
        $("tariffSwitchResult").textContent = "У вас есть незавершённый заказ на смену тарифа.";
      }
    } catch (error) {
      box.textContent = "Не удалось загрузить тарифы: " + error.message;
    }
  }
  $("createTariffChangeOrder").addEventListener("click", async () => {
    const result = $("tariffSwitchResult"),
      button = $("createTariffChangeOrder");
    if (!selectedTariffId || button.disabled) return;
    button.disabled = true;
    result.textContent = "Создаём заказ…";
    try {
      const r = await fetch("/api/organization/tariff-change", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tariffId: selectedTariffId })
        }),
        data = await r.json();
      if (!r.ok) throw Error(data.error);
      if (data.mode === "immediate_free") {
        result.textContent = "Тариф изменён на «" + data.tariffName + "».";
        await loadTariffSwitchOptions();
        return;
      }
      result.textContent =
        "Заказ №" +
        data.orderId +
        " создан на сумму " +
        formatTariffPrice(data.amount) +
        ". Нажмите «Оплатить», чтобы перейти к форме Т-Банка.";
      await loadTariffSwitchOptions();
    } catch (error) {
      result.textContent = "Не удалось создать заказ: " + error.message;
      button.disabled = false;
    }
  });
  async function loadAutoRenewalSettings() {
    const status = $("autoRenewStatus");
    if (!status) return;
    try {
      const period = Number($("autoRenewPeriod").value || 1),
        r = await fetch("/api/organization/auto-renew?periodMonths=" + period),
        data = await r.json();
      if (!r.ok) throw Error(data.error);
      $("autoRenewPrice").textContent = Number(data.currentPrice || 0).toLocaleString("ru-RU") + " ₽";
      $("autoRenewDate").textContent = data.nextChargeAt ? new Date(data.nextChargeAt).toLocaleString("ru-RU") : "—";
      $("autoRenewConsent").checked = !!data.enabled;
      $("autoRenewConsent").disabled = !!data.enabled;
      $("autoRenewPeriod").disabled = !!data.enabled;
      $("saveAutoRenew").hidden = !!data.enabled;
      $("disableAutoRenew").hidden = !data.enabled;
      status.textContent = data.enabled
        ? data.status === "awaiting_payment"
          ? "Автопродление включено. Заказ продления подготовлен и ожидает подключения оплаты."
          : "Автопродление включено. Следующая дата продления: " +
            (data.nextChargeAt ? new Date(data.nextChargeAt).toLocaleString("ru-RU") : "дата окончания доступа") +
            "."
        : "Автопродление выключено. Без вашего согласия повторные заказы не создаются.";
    } catch (error) {
      status.textContent = "Не удалось загрузить настройки: " + error.message;
    }
  }
  $("autoRenewPeriod").addEventListener("change", loadAutoRenewalSettings);
  $("saveAutoRenew").addEventListener("click", async () => {
    const result = $("autoRenewResult");
    if (!$("autoRenewConsent").checked) {
      result.textContent = "Для включения необходимо подтвердить согласие.";
      return;
    }
    result.textContent = "Сохраняем согласие…";
    try {
      const r = await fetch("/api/organization/auto-renew", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: true, periodMonths: Number($("autoRenewPeriod").value) })
        }),
        data = await r.json();
      if (!r.ok) throw Error(data.error);
      result.textContent = data.message || "Автопродление включено.";
      await loadAutoRenewalSettings();
    } catch (error) {
      result.textContent = "Не удалось включить автопродление: " + error.message;
    }
  });
  $("disableAutoRenew").addEventListener("click", async () => {
    const result = $("autoRenewResult");
    if (!confirm("Отключить автопродление? Уже оплаченный период сохранится.")) return;
    result.textContent = "Отключаем…";
    try {
      const r = await fetch("/api/organization/auto-renew", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled: false })
        }),
        data = await r.json();
      if (!r.ok) throw Error(data.error);
      result.textContent = data.message || "Автопродление отключено.";
      await loadAutoRenewalSettings();
    } catch (error) {
      result.textContent = "Не удалось отключить автопродление: " + error.message;
    }
  });

  $("orgSettingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {};
    orgKeys.forEach((k) => (payload[k] = $(orgIds[k]).value.trim()));
    payload.allowManagerSocials = $("allowManagerSocials").checked;
    payload.emailCollectionBcc = $("emailCollectionBcc").checked;
    payload.allowManagerWelcomeText = $("allowManagerWelcomeText").checked;
    const result = $("orgResult");
    result.textContent = "Сохраняем…";
    try {
      const r = await fetch("/api/organization", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error);
      result.textContent = "Настройки организации сохранены.";
    } catch (err) {
      result.textContent = "Не удалось сохранить: " + err.message;
    }
  });

  function renderClients() {
    const box = $("clientList"),
      q = $("clientSearch").value.trim().toLowerCase(),
      list = clientData.filter((c) => [c.name, c.phone, c.email].join(" ").toLowerCase().includes(q));
    if (!list.length) {
      box.innerHTML = clientData.length
        ? '<div class="empty-state">Клиенты по запросу не найдены.</div>'
        : '<div class="empty-state">Клиентов пока нет. Нажмите «Создать», чтобы добавить первого.</div>';
      return;
    }
    box.innerHTML = list
      .map(
        (c) =>
          `<div class="client-row"><div class="client-row-info"><h4>${esc(c.name || "Клиент без имени")}</h4><div class="client-contacts">${c.phone ? `<span>Телефон: ${esc(c.phone)}</span>` : ""}${c.email ? `<span>Email: ${esc(c.email)}</span>` : ""}</div></div><div class="client-row-actions"><small>${new Date(c.createdAt).toLocaleDateString("ru-RU")}</small><button type="button" class="secondary client-edit-button" data-client-edit="${esc(c.id)}">Изменить</button><button type="button" class="danger client-delete-button" data-client-delete="${esc(c.id)}">Удалить</button></div></div>`
      )
      .join("");
  }
  async function deleteClient(clientId) {
    const client = clientData.find((c) => c.id === clientId);
    if (!client) return;
    const label = client.name || client.phone || client.email || "этого клиента";
    if (!confirm("Удалить клиента «" + label + "»? Связанные подборки останутся, но будут отвязаны от клиента."))
      return;
    try {
      const r = await fetch("/api/clients/" + encodeURIComponent(clientId), { method: "DELETE" }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось удалить клиента");
      await loadClients();
      await loadClientOptions();
    } catch (e) {
      alert("Ошибка удаления клиента: " + e.message);
    }
  }
  function openClientEdit(clientId) {
    const client = clientData.find((c) => c.id === clientId);
    if (!client) return;
    const modal = $("clientEditModal"),
      form = $("clientEditForm");
    form.elements.clientId.value = client.id;
    form.elements.name.value = client.name || "";
    form.elements.email.value = client.email || "";
    form.elements.phone.value = client.phone || "";
    window.TBPhoneMask?.refresh(form);
    $("clientEditResult").textContent = "";
    modal.hidden = false;
    document.body.classList.add("modal-open");
    form.elements.name.focus();
  }
  function closeClientEdit() {
    $("clientEditModal").hidden = true;
    document.body.classList.remove("modal-open");
    $("clientEditForm").reset();
    $("clientEditResult").textContent = "";
  }
  $("clientList").addEventListener("click", (e) => {
    const deleteButton = e.target.closest("[data-client-delete]");
    if (deleteButton) {
      deleteClient(deleteButton.dataset.clientDelete);
      return;
    }
    const button = e.target.closest("[data-client-edit]");
    if (button) openClientEdit(button.dataset.clientEdit);
  });
  $("clientEditClose").addEventListener("click", closeClientEdit);
  $("clientEditCancel").addEventListener("click", closeClientEdit);
  $("clientEditModal").addEventListener("click", (e) => {
    if (e.target === $("clientEditModal")) closeClientEdit();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("clientEditModal").hidden) closeClientEdit();
  });
  $("clientEditForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget,
      data = new FormData(form),
      id = String(data.get("clientId") || ""),
      result = $("clientEditResult"),
      payload = { name: data.get("name"), email: data.get("email"), phone: data.get("phone") };
    if (!Object.values(payload).some((v) => String(v || "").trim())) {
      result.textContent = "Заполните хотя бы одно поле.";
      return;
    }
    const save = $("clientEditSave");
    save.disabled = true;
    result.textContent = "Сохраняем…";
    try {
      const r = await fetch("/api/clients/" + encodeURIComponent(id), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось сохранить клиента");
      result.textContent = "Изменения сохранены.";
      await loadClients();
      await loadClientOptions();
      setTimeout(closeClientEdit, 350);
    } catch (err) {
      result.textContent = err.message;
    } finally {
      save.disabled = false;
    }
  });
  let clientOptionsRequest = 0;
  async function loadClientOptions(selected = "", fromCrm = false) {
    const select = $("collectionClientSelect");
    if (!select || !["admin", "manager"].includes(currentUser.role)) return;
    const request = ++clientOptionsRequest;
    if (fromCrm) select.disabled = true;
    try {
      const r = await fetch("/api/clients"),
        data = await r.json();
      if (!r.ok) throw Error(data.error || "Не удалось загрузить клиентов");
      let available = data.some((c) => c.id === selected);
      if (fromCrm && available) {
        const profile = await fetch("/api/crm/clients/" + encodeURIComponent(selected) + "/profile");
        available = profile.ok && !(await profile.json()).archivedAt;
      }
      if (request !== clientOptionsRequest) return;
      select.innerHTML =
        '<option value="">Клиент не выбран</option>' +
        data
          .map(
            (c) =>
              `<option value="${esc(c.id)}">${esc(c.name || "Клиент без имени")}${c.phone ? " · " + esc(c.phone) : ""}${c.email ? " · " + esc(c.email) : ""}</option>`
          )
          .join("");
      select.value = available ? selected : "";
      if (fromCrm && !available) setResult("Клиент из CRM недоступен. Выберите другого клиента из списка.");
      if (fromCrm) select.dispatchEvent(new Event("change", { bubbles: true }));
    } catch (e) {
      if (request !== clientOptionsRequest) return;
      select.innerHTML = '<option value="">Не удалось загрузить клиентов</option>';
      if (fromCrm) setResult("Не удалось выбрать клиента из CRM. Попробуйте ещё раз.");
    } finally {
      if (request === clientOptionsRequest) select.disabled = document.body.classList.contains("subscription-readonly");
    }
  }
  async function loadClients() {
    const box = $("clientList");
    if (!box) return;
    box.textContent = "Загружаем клиентов…";
    try {
      const r = await fetch("/api/clients"),
        data = await r.json();
      if (!r.ok) throw Error(data.error || "Не удалось загрузить клиентов");
      clientData = data;
      renderClients();
    } catch (e) {
      box.textContent = "Ошибка: " + e.message;
    }
  }
  if (currentUser.role === "admin") {
    window.TBClientTransfer.mount($("clientTransfer"), {
      allowImport: !subscriptionAccess?.restricted,
      onImported: async () => {
        await loadClients();
        await loadClientOptions();
      }
    });
  }
  $("clientSearch").addEventListener("input", renderClients);
  $("createClientButton").addEventListener("click", () => {
    $("clientCreateForm").hidden = false;
    $("clientCreateForm").scrollIntoView({ behavior: "smooth", block: "nearest" });
    $("clientCreateForm").elements.name.focus();
  });
  $("cancelClientCreate").addEventListener("click", () => {
    $("clientCreateForm").reset();
    $("clientCreateForm").hidden = true;
    $("clientCreateResult").textContent = "";
  });
  $("clientCreateForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget,
      data = new FormData(form),
      result = $("clientCreateResult"),
      payload = { name: data.get("name"), phone: data.get("phone"), email: data.get("email") };
    if (!Object.values(payload).some((v) => String(v || "").trim())) {
      result.textContent = "Заполните хотя бы одно поле.";
      return;
    }
    result.textContent = "Сохраняем…";
    try {
      const r = await fetch("/api/clients", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось сохранить клиента");
      result.textContent = "Клиент сохранён.";
      form.reset();
      await loadClients();
      await loadClientOptions();
    } catch (err) {
      result.textContent = err.message;
    }
  });

  async function loadManagers() {
    const box = $("managerList");
    box.textContent = "Загружаем список…";
    try {
      const r = await fetch("/api/managers?includeOwner=1"),
        list = await r.json();
      if (!r.ok) throw Error(list.error || "Ошибка загрузки");
      if (!list.length) {
        box.innerHTML = '<div class="empty">Сотрудники ещё не созданы.</div>';
        return;
      }
      const readonly = subscriptionAccess?.restricted;
      box.innerHTML = list
        .map((m) => {
          const protectedOwner = m.primaryAdmin;
          const own = m.id === currentUser.id;
          return `<div class="manager-account-row"><div><strong>${esc(m.name || m.username)}${own ? " (вы)" : ""}</strong>
          <small>Логин: ${esc(m.username)}${m.managerId ? " · ID менеджера: " + esc(m.managerId) : ""} · ID пользователя: ${esc(m.id)}</small>
          <small>${protectedOwner ? "Основной администратор организации" : "Создан: " + esc(new Date(m.createdAt).toLocaleString("ru-RU"))}</small></div>
          <div class="manager-account-actions"><label class="manager-role-field">Роль
          <select class="manager-role-select" aria-label="Роль сотрудника ${esc(m.name || m.username)}" data-manager-id="${esc(m.id)}" data-manager-name="${esc(m.name || m.username)}" data-role="${esc(m.role)}" ${protectedOwner || readonly ? "disabled" : ""}>
            <option value="manager" ${m.role === "manager" ? "selected" : ""}>Менеджер</option>
            <option value="admin" ${m.role === "admin" ? "selected" : ""}>Администратор</option>
          </select></label>
          ${protectedOwner ? '<span class="meta">Не изменяется</span>' : own ? '<span class="meta">Ваш аккаунт</span>' : `<button type="button" class="secondary manager-delete-button" data-manager-id="${esc(m.id)}" data-manager-name="${esc(m.name || m.username)}" ${readonly ? "disabled" : ""}>Удалить</button>`}</div></div>`;
        })
        .join("");
    } catch (e) {
      box.textContent = "Не удалось загрузить менеджеров: " + e.message;
    }
  }
  $("managerList").addEventListener("change", async (e) => {
    const select = e.target.closest(".manager-role-select");
    if (!select || select.disabled) return;
    const previousRole = select.dataset.role,
      role = select.value;
    if (role === previousRole) return;
    const label = role === "admin" ? "Администратор" : "Менеджер";
    const own = select.dataset.managerId === currentUser.id;
    const details =
      role === "admin"
        ? "Сотруднику станут доступны настройки организации, сделки и финансовые данные."
        : "Административные права сотрудника будут отозваны. Его данные сохранятся.";
    if (!confirm(`Изменить роль «${select.dataset.managerName}» на «${label}»?\n\n${details}`)) {
      select.value = previousRole;
      return;
    }
    select.disabled = true;
    const result = $("managerRoleResult");
    result.textContent = "Сохраняем роль…";
    try {
      const r = await fetch("/api/managers/" + encodeURIComponent(select.dataset.managerId) + "/role", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, expectedRole: previousRole, confirmed: true })
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось изменить роль");
      result.textContent = "Роль сотрудника изменена.";
      if (own) {
        location.hash = "managerSettings";
        location.reload();
        return;
      }
      await loadManagers();
    } catch (err) {
      result.textContent = "Ошибка: " + err.message;
      await loadManagers();
    }
  });
  $("managerList").addEventListener("click", async (e) => {
    const button = e.target.closest(".manager-delete-button");
    if (!button) return;
    const managerName = button.dataset.managerName || "этого менеджера";
    if (!confirm(`Удалить менеджера «${managerName}»? Его подборки будут переданы вам и останутся доступными.`)) return;
    button.disabled = true;
    button.textContent = "Удаляем…";
    try {
      const r = await fetch("/api/managers/" + encodeURIComponent(button.dataset.managerId), { method: "DELETE" }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось удалить менеджера");
      await loadManagers();
    } catch (err) {
      button.disabled = false;
      button.textContent = "Удалить";
      alert("Ошибка: " + err.message);
    }
  });
  $("refreshManagers").addEventListener("click", loadManagers);
  $("managerCreateForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      result = $("managerCreateResult");
    result.textContent = "Создаём менеджера…";
    try {
      const r = await fetch("/api/managers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: f.get("name"), username: f.get("username"), password: f.get("password") })
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось создать менеджера");
      result.textContent = `Менеджер создан. Уникальный ID: ${d.user.managerId}`;
      e.currentTarget.reset();
      loadManagers();
    } catch (err) {
      result.textContent = "Ошибка: " + err.message;
    }
  });

  const userRoleSelect = $("newUserRole");
  function syncNewUserRole() {
    const manager = userRoleSelect.value === "manager";
    $("newUserCompanyField").hidden = manager;
    $("newUserTariffField").hidden = manager;
    $("newUserExpiryField").hidden = manager;
    $("newUserPeriodField").hidden = manager;
    $("newUserTimeZoneField").hidden = manager;
    $("newUserAdminField").hidden = !manager;
    $("userCreateForm").elements.companyName.required = !manager;
    $("userCreateForm").elements.tariffId.required = !manager;
    $("userCreateForm").elements.periodMonths.required = !manager;
    $("userCreateForm").elements.adminId.required = manager;
  }
  userRoleSelect.addEventListener("change", syncNewUserRole);
  syncNewUserRole();
  let userDirectory = [];
  function renderUsers() {
    const box = $("userList");
    if (!userDirectory.length) {
      box.innerHTML = '<div class="empty">Пользователи ещё не созданы.</div>';
      return;
    }
    box.innerHTML = userDirectory
      .map(
        (u) =>
          `<div class="manager-account-row"><div><strong>${esc(u.name || u.username)} · ${u.role === "admin" ? "Администратор" : "Менеджер"}</strong><small>Логин: ${esc(u.username)} · ID пользователя: ${esc(u.id)}</small>${!u.primaryAdmin ? `<small>ID менеджера: ${esc(u.managerId || "")} · Администратор: ${esc(u.adminName || u.adminId)} (${esc(u.adminId)})</small>` : `<small>ID администратора: ${esc(u.id)}</small>`}</div></div>`
      )
      .join("");
  }
  async function loadUsers() {
    const box = $("userList");
    box.textContent = "Загружаем пользователей…";
    try {
      const r = await fetch("/api/users"),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Ошибка загрузки");
      userDirectory = d;
      const admins = d.filter((u) => u.primaryAdmin);
      $("newUserAdminId").innerHTML =
        '<option value="">Выберите администратора…</option>' +
        admins.map((a) => `<option value="${esc(a.id)}">${esc(a.name || a.username)} — ${esc(a.id)}</option>`).join("");
      renderUsers();
    } catch (e) {
      box.textContent = "Не удалось загрузить пользователей: " + e.message;
    }
  }
  $("refreshUsers").addEventListener("click", loadUsers);
  $("userCreateForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      role = f.get("role"),
      payload = {
        role,
        name: f.get("name"),
        username: f.get("username"),
        password: f.get("password"),
        companyName: f.get("companyName"),
        adminId: f.get("adminId"),
        tariffId: f.get("tariffId"),
        accessExpiresAt: f.get("accessExpiresAt"),
        periodMonths: Number(f.get("periodMonths")),
        timeZone: f.get("timeZone")
      },
      result = $("userCreateResult");
    result.textContent = "Создаём пользователя…";
    try {
      const r = await fetch("/api/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось создать пользователя");
      result.textContent = `Пользователь создан: ${d.user.name || d.user.username}. ${d.user.role === "manager" ? "ID менеджера: " + d.user.managerId + "; привязан к администратору " + d.user.adminId : "ID администратора: " + d.user.id}`;
      e.currentTarget.reset();
      syncNewUserRole();
      await loadUsers();
    } catch (err) {
      result.textContent = "Ошибка: " + err.message;
    }
  });
  let organizationsCache = [];
  // Only legacy organizations without an assigned tariff can set a manual limit.
  function organizationLimitForm(o) {
    if (o.tariffId) return "";
    return `<form class="organization-limit-form" data-organization-id="${esc(o.id)}"><strong class="organization-limit-title">Максимальное количество пользователей</strong><label class="organization-limit-input"><input name="userLimit" aria-label="Максимальное количество пользователей" type="number" min="1" max="10000" step="1" required value="${o.unlimited ? 1 : Number(o.userLimit)}" ${o.unlimited ? "disabled" : ""}></label><label class="checkbox-setting organization-limit-unlimited"><input type="checkbox" name="unlimited" ${o.unlimited ? "checked" : ""}>Без ограничений</label><button type="submit" class="secondary organization-limit-save">Сохранить лимит</button><span class="organization-limit-result" aria-live="polite"></span></form>`;
  }
  function drawOrganizations() {
    const query = $("organizationSearch").value.trim().toLocaleLowerCase("ru-RU"),
      box = $("organizationList");
    const list = organizationsCache.filter((o) =>
      String(o.name || "")
        .toLocaleLowerCase("ru-RU")
        .includes(query)
    );
    if (!list.length) {
      box.innerHTML = '<div class="empty">Организации не найдены.</div>';
      return;
    }
    box.innerHTML = list
      .map(
        (o) =>
          `<article class="organization-row"><div class="organization-summary"><div class="organization-heading"><h4>${esc(o.name)}</h4><span class="organization-user-count${o.overLimit ? " is-over-limit" : ""}">${Number(o.userCount) || 1} / ${o.unlimited ? "∞" : Number(o.userLimit)} польз.${o.overLimit ? " · превышен" : ""}</span></div><div class="meta">Администратор: ${esc(o.adminName)} · логин: ${esc(o.adminUsername)}</div><div class="meta">Тариф: <strong>${esc(o.tariffName || "Не назначен")}</strong>${o.tariffStatus === "archived" ? " · архивный" : ""} · Доступ до: ${o.accessExpiresAt ? new Date(o.accessExpiresAt).toLocaleDateString("ru-RU", { timeZone: o.timeZone || "Europe/Moscow" }) : "без срока"}${o.accessStatus === "grace" ? ' · <span class="limit-warning">Льготный период</span>' : o.accessExpired ? ' · <span class="limit-warning">Доступ приостановлен</span>' : ""}</div></div><details class="organization-details"><summary>Тариф и управление доступом</summary><div class="organization-details-body">${organizationLimitForm(o)}<button type="button" class="secondary organization-history-toggle" data-organization-id="${esc(o.id)}">История тарифов</button><div class="organization-tariff-history" data-history-for="${esc(o.id)}" hidden></div>${o.pendingTariffChange ? '<div class="meta limit-warning">Запланировано понижение до «' + esc(o.pendingTariffChange.tariffName) + "» · " + esc(new Date(o.pendingTariffChange.effectiveAt).toLocaleString("ru-RU", { timeZone: o.timeZone || "Europe/Moscow" })) + ' <button type="button" class="secondary organization-tariff-cancel" data-organization-id="' + esc(o.id) + '">Отменить понижение</button></div>' : ""}<form class="organization-tariff-form" data-organization-id="${esc(o.id)}"><label>Тариф<select name="tariffId" required><option value="">Выберите тариф…</option>${tariffsCache
            .filter((t) => t.status === "active")
            .map(
              (t) =>
                '<option value="' +
                esc(t.id) +
                '"' +
                (t.id === o.tariffId ? " selected" : "") +
                '">' +
                esc(t.name) +
                "</option>"
            )
            .join(
              ""
            )}</select></label><label>Оплачен до<input name="accessExpiresAt" type="date" value="${o.accessExpiresAt ? String(o.accessExpiresAt).slice(0, 10) : ""}"></label>${o.paidPeriodMonths ? `<div class="meta">Оплаченный период: ${Number(o.paidPeriodMonths)} мес.</div>` : `<label>Исходный оплаченный период<select name="periodMonths" required><option value="">Укажите период…</option><option value="1">1 месяц</option><option value="3">3 месяца</option><option value="6">6 месяцев</option><option value="12">12 месяцев</option></select></label>`}<button type="submit" class="secondary">Применить тариф</button><span class="organization-tariff-result" aria-live="polite"></span></form><div class="meta">Тип доступа: <strong>${o.accessType === "free" ? "Бесплатный" : o.accessType === "trial" ? "Пробный" : "Оплаченный"}</strong>${o.accessType === "free" && o.freeAccessReason ? " · Причина: " + esc(o.freeAccessReason) : ""}</div>${o.accessType === "trial" && o.accessStatus === "active" && Number(o.trialExtensionDaysRemaining) > 0 ? `<form class="organization-trial-extension-form" data-organization-id="${esc(o.id)}"><strong>Продлить пробный период</strong><label>Дополнительные дни (осталось ${Number(o.trialExtensionDaysRemaining)})<input name="days" type="number" min="1" max="${Number(o.trialExtensionDaysRemaining)}" value="${Math.min(7, Number(o.trialExtensionDaysRemaining))}" required></label><button type="submit" class="secondary">Продлить пробный период</button><span class="organization-trial-extension-result" aria-live="polite"></span></form>` : ""}${(() => {
            const pa = o.crmPilotAccess,
              active = pa && pa.enabled === true && new Date(pa.expiresAt) > new Date();
            return `<div class="organization-crm-pilot" data-organization-id="${esc(o.id)}"><strong>Пилотный доступ к CRM</strong>${active ? `<div class="meta">Включён до ${esc(new Date(pa.expiresAt).toLocaleDateString("ru-RU"))} · ${esc(pa.reason || "")}</div><button type="button" class="secondary organization-crm-pilot-revoke" data-organization-id="${esc(o.id)}">Отозвать пилотный доступ</button>` : `<div class="meta">${pa && pa.enabled === false ? "Отозван " + esc(new Date(pa.revokedAt || Date.now()).toLocaleDateString("ru-RU")) : pa ? "Истёк " + esc(new Date(pa.expiresAt).toLocaleDateString("ru-RU")) : "Не выдавался"}. CRM также доступна в пробном периоде и на тарифах «Команда» и «Агентство».</div><form class="organization-crm-pilot-form" data-organization-id="${esc(o.id)}"><label>Основание<input name="reason" maxlength="500" required placeholder="Например, пилот по договорённости"></label><label>Действует до<input name="expiresAt" type="date" required min="${new Date(Date.now() + 86400000).toISOString().slice(0, 10)}"></label><button type="submit" class="secondary">Включить CRM</button></form>`}<span class="organization-crm-pilot-result" aria-live="polite"></span></div>`;
          })()}<button type="button" class="secondary organization-access-history-toggle" data-organization-id="${esc(o.id)}">История доступа</button><div class="organization-access-history" data-access-history-for="${esc(o.id)}" hidden></div><form class="organization-free-access-form" data-organization-id="${esc(o.id)}"><strong>Бесплатно предоставить доступ</strong><label>Тариф<select name="tariffId" required><option value="">Выберите тариф…</option>${tariffsCache
            .filter((t) => t.status === "active")
            .map(
              (t) =>
                '<option value="' +
                esc(t.id) +
                '"' +
                (t.id === o.tariffId ? " selected" : "") +
                ">" +
                esc(t.name) +
                "</option>"
            )
            .join(
              ""
            )}</select></label><label>Дата и время окончания<input name="expiresAt" type="datetime-local" required></label><label>Причина предоставления<textarea name="reason" rows="2" maxlength="1000" required placeholder="Укажите основание для бесплатного доступа"></textarea></label><button type="submit" class="secondary">Предоставить бесплатный доступ</button><span class="organization-free-access-result" aria-live="polite"></span></form>${o.accessType === "free" && o.accessStatus === "active" && !o.freeAccessTerminatedAt ? '<form class="organization-free-termination-form" data-organization-id="' + esc(o.id) + '"><strong>Досрочно прекратить бесплатный доступ</strong><label>Причина прекращения<textarea name="reason" rows="2" maxlength="1000" required></textarea></label><label class="checkbox-setting"><input type="checkbox" name="confirmed" required>Подтверждаю досрочное прекращение доступа</label><button type="submit" class="secondary">Прекратить бесплатный доступ</button><span class="organization-free-termination-result" aria-live="polite"></span></form>' : ""}${o.accessType !== "free" && o.accessType !== "trial" && o.accessStatus === "active" && o.accessExpiresAt && !o.paidAccessTerminationMode ? '<form class="organization-paid-termination-form" data-organization-id="' + esc(o.id) + '"><strong>Досрочно прекратить оплаченный доступ</strong><label>Сценарий<select name="mode" required><option value="grace">Обычное прекращение — 3 дня льготного периода</option><option value="immediate">Серьёзное нарушение — немедленная блокировка</option></select></label><label>Причина<textarea name="reason" rows="2" maxlength="1000" required></textarea></label><label class="checkbox-setting"><input type="checkbox" name="confirmed" required>Подтверждаю досрочное прекращение оплаченного доступа</label><button type="submit" class="secondary">Прекратить оплаченный доступ</button><span class="organization-paid-termination-result" aria-live="polite"></span></form>' : ""}${o.paidAccessTerminationMode ? '<form class="organization-paid-restore-form" data-organization-id="' + esc(o.id) + '"><strong>Восстановить доступ</strong><div class="meta">Досрочное прекращение: ' + esc(o.paidAccessTerminationMode === "immediate" ? "немедленная блокировка" : "льготный период 3 дня") + " · " + esc(o.paidAccessTerminationReason || "Без причины") + '</div><label>Причина восстановления<textarea name="reason" rows="2" maxlength="1000" required></textarea></label><label class="checkbox-setting"><input type="checkbox" name="confirmed" required>Подтверждаю восстановление доступа</label><button type="submit" class="secondary">Восстановить доступ</button><span class="organization-paid-restore-result" aria-live="polite"></span></form>' : ""}</div></details><details class="organization-details"><summary>Контактная информация</summary><div class="organization-details-body"><div class="organization-contacts"><span>Телефон: ${esc(o.phone || "—")}</span><span>Email: ${esc(o.email || "—")}</span><span>Сайт: ${esc(o.website || "—")}</span><span>Telegram: ${esc(o.telegram || "—")}</span><span>WhatsApp: ${esc(o.whatsapp || "—")}</span><span>MAX: ${esc(o.max || "—")}</span><span>VK: ${esc(o.vk || "—")}</span></div></div></details><details class="organization-details organization-danger-details"><summary>Архив и удаление организации</summary><div class="organization-details-body organization-delete-tools"><a class="button secondary organization-archive-button" href="/api/organizations/${encodeURIComponent(o.id)}/archive">Скачать архив организации</a><form class="organization-delete-form" data-organization-id="${esc(o.id)}"><strong>Необратимое удаление организации</strong><label>Для подтверждения повторно введите название организации<input name="organizationName" required autocomplete="off" placeholder="${esc(o.name)}"></label><label class="checkbox-setting"><input type="checkbox" name="confirmed" required>Подтверждаю полное удаление организации и связанных данных</label><button type="submit" class="secondary">Удалить организацию навсегда</button><span class="organization-delete-result" aria-live="polite"></span></form></div></details></article>`
      )
      .join("");
  }
  let creatorEventsPage = 1,
    creatorEventsTotal = 0,
    creatorEventsPageSize = 50,
    creatorEventsLoadedFilters = false;
  function creatorEventFilterParams() {
    const params = new URLSearchParams(),
      organizationId = $("creatorEventOrganization").value,
      eventType = $("creatorEventType").value,
      from = $("creatorEventFrom").value,
      to = $("creatorEventTo").value;
    if (organizationId) params.set("organizationId", organizationId);
    if (eventType) params.set("eventType", eventType);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return params;
  }
  function renderCreatorEvents(items) {
    const box = $("creatorEventsList");
    if (!items.length) {
      box.innerHTML = '<div class="empty">Событий по выбранным фильтрам не найдено.</div>';
      return;
    }
    const labels = {
      organization_created: "Создание организации",
      organization_deleted: "Удаление организации",
      organization_user_role_changed: "Изменение роли сотрудника",
      trial_activation_email_sent: "Напоминание после регистрации",
      organization_tariff_assigned: "Назначение тарифа",
      tariff_created: "Создание тарифа",
      tariff_updated: "Изменение условий тарифа",
      tariff_archived: "Архивирование тарифа",
      tariff_restored: "Восстановление тарифа",
      organization_free_access_granted: "Предоставление бесплатного доступа",
      organization_free_access_terminated: "Прекращение бесплатного доступа",
      organization_paid_access_terminated: "Досрочное прекращение оплаченного доступа",
      organization_paid_access_restored: "Восстановление оплаченного доступа",
      organization_access_updated: "Изменение доступа",
      organization_access_restored: "Восстановление доступа",
      organization_paid_access_created: "Создание оплаченного доступа",
      organization_paid_access_updated: "Изменение оплаченного доступа",
      organization_paid_access_expired: "Окончание оплаченного периода",
      organization_free_access_expired: "Окончание бесплатного доступа",
      organization_trial_access_expired: "Окончание пробного периода",
      organization_trial_access_granted: "Предоставление пробного периода",
      organization_trial_access_extended: "Продление пробного периода",
      order_created: "Создание заказа",
      paid_period_ended: "Окончание оплаченного периода",
      access_suspended: "Приостановка доступа",
      creator_notification_sent: "Отправка уведомления Создателю",
      subscription_notification_manually_confirmed: "Подтверждение отправки уведомления",
      subscription_notification_manual_retry: "Ручной повтор уведомления"
    };
    box.innerHTML = items
      .map((item) => {
        const label = labels[item.event_type] || item.event_type || "Событие",
          date = item.occurred_at ? new Date(item.occurred_at).toLocaleString("ru-RU") : "—",
          details =
            item.payload && Object.keys(item.payload).length
              ? '<details class="creator-event-details"><summary>Дополнительные сведения</summary><pre>' +
                esc(JSON.stringify(item.payload, null, 2)) +
                "</pre></details>"
              : "";
        return (
          '<article class="collection-row creator-event-row"><div class="collection-row-main"><div class="collection-row-heading"><h4>' +
          esc(label) +
          '</h4></div><div class="meta">' +
          esc(date) +
          " · " +
          esc(item.organization_name || "Без организации") +
          "</div><p>" +
          esc(item.description || "") +
          '</p><div class="meta">Выполнил: ' +
          esc(item.actor_name || "Система") +
          "</div>" +
          details +
          "</div></article>"
        );
      })
      .join("");
  }
  async function loadCreatorEvents(page = creatorEventsPage) {
    const box = $("creatorEventsList");
    if (!box) return;
    creatorEventsPage = page;
    box.innerHTML = '<div class="empty">Загружаем журнал событий…</div>';
    const params = creatorEventFilterParams();
    params.set("page", String(creatorEventsPage));
    try {
      const response = await fetch("/api/creator/events?" + params.toString()),
        data = await response.json();
      if (!response.ok) throw Error(data.error || "Не удалось загрузить журнал");
      if (!creatorEventsLoadedFilters) {
        $("creatorEventOrganization").innerHTML =
          '<option value="">Все организации</option>' +
          data.organizations
            .map((item) => '<option value="' + esc(item.id) + '">' + esc(item.name) + "</option>")
            .join("");
        $("creatorEventType").innerHTML =
          '<option value="">Все типы событий</option>' +
          data.eventTypes.map((type) => '<option value="' + esc(type) + '">' + esc(type) + "</option>").join("");
        creatorEventsLoadedFilters = true;
      }
      creatorEventsTotal = data.total || 0;
      creatorEventsPageSize = data.pageSize || 50;
      renderCreatorEvents(data.events || []);
      const pages = Math.max(1, Math.ceil(creatorEventsTotal / creatorEventsPageSize));
      $("creatorEventsSummary").textContent = "Найдено записей: " + creatorEventsTotal.toLocaleString("ru-RU");
      $("creatorEventsPagination").hidden = pages <= 1;
      $("creatorEventsPageLabel").textContent = "Страница " + creatorEventsPage + " из " + pages;
      $("creatorEventsPrev").disabled = creatorEventsPage <= 1;
      $("creatorEventsNext").disabled = creatorEventsPage >= pages;
      $("creatorEventsResult").hidden = true;
    } catch (error) {
      box.innerHTML = '<div class="empty">Не удалось загрузить журнал: ' + esc(error.message) + "</div>";
    }
  }
  $("refreshCreatorEvents")?.addEventListener("click", () => loadCreatorEvents(creatorEventsPage));
  $("applyCreatorEventFilters")?.addEventListener("click", () => loadCreatorEvents(1));
  $("clearCreatorEventFilters")?.addEventListener("click", () => {
    $("creatorEventOrganization").value = "";
    $("creatorEventType").value = "";
    $("creatorEventFrom").value = "";
    $("creatorEventTo").value = "";
    loadCreatorEvents(1);
  });
  $("creatorEventsPrev")?.addEventListener("click", () => loadCreatorEvents(Math.max(1, creatorEventsPage - 1)));
  $("creatorEventsNext")?.addEventListener("click", () => loadCreatorEvents(creatorEventsPage + 1));
  $("exportCreatorEvents")?.addEventListener("click", () => {
    const params = creatorEventFilterParams();
    location.href = "/api/creator/events/export.xlsx" + (params.toString() ? "?" + params.toString() : "");
  });
  // Сбои парсеров расширения Chrome: расширение само сообщает, если на сайте оператора не нашлось поле.
  const parserFieldLabels = {
    hotel: "отель",
    price: "цена",
    room: "номер",
    date: "дата",
    nights: "ночи",
    meal: "питание"
  };
  async function loadParserReports() {
    const box = $("parserReportsList");
    if (!box) return;
    box.innerHTML = '<div class="empty">Загружаем сбои…</div>';
    try {
      const response = await fetch(
          "/api/creator/parser-reports" + ($("parserReportsShowResolved").checked ? "?all=1" : "")
        ),
        data = await response.json();
      if (!response.ok) throw Error(data.error || "Не удалось загрузить сбои");
      const items = data.reports || [];
      if (!items.length) {
        box.innerHTML = '<div class="empty">Сбоев нет: расширение собирает туры без ошибок.</div>';
        return;
      }
      box.innerHTML = items
        .map((item) => {
          const what =
            item.kind === "error"
              ? "Ошибка сохранения: " + (item.message || "без описания")
              : "Не нашлись поля: " + (item.fields || []).map((f) => parserFieldLabels[f] || f).join(", ");
          const seen = new Date(item.last_seen_at).toLocaleString("ru-RU"),
            first = new Date(item.first_seen_at).toLocaleString("ru-RU");
          const meta = [
            "Версия " + (item.extension_version || "—"),
            "Повторов: " + item.occurrences,
            "Организаций: " + item.organizations,
            "Впервые: " + first,
            "Последний раз: " + seen
          ].join(" · ");
          const action = item.resolved_at
            ? '<span class="meta">Исправлено ' + esc(new Date(item.resolved_at).toLocaleDateString("ru-RU")) + "</span>"
            : '<button type="button" class="secondary" data-resolve-parser-report="' +
              esc(item.id) +
              '">Исправлено</button>';
          return (
            '<article class="collection-row"><div class="collection-row-main"><div class="collection-row-heading"><h4>' +
            esc(item.site) +
            "</h4></div><p>" +
            esc(what) +
            '</p><div class="meta">' +
            esc(meta) +
            "</div>" +
            (item.last_page ? '<div class="meta">Страница: ' + esc(item.last_page) + "</div>" : "") +
            '</div><div class="actions">' +
            action +
            "</div></article>"
          );
        })
        .join("");
    } catch (error) {
      box.innerHTML = '<div class="empty">Не удалось загрузить сбои: ' + esc(error.message) + "</div>";
    }
  }
  $("refreshParserReports")?.addEventListener("click", loadParserReports);
  $("parserReportsShowResolved")?.addEventListener("change", loadParserReports);
  $("parserReportsList")?.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-resolve-parser-report]");
    if (!button) return;
    button.disabled = true;
    try {
      const response = await fetch(
        "/api/creator/parser-reports/" + encodeURIComponent(button.dataset.resolveParserReport) + "/resolve",
        { method: "POST" }
      );
      if (!response.ok) throw Error((await response.json().catch(() => ({}))).error || "Не удалось отметить");
      await loadParserReports();
    } catch (error) {
      button.disabled = false;
      alert(error.message);
    }
  });
  let creatorOrdersPage = 1,
    creatorOrdersTotal = 0,
    creatorOrdersPageSize = 50;
  function creatorOrderFilterParams() {
    const p = new URLSearchParams(),
      q = $("creatorOrderSearch").value.trim(),
      status = $("creatorOrderStatus").value,
      from = $("creatorOrderFrom").value,
      to = $("creatorOrderTo").value;
    if (q) p.set("q", q);
    if (status) p.set("status", status);
    if (from) p.set("from", from);
    if (to) p.set("to", to);
    return p;
  }
  function renderCreatorOrders(items) {
    const box = $("creatorOrdersList");
    if (!items.length) {
      box.innerHTML = '<div class="empty">Заказы по выбранным фильтрам не найдены.</div>';
      return;
    }
    const labels = {
      pending: "Ожидает оплаты",
      paid: "Оплачен",
      failed: "Ошибка оплаты",
      cancelled: "Отменён",
      refunded: "Возвращён"
    };
    box.innerHTML = items
      .map((item) => {
        const s = item.snapshot || {},
          created = item.created_at ? new Date(item.created_at).toLocaleString("ru-RU") : "—",
          amount = Number(item.amount || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ₽";
        const details =
          '<details class="creator-order-details"><summary>Условия заказа на момент оформления</summary><div class="creator-order-snapshot"><span>Пользователей: ' +
          esc(s.userLimit ?? "—") +
          "</span><span>Аналитика: " +
          esc(
            s.analyticsLevel === "advanced"
              ? "Расширенная"
              : s.analyticsLevel === "basic"
                ? "Базовая"
                : s.analyticsLevel || "—"
          ) +
          "</span><span>Шаблоны: " +
          esc(
            Array.isArray(s.availableTemplates) && s.availableTemplates.length
              ? s.availableTemplates.map((key) => templateNames[key] || key).join(", ")
              : "Не указаны"
          ) +
          "</span><span>Период: " +
          esc(item.period_months || s.periodMonths || 1) +
          " мес. · " +
          (item.payment_type === "one_time"
            ? "Разовая оплата"
            : item.payment_type === "auto_renew"
              ? "Автопродление"
              : "—") +
          "</span></div></details>";
        return (
          '<article class="collection-row creator-order-row" data-order-id="' +
          esc(item.id) +
          '"><div class="collection-row-main"><div class="collection-row-heading"><h4>' +
          esc(item.id) +
          '</h4><span class="creator-order-status creator-order-status-' +
          esc(item.refund_status === "refunded" ? "refunded" : item.status) +
          '">' +
          esc(
            item.refund_status === "refunded"
              ? "Возвращён"
              : item.refund_status === "processing"
                ? "Возврат обрабатывается"
                : item.refund_status === "unknown"
                  ? "Проверяем возврат"
                  : labels[item.status] || item.status || "Неизвестен"
          ) +
          '</span></div><div class="meta">Создан: ' +
          esc(created) +
          '</div><div class="meta">Покупатель: <strong>' +
          esc(item.buyer_email || "—") +
          '</strong></div><div class="meta">Тариф: <strong>' +
          esc(s.tariffName || item.tariff_id || "—") +
          "</strong> · Сумма: <strong>" +
          esc(amount) +
          "</strong></div>" +
          details +
          (item.paid_at
            ? '<div class="meta">Оплачен: ' + esc(new Date(item.paid_at).toLocaleString("ru-RU")) + "</div>"
            : "") +
          (item.organization_id ? '<div class="meta">ID организации: ' + esc(item.organization_id) + "</div>" : "") +
          '<div class="actions">' +
          (item.status === "pending"
            ? '<button type="button" data-order-confirm="' + esc(item.id) + '">Подтвердить оплату</button>'
            : "") +
          (item.status === "paid" &&
          item.payment_provider === "tbank" &&
          item.refund_status !== "refunded" &&
          !["processing", "unknown"].includes(item.refund_status)
            ? '<button type="button" class="danger" data-order-refund="' + esc(item.id) + '">Возврат</button>'
            : "") +
          '<button type="button" class="secondary" data-order-details="' +
          esc(item.id) +
          '">Подробнее</button></div><div class="creator-order-inline-detail" hidden></div></div></article>'
        );
      })
      .join("");
  }
  async function loadCreatorOrders(page = creatorOrdersPage) {
    const box = $("creatorOrdersList");
    if (!box) return;
    creatorOrdersPage = page;
    box.innerHTML = '<div class="empty">Загружаем заказы…</div>';
    const p = creatorOrderFilterParams();
    p.set("page", String(page));
    try {
      const r = await fetch("/api/creator/orders?" + p.toString()),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось загрузить заказы");
      creatorOrdersTotal = Number(d.total) || 0;
      creatorOrdersPageSize = Number(d.pageSize) || 50;
      renderCreatorOrders(d.orders || []);
      const pages = Math.max(1, Math.ceil(creatorOrdersTotal / creatorOrdersPageSize));
      $("creatorOrdersSummary").textContent = "Найдено заказов: " + creatorOrdersTotal.toLocaleString("ru-RU");
      $("creatorOrdersPagination").hidden = pages <= 1;
      $("creatorOrdersPageLabel").textContent = "Страница " + page + " из " + pages;
      $("creatorOrdersPrev").disabled = page <= 1;
      $("creatorOrdersNext").disabled = page >= pages;
      $("creatorOrdersResult").hidden = true;
    } catch (e) {
      box.innerHTML = '<div class="empty">Не удалось загрузить заказы: ' + esc(e.message) + "</div>";
    }
  }
  $("refreshCreatorOrders")?.addEventListener("click", () => loadCreatorOrders(creatorOrdersPage));
  $("applyCreatorOrderFilters")?.addEventListener("click", () => loadCreatorOrders(1));
  $("clearCreatorOrderFilters")?.addEventListener("click", () => {
    $("creatorOrderSearch").value = "";
    $("creatorOrderStatus").value = "";
    $("creatorOrderFrom").value = "";
    $("creatorOrderTo").value = "";
    loadCreatorOrders(1);
  });
  $("creatorOrdersPrev")?.addEventListener("click", () => loadCreatorOrders(Math.max(1, creatorOrdersPage - 1)));
  $("creatorOrdersNext")?.addEventListener("click", () => loadCreatorOrders(creatorOrdersPage + 1));

  async function loadCreatorOrderDetail(orderId, container) {
    container.hidden = false;
    container.innerHTML = '<div class="empty">Загружаем карточку заказа…</div>';
    try {
      const r = await fetch("/api/creator/orders/" + encodeURIComponent(orderId)),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось загрузить заказ");
      const o = d.order || {},
        labels = {
          pending: "Ожидает оплаты",
          paid: "Оплачен",
          failed: "Ошибка оплаты",
          cancelled: "Отменён",
          refunded: "Возвращён"
        };
      const rows = [
        ["Покупатель", o.buyer_email],
        ["Тариф", o.snapshot?.tariffName || o.tariff_id],
        ["Сумма", Number(o.amount || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ₽"],
        ["Период", String(o.period_months || 1) + " мес."],
        [
          "Тип оплаты",
          o.payment_type === "one_time"
            ? "Разовая оплата"
            : o.payment_type === "auto_renew"
              ? "Автопродление"
              : o.payment_type
        ],
        ["Создан", o.created_at ? new Date(o.created_at).toLocaleString("ru-RU") : "—"],
        ["Обновлён", o.updated_at ? new Date(o.updated_at).toLocaleString("ru-RU") : "—"],
        ["Оплачен", o.paid_at ? new Date(o.paid_at).toLocaleString("ru-RU") : "—"],
        ["Начало доступа", o.access_starts_at ? new Date(o.access_starts_at).toLocaleString("ru-RU") : "—"],
        ["Окончание доступа", o.access_expires_at ? new Date(o.access_expires_at).toLocaleString("ru-RU") : "—"],
        ["Платёжный провайдер", o.payment_provider || "Не подключён"],
        ["ID платежа", o.provider_payment_id || "—"],
        ["Ответ/ошибка Т-Банка", o.refund_error || "—"],
        [
          "Статус возврата",
          o.refund_status === "refunded"
            ? "Возвращён"
            : o.refund_status === "processing"
              ? "В обработке"
              : o.refund_status === "unknown"
                ? "Требуется проверка"
                : o.refund_status === "failed"
                  ? "Не выполнен"
                  : "Нет"
        ],
        ...(o.refund_status === "refunded"
          ? [
              [
                "Сумма возврата",
                Number(o.refund_amount || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ₽"
              ],
              ["Дата возврата", o.refunded_at ? new Date(o.refunded_at).toLocaleString("ru-RU") : "—"]
            ]
          : []),
        ["Организация", o.organization_id || "Пока не создана"]
      ];
      const history = (d.history || [])
        .map(
          (h) =>
            "<li><strong>" +
            esc(labels[h.new_status] || h.new_status) +
            "</strong><span>" +
            esc(new Date(h.created_at).toLocaleString("ru-RU")) +
            "</span><small>" +
            esc(h.previous_status ? (labels[h.previous_status] || h.previous_status) + " → " : "") +
            esc(h.source || "system") +
            (h.comment ? " · " + esc(h.comment) : "") +
            "</small></li>"
        )
        .join("");
      container.innerHTML =
        '<div class="creator-order-detail-grid">' +
        rows.map(([k, v]) => "<div><span>" + esc(k) + "</span><strong>" + esc(v ?? "—") + "</strong></div>").join("") +
        "</div><h4>История статусов</h4>" +
        (history
          ? '<ol class="creator-order-history">' + history + "</ol>"
          : '<div class="empty">История статусов пока пуста.</div>') +
        (o.status === "paid" &&
        o.payment_provider === "tbank" &&
        o.refund_status !== "refunded" &&
        !["processing", "unknown"].includes(o.refund_status)
          ? '<div class="actions"><button type="button" class="danger" data-order-refund="' +
            esc(o.id) +
            '">Полный возврат средств</button></div>'
          : "") +
        (["processing", "unknown"].includes(o.refund_status)
          ? '<div class="actions"><button type="button" class="secondary" data-order-refund-status="' +
            esc(o.id) +
            '">Проверить статус в Т-Банке</button></div><p class="settings-hint">Не отправляйте возврат повторно, пока банк не подтвердил результат.</p>'
          : "") +
        (o.passwordSetupPending
          ? '<div class="actions"><button type="button" class="secondary" data-order-resend-setup="' +
            esc(o.id) +
            '">Повторно отправить ссылку для создания пароля</button></div>'
          : "") +
        '<p class="settings-hint">' +
        (o.passwordSetupPending
          ? "Клиент ещё не создал пароль. Ссылка действует 24 часа; при повторной отправке предыдущая ссылка станет недействительной."
          : "Статус заказа и данные оплаты доступны только для просмотра.") +
        "</p>";
    } catch (e) {
      container.innerHTML = '<div class="empty">Не удалось загрузить карточку заказа: ' + esc(e.message) + "</div>";
    }
  }

  async function refundCreatorOrder(orderId, button) {
    if (
      !confirm(
        "Выполнить ПОЛНЫЙ возврат средств по заказу " +
          orderId +
          "?\\nОперация отправит запрос в Т-Банк. После подтверждения возврата доступ организации может быть приостановлен."
      )
    )
      return;
    button.disabled = true;
    button.textContent = "Выполняем возврат…";
    try {
      const response = await fetch("/api/creator/orders/" + encodeURIComponent(orderId) + "/refund", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}"
        }),
        data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Не удалось выполнить возврат");
      await loadCreatorOrders(creatorOrdersPage);
      const card = document.querySelector('[data-order-id="' + CSS.escape(orderId) + '"]'),
        target = card?.querySelector(".creator-order-inline-detail");
      if (target) await loadCreatorOrderDetail(orderId, target);
      const result = $("creatorOrdersResult");
      result.hidden = false;
      result.textContent = data.message || "Возврат выполнен.";
    } catch (error) {
      button.disabled = false;
      button.textContent = "Возврат";
      alert(error.message);
    }
  }
  async function refreshCreatorRefundStatus(orderId, button) {
    button.disabled = true;
    button.textContent = "Проверяем…";
    try {
      const response = await fetch("/api/creator/orders/" + encodeURIComponent(orderId) + "/refund-status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}"
        }),
        data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Не удалось проверить статус возврата");
      await loadCreatorOrders(creatorOrdersPage);
      const card = document.querySelector('[data-order-id="' + CSS.escape(orderId) + '"]'),
        target = card?.querySelector(".creator-order-inline-detail");
      if (target) await loadCreatorOrderDetail(orderId, target);
      const result = $("creatorOrdersResult");
      result.hidden = false;
      result.textContent =
        (data.message || "Статус возврата обновлён.") +
        (data.providerStatus ? " Код Т-Банка: " + data.providerStatus + "." : "");
    } catch (error) {
      button.disabled = false;
      button.textContent = "Проверить статус в Т-Банке";
      alert(error.message);
    }
  }
  async function confirmCreatorOrder(orderId, button) {
    if (
      !confirm(
        "Подтвердить оплату заказа? Организация и доступ будут созданы автоматически, а клиенту отправится ссылка для создания пароля."
      )
    )
      return;
    button.disabled = true;
    button.textContent = "Подтверждаем…";
    try {
      const response = await fetch("/api/creator/orders/" + encodeURIComponent(orderId) + "/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}"
        }),
        data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Не удалось подтвердить заказ");
      await loadCreatorOrders(creatorOrdersPage);
      const result = $("creatorOrdersResult");
      result.hidden = false;
      result.textContent = data.message || "Заказ подтверждён.";
    } catch (error) {
      button.disabled = false;
      button.textContent = "Подтвердить оплату";
      alert(error.message);
    }
  }
  async function resendCreatorOrderSetup(orderId, button) {
    button.disabled = true;
    button.textContent = "Отправляем…";
    try {
      const response = await fetch("/api/creator/orders/" + encodeURIComponent(orderId) + "/resend-setup-link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}"
        }),
        data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Не удалось отправить ссылку");
      alert(data.message || "Ссылка отправлена.");
      const card = button.closest("[data-order-id]"),
        target = card?.querySelector(".creator-order-inline-detail");
      if (target) loadCreatorOrderDetail(orderId, target);
    } catch (error) {
      button.disabled = false;
      button.textContent = "Повторно отправить ссылку для создания пароля";
      alert(error.message);
    }
  }
  $("creatorOrdersList")?.addEventListener("click", (event) => {
    const refundButton = event.target.closest("[data-order-refund]");
    if (refundButton) {
      refundCreatorOrder(refundButton.dataset.orderRefund, refundButton);
      return;
    }
    const refundStatusButton = event.target.closest("[data-order-refund-status]");
    if (refundStatusButton) {
      refreshCreatorRefundStatus(refundStatusButton.dataset.orderRefundStatus, refundStatusButton);
      return;
    }
    const confirmButton = event.target.closest("[data-order-confirm]");
    if (confirmButton) {
      confirmCreatorOrder(confirmButton.dataset.orderConfirm, confirmButton);
      return;
    }
    const resendButton = event.target.closest("[data-order-resend-setup]");
    if (resendButton) {
      resendCreatorOrderSetup(resendButton.dataset.orderResendSetup, resendButton);
      return;
    }
    const button = event.target.closest("[data-order-details]");
    if (!button) return;
    const card = button.closest("[data-order-id]"),
      target = card?.querySelector(".creator-order-inline-detail");
    if (target) {
      if (!target.hidden) {
        target.hidden = true;
        target.replaceChildren();
        button.setAttribute("aria-expanded", "false");
        button.textContent = "Подробнее";
        return;
      }
      button.setAttribute("aria-expanded", "true");
      button.textContent = "Скрыть";
      loadCreatorOrderDetail(button.dataset.orderDetails, target);
    }
  });
  $("closeCreatorOrderDetail")?.addEventListener("click", () => {
    activateCabinetTab("creatorOrdersPanel");
    loadCreatorOrders(creatorOrdersPage);
  });
  async function refreshNotificationBell() {
    const bell = $("notificationsBell"),
      badge = $("notificationsBellCount");
    if (!bell || !badge) return;
    try {
      const response = await fetch("/api/notifications/unread-count", { cache: "no-store" }),
        data = await response.json();
      if (!response.ok) throw Error(data.error || "Не удалось получить счётчик");
      const count = Math.max(0, Number(data.count) || 0);
      badge.hidden = count === 0;
      badge.textContent = count > 99 ? "99+" : String(count);
      bell.classList.toggle("has-unread", count > 0);
      bell.setAttribute("aria-label", count ? "Непрочитанные уведомления: " + count : "Уведомления");
      bell.title = count ? "Непрочитанные уведомления: " + count : "Уведомления";
    } catch (error) {
      bell.dataset.countError = "true";
    }
  }
  if (currentUser.role === "creator") {
    $("notificationsBell")?.addEventListener("click", () => {
      activateCabinetTab("notificationReviewPanel");
      loadNotificationReview();
    });
  }

  const vpsMonitorHistory = { cpu: [], ram: [], disk: [] };
  let vpsMonitorTimer = null,
    vpsMonitorRequestInFlight = false;
  function vpsBytes(value) {
    const bytes = Math.max(0, Number(value) || 0);
    if (bytes >= 1024 ** 3) return (bytes / 1024 ** 3).toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " ГБ";
    if (bytes >= 1024 ** 2) return (bytes / 1024 ** 2).toLocaleString("ru-RU", { maximumFractionDigits: 0 }) + " МБ";
    return (bytes / 1024).toLocaleString("ru-RU", { maximumFractionDigits: 0 }) + " КБ";
  }
  function vpsSetMeter(id, percent) {
    const value = Math.max(0, Math.min(100, Number(percent) || 0)),
      el = $(id);
    if (!el) return;
    el.style.width = value + "%";
    el.classList.toggle("is-warning", value >= 75 && value < 90);
    el.classList.toggle("is-danger", value >= 90);
  }
  function vpsSetCardState(id, percent) {
    const el = $(id);
    if (!el) return;
    el.classList.toggle("is-warning", percent >= 75 && percent < 90);
    el.classList.toggle("is-danger", percent >= 90);
  }
  function vpsRenderBars(id, values) {
    const el = $(id);
    if (!el) return;
    const safe = values.slice(-24),
      max = Math.max(100, ...safe);
    el.innerHTML = safe
      .map((value) => '<i style="height:' + Math.max(4, Math.min(100, (value / max) * 100)) + '%"></i>')
      .join("");
  }
  function vpsSetService(id, label, status) {
    const el = $(id);
    if (!el) return;
    const disabled = status === "disabled";
    el.textContent = label + " · " + (status === "online" ? "работает" : disabled ? "отключена" : "недоступен");
    el.classList.toggle("is-down", status !== "online" && !disabled);
    el.classList.toggle("is-neutral", disabled);
  }
  async function loadVpsMonitor() {
    if (vpsMonitorRequestInFlight) return;
    vpsMonitorRequestInFlight = true;
    const status = $("vpsMonitorStatus"),
      result = $("vpsMonitorResult"),
      updated = $("vpsMonitorUpdated");
    try {
      const response = await fetch("/api/creator/vps-monitor", { cache: "no-store" }),
        data = await response.json();
      if (!response.ok) throw Error(data.error || "Не удалось получить показатели VPS");
      const cpu = Number(data.cpu?.percent) || 0,
        ram = data.memory || {},
        disk = data.disk || {},
        swapTotal = Number(ram.swapTotalBytes) || 0,
        swapUsed = Number(ram.swapUsedBytes) || 0;
      const ramPercent = Number(ram.totalBytes) ? (Number(ram.usedBytes) / Number(ram.totalBytes)) * 100 : 0,
        diskPercent = Number(disk.percent) || 0,
        swapPercent = swapTotal ? (swapUsed / swapTotal) * 100 : 0;
      $("vpsCpuValue").textContent = cpu.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + "%";
      $("vpsCpuCaption").textContent = (data.cpu?.cores?.length || 3) + " виртуальных ядра";
      $("vpsRamValue").textContent = vpsBytes(ram.usedBytes) + " / " + vpsBytes(ram.totalBytes);
      $("vpsRamCaption").textContent =
        "Загрузка " +
        ramPercent.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) +
        "% · доступно " +
        vpsBytes(ram.availableBytes);
      $("vpsDiskValue").textContent = vpsBytes(disk.usedBytes) + " / " + vpsBytes(disk.totalBytes);
      $("vpsDiskCaption").textContent =
        "Свободно " +
        vpsBytes(disk.availableBytes) +
        " · " +
        diskPercent.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) +
        " занято";
      $("vpsSwapValue").textContent = swapTotal ? vpsBytes(swapUsed) + " / " + vpsBytes(swapTotal) : "Не настроен";
      $("vpsSwapCaption").textContent = swapTotal
        ? "Использовано " + swapPercent.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + "%"
        : "Swap отсутствует";
      $("vpsLoadCaption").textContent =
        "Load average: " + (data.loadAverage || []).map((value) => Number(value).toFixed(2)).join(" / ");
      vpsSetMeter("vpsCpuMeter", cpu);
      vpsSetMeter("vpsRamMeter", ramPercent);
      vpsSetMeter("vpsDiskMeter", diskPercent);
      vpsSetMeter("vpsSwapMeter", swapPercent);
      vpsSetCardState("vpsCpuCard", cpu);
      vpsSetCardState("vpsRamCard", ramPercent);
      vpsSetCardState("vpsDiskCard", diskPercent);
      vpsSetCardState("vpsSwapCard", swapPercent);
      vpsMonitorHistory.cpu.push(cpu);
      vpsMonitorHistory.ram.push(ramPercent);
      vpsMonitorHistory.disk.push(diskPercent);
      for (const key of Object.keys(vpsMonitorHistory))
        if (vpsMonitorHistory[key].length > 24) vpsMonitorHistory[key].shift();
      vpsRenderBars("vpsCpuHistory", vpsMonitorHistory.cpu);
      vpsRenderBars("vpsRamHistory", vpsMonitorHistory.ram);
      vpsRenderBars("vpsDiskHistory", vpsMonitorHistory.disk);
      vpsSetService("vpsTourboardStatus", "TourBoard", data.services?.tourboard);
      vpsSetService("vpsPostgresStatus", "PostgreSQL", data.services?.postgres);
      vpsSetService("vpsNetdataStatus", "Netdata", data.services?.netdata);
      const anyDown = ["tourboard", "postgres"].some((key) => data.services?.[key] !== "online");
      status.textContent = anyDown ? "Есть проблема" : "Сервер работает";
      status.className = "vps-status-pill " + (anyDown ? "is-warning" : "is-online");
      updated.textContent =
        "Обновлено: " +
        new Date(data.generatedAt).toLocaleString("ru-RU") +
        " · uptime " +
        Math.floor(Number(data.uptimeSeconds || 0) / 86400) +
        " дн.";
      result.hidden = true;
    } catch (error) {
      status.textContent = "Нет данных";
      status.className = "vps-status-pill is-down";
      result.hidden = false;
      result.textContent = error.message;
    } finally {
      vpsMonitorRequestInFlight = false;
    }
  }
  async function loadDatabaseControl() {
    loadVpsMonitor();
    if (!vpsMonitorTimer)
      vpsMonitorTimer = setInterval(() => {
        if (!$("databaseControlPanel").hidden) loadVpsMonitor();
      }, 15000);
    const result = $("databaseControlResult"),
      updated = $("databaseControlUpdated");
    result.hidden = true;
    updated.textContent = "Обновляем статистику…";
    try {
      const r = await fetch("/api/database-control"),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Ошибка загрузки статистики");
      const percent = d.limitMb > 0 ? (d.sizeMb / d.limitMb) * 100 : 0,
        shown = Math.min(100, percent),
        free = Math.max(0, d.limitMb - d.sizeMb);
      $("databaseUsageRing").style.background = `conic-gradient(#1769e0 0 ${shown}%, #e8eef6 ${shown}% 100%)`;
      $("databaseUsagePercent").textContent = percent.toFixed(1).replace(".", ",") + "%";
      $("databaseSizeValue").textContent = d.sizeMb.toLocaleString("ru-RU", { maximumFractionDigits: 2 }) + " МБ";
      $("databaseSizeCaption").textContent =
        percent > 100
          ? `Превышение лимита на ${(d.sizeMb - d.limitMb).toLocaleString("ru-RU", { maximumFractionDigits: 2 })} МБ · лимит 2048 МБ`
          : `Свободно ${free.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} МБ из 2048 МБ`;
      $("databaseCollectionsCount").textContent = Number(d.collections).toLocaleString("ru-RU");
      $("databaseOrganizationsCount").textContent = Number(d.organizations).toLocaleString("ru-RU");
      $("databaseUsersCount").textContent = Number(d.users).toLocaleString("ru-RU");
      $("databaseEmailsCount").textContent = Number(d.emailSent).toLocaleString("ru-RU");
      updated.textContent = "Обновлено: " + new Date(d.generatedAt).toLocaleString("ru-RU");
    } catch (e) {
      updated.textContent = "";
      result.hidden = false;
      result.textContent = "Не удалось загрузить статистику: " + e.message;
    }
  }
  let notificationOrganizations = [];
  async function loadNotificationReview() {
    const box = $("notificationReviewList"),
      updated = $("notificationReviewUpdated"),
      organizationFilter = $("notificationOrganizationFilter"),
      suggestions = $("notificationOrganizationSuggestions");
    box.textContent = "Загружаем историю уведомлений…";
    updated.textContent = "";
    try {
      const params = new URLSearchParams();
      const dateFrom = $("notificationDateFrom").value,
        dateTo = $("notificationDateTo").value,
        organizationId = organizationFilter.dataset.organizationId || "";
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
      if (organizationId) params.set("organizationId", organizationId);
      const r = await fetch("/api/notification-deliveries" + (params.toString() ? "?" + params.toString() : "")),
        data = await r.json();
      if (!r.ok) throw Error(data.error || "Ошибка загрузки");
      const items = data.items || [];
      notificationOrganizations = data.organizations || [];
      if (!items.length) {
        box.innerHTML = '<div class="empty">По выбранным фильтрам уведомлений не найдено.</div>';
        updated.textContent = "Можно изменить период или выбрать другую организацию.";
        return;
      }
      const labels = {
        "trial_activation_no_login": "Пробный доступ · первый вход",
        "trial_activation_no_collection": "Пробный доступ · первая подборка",
        "subscription_7": "За 7 дней",
        "subscription_3": "За 3 дня",
        "subscription_1": "За 1 день",
        "subscription_today": "В день окончания",
        "subscription_expired": "После окончания",
        "free_access_7": "Бесплатный доступ · за 7 дней",
        "free_access_1": "Бесплатный доступ · за 1 день",
        "free_access_today": "Бесплатный доступ · в день окончания",
        "free_access_expired": "Бесплатный доступ · окончание",
        "free_access_terminated": "Бесплатный доступ · досрочное прекращение",
        "creator_event_paid_period_ended": "Окончание оплаченного периода",
        "creator_event_access_suspended": "Приостановка доступа",
        "creator_event_payment_failed": "Неудачная оплата",
        "creator_event_paid_access_terminated": "Досрочное прекращение доступа",
        "creator_event_paid_access_restored": "Восстановление доступа",
        "creator_event_organization_deleted": "Удаление организации"
      };
      const statuses = {
        pending: "В очереди",
        sending: "Отправляется",
        sent: "Отправлено",
        failed: "Ошибка отправки",
        cancelled: "Отменено",
        skipped: "Пропущено",
        unknown: "Требует проверки"
      };
      box.innerHTML = items
        .map((item) => {
          const label =
              labels[item.notification_type] || item.payload?.subject || item.notification_type || "Уведомление",
            status = item.status || "unknown",
            date =
              status === "pending" && String(item.notification_type).startsWith("trial_activation_")
                ? item.scheduled_for
                : item.sent_at || item.updated_at || item.scheduled_for,
            when = date ? new Date(date).toLocaleString("ru-RU") : "—",
            subject = item.payload?.subject || "",
            actions =
              status === "unknown"
                ? '<div class="actions"><button type="button" class="secondary" data-notification-action="confirm_sent" data-notification-id="' +
                  esc(item.id) +
                  '">Подтвердить отправку</button>' +
                  (String(item.notification_type).startsWith("trial_activation_")
                    ? ""
                    : '<button type="button" data-notification-action="retry" data-notification-id="' +
                      esc(item.id) +
                      '">Повторить отправку</button>') +
                  "</div>"
                : "",
            error = item.last_error ? '<div class="meta">Подробности: ' + esc(item.last_error) + "</div>" : "";
          return (
            '<article class="organization-row"><div><h4>' +
            esc(item.organizationName || "Системное уведомление") +
            '</h4><div class="meta">' +
            esc(label) +
            " · " +
            esc(item.recipient || "") +
            "</div>" +
            (subject && subject !== label ? "<div>" + esc(subject) + "</div>" : "") +
            '<div class="meta">' +
            esc(statuses[status] || status) +
            " · " +
            esc(when) +
            " · Попыток: " +
            Number(item.attempts || 0) +
            "</div>" +
            error +
            actions +
            "</div></article>"
          );
        })
        .join("");
      updated.textContent =
        "Показаны " +
        items.length +
        " уведомлений (не более 100). Неопределённый результат требует проверки почтового ящика перед повторной отправкой.";
    } catch (e) {
      box.textContent = "Не удалось загрузить историю уведомлений: " + e.message;
    }
  }
  $("refreshNotificationReview").addEventListener("click", loadNotificationReview);
  $("applyNotificationFilters").addEventListener("click", () => {
    const from = $("notificationDateFrom").value,
      to = $("notificationDateTo").value;
    if (from && to && from > to) {
      $("notificationReviewUpdated").textContent = "Дата начала периода не может быть позже даты окончания.";
      return;
    }
    loadNotificationReview();
  });
  $("resetNotificationFilters").addEventListener("click", () => {
    $("notificationDateFrom").value = "";
    $("notificationDateTo").value = "";
    $("notificationOrganizationFilter").value = "";
    $("notificationOrganizationFilter").dataset.organizationId = "";
    $("notificationOrganizationSuggestions").hidden = true;
    loadNotificationReview();
  });
  $("notificationOrganizationFilter").addEventListener("input", (event) => {
    const input = event.currentTarget;
    input.dataset.organizationId = "";
    const query = input.value.trim().toLocaleLowerCase("ru");
    if (!query) {
      $("notificationOrganizationSuggestions").hidden = true;
      $("notificationOrganizationSuggestions").innerHTML = "";
      return;
    }
    const matches = notificationOrganizations
        .filter((item) => item.name.toLocaleLowerCase("ru").includes(query))
        .slice(0, 8),
      list = $("notificationOrganizationSuggestions");
    list.innerHTML = matches
      .map(
        (item) =>
          '<button type="button" class="notification-organization-option" data-organization-id="' +
          esc(item.id) +
          '" data-organization-name="' +
          esc(item.name) +
          '">' +
          esc(item.name) +
          "</button>"
      )
      .join("");
    list.hidden = !matches.length;
  });
  $("notificationOrganizationSuggestions").addEventListener("click", (event) => {
    const option = event.target.closest("[data-organization-id]");
    if (!option) return;
    const input = $("notificationOrganizationFilter");
    input.value = option.dataset.organizationName;
    input.dataset.organizationId = option.dataset.organizationId;
    $("notificationOrganizationSuggestions").hidden = true;
  });
  $("notificationOrganizationFilter").addEventListener("keydown", (event) => {
    if (event.key === "Escape") $("notificationOrganizationSuggestions").hidden = true;
    if (event.key === "Enter") {
      const first = $("notificationOrganizationSuggestions").querySelector("[data-organization-id]");
      if (first) {
        event.preventDefault();
        first.click();
      }
    }
  });
  $("notificationReviewList").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-notification-action]");
    if (!button) return;
    const action = button.dataset.notificationAction;
    const warning =
      action === "retry"
        ? "Результат предыдущей отправки неизвестен. Письмо могло быть доставлено. Повтор может привести к дубликату. Всё равно поставить его в очередь?"
        : "Подтвердить, что письмо было доставлено?";
    if (!confirm(warning)) return;
    button.disabled = true;
    try {
      const r = await fetch(
          "/api/notification-deliveries/" + encodeURIComponent(button.dataset.notificationId) + "/resolve",
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }
        ),
        data = await r.json();
      if (!r.ok) throw Error(data.error || "Ошибка");
      await loadNotificationReview();
      await refreshNotificationBell();
    } catch (e) {
      alert("Не удалось обработать уведомление: " + e.message);
      button.disabled = false;
    }
  });
  $("refreshDatabaseControl").addEventListener("click", loadDatabaseControl);

  const tariffTemplates = [
    ["detailed", "Универсальный"],
    ["simple", "Строгий"],
    ["cards-scroll", "Атлас"],
    ["modern", "Современный"],
    ["travel", "Морской бриз"],
    ["journal", "Журнал"],
    ["premium", "Премиум"],
    ["route", "Маршрут"]
  ];
  let creatorIntegrationsBusy = false;
  async function loadCreatorIntegrations(change = null) {
    if (currentUser.role !== "creator" || creatorIntegrationsBusy) return;
    creatorIntegrationsBusy = true;
    const list = $("creatorIntegrationsList");
    const result = $("creatorIntegrationsResult");
    const refresh = $("refreshCreatorIntegrations");
    refresh.disabled = true;
    list.querySelectorAll("button").forEach((button) => (button.disabled = true));
    result.textContent = "";
    try {
      if (change) {
        const response = await fetch("/api/creator/messengers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(change)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw Error(data.error || "Не удалось изменить интеграцию");
      }
      const response = await fetch("/api/creator/messengers", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Error(data.error || "Не удалось загрузить интеграции");
      list.replaceChildren();
      for (const provider of ["telegram", "max"]) {
        const item = data.providers.find((entry) => entry.provider === provider);
        if (!item) continue;
        const row = document.createElement("article");
        row.className = "tariff-row";
        const main = document.createElement("div");
        main.className = "tariff-row-main";
        const title = document.createElement("h4");
        title.textContent = provider === "telegram" ? "Telegram" : "MAX";
        const state = document.createElement("p");
        state.className = "meta";
        state.textContent =
          (item.enabled ? "Включён" : "Отключён") +
          " · " +
          (item.configured ? "Параметры бота заданы" : "Бот не настроен");
        const metrics = document.createElement("p");
        metrics.className = "meta";
        metrics.textContent =
          "Подключено: " +
          Number(item.connected || 0) +
          " · Отправлено за сутки: " +
          Number(item.sent || 0) +
          " · Ошибки за сутки: " +
          Number(item.errors || 0);
        main.append(title, state, metrics);
        const actions = document.createElement("div");
        actions.className = "tariff-row-actions";
        const button = document.createElement("button");
        button.type = "button";
        button.className = "secondary";
        button.textContent = item.enabled ? "Отключить" : "Включить";
        button.disabled = !item.configured && !item.enabled;
        button.addEventListener("click", () => {
          if (item.enabled && !confirm("Отключить этот мессенджер для всех организаций?")) return;
          void loadCreatorIntegrations({ provider, enabled: !item.enabled });
        });
        actions.append(button);
        row.append(main, actions);
        list.append(row);
      }
      if (change) result.textContent = "Настройки интеграции сохранены.";
    } catch (error) {
      list.replaceChildren();
      result.textContent = error.message || "Не удалось выполнить запрос";
    } finally {
      creatorIntegrationsBusy = false;
      refresh.disabled = false;
    }
  }
  $("refreshCreatorIntegrations").addEventListener("click", () => void loadCreatorIntegrations());

  let tariffsCache = [];
  const tariffForm = $("tariffForm");
  function syncTariffSignalFields(selectDefaults = false) {
    const crm = tariffForm.elements.crmEnabled.checked;
    tariffForm.querySelectorAll('input[name="messengerSignalTypes"][data-crm-required]').forEach((input) => {
      input.disabled = !crm;
      if (!crm) input.checked = false;
      else if (selectDefaults) input.checked = true;
    });
  }
  tariffForm.elements.crmEnabled.addEventListener("change", () =>
    syncTariffSignalFields(!tariffForm.elements.id.value)
  );
  function resetTariffForm(clearResult = true) {
    const form = $("tariffForm");
    form.reset();
    form.elements.id.value = "";
    form.elements.userLimit.value = "2";
    form.elements.analyticsLevel.value = "basic";
    syncTariffSignalFields();
    for (const period of [1, 3, 6, 12]) form.elements["price" + period].value = "0";
    $("saveTariffButton").textContent = "Создать тариф";
    $("cancelTariffEdit").hidden = true;
    if (clearResult) $("tariffFormResult").textContent = "";
  }
  function renderTariffs() {
    const box = $("tariffList");
    if (!tariffsCache.length) {
      box.innerHTML = '<div class="empty-state">Тарифов пока нет. Создайте первый тариф с помощью формы выше.</div>';
      return;
    }
    box.innerHTML = tariffsCache
      .map((t) => {
        const templateLabels = (t.availableTemplates || []).map(
          (key) => tariffTemplates.find((x) => x[0] === key)?.[1] || key
        );
        return `<article class="tariff-row ${t.status === "archived" ? "tariff-row-archived" : ""}">
   <div class="tariff-row-main"><div class="tariff-row-heading"><h4>${esc(t.name)}</h4><span class="tariff-status ${t.status === "archived" ? "archived" : "active"}">${t.status === "archived" ? "Архивный" : "Активный"}</span></div>
    <div class="meta">Стоимость: ${[1, 3, 6, 12].map((period) => period + " мес. — " + Number((t.periodPrices || {})[String(period)] || 0).toLocaleString("ru-RU") + " ₽").join(" · ")} · Пользователей: до ${Number(t.userLimit).toLocaleString("ru-RU")} · ${t.analyticsLevel === "advanced" ? "Расширенная аналитика" : "Базовая аналитика"} · ${t.crmEnabled ? "CRM включена" : "Без CRM"}</div>
    <div class="meta">Мессенджеры: ${[t.telegramEnabled && "Telegram", t.maxEnabled && "MAX"].filter(Boolean).join(", ") || "не включены"} · Типов уведомлений: ${Array.isArray(t.messengerSignalTypes) ? t.messengerSignalTypes.length : t.crmEnabled ? 6 : 4}</div>
    <div class="meta">Шаблоны: ${templateLabels.length ? templateLabels.map(esc).join(", ") : "не выбраны"}</div>
    <div class="meta">${t.publishOnSite ? "Предусмотрена публикация на сайте" : "Не публиковать на сайте"}</div>
   </div><div class="tariff-row-actions"><button type="button" class="secondary" data-tariff-edit="${esc(t.id)}">Редактировать</button>${t.status === "active" ? `<button type="button" class="danger" data-tariff-archive="${esc(t.id)}">В архив</button>` : `<button type="button" data-tariff-restore="${esc(t.id)}">Восстановить</button>`}</div>
  </article>`;
      })
      .join("");
    box
      .querySelectorAll("[data-tariff-edit]")
      .forEach((button) => button.addEventListener("click", () => editTariff(button.dataset.tariffEdit)));
    box
      .querySelectorAll("[data-tariff-archive]")
      .forEach((button) =>
        button.addEventListener("click", () => changeTariffStatus(button.dataset.tariffArchive, "archive"))
      );
    box
      .querySelectorAll("[data-tariff-restore]")
      .forEach((button) =>
        button.addEventListener("click", () => changeTariffStatus(button.dataset.tariffRestore, "restore"))
      );
  }
  async function loadTariffs() {
    const box = $("tariffList");
    if (box) box.textContent = "Загружаем тарифы…";
    try {
      const response = await fetch("/api/tariffs"),
        data = await response.json();
      if (!response.ok) throw Error(data.error || "Ошибка загрузки");
      tariffsCache = data;
      if (box) renderTariffs();
      const active = data.filter((t) => t.status === "active"),
        options =
          '<option value="">Выберите тариф…</option>' +
          active
            .map(
              (t) =>
                '<option value="' +
                esc(t.id) +
                '">' +
                esc(t.name) +
                " · до " +
                Number(t.userLimit) +
                " пользователей</option>"
            )
            .join("");
      for (const id of ["organizationCreateTariff", "newUserTariffId"]) {
        const select = $(id);
        if (select) {
          const selected = select.value;
          select.innerHTML = options;
          if (active.some((t) => t.id === selected)) select.value = selected;
          else {
            const standard = active.find(
              (t) =>
                String(t.name || "")
                  .trim()
                  .toLocaleLowerCase("ru-RU") === "старт 0.2"
            );
            if (standard) select.value = standard.id;
          }
        }
      }
    } catch (error) {
      if (box) box.textContent = "Не удалось загрузить тарифы: " + error.message;
      for (const id of ["organizationCreateTariff", "newUserTariffId"]) {
        const select = $(id);
        if (select) select.innerHTML = '<option value="">Не удалось загрузить тарифы</option>';
      }
    }
  }
  function editTariff(id) {
    const tariff = tariffsCache.find((item) => item.id === id);
    if (!tariff) return;
    const form = $("tariffForm");
    form.elements.id.value = tariff.id;
    form.elements.name.value = tariff.name;
    form.elements.userLimit.value = tariff.userLimit;
    for (const period of [1, 3, 6, 12])
      form.elements["price" + period].value = Number((tariff.periodPrices || {})[String(period)] || 0);
    form.elements.analyticsLevel.value = tariff.analyticsLevel;
    form.elements.crmEnabled.checked = tariff.crmEnabled === true;
    form.elements.telegramEnabled.checked = tariff.telegramEnabled === true;
    form.elements.maxEnabled.checked = tariff.maxEnabled === true;
    form.querySelectorAll('input[name="messengerSignalTypes"]').forEach((input) => {
      input.checked = Array.isArray(tariff.messengerSignalTypes)
        ? tariff.messengerSignalTypes.includes(input.value)
        : tariff.crmEnabled || !input.hasAttribute("data-crm-required");
    });
    syncTariffSignalFields();
    form.elements.publishOnSite.checked = !!tariff.publishOnSite;
    form
      .querySelectorAll('input[name="templates"]')
      .forEach((input) => (input.checked = (tariff.availableTemplates || []).includes(input.value)));
    $("saveTariffButton").textContent = "Сохранить изменения";
    $("cancelTariffEdit").hidden = false;
    $("tariffFormResult").textContent =
      tariff.status === "archived" ? "Редактируется архивный тариф. После сохранения он останется в архиве." : "";
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  async function changeTariffStatus(id, action) {
    const tariff = tariffsCache.find((item) => item.id === id);
    if (!tariff) return;
    const verb = action === "archive" ? "переместить тариф в архив" : "восстановить тариф";
    if (!confirm("Вы уверены, что хотите " + verb + " «" + tariff.name + "»?")) return;
    try {
      const response = await fetch("/api/tariffs/" + encodeURIComponent(id) + "/" + action, { method: "POST" }),
        data = await response.json();
      if (!response.ok) throw Error(data.error || "Не удалось изменить статус");
      await loadTariffs();
    } catch (error) {
      alert("Ошибка: " + error.message);
    }
  }
  $("refreshTariffs").addEventListener("click", loadTariffs);
  $("cancelTariffEdit").addEventListener("click", resetTariffForm);
  $("tariffForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget,
      data = new FormData(form),
      id = String(data.get("id") || "");
    const payload = {
      name: String(data.get("name") || "").trim(),
      periodPrices: {
        1: Number(data.get("price1")),
        3: Number(data.get("price3")),
        6: Number(data.get("price6")),
        12: Number(data.get("price12"))
      },
      userLimit: Number(data.get("userLimit")),
      analyticsLevel: String(data.get("analyticsLevel") || "basic"),
      publishOnSite: data.get("publishOnSite") === "on",
      crmEnabled: data.get("crmEnabled") === "on",
      telegramEnabled: data.get("telegramEnabled") === "on",
      maxEnabled: data.get("maxEnabled") === "on",
      messengerSignalTypes: data.getAll("messengerSignalTypes"),
      availableTemplates: [...form.querySelectorAll('input[name="templates"]:checked')].map((input) => input.value)
    };
    const result = $("tariffFormResult");
    result.textContent = "Сохраняем тариф…";
    try {
      const response = await fetch(id ? "/api/tariffs/" + encodeURIComponent(id) : "/api/tariffs", {
          method: id ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }),
        answer = await response.json();
      if (!response.ok) throw Error(answer.error || "Не удалось сохранить тариф");
      const successMessage = id ? "Изменения сохранены." : "Тариф создан.";
      resetTariffForm(false);
      result.textContent = successMessage;
      await loadTariffs();
    } catch (error) {
      result.textContent = "Ошибка: " + error.message;
    }
  });

  $("organizationList").addEventListener("click", async (event) => {
    const button = event.target.closest(".organization-access-history-toggle");
    if (!button) return;
    const orgId = button.dataset.organizationId,
      box = $("organizationList").querySelector('[data-access-history-for="' + CSS.escape(orgId) + '"]');
    if (!box) return;
    if (!box.hidden) {
      box.hidden = true;
      button.textContent = "История доступа";
      return;
    }
    box.hidden = false;
    box.textContent = "Загружаем историю…";
    button.textContent = "Скрыть историю";
    try {
      const r = await fetch("/api/organizations/" + encodeURIComponent(orgId) + "/access-history"),
        items = await r.json();
      if (!r.ok) throw Error(items.error || "Ошибка загрузки");
      box.innerHTML = items.length
        ? items
            .map((item) => {
              const labels = {
                paid_access_terminated: "Досрочное прекращение оплаченного доступа",
                paid_access_restored: "Восстановление оплаченного доступа",
                free_access_terminated: "Досрочное прекращение бесплатного доступа",
                free_access_granted: "Предоставление бесплатного доступа",
                paid_access_created: "Назначение оплаченного доступа",
                paid_access_updated: "Изменение оплаченного доступа"
              };
              const zone = organizationsCache.find((org) => org.id === orgId)?.timeZone || "Europe/Moscow";
              const date = new Date(item.occurredAt).toLocaleString("ru-RU", { timeZone: zone });
              const mode =
                item.payload?.mode === "immediate"
                  ? "Немедленная блокировка"
                  : item.payload?.mode === "grace"
                    ? "Льготный период 3 дня"
                    : "";
              const original = item.payload?.originalExpiresAt
                ? " · Исходное окончание оплаты: " +
                  new Date(item.payload.originalExpiresAt).toLocaleString("ru-RU", { timeZone: zone })
                : "";
              const remaining =
                item.eventType === "paid_access_restored"
                  ? item.payload?.hasRemainingPaidTime
                    ? " · Восстановлен остаток оплаченного срока"
                    : " · Оплаченный срок завершён, новый не создан"
                  : "";
              return (
                '<div class="meta"><strong>' +
                esc(labels[item.eventType] || item.eventType) +
                "</strong> · " +
                esc(date) +
                " · " +
                esc(item.accessType || "") +
                (mode ? " · " + esc(mode) : "") +
                " · Инициатор: " +
                esc(item.actorName) +
                " · Причина: " +
                esc(item.reason || "Не указана") +
                esc(original) +
                esc(remaining) +
                "</div>"
              );
            })
            .join("")
        : '<div class="meta">История доступа пока пуста.</div>';
    } catch (error) {
      box.textContent = "Не удалось загрузить историю: " + error.message;
    }
  });
  $("organizationList").addEventListener("submit", async (event) => {
    const deleteForm = event.target.closest(".organization-delete-form");
    if (deleteForm) {
      event.preventDefault();
      const result = deleteForm.querySelector(".organization-delete-result"),
        organizationId = deleteForm.dataset.organizationId;
      if (!confirm("Удаление организации необратимо. Убедитесь, что архив уже скачан. Продолжить?")) return;
      const button = deleteForm.querySelector('button[type="submit"]');
      button.disabled = true;
      result.textContent = "Удаляем организацию…";
      try {
        const r = await fetch("/api/organizations/" + encodeURIComponent(organizationId), {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              organizationName: deleteForm.elements.organizationName.value,
              confirmed: deleteForm.elements.confirmed.checked
            })
          }),
          d = await r.json();
        if (!r.ok) throw Error(d.error || "Не удалось удалить организацию");
        result.textContent = "Организация удалена. Запись сохранена в системном журнале Создателя.";
        await loadOrganizations();
      } catch (error) {
        result.textContent = "Ошибка: " + error.message;
        button.disabled = false;
      }
      return;
    }
    const freeForm = event.target.closest(".organization-free-access-form");
    if (freeForm) {
      event.preventDefault();
      const result = freeForm.querySelector(".organization-free-access-result");
      result.textContent = "Предоставляем доступ…";
      try {
        const r = await fetch(
            "/api/organizations/" + encodeURIComponent(freeForm.dataset.organizationId) + "/free-access",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                tariffId: freeForm.elements.tariffId.value,
                expiresAt: freeForm.elements.expiresAt.value,
                reason: freeForm.elements.reason.value
              })
            }
          ),
          d = await r.json();
        if (!r.ok) throw Error(d.error || "Не удалось предоставить бесплатный доступ");
        result.textContent = "Бесплатный доступ предоставлен";
        await loadOrganizations();
      } catch (error) {
        result.textContent = "Ошибка: " + error.message;
      }
      return;
    }
    const paidTerminationForm = event.target.closest(".organization-paid-termination-form");
    if (paidTerminationForm) {
      event.preventDefault();
      const result = paidTerminationForm.querySelector(".organization-paid-termination-result");
      result.textContent = "Прекращаем доступ…";
      try {
        const r = await fetch(
            "/api/organizations/" +
              encodeURIComponent(paidTerminationForm.dataset.organizationId) +
              "/access/terminate",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                mode: paidTerminationForm.elements.mode.value,
                reason: paidTerminationForm.elements.reason.value,
                confirmed: paidTerminationForm.elements.confirmed.checked
              })
            }
          ),
          d = await r.json();
        if (!r.ok) throw Error(d.error || "Не удалось прекратить доступ");
        result.textContent =
          d.mode === "immediate"
            ? "Доступ заблокирован немедленно"
            : "Начался льготный период до " + new Date(d.graceEndsAt).toLocaleString("ru-RU");
        await loadOrganizations();
      } catch (error) {
        result.textContent = "Ошибка: " + error.message;
      }
      return;
    }
    const paidRestoreForm = event.target.closest(".organization-paid-restore-form");
    if (paidRestoreForm) {
      event.preventDefault();
      const result = paidRestoreForm.querySelector(".organization-paid-restore-result");
      result.textContent = "Восстанавливаем доступ…";
      try {
        const r = await fetch(
            "/api/organizations/" + encodeURIComponent(paidRestoreForm.dataset.organizationId) + "/access/restore",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                reason: paidRestoreForm.elements.reason.value,
                confirmed: paidRestoreForm.elements.confirmed.checked
              })
            }
          ),
          d = await r.json();
        if (!r.ok) throw Error(d.error || "Не удалось восстановить доступ");
        result.textContent = d.hasRemainingPaidTime
          ? "Оставшаяся часть оплаченного периода восстановлена"
          : "Блокировка снята; оплаченный период завершён, новый не создан";
        await loadOrganizations();
      } catch (error) {
        result.textContent = "Ошибка: " + error.message;
      }
      return;
    }
    const terminateForm = event.target.closest(".organization-free-termination-form");
    if (terminateForm) {
      event.preventDefault();
      const result = terminateForm.querySelector(".organization-free-termination-result");
      result.textContent = "Прекращаем доступ…";
      try {
        const r = await fetch(
            "/api/organizations/" + encodeURIComponent(terminateForm.dataset.organizationId) + "/free-access/terminate",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                reason: terminateForm.elements.reason.value,
                confirmed: terminateForm.elements.confirmed.checked
              })
            }
          ),
          d = await r.json();
        if (!r.ok) throw Error(d.error || "Не удалось прекратить бесплатный доступ");
        result.textContent =
          "Доступ прекращён. Начался льготный период до " + new Date(d.graceEndsAt).toLocaleString("ru-RU");
        await loadOrganizations();
      } catch (error) {
        result.textContent = "Ошибка: " + error.message;
      }
      return;
    }
  });
  async function loadOrganizations() {
    const box = $("organizationList");
    box.textContent = "Загружаем организации…";
    try {
      const r = await fetch("/api/organizations"),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Ошибка загрузки");
      organizationsCache = d;
      drawOrganizations();
    } catch (e) {
      box.textContent = "Не удалось загрузить организации: " + e.message;
    }
  }
  $("refreshOrganizations").addEventListener("click", loadOrganizations);
  $("organizationSearch").addEventListener("input", drawOrganizations);

  $("organizationList").addEventListener("click", async (e) => {
    const pilotRevoke = e.target.closest(".organization-crm-pilot-revoke");
    if (pilotRevoke) {
      const reason = prompt("Причина отзыва пилотного доступа (необязательно)");
      if (reason === null) return;
      pilotRevoke.disabled = true;
      try {
        const r = await fetch(
            "/api/creator/organizations/" +
              encodeURIComponent(pilotRevoke.dataset.organizationId) +
              "/crm-pilot-access",
            { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) }
          ),
          d = await r.json();
        if (!r.ok) throw Error(d.error || "Не удалось отозвать пилотный доступ");
        await loadOrganizations();
      } catch (error) {
        pilotRevoke.disabled = false;
        alert(error.message);
      }
      return;
    }
    const cancel = e.target.closest(".organization-tariff-cancel");
    if (cancel) {
      cancel.disabled = true;
      try {
        const r = await fetch(
            "/api/organizations/" + encodeURIComponent(cancel.dataset.organizationId) + "/tariff-change/cancel",
            { method: "POST" }
          ),
          d = await r.json();
        if (!r.ok) throw Error(d.error || "Не удалось отменить понижение");
        await loadOrganizations();
      } catch (error) {
        cancel.disabled = false;
        alert(error.message);
      }
      return;
    }
    const button = e.target.closest(".organization-history-toggle");
    if (!button) return;
    const orgId = button.dataset.organizationId,
      box = $("organizationList").querySelector('[data-history-for="' + CSS.escape(orgId) + '"]');
    if (!box) return;
    if (!box.hidden) {
      box.hidden = true;
      button.textContent = "История тарифов";
      return;
    }
    box.hidden = false;
    box.textContent = "Загружаем историю…";
    button.textContent = "Скрыть историю";
    try {
      const r = await fetch("/api/organizations/" + encodeURIComponent(orgId) + "/tariff-history"),
        items = await r.json();
      if (!r.ok) throw Error(items.error || "Ошибка загрузки");
      box.innerHTML = items.length
        ? items
            .map(
              (item) =>
                '<div class="meta">' +
                esc(
                  new Date(item.effectiveAt).toLocaleString("ru-RU", {
                    timeZone: organizationsCache.find((org) => org.id === orgId)?.timeZone || "Europe/Moscow"
                  })
                ) +
                " · " +
                esc(item.previousTariffName || "Без тарифа") +
                " → " +
                esc(item.newTariffName || "Без тарифа") +
                " · " +
                esc(item.actorName) +
                " · " +
                esc(item.reason || "Без комментария") +
                "</div>"
            )
            .join("")
        : '<div class="meta">История назначений пока пуста.</div>';
    } catch (err) {
      box.textContent = "Не удалось загрузить историю: " + err.message;
    }
  });
  $("organizationList").addEventListener("change", (e) => {
    if (e.target.name === "unlimited") {
      const input = e.target.form?.elements.userLimit;
      if (input) input.disabled = e.target.checked;
    }
  });
  $("organizationList").addEventListener("submit", async (e) => {
    const pilotForm = e.target.closest(".organization-crm-pilot-form");
    if (pilotForm) {
      e.preventDefault();
      const result = pilotForm.parentElement.querySelector(".organization-crm-pilot-result");
      result.textContent = "Включаем пилотный доступ…";
      try {
        const expires = new Date(pilotForm.elements.expiresAt.value + "T23:59:59");
        const r = await fetch(
            "/api/creator/organizations/" + encodeURIComponent(pilotForm.dataset.organizationId) + "/crm-pilot-access",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ reason: pilotForm.elements.reason.value.trim(), expiresAt: expires.toISOString() })
            }
          ),
          d = await r.json();
        if (!r.ok) throw Error(d.error || "Не удалось включить пилотный доступ");
        await loadOrganizations();
      } catch (error) {
        result.textContent = "Ошибка: " + error.message;
      }
      return;
    }
    const trialExtensionForm = e.target.closest(".organization-trial-extension-form");
    if (trialExtensionForm) {
      e.preventDefault();
      const result = trialExtensionForm.querySelector(".organization-trial-extension-result");
      result.textContent = "Продлеваем пробный период…";
      try {
        const r = await fetch(
            "/api/organizations/" + encodeURIComponent(trialExtensionForm.dataset.organizationId) + "/trial/extend",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ days: Number(trialExtensionForm.elements.days.value) })
            }
          ),
          d = await r.json();
        if (!r.ok) throw Error(d.error || "Не удалось продлить пробный период");
        result.textContent =
          "Пробный период продлён до " +
          new Date(d.expiresAt).toLocaleString("ru-RU") +
          " (добавлено дней: " +
          d.addedDays +
          ")";
        await loadOrganizations();
      } catch (error) {
        result.textContent = "Ошибка: " + error.message;
      }
      return;
    }
    const tariffForm = e.target.closest(".organization-tariff-form");
    if (tariffForm) {
      e.preventDefault();
      const result = tariffForm.querySelector(".organization-tariff-result");
      result.textContent = "Рассчитываем смену тарифа…";
      try {
        const r = await fetch(
            "/api/organizations/" + encodeURIComponent(tariffForm.dataset.organizationId) + "/tariff-change",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                tariffId: tariffForm.elements.tariffId.value,
                periodMonths: tariffForm.elements.periodMonths
                  ? Number(tariffForm.elements.periodMonths.value)
                  : undefined
              })
            }
          ),
          d = await r.json();
        if (!r.ok) throw Error(d.error || "Не удалось сменить тариф");
        if (d.mode === "upgrade_payment_required")
          result.textContent =
            "Создан заказ " +
            d.orderId +
            " на доплату " +
            Number(d.amount).toLocaleString("ru-RU") +
            " ₽. Текущий тариф сохранён до подтверждения оплаты.";
        else if (d.mode === "downgrade_scheduled")
          result.textContent =
            "Понижение запланировано на " +
            new Date(d.effectiveAt).toLocaleString("ru-RU") +
            ". До этой даты действует текущий тариф.";
        else result.textContent = "Тариф изменён без доплаты.";
        await loadOrganizations();
      } catch (err) {
        result.textContent = "Ошибка: " + err.message;
      }
      return;
    }
    const form = e.target.closest(".organization-limit-form");
    if (!form) return;
    e.preventDefault();
    const result = form.querySelector(".organization-limit-result"),
      unlimited = form.elements.unlimited.checked,
      userLimit = Number(form.elements.userLimit.value);
    result.textContent = "Сохраняем…";
    try {
      const r = await fetch("/api/organizations/" + encodeURIComponent(form.dataset.organizationId) + "/limit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ unlimited, userLimit })
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось сохранить лимит");
      result.textContent = "Сохранено";
      await loadOrganizations();
    } catch (err) {
      result.textContent = "Ошибка: " + err.message;
    }
  });
  const organizationCreateForm = $("organizationCreateForm");
  if (organizationCreateForm) {
    const trialToggle = organizationCreateForm.elements.trialPeriod,
      emailField = organizationCreateForm.elements.email,
      expiryField = organizationCreateForm.elements.accessExpiresAt,
      usernameField = organizationCreateForm.elements.username;
    const periodField = organizationCreateForm.elements.periodMonths,
      periodLabel = $("organizationCreatePeriodField");
    const syncTrialFields = () => {
      const loginIsEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(usernameField.value.trim());
      emailField.required = trialToggle.checked && !loginIsEmail;
      expiryField.disabled = trialToggle.checked;
      if (periodLabel) periodLabel.hidden = trialToggle.checked;
      if (periodField) periodField.required = !trialToggle.checked;
    };
    trialToggle.addEventListener("change", syncTrialFields);
    usernameField.addEventListener("input", syncTrialFields);
    syncTrialFields();
  }
  $("organizationCreateForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      payload = {};
    [
      "companyName",
      "adminName",
      "username",
      "password",
      "phone",
      "email",
      "website",
      "telegram",
      "whatsapp",
      "max",
      "vk",
      "tariffId",
      "accessExpiresAt",
      "periodMonths",
      "timeZone"
    ].forEach((k) => (payload[k] = f.get(k)));
    payload.trialPeriod = f.get("trialPeriod") === "on";
    const result = $("organizationCreateResult");
    result.textContent = "Создаём организацию…";
    try {
      const r = await fetch("/api/organizations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось создать организацию");
      result.textContent = payload.trialPeriod
        ? "Организация создана. Пробный период — 7 дней."
        : "Организация и учётная запись администратора созданы.";
      e.currentTarget.reset();
      const trialToggle = e.currentTarget.elements.trialPeriod;
      if (trialToggle) {
        trialToggle.checked = true;
        trialToggle.dispatchEvent(new Event("change"));
      }
      await loadOrganizations();
    } catch (err) {
      result.textContent = "Ошибка: " + err.message;
    }
  });
  if (["admin", "manager"].includes(currentUser.role)) {
    const crmEsc = (v) =>
      String(v ?? "").replace(
        /[&<>"']/g,
        (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
      );
    async function loadCrmSettings() {
      const mount = $("crmSettingsMount");
      if (!mount) return;
      try {
        const r = await fetch("/api/crm/settings"),
          s = await r.json();
        if (!r.ok) throw Error(s.error || "Не удалось загрузить настройки CRM");
        const p = s.managerPermissions || {},
          t = s.signalThresholds || {};
        const cb = (name, checked, label) =>
          '<label class="checkbox-setting"><input type="checkbox" name="' +
          name +
          '"' +
          (checked ? " checked" : "") +
          ">" +
          label +
          "</label>";
        mount.innerHTML =
          '<form id="crmSettingsForm"><h4 class="crm-settings-subhead">Доступ менеджеров</h4>' +
          cb("managersCanViewAllDeals", s.managersCanViewAllDeals, "Менеджеры видят все сделки организации") +
          cb("operator_payments", p.operator_payments, "Разрешить оплату оператору") +
          cb("refunds", p.refunds, "Разрешить оформление возвратов") +
          cb("close_operator_settlement", p.close_operator_settlement, "Разрешить закрытие расчёта с оператором") +
          cb("manage_inbox", p.manage_inbox, "Разрешить ручную обработку входящих заявок") +
          '<div class="field-grid settings-grid"><label>За сколько дней до вылета напоминать о долге<input name="debtDays" type="number" min="0" max="60" step="1" value="' +
          crmEsc(t.debt_before_departure_days ?? 7) +
          '"></label><label>Причины отказа (одна на строку)<textarea name="lossReasons" rows="5">' +
          crmEsc((s.lossReasons || []).join("\n")) +
          '</textarea></label></div><div class="actions"><button type="submit">Сохранить настройки CRM</button></div><div id="crmSettingsResult" class="result" aria-live="polite"></div></form>';
        loadCrmDocuments();
        $("crmSettingsForm").addEventListener("submit", async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget),
            out = $("crmSettingsResult");
          const debtDays = Number(f.get("debtDays"));
          if (!Number.isInteger(debtDays) || debtDays < 0 || debtDays > 60) {
            out.textContent = "Порог долга должен быть от 0 до 60 дней.";
            return;
          }
          const body = {
            version: Number(s.version),
            managersCanViewAllDeals: f.get("managersCanViewAllDeals") === "on",
            managerPermissions: {
              ...p,
              operator_payments: f.get("operator_payments") === "on",
              refunds: f.get("refunds") === "on",
              close_operator_settlement: f.get("close_operator_settlement") === "on",
              manage_inbox: f.get("manage_inbox") === "on"
            },
            signalThresholds: { ...t, debt_before_departure_days: debtDays },
            lossReasons: String(f.get("lossReasons") || "")
              .split("\n")
              .map((x) => x.trim())
              .filter(Boolean),
            notifications: s.notifications || {}
          };
          try {
            const x = await fetch("/api/crm/settings", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body)
              }),
              d = await x.json().catch(() => ({}));
            if (!x.ok) throw Error(d.error || "Ошибка сохранения");
            await loadCrmSettings();
            $("crmSettingsResult").textContent = "Настройки CRM сохранены.";
          } catch (err) {
            out.textContent = err.message;
          }
        });
      } catch (err) {
        mount.textContent = err.message;
      }
    }
    // Договоры: реквизиты агентства, справочник туроператоров и шаблон договора.
    async function loadCrmDocuments() {
      const mount = $("crmDocumentsMount");
      if (!mount) return;
      let s;
      try {
        const r = await fetch("/api/crm/documents/settings");
        s = await r.json();
        if (!r.ok) throw Error(s.error || "Не удалось загрузить настройки договоров");
      } catch (err) {
        mount.textContent = err.message;
        return;
      }
      const field = (name, label, value, wide) =>
        "<label" +
        (wide ? ' class="wide"' : "") +
        ">" +
        crmEsc(label) +
        '<input name="' +
        name +
        '" value="' +
        crmEsc(value || "") +
        '" maxlength="1000"></label>';
      const area = (name, label, value) =>
        '<label class="wide">' +
        crmEsc(label) +
        '<textarea name="' +
        name +
        '" rows="3" maxlength="2000">' +
        crmEsc(value || "") +
        "</textarea></label>";
      const req = s.requisites || {};
      const reqFields = s.requisiteFields || {};
      const operatorForm = (o) =>
        '<form class="crm-operator-form" data-operator="' +
        crmEsc(o.id || "") +
        '"><div class="field-grid settings-grid">' +
        field("name", "Название (как в сделках)", o.name) +
        Object.entries(s.operatorFields || {})
          .map(([k, label]) =>
            k === "financialGuarantee" || k === "agencyAgreement" ? area(k, label, o[k]) : field(k, label, o[k])
          )
          .join("") +
        '</div><div class="actions"><button type="submit">' +
        (o.id ? "Сохранить" : "Добавить туроператора") +
        "</button>" +
        (o.id ? '<button type="button" class="secondary" data-delete-operator>Удалить</button>' : "") +
        '</div><div class="result" aria-live="polite"></div></form>';
      const templates = s.templates || { contract: s.template || {} };
      const templateBox = (kind, title) => {
        const tpl = templates[kind] || {};
        const q = "/api/crm/documents/template?kind=" + kind;
        return (
          '<div class="crm-template-box" data-kind="' +
          kind +
          '"><p>' +
          title +
          ": <b>" +
          (tpl.custom
            ? crmEsc(tpl.fileName) + "</b>, загружен " + crmEsc(new Date(tpl.uploadedAt).toLocaleDateString("ru-RU"))
            : "шаблон TourBoard</b>") +
          '</p><div class="actions"><a class="button secondary" href="' +
          q +
          '&default=1">Скачать шаблон по умолчанию</a>' +
          (tpl.custom
            ? '<a class="button secondary" href="' +
              q +
              '">Скачать текущий</a><button type="button" class="secondary" data-template-reset>Вернуть шаблон по умолчанию</button>'
            : "") +
          '<label class="button">Загрузить свой (.docx)<input type="file" data-template-file accept=".docx" hidden></label></div>' +
          '<div class="result" data-template-result aria-live="polite"></div></div>'
        );
      };
      mount.innerHTML =
        '<p class="hint">Шаблоны договора и счёта по умолчанию универсальные. Перед использованием желательно согласовать их с юристом вашей компании.</p>' +
        templateBox("contract", "Договор") +
        templateBox("invoice", "Счёт") +
        '<p class="hint">Чтобы изменить шаблон, скачайте его, поправьте в Word и загрузите обратно. Данные сделки подставляются вместо меток вида {{тур.отель}}.</p>' +
        (s.pdfAvailable
          ? ""
          : '<p class="hint">Скачивание в PDF включится после установки LibreOffice на сервере. Word доступен уже сейчас.</p>') +
        '<details><summary>Метки для шаблонов</summary><ul class="crm-variables">' +
        (s.variables || [])
          .map((v) => "<li><code>{{" + crmEsc(v.name) + "}}</code> — " + crmEsc(v.label) + "</li>")
          .join("") +
        "</ul></details>" +
        '<form id="crmRequisitesForm"><h4 class="crm-settings-subhead">Реквизиты агентства для договора и счёта</h4><div class="field-grid settings-grid">' +
        Object.entries(reqFields)
          .map(([k, label]) => field(k, label, req[k]))
          .join("") +
        '</div><p class="hint">Должность подписанта пишите так, как она звучит в договоре: «генерального директора», «индивидуального предпринимателя».</p>' +
        '<div class="actions"><button type="submit">Сохранить реквизиты</button></div><div id="crmRequisitesResult" class="result" aria-live="polite"></div></form>' +
        '<h4 class="crm-settings-subhead">Туроператоры</h4><p class="hint">Данные туроператора попадают в договор. Название должно совпадать с тем, что менеджеры пишут в сделке.</p>' +
        (s.operators || [])
          .map(
            (o) =>
              '<details class="crm-operator"><summary>' +
              crmEsc(o.name) +
              (o.registryNumber ? " · " + crmEsc(o.registryNumber) : "") +
              "</summary>" +
              operatorForm(o) +
              "</details>"
          )
          .join("") +
        (() => {
          const added = new Set((s.operators || []).map((o) => o.registryNumber).filter(Boolean));
          const left = (s.registry || []).filter((e) => !added.has(e.registryNumber));
          return left.length
            ? '<form id="crmRegistryForm" class="crm-registry-form"><label>Из реестра туроператоров<select name="registryNumber">' +
                left
                  .map(
                    (e) =>
                      '<option value="' +
                      crmEsc(e.registryNumber) +
                      '">' +
                      crmEsc(e.name + " · " + e.shortName + " · " + e.registryNumber) +
                      "</option>"
                  )
                  .join("") +
                '</select></label><button type="submit">Добавить</button><div class="result" aria-live="polite"></div>' +
                '<p class="hint">Данные из единого федерального реестра туроператоров. Агентский договор и финансовое обеспечение допишите сами: в выписке их нет.</p></form>'
            : "";
        })() +
        '<details class="crm-operator"><summary>＋ Добавить туроператора вручную</summary>' +
        operatorForm({}) +
        "</details>";
      const out = (id, text) => {
        const el = $(id);
        if (el) el.textContent = text;
      };
      $("crmRequisitesForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const requisites = Object.fromEntries(new FormData(e.currentTarget));
        try {
          const r = await fetch("/api/crm/documents/settings", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ requisites })
            }),
            d = await r.json().catch(() => ({}));
          if (!r.ok) throw Error(d.error || "Ошибка сохранения");
          out("crmRequisitesResult", "Реквизиты сохранены.");
        } catch (err) {
          out("crmRequisitesResult", err.message);
        }
      });
      $("crmRegistryForm")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        try {
          const r = await fetch("/api/crm/documents/operators", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ registryNumber: new FormData(form).get("registryNumber") })
            }),
            d = await r.json().catch(() => ({}));
          if (!r.ok) throw Error(d.error || "Ошибка сохранения");
          await loadCrmDocuments();
        } catch (err) {
          form.querySelector(".result").textContent = err.message;
        }
      });
      mount.querySelectorAll(".crm-operator-form").forEach((form) => {
        const id = form.dataset.operator;
        const result = form.querySelector(".result");
        form.addEventListener("submit", async (e) => {
          e.preventDefault();
          try {
            const r = await fetch("/api/crm/documents/operators" + (id ? "/" + encodeURIComponent(id) : ""), {
                method: id ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(Object.fromEntries(new FormData(form)))
              }),
              d = await r.json().catch(() => ({}));
            if (!r.ok) throw Error(d.error || "Ошибка сохранения");
            await loadCrmDocuments();
          } catch (err) {
            result.textContent = err.message;
          }
        });
        form.querySelector("[data-delete-operator]")?.addEventListener("click", async () => {
          if (!confirm("Удалить туроператора из справочника?")) return;
          const r = await fetch("/api/crm/documents/operators/" + encodeURIComponent(id), { method: "DELETE" });
          if (r.ok) await loadCrmDocuments();
          else result.textContent = "Не удалось удалить";
        });
      });
      mount.querySelectorAll(".crm-template-box").forEach((box) => {
        const kind = box.dataset.kind;
        const result = box.querySelector("[data-template-result]");
        const say = (text) => (result.textContent = text);
        box.querySelector("[data-template-file]").addEventListener("change", async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          if (file.size > 5 * 1024 * 1024) return say("Файл больше 5 МБ.");
          say("Проверяем шаблон…");
          try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            let bin = "";
            for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            const r = await fetch("/api/crm/documents/template?kind=" + kind, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ fileName: file.name, contentBase64: btoa(bin) })
              }),
              d = await r.json().catch(() => ({}));
            if (!r.ok) throw Error(d.error || "Не удалось загрузить шаблон");
            await loadCrmDocuments();
            const fresh = $("crmDocumentsMount").querySelector(
              '.crm-template-box[data-kind="' + kind + '"] [data-template-result]'
            );
            if (fresh)
              fresh.textContent = d.unknownTags?.length
                ? "Шаблон загружен. Эти метки не распознаны и останутся пустыми: " + d.unknownTags.join(", ")
                : "Шаблон загружен.";
          } catch (err) {
            say(err.message);
          }
        });
        box.querySelector("[data-template-reset]")?.addEventListener("click", async () => {
          if (!confirm("Вернуть шаблон TourBoard? Ваш шаблон будет удалён.")) return;
          const r = await fetch("/api/crm/documents/template?kind=" + kind, { method: "DELETE" });
          if (r.ok) await loadCrmDocuments();
          else say("Не удалось вернуть шаблон");
        });
      });
    }
    window.__tbLoadCrmSettings = loadCrmSettings;
    fetch("/api/crm/access")
      .then((r) => (r.ok ? r.json() : null))
      .then((access) => {
        if (!access || !access.allowed) return;
        if (currentUser.role === "admin") {
          window.__tbCrmAdmin = true;
          $("adminSettingsTab").hidden = false;
          $("adminSettingsTab").style.display = "";
          if (location.hash === "#settingsPanel") $("adminSettingsTab").click();
          const box = $("crmSettingsSection");
          if (box && document.querySelector(".cabinet-tab.active")?.dataset.tab === "settingsPanel") {
            box.hidden = false;
            const docsBox = $("crmDocumentsSection");
            if (docsBox) docsBox.hidden = false;
            loadCrmSettings();
          }
        }
        ["crmTodayTab", "crmDealsTab", "crmReportsTab"].forEach((id) => {
          const el = $(id);
          if (el) {
            el.hidden = false;
            el.style.display = "";
          }
        });
        const ct = access.canWrite !== false ? $("clientsTab") : null;
        if (ct) {
          ct.title = "Клиенты ведутся в CRM";
          ct.addEventListener(
            "click",
            (e) => {
              e.stopImmediatePropagation();
              e.preventDefault();
              location.href = "/crm#clients";
            },
            true
          );
        }
        if (ct && location.hash === "#clientsPanel") location.replace("/crm#clients");
      })
      .catch(() => {});
  }
  {
    const requestedTab = location.hash.slice(1);
    if (
      (requestedTab === "new" || requestedTab.startsWith("new?")) &&
      !editRoute &&
      currentUser.role !== "creator" &&
      !document.body.classList.contains("subscription-readonly")
    ) {
      const clientId = new URLSearchParams(requestedTab.split("?")[1] || "").get("clientId") || "";
      history.replaceState(null, "", location.pathname);
      startNewCollection(clientId);
    }
    if (requestedTab && (cabinetTabSections.includes(requestedTab) || requestedTab === "settingsPanel")) {
      const tab = document.querySelector('.cabinet-tab[data-tab="' + requestedTab + '"]');
      if (tab && !tab.hidden && tab.style.display !== "none") tab.click();
    }
  }
  if (["admin", "manager"].includes(currentUser.role) && !subscriptionAccess?.restricted)
    window.TBFirstRun?.init("cabinet");
})();
