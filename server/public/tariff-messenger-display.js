"use strict";

// Display the provider flags exactly as configured in each public tariff.
// Actual delivery requires a connected messenger and allowed signal types;
// the public table and card state this separately from the configuration.
(function () {
  const title = "Уведомление в мессенджерах";
  const note =
    '<p class="tf-note">Для получения уведомлений подключите мессенджер. Доступные типы определяются тарифом.</p>';
  const helpTitle = "Уведомления в мессенджерах";
  const descriptions = {
    crm_share_first_opened: "Первое открытие подборки",
    crm_booking_request: "Запрос на бронирование",
    crm_contact_clicked: "Нажатие на контакт в подборке",
    crm_share_reopened: "Повторное открытие подборки",
    crm_share_high_interest: "Повышенная активность по подборке",
    crm_share_not_opened: "Подборка не открыта 48 часов"
  };
  function helpBody(tariff) {
    const types = (
      Array.isArray(tariff?.messengerSignalTypes)
        ? tariff.messengerSignalTypes
        : Object.keys(descriptions).filter(
            (type) => tariff?.crmEnabled || !["crm_booking_request", "crm_share_high_interest"].includes(type)
          )
    ).filter((type) => Object.hasOwn(descriptions, type));
    return (
      "<p>Выберите и подключите мессенджер в личном кабинете. Доступные уведомления:</p>" +
      (types.length
        ? "<ul>" + types.map((type) => "<li>" + descriptions[type] + "</li>").join("") + "</ul>"
        : "<p>Типы уведомлений не выбраны.</p>")
    );
  }

  function label(tariff) {
    return [tariff?.maxEnabled === true ? "MAX" : "", tariff?.telegramEnabled === true ? "Telegram" : ""]
      .filter(Boolean)
      .join(" / ");
  }

  function cell(items, esc) {
    const labels = items.map(label);
    const unique = new Set(labels);
    if (unique.size <= 1) {
      const value = labels[0];
      if (!value) return '<span class="tf-no" aria-label="Нет">—</span>';
      return esc(value);
    }
    // When one family has different variants, describe each variant precisely.
    return (
      "<span>" +
      items.map((item, index) => esc(String(item.name || "")) + ": " + esc(labels[index] || "—")).join("<br>") +
      "</span>"
    );
  }

  function feature(tariff, helpTip) {
    const value = label(tariff);
    if (!value) return '<li class="pricing-feature pricing-feature-off"><span>—</span></li>';
    return (
      '<li class="pricing-feature"><span>Уведомления в ' +
      value +
      "</span>" +
      helpTip(helpTitle, helpBody(tariff)) +
      "</li>"
    );
  }

  const api = { title, note, label, cell, feature };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.TB_TARIFF_MESSENGERS = api;
})();
