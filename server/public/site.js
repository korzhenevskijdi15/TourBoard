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
  function home() {
    content.innerHTML =
      '<section class="expressive-hero"><div class="expressive-hero-copy"><div class="eyebrow-pill"><span class="eyebrow-dot"></span>Платформа для туристических агентств</div><h1>Создавайте <span class="hero-highlight">подборки туров</span><br>для клиентов</h1><p class="expressive-lead">Собирайте предложения с туристических сайтов, оформляйте их в красивую подборку и отправляйте клиенту одной ссылкой. Встроенная CRM сама заведёт сделку и поможет довести клиента до вылета.</p><div class="hero-actions"><a class="button button-primary button-expressive" href="/trial-request">Попробовать 7 дней бесплатно</a><a class="button button-soft" href="/examples">Смотреть примеры</a></div><div class="hero-proof"><span class="proof-mark">✦</span><span>Весь путь от первого тура до вылета клиента — в одном сервисе</span></div></div><div class="hero-showcase"><div class="showcase-orbit orbit-one"></div><div class="showcase-orbit orbit-two"></div><div class="showcase-main"><img src="/images/getting-started/gl-screen.webp" alt="Личный кабинет TourBoard со списком подборок" fetchpriority="high"></div><div class="showcase-float showcase-extension"><img src="/images/getting-started/new-item-in-podbor.webp" alt="Расширение TourBoard"><span>Добавляйте туры</span></div><div class="showcase-float showcase-collection"><img src="/images/getting-started/premium.webp" alt="Готовая подборка для клиента"><span>Отправляйте клиенту</span></div><div class="showcase-sparkle sparkle-one">✳</div><div class="showcase-sparkle sparkle-two">✦</div></div></section><section class="expressive-value-strip value-strip-four"><div><span class="value-icon">01</span><strong>Собирайте</strong><small>Туры с популярных туристических сайтов</small></div><div><span class="value-icon">02</span><strong>Оформляйте</strong><small>Подборки в стиле вашего агентства</small></div><div><span class="value-icon">03</span><strong>Отправляйте</strong><small>Клиенту в один клик</small></div><div><span class="value-icon">04</span><strong>Ведите</strong><small>Заявку до вылета во встроенной CRM</small></div></section><section class="expressive-section intro-section"><div class="section-kicker">Всё в одном сервисе</div><h2>Подборки туров за пару минут<br><span class="section-highlight">Больше времени на туристов</span></h2><p class="section-intro">TourBoard — онлайн-программа для турагентств. Она помогает быстро подобрать тур клиенту, собрать несколько вариантов в одну подборку и оформить её как готовое туристическое предложение. Клиент получает ссылку (или письмо), а вы видите статистику и получаете обратную связь по отправленной подборке. Дальше заявку ведёт встроенная CRM: от первого ответа клиента до возвращения из поездки.</p></section><section class="expressive-feature-row"><div class="expressive-feature-copy"><span class="feature-index">01 / ДОБАВЛЕНИЕ ТУРОВ</span><h2>Добавляйте туры в подборку с сайтов туроператоров</h2><p>Установите <a href="https://chromewebstore.google.com/detail/TourBoard/pnhhakielfikginbamegicaednabcbmi" target="_blank" rel="noopener noreferrer">расширение для Google Chrome или Яндекс браузера</a> и добавляйте варианты в подборку в один клик, не копируя данные вручную.</p><a class="text-link" href="/features">Все возможности сервиса →</a></div><div class="expressive-visual visual-blue"><img src="/images/getting-started/new-item-in-podbor.webp" alt="Расширение TourBoard для добавления туров в подборку" loading="lazy"><div class="visual-caption">Расширение TourBoard</div></div></section><section class="expressive-feature-row reverse"><div class="expressive-feature-copy"><span class="feature-index">02 / ПОДБОРКА ДЛЯ КЛИЕНТА</span><h2>Оформляйте подборки в стиле агентства</h2><p>Фотографии, цены и детали поездки собраны на одной странице с вашим логотипом и фирменным оформлением. Клиенту удобно сравнивать варианты и выбирать.</p><a class="text-link" href="/examples">Примеры подборок →</a></div><div class="expressive-visual visual-peach"><img src="/images/getting-started/premium.webp" alt="Готовая подборка туров для клиента" loading="lazy"><div class="visual-caption">Подборка для туриста</div></div></section><section class="expressive-feature-row"><div class="expressive-feature-copy"><span class="feature-index">03 / АНАЛИТИКА И КОМАНДА</span><h2>Отслеживайте просмотры подборок</h2><p>Смотрите, какие подборки открывали клиенты и по каким кнопкам/ссылкам нажимали. Подключайте сотрудников и управляйте настройками агентства в одном кабинете.</p><a class="text-link" href="/features">Узнать больше →</a></div><div class="expressive-visual visual-lilac"><img src="/images/getting-started/analitika.webp" alt="Аналитика просмотров подборок в TourBoard" loading="lazy"><div class="visual-caption">Статистика подборок</div></div></section><section class="expressive-feature-row reverse"><div class="expressive-feature-copy"><span class="feature-index">04 / CRM</span><h2>Заявки сами попадают в CRM</h2><p>Сохранили подборку — сделка уже создана. Клиент нажал «Забронировать» — выбранный отель и дата вылета уже в сделке, а менеджер получил задачу перезвонить. CRM напоминает об оплатах и долгах до вылета и показывает руководителю воронку продаж.</p><a class="text-link" href="/crm-dlya-turagentstva">Подробнее о CRM →</a></div><div class="expressive-visual visual-peach"><img src="/images/crm/crm-today.webp" alt="Экран «Сегодня» в CRM TourBoard: задачи и сигналы по подборкам" loading="lazy"><div class="visual-caption">CRM для турагентства</div></div></section><section class="expressive-bottom-cta"><div><span class="section-kicker">Готовы попробовать?</span><h2>Создавайте туристические предложения быстрее</h2><p>Попробуйте TourBoard бесплатно 7 дней или сразу выберите подходящий тариф.</p></div><a class="button button-primary button-expressive" href="/trial-request">Получить тестовый доступ</a></section>';
  }
  function features() {
    content.innerHTML =
      '<section class=\"features-hero\"> <div class=\"features-hero-copy\">  <div class=\"eyebrow-pill\"><span class=\"eyebrow-dot\"></span>Возможности TourBoard</div>  <h1>Сервис для турагентств:<br><span class=\"hero-highlight\">создание подборок туров</span></h1>  <p class=\"expressive-lead\">TourBoard — онлайн-программа для турагентств и менеджеров по туризму. Все инструменты турагента в одном кабинете: подбор туров, оформление подборок, отправка клиентам, статистика, обратная связь и CRM для ведения заявок до вылета.</p>  <div class=\"hero-actions\"><a class=\"button button-primary button-expressive\" href=\"/tariffs\">Выбрать тариф</a><a class=\"button button-soft\" href=\"/examples\">Посмотреть примеры</a></div> </div> <div class=\"features-hero-showcase\" aria-label=\"Три этапа работы в TourBoard\">  <div class=\"features-showcase-orbit\"></div>  <svg class=\"features-workflow-connectors\" viewBox=\"0 0 640 440\" preserveAspectRatio=\"none\" aria-hidden=\"true\">   <path d=\"M118 105 C155 120 164 170 214 180 S330 205 366 245 S458 295 520 316\" fill=\"none\" stroke=\"#9b88df\" stroke-width=\"2.5\" stroke-linecap=\"round\" stroke-dasharray=\"4 8\"/>   <circle cx=\"118\" cy=\"316\" r=\"5\" fill=\"#9b88df\"/><circle cx=\"366\" cy=\"185\" r=\"5\" fill=\"#9b88df\"/><circle cx=\"520\" cy=\"105\" r=\"5\" fill=\"#9b88df\"/>  </svg>  <figure class=\"features-main-screen\">   <img src=\"/images/getting-started/premium.webp\" alt=\"Оформленная подборка туров TourBoard для клиента\" fetchpriority=\"high\">   <figcaption><span class=\"features-step-number\">02</span><span><strong>Оформление подборки</strong><small>Готовое предложение для клиента</small></span></figcaption>  </figure>  <figure class=\"features-float-screen features-float-one\">   <img src=\"/images/getting-started/new-item-in-podbor.webp\" alt=\"Добавление предложения через расширение TourBoard\">   <figcaption><span class=\"features-step-number\">01</span><strong>Подбор тура</strong></figcaption>  </figure>  <figure class=\"features-float-screen features-float-three\">   <img src=\"/images/getting-started/analitika.webp\" alt=\"Аналитика просмотров подборки в личном кабинете TourBoard\">   <figcaption><span class=\"features-step-number\">03</span><strong>Аналитика</strong></figcaption>  </figure> </div></section><section class="features-story"><article class="feature-story-card story-blue"><div class="story-copy"><span class="feature-index">01 / БЫСТРЫЙ СБОР</span><h2>Добавляйте предложения с туристических сайтов</h2><p>Расширение Chrome переносит предложения в подборку без ручного копирования. Сервис для подбора туров экономит менеджеру время на рутинные задачи.</p></div><div class="story-media"><img src="/images/getting-started/new-item-in-podbor.webp" alt="Расширение Chrome TourBoard" loading="lazy"></div></article><article class="feature-story-card story-sand"><div class="story-copy"><span class="feature-index">02 / КРАСИВАЯ ПРЕЗЕНТАЦИЯ</span><h2>Подборки туров в стиле вашего агентства</h2><p>Добавьте информацию об организации, фотографии и детали поездки. Готовые шаблоны помогут красиво оформить предложение, а клиент увидит все варианты в одном месте и сможет оставить обратную связь.</p><a class="text-link" href="/examples">Примеры подборок →</a></div><div class="story-media"><img src="/images/getting-started/premium.webp" alt="Подборка TourBoard для клиента" loading="lazy"></div></article><article class="feature-story-card story-lilac"><div class="story-copy"><span class="feature-index">03 / АНАЛИТИКА</span><h2>Анализируйте просмотры и интерес клиентов</h2><p>Смотрите статистику просмотров и переходов по подборке, чтобы понимать, какие предложения заинтересовали клиента. Так вы вовремя свяжетесь с туристом, уточните детали и, в случае необходимости, быстро подготовите альтернативные варианты отдыха.</p></div><div class="story-media"><img src="/images/getting-started/analitika.webp" alt="Раздел аналитики TourBoard" loading="lazy"></div></article><article class="feature-story-card story-blue"><div class="story-copy"><span class="feature-index">04 / CRM</span><h2>Ведите заявки от подборки до вылета</h2><p>Встроенная CRM сама создаёт сделку при сохранении подборки, принимает заявки «Забронировать» и ставит менеджеру задачи: позвонить, напомнить об оплате, проверить долг до вылета. По каждой сделке видны оплаты туриста и оператору, остаток и комиссия.</p><a class="text-link" href="/crm-dlya-turagentstva">Подробнее о CRM →</a></div><div class="story-media"><img src="/images/crm/crm-today.webp" alt="Экран «Сегодня» в CRM TourBoard" loading="lazy"></div></article><article class="feature-story-card story-mint"><div class="story-copy"><span class="feature-index">05 / КОМАНДНАЯ РАБОТА</span><h2>Работайте над подборками всей командой</h2><p>Создавайте учётные записи сотрудников, настраивайте доступы и сохраняйте единый стиль агентства в общении с клиентами. В CRM администратор решает, кто видит все сделки и кто проводит оплаты оператору, а отчёты показывают результаты каждого менеджера.</p></div><div class="story-media"><img src="/images/getting-started/managers.webp" alt="Управление менеджерами в TourBoard" loading="lazy"></div></article></section><section class="features-mini-grid"><div><span class="mini-icon">✉</span><h3>Отправка клиенту</h3><p>Делитесь подборкой по ссылке или электронной почте.</p></div><div><span class="mini-icon">◈</span><h3>Настройки организации</h3><p>Добавьте логотип, контакты и приветственный текст компании.</p></div><div><span class="mini-icon">▣</span><h3>Работа в браузере</h3><p>Личный кабинет доступен онлайн, ничего устанавливать не нужно.</p></div><div><span class="mini-icon">◷</span><h3>Напоминания</h3><p>CRM сама ставит задачи: перезвонить клиенту, напомнить об оплате, поздравить с днём рождения.</p></div><div><span class="mini-icon">₽</span><h3>Учёт оплат</h3><p>Оплаты туриста и оператору, план платежей, остаток и комиссия по каждой сделке.</p></div><div><span class="mini-icon">▤</span><h3>Отчёты для руководителя</h3><p>Воронка сделок, причины отказов и продажи по менеджерам с выгрузкой в CSV.</p></div></section><section class="expressive-bottom-cta"><div><span class="section-kicker">TourBoard для вашего агентства</span><h2>Работайте с подборками туров быстро и удобно</h2><p>Посмотрите тарифы и выберите подходящий формат работы.</p></div><a class="button button-primary button-expressive" href="/tariffs">Выбрать тариф</a></section>';
  }
  async function tariffs() {
    content.innerHTML =
      '<section class="page-hero pricing-intro"><div><div class="eyebrow">Тарифы TourBoard</div><h1>Выберите подходящий тариф</h1><p>Три линейки для агентств разного масштаба. В каждой — два варианта по количеству пользователей.</p></div><div class="period-switch" role="group" aria-label="Период тарифа">' +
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
      '</div></section><section class="pricing-grid pricing-families" id="pricing-grid"><div class="empty-state">Загружаем тарифы…</div></section><section class="trial-offer-band"><div><span class="section-kicker">Попробуйте TourBoard</span><h2>7 дней бесплатно на тарифе «Агентство»</h2><p>CRM в пробном периоде доступна полностью. Оставьте почту — отправим ссылку для создания пароля и входа в личный кабинет.</p></div><a class="button button-primary button-expressive" href="/trial-request">Получить тестовый доступ</a></section>';
    let selected = 1,
      tariffs = [],
      selectedTariffs = {};
    const templateNames = {
      detailed: "Универсальный",
      simple: "Строгий",
      "cards-scroll": "Карточки с прокруткой",
      modern: "Современный",
      travel: "Морской бриз",
      journal: "Журнал",
      premium: "Премиум"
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
              '"><h2>' +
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
              '</div><a class="button button-primary family-select ' +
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
        '<figure class="guide-figure"><a href="' +
        src +
        '" target="_blank" rel="noopener noreferrer"><img src="' +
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
          ["Личный кабинет пользователя", "lk-1.webp"]
        ]
      },
      {
        "title": "Настройка профиля (организации) и создание пользователей",
        "intro":
          "В личном кабинете перейдите в раздел «Настройки», в данном разделе можно задать основные параметры организации: название, логотип (указывается ссылка на опубликованный логотип с вашего сайта), телефон, почта (автоматически указывается почта с которой создавали аккаунт, можно в любой момент поменять).",
        "items": [
          ["Раздел «Настройки»", "settings-1.webp"],
          "Так же в разделе «Настройки» можно указать соц. сети (MAX, Telegram, VK, WhatsApp), ссылку на сайт, приветственный текст (будет выводиться в подборки), разрешить менеджерам менять приветственный текст (если настройка включена, каждый менеджер сможет задавать свой приветственный текст, если нет – он будет общий для всех менеджеров), разрешить менеджерам указывать личные соц. сети (если настройка включена - менеджеры смогут указывать ссылки на свои соц. сети).",
          ["Раздел «Настройки»", "settings-2.webp"],
          "Администратор может менять персональные настройки (раздел «Настройки», раскрывающееся меню «Персональные настройки»), где есть параметры: имя менеджера (будет выводиться в подборках, которые создал администратор) и контакты (личные контакты администратора, если не заданы – будут выводиться контакты организации).",
          ["Раздел «Настройки», вкладка «Персональные настройки»", "settings-admin.webp"],
          "Администратор может создавать новых пользователей для своей организации, для этого перейдите в раздел «Менеджеры». Тут можно создать нового пользователя: указываем имя менеджера, логин и пароль (передаем эти данные менеджеру для входа в сервис TourBoard).",
          ["Раздел «Менеджеры» в личном кабинете TourBoard", "managers.webp"],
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
          "Для редактирования существующих подборок необходимо в личном кабинете перейти в раздел «Мои подборки» и нажать кнопку «Редактировать» напротив соответствующей подборки.",
        "items": [
          ["Раздел «Мои подборки»", "edit-podbor-lk-1.webp"],
          "Откроется страница редактирования, где можно изменить любые поля (и изображения, указав ссылку на новое изображение) всех вариантов в выбранной подборке.",
          ["Страница редактирования подборки в личном кабинете TourBoard", "edit-podbor-lk-2.webp"],
          ["Страница редактирования подборки в личном кабинете TourBoard", "edit-podbor-lk-3.webp"],
          "После редактирования подборки нажимаем «Сохранить изменения», чтобы сохранить все изменения по текущей подборке."
        ]
      },
      {
        "title": "Отправка подборки клиенту",
        "intro":
          "Для отправки подборки клиенту необходимо открыть подборку (из личного кабинета – раздел «Мои подборки» или сразу при создании подборки из расширения Chrome).",
        "items": [
          ["Страница подборки в личном кабинете TourBoard", "sand-podbor.webp"],
          "На странице подборки можно выбрать шаблон (перечень доступных шаблонов определяется действующим тарифом), отправить подборку по почте, отправить в соц. сети или открыть страницу редактирования подборки.",
          "При отправке подборки по почте (кнопка «Отправить по Email») откроется окно предпросмотра письма. В данном необходимо указать email получателя (клиента) и тему письма (по умолчанию указывается название подборки). Так же, при необходимости, тут можно загрузить собственный HTML-код письма. Перепроверяем информацию и нажимаем «Отправить» - письмо отправляется на указанный email (если в настройках организации установлена настройка «Отправлять скрытые копии подборок» то копия подборки отправится на почту организации).",
          ["Предпросмотр email-письма перед отправкой", "sand-email.webp"],
          "При выборе отправки подборки в соц. сети откроется окно выбора текста и ссылки для отправки. Копируем понравившийся вариант и отправляем клиенту в мессенджере (желательно выбирать для отправки ту соц. сеть с которой будете отправлять подборку, чтобы корректно отображалась статистика в личном кабинете).",
          ["Отправка подборки через соц. сети", "sand-sotial.webp"]
        ]
      },
      {
        "title": "Обратная связь от клиента",
        "intro":
          "Когда клиент определяется с вариантом отдыха и нажимает кнопку «Забронировать» в подборке, у него откроется окно создания заявки. В окне создания заявки клиент может еще раз посмотреть информацию по выбранному варианту и указать свои данные: имя, телефон, почта (обязательно указание хотя бы одного из контактов для связи).",
        "items": [
          ["Окно создания запроса на бронирование", "callback-1.webp"],
          "После того как клиент отправит запрос, на почту организации придет запрос бронирования, где будут указаны: менеджер, который отправлял подборку, выбранный вариант и его параметры (даты отдыха, состав отдыхающих, номер, тариф, стоимость), контактные данные клиента (2 варианта: которые указывал менеджер при создании клиента и которые указал сам клиент при отправке заявки).",
          ["Письмо с запросом на бронирование", "callback-email.webp"]
        ]
      },
      {
        "title": "Аналитика",
        "intro":
          "Для просмотра аналитики по подборке необходимо перейти в личном кабинете в раздел «Мои подборки» и нажать на кнопку «Статистика» напротив нужной подборки.",
        "items": [
          ["Раздел «Мои подборки»", "edit-podbor-lk-1.webp"],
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
          ["Страница аналитики по подборке", "analitika.webp"]
        ]
      },
      {
        "title": "CRM: сделки и раздел «Сегодня»",
        "intro":
          "CRM встроена в личный кабинет и доступна на тарифах «Команда» и «Агентство», а также в пробном периоде. Её разделы находятся в той же шапке, что и подборки: «Сегодня», «Сделки», «Клиенты», а также «Задачи», «Входящие» и «Отчёты».",
        "items": [
          "Если подборка привязана к клиенту, при отправке CRM сама создаёт сделку на этапе «Новая заявка» или прикрепляет подборку к открытой сделке клиента. Ответственным становится автор подборки. Когда клиент нажимает в подборке «Забронировать», запрос попадает во «Входящие», а выбранный тур и дата вылета сами подставляются в сделку.",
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
          ["Раздел «Сегодня» в CRM", "/images/crm/crm-today.webp"],
          "Кнопка «+ Новая заявка» создаёт сделку вручную, например если клиент позвонил или написал в мессенджер.",
          "В разделе «Сделки» все сделки видны канбаном по этапам или таблицей, с фильтрами по менеджеру, этапу, датам вылета, направлению и источнику.",
          ["Сделки по этапам", "/images/crm/crm-kanban.webp"],
          "Этапы идут по порядку: Новая заявка, Подборка отправлена, Обсуждение, Бронь, Оплата, Ожидает вылета, Завершено. Для этапа «Бронь» нужны тур в сделке и стоимость продажи. Этапы «Оплата», «Ожидает вылета» и «Завершено» CRM ставит сама по фактическим платежам и датам тура. Отказ можно поставить с любого этапа, кроме «Завершено», с причиной из списка."
        ]
      },
      {
        "title": "CRM: оплаты, задачи и отчёты",
        "intro":
          "Нажмите на сделку, чтобы открыть её карточку: тур из подборки, оплаты, задачи и история всех событий по сделке.",
        "items": [
          ["Карточка сделки", "/images/crm/crm-deal.webp"],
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
          ["Воронка сделок в отчётах CRM", "/images/crm/crm-funnel.webp"],
          "Администратор настраивает CRM в разделе «Настройки», блок «Настройки CRM»: видят ли менеджеры все сделки организации, кто может проводить оплаты оператору, возвраты и закрывать расчёт, за сколько дней до вылета напоминать о долге и какие причины отказа доступны."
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
      '<section class="page-hero guide-hero"><div class="eyebrow">Руководство пользователя</div><h1>Инструкция по созданию подборок туров</h1><p>Полное руководство по настройке сервиса, созданию и отправке подборок, работе с клиентами, аналитике и CRM.</p></section><section class="guide-layout"><aside class="guide-nav"><div class="guide-nav-head"><h2>Содержание</h2><span class="muted">' +
      sections.length +
      ' разделов</span></div><nav class="guide-links" aria-label="Содержание инструкции">' +
      sections
        .map(
          (s, i) =>
            '<button type="button" class="guide-link ' +
            (i === 0 ? "active" : "") +
            '" data-guide="' +
            i +
            '"><span class="guide-number">' +
            (i + 1) +
            "</span><span>" +
            esc(s.title) +
            "</span></button>"
        )
        .join("") +
      '</nav></aside><article class="guide-article" id="guide-article"></article></section>';
    const draw = () => {
      const s = sections[active];
      let introHtml = esc(s.intro);
      if (active === 2) {
        introHtml = introHtml.replace(
          "интернет-магазина Chrome",
          '<a href="https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi" target="_blank" rel="noopener noreferrer">интернет-магазина Chrome</a>'
        );
      }
      let body = "<p>" + introHtml + "</p>";
      for (const item of s.items) {
        if (typeof item === "string") body += "<p>" + esc(item) + "</p>";
        else if (item.bullets) body += "<ul>" + item.bullets.map((x) => "<li>" + esc(x) + "</li>").join("") + "</ul>";
        else body += image(item[0], item[1]);
      }
      $("#guide-article").innerHTML =
        '<div class="guide-progress">Раздел ' +
        (active + 1) +
        " из " +
        sections.length +
        "</div><h2>" +
        esc(s.title) +
        '</h2><div class="guide-copy">' +
        body +
        '</div><div class="guide-actions"><button type="button" class="button button-outline" id="guide-prev" ' +
        (active === 0 ? "disabled" : "") +
        '>← Назад</button><button type="button" class="button button-primary" id="guide-next">' +
        (active === sections.length - 1 ? "К началу ↑" : "Следующий раздел →") +
        "</button></div>";
      $("#guide-prev").addEventListener("click", () => {
        active = Math.max(0, active - 1);
        draw();
      });
      $("#guide-next").addEventListener("click", () => {
        active = active === sections.length - 1 ? 0 : active + 1;
        draw();
      });
      document
        .querySelectorAll("[data-guide]")
        .forEach((b) => b.classList.toggle("active", Number(b.dataset.guide) === active));
    };
    document.querySelectorAll("[data-guide]").forEach((b) =>
      b.addEventListener("click", () => {
        active = Number(b.dataset.guide);
        draw();
      })
    );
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
  function examples() {
    content.innerHTML =
      '<section class="page-hero"><div class="eyebrow">Галерея TourBoard</div><h1>Примеры подборок туров</h1><p>Посмотрите, как выглядят готовые подборки в TourBoard: фотографии, цены и детали поездки на одной странице. Так вы можете показать варианты отдыха и отправить их туристам в один клик.</p></section><section class="example-grid"><article class="example-card"><div class="example-art"><img src="https://content.btpanel.ru/storage/uploads/2020/04/16/5e9882f16fd59--13.webp" alt="Отдых с лечением в Крыму" loading="lazy"><span>Крым</span></div><h3>Отдых с лечением в Крыму</h3><p>Подборка для тех, кто рассматривает отдых с оздоровлением.</p><span class="tag">Шаблон «Универсальный»</span><a class="button button-primary" href="https://tourboard.online/c/4646d7b8bbc3" target="_blank" rel="noopener noreferrer">Открыть подборку ↗</a></article><article class="example-card"><div class="example-art"><img src="https://static.tourvisor.ru/hotel_pics/verybig/4/orange-county-resort-90493500.jpg" alt="Семейный отдых в Турции" loading="lazy"><span>Турция</span></div><h3>Семейный отдых в Турции</h3><p>Подборка предложений для семейного путешествия.</p><span class="tag">Шаблон «Современный»</span><a class="button button-primary" href="https://tourboard.online/c/51d789376e90" target="_blank" rel="noopener noreferrer">Открыть подборку ↗</a></article><article class="example-card"><div class="example-art"><img src="https://static.tourvisor.ru/hotel_pics/verybig/28/raffles-praslin-seychelles-2114303.jpg" alt="Премиум-отдых на Сейшельских островах" loading="lazy"><span>Сейшелы</span></div><h3>Премиум-отдых на Сейшельских островах</h3><p>Подборка для клиентов, выбирающих премиальный отдых.</p><span class="tag">Шаблон «Премиум»</span><a class="button button-primary" href="https://tourboard.online/c/b70a69e4a919" target="_blank" rel="noopener noreferrer">Открыть подборку ↗</a></article><article class="example-card"><div class="example-art"><img src="https://static.tourvisor.ru/hotel_pics/verybig/8/77413-76133800.jpg" alt="Отдых на Мальдивах" loading="lazy"><span>Мальдивы</span></div><h3>Навстречу океану: Мальдивы</h3><p>Романтическое путешествие для двоих среди тропических островов и бирюзового океана.</p><span class="tag">Шаблон «Морской бриз»</span><a class="button button-primary" href="https://tourboard.online/c/763df570292d" target="_blank" rel="noopener noreferrer">Открыть подборку ↗</a></article><article class="example-card"><div class="example-art"><img src="https://uploads2.stells.info/mEoS7udZh5yByFN95ANJSMwRZac=/952x600/jpg/0/37/0377941a14bf0ce81fd2df44ed9041d5.jpg" alt="Деловая поездка в Москву" loading="lazy"><span>Москва</span></div><h3>Деловая поездка в Москву</h3><p>Подборка вариантов размещения для комфортной деловой поездки.</p><span class="tag">Шаблон «Строгий»</span><a class="button button-primary" href="https://tourboard.online/c/e1ae83d8d28a" target="_blank" rel="noopener noreferrer">Открыть подборку ↗</a></article><article class="example-card"><div class="example-art"><img src="https://tourboard.online/images/examples-podbor/france/regence.webp" alt="Путешествие по Франции, регион Иль-де-Франс" loading="lazy"><span>Франция</span></div><h3>Франция в деталях: очарование Иль-де-Франс</h3><p>Подборка для знакомства с атмосферой и достопримечательностями региона Иль-де-Франс.</p><span class="tag">Шаблон «Журнал»</span><a class="button button-primary" href="https://tourboard.online/c/82da065b25dc" target="_blank" rel="noopener noreferrer">Открыть подборку ↗</a></article></section>' +
      cta("Создайте свою подборку в TourBoard", "Выберите тариф и начните работать с подборками уже сегодня.");
  }
  function offer() {
    const parts = window.TB_OFFER_PARTS || [];
    content.innerHTML =
      '<section class="page-hero"><div class="eyebrow">Документы TourBoard</div><h1>Публичная оферта</h1><p>Договор на предоставление доступа к сервису TourBoard для юридических лиц и индивидуальных предпринимателей.</p></section><article class="content-card" style="max-width:980px;margin:0 auto 72px;padding:clamp(22px,4vw,48px);line-height:1.8"><h2 style="margin-top:0">о заключении договора на предоставление доступа к сервису TourBoard</h2><p><strong>Редакция от 4 декабря 2026 года</strong></p><p>Индивидуальный предприниматель Корженевский Дмитрий Александрович, ИНН 910608685454, ОГРНИП 326910000091015, именуемый в дальнейшем <strong>«Исполнитель»</strong>, предлагает юридическим лицам и индивидуальным предпринимателям, именуемым в дальнейшем <strong>«Заказчик»</strong>, заключить договор на условиях настоящей публичной оферты.</p><p>Настоящий документ является публичной офертой в соответствии со статьёй 437 Гражданского кодекса Российской Федерации. Акцепт оферты означает полное и безоговорочное принятие её условий.</p>' +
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
      '<hr style="margin:30px 0;border:0;border-top:1px solid #e8edf4"><p>Порядок оплаты и возврата денежных средств дополнительно регулируется <a href="/payment-terms">Условиями оплаты и возврата</a>.</p><p><strong>Дата редакции: 4 декабря 2026 года.</strong></p></article>';
  }
  function faqPage() {
    let category = 0;
    content.innerHTML =
      '<section class="page-hero"><div class="eyebrow">Помощь и поддержка</div><h1>Вопросы о <span class="accent">подборках туров</span></h1><p>Ответы на популярные вопросы о работе с TourBoard.</p></section><section class="faq-layout"><aside class="faq-categories"><h2>Категории</h2><div id="faq-cats">' +
      faq
        .map(
          (x, i) =>
            '<button class="category-button ' +
            (i === 0 ? "active" : "") +
            '" data-cat="' +
            i +
            '">' +
            x[0] +
            "</button>"
        )
        .join("") +
      '</div></aside><div class="faq-group" id="faq-questions"></div></section><div class="cta-band"><div><h2>Не нашли ответ?</h2><p>Напишите нам на offers@tourboard.online — поможем разобраться.</p></div><a class="button button-primary" href="mailto:offers@tourboard.online">Написать нам →</a></div>';
    const draw = () => {
      $("#faq-questions").innerHTML =
        "<h2>" +
        faq[category][0] +
        "</h2>" +
        faq[category][1]
          .map(
            (q, i) =>
              '<article class="faq-item"><button class="faq-question" aria-expanded="false" aria-controls="faq-a-' +
              i +
              '">' +
              esc(q[0]) +
              '</button><div class="faq-answer" id="faq-a-' +
              i +
              '" hidden>' +
              (q[0] === "Где установить расширение?"
                ? 'Установить расширение можно из <a href="https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi" target="_blank" rel="noopener noreferrer">интернет-магазина Chrome</a>'
                : esc(q[1])) +
              "</div></article>"
          )
          .join("");
      document.querySelectorAll(".faq-question").forEach((b) =>
        b.addEventListener("click", () => {
          const answer = b.nextElementSibling,
            open = answer.hidden;
          answer.hidden = !open;
          b.setAttribute("aria-expanded", String(open));
          b.closest(".faq-item").classList.toggle("is-open", open);
        })
      );
    };
    document.querySelectorAll("[data-cat]").forEach((b) =>
      b.addEventListener("click", () => {
        category = Number(b.dataset.cat);
        document.querySelectorAll("[data-cat]").forEach((x) => x.classList.toggle("active", x === b));
        draw();
      })
    );
    draw();
  }
  if (content?.dataset.serverRendered !== "true" || path === "/" || path === "/start") {
    switch (path) {
      case "/features":
        features();
        break;
      case "/tariffs":
        tariffs();
        break;
      case "/start":
        start();
        break;
      case "/examples":
        examples();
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
})();
