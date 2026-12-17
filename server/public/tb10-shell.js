// Шапка кабинета и CRM в новом дизайне: меню под аватаром, меню «Платформа» и пункт «Ещё» на телефоне.
// Только поведение интерфейса: права и видимость пунктов по-прежнему задают cabinet.js и crm.js.
(function () {
  "use strict";
  function isShown(el) {
    return !!el && !el.hidden && el.style.display !== "none";
  }
  function toggles(id) {
    return document.querySelectorAll('[data-tb10-toggle="' + id + '"]');
  }
  function syncProxies(menu) {
    menu.querySelectorAll("[data-tb10-proxy]").forEach(function (proxy) {
      proxy.hidden = !isShown(document.getElementById(proxy.dataset.tb10Proxy));
    });
  }
  function close(menu) {
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    toggles(menu.id).forEach(function (t) {
      t.setAttribute("aria-expanded", "false");
    });
  }
  function closeAll(except) {
    document.querySelectorAll(".tb10-dropdown").forEach(function (menu) {
      if (menu !== except) close(menu);
    });
  }
  function open(menu) {
    closeAll(menu);
    syncProxies(menu);
    menu.hidden = false;
    toggles(menu.id).forEach(function (t) {
      t.setAttribute("aria-expanded", "true");
    });
  }
  document.addEventListener("click", function (event) {
    var toggle = event.target.closest("[data-tb10-toggle]");
    if (toggle) {
      var menu = document.getElementById(toggle.dataset.tb10Toggle);
      if (menu) {
        event.preventDefault();
        if (menu.hidden) open(menu);
        else close(menu);
      }
      return;
    }
    var proxy = event.target.closest("button[data-tb10-proxy]");
    if (proxy) {
      var target = document.getElementById(proxy.dataset.tb10Proxy);
      if (target) target.click();
    }
    var inside = event.target.closest(".tb10-dropdown");
    if (inside && event.target.closest("button, a")) closeAll();
    else if (!inside) closeAll();
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") closeAll();
  });

  // Меню разделов настроек повторяет пункты меню под аватаром: те же права и тот же активный пункт.
  function syncSettingsNav() {
    var shown = 0;
    document.querySelectorAll(".tb10-settings-nav [data-tb10-proxy]").forEach(function (proxy) {
      var target = document.getElementById(proxy.dataset.tb10Proxy);
      proxy.hidden = !isShown(target);
      if (!proxy.hidden) shown++;
      var active = !!target && target.classList.contains("active");
      proxy.classList.toggle("active", active);
      if (active) proxy.setAttribute("aria-current", "page");
      else proxy.removeAttribute("aria-current");
    });
    document.body.classList.toggle("tb10-settings-single", shown < 2);
  }
  function watchSettingsNav() {
    var proxies = document.querySelectorAll(".tb10-settings-nav [data-tb10-proxy]");
    if (!proxies.length) return;
    syncSettingsNav();
    if (!window.MutationObserver) return;
    var observer = new MutationObserver(syncSettingsNav);
    proxies.forEach(function (proxy) {
      var target = document.getElementById(proxy.dataset.tb10Proxy);
      if (target) observer.observe(target, { attributes: true, attributeFilter: ["class", "hidden", "style"] });
    });
  }

  // Буква на аватаре берётся из имени, которое скрипты страницы пишут в бейдж пользователя.
  function updateAvatar() {
    var nameEl = document.querySelector("#currentUserBadge strong, #userName");
    var name = nameEl ? nameEl.textContent.trim() : "";
    var letter = name ? name.charAt(0).toUpperCase() : "";
    document.querySelectorAll(".tb10-avatar-letter").forEach(function (el) {
      if (el.textContent !== letter) el.textContent = letter;
    });
  }
  function watchBadge() {
    var badge = document.querySelector("#currentUserBadge, .tbh-badge");
    updateAvatar();
    if (badge && window.MutationObserver)
      new MutationObserver(updateAvatar).observe(badge, { childList: true, subtree: true, characterData: true });
  }
  function start() {
    watchBadge();
    watchSettingsNav();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
