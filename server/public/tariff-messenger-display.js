"use strict";

// Display the provider flags exactly as configured in each public tariff.
// Actual delivery still requires writable CRM access and a connected messenger;
// the public table and card state this separately from the configuration.
(function () {
  const title = "Уведомление в мессенджерах";
  const note = '<p class="tf-note">Для получения уведомлений требуется доступ к CRM и подключение мессенджера.</p>';
  const helpTitle = "Уведомления в мессенджерах";
  const helpBody =
    "<p>Уведомления о событиях по подборкам (например, когда клиент открыл подборку, нажал «Забронировать», открыл контакты или проявил активный интерес) отправляются в соответствующий мессенджер при наличии доступа к CRM и после подключения мессенджера.</p>";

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
      '<li class="pricing-feature"><span>Уведомления в ' + value + "</span>" + helpTip(helpTitle, helpBody) + "</li>"
    );
  }

  const api = { title, note, label, cell, feature };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.TB_TARIFF_MESSENGERS = api;
})();
