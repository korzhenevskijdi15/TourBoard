(async () => {
  const s = await fetch("/api/auth/status").then((r) => r.json());
  if (!s.setupRequired) {
    location.replace("/login");
    return;
  }
  document.getElementById("setupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      error = document.getElementById("error");
    error.textContent = "Создаём учётную запись…";
    try {
      const r = await fetch("/api/auth/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: f.get("name"), username: f.get("username"), password: f.get("password") })
        }),
        d = await r.json();
      if (!r.ok) throw Error(d.error || "Не удалось создать администратора");
      location.replace("/cabinet");
    } catch (err) {
      error.textContent = err.message;
    }
  });
})();
