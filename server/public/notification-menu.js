// Shared organization notification menu for the cabinet and CRM.
(function () {
  "use strict";
  function init({ bell, badge, menu, crmAccess, openDeal }) {
    if (!bell || !badge || !menu) return;
    let items = [],
      canOpenCrm = false,
      revision = 0;
    const escape = (value) =>
      String(value ?? "").replace(
        /[&<>"']/g,
        (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
      );
    async function request(url, options = {}) {
      const r = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options });
      if (!r.ok) throw Error("Не удалось выполнить запрос");
      return r.json();
    }
    function target(item) {
      if (!canOpenCrm) return "";
      if (item.payload?.dealId) return "/crm#deal/" + encodeURIComponent(item.payload.dealId);
      const url = item.payload?.url;
      return /^\/crm#[a-z]+$/.test(url || "") ? url : "";
    }
    function stamp(value) {
      if (!value) return "";
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return "";
      return (
        d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" }) +
        " " +
        d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
      );
    }
    function render(message) {
      menu.innerHTML =
        '<div class="tb10-bell-head"><h2>Уведомления</h2></div>' +
        (message || !items.length
          ? '<p class="tb10-bell-empty">' + escape(message || "Новых уведомлений нет") + "</p>"
          : items
              .map(
                (item) =>
                  '<div class="tb10-bell-item"><div><b>' +
                  escape(item.title) +
                  "</b><small>" +
                  escape([item.body, stamp(item.created_at)].filter(Boolean).join(" · ")) +
                  '</small></div><div class="tb10-bell-actions">' +
                  (target(item)
                    ? '<button type="button" class="tb10-bell-open" data-bell-open="' +
                      escape(item.id) +
                      '">Открыть</button>'
                    : "") +
                  '<button type="button" class="tb10-bell-read" data-bell-read="' +
                  escape(item.id) +
                  '">Прочитано</button></div></div>'
              )
              .join(""));
    }
    function setCount(count) {
      badge.hidden = count === 0;
      badge.textContent = count > 99 ? "99+" : String(count);
      const label = count ? "Непрочитанные уведомления: " + count : "Уведомления";
      bell.setAttribute("aria-label", label);
      bell.title = label;
    }
    async function refresh() {
      const seq = ++revision;
      try {
        const [list, count] = await Promise.all([
          request("/api/organization/notifications"),
          request("/api/notifications/unread-count").catch(() => null)
        ]);
        if (seq !== revision) return;
        items = (Array.isArray(list) ? list : []).filter((item) => !item.read_at);
        setCount(count && Number.isFinite(Number(count.count)) ? Math.max(0, Number(count.count)) : items.length);
        render();
      } catch {
        if (seq === revision && !menu.hidden) render("Не удалось загрузить уведомления. Откройте окно повторно.");
      }
    }
    function close() {
      menu.hidden = true;
      bell.setAttribute("aria-expanded", "false");
    }
    bell.setAttribute("aria-controls", menu.id);
    bell.setAttribute("aria-expanded", "false");
    Promise.resolve(crmAccess)
      .then((allowed) => {
        canOpenCrm = !!allowed;
        if (!menu.hidden) render();
      })
      .catch(() => {});
    bell.addEventListener("click", () => {
      if (!menu.hidden) return close();
      menu.hidden = false;
      bell.setAttribute("aria-expanded", "true");
      render("Загружаем уведомления…");
      refresh();
    });
    menu.addEventListener("click", async (event) => {
      const button = event.target.closest("button[data-bell-open], button[data-bell-read]");
      if (!button || button.disabled) return;
      const item = items.find((x) => String(x.id) === (button.dataset.bellOpen || button.dataset.bellRead));
      if (!item) return;
      const url = button.dataset.bellOpen ? target(item) : "";
      button.disabled = true;
      ++revision;
      try {
        await request("/api/organization/notifications/" + encodeURIComponent(item.id) + "/read", { method: "POST" });
        await refresh();
        if (url) {
          close();
          if (openDeal && item.payload?.dealId) openDeal(item.payload.dealId);
          else location.href = url;
        }
      } catch {
        button.disabled = false;
        button.textContent = "Повторить";
      }
    });
    document.addEventListener("click", (event) => {
      if (!bell.contains(event.target) && !menu.contains(event.target)) close();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !menu.hidden) {
        close();
        bell.focus();
      }
    });
    refresh();
    setInterval(() => {
      if (!document.hidden) refresh();
    }, 60000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refresh();
    });
  }
  window.TBNotificationMenu = { init };
})();
