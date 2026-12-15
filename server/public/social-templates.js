(() => {
  const params = new URLSearchParams(location.search),
    id = params.get("collectionId"),
    network = params.get("network") || "social";
  const labels = { telegram: "Telegram", whatsapp: "WhatsApp", max: "MAX", vk: "ВКонтакте" };
  const box = document.getElementById("socialTemplateCards"),
    heading = document.getElementById("socialTemplateTitle");
  const header = document.querySelector(".social-template-shell>header");
  const esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
    );
  const childrenLabel = (o) => {
    const ages = Array.isArray(o.childAges) ? o.childAges.map((x) => String(x).trim()).filter(Boolean) : [];
    if (!ages.length) return o.children ? String(o.children) + " детей" : "";
    return ages.length + " детей (" + ages.join(", ") + ")";
  };
  const guestsLabel = (o) =>
    [o.adults ? String(o.adults) + " взрослых" : "", childrenLabel(o)].filter(Boolean).join(" и ");
  const priceLabel = (o) => {
    const raw = String(o.price ?? "").trim();
    if (!raw) return "уточняется";
    const currency = String(o.currency || "").toUpperCase(),
      symbols = {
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
    return /₽|руб|[$€₸₺₾֏]|\b(RUB|USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH)\b/i.test(raw) || !currency
      ? raw
      : raw + " " + (symbols[currency] || currency);
  };
  const offerText = (o, i) => {
    const lines = [i + 1 + ". " + (o.hotel || "Название объекта")];
    const details = [];
    if (o.date) details.push("Дата начала: " + o.date);
    if (o.nights) details.push("на " + o.nights + " ночей");
    const guests = guestsLabel(o);
    if (guests) details.push("Для " + guests);
    if (details.length) lines.push(details.join(", "));
    const roomMeal = [];
    if (o.room) roomMeal.push("Номер: " + o.room);
    if (o.meal) roomMeal.push("питание " + o.meal);
    if (roomMeal.length) lines.push(roomMeal.join(", "));
    lines.push("Стоимость: " + priceLabel(o));
    return lines.join("\n");
  };
  if (!id) {
    box.textContent = "Не указана подборка.";
    return;
  }
  box.textContent = "Создаём отслеживаемую ссылку…";
  fetch("/api/collections/" + encodeURIComponent(id) + "/shares", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: network })
  })
    .then((r) =>
      r.json().then((data) => {
        if (!r.ok) throw Error(data.error || "Не удалось создать ссылку");
        return data;
      })
    )
    .then((share) =>
      fetch("/api/collections/" + encodeURIComponent(id))
        .then((r) => {
          if (!r.ok) throw Error("Подборка не найдена");
          return r.json();
        })
        .then((c) => {
          const link = share.trackingUrl,
            offers = c.offers || [];
          heading.textContent = "Тексты для публикации";
          header.querySelector("p").textContent =
            "Готовые сообщения для " +
            (labels[network] || "социальных сетей") +
            ". Выберите подходящий тон и скопируйте текст вместе со ссылкой на подборку.";
          const variants = [
            {
              name: "Короткий",
              tag: "Лаконично",
              text: "Здравствуйте!\n\nСоставили подборку для вашего отдыха.\nПодробнее по ссылке: " + link
            },
            {
              name: "Информативный",
              tag: "Подробности по вариантам",
              text:
                "Добрый день!\n\nСоставили подборку для вашего отдыха:\n\n" +
                (offers.length
                  ? offers.map(offerText).join("\n\n")
                  : "1. [Название объекта]\nДата начала: [дата начала тура], на [кол-во ночей] ночей. Для [состав гостей]\nНомер: [номер], питание [питание]\nСтоимость: [цена]") +
                "\n\nПодробнее о всех вариантах можете почитать по ссылке: " +
                link
            },
            {
              name: "Приглашающий",
              tag: "Тепло и дружелюбно",
              text:
                "Здравствуйте! ☀️\n\nПодготовили для вас несколько вариантов отдыха — осталось выбрать тот самый! 🌴\n\nПосмотрите подборку, сравните предложения и найдите идеальный вариант для поездки.\n\nВсе детали по ссылке: " +
                link +
                "\n\nБудем рады помочь с выбором! 😊"
            }
          ];
          box.innerHTML = variants
            .map(
              (v, i) =>
                '<article class="social-template-card social-template-card-' +
                i +
                '"><div class="social-template-card-head"><div class="social-template-card-title"><span class="social-template-index">0' +
                (i + 1) +
                "</span><div><h2>" +
                esc(v.name) +
                "</h2><p>" +
                esc(v.tag) +
                '</p></div></div><button type="button" data-copy="' +
                i +
                '"><span aria-hidden="true">▢</span> Копировать текст</button></div><textarea readonly rows="' +
                (i === 1 ? Math.min(18, Math.max(9, offers.length * 5 + 5)) : 7) +
                '">' +
                esc(v.text) +
                '</textarea><div class="social-template-card-foot"><span class="social-template-copy-status" aria-live="polite"></span><span class="social-template-hint">Текст можно отредактировать после копирования</span></div></article>'
            )
            .join("");
          box.querySelectorAll("[data-copy]").forEach((button) =>
            button.addEventListener("click", async () => {
              const card = button.closest("article"),
                text = card.querySelector("textarea").value,
                status = card.querySelector(".social-template-copy-status");
              try {
                await navigator.clipboard.writeText(text);
                status.textContent = "Скопировано";
                button.classList.add("copied");
                button.innerHTML = '<span aria-hidden="true">✓</span> Скопировано';
              } catch {
                const area = card.querySelector("textarea");
                area.focus();
                area.select();
                status.textContent = "Выделите текст и скопируйте вручную";
              }
            })
          );
        })
    )
    .catch((e) => {
      box.textContent = e.message;
    });
})();
