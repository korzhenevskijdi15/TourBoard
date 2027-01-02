"use strict";
const offerParts = require("./public/offer-content");
const tariffMessengers = require("./public/tariff-messenger-display");
const { PUBLIC_EXAMPLES } = require("./public-examples");
const { renderLanding, landingFaq } = require("./landing-page");
const { renderExtensionPage, EXTENSION_STORE_URL } = require("./extension-page");
const { PUBLIC_SOCIAL_CHANNELS, renderPublicVideoLessons } = require("./public-social");
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
const a = (url, label) => '<a href="' + esc(url) + '">' + label + "</a>";
const p = (s) => "<p>" + s + "</p>";
const sec = (h, b) => '<section class="seo-content-section"><h2>' + h + "</h2>" + b + "</section>";
const ul = (xs) => "<ul>" + xs.map((x) => "<li>" + x + "</li>").join("") + "</ul>";
const img = (src, alt) => '<img src="' + esc(src) + '" alt="' + esc(alt) + '" loading="lazy">';
function home(tariffData = []) {
  return renderLanding(tariffData);
}
const featureIcon = (path) =>
  '<span class="fx-mini-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  path +
  "</svg></span>";
function features() {
  const shot = (src, alt) =>
    '<div class="fx-story-media"><div class="fx-story-frame">' + img(src, alt) + "</div></div>";
  const story = (index, title, text, link, media, tone, mediaFirst) =>
    '<article class="fx-story fx-story-' +
    tone +
    (mediaFirst ? " fx-story-reverse" : "") +
    '"><div class="fx-story-copy"><p class="lp-eyebrow">' +
    index +
    "</p><h2>" +
    title +
    "</h2><p>" +
    text +
    "</p>" +
    (link || "") +
    "</div>" +
    media +
    "</article>";
  const mini = [
    [
      '<path d="M22 2 11 13"/><path d="m22 2-7 20-4-9-9-4z"/>',
      "Отправка клиенту",
      "Делитесь подборкой по ссылке или электронной почте."
    ],
    [
      '<path d="M4 21V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v16"/><path d="M9 21v-5h6v5M9 7h1M14 7h1M9 11h1M14 11h1"/>',
      "Настройки организации",
      "Добавьте логотип, контакты и приветственный текст компании."
    ],
    [
      '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>',
      "Работа в браузере",
      "Личный кабинет доступен онлайн, ничего устанавливать не нужно."
    ],
    [
      '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3 2 6M19 3l3 3"/>',
      "Напоминания",
      "CRM сама ставит задачи: перезвонить клиенту, напомнить об оплате, поздравить с днём рождения."
    ],
    [
      '<rect x="2" y="6" width="20" height="13" rx="2"/><path d="M2 10h20M6 15h4"/>',
      "Учёт оплат",
      "Оплаты туриста и оператору, план платежей, остаток и комиссия по каждой сделке."
    ],
    [
      '<path d="M4 20V10M10 20V4M16 20v-7M2 20h20"/>',
      "Отчёты для руководителя",
      "Воронка сделок, причины отказов и продажи по менеджерам с выгрузкой в CSV."
    ]
  ];
  return (
    '<div class="lp fx">' +
    '<section class="fx-hero"><div class="fx-hero-copy">' +
    '<p class="lp-pill">Возможности TourBoard</p>' +
    '<h1 class="fx-hero-title">Сервис для турагентств: <span>создание подборок туров</span></h1>' +
    '<p class="fx-lead">TourBoard — онлайн-программа для турагентств и менеджеров по туризму. Все инструменты турагента в одном кабинете: подбор туров, оформление подборок, отправка клиентам, статистика, обратная связь и CRM для ведения заявок до вылета.</p>' +
    '<div class="fx-actions"><a class="lp-button" href="/tariffs">Выбрать тариф</a><a class="lp-button lp-button-outline" href="/examples">Посмотреть примеры</a></div>' +
    "</div>" +
    '<div class="fx-hero-visual">' +
    '<figure class="fx-window"><div class="fx-window-bar" aria-hidden="true"><i></i><i></i><i></i><span>tourboard.online/cabinet</span></div>' +
    '<img src="/images/features/cabinet-collections.webp" width="1600" height="889" alt="Раздел «Мои подборки» в личном кабинете TourBoard: подборки с клиентами, статусами и просмотрами" fetchpriority="high"></figure>' +
    '<figure class="fx-phone"><img src="/images/features/client-phone.webp" width="780" height="1688" alt="Подборка туров TourBoard на телефоне клиента"></figure>' +
    "</div></section>" +
    '<section class="fx-stories">' +
    story(
      "01 / Быстрый сбор",
      "Добавляйте предложения с туристических сайтов",
      "Расширение Chrome переносит предложения в подборку без ручного копирования. Сервис для подбора туров экономит менеджеру время на рутинные задачи.",
      '<a class="fx-link" href="/extension">Подробнее о расширении</a>',
      shot("/images/getting-started/new-item-in-podbor.webp", "Расширение Chrome TourBoard"),
      "tonal",
      false
    ) +
    story(
      "02 / Красивая презентация",
      "Подборки туров в стиле вашего агентства",
      "Добавьте информацию об организации, фотографии и детали поездки. Готовые шаблоны помогут красиво оформить предложение, а клиент увидит все варианты в одном месте и сможет оставить обратную связь.",
      '<a class="fx-link" href="/examples">Примеры подборок →</a>',
      shot("/images/features/client-page.webp", "Подборка TourBoard для клиента"),
      "surface",
      true
    ) +
    story(
      "03 / Аналитика",
      "Анализируйте просмотры и интерес клиентов",
      "Смотрите статистику просмотров и переходов по подборке, чтобы понимать, какие предложения заинтересовали клиента. Так вы вовремя свяжетесь с туристом, уточните детали и, в случае необходимости, быстро подготовите альтернативные варианты отдыха.",
      "",
      shot("/images/features/collection-analytics.webp", "Раздел аналитики TourBoard"),
      "tonal",
      false
    ) +
    story(
      "04 / CRM",
      "Ведите заявки от подборки до вылета",
      "Встроенная CRM сама создаёт сделку при сохранении подборки, принимает заявки «Забронировать» и ставит менеджеру задачи: позвонить, напомнить об оплате, проверить долг до вылета. По каждой сделке видны оплаты туриста и оператору, остаток и комиссия.",
      '<a class="fx-link" href="/crm-dlya-turagentstva">Подробнее о CRM →</a>',
      shot("/images/features/crm-today.webp", "Экран «Сегодня» в CRM TourBoard"),
      "surface",
      true
    ) +
    story(
      "05 / Командная работа",
      "Работайте над подборками всей командой",
      "Создавайте учётные записи сотрудников, настраивайте доступы и сохраняйте единый стиль агентства в общении с клиентами. В CRM администратор решает, кто видит все сделки и кто проводит оплаты оператору, а отчёты показывают результаты каждого менеджера.",
      "",
      shot("/images/features/managers.webp", "Управление менеджерами в TourBoard"),
      "tonal",
      false
    ) +
    "</section>" +
    '<section class="fx-mini">' +
    mini.map((m) => "<div>" + featureIcon(m[0]) + "<h3>" + m[1] + "</h3><p>" + m[2] + "</p></div>").join("") +
    "</section>" +
    '<section class="lp-final"><p class="lp-eyebrow">TourBoard для вашего агентства</p><h2>Работайте с подборками туров <span class="lp-accent">быстро и удобно</span></h2><p class="lp-section-lead">Посмотрите тарифы и выберите подходящий формат работы.</p><div class="fx-final-actions"><a class="lp-button" href="/tariffs">Выбрать тариф</a></div></section>' +
    "</div>"
  );
}

function start() {
  const steps = [
    ["Настройте организацию", "Заполните сведения об агентстве: название, логотип, контакты и приветственный текст."],
    [
      "Установите расширение TourBoard для Chrome",
      "Установите " +
        a(
          "https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi",
          "расширение TourBoard в интернет-магазине Chrome"
        ) +
        ". Оно помогает добавлять предложения с поддерживаемых туристических сайтов."
    ],
    [
      "Добавьте предложения в подборку",
      "На поддерживаемом сайте используйте кнопку добавления предложения. Выбранные варианты появятся в расширении, откуда можно перейти к сохранению подборки."
    ],
    [
      "Сохраните подборку и выберите клиента",
      "После добавления нужных вариантов сохраните подборку. Можно выбрать существующего клиента или создать нового."
    ],
    [
      "Оформите и отправьте подборку",
      "Откройте подборку в личном кабинете, выберите доступный шаблон, при необходимости отредактируйте информацию и отправьте клиенту по ссылке или электронной почте."
    ],
    [
      "Изучите статистику",
      "В разделе статистики подборки доступны показатели просмотров и взаимодействий. Состав показателей зависит от тарифа."
    ],
    [
      "Ведите заявку в CRM",
      "На тарифах «Команда» и «Агентство» при сохранении подборки CRM сама создаёт сделку. В разделе «Сегодня» видны задачи и сигналы по подборкам, а в карточке сделки — тур, оплаты туриста и оператору, остаток и комиссия. CRM сама напоминает о звонках, оплатах, долге до вылета и отзыве после поездки. " +
        a("/crm-dlya-turagentstva", "Подробнее о CRM для турагентства") +
        "."
    ]
  ];
  return (
    '<section class="page-hero guide-hero"><div class="eyebrow">Руководство пользователя</div><h1>Инструкция по созданию подборок туров</h1><p>Инструкция по подбору тура для клиента: настройка сервиса для турагентства, установка расширения Chrome, добавление предложений, создание и отправка подборки, ведение заявки в CRM.</p></section>' +
    renderPublicVideoLessons() +
    '<article class="guide-article">' +
    steps
      .map(
        (s, i) => '<section class="seo-guide-step"><h2>' + (i + 1) + ". " + s[0] + "</h2><p>" + s[1] + "</p></section>"
      )
      .join("") +
    "</article>" +
    sec(
      "Дополнительная информация",
      ul([
        a("/features", "Возможности сервиса"),
        a("/extension", "Расширение Chrome для турагентов"),
        a("/crm-dlya-turagentstva", "CRM для турагентства"),
        a("/examples", "Примеры подборок туров"),
        a("/faq", "Ответы на частые вопросы"),
        a("/tariffs", "Тарифы TourBoard")
      ])
    )
  );
}
function examples(xs) {
  // Retain the same decorative collage for the full gallery, but handle removed
  // entries without linking to a deleted collection or indexing a missing image.
  const available = xs || [];
  const collage = [PUBLIC_EXAMPLES[3], PUBLIC_EXAMPLES[1], PUBLIC_EXAMPLES[5]].map((entry, i) =>
    available.includes(entry) ? entry : available[i % Math.max(available.length, 1)]
  );
  const templates = new Set(available.map((x) => x[4])).size;
  return (
    '<div class="lp ex"><section class="ex-hero"><div class="ex-hero-copy"><p class="lp-pill">Галерея TourBoard</p><h1 class="ex-title">Примеры <span class="lp-accent">подборок туров</span></h1><p class="ex-lead">Посмотрите, как выглядят готовые подборки в TourBoard: фотографии, цены и детали поездки на одной странице. Так вы можете показать варианты отдыха и отправить их туристам в один клик.</p></div><div class="ex-collage" aria-hidden="true"><img class="ex-c1" src="' +
    (collage[0]?.[3] || PUBLIC_EXAMPLES[3][3]) +
    '" alt=""><img class="ex-c2" src="' +
    (collage[1]?.[3] || PUBLIC_EXAMPLES[1][3]) +
    '" alt=""><img class="ex-c3" src="' +
    (collage[2]?.[3] || PUBLIC_EXAMPLES[5][3]) +
    '" alt=""><span class="ex-count">' +
    available.length +
    " примеров · " +
    templates +
    ' шаблонов</span></div></section><section class="ex-grid">' +
    available
      .map(
        (x) =>
          '<article class="ex-card">' +
          img(x[3], x[0]) +
          '<div class="ex-card-body"><p class="ex-meta"><span>' +
          x[5] +
          "</span><span>Шаблон «" +
          x[4] +
          "»</span></p><h2>" +
          x[0] +
          "</h2><p>" +
          x[1] +
          '</p><a class="ex-open" href="' +
          x[2] +
          '" target="_blank" rel="noopener noreferrer">Открыть подборку</a></div></article>'
      )
      .join("") +
    '</section><section class="tf-trial ex-final"><h2>Создайте свою подборку в TourBoard</h2><p class="lp-section-lead">Выберите тариф и начните работать с подборками уже сегодня.</p><a class="lp-button" href="/tariffs">Выбрать тариф</a></section></div>'
  );
}
const faqTariffFamilies = ["Старт", "Команда", "Агентство"];
function faqPriceAnswer(tariffs) {
  const monthlyPrices = tariffs
    .map((t) => Number(t.monthlyPrice))
    .filter((price) => Number.isFinite(price) && price > 0);
  const start = monthlyPrices.length
    ? "Стоимость начинается от " + new Intl.NumberFormat("ru-RU").format(Math.min(...monthlyPrices)) + " руб./мес."
    : "Стоимость зависит от тарифа и количества пользователей.";
  return (
    start +
    " Доступны периоды оплаты 1, 3, 6 и 12 месяцев в зависимости от тарифа. Актуальные цены смотрите на странице тарифов."
  );
}
function faqTariffAnswer(tariffs) {
  // The FAQ and structured data use the same published plans as the pricing page.
  // If variants within a family differ or no tariffs are available, do not claim a fixed count.
  const counts = faqTariffFamilies.map((family) => {
    const items = tariffs.filter((t) =>
      String(t.name || "")
        .trim()
        .toLocaleLowerCase("ru")
        .startsWith(family.toLocaleLowerCase("ru"))
    );
    if (!items.length || items.some((t) => !Array.isArray(t.availableTemplates))) return null;
    const sizes = new Set(items.map((t) => t.availableTemplates.length));
    return sizes.size === 1 ? [...sizes][0] : null;
  });
  const templateInfo = counts.every((n) => n !== null)
    ? ` Сейчас на тарифах «Старт», «Команда» и «Агентство» доступно соответственно ${counts[0]}, ${counts[1]} и ${counts[2]} шаблонов.`
    : "";
  return (
    "Количеством пользователей, набором шаблонов, наличием CRM, уровнем аналитики и доступными уведомлениями в мессенджерах." +
    templateInfo +
    " CRM входит в тарифы «Команда» и «Агентство». Аналитика базовая на «Старте» и «Команде», расширенная на «Агентстве». Актуальное сравнение смотрите на странице тарифов."
  );
}
function resolvedFaq(tariffs = []) {
  return faq.map(([category, items]) => [
    category,
    items.map(([question, answer]) => [question, typeof answer === "function" ? answer(tariffs) : answer])
  ]);
}
const faq = [
  [
    "Общие вопросы",
    [
      [
        "Что такое TourBoard?",
        "TourBoard — сервис для туристических агентств, который помогает создавать и отправлять подборки туров, отслеживать интерес клиентов и получать заявки на бронирование. На тарифах с CRM также можно вести сделки, задачи, оплаты и документы."
      ],
      [
        "Что такое подборка туров?",
        "Подборка туров — это страница с несколькими вариантами отдыха: фотографиями, ценами и деталями поездки, оформленная в стиле вашего агентства. Клиент получает ссылку или письмо и видит все варианты в одном месте."
      ],
      [
        "Кому подойдёт сервис TourBoard?",
        "TourBoard предназначен для туристических агентств и менеджеров по туризму, которым нужно собирать предложения туров и удобно представлять их клиентам."
      ],
      [
        "Является ли TourBoard системой бронирования или CRM?",
        "TourBoard не бронирует туры у операторов: бронирование вы оформляете привычным способом. Но в сервис встроена CRM для турагентства. На тарифах «Команда» и «Агентство» она ведёт сделки от первой подборки до возвращения туриста, учитывает оплаты и сама ставит менеджерам задачи и напоминания."
      ],
      [
        "Нужно ли устанавливать программу?",
        "TourBoard — это онлайн-сервис, вся работа с личным кабинетом ведётся через браузер. Для быстрого добавления предложений необходимо установить бесплатное расширение TourBoard для Chrome."
      ]
    ]
  ],
  [
    "Регистрация и начало работы",
    [
      [
        "Есть ли бесплатный пробный период?",
        "Да, 7 дней бесплатно. На пробном периоде доступен полный функционал сервиса, количество пользователей ограничено пятью. Оставьте почту на странице тестового доступа, и мы отправим ссылку для создания пароля и входа в личный кабинет."
      ],
      [
        "Как получить доступ после покупки тарифа?",
        "Выберите тариф и период на странице тарифов, проверьте сумму в форме, выберите способ оплаты и оплатите. После оплаты на указанную почту придёт письмо со ссылкой для создания пароля. Войдите по почте и паролю: доступ откроется в рамках приобретённого тарифа."
      ]
    ]
  ],
  [
    "Создание и отправка подборок",
    [
      [
        "Как добавить предложение в подборку через расширение?",
        "Откройте страницу тура на поддерживаемом сайте и нажмите кнопку добавления (+ В подборку). Предложение появится в расширении, где можно проверить собранные варианты и перейти к сохранению подборки. Пошаговая инструкция есть на странице «Инструкция»."
      ],
      [
        "Обновляются ли цены и данные в подборке автоматически?",
        "Нет. Данные предложения сохраняются на момент добавления. Цены и любые другие параметры можно отредактировать сразу в расширении или позже, когда подборка уже сформирована."
      ],
      [
        "Можно ли изменить предложение после добавления в подборку?",
        "Да. В расширении можно изменить название подборки, порядок предложений, все данные поездки, удалить лишние варианты или назначить скидку. В личном кабинете подборку можно отредактировать и после отправки клиенту: ссылка останется прежней, клиент увидит обновлённые предложения."
      ],
      [
        "Как привязать подборку к клиенту?",
        "При сохранении подборки в расширении Chrome или в редакторе личного кабинета выберите существующего клиента или создайте нового."
      ],
      [
        "Какие шаблоны оформления есть?",
        "Универсальный, Строгий, Атлас, Современный, Морской бриз, Журнал, Премиум и Маршрут. Набор зависит от тарифа; актуальный список указан на странице тарифов. Примеры оформления представлены на странице примеров."
      ],
      ["Нужна ли клиенту регистрация, чтобы открыть подборку?", "Нет. Клиент просто открывает ссылку или письмо."],
      [
        "Как клиент оставляет заявку?",
        "В подборке есть кнопка «Забронировать». Она открывает форму, где клиент ещё раз видит выбранный вариант, указывает имя, телефон или почту и отправляет заявку."
      ],
      [
        "Куда приходят заявки клиентов?",
        "На почту вашей организации. В письме указаны данные туриста, выбранный вариант и менеджер, который отправил подборку. Если подключена CRM, заявка также попадает в раздел «Заявки с сайта», сделка создаётся или дополняется сама, а менеджер получает задачу перезвонить."
      ],
      [
        "Что настроить в организации перед отправкой?",
        "В настройках организации укажите название, логотип, контакты и приветственный текст. Они отображаются в подборках."
      ],
      [
        "Можно ли отправлять подборки с собственной почты?",
        "Да. Основной администратор может подключить Яндекс Почту, Почту Mail, Gmail или корпоративную почту через SMTP в настройках организации. После успешной тестовой отправки менеджеры смогут отправлять подборки с подключённого адреса, не получая доступа к паролю. Системные письма TourBoard останутся без изменений."
      ]
    ]
  ],
  [
    "CRM для турагентства",
    [
      [
        "Что умеет CRM в TourBoard?",
        "Ведёт сделки по этапам от новой заявки до возвращения туриста, хранит базу клиентов, учитывает оплаты туриста и оператору, сама ставит задачи и напоминания и показывает отчёты: воронку, причины отказов и продажи по менеджерам. Подробнее — на странице «CRM для турагентства»."
      ],
      [
        "На каких тарифах доступна CRM?",
        "На тарифах «Команда» и «Агентство». В 7-дневном пробном периоде CRM доступна полностью. Если перейти на тариф без CRM, накопленные данные останутся доступны для просмотра."
      ],
      [
        "Нужно ли создавать сделку вручную после сохранения подборки?",
        "Нет. Если подборка привязана к клиенту, при сохранении CRM сама создаст сделку или прикрепит подборку к открытой сделке клиента. Для обращений по телефону или в мессенджере есть кнопка «+ Новая заявка»."
      ],
      [
        "Что будет, если клиент нажмёт «Забронировать» ещё раз?",
        "Если у клиента есть открытая сделка, повторный запрос добавится в неё, а ответственный менеджер получит задачу перезвонить. Клиента CRM узнаёт по телефону и почте."
      ],
      [
        "Можно ли вести в CRM оплаты оператору и комиссию?",
        "Да. В карточке сделки отмечаются оплаты туриста, оплаты оператору и возвраты, задаётся план платежей. CRM показывает остаток и ожидаемую комиссию, а после закрытия расчёта с оператором — фактическую."
      ],
      [
        "Можно ли сформировать договор и счёт из сделки?",
        "Да. В карточке сделки можно сформировать договор и счёт на оплату с данными клиента, тура и расчётов. Для договора можно использовать шаблон организации."
      ],
      [
        "Видят ли менеджеры сделки коллег?",
        "По умолчанию менеджер видит свои сделки и сделки без ответственного. Администратор может открыть доступ ко всем сделкам организации и отдельно выдать права на оплаты оператору, возвраты и закрытие расчёта."
      ],
      [
        "Можно ли хранить в CRM паспортные данные туристов?",
        "Паспортные данные не хранятся в карточке клиента и истории CRM. Их можно ввести при формировании договора: они используются для заполнения скачиваемого документа, но не сохраняются в базе CRM."
      ]
    ]
  ],
  [
    "Расширение Chrome",
    [
      [
        "Для чего нужно расширение?",
        "Расширение помогает автоматически переносить предложения с поддерживаемых туристических сайтов в подборки TourBoard. Подборку также можно создать вручную в личном кабинете без расширения."
      ],
      [
        "С каких сайтов можно добавлять предложения?",
        "На данный момент расширение работает с сайтами: TourVisor, Островок, Дельфин, Алеан, Мультитур, Anex, Pegas, ТУИ и Coral Travel."
      ],
      [
        "В каких браузерах работает расширение?",
        "Расширение разрабатывалось для Google Chrome. Работа в Google Chrome и Яндекс Браузере проверена и подтверждена. В других браузерах работу мы не гарантируем."
      ],
      [
        "Что умеет расширение TourBoard?",
        "Расширение собирает предложения со страниц поддерживаемых сайтов, формирует из них подборку, позволяет менять название и порядок вариантов, редактировать цены и параметры, назначать скидки, удалять ненужные варианты. Текущая подборка хранится локально в браузере. После входа в личный кабинет TourBoard её можно отредактировать, сменить шаблон или отправить клиенту."
      ],
      [
        "Нужна ли учётная запись, чтобы пользоваться расширением?",
        "Чтобы сохранить подборку, нужно войти в личный кабинет TourBoard. Для этого нужна учётная запись."
      ],
      [
        "Какие данные собирает расширение?",
        "Расширение работает с персональными данными, данными авторизации и содержимым страниц. Данные не используются в целях, не связанных с работой расширения."
      ],
      ["Где установить расширение?", "Установить расширение можно из интернет-магазина Chrome."]
    ]
  ],
  [
    "Тарифы и аналитика",
    [
      ["Сколько стоит TourBoard?", faqPriceAnswer],
      ["Чем отличаются тарифы?", faqTariffAnswer],
      [
        "Что входит в базовую и расширенную аналитику?",
        "Базовая: просмотры подборки, уникальные ссылки с просмотром, переходы по ссылкам, отправленные и открытые письма, клики по контактам и динамика просмотров. Расширенная добавляет клики «Забронировать», количество отслеживаемых ссылок и другие переходы, статистику по каналам отправки и отдельным предложениям, динамику просмотров и кликов «Забронировать»."
      ],
      [
        "Можно ли получать уведомления о подборках в мессенджерах?",
        "Да. В личном кабинете можно подключить бот MAX или Telegram в зависимости от тарифа. Уведомления о действиях клиента могут работать и без CRM, если они включены в тариф. Доступные мессенджеры и типы событий указаны на странице тарифов."
      ],
      [
        "Сохраняется ли статистика при смене тарифа?",
        "События аналитики сохраняются независимо от тарифа. Тариф лишь определяет доступность отображения отдельных показателей."
      ]
    ]
  ],
  [
    "Оплата и подписка",
    [
      ["Можно ли вернуть деньги?", "Да. Напишите письменный запрос на info@tourboard.online."],
      [
        "Как сменить тариф?",
        "Сменить тариф можно в личном кабинете, в разделе «Мой тариф». Если тариф понижается, то новый тариф начнёт действовать после окончания текущего. Если тариф повышается: стоимость пересчитывается (итоговая сумма будет меньше, чем при покупке нового тарифа с нуля), и новый тариф начинает действовать сразу."
      ],
      [
        "Что будет, когда подписка закончится?",
        "Вы сможете войти в аккаунт, но создавать новые и редактировать существующие подборки не получится. Уже отправленные подборки остаются доступны клиентам."
      ],
      [
        "Есть ли ограничения на количество подборок?",
        "Нет ограничений на количество подборок. Если по подборке не было активности в течение 45 дней, она автоматически перемещается в архив. В архиве подборка хранится 90 дней с момента архивирования, затем автоматически удаляется. До удаления её можно восстановить в основном списке."
      ],
      ["Можно ли сохранить подборку в PDF или убрать упоминание TourBoard в ссылке?", "На данный момент нет."]
    ]
  ]
];
const faqLinks = [
  ["«CRM для турагентства»", "/crm-dlya-turagentstva"],
  [
    "расширение TourBoard для Chrome",
    "https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi"
  ],
  ["тестового доступа", "/trial-request"],
  ["тарифов", "/tariffs"],
  ["«Инструкция»", "/start"],
  ["на странице примеров", "https://tourboard.online/examples"],
  ["примерах", "https://tourboard.online/examples"],
  ["интернет-магазина Chrome", "https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi"],
  ["info@tourboard.online", "mailto:info@tourboard.online"]
];
function faqAnswerHtml(value) {
  const source = String(value);
  let html = "",
    cursor = 0;
  while (cursor < source.length) {
    let next = -1,
      chosen = null;
    for (const item of faqLinks) {
      const index = source.indexOf(item[0], cursor);
      if (index >= 0 && (next < 0 || index < next || (index === next && item[0].length > chosen[0].length))) {
        next = index;
        chosen = item;
      }
    }
    if (next < 0) break;
    html += esc(source.slice(cursor, next));
    const label = chosen[0],
      url = chosen[1],
      external = url.startsWith("https://");
    html +=
      '<strong><a class="faq-inline-link" href="' +
      esc(url) +
      '"' +
      (external ? ' target="_blank" rel="noopener noreferrer"' : "") +
      ">" +
      esc(label) +
      "</a></strong>";
    cursor = next + label.length;
  }
  return html + esc(source.slice(cursor));
}
function faqPage(tariffs = []) {
  const groups = resolvedFaq(tariffs);
  return (
    '<div class="lp fq"><section class="fq-hero"><p class="lp-pill">Помощь и поддержка</p><h1 class="fq-title">Вопросы о <span class="lp-accent">подборках туров</span> и работе TourBoard</h1><p class="fq-lead">Ответы на вопросы о том, что такое подборка туров, как составить туристическое предложение, использовать расширение Chrome, отправлять варианты клиентам, смотреть аналитику и вести заявки в CRM.</p><div class="fq-search" hidden><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" id="faq-search" placeholder="Поиск по вопросам" aria-label="Поиск по вопросам" autocomplete="off"></div><nav class="fq-chips" aria-label="Разделы вопросов"><a class="fq-chip is-active" href="#faq-all" data-faq-cat="all">Все вопросы</a>' +
    groups
      .map(
        ([cat], i) => '<a class="fq-chip" href="#faq-category-' + i + '" data-faq-cat="' + i + '">' + esc(cat) + "</a>"
      )
      .join("") +
    '</nav></section><div class="fq-list" id="faq-all">' +
    groups
      .map(
        ([cat, items], i) =>
          '<section class="fq-group" id="faq-category-' +
          i +
          '" data-faq-group="' +
          i +
          '"><h2>' +
          esc(cat) +
          "</h2>" +
          items
            .map(
              ([q, v]) =>
                '<details class="fq-item"><summary>' +
                esc(q) +
                '</summary><div class="fq-answer"><p>' +
                faqAnswerHtml(v) +
                "</p></div></details>"
            )
            .join("") +
          "</section>"
      )
      .join("") +
    '<p class="fq-empty" id="faq-empty" hidden>Ничего не нашли. Попробуйте другое слово или напишите нам на <a href="mailto:offers@tourboard.online">offers@tourboard.online</a>.</p></div>' +
    '<section class="fq-contact"><p class="lp-eyebrow">Остались вопросы?</p><h2>Не нашли ответ?</h2><p class="lp-section-lead">Напишите нам — поможем разобраться с работой TourBoard и ответим на ваши вопросы.</p><a class="lp-button" href="mailto:offers@tourboard.online">Написать нам</a></section></div>'
  );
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
    ],
    [tariffMessengers.title, (g) => tariffMessengers.cell(g.items, esc)]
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
    "</tbody></table></div>" +
    tariffMessengers.note
  );
};
function tariffs(tariffData = []) {
  const tariffs = Array.isArray(tariffData) ? tariffData : [];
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
  const money = (value) =>
    new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(Number(value) || 0) + " ₽";
  const helpTip = (title, body) =>
    '<details class="pricing-help"><summary aria-label="Подробнее: ' +
    esc(title) +
    '">?</summary><div class="pricing-tooltip" role="tooltip"><button type="button" class="pricing-tooltip-close" aria-label="Закрыть подсказку">×</button><strong>' +
    esc(title) +
    "</strong>" +
    body +
    "</div></details>";
  const periods = [1, 3, 6, 12].filter((period) =>
    tariffs.some((t) => Number((t.periodPrices || {})[String(period)] || 0) > 0)
  );
  const selected = periods.includes(1) ? 1 : periods[0] || 1;
  const periodButtons = [1, 3, 6, 12]
    .map(
      (period, index) =>
        '<button type="button" data-period="' +
        period +
        '" class="' +
        (period === selected ? "active" : "") +
        '"' +
        (periods.includes(period) ? "" : " hidden") +
        ">" +
        period +
        " мес.</button>"
    )
    .join("");
  const cards =
    families
      .map((f) => {
        const items = tariffs.filter((t) =>
          String(t.name || "")
            .trim()
            .toLocaleLowerCase("ru")
            .startsWith(f.key.toLocaleLowerCase("ru"))
        );
        if (!items.length) return "";
        const sample = items[0],
          chosen = items[0],
          prices = chosen.periodPrices || {},
          price = Number(prices[String(selected)] || 0),
          availablePeriods = [1, 3, 6, 12].filter((period) => Number(prices[String(period)] || 0) > 0),
          canOrder = price > 0 && availablePeriods.includes(selected);
        const variants = items
          .map((item, index) => {
            const variantPrice = Number((item.periodPrices || {})[String(selected)] || 0),
              active = index === 0;
            return (
              '<button type="button" class="price-variant ' +
              (active ? "selected" : "") +
              '" data-family="' +
              esc(f.key) +
              '" data-tariff-id="' +
              esc(String(item.id)) +
              '" aria-pressed="' +
              active +
              '"><span class="price-variant-info"><strong>' +
              esc(item.name) +
              "</strong><span>До " +
              Number(item.userLimit || 0) +
              ' пользователей</span></span><span class="price-variant-cost"><strong>' +
              (variantPrice > 0 ? money(variantPrice) : "—") +
              "</strong><span>/ " +
              selected +
              " мес.</span></span></button>"
            );
          })
          .join("");
        const analytics = sample.analyticsLevel === "advanced" ? "Расширенная аналитика" : "Базовая аналитика";
        const analyticsDetails =
          sample.analyticsLevel === "advanced"
            ? "<p>Просмотры подборки, переходы по ссылкам, клики «Забронировать», отправленные и открытые письма, клики по контактам, количество отслеживаемых ссылок и другие переходы.</p><p>Также доступны статистика по каналам отправки, клики по отдельным предложениям и динамика просмотров и кликов «Забронировать».</p>"
            : "<p>Просмотры подборки, переходы по ссылкам, отправленные и открытые письма, клики по контактам.</p><p>Также доступна динамика просмотров. Статистика по каналам отправки, клики «Забронировать» и показатели по отдельным предложениям входят только в расширенную аналитику.</p>";
        const templateDetails =
          Array.isArray(sample.availableTemplates) && sample.availableTemplates.length
            ? "<ul>" +
              sample.availableTemplates
                .map((key) => templateNames[key])
                .filter(Boolean)
                .map((name) => "<li>" + esc(name) + "</li>")
                .join("") +
              "</ul>"
            : "<p>Для этого тарифа шаблоны пока не выбраны.</p>";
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
          helpTip("Доступные шаблоны", templateDetails) +
          '</li><li class="pricing-feature"><span>' +
          analytics +
          "</span>" +
          helpTip("Что входит в аналитику", analyticsDetails) +
          "</li>" +
          tariffMessengers.feature(chosen, helpTip) +
          (sample.crmEnabled !== true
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
  return (
    '<div class="lp tf"><section class="tf-hero"><p class="lp-pill">Тарифы TourBoard</p><h1 class="tf-title">Выберите подходящий <span class="lp-accent">тариф</span></h1><p class="tf-lead">Три линейки для агентств разного масштаба. В каждой — два варианта по количеству пользователей.</p><div class="period-switch tf-period" role="group" aria-label="Период тарифа">' +
    periodButtons +
    '</div></section><section class="pricing-grid pricing-families" id="pricing-grid">' +
    cards +
    '</section><p class="tf-note">Доступные периоды и стоимость зависят от выбранного тарифа.</p><section class="tf-compare" id="tariff-compare">' +
    tariffCompare(tariffs, families, selected, templateNames, money) +
    '</section><section class="tf-trial"><p class="lp-eyebrow">Попробуйте TourBoard</p><h2>7 дней бесплатно на тарифе «Агентство»</h2><p class="lp-section-lead">CRM в пробном периоде доступна полностью. Оставьте почту — отправим ссылку для создания пароля и входа в личный кабинет.</p><a class="lp-button" href="/trial-request">Получить тестовый доступ</a></section></div>'
  );
}
function offer() {
  return (
    '<section class="page-hero"><div class="eyebrow">Документы TourBoard</div><h1>Публичная оферта на предоставление доступа к сервису TourBoard</h1><p>Условия предоставления доступа к онлайн-сервису для туристических агентств, юридических лиц и индивидуальных предпринимателей.</p></section>' +
    sec(
      "О чём этот документ?",
      p(
        "Публичная оферта определяет условия заключения договора на предоставление доступа к TourBoard, порядок использования сервиса, права и обязанности сторон, условия оплаты и ограничения ответственности."
      )
    ) +
    sec(
      "Что регулирует оферта?",
      ul([
        "Предоставление доступа к функциям TourBoard в соответствии с выбранным тарифом",
        "Создание и использование учётных записей организации и сотрудников",
        "Порядок оплаты и срок доступа к сервису",
        "Обработка информации и персональных данных",
        "Права, обязанности и ответственность сторон"
      ])
    ) +
    p(
      'Полный текст документа доступен на этой странице при включённом JavaScript. Для связи: <a href="mailto:info@tourboard.online">info@tourboard.online</a>.'
    )
  );
}
function offerPage() {
  return (
    '<div class="lp lg"><section class="lg-hero"><p class="lp-pill">Документы TourBoard</p><h1 class="lg-title">Публичная оферта</h1><p class="lg-lead">Договор на предоставление доступа к сервису TourBoard для юридических лиц и индивидуальных предпринимателей.</p></section><article class="lg-doc"><h2 class="lg-subtitle">о заключении договора на предоставление доступа к сервису TourBoard</h2><p><strong>Редакция от 4 декабря 2026 года</strong></p><p>Индивидуальный предприниматель Корженевский Дмитрий Александрович, ИНН 910608685454, ОГРНИП 326910000091015, именуемый в дальнейшем <strong>«Исполнитель»</strong>, предлагает юридическим лицам и индивидуальным предпринимателям, именуемым в дальнейшем <strong>«Заказчик»</strong>, заключить договор на условиях настоящей публичной оферты.</p><p>Настоящий документ является публичной офертой в соответствии со статьёй 437 Гражданского кодекса Российской Федерации. Акцепт оферты означает полное и безоговорочное принятие её условий.</p>' +
    offerParts
      .map(
        ([h, ps]) =>
          '<section style="margin-top:28px"><h2 style="font-size:22px;margin:0 0 12px">' +
          esc(h) +
          "</h2>" +
          ps.map((x) => '<p style="margin:9px 0">' + esc(x) + "</p>").join("") +
          "</section>"
      )
      .join("") +
    '<hr style="margin:30px 0;border:0;border-top:1px solid #e8edf4"><p><strong>Дата редакции: 4 декабря 2026 года.</strong></p></article></div>'
  );
}
function getPublicStructuredData(path, meta, pageData = {}) {
  const baseUrl = "https://tourboard.online";
  const organizationId = baseUrl + "/#organization";
  const websiteId = baseUrl + "/#website";
  const softwareId = baseUrl + "/#software";
  const pageId = baseUrl + path + "#webpage";
  const graph = [
    {
      "@type": "Organization",
      "@id": organizationId,
      name: "TourBoard",
      url: baseUrl + "/",
      logo: { "@type": "ImageObject", "url": baseUrl + "/logo/tourboard-logo.png" },
      sameAs: PUBLIC_SOCIAL_CHANNELS.map(({ url }) => url)
    },
    {
      "@type": "WebSite",
      "@id": websiteId,
      url: baseUrl + "/",
      name: "TourBoard",
      inLanguage: "ru-RU",
      publisher: { "@id": organizationId }
    }
  ];
  const page = {
    "@type": "WebPage",
    "@id": pageId,
    url: baseUrl + path,
    name: meta.title,
    description: meta.description,
    inLanguage: "ru-RU",
    isPartOf: { "@id": websiteId },
    publisher: { "@id": organizationId }
  };
  if (path === "/" || path === "/features" || path === CRM_PATH) {
    graph.push({
      "@type": "SoftwareApplication",
      "@id": softwareId,
      name: "TourBoard",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web browser",
      url: baseUrl + "/",
      description:
        "Онлайн-сервис для туристических агентств: сбор предложений с поддерживаемых туристических сайтов, оформление подборок для клиентов, отправка по ссылке или электронной почте, аналитика просмотров и CRM для ведения заявок до вылета.",
      provider: { "@id": organizationId }
    });
    page.about = { "@id": softwareId };
    if (path === "/") {
      page.mainEntity = { "@id": softwareId };
      graph.push({
        "@type": "FAQPage",
        "@id": baseUrl + "/#faq",
        url: baseUrl + "/",
        inLanguage: "ru-RU",
        isPartOf: { "@id": websiteId },
        mainEntity: landingFaq.map(([question, answer]) => ({
          "@type": "Question",
          name: question,
          acceptedAnswer: { "@type": "Answer", text: answer }
        }))
      });
    }
  }
  if (path === "/extension") {
    const extensionId = baseUrl + "/extension#software";
    graph.push({
      "@type": "SoftwareApplication",
      "@id": extensionId,
      name: "TourBoard — расширение Chrome для турагентов",
      applicationCategory: "BusinessApplication",
      applicationSubCategory: "Browser extension",
      url: baseUrl + "/extension",
      downloadUrl: EXTENSION_STORE_URL,
      description: meta.description,
      provider: { "@id": organizationId },
      screenshot: baseUrl + "/images/extension/popup.webp"
    });
    page.mainEntity = { "@id": extensionId };
  }
  if (path === "/start") {
    page["@type"] = "WebPage";
    page.mainEntity = {
      "@type": "HowTo",
      "name": "Инструкция по созданию подборок туров в TourBoard",
      "description":
        "Пошаговая инструкция: настройка организации, установка расширения Chrome, добавление предложений, сохранение подборки, отправка клиенту и просмотр статистики.",
      "inLanguage": "ru-RU",
      "step": [
        {
          "@type": "HowToStep",
          "position": 1,
          "name": "Настройте организацию",
          "text": "Заполните сведения об агентстве: название, логотип, контакты и приветственный текст."
        },
        {
          "@type": "HowToStep",
          "position": 2,
          "name": "Установите расширение TourBoard для Chrome",
          "text":
            "Установите расширение TourBoard из интернет-магазина Chrome. Оно помогает добавлять предложения с поддерживаемых туристических сайтов.",
          "url": "https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi"
        },
        {
          "@type": "HowToStep",
          "position": 3,
          "name": "Добавьте предложения в подборку",
          "text":
            "На поддерживаемом сайте используйте кнопку добавления предложения. Выбранные варианты появятся в расширении, откуда можно перейти к сохранению подборки."
        },
        {
          "@type": "HowToStep",
          "position": 4,
          "name": "Сохраните подборку и выберите клиента",
          "text":
            "После добавления нужных вариантов сохраните подборку. Можно выбрать существующего клиента или создать нового."
        },
        {
          "@type": "HowToStep",
          "position": 5,
          "name": "Оформите и отправьте подборку",
          "text":
            "Откройте подборку в личном кабинете, выберите доступный шаблон, при необходимости отредактируйте информацию и отправьте клиенту по ссылке или электронной почте."
        },
        {
          "@type": "HowToStep",
          "position": 6,
          "name": "Изучите статистику",
          "text":
            "В разделе статистики подборки доступны показатели просмотров и взаимодействий. Состав показателей зависит от тарифа."
        },
        {
          "@type": "HowToStep",
          "position": 7,
          "name": "Ведите заявку в CRM",
          "text":
            "На тарифах «Команда» и «Агентство» при сохранении подборки CRM сама создаёт сделку, а затем напоминает о звонках, оплатах и вылете и учитывает оплаты туриста и оператору."
        }
      ]
    };
  }
  if (path === CRM_PATH) {
    page.mainEntity = {
      "@type": "FAQPage",
      "mainEntity": crmFaq.map(([question, answer]) => ({
        "@type": "Question",
        name: question,
        acceptedAnswer: { "@type": "Answer", text: answer }
      }))
    };
  }
  if (path === "/faq") {
    page["@type"] = "FAQPage";
    page.mainEntity = resolvedFaq(pageData.tariffs || []).flatMap(([category, items]) =>
      items.map(([question, answer]) => ({
        "@type": "Question",
        name: question,
        acceptedAnswer: { "@type": "Answer", text: answer }
      }))
    );
  }
  if (path === "/tariffs") {
    const tariffs = Array.isArray(pageData.tariffs) ? pageData.tariffs : [];
    const families = ["Старт", "Команда", "Агентство"];
    const catalog = {
      "@type": "OfferCatalog",
      "name": "Тарифы TourBoard",
      "itemListElement": families
        .map((family) => ({
          "@type": "OfferCatalog",
          name: "Тарифы линейки «" + family + "»",
          itemListElement: tariffs
            .filter((t) =>
              String(t.name || "")
                .trim()
                .toLocaleLowerCase("ru")
                .startsWith(family.toLocaleLowerCase("ru"))
            )
            .flatMap((t) =>
              [1, 3, 6, 12]
                .map((period) => ({ period, price: Number((t.periodPrices || {})[String(period)] || 0) }))
                .filter((x) => Number.isFinite(x.price) && x.price > 0)
                .map((x) => ({
                  "@type": "Offer",
                  name: String(t.name || "Тариф TourBoard") + " — " + x.period + " мес.",
                  description: "Доступ до " + Number(t.userLimit || 0) + " пользователей; " + x.period + " мес.",
                  price: x.price,
                  priceCurrency: "RUB",
                  url:
                    baseUrl +
                    "/tariff-request?tariffId=" +
                    encodeURIComponent(String(t.id)) +
                    "&periodMonths=" +
                    x.period,
                  availability: "https://schema.org/InStock",
                  seller: { "@id": organizationId }
                }))
            )
        }))
        .filter((group) => group.itemListElement.length > 0)
    };
    if (catalog.itemListElement.length) page.mainEntity = catalog;
  }
  graph.push(page);
  return { "@context": "https://schema.org", "@graph": graph };
}
const CRM_PATH = "/crm-dlya-turagentstva";
const crmFaq = [
  [
    "Нужно ли вносить заявки в CRM вручную?",
    "Нет. Если подборка привязана к клиенту, при сохранении CRM сама создаст сделку или найдёт открытую. Запрос «Забронировать» из подборки тоже попадает в сделку сам, вместе с выбранным туром и датой вылета."
  ],
  [
    "Можно ли завести сделку, если клиент позвонил или написал в мессенджер?",
    "Да. Кнопка «+ Новая заявка» создаёт сделку вручную. Незаконченные формы сохраняются как черновики, их можно дописать позже."
  ],
  [
    "Видят ли менеджеры чужие сделки?",
    "По умолчанию менеджер видит свои сделки и сделки без ответственного. Администратор может открыть всем доступ ко всем сделкам и отдельно разрешить оплаты оператору, возвраты и закрытие расчёта."
  ],
  [
    "Можно ли хранить в CRM паспортные данные?",
    "Паспортные данные не хранятся в карточке клиента и истории CRM. При формировании договора их можно ввести отдельно: они используются для заполнения скачиваемого документа и не сохраняются в базе CRM."
  ],
  [
    "Что будет с данными CRM, если сменить тариф?",
    "Данные сохраняются. На тарифе без CRM они остаются доступны для просмотра."
  ]
];
function crmPage() {
  const auto = [
    ["Клиент не открыл подборку за 48 часов", "Напомнить о подборке"],
    ["Клиент открыл подборку 3 раза за сутки", "Позвонить, пока клиент выбирает"],
    ["Клиент нажал «Забронировать»", "Перезвонить в течение часа"],
    ["Через 2 дня срок оплаты туриста", "Напомнить об оплате"],
    ["Через 2 дня срок оплаты оператору", "Проверить оплату оператору"],
    ["До вылета 7 дней, а оплачено не всё", "Проверить долг до вылета"],
    ["Турист вернулся из поездки", "Узнать впечатления"],
    ["У клиента день рождения", "Поздравить клиента"]
  ];
  const flow = [
    [
      "Вы сохраняете подборку",
      "Если выбран клиент, CRM создаёт сделку на этапе «Новая заявка» или привязывает подборку к открытой сделке. При отправке подборки этап обновляется автоматически."
    ],
    [
      "Клиент смотрит варианты",
      "CRM видит открытия подборки и нажатия на контакты и подсказывает, когда лучше позвонить."
    ],
    [
      "Клиент нажимает «Забронировать»",
      "Отель, дата вылета и контакты клиента сразу попадают в сделку, менеджер получает задачу перезвонить."
    ],
    [
      "Вы ведёте сделку до вылета",
      "Бронь, оплаты, напоминания о долге и вылете. После возвращения туриста сделка завершается сама."
    ]
  ];
  const stages = [
    ["Новая заявка", "автоматически, при сохранении подборки; или клиент обратился, нажал «Забронировать»"],
    ["Подборка отправлена", "автоматически, при отправке подборки"],
    ["Обсуждение", "клиент выбирает"],
    ["Бронь", "тур забронирован у оператора"],
    ["Оплата", "автоматически, после первой оплаты туриста"],
    ["Ожидает вылета", "автоматически, после полной оплаты"],
    ["Завершено", "автоматически, после возвращения туриста"]
  ];
  const browser = (src, alt, w, h, priority) =>
    '<figure class="fx-window"><div class="fx-window-bar" aria-hidden="true"><i></i><i></i><i></i><span>tourboard.online/crm</span></div><img src="' +
    src +
    '" width="' +
    w +
    '" height="' +
    h +
    '" alt="' +
    esc(alt) +
    '"' +
    (priority ? ' fetchpriority="high"' : ' loading="lazy"') +
    "></figure>";
  const chip = (title, sub, cls) =>
    '<div class="cx-chip ' +
    cls +
    '" aria-hidden="true"><span class="cx-chip-dot"></span><span><strong>' +
    title +
    "</strong><small>" +
    sub +
    "</small></span></div>";
  const head = (kicker, title, extra = "") => '<p class="lp-eyebrow">' + kicker + "</p><h2>" + title + "</h2>" + extra;
  const money = [
    ["Стоимость тура", "1 412 900 ₽", ""],
    ["Внесено туристом", "706 450 ₽", "cx-money-paid"],
    ["Остаток до 10.03", "706 450 ₽", "cx-money-due"],
    ["Ожидаемая комиссия", "141 290 ₽", "cx-money-fee"]
  ];
  const miniIcons = [
    '<circle cx="9" cy="8" r="4"/><path d="M2 21c1-4 4-6 7-6s6 2 7 6M17 11a3 3 0 1 0 0-6M22 21c-.5-2.5-2-4-4-4.6"/>',
    '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    '<rect x="2" y="4" width="14" height="11" rx="2"/><rect x="17" y="8" width="5" height="12" rx="1.5"/><path d="M6 19h6"/>'
  ];
  const mini = [
    [
      "Клиентская база",
      "Контакты, предпочтения, попутчики и все поездки клиента. Клиенты появляются сами из подборок и заявок, а дубликаты CRM предложит объединить."
    ],
    [
      "Права менеджеров",
      "Администратор решает, кто видит все сделки и кто может проводить оплаты оператору, возвраты и закрывать расчёт."
    ],
    [
      "С компьютера и телефона",
      "CRM работает в браузере. Ничего не нужно устанавливать, а со смартфона удобно отметить задачу или оплату в дороге."
    ]
  ];
  return (
    '<div class="lp fx cx">' +
    '<section class="fx-hero cx-hero"><div class="fx-hero-copy">' +
    '<p class="lp-pill">CRM для турагентства</p>' +
    '<h1 class="fx-hero-title">Сохранили подборку&nbsp;— <span>сделка уже в&nbsp;CRM</span></h1>' +
    '<p class="fx-lead">Клиенты, сделки, оплаты и напоминания ведутся в том же кабинете, где вы собираете подборки туров. Заявки не нужно переносить вручную: CRM заполняется сама и подсказывает, кому звонить сегодня.</p>' +
    '<div class="fx-actions"><a class="lp-button" href="/trial-request">Попробовать 7 дней бесплатно</a><a class="lp-button lp-button-outline" href="/tariffs">Тарифы с CRM</a></div>' +
    "</div>" +
    '<div class="fx-hero-visual cx-hero-visual">' +
    browser(
      "/images/crm/crm-board.webp",
      "Сделки турагентства по этапам в CRM TourBoard: от новой заявки до вылета",
      1600,
      778,
      true
    ) +
    chip("Новая сделка", "создана из подборки", "cx-chip-new") +
    chip("Клиент открыл подборку 3 раза", "стоит позвонить сейчас", "cx-chip-signal") +
    "</div></section>" +
    '<section class="cx-section cx-flow-section"><div class="lp-head">' +
    head("Как это работает", "CRM заполняется сама, пока вы работаете с подборками") +
    '</div><ol class="cx-timeline">' +
    flow
      .map((x, i) => '<li><span class="cx-dot">' + (i + 1) + "</span><h3>" + x[0] + "</h3><p>" + x[1] + "</p></li>")
      .join("") +
    "</ol></section>" +
    '<section class="cx-section cx-today"><div class="lp-head">' +
    head(
      "01 / Сегодня",
      "Каждое утро видно, кому звонить",
      '<p class="lp-section-lead">Экран «Сегодня» собирает задачи на день и просроченные, сигналы по подборкам, ближайшие оплаты туристов и скорые вылеты. Менеджер начинает день с конкретных дел, а не с поиска по переписке.</p>'
    ) +
    '</div><div class="cx-today-stage">' +
    browser(
      "/images/crm/crm-today-v2.webp",
      "Экран «Сегодня» в CRM TourBoard: задачи и сигналы по подборкам",
      1600,
      800
    ) +
    "</div></section>" +
    '<section class="cx-section cx-stages"><div class="cx-split-head"><div>' +
    head("02 / Этапы сделки", "Каждая поездка клиента — отдельная сделка") +
    "</div><p>Сделка ведётся от первого запроса до возвращения туриста, у неё есть ответственный менеджер. Сделки видны канбаном или таблицей, с фильтрами по менеджеру, этапу, датам вылета, направлению и источнику.</p></div>" +
    '<ol class="cx-pipeline" aria-label="Этапы сделки">' +
    stages
      .map(
        (x, i) =>
          "<li" +
          (i === 4 ? ' class="is-current"' : "") +
          '><span class="cx-pipe-num">' +
          String(i + 1).padStart(2, "0") +
          "</span><strong>" +
          x[0] +
          "</strong><small>" +
          x[1] +
          "</small></li>"
      )
      .join("") +
    "</ol>" +
    '<p class="cx-note">Часть этапов CRM ставит сама: по отправленной подборке, фактическим платежам и датам тура. Вернуть сделку назад можно только с причиной, а отказ фиксируется с причиной из вашего списка.</p></section>' +
    '<section class="cx-section cx-pay"><div class="cx-pay-copy">' +
    head(
      "03 / Оплаты",
      "Деньги по каждой сделке под контролем",
      "<p>Оплаты туриста и оплаты оператору, возвраты, план платежей с датами. CRM показывает, сколько турист заплатил, какой остаток, сколько ушло оператору и какая комиссия: ожидаемая и фактическая после закрытия расчёта.</p><p>Ошибочный платёж не удаляется, а аннулируется с причиной, поэтому история денег всегда честная.</p>"
    ) +
    '</div><div class="cx-pay-visual">' +
    browser(
      "/images/crm/crm-deal-payments.webp",
      "Карточка сделки с туром из подборки и оплатами в CRM TourBoard",
      1600,
      867
    ) +
    '<dl class="cx-money" aria-label="Пример расчёта по сделке">' +
    money.map((m) => '<div class="' + m[2] + '"><dt>' + m[0] + "</dt><dd>" + m[1] + "</dd></div>").join("") +
    "</dl></div></section>" +
    '<section class="cx-section"><div class="cx-reports"><div class="cx-reports-copy">' +
    head(
      "04 / Отчёты",
      "Руководитель видит, как работает агентство",
      "<p>Воронка сделок с конверсией между этапами, причины отказов, продажи и комиссия по менеджерам, источники заявок, направления, долги туристов и просроченные платежи. Любой отчёт выгружается в CSV.</p>"
    ) +
    '</div><div class="cx-reports-shot"><img src="/images/crm/crm-reports.webp" width="1600" height="722" alt="Отчёты CRM TourBoard: заявки, продажи, долги и комиссия" loading="lazy"></div></div></section>' +
    '<section class="cx-section cx-auto"><div class="cx-auto-copy">' +
    head(
      "05 / Автоматические задачи",
      "Напоминания, которые ставятся сами",
      "<p>CRM следит за подборками, оплатами и датами поездок и ставит задачу ответственному менеджеру. Одна и та же задача не создаётся дважды.</p>"
    ) +
    '</div><div class="cx-auto-table" role="table" aria-label="Автоматические задачи CRM"><div class="cx-auto-row cx-auto-headrow" role="row"><span role="columnheader">Когда</span><span aria-hidden="true"></span><span role="columnheader">Задача менеджеру</span></div>' +
    auto
      .map(
        (x) =>
          '<div class="cx-auto-row" role="row"><span role="cell">' +
          x[0] +
          '</span><span class="cx-auto-arrow" aria-hidden="true">→</span><span role="cell"><b>' +
          x[1] +
          "</b></span></div>"
      )
      .join("") +
    "</div></section>" +
    '<section class="fx-mini cx-mini">' +
    mini
      .map(
        (m, i) =>
          '<div><span class="fx-mini-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
          miniIcons[i] +
          "</svg></span><h3>" +
          m[0] +
          "</h3><p>" +
          m[1] +
          "</p></div>"
      )
      .join("") +
    "</section>" +
    '<section class="cx-section"><div class="cx-plans"><div><p class="lp-eyebrow">Тарифы</p><h2>CRM входит в тарифы «Команда» и «Агентство»</h2><p>В 7-дневном пробном периоде CRM доступна полностью. Если позже перейти на тариф без CRM, накопленные данные останутся доступны для просмотра.</p></div><a class="lp-button lp-button-outline" href="/tariffs">Сравнить тарифы →</a></div></section>' +
    '<section class="cx-section cx-faq"><h2>Частые вопросы о CRM</h2>' +
    crmFaq
      .map(
        (q, i) =>
          '<details class="cx-faq-item"' +
          (i === 0 ? " open" : "") +
          "><summary>" +
          q[0] +
          "</summary><p>" +
          q[1] +
          "</p></details>"
      )
      .join("") +
    '<p class="cx-faq-more">Подробно о работе CRM — в <a href="/start#crm">инструкции</a> и в <a href="/faq">ответах на частые вопросы</a>.</p></section>' +
    '<section class="lp-final"><p class="lp-eyebrow">Попробуйте CRM в деле</p><h2>Ведите клиентов от подборки <span class="lp-accent">до вылета</span></h2><p class="lp-section-lead">7 дней бесплатно на тарифе «Агентство», CRM включена.</p><div class="fx-final-actions"><a class="lp-button" href="/trial-request">Получить тестовый доступ</a></div></section>' +
    "</div>"
  );
}

function renderPublicSeoContent(path, options = {}) {
  switch (path) {
    case "/":
      return home(options.tariffs || []);
    case "/features":
      return features();
    case "/extension":
      return renderExtensionPage();
    case "/start":
      return start();
    case "/examples":
      return examples(options.examples);
    case "/faq":
      return faqPage(options.tariffs || []);
    case "/tariffs":
      return tariffs(options.tariffs || []);
    case "/offer":
      return offerPage();
    case CRM_PATH:
      return crmPage();
    default:
      return "";
  }
}
module.exports = { renderPublicSeoContent, getPublicStructuredData, CRM_PATH };
