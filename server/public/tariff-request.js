(() => {
  const form = document.getElementById("order-form"),
    select = document.getElementById("tariff"),
    periodSelect = document.getElementById("period"),
    email = document.getElementById("email"),
    submit = document.getElementById("submit"),
    message = document.getElementById("message"),
    summaryName = document.getElementById("summary-name"),
    summaryPrice = document.getElementById("summary-price"),
    summaryMeta = document.getElementById("summary-meta"),
    summaryFeatures = document.getElementById("summary-features"),
    periodButtons = Array.from(document.querySelectorAll("#period-pills [data-period]"));
  const periodNames = { 1: "1 месяц", 3: "3 месяца", 6: "6 месяцев", 12: "12 месяцев" };
  let tariffs = [],
    idempotencyKey = null;
  const money = (value) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(value) + " ₽";
  const show = (kind, text) => {
    message.className = kind;
    message.textContent = text;
  };
  const key = () =>
    "order-" +
    (window.crypto && crypto.randomUUID
      ? crypto.randomUUID()
      : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
  const priceFor = (tariff, period) => (tariff ? Number((tariff.periodPrices || {})[String(period)] || 0) : 0);
  const features = (tariff) => [
    "Работа с подборками туров",
    Array.isArray(tariff.availableTemplates)
      ? tariff.availableTemplates.length + " доступных шаблонов"
      : "Шаблоны подборок",
    tariff.analyticsLevel === "advanced" ? "Расширенная аналитика" : "Базовая аналитика",
    tariff.crmEnabled === true ? "CRM: сделки, оплаты, задачи" : "Без CRM"
  ];
  const updateSummary = () => {
    const tariff = tariffs.find((item) => String(item.id) === select.value);
    summaryName.textContent = tariff ? tariff.name : "Выберите тариф";
    const period = Number(periodSelect.value),
      price = priceFor(tariff, period);
    periodButtons.forEach((button) => {
      const value = Number(button.dataset.period);
      button.setAttribute("aria-checked", String(value === period));
      button.disabled = periodSelect.disabled || (tariff ? priceFor(tariff, value) <= 0 : false);
    });
    summaryMeta.textContent = tariff
      ? (Number(tariff.userLimit) > 0 ? "До " + Number(tariff.userLimit) + " пользователей · " : "") +
        periodNames[period]
      : "Тариф и период появятся здесь";
    summaryPrice.textContent = price > 0 ? money(price) : tariff ? "Для выбранного периода стоимость не задана" : "—";
    summaryPrice.classList.toggle("of-summary-missing", Boolean(tariff) && price <= 0);
    summaryFeatures.textContent = "";
    if (tariff)
      features(tariff).forEach((text) => {
        const item = document.createElement("li");
        item.textContent = text;
        if (text === "Без CRM") item.className = "off";
        summaryFeatures.append(item);
      });
    submit.textContent = price > 0 ? "Перейти к оплате · " + money(price) : "Перейти к оплате";
    submit.disabled = !tariff || price <= 0;
  };
  const load = async () => {
    try {
      const response = await fetch("/api/public/tariffs", { headers: { Accept: "application/json" } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Не удалось загрузить тарифы");
      tariffs = Array.isArray(data) ? data : [];
      select.innerHTML =
        '<option value="">Выберите тариф</option>' +
        tariffs
          .map(
            (t) =>
              '<option value="' +
              String(t.id).replace(/&/g, "&amp;").replace(/"/g, "&quot;") +
              '">' +
              String(t.name).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]) +
              "</option>"
          )
          .join("");
      const params = new URLSearchParams(location.search),
        requested = params.get("tariffId"),
        legacyName = params.get("tariff");
      const match =
        tariffs.find((t) => requested && String(t.id) === requested) ||
        tariffs.find((t) => legacyName && t.name === legacyName);
      if (match) {
        select.value = String(match.id);
        const requestedPeriod = Number(params.get("periodMonths")),
          available = [1, 3, 6, 12].filter((p) => Number((match.periodPrices || {})[String(p)] || 0) > 0);
        periodSelect.value = String(available.includes(requestedPeriod) ? requestedPeriod : available[0] || 1);
      }
      select.disabled = false;
      periodSelect.disabled = false;
      updateSummary();
      if (!tariffs.length) show("error", "Сейчас нет тарифов, доступных для оформления заказа.");
    } catch (error) {
      show("error", error.message || "Не удалось загрузить тарифы. Обновите страницу.");
    }
  };
  select.addEventListener("change", () => {
    const tariff = tariffs.find((item) => String(item.id) === select.value);
    if (tariff && priceFor(tariff, periodSelect.value) <= 0) {
      const available = [1, 3, 6, 12].find((p) => priceFor(tariff, p) > 0);
      if (available) periodSelect.value = String(available);
    }
    idempotencyKey = null;
    message.textContent = "";
    message.className = "";
    updateSummary();
  });
  periodButtons.forEach((button) =>
    button.addEventListener("click", () => {
      if (button.disabled || periodSelect.value === button.dataset.period) return;
      periodSelect.value = button.dataset.period;
      periodSelect.dispatchEvent(new Event("change"));
    })
  );
  periodSelect.addEventListener("change", () => {
    idempotencyKey = null;
    message.textContent = "";
    message.className = "";
    updateSummary();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const tariff = tariffs.find((item) => String(item.id) === select.value);
    if (!tariff) return show("error", "Выберите доступный тариф.");
    if (!email.reportValidity()) return;
    if (!idempotencyKey) idempotencyKey = key();
    submit.disabled = true;
    submit.textContent = "Создаём заказ…";
    message.textContent = "";
    message.className = "";
    try {
      const response = await fetch("/api/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Idempotency-Key": idempotencyKey
        },
        body: JSON.stringify({
          tariffId: String(tariff.id),
          periodMonths: Number(periodSelect.value),
          email: email.value
        })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Не удалось создать заказ");
      show(
        "notice",
        "Заказ создан. Номер: " +
          result.id +
          ". Сумма: " +
          money(result.amount) +
          ". Открываем защищённую платёжную форму Т-Банка…"
      );
      submit.textContent = "Открываем оплату…";
      const paymentResponse = await fetch("/api/orders/" + encodeURIComponent(result.id) + "/payment", {
        method: "POST",
        headers: { Accept: "application/json" }
      });
      const payment = await paymentResponse.json();
      if (!paymentResponse.ok) throw new Error(payment.error || "Не удалось открыть оплату");
      form.querySelectorAll("input,select,button").forEach((control) => (control.disabled = true));
      location.assign(payment.paymentUrl);
    } catch (error) {
      show("error", error.message || "Не удалось создать заказ. Попробуйте ещё раз.");
      submit.disabled = false;
      submit.textContent = "Повторить оплату";
    }
  });
  load();
})();
