(() => {
  "use strict";
  // A marker in the URL activates this tab only; it is not an identifier or a credential.
  const key = "tb-first-run-tab";
  try {
    if (new URL(location.href).searchParams.get("tb_learning") === "1") {
      sessionStorage.setItem(key, "1");
      const url = new URL(location.href);
      url.searchParams.delete("tb_learning");
      history.replaceState(history.state, "", url);
    }
    if (sessionStorage.getItem(key) !== "1") return;
  } catch {
    return;
  }
  let box = null,
    anchor = null,
    status = null,
    interval = null,
    uiTimer = null,
    pending = false;
  function clear() {
    anchor?.classList.remove("tb-ext-guide-anchor");
    anchor = null;
    box?.remove();
    box = null;
  }
  function stop() {
    status = null;
    clear();
    clearInterval(interval);
    interval = null;
    clearInterval(uiTimer);
    uiTimer = null;
    try {
      sessionStorage.removeItem(key);
    } catch {}
  }
  async function message(action) {
    try {
      return await chrome.runtime.sendMessage({ type: "tourboard:first-run-" + action });
    } catch {
      return { ready: false };
    }
  }
  function position() {
    if (!box || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const left = Math.max(12, Math.min(innerWidth - box.offsetWidth - 12, r.left - box.offsetWidth - 13));
    const top = Math.max(12, Math.min(innerHeight - box.offsetHeight - 12, r.top - 20));
    box.style.left = left + "px";
    box.style.top = top + "px";
    const onScreen = r.bottom > 0 && r.top < innerHeight;
    box.hidden = !onScreen;
    box.classList.toggle("tb-ext-guide-left", left + box.offsetWidth < r.left);
    box.classList.toggle("tb-ext-guide-right", left >= r.right);
  }
  function show() {
    if (!status?.ready) {
      clear();
      return;
    }
    if (status.added) {
      if (box?.dataset.kind === "added") return;
      clear();
    } else {
      const current = [...document.querySelectorAll(".tsp-add-button")].find((b) => {
        const r = b.getBoundingClientRect();
        return (
          !b.disabled && !b.classList.contains("is-added") && r.width && r.height && r.bottom > 0 && r.top < innerHeight
        );
      });
      if (box?.dataset.kind === "add" && current === anchor) {
        position();
        return;
      }
      if (!current && box?.dataset.kind === "search") return;
      clear();
      anchor = current || null;
    }
    box = document.createElement("aside");
    box.className = "tb-ext-guide";
    box.dataset.kind = status.added ? "added" : anchor ? "add" : "search";
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Быстрый старт");
    const header = document.createElement("div");
    header.className = "tb-ext-guide-head";
    const badge = document.createElement("strong");
    badge.textContent = status.added ? "БЫСТРЫЙ СТАРТ · 3/5" : "БЫСТРЫЙ СТАРТ · 2/5";
    const skip = document.createElement("button");
    skip.type = "button";
    skip.textContent = "Пропустить ×";
    skip.onclick = async () => {
      const result = await message("skip");
      if (!result?.ready && !result?.failure) stop();
      else skip.textContent = "Повторить пропуск";
    };
    header.append(badge, skip);
    const title = document.createElement("b");
    title.textContent = status.added ? "Откройте расширение" : anchor ? "Добавьте тур" : "Найдите тур";
    const p = document.createElement("p");
    p.textContent = status.added
      ? "Тур добавлен. Нажмите иконку TourBoard в панели расширений браузера."
      : anchor
        ? "Нажмите «+ В подборку» рядом с ценой. Ничего бронировать не нужно."
        : "Выберите направление, даты и нажмите «Найти туры». Подсказка появится рядом с доступным предложением.";
    box.append(header, title, p);
    document.body.append(box);
    if (anchor) {
      anchor.classList.add("tb-ext-guide-anchor");
      position();
    } else {
      box.style.right = "16px";
      box.style.top = "90px";
    }
  }
  async function check() {
    if (pending || document.visibilityState === "hidden") return;
    pending = true;
    try {
      status = await message("status");
      if (!status?.ready) stop();
      else show();
    } finally {
      pending = false;
    }
  }
  window.TourBoardFirstRun = {
    async added() {
      if (!status?.ready || status.added) return;
      status = await message("added");
      if (status?.ready) show();
      else stop();
    }
  };
  addEventListener("scroll", show, { passive: true });
  addEventListener("resize", show);
  document.addEventListener("visibilitychange", check);
  // Dynamic search results and a user scrolling to another offer.
  uiTimer = setInterval(show, 450);
  interval = setInterval(check, 5000);
  addEventListener("pagehide", () => {
    clearInterval(uiTimer);
    clearInterval(interval);
  });
  void check();
})();
