(() => {
  const form = document.getElementById("trial-form"),
    email = document.getElementById("email"),
    submit = document.getElementById("submit"),
    message = document.getElementById("message"),
    resend = document.getElementById("resend");
  let registeredEmail = "",
    created = false;
  const show = (kind, text) => {
    message.className = "message " + kind;
    message.textContent = text;
  };
  const send = async (url) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ email: registeredEmail })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Не удалось выполнить запрос");
    return data;
  };
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!email.reportValidity()) return;
    registeredEmail = email.value.trim().toLowerCase();
    submit.disabled = true;
    resend.hidden = true;
    show("info", "Оформляем тестовый период…");
    try {
      const data = await send("/api/public/trial");
      if (typeof ym === "function") ym(114930639, "reachGoal", "trial_request_success");
      created = true;
      email.disabled = true;
      submit.hidden = true;
      if (data.emailSent) {
        show(
          "success",
          "Готово! Тестовый период на 7 дней активирован. Ссылка для создания пароля отправлена на " +
            registeredEmail +
            ". Проверьте также папку «Спам»."
        );
      } else {
        show(
          "info",
          data.message || "Тестовый период создан. Письмо не отправлено — запросите повторную отправку ссылки."
        );
        resend.hidden = false;
      }
    } catch (error) {
      show("error", error.message);
      submit.disabled = false;
      if (/уже использовался|уже существует/.test(error.message))
        show(
          "info",
          error.message + " Если вы уже оформляли тестовый период, проверьте почту или войдите в личный кабинет."
        );
    }
  });
  resend.addEventListener("click", async () => {
    if (!registeredEmail) return;
    resend.disabled = true;
    show("info", "Отправляем новую ссылку…");
    try {
      const data = await send("/api/public/trial/resend-setup-link");
      show("success", data.message || "Новая ссылка отправлена. Проверьте почту.");
    } catch (error) {
      show("error", error.message);
    } finally {
      resend.disabled = false;
    }
  });
})();
