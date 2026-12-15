(() => {
  const form = document.getElementById("setupForm"),
    status = document.getElementById("status"),
    token = new URLSearchParams(location.search).get("token") || "";
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    form.hidden = true;
    status.textContent = "Ссылка недействительна. Попросите Создателя отправить новую.";
  }
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = form.elements.password.value,
      confirmPassword = form.elements.confirmPassword.value;
    if (password !== confirmPassword) {
      status.textContent = "Пароли не совпадают.";
      form.elements.confirmPassword.focus();
      return;
    }
    const button = form.querySelector("button");
    button.disabled = true;
    status.textContent = "Создаём пароль…";
    try {
      const response = await fetch("/api/auth/account-setup/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, password, confirmPassword })
        }),
        data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Не удалось создать пароль");
      form.hidden = true;
      status.style.color = "#24643a";
      status.textContent = data.message || "Пароль создан. Теперь можно войти.";
      setTimeout(() => location.replace("/login"), 1400);
    } catch (error) {
      status.textContent = error.message;
      button.disabled = false;
    }
  });
})();
