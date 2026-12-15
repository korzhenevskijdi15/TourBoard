(async () => {
  const box = document.getElementById("plans");
  const esc = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
    );
  const money = (value) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(value) + " ₽";
  const labels = {
    detailed: "Универсальный",
    simple: "Строгий",
    tearoff: "Карточки",
    "cards-scroll": "Карточки с прокруткой",
    modern: "Современный",
    travel: "Морской бриз",
    premium: "Премиум"
  };
  try {
    const response = await fetch("/api/public/tariffs", { headers: { Accept: "application/json" } });
    const tariffs = await response.json();
    if (!response.ok) throw new Error(tariffs.error || "Ошибка загрузки");
    if (!tariffs.length) {
      box.innerHTML =
        '<div class="empty">Сейчас нет тарифов, опубликованных на сайте. Свяжитесь с нами, чтобы подобрать решение.</div>';
      return;
    }
    box.innerHTML = tariffs
      .map((t) => {
        const templates = (t.availableTemplates || []).map((x) => labels[x] || x).filter(Boolean);
        const periods = [1, 3, 6, 12].filter((period) => Number((t.periodPrices || {})[String(period)]) > 0);
        const price = periods.length
          ? periods.map((period) => period + " мес. — " + money(t.periodPrices[String(period)])).join(" · ")
          : "Стоимость уточняется";
        return (
          '<article class="plan"><h2>' +
          esc(t.name) +
          '</h2><div class="price">' +
          esc(price) +
          '</div><div class="price-note">Отдельные цены для каждого периода</div><div class="users">До ' +
          Number(t.userLimit) +
          ' пользователей</div><ul class="features"><li>' +
          (t.analyticsLevel === "advanced" ? "Расширенная аналитика" : "Базовая аналитика") +
          "</li><li>" +
          (templates.length ? "Шаблоны: " + templates.map(esc).join(", ") : "Доступные шаблоны не указаны") +
          '</li></ul><a class="cta" href="/tariff-request?tariffId=' +
          encodeURIComponent(t.id) +
          '">Выбрать тариф</a></article>'
        );
      })
      .join("");
  } catch (error) {
    box.innerHTML = '<div class="error">Не удалось загрузить тарифы. Попробуйте обновить страницу позже.</div>';
    console.error(error);
  }
})();
