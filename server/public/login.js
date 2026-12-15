try {
  Object.keys(localStorage).forEach(function (k) {
    if (k.indexOf("tbNav:") === 0) localStorage.removeItem(k);
  });
} catch (e) {}

(async () => {
  const status = await fetch("/api/auth/status").then((r) => r.json());
  if (status.setupRequired) {
    location.replace("/setup");
    return;
  }
  const me = await fetch("/api/auth/me");
  if (me.ok) {
    location.replace("/cabinet");
    return;
  }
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
      if (!r.ok) throw Error(d.error || "Не удалось войти");
      location.replace("/cabinet");
    } catch (err) {
      error.textContent = err.message;
    }
  });
})();
