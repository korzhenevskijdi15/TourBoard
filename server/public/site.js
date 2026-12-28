(() => {
  "use strict";
  const $ = (s) => document.querySelector(s),
    content = $("#site-content"),
    path =
      (location.pathname.length > 1 && location.pathname.endsWith("/")
        ? location.pathname.slice(0, -1)
        : location.pathname) || "/",
    year = $("#year");
  year.textContent = new Date().getFullYear();
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
    );
  const money = (n) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(Number(n) || 0) + " ₽";
  const pageTitles = {
    "/": "TourBoard — подборки туров для туристических агентств",
    "/features": "Возможности TourBoard — сервис для турагентств",
    "/tariffs": "Тарифы и подписка на сервис TourBoard для турагентства",
    "/start": "Инструкция по созданию подборок туров — TourBoard",
    "/examples": "Примеры подборок туров — TourBoard",
    "/faq": "Вопросы о создании подборок туров и работе TourBoard",
    "/offer": "Публичная оферта — TourBoard",
    "/crm-dlya-turagentstva": "CRM для турагентства: сделки, оплаты и напоминания — TourBoard"
  };
  const pageDescriptions = {
    "/": "Создавайте красивые подборки туров, оформляйте предложения для туристов, отправляйте клиентам в один клик, отслеживайте просмотры и ведите заявки во встроенной CRM.",
    "/features":
      "TourBoard — онлайн-программа для турагентств и менеджеров по туризму. Все инструменты турагента в одном кабинете: подбор туров, оформление подборок, отправка клиентам, статистика, обратная связь и CRM для ведения заявок.",
    "/tariffs":
      "Сравните тарифы TourBoard для туристических агентств: лимиты пользователей, шаблоны подборок, аналитика и доступные периоды оплаты.",
    "/start":
      "Пошаговая инструкция для турагента: настройка организации, установка расширения Chrome, добавление предложений, создание и отправка подборки клиенту.",
    "/examples":
      "Посмотрите, как выглядят готовые подборки в TourBoard: фотографии, цены и детали поездки на одной странице. Так вы можете показать варианты отдыха и отправить их туристам в один клик.",
    "/faq":
      "Ответы на вопросы турагентов о создании подборок, расширении Chrome, отправке предложений клиентам, CRM, тарифах и аналитике.",
    "/offer":
      "Публичная оферта TourBoard: условия предоставления доступа к сервису для туристических агентств и организаций.",
    "/crm-dlya-turagentstva":
      "CRM для турагентства, которая заполняется сама: сделка создаётся при сохранении подборки туров, заявки «Забронировать» попадают в CRM, а менеджер получает задачи, напоминания об оплатах и отчёты."
  };
  document.title = pageTitles[path] || pageTitles["/"];
  const description = document.querySelector('meta[name="description"]');
  if (description) description.setAttribute("content", pageDescriptions[path] || pageDescriptions["/"]);
  const ogDescription = document.querySelector('meta[property="og:description"]');
  if (ogDescription) ogDescription.setAttribute("content", pageDescriptions[path] || pageDescriptions["/"]);
  const navKey =
    path === "/features"
      ? "features"
      : path === "/tariffs"
        ? "tariffs"
        : path === "/start"
          ? "start"
          : path === "/examples"
            ? "examples"
            : path === "/faq"
              ? "faq"
              : path === "/crm-dlya-turagentstva"
                ? "crm"
                : "";
  document.querySelectorAll("[data-nav]").forEach((a) => {
    if (a.dataset.nav === navKey) a.classList.add("active");
  });

  const preview = () =>
    '<div class="product-preview" aria-label="Личный кабинет TourBoard — мои подборки"><img class="hero-screen" src="/images/getting-started/gl-screen.webp" alt="Личный кабинет TourBoard — раздел «Мои подборки»" fetchpriority="high"></div>';
  const cta = (
    title = "Начните работать с TourBoard уже сегодня",
    desc = "Выберите подходящий тариф и создавайте подборки для своих клиентов.",
    label = "Выбрать тариф"
  ) =>
    '<section class="cta-band"><div><h2>' +
    title +
    "</h2><p>" +
    desc +
    '</p></div><a class="button button-primary" href="/tariffs">' +
    label +
    " →</a></section>";
  // Главная — посадочная страница. Разметку целиком отдаёт сервер (server/landing-page.js),
  // здесь только переключатели, демо расширения, калькулятор и формы почты.
  function home() {
    const root = content.querySelector(".lp");
    if (!root) return;
    const pick = (selector) => Array.from(root.querySelectorAll(selector));

    pick("[data-pains-mode]").forEach((button) =>
      button.addEventListener("click", () => {
        const mode = button.dataset.painsMode;
        pick("[data-pains-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
        pick("[data-pains]").forEach((group) => (group.hidden = group.dataset.pains !== mode));
      })
    );

    const list = root.querySelector("[data-picked-list]"),
      counter = root.querySelector("[data-picked-count]");
    const word = (k) => (k === 1 ? "объект" : k > 1 && k < 5 ? "объекта" : "объектов");
    const renderPicked = () => {
      const picked = pick(".lp-add")
        .filter((b) => b.getAttribute("aria-pressed") === "true")
        .map((b) => ({ hotel: b.dataset.hotel, price: Number(b.dataset.price) || 0 }))
        .sort((x, y) => x.price - y.price);
      if (counter) counter.textContent = picked.length + " " + word(picked.length) + " в подборке · сортировка по цене";
      if (list)
        list.innerHTML = picked.length
          ? picked
              .map(
                (x) =>
                  '<div class="lp-picked"><strong>' +
                  esc(x.hotel) +
                  "</strong><span>" +
                  money(x.price) +
                  "</span></div>"
              )
              .join("")
          : '<p class="lp-picked-empty">Нажмите «+ В подборку» у тура слева</p>';
    };
    pick(".lp-add").forEach((button) =>
      button.addEventListener("click", () => {
        const on = button.getAttribute("aria-pressed") !== "true";
        button.setAttribute("aria-pressed", String(on));
        button.textContent = on ? "✓ В подборке" : "+ В подборку";
        renderPicked();
      })
    );

    const hoursOut = root.querySelector("[data-calc-hours]");
    pick("[data-calc]").forEach((button) =>
      button.addEventListener("click", () => {
        const n = Number(button.dataset.calc) || 0;
        pick("[data-calc]").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
        if (hoursOut) hoursOut.textContent = String(Math.round((n * 15 * 4.3) / 60));
      })
    );

    pick("[data-trial-form]").forEach((form) => {
      const input = form.querySelector('input[type="email"]'),
        submit = form.querySelector('button[type="submit"]'),
        message = form.querySelector(".lp-form-message"),
        resend = form.querySelector(".lp-resend");
      let registeredEmail = "";
      const show = (kind, text) => {
        message.className = "lp-form-message is-" + kind;
        message.textContent = text;
      };
      const post = async (url) => {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept": "application/json" },
          body: JSON.stringify({ email: registeredEmail })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Не удалось выполнить запрос");
        return data;
      };
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!input.reportValidity()) return;
        registeredEmail = input.value.trim().toLowerCase();
        submit.disabled = true;
        resend.hidden = true;
        show("info", "Оформляем тестовый период…");
        try {
          const data = await post("/api/public/trial");
          if (typeof ym === "function") ym(114930639, "reachGoal", "trial_request_success");
          input.disabled = true;
          submit.hidden = true;
          if (data.emailSent)
            show(
              "success",
              "Готово! Тестовый период на 7 дней активирован. Ссылка для создания пароля отправлена на " +
                registeredEmail +
                ". Проверьте также папку «Спам»."
            );
          else {
            show(
              "info",
              data.message || "Тестовый период создан. Письмо не отправлено — запросите повторную отправку ссылки."
            );
            resend.hidden = false;
          }
        } catch (error) {
          submit.disabled = false;
          if (/уже использовался|уже существует/.test(error.message))
            show(
              "info",
              error.message + " Если вы уже оформляли тестовый период, проверьте почту или войдите в личный кабинет."
            );
          else show("error", error.message);
        }
      });
      resend.addEventListener("click", async () => {
        if (!registeredEmail) return;
        resend.disabled = true;
        show("info", "Отправляем новую ссылку…");
        try {
          const data = await post("/api/public/trial/resend-setup-link");
          show("success", data.message || "Новая ссылка отправлена. Проверьте почту.");
        } catch (error) {
          show("error", error.message);
        } finally {
          resend.disabled = false;
        }
      });
    });
  }
  const tariffCompare = (tariffs, families, selected, templateNames, money) => {
    const groups = families
      .map((f) => ({
        f,
        items: tariffs.filter((t) =>
          String(t.name || "")
            .trim()
            .toLocaleLowerCase("ru")
            .startsWith(f.key.toLocaleLowerCase("ru"))
        )
      }))
      .filter((g) => g.items.length);
    if (!groups.length) return "";
    const rows = [
      ["Пользователей", (g) => "до " + g.items.map((t) => Number(t.userLimit || 0)).join(" или до ")],
      [
        "Стоимость за " + selected + " мес.",
        (g) => {
          const prices = g.items.map((t) => Number((t.periodPrices || {})[String(selected)] || 0)).filter((n) => n > 0);
          return prices.length ? "от " + money(Math.min(...prices)) : "—";
        }
      ],
      [
        "Шаблоны подборок",
        (g) => {
          const list = Array.isArray(g.items[0].availableTemplates) ? g.items[0].availableTemplates : [];
          const names = list.map((key) => templateNames[key]).filter(Boolean);
          return names.length ? names.length + ": " + esc(names.join(", ")) : "—";
        }
      ],
      ["Аналитика", (g) => (g.items[0].analyticsLevel === "advanced" ? "Расширенная" : "Базовая")],
      [
        "CRM: сделки, оплаты, задачи",
        (g) =>
          g.items[0].crmEnabled === true
            ? '<span class="tf-yes" aria-label="Есть">✓</span>'
            : '<span class="tf-no" aria-label="Нет">—</span>'
      ]
    ];
    return (
      '<div class="lp-head"><p class="lp-eyebrow">Сравнение</p><h2>Что входит в каждый тариф</h2></div><div class="tf-table-wrap"><table class="tf-table"><thead><tr><th scope="col"><span class="lp-visually-hidden">Параметр</span></th>' +
      groups
        .map((g) => '<th scope="col"' + (g.f.popular ? ' class="is-popular"' : "") + ">" + g.f.title + "</th>")
        .join("") +
      "</tr></thead><tbody>" +
      rows
        .map(
          ([label, value]) =>
            '<tr><th scope="row">' +
            label +
            "</th>" +
            groups.map((g) => '<td data-label="' + esc(g.f.title) + '">' + value(g) + "</td>").join("") +
            "</tr>"
        )
        .join("") +
      "</tbody></table></div>"
    );
  };
  async function tariffs() {
    content.innerHTML =
      '<div class="lp tf"><section class="tf-hero"><p class="lp-pill">Тарифы TourBoard</p><h1 class="tf-title">Выберите подходящий <span class="lp-accent">тариф</span></h1><p class="tf-lead">Три линейки для агентств разного масштаба. В каждой — два варианта по количеству пользователей.</p><div class="period-switch tf-period" role="group" aria-label="Период тарифа">' +
      [1, 3, 6, 12]
        .map(
          (n, i) =>
            '<button type="button" data-period="' +
            n +
            '" class="' +
            (i === 0 ? "active" : "") +
            '">' +
            n +
            " мес.</button>"
        )
        .join("") +
      '</div></section><section class="pricing-grid pricing-families" id="pricing-grid"><div class="empty-state">Загружаем тарифы…</div></section><p class="tf-note">Доступные периоды и стоимость зависят от выбранного тарифа.</p><section class="tf-compare" id="tariff-compare"></section><section class="tf-trial"><p class="lp-eyebrow">Попробуйте TourBoard</p><h2>7 дней бесплатно на тарифе «Агентство»</h2><p class="lp-section-lead">CRM в пробном периоде доступна полностью. Оставьте почту — отправим ссылку для создания пароля и входа в личный кабинет.</p><a class="lp-button" href="/trial-request">Получить тестовый доступ</a></section></div>';
    let selected = 1,
      tariffs = [],
      selectedTariffs = {};
    const templateNames = {
      detailed: "Универсальный",
      simple: "Строгий",
      "cards-scroll": "Атлас",
      modern: "Современный",
      travel: "Морской бриз",
      journal: "Журнал",
      premium: "Премиум",
      route: "Маршрут"
    };
    const helpTip = (title, body) =>
      '<details class="pricing-help"><summary aria-label="Подробнее: ' +
      esc(title) +
      '">?</summary><div class="pricing-tooltip" role="tooltip"><button type="button" class="pricing-tooltip-close" aria-label="Закрыть подсказку">×</button><strong>' +
      esc(title) +
      "</strong>" +
      body +
      "</div></details>";
    const families = [
      {
        key: "Старт",
        title: "Старт",
        description: "Для небольших агентств и тех, кто начинает работать с TourBoard.",
        popular: false
      },
      {
        key: "Команда",
        title: "Команда",
        description: "Для растущих агентств: совместная работа сотрудников и CRM.",
        popular: true
      },
      {
        key: "Агентство",
        title: "Агентство",
        description: "Для крупных команд: CRM и расширенная аналитика.",
        popular: false
      }
    ];
    const getFamilyItems = (f) =>
      tariffs.filter((t) =>
        String(t.name || "")
          .trim()
          .toLocaleLowerCase("ru")
          .startsWith(f.key.toLocaleLowerCase("ru"))
      );
    const render = () => {
      const grid = $("#pricing-grid");
      grid.innerHTML =
        families
          .map((f) => {
            const items = getFamilyItems(f);
            if (!items.length) return "";
            if (!items.some((t) => String(t.id) === String(selectedTariffs[f.key])))
              selectedTariffs[f.key] = items[0].id;
            const variants = items
              .map((t) => {
                const prices = t.periodPrices || {},
                  price = Number(prices[String(selected)] || 0),
                  periods = [1, 3, 6, 12].filter((p) => Number(prices[String(p)] || 0) > 0),
                  active = String(selectedTariffs[f.key]) === String(t.id);
                return (
                  '<button type="button" class="price-variant ' +
                  (active ? "selected" : "") +
                  '" data-family="' +
                  esc(f.key) +
                  '" data-tariff-id="' +
                  esc(String(t.id)) +
                  '" aria-pressed="' +
                  active +
                  '"><span class="price-variant-info"><strong>' +
                  esc(t.name) +
                  "</strong><span>До " +
                  Number(t.userLimit || 0) +
                  ' пользователей</span></span><span class="price-variant-cost"><strong>' +
                  (price > 0 ? money(price) : "—") +
                  "</strong><span>/ " +
                  selected +
                  " мес.</span></span></button>"
                );
              })
              .join("");
            const sample = items[0],
              chosen = items.find((t) => String(t.id) === String(selectedTariffs[f.key])) || items[0],
              chosenPrice = Number((chosen.periodPrices || {})[String(selected)] || 0),
              chosenPeriods = [1, 3, 6, 12].filter((p) => Number((chosen.periodPrices || {})[String(p)] || 0) > 0),
              canOrder = chosenPrice > 0 && chosenPeriods.includes(selected);
            return (
              '<article class="price-card family-card ' +
              (f.popular ? "featured" : "") +
              '">' +
              (f.popular ? '<span class="tf-badge">Популярный выбор</span>' : "") +
              "<h2>" +
              f.title +
              '</h2><p class="family-description">' +
              f.description +
              '</p><ul class="price-list"><li class="pricing-feature"><span>Работа с подборками туров</span>' +
              helpTip("Работа с подборками туров", "<p>Создание, редактирование и отправка подборок туристам.</p>") +
              '</li><li class="pricing-feature"><span>' +
              (Array.isArray(sample.availableTemplates)
                ? sample.availableTemplates.length + " доступных шаблонов"
                : "Шаблоны подборок") +
              "</span>" +
              helpTip(
                "Доступные шаблоны",
                Array.isArray(sample.availableTemplates) && sample.availableTemplates.length
                  ? "<ul>" +
                      sample.availableTemplates
                        .map((key) => templateNames[key])
                        .filter(Boolean)
                        .map((name) => "<li>" + esc(name) + "</li>")
                        .join("") +
                      "</ul>"
                  : "<p>Для этого тарифа шаблоны пока не выбраны.</p>"
              ) +
              '</li><li class="pricing-feature"><span>' +
              (sample.analyticsLevel === "advanced" ? "Расширенная аналитика" : "Базовая аналитика") +
              "</span>" +
              helpTip(
                "Что входит в аналитику",
                sample.analyticsLevel === "advanced"
                  ? "<p>Просмотры подборки, переходы по ссылкам, клики «Забронировать», отправленные и открытые письма, клики по контактам, количество отслеживаемых ссылок и другие переходы.</p><p>Также доступны статистика по каналам отправки, клики по отдельным предложениям и динамика просмотров и бронирований за последние 30 дней.</p>"
                  : "<p>Просмотры подборки, переходы по ссылкам, отправленные и открытые письма, клики по контактам.</p><p>Также доступны статистика по каналам отправки и динамика просмотров и переходов за последние 30 дней. Показатели бронирований и статистика по отдельным предложениям в базовый уровень не входят.</p>"
              ) +
              "</li>" +
              (chosen.maxEnabled !== true && chosen.telegramEnabled !== true
                ? '<li class="pricing-feature pricing-feature-off"><span>—</span></li>'
                : '<li class="pricing-feature"><span>Уведомления в ' +
                  (chosen.maxEnabled === true && chosen.telegramEnabled === true
                    ? "MAX / Telegram"
                    : chosen.maxEnabled === true
                      ? "MAX"
                      : "Telegram") +
                  "</span>" +
                  helpTip(
                    "Уведомления в мессенджерах",
                    "<p>Уведомления о событиях по подборкам (например, когда клиент открыл подборку, нажал „Забронировать“, открыл контакты или проявил активный интерес) отправляются в соответствующий мессенджер.</p>"
                  ) +
                  "</li>") +
              (chosen.crmEnabled !== true
                ? '<li class="pricing-feature pricing-feature-off"><span>Без CRM</span></li>'
                : '<li class="pricing-feature"><span>CRM: сделки, оплаты, задачи</span>' +
                  helpTip(
                    "Что входит в CRM",
                    '<p>Сделки по этапам от заявки до вылета, клиентская база, учёт оплат туриста и оператору, автоматические задачи и напоминания, отчёты по менеджерам.</p><p>Сделка создаётся сама при сохранении подборки. <a href="/crm-dlya-turagentstva">Подробнее о CRM</a></p>'
                  ) +
                  "</li>") +
              '</ul><div class="price-variants">' +
              variants +
              '</div><a class="lp-button family-select ' +
              (f.popular ? "" : "lp-button-outline ") +
              (canOrder ? "" : "disabled") +
              '" ' +
              (canOrder
                ? 'href="/tariff-request?tariffId=' + encodeURIComponent(chosen.id) + "&periodMonths=" + selected + '"'
                : 'aria-disabled="true"') +
              ">Выбрать тариф</a></article>"
            );
          })
          .join("") ||
        '<div class="empty-state"><h2>Подберём тариф для вашей команды</h2><p>Сейчас на сайте нет опубликованных тарифов. Напишите нам, чтобы узнать о доступных вариантах, возможностях сервиса и условиях подключения.</p><a class="button button-primary" href="mailto:info@tourboard.online">Уточнить условия →</a></div>';
      const compare = $("#tariff-compare");
      if (compare) compare.innerHTML = tariffCompare(tariffs, families, selected, templateNames, money);
    };
    document.querySelectorAll("[data-period]").forEach((b) =>
      b.addEventListener("click", () => {
        selected = Number(b.dataset.period);
        document.querySelectorAll("[data-period]").forEach((x) => x.classList.toggle("active", x === b));
        render();
      })
    );
    $("#pricing-grid").addEventListener("click", (e) => {
      const option = e.target.closest(".price-variant");
      if (!option) return;
      selectedTariffs[option.dataset.family] = option.dataset.tariffId;
      render();
    });
    const pricingGrid = $("#pricing-grid");
    const closePricingTips = (except) =>
      pricingGrid.querySelectorAll(".pricing-help[open]").forEach((tip) => {
        if (tip !== except) tip.open = false;
      });
    pricingGrid.addEventListener("click", (e) => {
      const close = e.target.closest(".pricing-tooltip-close");
      if (close) {
        const tip = close.closest(".pricing-help");
        if (tip) tip.open = false;
      }
    });
    pricingGrid.addEventListener(
      "toggle",
      (e) => {
        const tip = e.target;
        if (tip.matches?.(".pricing-help") && tip.open) closePricingTips(tip);
      },
      true
    );
    pricingGrid.addEventListener(
      "pointerenter",
      (e) => {
        const tip = e.target.closest?.(".pricing-help");
        if (!tip || e.pointerType === "touch") return;
        closePricingTips(tip);
        tip.open = true;
      },
      { capture: true }
    );
    pricingGrid.addEventListener(
      "pointerleave",
      (e) => {
        const tip = e.target.closest?.(".pricing-help");
        if (!tip || e.pointerType === "touch") return;
        if (!tip.contains(document.activeElement)) tip.open = false;
      },
      { capture: true }
    );
    try {
      const r = await fetch("/api/public/tariffs", { headers: { Accept: "application/json" } });
      const data = await r.json();
      if (!r.ok) throw Error(data.error || "Ошибка загрузки тарифов");
      tariffs = Array.isArray(data) ? data : [];
      const available = new Set(
        tariffs.flatMap((t) => [1, 3, 6, 12].filter((p) => Number((t.periodPrices || {})[String(p)] || 0) > 0))
      );
      document.querySelectorAll("[data-period]").forEach((b) => {
        b.hidden = !available.has(Number(b.dataset.period));
      });
      if (!available.has(selected)) selected = available.values().next().value || 1;
      document
        .querySelectorAll("[data-period]")
        .forEach((b) => b.classList.toggle("active", Number(b.dataset.period) === selected));
      render();
    } catch (e) {
      $("#pricing-grid").innerHTML =
        '<div class="empty-state">Не удалось загрузить список тарифов. Напишите нам на info@tourboard.online — поможем узнать условия подключения и подобрать вариант для вашей команды.</div>';
      console.error(e);
    }
  }
  const steps = [
    [
      "Регистрация и вход",
      "Создайте аккаунт и войдите в систему, чтобы начать работу с подборками туров.",
      [
        "Откройте страницу входа TourBoard.",
        "Если аккаунт ещё не создан, обратитесь к представителю вашей организации.",
        "Войдите, используя выданные логин и пароль."
      ],
      "Сохраните страницу входа в закладки браузера.",
      [["login.webp", "Форма входа в личный кабинет TourBoard"]]
    ],
    [
      "Настройка организации",
      "Заполните информацию, которая будет использоваться в ваших подборках.",
      [
        "Откройте настройки организации в личном кабинете.",
        "Укажите название, контакты и сайт компании.",
        "Добавьте логотип и сохраните изменения."
      ],
      "Данные, которые указаны в Настройках организации будут выводиться в готовые подборки. Перепроверьте отображение данных перед отправкой подборок клиентам.",
      [["organization-settings.webp", "Настройки организации в личном кабинете"]]
    ],
    [
      "Добавление сотрудников",
      "Подключите коллег к общему рабочему пространству.",
      [
        "Откройте раздел управления пользователями.",
        "Создайте учётные записи сотрудников.",
        "Назначьте сотрудникам необходимые роли и передайте данные для входа."
      ],
      "Выдавайте сотрудникам только те права, которые нужны для их работы.",
      [["managers.webp", "Раздел управления менеджерами"]]
    ],
    [
      "Создание первой подборки",
      "Соберите предложения и подготовьте страницу для клиента.",
      [
        "Откройте расширение TourBoard в Chrome на поддерживаемом сайте.",
        "Добавьте подходящие предложения в подборку.",
        "В личном кабинете откройте подборку, проверьте данные и выберите шаблон."
      ],
      "Перед отправкой проверьте цены, даты и фотографии предложений."
    ],
    [
      "Отправка клиенту",
      "Поделитесь готовой подборкой и отслеживайте интерес клиента.",
      [
        "Откройте опубликованную страницу подборки.",
        "Скопируйте ссылку или воспользуйтесь отправкой по электронной почте.",
        "После просмотра изучите доступную аналитику подборки."
      ],
      "Отправляйте клиенту одну ссылку на актуальную подборку, чтобы ему было удобно сравнивать варианты."
    ]
  ];
  function start() {
    const image = (caption, file) => {
      const src = file.startsWith("/") ? file : "/images/getting-started/" + file;
      return (
        '<figure class="gd-figure"><a href="' +
        src +
        '" target="_blank" rel="noopener noreferrer"><span class="gd-figure-bar" aria-hidden="true"><i></i><i></i><i></i></span><img src="' +
        src +
        '" alt="' +
        esc(caption) +
        '" loading="lazy"></a><figcaption>' +
        esc(caption) +
        "</figcaption></figure>"
      );
    };
    const sections = [
      {
        "title": "Регистрация и вход",
        "intro":
          "Для начала работы с сервисом необходимо получить доступ в личный кабинет. Для этого вы можете приобрести необходимый тариф. При покупке необходимо указать действующую почту, она будет зарегистрирована как логин нового пользователя с правами Администратора (редактирование настроек организации и управление менеджерами будет доступно только такому пользователю).",
        "items": [
          ["Страница выбора тарифа", "tariffs.webp"],
          "После приобретения тарифа вам на почту (которую указываете при приобретении тарифа) придет сообщение со ссылкой на создание пароля в личный кабинет.",
          ["Письмо с кнопкой для создания пароля", "password-email.webp"],
          "При нажатии на кнопку «Создать пароль» вы будете перенаправлены на страницу создания пароля.",
          ["Создание пароля", "new-password.webp"],
          "После создания пароля вы будете перенаправлены в личный кабинет.",
          ["Личный кабинет: раздел «Подборки»", "/images/guide/cabinet-collections.webp"]
        ]
      },
      {
        "title": "Настройка профиля (организации) и создание пользователей",
        "intro":
          "В личном кабинете нажмите на аватар (буква в правом верхнем углу) и выберите «Настройки», раздел «Организация». Здесь можно задать основные параметры организации: название, логотип (указывается ссылка на опубликованный логотип с вашего сайта), телефон, почта (автоматически указывается почта с которой создавали аккаунт, можно в любой момент поменять).",
        "items": [
          "Справа блок «Так увидит клиент» сразу показывает, как изменения будут выглядеть на странице подборки.",
          ["Настройки → Организация", "/images/guide/settings-organization.webp"],
          "Так же в разделе «Организация» можно указать соц. сети (MAX, Telegram, VK, WhatsApp), ссылку на сайт, приветственный текст (будет выводиться в подборки), разрешить менеджерам менять приветственный текст (если настройка включена, каждый менеджер сможет задавать свой приветственный текст, если нет – он будет общий для всех менеджеров), разрешить менеджерам указывать личные соц. сети (если настройка включена - менеджеры смогут указывать ссылки на свои соц. сети).",
          [
            "Настройки → Организация: соц. сети, приветственный текст и права менеджеров",
            "/images/guide/settings-organization-2.webp"
          ],
          "Администратор может менять персональные настройки (раздел «Настройки» → «Профиль»), где есть параметры: имя менеджера (будет выводиться в подборках, которые создал администратор) и контакты (личные контакты администратора, если не заданы – будут выводиться контакты организации).",
          ["Настройки → Профиль", "/images/guide/settings-profile.webp"],
          "Администратор может создавать новых пользователей для своей организации, для этого откройте «Настройки» → «Менеджеры». Тут можно создать нового пользователя: указываем имя менеджера, логин и пароль (передаем эти данные менеджеру для входа в сервис TourBoard).",
          ["Настройки → Менеджеры", "/images/guide/settings-managers.webp"],
          "У менеджеров ограниченны права в сервисе, они могут: создавать, просматривать и редактировать подборки (только которые создали сами), смотреть статистику по своим подборкам, менять имя, телефон, почту и пароль в настройках. Если разрешено администратором, они могу менять в настройках приветственный текст и ссылки на соц. сети."
        ]
      },
      {
        "title": "Создание первой подборки",
        "intro":
          "Для создания подборки необходимо установить расширение для браузера из интернет-магазина Chrome (расширение бесплатно, поддерживаются браузеры Google Chrome и Яндекс браузер). После установки расширения, перейдите на сайт агрегатора и выберите нужное предложение. Возле цены (или кнопки «Забронировать» - зависит от сайта) будет кнопка «+ В подборку».",
        "items": [
          ["Добавление предложения в подборку", "new-object-in-podbor.webp"],
          "Когда вы нажимаете «+ В подборку» выбранный вариант добавляется в расширение. Посмотреть все добавленные варианты можно нажав на иконку расширения в браузере.",
          ["Отображение выбранного варианта в расширении Chrome", "new-item-in-podbor.webp"],
          "В расширении можно сразу отредактировать выбранный вариант. К изменению доступны все поля (большая часть полей скрыта в раскрывающемся меню «Редактировать данные»). Рекомендуем сразу указывать актуальное название подборки, например: «Отдых в Крыму 2026 г.», т.к. название будет отображаться в итоговой подборке для клиента.",
          ["Редактирование выбранного варианта в расширении Chrome", "edit-in-podbor.webp"],
          "Когда необходимые варианты добавлены в подборку, нажимаем кнопку «Сохранить». Расширение предложить сразу выбрать клиента из списка существующих или создать нового.",
          ["Сохранение подборки и выбор клиента в расширении Chrome", "save-podbor.webp"],
          "При выборе «Создать клиента» надо будет указать данные нового клиента: имя, телефон и/или почту (достаточно только 2-х заполненных полей: имя и один из контактов). После создания клиента нажимаем «Сохранить подборку».",
          ["Создание клиента в расширении Chrome", "new-client.webp"],
          "После сохранения откроется страница подборки, где можно поменять шаблон, отредактировать подборку, отправить по email или в соц. сети."
        ]
      },
      {
        "title": "Редактирование подборки",
        "intro":
          "Для редактирования существующих подборок необходимо в личном кабинете перейти в раздел «Подборки» и нажать кнопку «Редактировать» напротив соответствующей подборки. Нажатие на название подборки открывает её так, как увидит клиент.",
        "items": [
          ["Раздел «Подборки»", "/images/guide/cabinet-collections.webp"],
          "Откроется страница редактирования, где можно изменить любые поля (и изображения, указав ссылку на новое изображение) всех вариантов в выбранной подборке, а также выбрать шаблон оформления.",
          "Справа блок «Так увидит клиент» показывает подборку глазами клиента и обновляется сразу, пока вы редактируете.",
          ["Редактирование подборки: название, клиент, шаблон и превью", "/images/guide/editor.webp"],
          ["Редактирование подборки: предложения и кнопка «Сохранить изменения»", "/images/guide/editor-offers.webp"],
          "После редактирования подборки нажимаем «Сохранить изменения», чтобы сохранить все изменения по текущей подборке."
        ]
      },
      {
        "title": "Отправка подборки клиенту",
        "intro":
          "Для отправки подборки клиенту необходимо открыть подборку (из личного кабинета – раздел «Подборки», нажмите на название подборки, или сразу при создании подборки из расширения Chrome).",
        "items": [
          ["Страница подборки: панель с выбором шаблона и отправкой", "/images/guide/collection-page.webp"],
          "На странице подборки можно выбрать шаблон (перечень доступных шаблонов определяется действующим тарифом), отправить подборку по почте, отправить в соц. сети или открыть страницу редактирования подборки.",
          "При отправке подборки по почте (кнопка «Отправить по Email») откроется окно предпросмотра письма. В данном необходимо указать email получателя (клиента) и тему письма (по умолчанию указывается название подборки). Так же, при необходимости, тут можно загрузить собственный HTML-код письма. Перепроверяем информацию и нажимаем «Отправить» - письмо отправляется на указанный email (если в настройках организации установлена настройка «Отправлять скрытые копии подборок» то копия подборки отправится на почту организации).",
          ["Предпросмотр email-письма перед отправкой", "/images/guide/email-preview.webp"],
          "При выборе отправки подборки в соц. сети откроется окно выбора текста и ссылки для отправки. Копируем понравившийся вариант и отправляем клиенту в мессенджере (желательно выбирать для отправки ту соц. сеть с которой будете отправлять подборку, чтобы корректно отображалась статистика в личном кабинете).",
          ["Отправка подборки через соц. сети", "/images/guide/social-send.webp"]
        ]
      },
      {
        "title": "Обратная связь от клиента",
        "intro":
          "Когда клиент определяется с вариантом отдыха и нажимает кнопку «Забронировать» в подборке, у него откроется окно создания заявки. В окне создания заявки клиент может еще раз посмотреть информацию по выбранному варианту и указать свои данные: имя, телефон, почта (обязательно указание хотя бы одного из контактов для связи).",
        "items": [
          ["Окно создания запроса на бронирование", "/images/guide/booking-request.webp"],
          "После того как клиент отправит запрос, на почту организации придет запрос бронирования, где будут указаны: менеджер, который отправлял подборку, выбранный вариант и его параметры (даты отдыха, состав отдыхающих, номер, тариф, стоимость), контактные данные клиента (2 варианта: которые указывал менеджер при создании клиента и которые указал сам клиент при отправке заявки).",
          ["Письмо с запросом на бронирование", "callback-email.webp"]
        ]
      },
      {
        "title": "Аналитика",
        "intro":
          "Для просмотра аналитики по подборке необходимо перейти в личном кабинете в раздел «Подборки» и нажать на значок статистики (столбики) напротив нужной подборки. Просмотры и статус подборки (например, «Открыта 3 раза» или «Хочет забронировать») видны прямо в списке.",
        "items": [
          ["Раздел «Подборки»", "/images/guide/cabinet-collections.webp"],
          "Откроется страница аналитики по выбранной подборке. Тут можно посмотреть:",
          {
            "bullets": [
              "Количество просмотров",
              "Количество переходов по ссылкам",
              "Количество кликов на кнопки «Забронировать»",
              "Количество отправленных писем (отправленных подборок по email)",
              "Количество открытий письма с подборкой",
              "Количество кликов по контактам"
            ]
          },
          "Перечень доступной аналитики определяется выбранным тарифом.",
          ["Страница аналитики по подборке", "/images/guide/collection-analytics.webp"]
        ]
      },
      {
        "title": "CRM: сделки и раздел «Сегодня»",
        "intro":
          "CRM встроена в личный кабинет и доступна на тарифах «Команда» и «Агентство», а также в пробном периоде. Её разделы находятся в той же шапке, что и подборки: «Сегодня», «Сделки», «Клиенты» и «Отчёты». Все задачи открываются со страницы «Сегодня» (ссылка «Все задачи»), а запросы клиентов — в разделе «Сделки», кнопка «Заявки с сайта».",
        "items": [
          "Если подборка привязана к клиенту, при отправке CRM сама создаёт сделку на этапе «Новая заявка» или прикрепляет подборку к открытой сделке клиента. Ответственным становится автор подборки. Когда клиент нажимает в подборке «Забронировать», запрос попадает в «Заявки с сайта», а выбранный тур и дата вылета сами подставляются в сделку.",
          "Раздел «Сегодня» — стартовый экран менеджера. Здесь собраны:",
          {
            "bullets": [
              "Мои задачи на сегодня и просроченные",
              "Сигналы по подборкам: клиент открыл подборку, смотрел её несколько раз за сутки, давно не открывал, нажал на контакт",
              "Ближайшие оплаты туристов по плану платежей",
              "Сделки с вылетом в ближайшие 14 дней",
              "Незавершённые черновики новых заявок и клиентов"
            ]
          },
          ["Раздел «Сегодня» в CRM", "/images/crm/crm-today-v2.webp"],
          "Кнопка «+ Новая заявка» создаёт сделку вручную, например если клиент позвонил или написал в мессенджер.",
          "В разделе «Сделки» все сделки видны канбаном по этапам или таблицей, с фильтрами по менеджеру, этапу, датам вылета, направлению и источнику.",
          ["Сделки по этапам", "/images/crm/crm-board.webp"],
          "Этапы идут по порядку: Новая заявка, Подборка отправлена, Обсуждение, Бронь, Оплата, Ожидает вылета, Завершено. Для этапа «Бронь» нужны тур в сделке и стоимость продажи. Этапы «Оплата», «Ожидает вылета» и «Завершено» CRM ставит сама по фактическим платежам и датам тура. Отказ можно поставить с любого этапа, кроме «Завершено», с причиной из списка."
        ]
      },
      {
        "title": "CRM: оплаты, задачи и отчёты",
        "intro":
          "Нажмите на сделку, чтобы открыть её карточку: тур из подборки, оплаты, задачи и история всех событий по сделке.",
        "items": [
          ["Карточка сделки", "/images/crm/crm-deal-payments.webp"],
          "В блоке «Оплаты» нажмите «+ Внести оплату» и выберите операцию: оплата от туриста, оплата оператору, возврат туристу или возврат от оператора. CRM покажет, сколько турист заплатил и сколько осталось, сколько перечислено оператору и какая комиссия. Кнопка «Добавить план» задаёт график платежей, по нему CRM напоминает об оплатах. Ошибочный платёж не удаляется, а аннулируется с указанием причины.",
          "CRM сама ставит задачи ответственному менеджеру:",
          {
            "bullets": [
              "Клиент не открыл подборку за 48 часов: напомнить о подборке",
              "Клиент открыл подборку 3 и более раз за сутки: позвонить",
              "Клиент нажал на контакт или «Забронировать»: связаться с клиентом",
              "До срока оплаты туриста или оператору 2 дня: проверить оплату",
              "До вылета осталось 7 дней, а турист оплатил не всё: проверить долг",
              "Турист вернулся: узнать впечатления после поездки",
              "У клиента день рождения: поздравить"
            ]
          },
          "В разделе «Отчёты» руководитель видит воронку сделок, причины отказов, продажи и комиссию по менеджерам, долги туристов и просроченные платежи. Отчёт можно выгрузить в CSV.",
          ["Отчёты CRM", "/images/crm/crm-reports.webp"],
          "Администратор настраивает CRM в разделе «Настройки» → «Настройки CRM»: видят ли менеджеры все сделки организации, кто может проводить оплаты оператору, возвраты и закрывать расчёт, за сколько дней до вылета напоминать о долге и какие причины отказа доступны."
        ]
      }
    ];
    let active =
      location.hash === "#crm"
        ? Math.max(
            0,
            sections.findIndex((s) => s.title.startsWith("CRM"))
          )
        : 0;
    content.innerHTML =
      '<div class="lp gd"><section class="gd-hero"><p class="lp-pill">Руководство пользователя</p><h1 class="gd-title">Инструкция по созданию <span>подборок туров</span></h1><p class="gd-lead">Полное руководство по настройке сервиса, созданию и отправке подборок, работе с клиентами, аналитике и CRM.</p></section><section class="gd-layout"><aside class="gd-nav" id="guide-nav"><button type="button" class="gd-toc-toggle" id="guide-toc-toggle" aria-expanded="false" aria-controls="guide-links"><span><small id="guide-toc-progress"></small><strong id="guide-toc-title"></strong></span><span class="gd-toc-arrow" aria-hidden="true">▾</span></button><div class="gd-nav-head"><strong>Содержание</strong><small>' +
      sections.length +
      ' разделов</small></div><nav class="gd-links" id="guide-links" aria-label="Содержание инструкции">' +
      sections
        .map(
          (s, i) =>
            '<button type="button" class="gd-link" data-guide="' +
            i +
            '"><span class="gd-num">' +
            (i + 1) +
            "</span><span>" +
            esc(s.title) +
            "</span></button>"
        )
        .join("") +
      '</nav><div class="gd-help"><strong>Остались вопросы?</strong><p>Ответы — в разделе <a href="/faq">FAQ</a>.</p></div></aside><article class="gd-article" id="guide-article"></article></section></div>';
    const nav = $("#guide-nav"),
      toggle = $("#guide-toc-toggle");
    const setOpen = (open) => {
      nav.classList.toggle("is-open", open);
      toggle.setAttribute("aria-expanded", String(open));
    };
    toggle.addEventListener("click", () => setOpen(!nav.classList.contains("is-open")));
    const go = (index) => {
      active = index;
      setOpen(false);
      draw();
      const top = $("#guide-article").getBoundingClientRect().top + window.scrollY - 96;
      if (window.scrollY > top) window.scrollTo({ top, behavior: "smooth" });
    };
    const draw = () => {
      const s = sections[active];
      let introHtml = esc(s.intro);
      if (active === 2) {
        introHtml = introHtml.replace(
          "интернет-магазина Chrome",
          '<a href="https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi" target="_blank" rel="noopener noreferrer">интернет-магазина Chrome</a>'
        );
      }
      let body = "",
        step = 0;
      for (const item of s.items) {
        if (typeof item === "string")
          body += '<div class="gd-step"><span class="gd-num">' + ++step + "</span><p>" + esc(item) + "</p></div>";
        else if (item.bullets)
          body += '<ul class="gd-bullets">' + item.bullets.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>";
        else body += image(item[0], item[1]);
      }
      const prev = active > 0 ? sections[active - 1].title : "",
        last = active === sections.length - 1,
        next = last ? sections[0].title : sections[active + 1].title;
      $("#guide-article").innerHTML =
        '<p class="lp-eyebrow">Раздел ' +
        (active + 1) +
        " из " +
        sections.length +
        "</p><h2>" +
        esc(s.title) +
        '</h2><p class="gd-intro">' +
        introHtml +
        "</p>" +
        body +
        '<div class="gd-pager">' +
        (prev
          ? '<button type="button" class="gd-prev" id="guide-prev"><small>← Предыдущий раздел</small><strong>' +
            esc(prev) +
            "</strong></button>"
          : "<span></span>") +
        '<button type="button" class="gd-next" id="guide-next"><small>' +
        (last ? "К началу ↑" : "Следующий раздел →") +
        "</small><strong>" +
        esc(next) +
        "</strong></button></div>";
      $("#guide-toc-progress").textContent = "Раздел " + (active + 1) + " из " + sections.length;
      $("#guide-toc-title").textContent = s.title;
      $("#guide-prev")?.addEventListener("click", () => go(Math.max(0, active - 1)));
      $("#guide-next").addEventListener("click", () => go(last ? 0 : active + 1));
      document.querySelectorAll("[data-guide]").forEach((b) => {
        const on = Number(b.dataset.guide) === active;
        b.classList.toggle("active", on);
        if (on) b.setAttribute("aria-current", "step");
        else b.removeAttribute("aria-current");
      });
    };
    document
      .querySelectorAll("[data-guide]")
      .forEach((b) => b.addEventListener("click", () => go(Number(b.dataset.guide))));
    draw();
  }
  const faq = [
    [
      "Общие вопросы",
      [
        [
          "Что такое TourBoard?",
          "TourBoard — сервис для туристических агентств, который помогает создавать подборки туров, делиться ими с клиентами и анализировать взаимодействие с предложениями."
        ],
        [
          "Кому подойдёт сервис?",
          "TourBoard предназначен для туристических агентств и команд, которым нужно собирать предложения туров и удобно представлять их клиентам."
        ],
        [
          "Нужно ли устанавливать программу?",
          "Для работы с личным кабинетом используется браузер. Для быстрого добавления предложений предусмотрено расширение TourBoard для Chrome."
        ]
      ]
    ],
    [
      "Регистрация и начало работы",
      [
        [
          "Как получить доступ к TourBoard?",
          "Доступ к организации и учётную запись предоставляет администратор вашей организации."
        ],
        ["Как войти в личный кабинет?", "Откройте страницу входа и используйте выданные логин и пароль."],
        [
          "С чего начать после входа?",
          "Заполните настройки организации, при необходимости добавьте сотрудников и создайте первую подборку."
        ]
      ]
    ],
    [
      "Создание и отправка подборок",
      [
        [
          "Как создать подборку?",
          'Откройте сайт агрегатора (или туроператора) из числа поддерживаемых. Напротив цены выбранного предложения будет кнопка "+ В подборку", которая добавляет текущее предложение в расширение Chrome. Из списка выбранных предложений в расширении можно создать подборку нажав на кнопку "Сохранить".'
        ],
        [
          "Можно ли изменить оформление?",
          "Да. Для подборки можно выбрать доступный организации шаблон и настроить содержание."
        ],
        [
          "Как отправить подборку клиенту?",
          "Скопируйте ссылку на опубликованную страницу или используйте отправку по электронной почте."
        ]
      ]
    ],
    [
      "Расширение Chrome",
      [
        [
          "Для чего нужно расширение?",
          "Расширение помогает добавлять предложения с поддерживаемых туристических сайтов в подборки TourBoard."
        ],
        ["Где установить расширение?", "Инструкция по установке и настройке будет размещена в разделе «С чего начать»."]
      ]
    ],
    [
      "Тарифы и оплата",
      [
        [
          "От чего зависит тариф?",
          "Тариф определяет количество пользователей, доступные шаблоны подборок и уровень аналитики."
        ],
        [
          "Какие периоды доступны?",
          "Доступные периоды — 1, 3, 6 и 12 месяцев. Конкретный набор зависит от опубликованного тарифа."
        ],
        ["Можно ли сменить тариф?", "Условия смены тарифа зависят от текущего доступа организации и выбранного тарифа."]
      ]
    ],
    [
      "Работа сотрудников и аналитика",
      [
        [
          "Можно ли работать командой?",
          "Да. Администратор организации может подключать сотрудников и управлять их доступом."
        ],
        [
          "Что показывает аналитика?",
          "В зависимости от тарифа доступны показатели просмотров и взаимодействий с подборкой."
        ],
        [
          "Сохраняется ли статистика при смене тарифа?",
          "События аналитики сохраняются; тариф определяет доступность отображения отдельных показателей."
        ]
      ]
    ]
  ];
  function offer() {
    const parts = window.TB_OFFER_PARTS || [];
    content.innerHTML =
      '<div class="lp lg"><section class="lg-hero"><p class="lp-pill">Документы TourBoard</p><h1 class="lg-title">Публичная оферта</h1><p class="lg-lead">Договор на предоставление доступа к сервису TourBoard для юридических лиц и индивидуальных предпринимателей.</p></section><article class="lg-doc"><h2 class="lg-subtitle">о заключении договора на предоставление доступа к сервису TourBoard</h2><p><strong>Редакция от 4 декабря 2026 года</strong></p><p>Индивидуальный предприниматель Корженевский Дмитрий Александрович, ИНН 910608685454, ОГРНИП 326910000091015, именуемый в дальнейшем <strong>«Исполнитель»</strong>, предлагает юридическим лицам и индивидуальным предпринимателям, именуемым в дальнейшем <strong>«Заказчик»</strong>, заключить договор на условиях настоящей публичной оферты.</p><p>Настоящий документ является публичной офертой в соответствии со статьёй 437 Гражданского кодекса Российской Федерации. Акцепт оферты означает полное и безоговорочное принятие её условий.</p>' +
      parts
        .map(
          ([h, ps]) =>
            '<section style="margin-top:28px"><h2 style="font-size:22px;margin:0 0 12px">' +
            esc(h) +
            "</h2>" +
            ps.map((x) => '<p style="margin:9px 0">' + esc(x) + "</p>").join("") +
            "</section>"
        )
        .join("") +
      '<hr style="margin:30px 0;border:0;border-top:1px solid #e8edf4"><p>Порядок оплаты и возврата денежных средств дополнительно регулируется <a href="/payment-terms">Условиями оплаты и возврата</a>.</p><p><strong>Дата редакции: 4 декабря 2026 года.</strong></p></article></div>';
  }
  function faqPage() {
    const chrome =
      'Установить расширение можно из <a href="https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi" target="_blank" rel="noopener noreferrer">интернет-магазина Chrome</a>';
    content.innerHTML =
      '<div class="lp fq"><section class="fq-hero"><p class="lp-pill">Помощь и поддержка</p><h1 class="fq-title">Вопросы о <span class="lp-accent">подборках туров</span> и работе TourBoard</h1><p class="fq-lead">Ответы на вопросы о том, что такое подборка туров, как составить туристическое предложение, использовать расширение Chrome, отправлять варианты клиентам, смотреть аналитику и вести заявки в CRM.</p><div class="fq-search" hidden><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" id="faq-search" placeholder="Поиск по вопросам" aria-label="Поиск по вопросам" autocomplete="off"></div><nav class="fq-chips" aria-label="Разделы вопросов"><a class="fq-chip is-active" href="#faq-all" data-faq-cat="all">Все вопросы</a>' +
      faq
        .map(
          (x, i) => '<a class="fq-chip" href="#faq-category-' + i + '" data-faq-cat="' + i + '">' + esc(x[0]) + "</a>"
        )
        .join("") +
      '</nav></section><div class="fq-list" id="faq-all">' +
      faq
        .map(
          (x, i) =>
            '<section class="fq-group" id="faq-category-' +
            i +
            '" data-faq-group="' +
            i +
            '"><h2>' +
            esc(x[0]) +
            "</h2>" +
            x[1]
              .map(
                (q) =>
                  '<details class="fq-item"><summary>' +
                  esc(q[0]) +
                  '</summary><div class="fq-answer"><p>' +
                  (q[0] === "Где установить расширение?" ? chrome : esc(q[1])) +
                  "</p></div></details>"
              )
              .join("") +
            "</section>"
        )
        .join("") +
      '<p class="fq-empty" id="faq-empty" hidden>Ничего не нашли. Попробуйте другое слово или напишите нам на <a href="mailto:offers@tourboard.online">offers@tourboard.online</a>.</p></div><section class="fq-contact"><p class="lp-eyebrow">Остались вопросы?</p><h2>Не нашли ответ?</h2><p class="lp-section-lead">Напишите нам — поможем разобраться с работой TourBoard и ответим на ваши вопросы.</p><a class="lp-button" href="mailto:offers@tourboard.online">Написать нам</a></section></div>';
  }
  function initFaq() {
    const root = document.querySelector(".fq");
    if (!root || root.dataset.ready) return;
    root.dataset.ready = "1";
    const search = root.querySelector(".fq-search"),
      input = root.querySelector("#faq-search"),
      chips = [...root.querySelectorAll("[data-faq-cat]")],
      groups = [...root.querySelectorAll("[data-faq-group]")],
      empty = root.querySelector("#faq-empty");
    let cat = "all";
    const norm = (v) =>
      String(v || "")
        .toLocaleLowerCase("ru")
        .replace(/ё/g, "е");
    const apply = () => {
      const q = norm(input ? input.value.trim() : "");
      let shown = 0;
      groups.forEach((g) => {
        let visible = 0;
        g.querySelectorAll(".fq-item").forEach((item) => {
          const ok = !q || norm(item.textContent).includes(q);
          item.hidden = !ok;
          if (ok) visible++;
          if (q && ok && q.length > 2) item.open = true;
        });
        g.hidden = (cat !== "all" && g.dataset.faqGroup !== cat) || !visible;
        if (!g.hidden) shown += visible;
      });
      if (empty) empty.hidden = shown > 0;
    };
    if (search && input) {
      search.hidden = false;
      input.addEventListener("input", apply);
    }
    chips.forEach((chip) =>
      chip.addEventListener("click", (e) => {
        e.preventDefault();
        cat = chip.dataset.faqCat;
        chips.forEach((x) => {
          x.classList.toggle("is-active", x === chip);
          x.setAttribute("aria-current", x === chip ? "true" : "false");
        });
        apply();
      })
    );
  }
  if (content?.dataset.serverRendered !== "true" || path === "/" || path === "/start") {
    switch (path) {
      case "/features":
        break;
      case "/tariffs":
        tariffs();
        break;
      case "/start":
        start();
        break;
      case "/examples":
        break;
      case "/faq":
        faqPage();
        break;
      case "/offer":
        offer();
        break;
      case "/crm-dlya-turagentstva":
        break;
      default:
        home();
    }
  }
  if (path === "/faq") initFaq();
})();
