"use strict";

// The only client-facing collections intentionally published in the public examples gallery.
// Do not derive index permission from account, title, template or arbitrary URL parameters.
const PUBLIC_EXAMPLES = [
  [
    "Отдых с лечением в Крыму",
    "Подборка для тех, кто рассматривает отдых с оздоровлением.",
    "https://tourboard.online/c/4646d7b8bbc3",
    "/images/examples-podbor/crimea/zolotoy-bereg.webp",
    "Универсальный",
    "Крым"
  ],
  [
    "Семейный отдых в Турции",
    "Подборка предложений для семейного путешествия.",
    "https://tourboard.online/c/51d789376e90",
    "/images/examples-podbor/turkey/orange-county.webp",
    "Современный",
    "Турция"
  ],
  [
    "Премиум-отдых на Сейшельских островах",
    "Подборка для клиентов, выбирающих премиальный отдых.",
    "https://tourboard.online/c/b70a69e4a919",
    "/images/examples-podbor/seychelles/raffles-praslin.webp",
    "Премиум",
    "Сейшелы"
  ],
  [
    "Навстречу океану: Мальдивы",
    "Романтическое путешествие для двоих среди тропических островов и бирюзового океана.",
    "https://tourboard.online/c/763df570292d",
    "/images/examples-podbor/Maldives/nova.webp",
    "Морской бриз",
    "Мальдивы"
  ],
  [
    "Деловая поездка в Москву",
    "Подборка вариантов размещения для комфортной деловой поездки.",
    "https://tourboard.online/c/e1ae83d8d28a",
    "/images/examples-podbor/moskov/kamergerskiy.webp",
    "Строгий",
    "Москва"
  ],
  [
    "Франция в деталях: очарование Иль-де-Франс",
    "Подборка для знакомства с атмосферой и достопримечательностями региона Иль-де-Франс.",
    "https://tourboard.online/c/82da065b25dc",
    "/images/examples-podbor/france/regence.webp",
    "Журнал",
    "Франция"
  ],
  [
    "Зимовка под солнцем Вьетнама",
    "Подборка отелей для продолжительного отдыха на тропическом острове Фукуок.",
    "https://tourboard.online/c/e1e0605ad52a",
    "/images/examples-podbor/vietnam/palmy-phu-quoc-resort-spa.webp",
    "Маршрут",
    "Вьетнам"
  ],
  [
    "Отдых на Средиземном море",
    "Подборка курортных отелей в Испании, Тунисе и на Кипре.",
    "https://tourboard.online/c/0bafc5ef18c2",
    "/images/examples-podbor/mediterranean/4r-salou-park-resort.webp",
    "Атлас",
    "Средиземноморье"
  ]
];

function publicExampleForId(id) {
  return PUBLIC_EXAMPLES.find((entry) => entry[2] === "https://tourboard.online/c/" + id) || null;
}

// Shared by sitemap and the gallery; manual deletion is still permitted.
function existingPublicExamples(collections) {
  return PUBLIC_EXAMPLES.filter((entry) => {
    const id = entry[2].split("/").pop();
    return Object.hasOwn(collections || {}, id) && !!collections[id];
  });
}
module.exports = { PUBLIC_EXAMPLES, publicExampleForId, existingPublicExamples };
