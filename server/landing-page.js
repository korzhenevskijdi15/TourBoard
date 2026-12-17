"use strict";

// Главная страница tourboard.online — посадочная для рекламы и поиска.
// Разметка рендерится на сервере целиком (все тексты, ответы FAQ и обе вкладки «Было/С TourBoard»
// сразу есть в HTML), а public/site.js только оживляет переключатели, демо расширения,
// калькулятор и формы почты.

const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );

const TARIFF_FAMILIES = [
  { name: "Старт", who: "Для небольших агентств" },
  { name: "Команда", who: "Для растущих агентств" },
  { name: "Агентство", who: "Для крупных команд" }
];

const landingFaq = [
  [
    "Нужно ли что-то устанавливать?",
    "Только расширение для Google Chrome или Яндекс Браузера, чтобы добавлять туры с сайтов. Кабинет работает в браузере."
  ],
  [
    "С какими сайтами работает расширение?",
    "Tourvisor, Anex Tour, Coral Travel, Pegas Touristik, TUI, Островок, Алеан, Мультитур, Дельфин и другие."
  ],
  [
    "Можно ли поставить свой логотип и контакты?",
    "Да. В подборке будут ваш логотип, название компании, контакты, ссылки на мессенджеры и сайт."
  ],
  [
    "Как понять, что клиент открыл подборку?",
    "В кабинете видно, какие подборки клиенты открывали и куда нажимали. Звоните, пока клиент выбирает."
  ],
  ["Что входит в пробный период?", "7 дней на тарифе «Агентство»: подборки, аналитика и CRM полностью."],
  [
    "Можно ли работать командой?",
    "Да. Добавляйте сотрудников, настраивайте доступы и смотрите результаты каждого менеджера."
  ]
];

const pains = {
  before: [
    ["Скриншоты", "Десяток картинок в мессенджере", "Клиент путается в вариантах."],
    [
      "Тишина",
      "Непонятно, смотрел ли клиент",
      "Вы не знаете, когда звонить, и клиент уходит к тому, кто перезвонил первым."
    ],
    ["Таблицы", "Заявки в блокноте и Excel", "Оплаты, долги и вылеты приходится помнить самому."]
  ],
  after: [
    [
      "Одна ссылка",
      "Все варианты на одной странице",
      "Фото, цены, даты и ваши контакты. Клиенту удобно сравнивать, а не листать переписку."
    ],
    [
      "Видно интерес",
      "Вы знаете, что клиент открыл",
      "Просмотры и нажатия по каждой подборке. Звоните, пока клиент выбирает."
    ],
    [
      "Сделка сама",
      "Заявка уже в CRM",
      "Клиент нажал «Забронировать» — отель и даты в сделке, а у менеджера задача перезвонить."
    ]
  ]
};

const demoTours = [
  {
    hotel: "Orange County Kemer 5*",
    meta: "Турция, Кемер · 05.05.2027 · 7 ночей · UAI",
    price: 263806,
    photo: "/images/landing/orange-county-kemer.jpg"
  },
  {
    hotel: "Dobedan World Palace 5*",
    meta: "Турция, Кириш · 05.05.2027 · 6 ночей · UAI",
    price: 325664,
    photo: "/images/landing/dobedan-world-palace.jpg"
  },
  {
    hotel: "Doubletree By Hilton Antalya Kemer 5*",
    meta: "Турция, Кемер · 05.05.2027 · 7 ночей · UAI",
    price: 353605,
    photo: "/images/landing/doubletree-hilton-kemer.jpg"
  }
];

const compareRows = [
  ["Туры с сайтов операторов в один клик", true, false],
  ["Подборка с вашим логотипом и контактами", true, false],
  ["Видно, что клиент открыл подборку", true, false],
  ["Сделка создаётся из подборки сама", false, false],
  ["Оплаты, задачи и напоминания", false, true],
  ["Воронка и результаты менеджеров", false, true]
];

const money = (n) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(Number(n) || 0);
const plural = (n, one, few, many) => {
  const m10 = n % 10,
    m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};

// Сводка тарифов по линейкам: минимальная цена в месяц, лимиты пользователей, есть ли CRM.
function summarizeTariffs(tariffs = []) {
  const list = Array.isArray(tariffs) ? tariffs : [];
  return TARIFF_FAMILIES.map((family) => {
    const items = list.filter((t) =>
      String(t.name || "")
        .trim()
        .toLocaleLowerCase("ru")
        .startsWith(family.name.toLocaleLowerCase("ru"))
    );
    const prices = items.map((t) => Number(t.monthlyPrice) || 0).filter((x) => x > 0);
    const users = [...new Set(items.map((t) => Number(t.userLimit) || 0).filter((x) => x > 0))].sort((a, b) => a - b);
    return {
      ...family,
      minPrice: prices.length ? Math.min(...prices) : 0,
      users,
      crm: items.some((t) => t.crmEnabled === true)
    };
  }).filter((family) => family.minPrice > 0);
}

const emailForm = (id, extraClass = "") =>
  '<form class="lp-email-form ' +
  extraClass +
  '" data-trial-form novalidate><label class="lp-visually-hidden" for="' +
  id +
  '">Рабочая почта</label><input id="' +
  id +
  '" name="email" type="email" autocomplete="email" inputmode="email" maxlength="254" placeholder="Рабочая почта" required><button class="lp-button" type="submit">Получить доступ</button><div class="lp-form-message" role="status" aria-live="polite"></div><button class="lp-resend" type="button" hidden>Отправить ссылку повторно</button></form>';

const consent =
  '<p class="lp-consent">Нажимая кнопку, вы запрашиваете создание учётной записи TourBoard и подтверждаете ознакомление с <a href="/privacy">политикой обработки персональных данных</a> и <a href="/offer">условиями оферты</a>.</p>';

function hero() {
  const step = (n, label, body) =>
    '<li class="lp-flow-step"><span class="lp-flow-num">' +
    n +
    '</span><p class="lp-flow-label">' +
    label +
    "</p>" +
    body +
    "</li>";
  return (
    '<section class="lp-hero" id="form"><div class="lp-hero-copy">' +
    '<h1 class="lp-pill">Сервис подборок туров и CRM для турагентства</h1>' +
    '<p class="lp-hero-title">Отправьте подборку <span>Получите бронь</span></p>' +
    '<p class="lp-lead">Туры с сайтов операторов в одну красивую ссылку за пару минут. Вы видите, что клиент открыл и выбрал, а сделка сама появляется в CRM.</p>' +
    emailForm("lp-email-hero", "lp-email-form-hero") +
    '<p class="lp-form-note"><strong>7 дней бесплатно</strong> на тарифе «Агентство» с CRM. Пришлём ссылку для входа.</p>' +
    '<p class="lp-mobile-note">Подборки собираются в браузере на компьютере. Оставьте почту сейчас, а ссылку откроете на рабочем месте.</p>' +
    consent +
    "</div>" +
    '<ol class="lp-flow" aria-label="Как работает TourBoard: от тура до сделки">' +
    step(
      1,
      "На сайте туроператора",
      '<div class="lp-flow-tour"><img src="' +
        demoTours[0].photo +
        '" alt="" width="52" height="44"><span><strong>' +
        esc(demoTours[0].hotel) +
        "</strong>" +
        money(demoTours[0].price) +
        '&nbsp;₽</span></div><span class="lp-chip lp-chip-green">✓ В подборке</span>'
    ) +
    step(
      2,
      "Клиент получил ссылку",
      "<strong>Семейный отдых в Турции</strong><span>клиент выбрал Orange County</span>" +
        '<span class="lp-chip lp-chip-purple">Открыта 3 раза</span>'
    ) +
    step(
      3,
      "Сделка в CRM",
      "<strong>Новая сделка · Анна К.</strong><span>Задача: перезвонить в течение часа</span>" +
        '<span class="lp-chip lp-chip-amber">Хочет забронировать</span>'
    ) +
    "</ol>" +
    '<ul class="lp-bullets">' +
    [
      "Туры с сайтов туроператоров в один клик",
      "Подборка в стиле вашего агентства",
      "CRM сама заводит сделку и ставит задачи"
    ]
      .map((x) => '<li><span aria-hidden="true">✓</span>' + esc(x) + "</li>")
      .join("") +
    "</ul></section>"
  );
}

function painCards(list, mode, hidden) {
  return (
    '<div class="lp-pains" data-pains="' +
    mode +
    '"' +
    (hidden ? " hidden" : "") +
    ">" +
    list
      .map(
        ([tag, title, text]) =>
          '<article class="lp-pain lp-pain-' +
          mode +
          '"><span class="lp-pain-tag">' +
          esc(tag) +
          "</span><h3>" +
          esc(title) +
          "</h3><p>" +
          esc(text) +
          "</p></article>"
      )
      .join("") +
    "</div>"
  );
}

function painsSection() {
  return (
    '<section class="lp-section" aria-labelledby="lp-pains-title"><div class="lp-head"><h2 id="lp-pains-title">Хватит продавать туры <span class="lp-accent">скриншотами</span></h2>' +
    '<div class="lp-segmented" role="group" aria-label="Сравнение"><button type="button" data-pains-mode="before" aria-pressed="true">Было</button><button type="button" data-pains-mode="after" aria-pressed="false">С TourBoard</button></div></div>' +
    painCards(pains.before, "before", false) +
    painCards(pains.after, "after", true) +
    "</section>"
  );
}

function demoSection() {
  const tours = demoTours
    .map(
      (t, i) =>
        '<div class="lp-tour"><img class="lp-tour-photo" src="' +
        t.photo +
        '" alt="' +
        esc(t.hotel) +
        '" width="88" height="66" loading="lazy"><div class="lp-tour-info"><strong>' +
        esc(t.hotel) +
        "</strong><span>" +
        esc(t.meta) +
        '</span></div><div class="lp-tour-side"><strong>' +
        money(t.price) +
        ' ₽</strong><button type="button" class="lp-add" data-tour="' +
        i +
        '" data-hotel="' +
        esc(t.hotel) +
        '" data-price="' +
        t.price +
        '" aria-pressed="' +
        (i === 0) +
        '">' +
        (i === 0 ? "✓ В подборке" : "+ В подборку") +
        "</button></div></div>"
    )
    .join("");
  const steps = [
    ["Оставьте почту", "Пришлём ссылку, вы создадите пароль и сразу попадёте в кабинет."],
    ["Установите расширение", "Для Google Chrome или Яндекс Браузера. Кнопка появится на сайтах туроператоров."],
    ["Отправьте первую подборку", "Нажмите «Сохранить» в окне расширения и отправьте клиенту ссылку."]
  ];
  return (
    '<section class="lp-section" id="start" aria-labelledby="lp-demo-title"><div class="lp-head"><p class="lp-eyebrow">Расширение для браузера</p>' +
    '<h2 id="lp-demo-title">Подборка туров с сайтов туроператоров <span class="lp-accent">в один клик</span></h2>' +
    '<p class="lp-section-lead">Кнопка «+ В подборку» появляется рядом с ценой прямо на сайте туроператора. Попробуйте нажать:</p></div>' +
    '<div class="lp-demo"><div class="lp-browser">' +
    tours +
    "</div>" +
    '<div class="lp-popup" aria-label="Окно расширения TourBoard"><div class="lp-popup-head"><img src="/logo/tourboard-logo.png" alt="TourBoard" width="106" height="24" loading="lazy"><span>Предложения для подборки</span></div><div class="lp-popup-body"><span class="lp-popup-label">Название подборки</span><span class="lp-popup-field">Семейный отдых в Турции</span><span class="lp-popup-count" data-picked-count>1 объект в подборке · сортировка по цене</span><div class="lp-popup-list" data-picked-list><div class="lp-picked"><strong>' +
    esc(demoTours[0].hotel) +
    "</strong><span>" +
    money(demoTours[0].price) +
    ' ₽</span></div></div><span class="lp-popup-save">Сохранить</span></div></div></div>' +
    '<ol class="lp-steps">' +
    steps
      .map(
        ([t, d], i) =>
          '<li><span class="lp-step-num">' +
          (i + 1) +
          "</span><span><strong>" +
          esc(t) +
          "</strong>" +
          esc(d) +
          "</span></li>"
      )
      .join("") +
    "</ol>" +
    '<p class="lp-center"><a class="lp-button" href="#form">Получить доступ</a></p></section>'
  );
}

function compareSection() {
  const mark = (on) =>
    on ? '<span class="lp-yes" aria-label="есть">✓</span>' : '<span class="lp-no" aria-label="нет">—</span>';
  return (
    '<section class="lp-section" id="crm" aria-labelledby="lp-crm-title"><div class="lp-head"><p class="lp-eyebrow">Подборки + CRM</p>' +
    '<h2 id="lp-crm-title">Подборки туров и CRM <span class="lp-accent">в одной подписке</span></h2>' +
    '<p class="lp-section-lead">Обычно подборки делают в одном сервисе, а заявки ведут в другом и переносят руками. В TourBoard это один кабинет: подборки и <a href="/crm-dlya-turagentstva">CRM для турагентства</a>.</p></div>' +
    '<div class="lp-table-wrap"><table class="lp-compare"><thead><tr><th scope="col"><span class="lp-visually-hidden">Возможность</span></th><th scope="col">Сервис подборок</th><th scope="col">Отдельная CRM</th><th scope="col" class="lp-compare-us"><span>TourBoard</span></th></tr></thead><tbody>' +
    compareRows
      .map(
        ([t, a, b]) =>
          '<tr><th scope="row">' +
          esc(t) +
          "</th><td>" +
          mark(a) +
          "</td><td>" +
          mark(b) +
          '</td><td class="lp-compare-us">' +
          mark(true) +
          "</td></tr>"
      )
      .join("") +
    "</tbody></table></div>" +
    '<p class="lp-small lp-center">CRM входит в тарифы «Команда» и «Агентство». Подробно — на странице <a href="/crm-dlya-turagentstva">CRM для турагентства</a>.</p></section>'
  );
}

function calculatorSection(minPrice) {
  const counts = [10, 25, 50, 100];
  const hours = (n) => Math.round((n * 15 * 4.3) / 60);
  return (
    '<section class="lp-section" aria-labelledby="lp-calc-title"><div class="lp-calc"><h2 id="lp-calc-title">Сколько подборок вы отправляете в неделю?</h2>' +
    '<div class="lp-calc-options" role="group" aria-label="Подборок в неделю">' +
    counts
      .map((n) => '<button type="button" data-calc="' + n + '" aria-pressed="' + (n === 25) + '">' + n + "</button>")
      .join("") +
    '</div><p class="lp-calc-label">Вы освободите в месяц</p><p class="lp-calc-hours"><span data-calc-hours>' +
    hours(25) +
    "</span> ч</p>" +
    (minPrice
      ? '<p class="lp-calc-price">А тариф стоит от ' + money(minPrice) + " ₽ в месяц: меньше одной комиссии с тура.</p>"
      : '<p class="lp-calc-price">Это время на звонки клиентам, которые уже открыли подборку.</p>') +
    '<p class="lp-small">Считаем так: вручную подборка занимает около 20 минут, в TourBoard около 5.</p></div></section>'
  );
}

function tariffsSection(families) {
  if (!families.length)
    return (
      '<section class="lp-section" id="tariffs" aria-labelledby="lp-price-title"><div class="lp-head"><h2 id="lp-price-title">Тарифы <span class="lp-accent">без звонка менеджеру</span></h2>' +
      '<p class="lp-section-lead">Первые 7 дней — бесплатно на «Агентстве» со всеми функциями. Цены и лимиты — на <a href="/tariffs">странице тарифов</a>.</p></div></section>'
    );
  const firstCrm = families.find((f) => f.crm);
  return (
    '<section class="lp-section" id="tariffs" aria-labelledby="lp-price-title"><div class="lp-head"><h2 id="lp-price-title">Тарифы <span class="lp-accent">без звонка менеджеру</span></h2>' +
    '<p class="lp-section-lead">Первые 7 дней — бесплатно на «Агентстве» со всеми функциями. Потом выберите тариф под размер команды.</p></div>' +
    '<div class="lp-plans">' +
    families
      .map((f) => {
        const top = f === firstCrm;
        const users = f.users.length
          ? "До " +
            f.users.join(" или ") +
            " " +
            plural(f.users[f.users.length - 1], "пользователя", "пользователей", "пользователей")
          : "";
        return (
          '<article class="lp-plan' +
          (top ? " lp-plan-top" : "") +
          '"><div class="lp-plan-top-row"><h3>' +
          esc(f.name) +
          "</h3>" +
          (top ? '<span class="lp-plan-badge">CRM с этого тарифа</span>' : "") +
          '</div><span class="lp-plan-who">' +
          esc(f.who) +
          '</span><span class="lp-plan-price">от <strong>' +
          money(f.minPrice) +
          "</strong> ₽/мес</span>" +
          (users ? '<span class="lp-plan-users">' + users + "</span>" : "") +
          '<span class="lp-plan-crm">' +
          (f.crm ? "Подборки, аналитика и CRM" : "Подборки и аналитика, без CRM") +
          '</span><a class="lp-button ' +
          (top ? "" : "lp-button-outline") +
          '" href="#form">Попробовать 7 дней</a></article>'
        );
      })
      .join("") +
    '</div><p class="lp-small lp-center">Все периоды оплаты и лимиты — на <a href="/tariffs">странице тарифов</a>.</p></section>'
  );
}

function faqSection() {
  return (
    '<section class="lp-section lp-faq-section" id="faq" aria-labelledby="lp-faq-title"><div class="lp-head"><h2 id="lp-faq-title">Частые вопросы о TourBoard</h2>' +
    '<p class="lp-section-lead">Всё про функции — на странице <a href="/features">Возможности</a>, цены — в <a href="/tariffs">Тарифах</a>, остальные ответы — в <a href="/faq">FAQ</a>.</p></div><div class="lp-faq">' +
    landingFaq
      .map(
        ([q, a], i) =>
          '<details class="lp-faq-item"' +
          (i === 0 ? " open" : "") +
          "><summary>" +
          esc(q) +
          "</summary><p>" +
          esc(a) +
          "</p></details>"
      )
      .join("") +
    "</div></section>"
  );
}

function finalCta() {
  return (
    '<section class="lp-final" aria-labelledby="lp-final-title"><div class="lp-head"><h2 id="lp-final-title">7 дней бесплатно. <span class="lp-accent">Первая подборка — сегодня.</span></h2>' +
    '<p class="lp-section-lead">Оставьте почту — отправим ссылку для создания пароля и входа в личный кабинет.</p></div><div class="lp-final-form">' +
    emailForm("lp-email-final") +
    consent +
    "</div></section>"
  );
}

function renderLanding(tariffs = []) {
  const families = summarizeTariffs(tariffs);
  const minPrice = families.length ? Math.min(...families.map((f) => f.minPrice)) : 0;
  return (
    '<div class="lp">' +
    hero() +
    painsSection() +
    demoSection() +
    compareSection() +
    calculatorSection(minPrice) +
    tariffsSection(families) +
    faqSection() +
    finalCta() +
    "</div>"
  );
}

module.exports = { renderLanding, landingFaq, summarizeTariffs };
