"use strict";
// Случаи для run-parsers.js. Поля:
//   name     — название (по нему можно запускать выборочно)
//   url      — настоящий адрес страницы: по нему выбираются content-скрипты из manifest.json
//   fixture  — файл из extension-tests/fixtures, который отдаётся вместо сайта
//   buttons  — сколько кнопок «+ В подборку» должно появиться (необязательно)
//   offers   — какие кнопки нажать ({button: номер с 0}) и какие поля ждать в предложении
//   stored   — предложения, которые уже лежат в подборке до открытия страницы
//   inCollection — номера кнопок (с 0), которые должны быть «✓ В подборке» без нажатия
//   saved    — сколько предложений должно оказаться в подборке (по умолчанию — сколько нажатий;
//              нажатие с expect: null — ожидаемый сбой)
//   reports  — какие отчёты о сбоях парсер должен отправить (по умолчанию — никаких)
//   before   — необязательная функция (page) => {...}, выполняется после подключения скриптов
//   after    — необязательная функция (page) => [ошибки], выполняется в конце случая
//   only     — папка расширения, для которой этот случай: "extension" или "extension-new"
module.exports = [
  {
    name: "delfin: hotel dates updated without reload",
    url: "https://www.delfin-tour.ru/hotels/516.html?date=27.12.2026&nights%5B0%5D=3&adults=2",
    fixture: "delfin-hotel.html",
    buttons: 1,
    before: async (page) => {
      await page.evaluate(() => {
        history.replaceState(null, "", "?date=05.07.2027&nights%5B0%5D=10&adults=2");
      });
    },
    offers: [{ expect: { date: "05.07.2027", nights: "10", endDate: "15.07.2027" } }]
  },
  {
    name: "delfin: search row dates override URL and distinguish equal prices",
    url: "https://delfin-tour.ru/search/?date=27.12.2026&nights=3&adults=2",
    fixture: "delfin-search.html",
    buttons: 3,
    before: async (page) => {
      await page.evaluate(() => {
        const first = document.querySelector(".offers__row");
        const second = first.nextElementSibling;
        const third = first.cloneNode(true);
        third.querySelector(".tsp-add-button").remove();
        third.querySelector("[data-tsp-bound]").removeAttribute("data-tsp-bound");
        first.parentElement.append(third);
        [first, second, third].forEach((row, i) => {
          const stay = document.createElement("div");
          stay.className = "offers__col_date";
          stay.textContent = ["05.07.2027 1 ночь", "06.07.2027 2 ночи", "07.07.2027 10 ночей"][i];
          row.prepend(stay);
        });
      });
      await page.waitForFunction(() => document.querySelectorAll(".tsp-add-button").length === 3);
    },
    offers: [
      { expect: { date: "05.07.2027", nights: "1", endDate: "06.07.2027", price: "96 450" } },
      { expect: { date: "06.07.2027", nights: "2", endDate: "08.07.2027" } },
      { expect: { date: "07.07.2027", nights: "10", endDate: "17.07.2027", price: "96 450" } }
    ]
  },
  {
    name: "ostrovok: страница отеля, два тарифа",
    url: "https://ostrovok.ru/hotel/russia/sochi/mid123/morskaya_zvezda/?dates=20.06.2027-27.06.2027&guests=2and5",
    fixture: "ostrovok-hotel.html",
    buttons: 2,
    offers: [
      {
        button: 0,
        expect: {
          source: "Островок!",
          hotel: "Отель Морская Звезда",
          location: "Россия, Сочи, Курортный проспект, 75",
          description: "Отель на первой линии с собственным пляжем и бассейном.",
          date: "20.06.2027",
          endDate: "27.06.2027",
          nights: "7",
          adults: "2",
          children: "1",
          childAges: ["5 лет"],
          room: "Стандартный двухместный номер",
          meal: "Завтрак включён",
          cancellation: "Бесплатная отмена до 18 июня",
          price: "84 700",
          currency: "RUB",
          image: "https://cdn.ostrovok.ru/t/1024x768/content/star/main.jpg"
        }
      },
      {
        button: 1,
        expect: { meal: "Без питания", cancellation: "Невозвратный тариф", price: "71 200", currency: "RUB" }
      }
    ]
  },
  {
    name: "anextour: страница отеля с перелётом",
    url: "https://anextour.ru/hotels/turkey/delphin-imperial?ADULT=2&CHILD=1&AGES=7",
    fixture: "anextour-hotel.html",
    buttons: 2,
    offers: [
      {
        button: 0,
        expect: {
          source: "Anex Tour",
          hotel: "Delphin Imperial",
          location: "Lara, Antalya, Турция",
          description: "Отель расположен на песчаном пляже Лары, в 15 км от аэропорта Анталии.",
          adults: "2",
          children: "1",
          childAges: ["7 лет"],
          date: "15.06.2027",
          endDate: "22.06.2027",
          nights: "7",
          room: "Standard Room Land View",
          meal: "Ultra All Inclusive",
          tariff: "Charter",
          price: "245 300",
          currency: "RUB",
          departureCity: "Москва",
          flightIncluded: "yes",
          image: "https://files.anextour.ru/hotel/hotels/123/main.jpg"
        }
      },
      { button: 1, expect: { room: "Family Room", nights: "10", endDate: "25.06.2027", price: "398 900", tariff: "" } }
    ]
  },
  {
    name: "anextour agent: выдача поиска в кабинете agent.anextour.ru",
    url: "https://agent.anextour.ru/search/tour?ADULT=2&CHECKIN_BEG=20270513&CHECKIN_END=20270520&CHILD=1&CURRENCY=1&NIGHTMAX=7&NIGHTMIN=7&STATEINC=3&AGES=5&TOWNFROM=moskva",
    fixture: "anextour-agent-search.html",
    buttons: 3,
    offers: [
      {
        button: 0,
        expect: {
          source: "Anex Tour",
          hotel: "Ares City Hotel 3*",
          location: "Кемер Центр, Турция",
          adults: "2",
          children: "1",
          childAges: ["5 лет"],
          date: "13.05.2027",
          endDate: "20.05.2027",
          nights: "7",
          room: "Standard Room",
          meal: "AI",
          tariff: "ANEX Light",
          price: "106 706",
          currency: "RUB",
          departureCity: "Москва",
          flightIncluded: "yes",
          image: ""
        }
      },
      { button: 1, expect: { date: "14.05.2027", endDate: "21.05.2027", price: "106 706" } },
      {
        button: 2,
        expect: {
          hotel: "Rixos Tersane Istanbul 5*",
          location: "Istanbul, Турция",
          room: "One Bedroom Duplex Terrace Suite With Sea View - Complimentary Butler Service",
          meal: "Free breakfast",
          tariff: "",
          price: "2 826 059"
        }
      }
    ]
  },
  {
    name: "coral: страница отеля, номера с перелётом",
    url: "https://www.coral.ru/hotels/turkey/rixos-sungate/",
    fixture: "coral-hotel.html",
    buttons: 2,
    offers: [
      {
        button: 0,
        expect: {
          source: "Coral Travel",
          hotel: "Rixos Sungate",
          location: "Кемер",
          description: "Rixos Sungate — отель в Бельдиби с аквапарком и собственным пляжем.",
          adults: "2",
          children: "1",
          childAges: ["4 года"],
          date: "12.06.2027",
          endDate: "19.06.2027",
          nights: "7",
          departureCity: "Санкт-Петербург",
          flightIncluded: "yes",
          room: "Deluxe Room Sea View",
          meal: "Ультра всё включено",
          tariff: "Раннее бронирование",
          price: "512 400",
          currency: "RUB",
          image: "https://cdn.coral.ru/content/hotels/rixos-sungate/main.jpg"
        }
      },
      { button: 1, expect: { room: "Family Suite", tariff: "", price: "689 000" } }
    ]
  },
  {
    name: "pegast: результаты поиска",
    url: "https://pegast.ru/search/tours?from=kazan",
    fixture: "pegast-search.html",
    buttons: 2,
    offers: [
      {
        button: 0,
        expect: {
          source: "Pegas Touristik",
          hotel: "Alva Donna Exclusive Hotel",
          location: "Турция, Белек",
          adults: "2",
          children: "1",
          childAges: ["10 лет"],
          date: "05.07.2027",
          endDate: "15.07.2027",
          nights: "10",
          departureCity: "Казань",
          flightIncluded: "yes",
          room: "Superior Corridor",
          meal: "Ультра все включено",
          price: "356 800",
          currency: "RUB",
          image: "https://pegast.ru/media/hotels/alva-donna.jpg"
        }
      },
      {
        button: 1,
        expect: {
          hotel: "Sherwood Breezes",
          room: "Standard Room",
          meal: "Всё включено",
          nights: "10",
          price: "249 100",
          image: ""
        }
      }
    ]
  },
  {
    name: "tuionline: результаты поиска",
    url: "https://www.tuionline.ru/search/?s_adults=2&s_children=1&date_from=10.08.2027",
    fixture: "tuionline-search.html",
    buttons: 2,
    offers: [
      {
        button: 0,
        expect: {
          source: "TUI Online",
          hotel: "Kaya Palazzo Golf Resort",
          location: "Турция, Белек",
          description: "Гольф-курорт с собственным пляжем и спа-центром.",
          adults: "2",
          children: "1",
          childAges: ["6 лет"],
          date: "14.08.2027",
          endDate: "21.08.2027",
          nights: "7",
          departureCity: "Москва",
          flightIncluded: "yes",
          room: "Deluxe Room",
          meal: "UAI",
          tariff: "",
          price: "431 500",
          currency: "RUB",
          image: "https://tuionline.ru/hotels/kaya-palazzo.jpg"
        }
      },
      {
        button: 1,
        expect: {
          date: "16.08.2027",
          endDate: "25.08.2027",
          nights: "9",
          room: "Family Room",
          tariff: "Раннее бронирование",
          price: "567 200"
        }
      }
    ]
  },
  {
    name: "tourvisor: туры с перелётом, переход через Новый год",
    url: "https://tourvisor.ru/search?s_j_date_from=28.12.2026",
    fixture: "tourvisor-search.html",
    buttons: 1,
    offers: [
      {
        expect: {
          source: "Турвизор",
          hotel: "Titanic Beach Lara",
          location: "Турция, Анталья",
          description: "Отель в форме лайнера на пляже Лара.",
          adults: "2",
          children: "2",
          childAges: ["3 года", "11 лет"],
          date: "28.12.2026",
          endDate: "04.01.2027",
          nights: "7",
          departureCity: "Екатеринбург",
          flightIncluded: "yes",
          operator: "Anex Tour",
          room: "Standard Room",
          meal: "UAI",
          price: "612 000",
          currency: "RUB",
          image: "https://static.tourvisor.ru/hotel_pics/main400/12/titanic.jpg"
        }
      }
    ]
  },
  {
    name: "tourvisor pro: кабинет агента pro.tourvisor.ru, туры с перелётом",
    url: "https://pro.tourvisor.ru/search",
    fixture: "tourvisor-pro-search.html",
    buttons: 2,
    offers: [
      {
        button: 1,
        expect: {
          source: "Турвизор",
          hotel: "New Badawia Sharm Resort 3*",
          location: "Хадаба, Шарм-эль-Шейх",
          adults: "2",
          children: "1",
          date: "17.01.2027",
          endDate: "24.01.2027",
          nights: "7",
          departureCity: "Сочи",
          flightIncluded: "yes",
          operator: "Lets Fly",
          room: "standard",
          meal: "HB - Завтрак, Ужин",
          price: "142 991",
          currency: "RUB",
          image: "https://static.tourvisor.ru/hotel_pics/main400/169.jpg"
        }
      }
    ]
  },
  {
    name: "tourvisor: поиск отелей без перелёта",
    url: "https://tourvisor.ru/poisk-otelej?s_adults=2",
    fixture: "tourvisor-hotels.html",
    buttons: 1,
    offers: [
      {
        expect: {
          hotel: "Гранд Отель Родина",
          location: "Россия, Сочи",
          adults: "2",
          children: "",
          childAges: [],
          date: "10.05.2027",
          nights: "5",
          departureCity: "",
          flightIncluded: "no",
          room: "Делюкс",
          meal: "Завтрак",
          price: "215 000",
          currency: "RUB",
          image: "https://static.tourvisor.ru/hotel_pics/main400/77/rodina.jpg"
        }
      }
    ]
  },
  {
    name: "delfin: результаты поиска",
    url: "https://delfin-tour.ru/search/?date=20.06.2027&nights=7&adults=2&kids%5B0%5D=6",
    fixture: "delfin-search.html",
    buttons: 2,
    offers: [
      {
        button: 0,
        expect: {
          source: "Дельфин",
          hotel: "Семейный курорт АкваЛоо",
          location: "Краснодарский край, Сочи, Лоо, ул. Разина, 1",
          date: "20.06.2027",
          nights: "7",
          adults: "2",
          children: "1",
          childAges: ["6 лет"],
          tariff: "Базовый",
          room: "Стандарт 2-местный",
          meal: "Завтрак",
          cancellation: "Условия отмены: бесплатно за 3 дня до заезда",
          price: "96 450",
          currency: "RUB",
          image: "https://delfin-tour.ru/images/hotels/aquaLoo.jpg"
        }
      },
      {
        button: 1,
        expect: {
          tariff: "Всё включено",
          room: "Семейный 4-местный",
          meal: "Полный пансион",
          cancellation: "",
          price: "141 300"
        }
      }
    ]
  },
  {
    name: "delfin: страница отеля",
    url: "https://www.delfin-tour.ru/hotels/anapa/rus?date=01.07.2027&nights=10&adults=2",
    fixture: "delfin-hotel.html",
    buttons: 1,
    offers: [
      {
        expect: {
          source: "Дельфин",
          hotel: "Санаторий Русь",
          location: "Россия, Краснодарский край, Анапа",
          description:
            "Санаторий расположен в курортной зоне Анапы, в 50 метрах от песчаного пляжа. На территории парк, бассейн и лечебный корпус.",
          date: "01.07.2027",
          nights: "10",
          adults: "2",
          children: "",
          childAges: [],
          tariff: "Санаторно-курортный",
          room: "Стандарт 2-местный",
          meal: "Трёхразовое",
          price: "118 900",
          currency: "RUB",
          image: "https://delfin-tour.ru/images/hotels/rus/1.jpg"
        }
      }
    ]
  },
  {
    name: "alean: кабинет агента, новая вёрстка цены (декабрь 2026)",
    url: "https://www.alean.ru/agency/hotels/rossiya/respublika_krym/evpatoriya_gorodskoy_okrug/evpatoriya/zolotoy_bereg_sanatoriy/",
    fixture: "alean-agency-hotel.html",
    buttons: 1,
    offers: [
      {
        expect: {
          source: "Алеан",
          hotel: "«Золотой берег» санаторий",
          location: "Россия, Республика Крым, г. Евпатория, ул. Маяковского, д. 2",
          price: "242 280",
          currency: "RUB",
          date: "01.08.2027",
          endDate: "13.08.2027",
          nights: "12",
          adults: "2",
          children: "1",
          childAges: ["10 лет"],
          room: "Улучшенный 2-местный 1-комнатный (без балкона)",
          meal: "Завтрак + Обед + Ужин / Лечение",
          image:
            "https://uploads2.stells.info/4As_RH89cRtMjmAi1tTzk-BU85s=/952x600/jpg/b/b2/bb2746d71ef5c264688450f14ab7b29a.jpg"
        }
      }
    ]
  },
  {
    name: "alean: тур с перелётом",
    url: "https://www.alean.ru/hotels/gamma/?adults=2",
    fixture: "alean-hotel.html",
    buttons: 1,
    offers: [
      {
        expect: {
          source: "Алеан",
          hotel: "Гамма Отель 4*",
          location: "Калининградская область, Зеленоградск",
          description: "Отель в пяти минутах от моря и променада.",
          date: "08.07.2027",
          nights: "7",
          adults: "2",
          children: "1",
          childAges: ["8 лет"],
          room: "Стандарт двухместный",
          meal: "Завтрак, Перелёт",
          price: "142 300",
          currency: "RUB",
          image: "https://alean.ru/upload/hotels/gamma/1.jpg",
          flightIncluded: "yes",
          flight: {
            sectors: [
              {
                segments: [
                  {
                    departureTime: "09:15",
                    departureCity: "Москва",
                    departureAirport: "Шереметьево",
                    departureDate: "08.07.2027",
                    arrivalTime: "10:45",
                    arrivalCity: "Калининград",
                    arrivalAirport: "Храброво",
                    arrivalDate: "08.07.2027",
                    flightNumber: "SU 1006"
                  }
                ]
              },
              {
                segments: [
                  {
                    departureTime: "18:30",
                    departureCity: "Калининград",
                    departureAirport: "Храброво",
                    departureDate: "15.07.2027",
                    arrivalTime: "20:05",
                    arrivalCity: "Москва",
                    arrivalAirport: "Шереметьево",
                    arrivalDate: "15.07.2027",
                    flightNumber: "SU 1007"
                  }
                ]
              }
            ]
          }
        }
      }
    ]
  },
  {
    name: "bagtravels: санаторий",
    url: "https://bagtravels.ru/hotel/belokurikha?adults=2",
    fixture: "bagtravels-hotel.html",
    buttons: 2,
    offers: [
      {
        expect: {
          source: "Рюкзак путешествий",
          hotel: "Санаторий «Белокуриха»",
          location: "Алтайский край, Белокуриха, ул. Славского, 39",
          description: "Санаторий расположен у подножия гор, рядом с источниками радоновых вод.",
          date: "12.09.2027",
          endDate: "22.09.2027",
          nights: "10",
          adults: "2",
          children: "1",
          childAges: ["9 лет"],
          room: "Стандарт двухместный",
          tariff: "Санаторно-курортная путёвка, 3-х разовое питание",
          meal: "3-х разовое питание",
          price: "88 400",
          currency: "RUB",
          image: "https://bagtravels.ru/upload/hotels/belokurikha/1.jpg"
        }
      },
      { button: 1, expect: { room: "Люкс", meal: "Трёхразовое питание", price: "131 200" } }
    ]
  },
  {
    name: "multitour: страница отеля",
    url: "https://www.multitour.ru/hotels/yalta-inturist/?dates%5B%5D=14.06.2027&days%5B%5D=7&adult=2&ages%5B%5D=5",
    fixture: "multitour-hotel.html",
    buttons: 1,
    offers: [
      {
        expect: {
          source: "Мультитур",
          hotel: "Ялта-Интурист",
          description: "Крупный курортный комплекс на берегу Чёрного моря с собственным пляжем.",
          date: "14.06.2027",
          nights: "7",
          adults: "2",
          children: "1",
          childAges: ["5 лет"],
          room: "Стандарт с видом на море",
          tariff: "Раннее бронирование",
          meal: "Завтрак",
          price: "156 700",
          currency: "RUB",
          image: "https://www.multitour.ru/files/imgs/hotel_15/1.jpg"
        }
      }
    ]
  },
  {
    name: "ostrovok: уже добавленный тариф после перезагрузки — «✓ В подборке»",
    url: "https://ostrovok.ru/hotel/russia/sochi/mid123/morskaya_zvezda/?dates=20.06.2027-27.06.2027&guests=2and5",
    fixture: "ostrovok-hotel.html",
    buttons: 2,
    stored: [
      {
        hotel: "Отель Морская Звезда",
        price: "71 200",
        fingerprint: [
          "ostrovok",
          "https://ostrovok.ru/hotel/russia/sochi/mid123/morskaya_zvezda/?dates=20.06.2027-27.06.2027&guests=2and5",
          "Отель Морская Звезда",
          "20.06.2027",
          "27.06.2027",
          "Стандартный двухместный номер",
          "Без питания",
          "",
          "71 200 ₽",
          1
        ].join("|")
      }
    ],
    inCollection: [1],
    saved: 1
  },
  {
    name: "pegast agency: выдача поиска в кабинете agency.pegast.ru",
    url: "https://agency.pegast.ru/PackageSearch?search=test",
    fixture: "pegast-agency-search.html",
    buttons: 3,
    offers: [
      {
        button: 0,
        expect: {
          source: "Pegas Touristik",
          hotel: "Kemer Star Hotel 3*",
          location: "Кемер Центр, Кемер, Анталья, Турция",
          adults: "2",
          children: "1",
          childAges: ["4 года"],
          date: "08.05.2027",
          endDate: "14.05.2027",
          nights: "6",
          room: "Стандартный номер",
          meal: "BB",
          tariff: "Promo Price",
          price: "102 245",
          currency: "RUB",
          departureCity: "Москва",
          flightIncluded: "yes",
          offerText: /Размещение: DBL\+CH · Трансфер: Групповой трансфер$/
        }
      },
      { button: 1, expect: { date: "07.05.2027", endDate: "14.05.2027", nights: "7", price: "104 694" } },
      { button: 2, expect: { hotel: "Kemer Paradise 3*", meal: "HB", price: "106 741" } }
    ]
  },
  {
    name: "pegast agency: двое детей — возраст каждого",
    url: "https://agency.pegast.ru/PackageSearch?search=test",
    fixture: "pegast-agency-search.html",
    // На сайте при двух детях подпись меняется на «Возраста детей» и появляется второе поле возраста.
    before: (page) =>
      page.evaluate(() => {
        const items = [...document.querySelectorAll(".single-select__selected-item")];
        const children = document.querySelector(".package-search-accommodation__children");
        items.find(
          (el) => el.closest(".package-search-accommodation__control") && el.textContent.trim() === "1"
        ).textContent = "2";
        children.closest(".package-search-accommodation__control").querySelector(".control-header span").textContent =
          "Возраста детей";
        const second = children.firstElementChild.cloneNode(true);
        second.querySelector(".single-select__selected-item").textContent = "7";
        children.appendChild(second);
      }),
    buttons: 3,
    offers: [{ button: 0, expect: { adults: "2", children: "2", childAges: ["4 года", "7 лет"] } }]
  },
  {
    name: "новый дизайн: уведомление на сайте и повторное нажатие убирает тур",
    only: "extension-new",
    url: "https://ostrovok.ru/hotel/russia/sochi/mid123/morskaya_zvezda/?dates=20.06.2027-27.06.2027&guests=2and5",
    fixture: "ostrovok-hotel.html",
    buttons: 2,
    offers: [{ button: 0, expect: { hotel: "Отель Морская Звезда" } }],
    after: async (page) => {
      const errors = [];
      const toastText = () =>
        page.evaluate(
          () => document.querySelector(".tsp-toast-host")?.shadowRoot.querySelector(".x")?.textContent || ""
        );
      const offersCount = () => page.evaluate(() => (window.__tbStorage.offers || []).length);
      if ((await toastText()) !== "Отель Морская Звезда добавлен · в подборке 1 тур")
        errors.push("после добавления нет уведомления, текст: " + JSON.stringify(await toastText()));
      // Второе нажатие на «✓ В подборке» убирает тур, «Вернуть» возвращает его.
      await page.locator(".tsp-add-button").nth(0).click();
      await page
        .waitForFunction(() => (window.__tbStorage.offers || []).length === 0, null, { timeout: 2000 })
        .catch(() => {});
      if ((await offersCount()) !== 0) errors.push("повторное нажатие не убрало тур");
      if (!/убран из подборки/.test(await toastText())) errors.push("нет уведомления об удалении");
      await page.evaluate(() => document.querySelector(".tsp-toast-host").shadowRoot.querySelector("button").click());
      await page
        .waitForFunction(() => (window.__tbStorage.offers || []).length === 1, null, { timeout: 2000 })
        .catch(() => {});
      if ((await offersCount()) !== 1) errors.push("«Вернуть» не вернуло тур");
      await page.waitForTimeout(400);
      const label = await page.locator(".tsp-add-button").nth(0).textContent();
      if (label !== "✓ В подборке") errors.push("после «Вернуть» на кнопке «" + label + "»");
      return errors;
    }
  },
  {
    name: "pegast: сбой парсера — отчёт об ошибке",
    url: "https://pegast.ru/search/tours?from=kazan",
    fixture: "pegast-broken.html",
    buttons: 1,
    offers: [{ expect: null }],
    saved: 0,
    reports: [
      {
        site: "pegast.ru",
        parser: "pegast",
        kind: "error",
        message: "Не удалось определить отель в выбранном предложении.",
        page: "/search/tours"
      }
    ]
  },
  {
    name: "tuionline: нет номера и ночей — отчёт о пустых полях",
    url: "https://www.tuionline.ru/search/?date_from=10.08.2027",
    fixture: "tuionline-partial.html",
    buttons: 1,
    offers: [{ expect: { hotel: "Kaya Palazzo Golf Resort", room: "", nights: "", price: "431 500" } }],
    reports: [{ site: "tuionline.ru", parser: "tuionline", kind: "missing_fields", fields: ["room", "nights"] }]
  }
];
