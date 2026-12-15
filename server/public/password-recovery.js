(() => {
  const requestForm = document.getElementById("requestForm"),
    verifyForm = document.getElementById("verifyForm"),
    passwordForm = document.getElementById("passwordForm"),
    status = document.getElementById("status");
  let username = "",
    resetToken = "";
  async function post(path, payload) {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Не удалось выполнить запрос");
    return data;
  }
  requestForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(requestForm);
    username = String(f.get("username") || "").trim();
    status.textContent = "Отправляем код…";
    try {
      const data = await post("/api/auth/password-reset/request", { username, email: f.get("email") });
      status.textContent = data.message || "Если данные совпадают, код отправлен на указанную почту.";
      requestForm.hidden = true;
      verifyForm.hidden = false;
      verifyForm.elements.code.focus();
    } catch (err) {
      status.textContent = err.message;
    }
  });
  verifyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    status.textContent = "Проверяем код…";
    try {
      const data = await post("/api/auth/password-reset/verify", {
        username,
        code: verifyForm.elements.code.value.trim()
      });
      resetToken = data.resetToken;
      verifyForm.hidden = true;
      passwordForm.hidden = false;
      passwordForm.elements.password.focus();
      status.textContent = "Код подтверждён. Задайте новый пароль.";
    } catch (err) {
      status.textContent = err.message;
    }
  });
  passwordForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const password = passwordForm.elements.password.value,
      confirmPassword = passwordForm.elements.confirmPassword.value;
    if (password !== confirmPassword) {
      status.textContent = "Пароли не совпадают.";
      passwordForm.elements.confirmPassword.focus();
      return;
    }
    status.textContent = "Сохраняем пароль…";
    try {
      const data = await post("/api/auth/password-reset/complete", { resetToken, password, confirmPassword });
      passwordForm.hidden = true;
      status.textContent = data.message || "Пароль изменён.";
      setTimeout(() => location.replace("/login"), 1200);
    } catch (err) {
      status.textContent = err.message;
    }
  });
})();
