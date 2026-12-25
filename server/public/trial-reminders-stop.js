(() => {
  const button = document.getElementById("stopReminders");
  const status = document.getElementById("status");
  const token = location.hash.slice(1);
  // Do not change any preferences on page load: email scanners may open links.
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
    button.disabled = true;
    status.textContent = "Ссылка недействительна.";
    return;
  }
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "Сохраняем…";
    try {
      const result = await fetch("/api/public/trial-reminders/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token })
      });
      const data = await result.json();
      if (!result.ok) throw Error(data.error || "Не удалось отключить напоминания.");
      document.querySelector("h1").textContent = "Напоминания отключены";
      status.textContent = data.message;
      button.hidden = true;
      history.replaceState(null, "", location.pathname);
    } catch (error) {
      button.disabled = false;
      status.textContent = error.message;
    }
  });
})();
