(() => {
  const params = new URLSearchParams(location.search),
    orderId = params.get("orderId"),
    status = document.getElementById("status"),
    title = document.getElementById("title"),
    description = document.getElementById("description"),
    mark = document.getElementById("mark"),
    cabinet = document.getElementById("cabinet");
  let attempts = 0,
    stopped = false;
  const update = async () => {
    if (!orderId) {
      stopped = true;
      title.textContent = "Не найден номер заказа";
      description.textContent = "Вернитесь в TourBoard и откройте заказ ещё раз.";
      status.textContent = "Не удалось проверить платёж.";
      status.className = "status error";
      return;
    }
    try {
      const response = await fetch("/api/orders/" + encodeURIComponent(orderId) + "/status", {
          headers: { Accept: "application/json" },
          cache: "no-store"
        }),
        data = await response.json();
      if (!response.ok) throw Error(data.error || "Не удалось проверить заказ");
      if (data.status === "paid") {
        stopped = true;
        mark.textContent = "✓";
        title.textContent = "Оплата прошла успешно";
        description.textContent =
          "Платёж подтверждён Т-Банком. Заказ оплачен." +
          (data.organizationCreated ? " Доступ к тарифу активирован." : "");
        status.className = "status success";
        status.textContent =
          "Заказ №" +
          data.id +
          " · " +
          Number(data.amount).toLocaleString("ru-RU") +
          " ₽ · " +
          (data.tariffName || "Тариф TourBoard");
        cabinet.hidden = false;
        return;
      }
      if (["failed", "cancelled"].includes(data.status)) {
        stopped = true;
        mark.textContent = "!";
        title.textContent = "Оплата не завершена";
        description.textContent = "Заказ не оплачен. Вы можете вернуться в TourBoard и повторить оплату.";
        status.className = "status error";
        status.textContent = "Статус заказа: " + data.status;
        return;
      }
      attempts++;
      status.textContent = "Заказ ожидает подтверждения банка. Проверка " + attempts + "…";
      if (attempts >= 45) {
        stopped = true;
        description.textContent =
          "Платёж ещё обрабатывается. Это может занять некоторое время. Статус можно проверить в личном кабинете.";
        cabinet.hidden = false;
      }
    } catch (error) {
      attempts++;
      status.className = "status";
      status.textContent = error.message;
      if (attempts >= 45) stopped = true;
    }
  };
  update();
  const timer = setInterval(() => {
    if (stopped) {
      clearInterval(timer);
      return;
    }
    update();
  }, 2000);
})();
