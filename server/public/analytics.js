const collectionId = decodeURIComponent(location.pathname.split("/").filter(Boolean).pop() || "");
const $ = (id) => document.getElementById(id);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
const number = (value) => Number(value || 0).toLocaleString("ru-RU");
function metric(label, value, foot = "") {
  return (
    '<div class="analytics-metric"><div class="analytics-metric-label">' +
    esc(label) +
    '</div><div class="analytics-metric-value">' +
    number(value) +
    "</div>" +
    (foot ? '<div class="analytics-metric-foot">' + esc(foot) + "</div>" : "") +
    "</div>"
  );
}
function empty(message) {
  return '<div class="analytics-empty">' + esc(message) + "</div>";
}
async function loadAnalytics() {
  $("analyticsStatus").className = "analytics-status";
  $("analyticsStatus").textContent = "Загружаем данные…";
  $("analyticsStatus").hidden = false;
  $("analyticsContent").hidden = true;
  try {
    const response = await fetch("/api/analytics/collection/" + encodeURIComponent(collectionId), {
        cache: "no-store"
      }),
      data = await response.json();
    if (!response.ok) throw Error(data.error || "Не удалось загрузить статистику");
    $("analyticsTitle").textContent = data.collection.title || "Подборка";
    $("analyticsMeta").textContent =
      "ID: " + data.collection.id + " · " + number(data.collection.offerCount) + " предложений";
    const m = data.summary;
    const metrics = [
      metric("Просмотры подборки", m.views, "Всего открытий клиентской страницы"),
      metric("Уникальные ссылки с просмотром", m.uniqueShareViews, "Отслеживаемые ссылки, по которым открывали"),
      metric("Переходы по ссылкам", m.shareClicks, "Клики по ссылкам отправки"),
      metric("Клики «Забронировать»", m.bookingClicks, "Переходы к запросу бронирования"),
      metric("Письма отправлены", m.emailSent),
      metric("Открытия письма", m.emailOpens, "Оценочный показатель"),
      metric("Клики по контактам", m.contactClicks),
      metric("Отслеживаемые ссылки", m.links, "Создано ссылок для отправки"),
      metric("Другие переходы", m.objectClicks + m.outboundClicks, "Ссылки на объекты и внешние сайты")
    ];
    $("analyticsMetrics").innerHTML = metrics
      .filter((_, index) => data.analyticsLevel !== "basic" || ![3, 7, 8].includes(index))
      .join("");
    $("analyticsOffersSection").hidden = data.analyticsLevel === "basic";
    $("analyticsSources").innerHTML = data.sources.length
      ? data.sources
          .map(
            (x) =>
              '<tr><td class="analytics-source-name">' +
              esc(x.label) +
              "</td><td>" +
              number(x.links) +
              "</td><td>" +
              number(x.clicks) +
              "</td><td>" +
              number(x.views) +
              "</td><td>" +
              number(x.emailSent) +
              "</td></tr>"
          )
          .join("")
      : '<tr><td colspan="5">Пока нет данных о просмотрах и отправках.</td></tr>';
    $("analyticsSourcesSection").hidden = data.analyticsLevel === "basic";
    $("analyticsOffers").innerHTML = data.offers.length
      ? data.offers
          .map(
            (x) =>
              '<div class="analytics-offer"><div><div class="analytics-offer-title">' +
              esc(x.title) +
              '</div><div class="analytics-offer-sub">' +
              (x.offerIndex === null ? "" : "Предложение №" + (x.offerIndex + 1)) +
              '</div></div><div class="analytics-offer-count">' +
              number(x.clicks) +
              "</div></div>"
          )
          .join("")
      : empty("Клики по кнопкам «Забронировать» пока не зафиксированы.");
    const daily = data.daily || [],
      max = Math.max(1, ...daily.map((x) => x.views)),
      maxBookings = Math.max(1, ...daily.map((x) => x.bookingClicks));
    $("analyticsDaily").innerHTML = daily.length
      ? daily
          .slice()
          .reverse()
          .map(
            (x) =>
              '<div class="analytics-day"><div class="analytics-day-date">' +
              esc(new Date(x.date + "T00:00:00").toLocaleDateString("ru-RU", { day: "2-digit", month: "short" })) +
              '</div><div class="analytics-day-bars"><div class="analytics-bar" title="Просмотры: ' +
              number(x.views) +
              '" style="width:' +
              Math.max(x.views ? 3 : 0, (x.views / max) * 100) +
              '%"></div><div class="analytics-bar booking" title="Бронирования: ' +
              number(x.bookingClicks) +
              '" style="width:' +
              Math.max(x.bookingClicks ? 3 : 0, (x.bookingClicks / maxBookings) * 100) +
              '%"></div></div><div class="analytics-day-values">' +
              number(x.views) +
              " просмотров · " +
              number(x.bookingClicks) +
              " брон.</div></div>"
          )
          .join("")
      : empty("Событий пока нет. После открытия подборки здесь появится динамика.");
    $("analyticsStatus").hidden = true;
    $("analyticsContent").hidden = false;
    void window.TBFirstRun?.analyticsLoaded(collectionId);
  } catch (error) {
    $("analyticsStatus").className = "analytics-status error";
    $("analyticsStatus").textContent = error.message || "Ошибка загрузки";
    $("analyticsContent").hidden = true;
  }
}
$("analyticsRefresh").addEventListener("click", loadAnalytics);
loadAnalytics();
