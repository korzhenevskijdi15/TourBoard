try {
  Object.keys(localStorage).forEach(function (k) {
    if (k.indexOf("tbNav:") === 0) localStorage.removeItem(k);
  });
} catch (e) {}

const afterLogin = location.pathname === "/crm" && /^#client\/.+/.test(location.hash)
  ? "/crm" + location.hash
  : "/cabinet";

(async () => {
  const status = await fetch("/api/auth/status").then((r) => r.json());
  if (status.setupRequired) {
    location.replace("/setup");
    return;
  }
  const me = await fetch("/api/auth/me");
  if (me.ok) {
    location.replace(afterLogin);
    return;
  }
  // Второй шаг входа Создателя: код из письма.
  const loginForm = document.getElementById("loginForm"),
    codeForm = document.getElementById("codeForm");
  let challenge = "";
  function showCodeStep(data) {
    challenge = data.challenge;
    loginForm.hidden = true;
    codeForm.hidden = false;
    document.getElementById("codeError").textContent = data.email
      ? "Код отправлен на " + data.email + ". Он действует 10 минут."
      : data.error;
    codeForm.elements.code.focus();
  }
  codeForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const error = document.getElementById("codeError");
    error.textContent = "Проверяем код…";
    try {
      const r = await fetch("/api/auth/login/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ challenge, code: String(codeForm.elements.code.value || "").trim() })
        }),
        d = await r.json();
      if (!r.ok) {
        if (d.code === "LOGIN_CODE_EXPIRED") {
          codeForm.hidden = true;
          loginForm.hidden = false;
          loginForm.elements.password.value = "";
          document.getElementById("error").textContent = d.error;
          return;
        }
        throw Error(d.error || "Не удалось проверить код");
      }
      location.replace(afterLogin);
    } catch (err) {
      error.textContent = err.message;
    }
  });
  document.getElementById("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      error = document.getElementById("error");
    error.textContent = "Проверяем данные…";
    try {
      const r = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: f.get("username"), password: f.get("password") })
        }),
        d = await r.json();
      if (d.code === "LOGIN_CODE_REQUIRED") return showCodeStep(d);
      if (!r.ok) throw Error(d.error || "Не удалось войти");
      location.replace(afterLogin);
    } catch (err) {
      error.textContent = err.message;
    }
  });
})();
