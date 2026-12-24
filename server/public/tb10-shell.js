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

  // Меню разделов настроек повторяет пункты меню под аватаром, а нижняя панель Создателя на телефоне —
  // разделы платформы: те же права и тот же активный пункт.
  var SYNCED_PROXIES = ".tb10-settings-nav [data-tb10-proxy], .tb10-nav > [data-tb10-proxy]";
  function syncSettingsNav() {
    var shown = 0;
    document.querySelectorAll(SYNCED_PROXIES).forEach(function (proxy) {
      var target = document.getElementById(proxy.dataset.tb10Proxy);
      proxy.hidden = !isShown(target);
      if (!proxy.hidden && proxy.closest(".tb10-settings-nav")) shown++;
      var active = !!target && target.classList.contains("active");
      proxy.classList.toggle("active", active);
      if (active) proxy.setAttribute("aria-current", "page");
      else proxy.removeAttribute("aria-current");
    });
    document.body.classList.toggle("tb10-settings-single", shown < 2);
  }
  function watchSettingsNav() {
    var proxies = document.querySelectorAll(SYNCED_PROXIES);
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
  // Поиск в шапке: клиенты, подборки и ограниченная серверная выдача по сделкам. Данные берутся из тех же
  // списков, что видит пользователь в кабинете, поэтому права не меняются. Загружаются при первом открытии.
  var SEARCH_ICON =
    '<svg class="tb10-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>';
  var CLIENT_QUERY_KEY = "tb10ClientQuery";
  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function getJson(url) {
    return fetch(url, { credentials: "same-origin" }).then(function (r) {
      return r.ok ? r.json() : null;
    });
  }
  function digits(value) {
    return String(value || "").replace(/\D/g, "");
  }
  function matches(query, texts, phone) {
    var q = query.toLowerCase(),
      qDigits = digits(query);
    if (texts.join(" ").toLowerCase().indexOf(q) !== -1) return true;
    return qDigits.length >= 3 && digits(phone).indexOf(qDigits) !== -1;
  }
  function initSearch() {
    var header = document.querySelector("header.tb10-header");
    var anchor = header && header.querySelector(".tb10-new");
    if (!anchor) return;
    getJson("/api/auth/me")
      .then(function (me) {
        var role = me && me.user && me.user.role;
        if (role === "admin" || role === "manager") buildSearch(header, anchor);
      })
      .catch(function () {});
  }
  function buildSearch(header, anchor) {
    var box = document.createElement("div");
    box.className = "tb10-search";
    box.innerHTML =
      '<button type="button" class="tb10-search-toggle" aria-label="Поиск" title="Поиск">' +
      SEARCH_ICON +
      '</button><div class="tb10-search-field">' +
      SEARCH_ICON +
      '<input type="search" id="tb10SearchInput" placeholder="Клиент, сделка, подборка" autocomplete="off" aria-label="Поиск по клиентам, сделкам и подборкам" aria-expanded="false" aria-controls="tb10SearchResults" role="combobox" /></div>' +
      '<div class="tb10-search-results" id="tb10SearchResults" role="listbox" hidden></div>';
    header.insertBefore(box, anchor);
    header.classList.add("tb10-has-search");
    var input = box.querySelector("input"),
      results = box.querySelector(".tb10-search-results"),
      data = null,
      loading = null,
      active = -1,
      searchOpen = false,
      dealTimer = null,
      dealRequest = 0,
      dealQuery = "",
      dealItems = [],
      dealState = "";
    function load() {
      if (!loading)
        loading = Promise.all([
          getJson("/api/clients").catch(function () {
            return null;
          }),
          getJson("/api/collections").catch(function () {
            return null;
          }),
          document.body.classList.contains("tb10-crm")
            ? Promise.resolve({ allowed: true })
            : getJson("/api/crm/access").catch(function () {
                return null;
              })
        ]).then(function (all) {
          var access = all[2];
          data = {
            clients: Array.isArray(all[0]) ? all[0] : [],
            collections: Array.isArray(all[1]) ? all[1] : [],
            crm: !!(access && access.allowed && access.canWrite !== false),
            deals: !!(access && access.allowed)
          };
          if (searchOpen) render();
        });
      return loading;
    }
    function clientHref(client) {
      return data.crm ? "/crm#client/" + encodeURIComponent(client.id) : "/cabinet#clientsPanel";
    }
    var dealStages = {
      new_lead: "Новая заявка",
      collection_sent: "Подборка отправлена",
      discussion: "Обсуждение",
      booking: "Бронь",
      payment: "Оплата",
      awaiting_departure: "Ожидает вылета",
      completed: "Завершена",
      refused: "Отказ"
    };
    function dateLabel(date) {
      var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ""));
      return m ? m[3] + "." + m[2] + "." + m[1] : "";
    }
    function dealItem(deal) {
      var from = dateLabel(deal.dateFrom),
        to = dateLabel(deal.dateTo);
      var dates =
        from === to
          ? from
          : from && to && from.slice(3) === to.slice(3)
            ? from.slice(0, 2) + "–" + to
            : from && to && from.slice(6) === to.slice(6)
              ? from.slice(0, 5) + "–" + to
              : [from, to].filter(Boolean).join("–");
      var title = deal.destination || deal.hotel || "Сделка " + deal.id;
      var detail = [deal.clientName || "Клиент", dates].filter(Boolean).join(" · ");
      var extra = [
        deal.hotel && deal.hotel !== title ? deal.hotel : "",
        deal.bookingNumber ? "Бронь " + deal.bookingNumber : ""
      ]
        .filter(Boolean)
        .join(" · ");
      if (deal.id.toLowerCase().includes(dealQuery.toLowerCase())) extra = "ID: " + deal.id;
      var tone =
        deal.stage === "payment"
          ? "amber"
          : deal.stage === "completed" || deal.stage === "refused"
            ? "muted"
            : "purple";
      return (
        '<a class="tb10-search-item tb10-search-deal" role="option" href="/crm#deal/' +
        encodeURIComponent(deal.id) +
        '"><span class="tb10-search-deal-text"><strong>' +
        escapeHtml(title) +
        '</strong><small title="' +
        escapeHtml(detail) +
        '">' +
        escapeHtml(detail) +
        "</small>" +
        (extra
          ? '<small class="tb10-search-deal-extra" title="' + escapeHtml(extra) + '">' + escapeHtml(extra) + "</small>"
          : "") +
        '</span><span class="tb10-search-stage ' +
        tone +
        '">' +
        escapeHtml(dealStages[deal.stage] || "Сделка") +
        "</span></a>"
      );
    }
    function queryDeals(query) {
      if (query === dealQuery) return;
      clearTimeout(dealTimer);
      var request = ++dealRequest;
      dealQuery = query;
      dealItems = [];
      dealState = query.length >= 2 ? "loading" : "";
      if (!data.deals || !dealState) return;
      dealTimer = setTimeout(function () {
        getJson("/api/crm/deals/search?q=" + encodeURIComponent(query))
          .then(function (response) {
            if (request !== dealRequest || !searchOpen || input.value.trim() !== query) return;
            dealItems = response && Array.isArray(response.items) ? response.items : [];
            dealState = response && Array.isArray(response.items) ? "done" : "error";
            render();
          })
          .catch(function () {
            if (request !== dealRequest || !searchOpen || input.value.trim() !== query) return;
            dealState = "error";
            render();
          });
      }, 250);
    }
    function item(href, title, meta, attrs) {
      return (
        '<a class="tb10-search-item" role="option" href="' +
        escapeHtml(href) +
        '"' +
        (attrs || "") +
        "><strong>" +
        escapeHtml(title) +
        "</strong>" +
        (meta ? "<small>" + escapeHtml(meta) + "</small>" : "") +
        "</a>"
      );
    }
    function render() {
      var query = input.value.trim();
      var previous = query === dealQuery ? items()[active] : null;
      var previousHref = previous && previous.getAttribute("href");
      active = -1;
      if (!searchOpen || !query) {
        clearTimeout(dealTimer);
        dealRequest++;
        dealQuery = "";
        results.hidden = true;
        input.setAttribute("aria-expanded", "false");
        return;
      }
      results.hidden = false;
      input.setAttribute("aria-expanded", "true");
      if (!data) {
        results.innerHTML = '<p class="tb10-search-empty">Загружаем…</p>';
        return;
      }
      queryDeals(query);
      var clients = data.clients
          .filter(function (c) {
            return matches(query, [c.name, c.email, c.phone], c.phone);
          })
          .slice(0, 5),
        collections = data.collections
          .filter(function (c) {
            var client = c.client || {};
            return matches(query, [c.title, client.name, client.email, client.phone], client.phone);
          })
          .slice(0, 5);
      var html = "";
      if (clients.length)
        html +=
          '<p class="tb10-search-group">Клиенты</p>' +
          clients
            .map(function (c) {
              return item(
                clientHref(c),
                c.name || c.phone || c.email || "Клиент без имени",
                [c.name ? c.phone : "", c.email].filter(Boolean).join(" · "),
                ' data-client-query="' + escapeHtml(c.name || c.phone || c.email || "") + '"'
              );
            })
            .join("");
      if (data.deals && query.length >= 2 && (dealItems.length || dealState === "loading" || dealState === "error")) {
        html +=
          '<p class="tb10-search-group">Сделки</p>' +
          (dealState === "loading"
            ? '<p class="tb10-search-empty">Ищем сделки…</p>'
            : dealState === "error"
              ? '<p class="tb10-search-empty">Не удалось загрузить сделки</p>'
              : dealItems.map(dealItem).join(""));
      }
      if (collections.length)
        html +=
          '<p class="tb10-search-group">Подборки</p>' +
          collections
            .map(function (c) {
              var client = c.client || {};
              return item(
                "/edit/" + encodeURIComponent(c.id),
                c.title || "Подборка",
                client.name || client.phone || client.email || "Клиент не выбран"
              );
            })
            .join("");
      results.innerHTML = html || '<p class="tb10-search-empty">Ничего не найдено</p>';
      if (previousHref) {
        var index = items().findIndex(function (el) {
          return el.getAttribute("href") === previousHref;
        });
        if (index >= 0) highlight(index);
      }
    }
    function items() {
      return Array.prototype.slice.call(results.querySelectorAll(".tb10-search-item"));
    }
    function highlight(index) {
      var list = items();
      if (!list.length) return;
      active = (index + list.length) % list.length;
      list.forEach(function (el, i) {
        el.classList.toggle("active", i === active);
        el.setAttribute("aria-selected", i === active ? "true" : "false");
      });
      list[active].scrollIntoView({ block: "nearest" });
    }
    function closeSearch() {
      searchOpen = false;
      clearTimeout(dealTimer);
      dealRequest++;
      dealQuery = "";
      results.hidden = true;
      input.setAttribute("aria-expanded", "false");
      header.classList.remove("tb10-search-open");
    }
    input.addEventListener("focus", function () {
      searchOpen = true;
      load();
      if (input.value.trim()) render();
    });
    input.addEventListener("input", function () {
      searchOpen = true;
      load();
      render();
    });
    input.addEventListener("keydown", function (event) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        highlight(active + (event.key === "ArrowDown" ? 1 : -1));
      } else if (event.key === "Enter") {
        var list = items();
        var target = list[active >= 0 ? active : 0];
        if (target) {
          event.preventDefault();
          target.click();
        }
      } else if (event.key === "Escape") {
        input.value = "";
        closeSearch();
        input.blur();
      }
    });
    box.querySelector(".tb10-search-toggle").addEventListener("click", function () {
      header.classList.add("tb10-search-open");
      input.focus();
    });
    results.addEventListener("click", function (event) {
      var link = event.target.closest(".tb10-search-item");
      if (!link) return;
      var query = link.getAttribute("data-client-query");
      if (query !== null && !data.crm) {
        // Без CRM клиенты открываются списком в кабинете с готовым поиском.
        var search = document.getElementById("clientSearch"),
          tab = document.getElementById("clientsTab");
        if (search && tab) {
          event.preventDefault();
          tab.click();
          search.value = query;
          search.dispatchEvent(new Event("input", { bubbles: true }));
          closeSearch();
          return;
        }
        try {
          sessionStorage.setItem(CLIENT_QUERY_KEY, query);
        } catch (e) {}
      }
      closeSearch();
    });
    document.addEventListener("click", function (event) {
      if (!box.contains(event.target)) closeSearch();
    });
  }
  function applyClientQuery() {
    var search = document.getElementById("clientSearch");
    if (!search) return;
    var query = null;
    try {
      query = sessionStorage.getItem(CLIENT_QUERY_KEY);
      sessionStorage.removeItem(CLIENT_QUERY_KEY);
    } catch (e) {}
    if (query) {
      search.value = query;
      search.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  function start() {
    watchBadge();
    watchSettingsNav();
    initSearch();
    applyClientQuery();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
