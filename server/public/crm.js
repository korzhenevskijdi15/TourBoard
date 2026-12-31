(() => {
  "use strict";
  const $ = (s) => document.querySelector(s),
    $$ = (s) => [...document.querySelectorAll(s)];
  const stages = [
    ["new_lead", "Новая заявка"],
    ["collection_sent", "Подборка отправлена"],
    ["discussion", "Обсуждение"],
    ["booking", "Бронь"],
    ["payment", "Оплата"],
    ["awaiting_departure", "Ожидает вылета"],
    ["completed", "Завершено"],
    ["refused", "Отказ"]
  ];
  const stageName = (k) => stages.find((x) => x[0] === k)?.[1] || k;
  const money = (v) =>
    v == null ? "—" : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(Number(v) / 100) + " ₽";
  const date = (v) =>
    v ? new Date(v).toLocaleDateString("ru-RU", { day: "2-digit", month: "short", year: "numeric" }) : "—";
  const isoDate = (v) => (v ? String(v).slice(0, 10) : "");
  const esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
    );
  async function api(url, opts = {}) {
    const r = await fetch(url, {
      credentials: "same-origin",
      ...opts,
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) }
    });
    let d = {};
    try {
      d = await r.json();
    } catch {}
    if (!r.ok) {
      const e = Error(d.error || "Не удалось выполнить запрос");
      e.data = d;
      e.status = r.status;
      throw e;
    }
    return d;
  }
  // Server-side drafts (ТЗ 11.1): forms autosave to /api/crm/drafts; nothing personal goes to local storage.
  const draftLabels = { deal: "Новая заявка", client: "Новый клиент" };
  function newDraftKey() {
    return crypto.randomUUID
      ? crypto.randomUUID()
      : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
          (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)
        );
  }
  function formPayload(form) {
    const out = {};
    for (const el of form.elements) {
      if (!el.name || el.type === "password") continue;
      out[el.name] = el.type === "checkbox" ? el.checked : el.value;
    }
    return out;
  }
  function fillForm(form, payload) {
    for (const [k, v] of Object.entries(payload || {})) {
      const el = form.elements[k];
      if (!el || el.type === "password") continue;
      if (el.type === "checkbox") el.checked = v === true || v === "on";
      else el.value = v ?? "";
    }
    window.TBPhoneMask?.refresh(form, { preserveLegacy: false });
  }
  function draftStatus(form, text) {
    let s = form.querySelector(".draft-status");
    if (!s) {
      s = document.createElement("p");
      s.className = "draft-status muted small";
      form.appendChild(s);
    }
    s.textContent = text;
  }
  function attachDraft(form, entityType, entityId, existing) {
    if (document.body.classList.contains("crm-readonly")) return;
    form._draft = {
      key: existing?.draft_key || newDraftKey(),
      version: existing?.version || 0,
      id: existing?.id || null,
      entityId: entityId || null,
      timer: null,
      saving: false,
      again: false
    };
    if (form._draftWired) return;
    form._draftWired = true;
    const sched = () => {
      const st = form._draft;
      if (!st) return;
      clearTimeout(st.timer);
      st.timer = setTimeout(() => saveDraft(form, entityType), 1200);
    };
    form.addEventListener("input", sched);
    form.addEventListener("change", sched);
  }
  async function saveDraft(form, entityType, retry) {
    const st = form._draft;
    if (!st) return;
    if (st.saving) {
      st.again = true;
      return;
    }
    const payload = formPayload(form);
    if (!Object.values(payload).some((v) => typeof v === "string" && v.trim())) return;
    st.saving = true;
    try {
      const r = await api("/api/crm/drafts", {
        method: "PUT",
        body: JSON.stringify({ entityType, draftKey: st.key, entityId: st.entityId, version: st.version, payload })
      });
      if (form._draft !== st) return;
      st.version = r.version;
      st.id = r.id;
      draftStatus(
        form,
        "Черновик сохранён в " + new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })
      );
    } catch (e) {
      if (!retry && /изменился/i.test(e.message)) {
        try {
          const q = st.entityId
            ? "entity_type=" + entityType + "&entity_id=" + encodeURIComponent(st.entityId)
            : "draft_key=" + st.key;
          const cur = await api("/api/crm/drafts?" + q);
          st.version = cur?.version || 0;
          st.id = cur?.id || st.id;
          st.saving = false;
          return saveDraft(form, entityType, true);
        } catch {}
      }
      draftStatus(form, "Черновик не сохранён: " + e.message);
    } finally {
      st.saving = false;
      if (st.again) {
        st.again = false;
        saveDraft(form, entityType);
      }
    }
  }
  async function dropDraft(form) {
    const st = form && form._draft;
    if (!st) return;
    clearTimeout(st.timer);
    form._draft = null;
    let id = st.id;
    if (!id && st.version === 0) return;
    if (!id) {
      try {
        const cur = await api("/api/crm/drafts?draft_key=" + st.key);
        id = cur?.id;
      } catch {}
    }
    if (id) await api("/api/crm/drafts/" + encodeURIComponent(id), { method: "DELETE" }).catch(() => {});
  }
  function draftTitle(x) {
    const p = x.draft_payload || {};
    if (x.entity_type === "deal" && x.entity_id) {
      const d = deals.find((y) => y.id === x.entity_id);
      return "Изменения сделки" + (d ? " · " + (d.client?.name || "") + " · " + (d.destination || "") : "");
    }
    if (x.entity_type === "client" && x.entity_id) {
      const c = clients.find((y) => y.id === x.entity_id);
      return "Изменения клиента" + (c ? " · " + (c.name || "") : "");
    }
    const who = p.newClientName || p.name || clients.find((c) => c.id === p.clientId)?.name || "";
    return (
      (draftLabels[x.entity_type] || "Черновик") +
      [who, p.destination]
        .filter(Boolean)
        .map((v) => " · " + v)
        .join("")
    );
  }
  async function loadDrafts() {
    const slot = $("#draftsPanel");
    if (!slot) return;
    try {
      const r = await api("/api/crm/drafts");
      const items = (r.items || []).filter((x) => ["deal", "client"].includes(x.entity_type));
      slot.hidden = !items.length;
      slot.innerHTML = items.length
        ? '<div class="panelhead"><h2>Незавершённые черновики</h2><span class="muted small">хранятся 30 дней</span></div>' +
          items
            .map(
              (x) =>
                '<div class="draft-row"><div><b>' +
                esc(draftTitle(x)) +
                "</b><small>изменён " +
                shortDate(x.updated_at) +
                " в " +
                new Date(x.updated_at).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) +
                '</small></div><div class="draft-actions"><button class="soft" data-draft-open="' +
                esc(x.id) +
                '">Продолжить</button><button class="quiet" data-draft-delete="' +
                esc(x.id) +
                '">Удалить</button></div></div>'
            )
            .join("")
        : "";
      slot._items = items;
    } catch {
      slot.hidden = true;
    }
  }
  async function openDraft(x) {
    if (x.entity_type === "deal" && !x.entity_id) return newDeal(x);
    if (x.entity_type === "client" && !x.entity_id) {
      view("clients");
      return openClientCreateForm(x);
    }
    if (x.entity_type === "deal") {
      await openDeal(x.entity_id);
      return editDealForm(currentDeal, x);
    }
    if (x.entity_type === "client") {
      await openClient(x.entity_id);
      const det = $("#clientProfileForm")?.closest("details");
      if (det) det.open = true;
    }
  }
  // Passport data is not allowed in CRM (ТЗ): warn as soon as something like a passport number is typed.
  const PII_RE = /паспорт|\b\d{2}\s?\d{2}\s?№?\s?\d{6}\b|\b\d{2}\s?№\s?\d{7}\b/i;
  function piiNote() {
    return '<p class="pii-note muted small">Не вносите паспортные данные: CRM не предназначена для их хранения.</p>';
  }
  document.addEventListener("input", (e) => {
    const el = e.target;
    if (!el.matches || !el.matches("[data-pii-check]")) return;
    let w = el.parentElement.querySelector(".pii-warning");
    const bad = PII_RE.test(el.value);
    if (bad && !w) {
      w = document.createElement("p");
      w.className = "pii-warning";
      w.textContent = "Похоже на паспортные данные. Удалите их: хранить паспортные данные в CRM нельзя.";
      el.insertAdjacentElement("afterend", w);
    } else if (!bad && w) w.remove();
  });
  // Soft duplicate hints for a client being typed in.
  let dupTimer = null;
  function watchDuplicates(form, slot, onUse, excludeId) {
    const run = async () => {
      const v = formPayload(form);
      const phone = v.newClientPhone ?? v.phone ?? "",
        email = v.newClientEmail ?? v.email ?? "",
        name = v.newClientName ?? v.name ?? "";
      if (!phone && !email && !name) {
        slot.innerHTML = "";
        return;
      }
      try {
        const r = await api("/api/crm/clients/duplicates?" + new URLSearchParams({ phone, email, name }));
        const items = (r.items || []).filter((c) => c.id !== excludeId);
        slot.innerHTML = items.length
          ? '<div class="dup-hint"><b>Похоже, такой клиент уже есть:</b>' +
            items
              .map(
                (c) =>
                  '<div class="dup-row"><span>' +
                  esc(c.name || "Без имени") +
                  " · " +
                  esc(c.phone || c.email || "") +
                  " <small>(" +
                  { phone: "тот же телефон", email: "тот же email", name: "то же имя" }[c.match] +
                  ')</small></span><button type="button" class="quiet" data-use-client="' +
                  esc(c.id) +
                  '">' +
                  (onUse ? "Выбрать" : "Открыть") +
                  "</button></div>"
              )
              .join("") +
            "</div>"
          : "";
        slot
          .querySelectorAll("[data-use-client]")
          .forEach((b) =>
            b.addEventListener("click", () => (onUse ? onUse(b.dataset.useClient) : openClient(b.dataset.useClient)))
          );
      } catch {}
    };
    form.addEventListener("input", (e) => {
      if (!/phone|email|name/i.test(e.target.name || "")) return;
      clearTimeout(dupTimer);
      dupTimer = setTimeout(run, 500);
    });
  }
  let deals = [],
    clients = [],
    tasks = [],
    currentDeal = null,
    finance = null,
    clientProfile = null,
    crmRole = null;
  let crmAccessCanWrite = false,
    crmAccessUserId = null,
    dealOpenRequest = 0;
  function notice(t) {
    const n = $("#notice");
    n.textContent = t;
    n.hidden = false;
    n.scrollIntoView({ block: "nearest" });
  }
  function view(name) {
    if (name !== "detail") {
      dealOpenRequest++;
      $("#dealHistoryDialog")?.close();
    }
    if (name === "settings") {
      location.href = "/cabinet#settingsPanel";
      return;
    }
    if (!$("#" + name + "View")) name = "today";
    if (name === "tasks" && !$("#todayView").hidden) taskGroupFilter = "all";
    $$(".view").forEach((x) => (x.hidden = true));
    $("#" + name + "View").hidden = false;
    $$("nav button").forEach((x) =>
      x.classList.toggle(
        "active",
        x.dataset.view === name ||
          ((name === "detail" || name === "inbox") && x.dataset.view === "deals") ||
          (name === "tasks" && x.dataset.view === "today")
      )
    );
    if (name !== "detail" && location.hash !== "#" + name) history.replaceState(null, "", "#" + name);
    if (name === "today") loadToday();
    if (name === "deals") renderDeals();
    if (name === "clients") renderClients();
    if (name === "tasks") {
      renderTasks();
      if (!taskGroupsLoading) reloadTaskGroups();
    }
    if (name === "inbox") loadInbox();
    if (name === "reports") loadReports(reportPeriod.from, reportPeriod.to);
    if (name === "settings") loadSettings();
  }
  function plural(n, one, few, many) {
    const a = Math.abs(n) % 100,
      b = a % 10;
    return a > 10 && a < 20 ? many : b > 1 && b < 5 ? few : b === 1 ? one : many;
  }
  function shortDate(v) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(v || ""))) return String(v).slice(8, 10) + "." + String(v).slice(5, 7);
    return v ? new Date(v).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" }) : "";
  }
  function monthName(v) {
    return v ? new Date(v).toLocaleDateString("ru-RU", { month: "long" }) : "";
  }
  function travellers(d) {
    if (!d.adults && !d.children) return "";
    return (d.adults ?? 0) + (d.children ? "+" + d.children : " взр");
  }
  function isoStart(v) {
    const t = String(v || "").trim();
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + "-" + m[2] + "-" + m[3];
    m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    return m ? m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0") : "";
  }
  function dayStart(v) {
    const x = new Date(v);
    x.setHours(0, 0, 0, 0);
    return x.getTime();
  }
  let taskTimeZone = "Europe/Moscow";
  function timeInOrg(value, timeZone = taskTimeZone) {
    return new Date(value).toLocaleTimeString("ru-RU", { timeZone, hour: "2-digit", minute: "2-digit" });
  }
  function taskDay(value, timeZone = taskTimeZone) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
        .formatToParts(new Date(value))
        .map((p) => [p.type, p.value])
    );
    return parts.year + "-" + parts.month + "-" + parts.day;
  }
  function shiftTaskDay(value, days) {
    const d = new Date(value + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
  function taskDueLabel(dueAt, dueOn, now = Date.now()) {
    if (!dueAt && !dueOn) return { tone: "muted", label: "Без срока", detail: "Без срока" };
    const today = taskDay(now),
      day = dueOn || taskDay(dueAt);
    const dateLabel = day === today ? "Сегодня" : day === shiftTaskDay(today, 1) ? "Завтра" : shortDate(day);
    const text = dateLabel + (dueOn ? "" : ", " + timeInOrg(dueAt));
    return (dueOn ? dueOn < today : new Date(dueAt).getTime() < now)
      ? { tone: "red", label: "Просрочено", detail: "Просрочено · " + text.toLowerCase() }
      : { tone: day === today ? "purple" : "muted", label: text, detail: text };
  }
  const taskClockIcon =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  const taskNoneIcon =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>';
  const taskCalendarIcon =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18"/></svg>';
  const dealArrowIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>';
  const dealPlusIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  function dealWriteAllowed(d) {
    if (!crmAccessCanWrite || document.body.classList.contains("crm-readonly")) return false;
    return crmRole === "admin" || (crmRole === "manager" && (!d.managerId || d.managerId === crmAccessUserId));
  }
  function isActiveDeal(d) {
    return !["completed", "refused"].includes(d.stage);
  }
  function quickActionButton(action, label, icon) {
    return (
      '<button type="button" class="deal-quick-action" data-deal-action="' +
      action +
      '" title="' +
      esc(label) +
      '" aria-label="' +
      esc(label) +
      '">' +
      icon +
      "</button>"
    );
  }
  function dealTaskStatus(d) {
    const t = d.signals?.nextTask;
    const state = t
      ? taskDueLabel(t.dueAt, t.dueOn)
      : { tone: isActiveDeal(d) ? "amber" : "muted", label: "Нет задач" };
    const action = t
      ? quickActionButton("tasks", "Открыть задачи", dealArrowIcon)
      : dealWriteAllowed(d) && isActiveDeal(d)
        ? quickActionButton("task-add", "Добавить задачу", dealPlusIcon)
        : "";
    return (
      '<span class="deal-task-controls"><span class="deal-task-indicator task-tone-' +
      state.tone +
      '" title="' +
      esc(t ? t.text + " · " + state.detail : state.label) +
      '">' +
      (t ? taskClockIcon : taskNoneIcon) +
      esc(state.label) +
      "</span>" +
      action +
      "</span>"
    );
  }
  function dealChip(d) {
    const s = d.signals || {},
      now = Date.now();
    if (
      s.customerBalance > 0 &&
      s.nextCustomerPlanDueAt &&
      ["booking", "payment", "awaiting_departure"].includes(d.stage)
    )
      return ["amber", "Доплата до " + shortDate(s.nextCustomerPlanDueAt), "payment"];
    if (s.shareViews24h >= 3)
      return ["green", "Открыл " + s.shareViews24h + " " + plural(s.shareViews24h, "раз", "раза", "раз")];
    if (s.lastSentAt && !s.shareViews && now - new Date(s.lastSentAt).getTime() >= 48 * 3600e3) {
      const days = Math.floor((now - new Date(s.lastSentAt).getTime()) / 864e5);
      return ["amber", "Не открыта " + days + " " + plural(days, "день", "дня", "дней")];
    }
    if (d.stage === "new_lead" && !s.lastSentAt)
      return s.linkedCollections > 0 ? ["purple", "Отправить подборку", "next"] : ["purple", "Нужна подборка", "next"];
    if (s.shareViews > 0)
      return ["green", "Открыта " + s.shareViews + " " + plural(s.shareViews, "раз", "раза", "раз")];
    if (d.stage === "booking") return ["purple", "Получить оплату", "payment"];
    if (d.stage === "payment" && s.customerBalance > 0) return ["amber", "Ожидает оплаты", "payment"];
    if (d.stage === "awaiting_departure" && s.customerBalance === 0) return ["green", "Оплачено"];
    if (s.nextTask?.text)
      return ["purple", s.nextTask.text.length > 30 ? s.nextTask.text.slice(0, 29).trim() + "…" : s.nextTask.text];
    return null;
  }
  function dealChipMarkup(d, chip) {
    if (!chip) return "";
    const action = chip[2];
    const canJump =
      dealWriteAllowed(d) &&
      isActiveDeal(d) &&
      (action === "next" || (action === "payment" && d.saleAmount != null && Number(d.signals?.customerBalance) > 0));
    if (canJump) {
      const title = action === "payment" ? "Открыть форму платежа" : "Открыть следующий шаг";
      return (
        '<button type="button" class="chip chip-' +
        chip[0] +
        ' deal-signal-action" data-deal-action="' +
        action +
        '" title="' +
        title +
        '" aria-label="' +
        esc(chip[1] + ". " + title) +
        '">' +
        "<span>" +
        esc(chip[1]) +
        "</span>" +
        dealArrowIcon +
        "</button>"
      );
    }
    return '<span class="chip chip-' + chip[0] + '">' + esc(chip[1]) + "</span>";
  }
  function dealMeta(d) {
    const parts = [d.destination || "Направление не указано"];
    if (d.dateFrom && d.dateTo) parts.push(shortDate(d.dateFrom) + "–" + shortDate(d.dateTo));
    else if (d.dateFrom) parts.push(monthName(d.dateFrom));
    parts.push(travellers(d));
    return parts.join(" · ");
  }
  function dealCard(d) {
    const chip = dealChip(d);
    return (
      '<article class="deal-card" data-deal="' +
      esc(d.id) +
      '" tabindex="0"><div class="deal-name"><span class="tb10-av" aria-hidden="true">' +
      esc((d.client?.name || "К").trim().charAt(0).toUpperCase()) +
      "</span><span>" +
      esc(d.client?.name || "Клиент") +
      "</span>" +
      '</div><div class="deal-meta">' +
      esc(dealMeta(d)) +
      '</div><div class="deal-price">' +
      money(d.saleAmount ?? d.budget) +
      "</div>" +
      dealChipMarkup(d, chip) +
      '<div class="deal-task-strip">' +
      dealTaskStatus(d) +
      "</div>" +
      "</article>"
    );
  }
  let dealMode = "kanban",
    dealFilterValues = {},
    managerNames = {},
    dealQuick = "active",
    dealPage = 1,
    dealPageSize = 10,
    dealSort = "updated",
    dealSortDirection = "desc",
    dealRequest = 0,
    dealSummary = null,
    boardPages = {},
    boardLoading = new Set();
  const quickFilters = [
    ["active", "Активные"],
    ["no_tasks", "Без задач"],
    ["overdue", "Просрочено"],
    ["payment_due", "Ожидают доплаты"],
    ["departure", "Скоро вылет"],
    ["all", "Все, включая архив"]
  ];
  const dealColumns = [
    ["client", "Клиент"],
    ["stage", "Этап"],
    ["destination", "Направление"],
    ["departure", "Вылет"],
    ["people", "Туристы"],
    ["amount", "Сумма"],
    ["source", "Источник"],
    ["manager", "Ответственный"],
    ["task", "Задача"],
    ["signal", "Сигнал / шаг"],
    ["hotel", "Отель"],
    ["paid", "Оплачено туристом"],
    ["balance", "Остаток туриста"],
    ["plan", "Срок доплаты"]
  ];
  const defaultDealColumns = dealColumns.slice(0, 10).map(([key]) => key);
  let selectedDealColumns = [...defaultDealColumns];
  function dealColumnKey() {
    return crmMe?.id ? "tb-crm-deal-columns-v1:" + crmMe.id : null;
  }
  function loadDealColumnPrefs() {
    try {
      const key = dealColumnKey(),
        stored = key ? JSON.parse(localStorage.getItem(key) || "null") : null;
      if (Array.isArray(stored))
        selectedDealColumns = dealColumns.map(([k]) => k).filter((k) => k === "client" || stored.includes(k));
    } catch {}
  }
  function dealQuery(options = {}) {
    const q = new URLSearchParams({
      mode: options.mode || dealMode,
      page: String(options.page || dealPage),
      limit: String((options.mode || dealMode) === "kanban" ? 20 : dealPageSize),
      quick: dealQuick,
      sort: dealSort,
      direction: dealSortDirection
    });
    const f = dealFilterValues,
      stage = options.stage || f.stage;
    if (stage) q.set("stage", stage);
    for (const k of ["manager", "departureFrom", "departureTo", "destination", "source"]) if (f[k]) q.set(k, f[k]);
    return q.toString();
  }
  async function reloadDeals(reset = false) {
    if (reset) dealPage = 1;
    const request = ++dealRequest;
    boardPages = {};
    boardLoading = new Set();
    $("#dealsView").setAttribute("aria-busy", "true");
    try {
      let d = await api("/api/crm/deals?" + dealQuery());
      if (request !== dealRequest) return;
      if (dealMode === "table" && dealPage > Math.max(1, Math.ceil(d.total / dealPageSize))) {
        dealPage = Math.max(1, Math.ceil(d.total / dealPageSize));
        d = await api("/api/crm/deals?" + dealQuery());
        if (request !== dealRequest) return;
      }
      deals = d.items || [];
      dealSummary = d;
      taskTimeZone = d.timeZone || taskTimeZone;
      populateDealFilters();
      renderDeals();
    } catch (e) {
      if (request === dealRequest) notice(e.message);
    } finally {
      if (request === dealRequest) $("#dealsView").removeAttribute("aria-busy");
    }
  }
  async function loadMoreBoard(stage) {
    if (boardLoading.has(stage) || dealMode !== "kanban") return;
    const request = dealRequest,
      page = (boardPages[stage] || 1) + 1;
    boardLoading.add(stage);
    renderDeals();
    try {
      const d = await api("/api/crm/deals?" + dealQuery({ stage, page, mode: "kanban" }));
      if (request !== dealRequest) return;
      if (Number(d.total) !== Number(dealSummary?.stages?.[stage]?.count || 0)) {
        await reloadDeals();
        return;
      }
      boardPages[stage] = page;
      deals = [...new Map([...deals, ...(d.items || [])].map((x) => [x.id, x])).values()];
      if (dealSummary?.stages) dealSummary.stages[stage] = d.stages?.[stage] || { count: 0, amount: 0 };
      // If the underlying stage shrank, reload rather than showing a stale count or a dead button.
      if (
        (d.items || []).length === 0 ||
        deals.filter((x) => x.stage === stage).length < Math.min(page * 20, Number(d.total))
      ) {
        await reloadDeals();
        return;
      }
    } catch (e) {
      if (request === dealRequest) notice(e.message);
    } finally {
      if (request === dealRequest) {
        boardLoading.delete(stage);
        renderDeals();
      }
    }
  }
  function dealCell(d, key) {
    const chip = dealChip(d),
      sig = d.signals || {},
      value = (v) => esc(v || "—");
    switch (key) {
      case "client":
        return "<b>" + value(d.client?.name || "Клиент") + "</b>";
      case "stage":
        return value(stageName(d.stage));
      case "destination":
        return value(d.destination);
      case "departure":
        return d.dateFrom ? esc(shortDate(d.dateFrom) + (d.dateTo ? "–" + shortDate(d.dateTo) : "")) : "—";
      case "people":
        return value(travellers(d));
      case "amount":
        return money(d.saleAmount ?? d.budget);
      case "source":
        return value(sourceNames[d.source] || d.source);
      case "manager":
        return d.managerId
          ? value(managerNames[d.managerId] || "Назначен")
          : '<span class="chip chip-muted">Без ответственного</span>';
      case "task":
        return dealTaskStatus(d);
      case "signal":
        return dealChipMarkup(d, chip) || "—";
      case "hotel":
        return value(d.hotel);
      case "paid":
        return money(d.customerPaid);
      case "balance":
        return money(sig.customerBalance);
      case "plan":
        return sig.nextCustomerPlanDueAt ? esc(shortDate(sig.nextCustomerPlanDueAt)) : "—";
      default:
        return "—";
    }
  }
  function dealTableHead(key, label) {
    if (!["departure", "amount"].includes(key)) return '<th data-deal-col="' + key + '">' + esc(label) + "</th>";
    const active = dealSort === key;
    return (
      '<th data-deal-col="' +
      key +
      '" aria-sort="' +
      (active ? (dealSortDirection === "asc" ? "ascending" : "descending") : "none") +
      '"><button type="button" class="deal-sort" data-deal-sort="' +
      key +
      '">' +
      esc(label) +
      (active ? (dealSortDirection === "asc" ? " ↑" : " ↓") : " ↕") +
      "</button></th>"
    );
  }
  function paginationMarkup(total) {
    const pages = Math.max(1, Math.ceil(total / dealPageSize)),
      start = total ? (dealPage - 1) * dealPageSize + 1 : 0;
    const keys = [
      ...new Set([1, dealPage - 1, dealPage, dealPage + 1, pages].filter((x) => x >= 1 && x <= pages))
    ].sort((a, b) => a - b);
    const btn = (p, label, disabled = false) =>
      '<button type="button" class="deal-page' +
      (p === dealPage && label === String(p) ? " current" : "") +
      '" data-deal-page="' +
      p +
      '"' +
      (disabled ? " disabled" : "") +
      (p === dealPage && label === String(p) ? ' aria-current="page"' : "") +
      ">" +
      label +
      "</button>";
    let numbers = "",
      previous = 0;
    for (const p of keys) {
      if (previous && p - previous > 1) numbers += "<span>…</span>";
      numbers += btn(p, String(p));
      previous = p;
    }
    return (
      '<div class="deal-pagination"><span>' +
      start +
      "–" +
      Math.min(total, dealPage * dealPageSize) +
      " из " +
      total +
      ' сделок</span><nav aria-label="Страницы сделок">' +
      btn(dealPage - 1, "‹", dealPage <= 1) +
      numbers +
      btn(dealPage + 1, "›", dealPage >= pages) +
      '</nav><label>На странице <select id="dealPageSize">' +
      [10, 25, 50, 100]
        .map((n) => '<option value="' + n + '"' + (n === dealPageSize ? " selected" : "") + ">" + n + "</option>")
        .join("") +
      "</select></label></div>"
    );
  }
  function renderDeals() {
    if (!dealSummary) return;
    const managerLabel =
      dealFilterValues.manager === "none"
        ? "без ответственного"
        : dealFilterValues.manager
          ? managerNames[dealFilterValues.manager] || "выбранный менеджер"
          : crmRole === "admin"
            ? "все менеджеры"
            : "доступные сделки";
    const total = Number(dealSummary.total || 0);
    $("#dealSummary").textContent =
      total +
      " " +
      plural(total, "сделка", "сделки", "сделок") +
      " · " +
      money(dealSummary.amount) +
      " · " +
      managerLabel;
    $("#dealQuickFilters").innerHTML =
      '<span class="deal-quick-label">Быстрые отборы</span>' +
      quickFilters
        .map(
          ([key, label]) =>
            '<button type="button" class="deal-quick' +
            (dealQuick === key ? " active" : "") +
            '" data-deal-quick="' +
            key +
            '" aria-pressed="' +
            (dealQuick === key) +
            '">' +
            esc(label) +
            "<span>" +
            Number(dealSummary.counts?.[key] || 0) +
            "</span></button>"
        )
        .join("");
    const columns = dealFilterValues.stage
      ? stages.filter(([k]) => k === dealFilterValues.stage)
      : dealQuick === "all"
        ? stages
        : stages.filter(([k]) => !["completed", "refused"].includes(k));
    if (dealMode === "kanban") {
      const scroll = $("#kanban").scrollLeft;
      const columnScroll = Object.fromEntries(
        $$("#kanban [data-stage]").map((col) => [
          col.dataset.stage,
          col.querySelector(".kanban-card-list")?.scrollTop || 0
        ])
      );
      $("#kanban").innerHTML = columns
        .map(([key, label]) => {
          const list = deals.filter((d) => d.stage === key),
            meta = dealSummary.stages?.[key] || { count: 0, amount: 0 };
          return (
            '<section class="kanban-col" data-stage="' +
            key +
            '"><div class="colhead"><strong>' +
            label +
            "</strong><small>" +
            meta.count +
            " · " +
            money(meta.amount) +
            '</small></div><div class="kanban-card-list">' +
            (list.map(dealCard).join("") || '<div class="kanban-empty">Нет сделок</div>') +
            "</div>" +
            (list.length < meta.count
              ? '<button type="button" class="quiet deal-board-more" data-board-more="' +
                key +
                '"' +
                (boardLoading.has(key) ? " disabled" : "") +
                ">" +
                (boardLoading.has(key) ? "Загружаем…" : "Показать ещё (" + (meta.count - list.length) + ")") +
                "</button>"
              : "") +
            "</section>"
          );
        })
        .join("");
      $("#kanban").scrollLeft = scroll;
      $$("#kanban [data-stage]").forEach((col) => {
        col.querySelector(".kanban-card-list").scrollTop = columnScroll[col.dataset.stage] || 0;
      });
    } else {
      const visible = dealColumns.filter(([key]) => selectedDealColumns.includes(key));
      $("#dealTable").innerHTML =
        (deals.length
          ? '<div class="deal-table-scroll"><table class="deal-table"><thead><tr>' +
            visible.map(([key, label]) => dealTableHead(key, label)).join("") +
            "</tr></thead><tbody>" +
            deals
              .map(
                (d) =>
                  '<tr data-deal="' +
                  esc(d.id) +
                  '" tabindex="0">' +
                  visible.map(([key]) => '<td data-deal-col="' + key + '">' + dealCell(d, key) + "</td>").join("") +
                  "</tr>"
              )
              .join("") +
            "</tbody></table></div>"
          : '<div class="empty">Сделок по выбранным фильтрам нет</div>') + paginationMarkup(total);
    }
    $("#kanban").hidden = dealMode !== "kanban";
    $("#dealTable").hidden = dealMode !== "table";
    $("#dealColumnsButton").hidden = dealMode !== "table";
    $$("#dealsView [data-deal-mode]").forEach((b) => b.classList.toggle("active", b.dataset.dealMode === dealMode));
  }
  function populateDealFilters() {
    const f = $("#dealFilters");
    if (!f) return;
    const stageSel = f.elements.stage;
    if (stageSel.options.length < 2)
      stageSel.insertAdjacentHTML(
        "beforeend",
        stages.map(([k, n]) => '<option value="' + k + '">' + n + "</option>").join("")
      );
    const sources = [...new Set([...(dealSummary?.sources || []), f.elements.source.value].filter(Boolean))].sort();
    const srcSel = f.elements.source,
      cur = srcSel.value;
    srcSel.innerHTML =
      '<option value="">Все источники</option>' +
      sources.map((x) => '<option value="' + esc(x) + '">' + esc(sourceNames[x] || x) + "</option>").join("");
    srcSel.value = cur;
  }
  function closeDealColumns() {
    $("#dealColumnsMenu").hidden = true;
    $("#dealColumnsButton").setAttribute("aria-expanded", "false");
  }
  function showDealColumns() {
    const menu = $("#dealColumnsMenu");
    if (!menu.hidden) {
      closeDealColumns();
      return;
    }
    const field = ([key, label]) =>
      '<label><input type="checkbox" name="column" value="' +
      key +
      '"' +
      (selectedDealColumns.includes(key) ? " checked" : "") +
      (key === "client" ? " disabled" : "") +
      ">" +
      esc(label) +
      "</label>";
    menu.innerHTML =
      '<form id="dealColumnsForm"><div class="deal-columns-heading"><h3>Колонки таблицы</h3><button type="button" class="quiet" data-close-columns aria-label="Закрыть">×</button></div>' +
      '<p class="muted">Настройка сохраняется для вас на этом устройстве.</p><div class="deal-columns-grid"><div><p>Основные поля</p>' +
      dealColumns.slice(0, 10).map(field).join("") +
      "</div><div><p>Дополнительные</p>" +
      dealColumns.slice(10).map(field).join("") +
      '</div></div><div class="deal-columns-actions"><button type="button" class="quiet" id="dealColumnsDefault">По умолчанию</button><button type="button" class="quiet" data-close-columns>Отмена</button><button class="primary">Сохранить</button></div></form>';
    menu.hidden = false;
    $("#dealColumnsButton").setAttribute("aria-expanded", "true");
    $("#dealColumnsDefault").onclick = () =>
      menu.querySelectorAll("input[name=column]").forEach((x) => (x.checked = defaultDealColumns.includes(x.value)));
    $("#dealColumnsForm").onsubmit = (e) => {
      e.preventDefault();
      selectedDealColumns = ["client", ...new FormData(e.target).getAll("column").filter((k) => k !== "client")];
      try {
        const key = dealColumnKey();
        if (key) localStorage.setItem(key, JSON.stringify(selectedDealColumns));
      } catch {}
      closeDealColumns();
      renderDeals();
    };
  }
  const taskGroups = [
    ["overdue", "Просроченные"],
    ["today", "Сегодня"],
    ["tomorrow", "Завтра"],
    ["later", "Позже"],
    ["no_due", "Без срока"]
  ];
  const TASK_PREVIEW_LIMIT = 2,
    TASK_PAGE_SIZE = 20;
  let taskGroupCounts = null,
    taskGroupRows = {},
    taskGroupFilter = "all",
    taskGroupsLoading = false,
    taskGroupError = "",
    taskGroupRequest = 0;
  let expandedTaskGroups = new Set(
    window.matchMedia("(max-width: 760px)").matches ? ["overdue"] : ["overdue", "today", "tomorrow"]
  );
  function allTaskCount() {
    return Object.values(taskGroupCounts || {}).reduce((sum, count) => sum + count, 0);
  }
  function taskGroupsAreCurrent(data) {
    return taskGroups.every(([key]) => Number(data.counts?.[key]) === Number(taskGroupCounts?.[key]));
  }
  function updateTaskRows() {
    tasks = taskGroups.flatMap(([key]) => taskGroupRows[key] || []);
  }
  function taskGroupFooter(key) {
    const count = taskGroupCounts[key],
      shown = (taskGroupRows[key] || []).length;
    return shown < count
      ? '<div class="task-group-footer"><button type="button" class="secondary" data-task-more="' +
          key +
          '">Показать ещё ' +
          Math.min(TASK_PAGE_SIZE, count - shown) +
          " " +
          plural(Math.min(TASK_PAGE_SIZE, count - shown), "задачу", "задачи", "задач") +
          '</button><small class="muted">Осталось ' +
          (count - shown) +
          "</small></div>"
      : "";
  }
  function taskGroupPanel(key, label) {
    const count = taskGroupCounts[key],
      rows = taskGroupRows[key] || [];
    const expanded = expandedTaskGroups.has(key);
    return (
      '<section class="panel task-group" data-task-group="' +
      key +
      '"><button type="button" class="task-group-heading" data-task-toggle="' +
      key +
      '" aria-expanded="' +
      expanded +
      '" aria-controls="taskGroupBody-' +
      key +
      '"><span class="task-group-label">' +
      esc(label) +
      '<span class="task-count task-count-' +
      key +
      '">' +
      count +
      '</span></span><span class="task-group-meta">' +
      (expanded ? '<small class="muted">Показано ' + rows.length + " из " + count + "</small>" : "") +
      '<svg viewBox="0 0 24 24" class="task-group-chevron" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span></button>' +
      '<div class="task-group-body" id="taskGroupBody-' +
      key +
      '"' +
      (expanded ? "" : " hidden") +
      '><div class="task-group-rows tasklist">' +
      (rows.length ? rows.map(todayTaskRow).join("") : '<div class="empty">В этой группе нет задач</div>') +
      "</div>" +
      taskGroupFooter(key) +
      "</div></section>"
    );
  }
  function renderTasks() {
    const slot = $("#tasksList");
    if (!taskGroupCounts) {
      $("#taskGroupSummary").textContent = "";
      $("#taskGroupFilters").innerHTML = "";
      slot.innerHTML = taskGroupError
        ? '<div class="panel"><p class="error">' +
          esc(taskGroupError) +
          '</p><button class="secondary" type="button" data-task-retry>Повторить</button></div>'
        : '<div class="panel empty">Загружаем задачи…</div>';
      return;
    }
    const total = allTaskCount();
    $("#taskGroupSummary").innerHTML =
      "<strong>Открытых задач: " +
      total +
      "</strong><small>Часовой пояс организации: " +
      esc(taskTimeZone) +
      "</small>";
    const filters = $("#taskGroupFilters"),
      left = filters.scrollLeft;
    filters.innerHTML = [["all", "Все"], ...taskGroups]
      .map(([key, label]) => {
        const active = taskGroupFilter === key;
        return (
          '<button type="button" class="deal-quick' +
          (active ? " active" : "") +
          '" data-task-filter="' +
          key +
          '" aria-pressed="' +
          active +
          '">' +
          esc(label) +
          "<span>" +
          (key === "all" ? total : taskGroupCounts[key]) +
          "</span></button>"
        );
      })
      .join("");
    filters.scrollLeft = left;
    slot.innerHTML =
      (taskGroupError
        ? '<div class="task-group-refresh-error" role="alert">' +
          esc(taskGroupError) +
          ' <button class="quiet" type="button" data-task-retry>Обновить</button></div>'
        : "") +
      (total === 0 && taskGroupFilter === "all"
        ? '<div class="panel empty">Открытых задач нет</div>'
        : taskGroups
            .filter(([key]) => taskGroupFilter === "all" || taskGroupFilter === key)
            .map(([key, label]) => taskGroupPanel(key, label))
            .join(""));
  }
  async function reloadTaskGroups() {
    const request = ++taskGroupRequest;
    taskGroupsLoading = true;
    taskGroupError = "";
    try {
      const data = await api("/api/crm/tasks?status=open&grouped=1&limit=" + TASK_PREVIEW_LIMIT);
      if (request !== taskGroupRequest) return;
      if (!data.counts || !Array.isArray(data.items)) throw Error("Не удалось получить группы задач.");
      const initial = !taskGroupCounts;
      taskGroupCounts = Object.fromEntries(taskGroups.map(([key]) => [key, Number(data.counts[key] || 0)]));
      taskGroupRows = Object.fromEntries(
        taskGroups.map(([key]) => [key, data.items.filter((t) => t.due_group === key)])
      );
      taskTimeZone = data.timeZone || taskTimeZone;
      if (initial && !taskGroupCounts.overdue && taskGroupCounts.today) expandedTaskGroups.add("today");
      updateTaskRows();
      renderTasks();
    } catch (e) {
      if (request === taskGroupRequest) {
        taskGroupError = e.message;
        renderTasks();
      }
    } finally {
      if (request === taskGroupRequest) taskGroupsLoading = false;
    }
  }
  async function loadMoreTasks(key, button) {
    if (taskGroupsLoading || button.disabled) return;
    const request = taskGroupRequest,
      shown = taskGroupRows[key]?.length || 0;
    button.disabled = true;
    const previousLabel = button.textContent;
    button.textContent = "Загружаем…";
    try {
      const data = await api(
        "/api/crm/tasks?status=open&grouped=1&group=" +
          encodeURIComponent(key) +
          "&limit=" +
          TASK_PAGE_SIZE +
          "&offset=" +
          shown
      );
      if (request !== taskGroupRequest) return;
      if (
        !taskGroupsAreCurrent(data) ||
        data.timeZone !== taskTimeZone ||
        data.items.some((t) => t.due_group !== key || tasks.some((old) => old.id === t.id)) ||
        (!data.items.length && shown < taskGroupCounts[key])
      ) {
        await reloadTaskGroups();
        return;
      }
      taskGroupRows[key] = [...taskGroupRows[key], ...data.items];
      updateTaskRows();
      // Keep any open editor, scroll position and current group while appending rows.
      const panel = $('[data-task-group="' + key + '"]');
      if (panel && button.isConnected) {
        panel.querySelector(".task-group-rows").insertAdjacentHTML("beforeend", data.items.map(todayTaskRow).join(""));
        panel.querySelector(".task-group-meta small").textContent =
          "Показано " + taskGroupRows[key].length + " из " + taskGroupCounts[key];
        const footer = panel.querySelector(".task-group-footer");
        if (footer) footer.outerHTML = taskGroupFooter(key);
        panel.querySelector("[data-task-more]")?.focus({ preventScroll: true });
      } else renderTasks();
    } catch (e) {
      if (request === taskGroupRequest) {
        button.disabled = false;
        button.textContent = previousLabel;
        notice(e.message);
      }
    }
  }
  $("#taskGroupFilters").addEventListener("click", (e) => {
    const b = e.target.closest("[data-task-filter]");
    if (!b) return;
    taskGroupFilter = b.dataset.taskFilter;
    if (taskGroupFilter !== "all") expandedTaskGroups.add(taskGroupFilter);
    renderTasks();
    const active = $('[data-task-filter="' + taskGroupFilter + '"]');
    active?.focus({ preventScroll: true });
  });
  $("#tasksList").addEventListener("click", (e) => {
    const retry = e.target.closest("[data-task-retry]");
    if (retry) return reloadTaskGroups();
    const more = e.target.closest("[data-task-more]");
    if (more) return loadMoreTasks(more.dataset.taskMore, more);
    const toggle = e.target.closest("[data-task-toggle]");
    if (!toggle) return;
    const key = toggle.dataset.taskToggle;
    const body = $("#taskGroupBody-" + key);
    const expanded = body.hidden;
    if (expanded) expandedTaskGroups.add(key);
    else expandedTaskGroups.delete(key);
    toggle.setAttribute("aria-expanded", String(expanded));
    body.hidden = !expanded;
    const meta = toggle.querySelector(".task-group-meta");
    meta.querySelector("small")?.remove();
    if (expanded)
      meta.insertAdjacentHTML(
        "afterbegin",
        '<small class="muted">Показано ' +
          (taskGroupRows[key] || []).length +
          " из " +
          taskGroupCounts[key] +
          "</small>"
      );
  });
  let todayData = null;
  function renderToday() {}
  function signalCard(x) {
    const name = x.client_name || "Клиент",
      dest = x.destination || "",
      p = x.payload || {};
    let tone = "purple",
      title = name,
      sub = dest;
    if (x.type === "share_many_opens") {
      tone = "green";
      title =
        name +
        ": " +
        (p.views24h || p.views) +
        " " +
        plural(p.views24h || p.views, "открытие", "открытия", "открытий") +
        " подборки за сутки";
      sub = (dest ? dest + " · " : "") + "стоит позвонить сейчас";
    } else if (x.type === "share_not_opened") {
      tone = "amber";
      const days = Math.max(2, Math.floor((Date.now() - new Date(p.sentAt || x.created_at).getTime()) / 864e5));
      title = name + ": подборка не открыта";
      sub = (dest ? dest + " · " : "") + "отправлена " + days + " " + plural(days, "день", "дня", "дней") + " назад";
    } else if (x.type === "share_first_opened") {
      tone = "green";
      title = name + ": первое открытие подборки";
      sub = (dest ? dest + " · " : "") + shortDate(x.created_at);
    } else if (x.type === "contact_clicked") {
      tone = "green";
      title = name + ": переход к контактам агентства";
      sub = (dest ? dest + " · " : "") + shortDate(x.created_at);
    } else if (x.type === "request_received") {
      tone = "purple";
      title = name + ": новая заявка с подборки";
      sub = (dest ? dest + " · " : "") + shortDate(x.created_at);
    }
    return (
      '<div class="signal signal-' +
      tone +
      '"' +
      (x.deal_id ? ' data-deal="' + esc(x.deal_id) + '" tabindex="0"' : "") +
      "><b>" +
      esc(title) +
      "</b><span>" +
      esc(sub) +
      "</span></div>"
    );
  }
  function taskCanWrite(t, detail = false) {
    if (document.body.classList.contains("crm-readonly") || (!detail && !crmAccessCanWrite)) return false;
    if (detail && crmRole === "manager" && crmMe?.id)
      return (
        t.assignee_id === crmMe.id ||
        (!t.assignee_id && (!currentDeal?.managerId || currentDeal.managerId === crmMe.id))
      );
    return true;
  }
  function taskRescheduleButton(t, iconOnly = false) {
    return (
      '<button type="button" class="quiet task-reschedule" data-task-reschedule="' +
      esc(t.id) +
      '" title="Перенести задачу" aria-label="Перенести задачу">' +
      taskCalendarIcon +
      (iconOnly ? "" : "<span>Перенести</span>") +
      "</button>"
    );
  }
  function todayTaskRow(t) {
    const due = taskDueLabel(t.due_at, t.due_on);
    const ctx = [t.client_name, t.destination].filter(Boolean).join(" · ");
    const canWrite = taskCanWrite(t);
    return (
      '<div class="task-row' +
      (due.tone === "red" ? " overdue" : "") +
      '" data-task-row="' +
      esc(t.id) +
      '"><label>' +
      '<input type="checkbox" data-task="' +
      esc(t.id) +
      '" data-task-version="' +
      esc(t.version) +
      '" aria-label="Завершить задачу"' +
      (canWrite ? "" : " disabled") +
      ">" +
      '<span><span class="task-title">' +
      esc(t.text) +
      '</span><br><span class="task-sub">' +
      esc(due.detail) +
      (ctx ? " · " + esc(ctx) : "") +
      (t.deal_id && !t.deal_manager_id ? " · сделка без ответственного" : "") +
      "</span></span></label>" +
      (canWrite ? taskRescheduleButton(t, true) : "") +
      (t.deal_id
        ? '<button type="button" class="quiet small" data-deal="' + esc(t.deal_id) + '">Сделка →</button>'
        : "") +
      "</div>"
    );
  }
  function renderTodayHeading() {
    const title = $("#todayTitle");
    if (!title) return;
    const now = new Date(),
      hour = Number(
        new Intl.DateTimeFormat("en-US", { timeZone: taskTimeZone, hour: "2-digit", hourCycle: "h23" }).format(now)
      ),
      firstName = ($("#userName")?.textContent || "").trim().split(/\s+/)[0];
    const greeting = hour < 5 ? "Доброй ночи" : hour < 12 ? "Доброе утро" : hour < 18 ? "Добрый день" : "Добрый вечер";
    const dateLine = now.toLocaleDateString("ru-RU", {
      timeZone: taskTimeZone,
      weekday: "long",
      day: "numeric",
      month: "long"
    });
    const eyebrow = $("#todayDate");
    if (eyebrow) eyebrow.textContent = dateLine.charAt(0).toUpperCase() + dateLine.slice(1);
    title.textContent = firstName ? greeting + ", " + firstName : "Сегодня";
  }
  async function loadToday() {
    loadDrafts();
    renderTodayHeading();
    try {
      todayData = await api("/api/crm/today");
      const d = todayData;
      taskTimeZone = d.timeZone || taskTimeZone;
      renderTodayHeading();
      const now = Date.now(),
        today = taskDay(now);
      const list = (d.tasks || []).filter((t) =>
        t.due_group
          ? ["overdue", "today", "no_due"].includes(t.due_group)
          : !t.due_at || (t.due_on || taskDay(t.due_at)) <= today || new Date(t.due_at).getTime() < now
      );
      const later = d.taskCounts
        ? Number(d.taskCounts.tomorrow || 0) + Number(d.taskCounts.later || 0)
        : (d.tasks || []).length - list.length;
      const hiddenToday = d.taskCounts
        ? Math.max(
            0,
            Number(d.taskCounts.overdue || 0) +
              Number(d.taskCounts.today || 0) +
              Number(d.taskCounts.no_due || 0) -
              list.length
          )
        : 0;
      $("#todayTasks").innerHTML =
        (list.map(todayTaskRow).join("") || '<div class="empty">На сегодня задач нет</div>') +
        (hiddenToday > 0
          ? '<button type="button" class="quiet" data-view="tasks">Ещё ' +
            hiddenToday +
            " " +
            plural(hiddenToday, "открытая задача", "открытые задачи", "открытых задач") +
            " →</button>"
          : "") +
        (later > 0
          ? '<button type="button" class="quiet" data-view="tasks">Ещё ' +
            later +
            " " +
            plural(later, "задача", "задачи", "задач") +
            " на будущие дни →</button>"
          : "");
      $("#todaySignals").innerHTML =
        (d.signals || []).slice(0, 12).map(signalCard).join("") || '<div class="empty">Новых сигналов нет</div>';
      $("#todayPayments").innerHTML =
        (d.upcomingPayments || [])
          .filter((p) => p.direction === "customer_to_agency")
          .slice(0, 6)
          .map(
            (p) =>
              '<div class="compact-row" data-deal="' +
              esc(p.deal_id) +
              '"><div><strong>' +
              paymentRubles(p.amount == null ? null : Number(p.amount)) +
              "</strong><br><small>до " +
              shortDate(p.due_at) +
              "</small></div></div>"
          )
          .join("") || '<div class="empty">Ближайших оплат нет</div>';
      $("#todayDepartures").innerHTML =
        (d.upcomingDepartures || [])
          .slice(0, 6)
          .map(
            (x) =>
              '<div class="compact-row" data-deal="' +
              esc(x.id) +
              '"><div><strong>' +
              esc(x.destination || "Тур") +
              "</strong><br><small>вылет " +
              shortDate(x.date_from) +
              "</small></div><b>" +
              money(x.sale_amount) +
              "</b></div>"
          )
          .join("") || '<div class="empty">В ближайшие 14 дней вылетов нет</div>';
      const badge = $("#inboxCount");
      if (badge) {
        badge.hidden = !d.inboxCount;
        badge.textContent = d.inboxCount || "";
      }
    } catch (e) {
      $("#todayTasks").textContent = e.message;
    }
  }
  function openClientCreateForm(draft) {
    const slot = $("#clientCreateSlot");
    slot.innerHTML =
      '<form id="clientCreateForm" class="panel inline-form"><div class="panelhead"><h2>Новый клиент</h2><button type="button" class="quiet" id="cancelClientCreate">Закрыть</button></div><label>Имя<input name="name" maxlength="150" autocomplete="name"></label><div class="formrow"><label>Телефон<input name="phone" maxlength="80" autocomplete="tel"></label><label>Email<input name="email" type="email" maxlength="150" autocomplete="email"></label></div><div id="clientDupHint"></div><label>Источник обращения<input name="source" maxlength="100" placeholder="Сайт, рекомендация, звонок"></label><button class="primary">Создать клиента</button></form>';
    const form = $("#clientCreateForm");
    if (draft) fillForm(form, draft.draft_payload);
    attachDraft(form, "client", null, draft);
    watchDuplicates(form, $("#clientDupHint"));
    if (draft) form.elements.name.dispatchEvent(new Event("input", { bubbles: true }));
    $("#cancelClientCreate").onclick = () => {
      slot.innerHTML = "";
      loadDrafts();
    };
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      try {
        const created = await api("/api/crm/clients", { method: "POST", body: JSON.stringify(v) });
        await dropDraft(form);
        slot.innerHTML = "";
        await load();
        await openClient(created.id);
        notice("Клиент создан.");
      } catch (err) {
        if (err.data?.clientId) {
          $("#clientDupHint").innerHTML =
            '<div class="dup-hint"><b>' +
            esc(err.message) +
            '.</b> <button type="button" class="quiet" id="openDupClient">Открыть карточку</button></div>';
          $("#openDupClient").onclick = async () => {
            await dropDraft(form);
            slot.innerHTML = "";
            openClient(err.data.clientId);
          };
        } else notice(err.message);
      }
    });
  }

  function renderClients() {
    const q = $("#clientSearch").value.toLowerCase();
    const list = clients.filter((c) => (c.name + " " + c.phone + " " + c.email).toLowerCase().includes(q));
    $("#clientsList").innerHTML =
      list
        .map((c) => {
          const archived = !!c.profile?.archivedAt;
          return (
            '<div class="client-row ' +
            (archived ? "client-row-archived" : "") +
            '" data-client="' +
            esc(c.id) +
            '"><div><div class="client-name">' +
            esc(c.name || "Без имени") +
            '</div><div class="client-sub">' +
            esc(c.phone || "") +
            " · " +
            esc(c.email || "") +
            '</div></div><span class="tag ' +
            (archived ? "tag-archived" : "") +
            '">' +
            (archived ? "В архиве" : "Карточка клиента →") +
            "</span></div>"
          );
        })
        .join("") || '<div class="empty">Клиенты не найдены</div>';
  }
  async function loadAllClients() {
    const first = await api("/api/crm/clients?limit=100");
    const items = first.items || [];
    const pages = Math.ceil(Number(first.total || items.length) / 100);
    // Keep imported clients available to the existing search and deal client selector.
    for (let page = 2; page <= pages; page += 5) {
      const batch = await Promise.all(
        Array.from({ length: Math.min(5, pages - page + 1) }, (_, index) =>
          api("/api/crm/clients?limit=100&page=" + (page + index))
        )
      );
      for (const result of batch) items.push(...(result.items || []));
    }
    return { ...first, items: [...new Map(items.map((client) => [client.id, client])).values()] };
  }
  async function load() {
    try {
      const [, c] = await Promise.all([reloadDeals(), loadAllClients(), reloadTaskGroups()]);
      clients = c.items || [];
      crmRole = c.role || crmRole;
      populateDealFilters();
      renderDeals();
      renderClients();
      if (!$("#todayView").hidden) loadToday();
    } catch (e) {
      notice(e.message);
    }
  }
  function paymentDirection(k) {
    return (
      {
        customer_to_agency: "Клиент → агентство",
        agency_to_customer: "Возврат клиенту",
        agency_to_operator: "Агентство → оператор",
        operator_to_agency: "Возврат от оператора"
      }[k] || k
    );
  }
  let planDetailsOpen = false;
  function wireFinance() {
    $("#planDetails")?.addEventListener("toggle", (e) => {
      planDetailsOpen = e.currentTarget.open;
    });
    const pf = $("#planForm");
    if (pf)
      pf.addEventListener("submit", async (e) => {
        e.preventDefault();
        const v = Object.fromEntries(new FormData(pf));
        v.amount = Math.round(Number(v.amount) * 100);
        v.dueAt = new Date(v.dueAt + "T12:00:00").toISOString();
        try {
          await api("/api/crm/deals/" + encodeURIComponent(currentDeal.id) + "/payment-plans", {
            method: "POST",
            body: JSON.stringify(v)
          });
          await refreshDeal();
        } catch (err) {
          notice(err.message);
        }
      });
    wireCustomerPlan();
    wirePaymentForm();
    $("#refreshFinance")?.addEventListener("click", () => refreshDeal());
    $("#closeSettlement")?.addEventListener("click", async () => {
      const amount = prompt("Итоговая сумма расчёта с оператором, ₽");
      if (amount === null) return;
      const n = Number(amount);
      if (!Number.isFinite(n) || n < 0) return notice("Введите корректную сумму");
      const comment = prompt("Комментарий (необязательно)") || "";
      try {
        await api("/api/crm/deals/" + encodeURIComponent(currentDeal.id) + "/operator-settlement/close", {
          method: "POST",
          body: JSON.stringify({ finalAmount: Math.round(n * 100), confirm: true, comment })
        });
        await refreshDeal();
      } catch (e) {
        notice(e.message);
      }
    });
    $("#reopenSettlement")?.addEventListener("click", async () => {
      const reason = prompt("Причина переоткрытия расчёта");
      if (!reason) return;
      try {
        await api("/api/crm/deals/" + encodeURIComponent(currentDeal.id) + "/operator-settlement/reopen", {
          method: "POST",
          body: JSON.stringify({ reason })
        });
        await refreshDeal();
      } catch (e) {
        notice(e.message);
      }
    });
  }
  const paymentRubles = (kopecks) =>
    kopecks == null
      ? "—"
      : new Intl.NumberFormat("ru-RU", {
          minimumFractionDigits: kopecks % 100 ? 2 : 0,
          maximumFractionDigits: 2
        }).format(kopecks / 100) + " ₽";
  function wirePaymentForm() {
    const form = $("#paymentForm"),
      helpers = window.TBCrmPaymentPreview;
    if (!form || !helpers) return;
    const dealId = currentDeal.id,
      snapshot = finance,
      amount = form.elements.amount,
      direction = form.elements.direction,
      reason = form.elements.reason,
      reasonLabel = form.querySelector("[data-payment-reason-label]"),
      reasonWrap = form.querySelector("[data-payment-reason]"),
      shortcut = $("#paymentFullBalance"),
      preview = $("#paymentForecast"),
      error = $("#paymentFormError"),
      save = form.querySelector('button[type="submit"]'),
      close = $("#closePaymentForm"),
      toggle = $("#togglePaymentForm");
    let submitting = false,
      state;
    function update() {
      const parsed = helpers.parseRubles(amount.value);
      state = helpers.paymentPreview(snapshot, direction.value, parsed);
      const needsReason = state.refund || state.closed;
      reasonWrap.hidden = !needsReason;
      reason.required = needsReason;
      reason.disabled = !needsReason || submitting;
      reasonLabel.textContent = state.refund
        ? state.closed
          ? "Причина возврата и переоткрытия расчёта"
          : "Причина возврата"
        : "Причина переоткрытия расчёта";
      shortcut.hidden = state.shortcut == null;
      if (state.shortcut != null) shortcut.textContent = "Весь остаток " + paymentRubles(state.shortcut);
      shortcut.disabled = submitting;
      const invalid =
        amount.value && parsed == null ? "Укажите положительную сумму с точностью до копеек." : state.error || "";
      amount.setCustomValidity(invalid);
      error.textContent =
        invalid ||
        (state.closed
          ? "Расчёт с оператором закрыт. После сохранения он будет переоткрыт по указанной причине."
          : state.forecast?.balance < 0 && !state.refund
            ? "Платёж превышает остаток. Проверьте сумму."
            : "");
      error.hidden = !error.textContent;
      error.classList.toggle("error", !!invalid);
      error.classList.toggle("payment-warning", !invalid && !!error.textContent);
      if (state.forecast) {
        const { netPaid, balance } = state.forecast;
        const paidLabel = state.operator ? "Оплачено оператору" : "Внесено";
        const balanceLabel =
          balance == null
            ? "Остаток не определён"
            : balance < 0
              ? "Переплата: " + paymentRubles(-balance)
              : "Остаток: " + paymentRubles(balance);
        preview.innerHTML =
          '<small>После сохранения (предварительно)</small><div class="payment-forecast-values"><b class="green-text">' +
          paidLabel +
          ": " +
          esc(paymentRubles(netPaid)) +
          '</b><b class="' +
          (balance == null ? "muted" : balance === 0 ? "green-text" : "task-tone-amber") +
          '">' +
          esc(balanceLabel) +
          "</b></div>";
      } else {
        preview.textContent = state.closed
          ? "Прогноз недоступен для закрытого расчёта."
          : state.error
            ? "Проверьте сумму."
            : "Введите сумму, чтобы увидеть расчёт после сохранения.";
      }
      save.disabled = submitting || !!invalid;
    }
    direction.addEventListener("change", () => {
      // A value from one financial flow must never be copied inadvertently to another.
      amount.value = "";
      reason.value = "";
      update();
    });
    amount.addEventListener("input", update);
    shortcut.addEventListener("click", () => {
      if (submitting || state.shortcut == null) return;
      amount.value = helpers.amountForInput(state.shortcut);
      update();
      amount.focus();
    });
    close.addEventListener("click", () => {
      if (submitting) return;
      $("#paymentFormSlot").hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      toggle.focus();
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (submitting || currentDeal?.id !== dealId || !snapshot.paymentPermissions?.[direction.value]) return;
      update();
      const parsed = helpers.parseRubles(amount.value);
      if (parsed == null || state.error || !form.reportValidity()) return;
      const v = Object.fromEntries(new FormData(form));
      v.amount = parsed;
      v.paidAt = new Date(v.paidAt + "T12:00:00").toISOString();
      if (state.closed && !state.refund) {
        v.settlementReopenReason = v.reason;
        delete v.reason;
      }
      if (state.closed && state.refund) v.settlementReopenReason = v.reason;
      submitting = true;
      save.disabled = true;
      shortcut.disabled = true;
      close.disabled = true;
      toggle.disabled = true;
      // Disable input controls while the one real POST is pending. The payload is already captured.
      [...form.elements].forEach((el) => {
        el.disabled = true;
      });
      try {
        await api("/api/crm/deals/" + encodeURIComponent(dealId) + "/payments", {
          method: "POST",
          body: JSON.stringify(v)
        });
        if (currentDeal?.id === dealId && !$("#detailView").hidden) await refreshDeal();
        await load();
      } catch (err) {
        if (!form.isConnected) return;
        submitting = false;
        [...form.elements].forEach((el) => {
          el.disabled = false;
        });
        toggle.disabled = false;
        update();
        error.textContent = err.message;
        error.hidden = false;
        error.classList.add("error");
        error.classList.remove("payment-warning");
      }
    });
    update();
  }
  function wireCustomerPlan() {
    const form = $("#customerPlanForm");
    if (!form || !currentDeal) return;
    const sale = Number(currentDeal.saleAmount);
    const el = form.elements;
    const rub = (k) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(k / 100);
    const parts = () => {
      const raw = String(el.percent.value).trim();
      const pct = raw === "" ? null : Number(raw);
      if (pct == null || !Number.isFinite(pct) || pct < 0 || pct > 100) return null;
      const prepay = Math.round((sale * pct) / 100);
      return { pct, prepay, final: sale - prepay };
    };
    const recalc = () => {
      const x = parts();
      el.percent.setCustomValidity(x || String(el.percent.value).trim() === "" ? "" : "Процент от 0 до 100");
      el.prepayAmount.value = x ? rub(x.prepay) : "";
      el.finalPercent.value = x ? 100 - x.pct + " %" : "";
      el.finalAmount.value = x ? rub(x.final) : "";
      el.prepayDue.required = !!(x && x.prepay > 0);
      el.prepayDue.disabled = !!(x && x.prepay === 0);
      el.finalDue.required = !!(x && x.final > 0);
      el.finalDue.disabled = !!(x && x.final === 0);
    };
    el.percent.addEventListener("input", recalc);
    recalc();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const x = parts();
      if (!x) return notice("Процент предоплаты должен быть от 0 до 100.");
      const current = customerPlanParts(finance || {});
      const due = (v) => new Date(v + "T12:00:00").toISOString();
      const apply = async (existing, amount, dueValue, comment) => {
        if (amount > 0) {
          if (!dueValue) throw new Error("Укажите дату «Оплатить до».");
          if (existing)
            return api("/api/crm/payment-plans/" + encodeURIComponent(existing.id), {
              method: "PATCH",
              body: JSON.stringify({ version: existing.version, amount, dueAt: due(dueValue), comment })
            });
          return api("/api/crm/deals/" + encodeURIComponent(currentDeal.id) + "/payment-plans", {
            method: "POST",
            body: JSON.stringify({ direction: "customer_to_agency", amount, dueAt: due(dueValue), comment })
          });
        }
        if (existing)
          return api("/api/crm/payment-plans/" + encodeURIComponent(existing.id), {
            method: "PATCH",
            body: JSON.stringify({ version: existing.version, cancel: true, reason: "Изменён план платежей" })
          });
      };
      try {
        await apply(current.prepay, x.prepay, el.prepayDue.value, PREPAY_MARK + " " + x.pct + "%");
        await apply(current.final, x.final, el.finalDue.value, FINAL_MARK);
        await refreshDeal();
      } catch (err) {
        notice(err.message);
        await refreshDeal();
      }
    });
  }
  let financeExpanded = false;
  function openFinanceFull() {
    if (financeExpanded || !finance) return;
    financeExpanded = true;
    loadFinance(currentDeal.id);
  }
  async function refreshDeal() {
    if (currentDeal) await openDeal(currentDeal.id);
  }
  function dayMonth(v) {
    return new Date(v).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  }
  function dateRange(a, b) {
    if (!a) return "";
    const x = new Date(a),
      y = b ? new Date(b) : null;
    if (!y) return dayMonth(a) + " " + x.getFullYear();
    if (x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth())
      return x.getDate() + "–" + dayMonth(b) + " " + y.getFullYear();
    return (
      dayMonth(a) +
      (x.getFullYear() === y.getFullYear() ? "" : " " + x.getFullYear()) +
      " – " +
      dayMonth(b) +
      " " +
      y.getFullYear()
    );
  }
  function dueText(v, dueOn) {
    if (!v) return "без срока";
    return shortDate(dueOn || taskDay(v)) + (dueOn ? "" : ", " + timeInOrg(v));
  }
  function eventText(e) {
    const p = e.payload || {},
      m = (v) => money(v);
    switch (e.type) {
      case "deal_created":
        return e.source === "website" || p.source === "website" ? "заявка с сайта" : "сделка создана";
      case "request_received":
        return "заявка с сайта";
      case "request_repeated":
        return "повторная заявка";
      case "collection_sent":
        return "подборка отправлена";
      case "collection_saved":
        return "подборка сохранена" + (p.title ? ": «" + p.title + "»" : "");
      case "collection_offers_added":
        return "в подборку добавлены варианты: " + (Number(p.added) || 0) + (p.total ? " (всего " + p.total + ")" : "");
      case "share_first_opened":
        return "клиент открыл подборку";
      case "contact_clicked":
        return "клиент нажал на контакт в подборке";
      case "deal_collection_linked":
        return "подборка привязана к сделке";
      case "deal_collection_unlinked":
        return "подборка отвязана от сделки";
      case "deal_tour_snapshot_saved":
        return "тур сохранён в сделке";
      case "invoice_generated":
        return "выставлен счёт № " + (p.number || "") + (p.amount != null ? " на " + money(p.amount) : "");
      case "contract_generated":
        return "сформирован договор № " + (p.number || "") + (p.format === "pdf" ? " (PDF)" : " (Word)");
      case "deal_updated":
        return "изменены параметры сделки";
      case "deal_manager_changed":
        return p.newManagerId || p.to
          ? "назначен ответственный" +
              (managerNames[p.newManagerId || p.to] ? ": " + managerNames[p.newManagerId || p.to] : "")
          : "ответственный снят";
      case "deal_stage_changed": {
        const to = p.newStage || p.stage,
          from = p.previousStage,
          back = stages.findIndex((x) => x[0] === to) < stages.findIndex((x) => x[0] === from) && to !== "refused";
        if (back) return "возврат на этап «" + stageName(to) + "»" + (p.reason ? ": " + p.reason : "");
        return (
          {
            collection_sent: "подборка отправлена",
            discussion: "обсуждение с клиентом",
            booking: "тур забронирован",
            payment: "начата оплата",
            awaiting_departure: "оплачено полностью, ждём вылета",
            completed:
              p.source === "payment_recalculation" ? "оплачено полностью, сделка завершена" : "туристы вернулись",
            refused: "отказ" + (p.reason ? ": " + p.reason : "")
          }[to] || "этап: " + stageName(to)
        );
      }
      case "payment_recorded":
        return (
          {
            customer_to_agency: "оплата от туриста ",
            agency_to_operator: "оплата оператору ",
            agency_to_customer: "возврат туристу ",
            operator_to_agency: "возврат от оператора "
          }[p.direction] + m(p.amount)
        );
      case "payment_voided":
        return "платёж " + m(p.amount) + " аннулирован" + (p.reason ? ": " + p.reason : "");
      case "payment_plan_created":
        return "план оплаты " + m(p.amount) + (p.dueAt ? " до " + shortDate(p.dueAt) : "");
      case "payment_plan_updated":
        return "план оплаты изменён";
      case "payment_plan_cancelled":
        return "план оплаты отменён";
      case "first_response_recorded":
        return "зафиксирован первый ответ клиенту";
      case "task_created":
        return "создана задача";
      case "task_updated":
        if (p.deadlineChanged)
          return (
            "перенесён срок задачи" +
            (p.text ? " «" + p.text + "»" : "") +
            ": " +
            dueText(p.previousDueAt, p.previousDueOn) +
            " → " +
            dueText(p.dueAt, p.dueOn)
          );
        return p.completed
          ? "задача выполнена" +
              (p.text ? " «" + p.text + "»" : "") +
              (p.contactOutcome ? " · " + contactOutcomeLabel(p.contactOutcome) : "") +
              (p.result ? " · Результат: " + p.result : "")
          : "задача обновлена";
      case "operator_settlement_closed":
        return "расчёт с оператором закрыт";
      case "operator_settlement_reopened":
        return "расчёт с оператором переоткрыт";
      case "clients_merged":
        return "карточки клиента объединены";
      default:
        return e.type;
    }
  }
  function tourMarkup(d) {
    const s = d.tour?.snapshot || {};
    const hotel = s.hotel || s.hotelName || s.name || s.title;
    const stars = s.stars || s.category;
    const meal = s.meal || s.food || s.board;
    const nights = s.nights;
    const city = s.departureCity || s.cityFrom || s.from;
    const start =
      isoStart(s.date || s.dateFrom || s.departureDate) || (d.dateFrom ? String(d.dateFrom).slice(0, 10) : "");
    const line1 = [hotel, stars ? stars + "★" : "", meal].filter(Boolean).join(" · ");
    const line2 = [
      start ? (s.noFlight === true ? "начало " : "вылет ") + shortDate(start) : "",
      nights ? nights + " " + plural(Number(nights), "ночь", "ночи", "ночей") : "",
      s.noFlight === true ? "без перелёта" : city && d.destination ? city + " → " + d.destination : city || "",
      travellers(d) + (d.children ? "" : "")
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      '<section class="panel deal-block"><div class="panelhead"><h2>Тур</h2><button class="quiet" id="editTourSnapshot">' +
      (d.tour
        ? (d.collections || []).some((c) => (c.offers || []).length)
          ? "Выбрать другой вариант / изменить"
          : "Изменить"
        : "Выбрать тур") +
      "</button></div>" +
      (d.tour
        ? '<p class="tour-main">' + esc(line1 || "Тур сохранён") + '</p><p class="muted">' + esc(line2) + "</p>"
        : '<p class="muted">Тур ещё не выбран. Он понадобится для перехода на этап «Бронь».</p>') +
      '<p class="muted">Туроператор: ' +
      esc(d.operator || "не указан") +
      " · номер брони: " +
      esc(d.bookingNumber || "—") +
      "</p>" +
      ((d.collections || []).length
        ? '<p class="muted small deal-collections">Подборки: ' +
          d.collections
            .map(
              (c) =>
                (c.collection_id
                  ? '<a href="/c/' +
                    encodeURIComponent(c.collection_id) +
                    '" target="_blank" rel="noopener">' +
                    esc(c.title_snapshot || "Подборка") +
                    "</a>"
                  : esc(c.title_snapshot || "Подборка")) +
                (c.sent_at ? " (" + shortDate(c.sent_at) + ")" : " (не отправлена)")
            )
            .join(", ") +
          "</p>"
        : "") +
      '<div id="tourSnapshotSlot"></div></section>'
    );
  }
  function paymentMethod(m) {
    return { card: "карта", bank: "перевод", transfer: "перевод", cash: "наличные" }[m] || m || "способ не указан";
  }
  function nearestPlan(f, dir) {
    return (f.plans || [])
      .filter((p) => p.direction === dir && p.balance > 0 && ["expected", "partial"].includes(p.status))
      .sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt))[0];
  }
  function paymentFormMarkup(f) {
    const directions = [
      ["customer_to_agency", "Оплата от туриста"],
      ["agency_to_operator", "Оплата оператору"],
      ["agency_to_customer", "Возврат туристу"],
      ["operator_to_agency", "Возврат от оператора"]
    ].filter(([key]) => f.paymentPermissions?.[key] === true);
    if (!directions.length) return '<p class="muted">Запись платежей недоступна с текущими правами.</p>';
    return (
      '<button type="button" class="primary" id="togglePaymentForm" aria-expanded="false" aria-controls="paymentFormSlot">＋ Внести оплату</button>' +
      '<div id="paymentFormSlot" hidden><form id="paymentForm" class="inline-form payment-entry-form">' +
      '<div class="payment-form-heading"><h3>Внести оплату</h3><button type="button" class="quiet" id="closePaymentForm" aria-label="Закрыть форму платежа">×</button></div>' +
      '<label>Операция<select name="direction">' +
      directions.map(([key, label]) => '<option value="' + key + '">' + label + "</option>").join("") +
      "</select></label>" +
      '<div class="payment-amount-row"><div class="payment-amount-field"><label>Сумма, ₽<input name="amount" type="number" min="0.01" step="0.01" inputmode="decimal" required></label>' +
      '<button type="button" class="secondary payment-full-balance" id="paymentFullBalance" hidden>Весь остаток</button></div>' +
      '<label>Дата<input name="paidAt" type="date" required value="' +
      esc(taskDay(Date.now())) +
      '"></label></div>' +
      '<label>Способ оплаты<input name="method" placeholder="Перевод, карта, наличные"></label>' +
      '<label data-payment-reason hidden><span data-payment-reason-label>Причина возврата</span><input name="reason" maxlength="1000" disabled></label>' +
      '<p id="paymentFormError" role="status" hidden></p><div class="payment-form-footer"><div class="payment-forecast" id="paymentForecast" aria-live="polite"></div>' +
      '<button type="submit" class="primary">Сохранить платёж</button></div></form></div>'
    );
  }
  function paymentsMarkup(d, f) {
    const c = f.customer || {},
      o = f.operator || {},
      cm = f.commission || {};
    const cp = nearestPlan(f, "customer_to_agency"),
      op = nearestPlan(f, "agency_to_operator");
    const isAdmin = crmRole === "admin";
    return (
      '<section class="panel deal-block"><div class="panelhead"><h2>Оплаты</h2><button class="quiet" id="refreshFinance">Обновить</button></div><div class="pay-tiles"><div class="pay-tile"><small>Стоимость</small><strong>' +
      paymentRubles(d.saleAmount ?? c.amountDue) +
      '</strong></div><div class="pay-tile green"><small>Внесено туристом</small><strong>' +
      paymentRubles(c.netPaid) +
      '</strong></div><div class="pay-tile ' +
      (c.balance == null ? "" : Number(c.balance) !== 0 ? "amber" : "green") +
      '"><small>' +
      (c.balance == null
        ? "Остаток не определён"
        : Number(c.balance) < 0
          ? "Переплата"
          : Number(c.balance) > 0
            ? "Остаток" + (cp ? " до " + shortDate(cp.dueAt) : "")
            : "Оплачено полностью") +
      "</small><strong>" +
      paymentRubles(c.balance == null ? null : Math.abs(c.balance)) +
      '</strong></div></div><div class="pay-row"><span>Оплачено туроператору' +
      (Number(o.balance) > 0
        ? '<small class="muted"> · осталось ' +
          paymentRubles(o.balance) +
          (op ? " до " + shortDate(op.dueAt) : "") +
          "</small>"
        : "") +
      "</span><b>" +
      paymentRubles(o.netPaid ?? 0) +
      '</b></div><div class="pay-row"><span>' +
      (cm.actualConfirmed ? "Комиссия агентства" : "Ожидаемая комиссия") +
      '</span><b class="green-text">' +
      paymentRubles(cm.actual ?? cm.expected) +
      "</b></div>" +
      paymentFormMarkup(f) +
      '<h3 class="sub-h">Платежи</h3><div id="paymentHistory">' +
      ((f.payments || [])
        .map(
          (p) =>
            '<div class="pay-item' +
            (p.voided_at ? " voided" : "") +
            '"><div><b>' +
            paymentRubles(p.amount) +
            "</b> · " +
            shortDate(p.paid_at) +
            "<small>" +
            esc(paymentDirection(p.direction)) +
            " · " +
            esc(paymentMethod(p.method)) +
            (p.voided_at ? " · аннулирован" + (p.void_reason ? ": " + esc(p.void_reason) : "") : "") +
            "</small></div>" +
            (isAdmin && f.paymentPermissions?.customer_to_agency === true && !p.voided_at
              ? '<button class="quiet danger-text" data-void-payment="' + esc(p.id) + '">Аннулировать</button>'
              : "") +
            "</div>"
        )
        .join("") || '<p class="muted">Платежей пока нет</p>') +
      "</div>" +
      '<details class="more" id="planDetails"' +
      (planDetailsOpen ? " open" : "") +
      "><summary>План платежей</summary>" +
      customerPlanMarkup(d, f) +
      operatorPlanMarkup(f) +
      "</details></section>"
    );
  }
  // Customer plan = prepayment + remaining payment, stored as two customer_to_agency plans marked by comment.
  const PREPAY_MARK = "Предоплата",
    FINAL_MARK = "Полная оплата";
  function customerPlanParts(f) {
    const active = (f.plans || []).filter((p) => p.direction === "customer_to_agency" && p.status !== "cancelled");
    const prepay = active.find((p) => String(p.comment || "").startsWith(PREPAY_MARK)) || null;
    const final = active.find((p) => String(p.comment || "").startsWith(FINAL_MARK)) || null;
    const other = active.filter((p) => p !== prepay && p !== final);
    return { prepay, final, other };
  }
  function planStatusLine(p) {
    return (
      '<small class="muted plan-paid">' +
      (p.status === "paid"
        ? "Оплачено полностью"
        : "Оплачено " + paymentRubles(p.paid) + " · остаток " + paymentRubles(p.balance)) +
      "</small>"
    );
  }
  function customerPlanMarkup(d, f) {
    const { prepay, final, other } = customerPlanParts(f);
    const sale = d.saleAmount == null ? null : Number(d.saleAmount);
    const percent =
      prepay && sale ? Math.round((Number(prepay.amount) / sale) * 100) : prepay ? "" : final && !prepay ? 0 : "";
    const dateValue = (p) => (p ? isoDate(p.dueAt) : "");
    return (
      '<div class="plan-block"><h3 class="sub-h">План платежей от туриста</h3>' +
      (sale == null
        ? '<p class="muted">Сначала укажите стоимость продажи в блоке «Тур из подборки»: суммы считаются от неё.</p>'
        : '<form id="customerPlanForm" class="inline-form plan-form"><div class="formrow three">' +
          '<label>Процент предоплаты<input name="percent" type="number" min="0" max="100" step="1" required value="' +
          esc(percent) +
          '"></label><label>Сумма, ₽<input name="prepayAmount" readonly tabindex="-1"></label>' +
          '<label>Оплатить до<input name="prepayDue" type="date" value="' +
          esc(dateValue(prepay)) +
          '"></label></div>' +
          (prepay ? planStatusLine(prepay) : "") +
          '<div class="formrow three"><label>Полная оплата<input name="finalPercent" readonly tabindex="-1"></label>' +
          '<label>Сумма, ₽<input name="finalAmount" readonly tabindex="-1"></label>' +
          '<label>Оплатить до<input name="finalDue" type="date" value="' +
          esc(dateValue(final)) +
          '"></label></div>' +
          (final ? planStatusLine(final) : "") +
          '<p class="muted small">Стоимость тура: ' +
          paymentRubles(sale) +
          '</p><button class="secondary">Сохранить план</button></form>') +
      (other.length
        ? '<div class="plan-other"><small class="muted">Другие платежи туриста по плану:</small>' +
          other
            .map(
              (p) =>
                '<div class="event"><b>' +
                paymentRubles(p.amount) +
                "</b> до " +
                shortDate(p.dueAt) +
                "<small>Оплачено " +
                paymentRubles(p.paid) +
                " · остаток " +
                paymentRubles(p.balance) +
                "</small></div>"
            )
            .join("") +
          "</div>"
        : "") +
      "</div>"
    );
  }
  function operatorPlanMarkup(f) {
    const plans = (f.plans || []).filter((p) => p.direction === "agency_to_operator" && p.status !== "cancelled");
    return (
      '<div class="plan-block"><h3 class="sub-h">Оплата туроператору</h3><div id="paymentPlans">' +
      plans
        .map(
          (p) =>
            '<div class="event"><b>' +
            paymentRubles(p.amount) +
            "</b> до " +
            shortDate(p.dueAt) +
            "<small>Оплачено " +
            paymentRubles(p.paid) +
            " · остаток " +
            paymentRubles(p.balance) +
            "</small></div>"
        )
        .join("") +
      '</div><form id="planForm" class="inline-form"><input type="hidden" name="direction" value="agency_to_operator"><div class="formrow"><label>Сумма, ₽<input name="amount" type="number" min="1" step="1" required></label><label>Оплатить до<input name="dueAt" type="date" required></label></div><button class="secondary">Добавить платёж оператору</button></form><div class="settlement"><div><b>Расчёт с оператором</b><small>' +
      (f.operatorSettlement?.closed ? "Закрыт" : "Открыт") +
      " · итоговая сумма: " +
      paymentRubles(f.operatorSettlement?.finalAmount) +
      "</small></div>" +
      (f.operatorSettlement?.closed
        ? '<button class="secondary" id="reopenSettlement">Переоткрыть</button>'
        : '<button class="secondary" id="closeSettlement">Закрыть расчёт</button>') +
      "</div></div>"
    );
  }
  // ---- Deal card: header, clickable steps, "Сейчас" block, tasks, history ----
  const stageSteps = [
    ["new_lead", "Заявка"],
    ["collection_sent", "Подборка"],
    ["discussion", "Обсуждение"],
    ["booking", "Бронь"],
    ["payment", "Оплата"],
    ["awaiting_departure", "Ожидает вылета"],
    ["completed", "Завершена"]
  ];
  const EARLY_STAGES = ["new_lead", "collection_sent", "discussion"];
  let afterTourSave = null;
  let orgMessengers = {};
  function phoneDigits(v) {
    let x = String(v || "").replace(/\D/g, "");
    if (x.length === 11 && x[0] === "8") x = "7" + x.slice(1);
    if (x.length === 10) x = "7" + x;
    return x;
  }
  const sourceNames = {
    collection: "подборка",
    website_request: "заявка с сайта",
    forwarded_share_request: "заявка по пересланной ссылке",
    manual: "вручную"
  };
  function responseDate(value, timeZone = taskTimeZone) {
    if (!value) return "—";
    return shortDate(taskDay(value, timeZone)) + ", " + timeInOrg(value, timeZone);
  }
  function responseDuration(seconds) {
    if (seconds == null || !Number.isFinite(Number(seconds))) return "—";
    const mins = Math.floor(Math.max(0, Number(seconds)) / 60);
    if (mins < 1) return "менее 1 мин";
    const hours = Math.floor(mins / 60),
      days = Math.floor(hours / 24);
    return (
      (days ? days + " д " : "") + (hours % 24 ? (hours % 24) + " ч " : "") + (mins % 60 ? (mins % 60) + " мин" : "") ||
      "менее 1 мин"
    );
  }
  function dealResponseMarkup(d) {
    if (d.responseTrackingEnabled !== true) return "";
    const answered = d.firstResponseAt;
    const canMark = !answered && dealWriteAllowed(d) && isActiveDeal(d);
    return (
      '<section class="deal-first-response"><div class="response-status ' +
      (answered ? "responded" : "unmarked") +
      '"><div>' +
      (answered
        ? "<b>Первый ответ зафиксирован</b> · " +
          esc(responseDate(answered, d.timeZone || taskTimeZone)) +
          " · через " +
          esc(responseDuration((Date.parse(answered) - Date.parse(d.createdAt)) / 1000))
        : "<b>Первый ответ не зафиксирован</b> · заявка создана в CRM " +
          esc(responseDate(d.createdAt, d.timeZone || taskTimeZone))) +
      "</div>" +
      (canMark
        ? '<button type="button" class="secondary" id="markFirstResponse" aria-expanded="false">Отметить первый ответ</button>'
        : "") +
      "</div>" +
      (canMark
        ? '<form id="firstResponseConfirm" class="response-confirm" hidden><div><h3>Вы уже ответили клиенту?</h3>' +
          "<p>Отмечайте только после разговора или отправки содержательного сообщения. Сохранится время отметки, этап сделки и задачи не изменятся.</p>" +
          '<p class="error" role="alert" hidden></p></div><div class="response-confirm-actions">' +
          '<button type="button" class="quiet" id="cancelFirstResponse">Отмена</button><button type="submit" class="primary">Зафиксировать</button></div></form>'
        : "") +
      "</section>"
    );
  }
  function bindDealResponse(d) {
    const trigger = $("#markFirstResponse"),
      form = $("#firstResponseConfirm");
    if (!trigger || !form) return;
    const toggle = (open) => {
      form.hidden = !open;
      trigger.setAttribute("aria-expanded", String(open));
      if (open) $("#cancelFirstResponse")?.focus();
      else trigger.focus();
    };
    trigger.onclick = () => toggle(form.hidden);
    $("#cancelFirstResponse").onclick = () => toggle(false);
    form.onsubmit = async (e) => {
      e.preventDefault();
      const button = form.querySelector("button.primary"),
        error = form.querySelector(".error");
      if (button.disabled) return;
      button.disabled = true;
      error.hidden = true;
      try {
        await api("/api/crm/deals/" + encodeURIComponent(d.id) + "/first-response", {
          method: "POST",
          body: JSON.stringify({ confirmed: true })
        });
        if (currentDeal?.id === d.id && !$("#detailView").hidden) await refreshDeal();
      } catch (e) {
        if (form.isConnected) {
          error.textContent = e.message;
          error.hidden = false;
          button.disabled = false;
        }
      }
    };
  }
  function dealHeadMarkup(d) {
    const cl = d.client || {};
    const phone = String(cl.phone || "").trim(),
      email = String(cl.email || "").trim(),
      digits = phoneDigits(phone);
    const meta = [
      d.dateFrom ? (d.hasFlight === false ? "Начало " : "Вылет ") + dateRange(d.dateFrom, d.dateTo) : "даты не указаны",
      travellers(d),
      d.budget != null ? "бюджет до " + money(d.budget) : "",
      d.source ? "источник: " + (sourceNames[d.source] || d.source) : ""
    ].filter(Boolean);
    return (
      '<section class="panel deal-head2"><div class="deal-head2-main"><h1>' +
      esc(cl.name || "Клиент") +
      " · " +
      esc(d.destination || "Тур") +
      '</h1><p class="deal-contacts">' +
      (phone ? "<b>" + esc(phone) + "</b>" : '<span class="muted">телефон не указан</span>') +
      (email ? " · " + esc(email) : "") +
      '</p><p class="deal-meta">' +
      meta.map(esc).join(" · ") +
      '</p><div class="deal-contact-actions">' +
      (digits.length >= 10
        ? '<a class="contact-btn" href="tel:+' +
          digits +
          '">Позвонить</a>' +
          (orgMessengers.whatsapp
            ? '<a class="contact-btn wa" target="_blank" rel="noopener" href="https://wa.me/' +
              digits +
              '">WhatsApp</a>'
            : "") +
          (orgMessengers.telegram
            ? '<a class="contact-btn tg" target="_blank" rel="noopener" href="https://t.me/+' +
              digits +
              '">Telegram</a>'
            : "") +
          (orgMessengers.max
            ? '<a class="contact-btn max" target="_blank" rel="noopener" href="https://web.max.ru/" data-copy-phone="+' +
              digits +
              '" title="MAX не открывает чат по номеру: номер клиента скопируется, найдите его в поиске MAX">MAX</a>'
            : "")
        : "") +
      (email ? '<a class="contact-btn" href="mailto:' + esc(email) + '">Почта</a>' : "") +
      '<button class="contact-btn" id="editDeal">Изменить данные</button></div><div id="dealEditSlot"></div></div><div class="deal-head2-side"><div id="managerSlot"></div>' +
      (d.clientId ? '<button class="quiet" id="openDealClient">Карточка клиента →</button>' : "") +
      "</div></section>"
    );
  }
  function dealStepsMarkup(d) {
    const steps = stageSteps.filter(([k]) => !(d.hasFlight === false && k === "awaiting_departure"));
    const idx = steps.findIndex(([k]) => k === d.stage);
    const closed = d.stage === "refused" || d.stage === "completed";
    return (
      '<div class="deal-steps clickable">' +
      steps
        .map(([k, n], i) => {
          const cls =
            d.stage === "refused" ? "" : i < idx ? "done" : i === idx ? "active" : i === idx + 1 ? "next" : "";
          const can = !closed && i !== idx;
          return (
            '<button type="button" class="deal-step ' +
            cls +
            '"' +
            (can ? ' data-step="' + k + '"' : " disabled") +
            ' title="' +
            (can ? (i < idx ? "Вернуться на этап «" + n + "»" : "Перейти на этап «" + n + "»") : n) +
            '">' +
            (cls === "done" ? "✓ " : "") +
            esc(n) +
            "</button>"
          );
        })
        .join("") +
      (d.stage === "refused" ? '<span class="deal-step refused">Отказ</span>' : "") +
      "</div>"
    );
  }
  function nowSpec(d, f) {
    const coll = d.collections || [],
      sent = coll.filter((c) => c.sent_at),
      events = d.events || [];
    const opened = events.some((e) => e.type === "share_first_opened");
    const chose = events.find((e) => e.type === "request_received" || e.type === "request_repeated");
    const c = f?.customer || {},
      op = f?.operator || {};
    const customerPlans = (f?.plans || []).filter(
      (p) => p.direction === "customer_to_agency" && p.status !== "cancelled"
    );
    switch (d.stage) {
      case "new_lead":
        return {
          title: "Отправить подборку клиенту",
          lead: coll.length
            ? "Подборка сохранена. Отправьте ссылку клиенту: сделка сама перейдёт на этап «Подборка»."
            : "Соберите подборку для клиента в расширении или в разделе «Мои подборки».",
          checks: [
            [coll.length > 0, "Подборка сохранена", coll.length ? null : ["Создать", "cabinet"]],
            [sent.length > 0, "Подборка отправлена клиенту"]
          ],
          primary: coll.length ? ["Открыть подборку", "openCollection"] : ["Создать подборку", "cabinet"],
          secondary: [["Отметить отправленной →", "stage:collection_sent"]]
        };
      case "collection_sent":
        return {
          title: "Узнать реакцию на подборку",
          lead: chose
            ? "Клиент выбрал вариант " + shortDate(chose.created_at) + ". Обсудите детали и переходите к бронированию."
            : opened
              ? "Клиент открывал подборку. Самое время позвонить и узнать, что понравилось."
              : "Клиент ещё не открывал подборку. Напомните о ней.",
          checks: [
            [opened, "Клиент открыл подборку"],
            [!!chose, "Клиент выбрал вариант"]
          ],
          primary: ["Перейти к обсуждению →", "stage:discussion"]
        };
      case "discussion": {
        const checks = [
          [!!d.tour, "Тур выбран" + (d.tour ? ": " + tourShort(d) : ""), d.tour ? null : ["Выбрать", "tour"]],
          [
            d.saleAmount != null,
            "Стоимость продажи" + (d.saleAmount != null ? ": " + money(d.saleAmount) : ""),
            d.saleAmount != null ? null : ["Указать", "tour"]
          ],
          [
            !!d.operator,
            "Туроператор" + (d.operator ? ": " + d.operator : ""),
            d.operator ? null : ["Указать", "tour"]
          ],
          [
            !!d.bookingNumber,
            "Номер брони" + (d.bookingNumber ? ": " + d.bookingNumber : ""),
            d.bookingNumber ? null : ["Указать", "tour"]
          ]
        ];
        const left = checks.filter((x) => !x[0]).length;
        return {
          title: "Согласовать тур и забронировать",
          lead:
            (chose ? "Клиент выбрал вариант в подборке " + shortDate(chose.created_at) + ". " : "") +
            (left
              ? "Чтобы перейти на «Бронь», осталось " + left + " " + plural(left, "пункт", "пункта", "пунктов") + ":"
              : "Всё готово для брони."),
          checks,
          primary: ["Забронировать →", "book"]
        };
      }
      case "booking":
        return {
          title: "Получить оплату от туриста",
          lead: "Этап «Оплата» поставится сам после первого платежа туриста.",
          checks: [
            [customerPlans.length > 0, "План платежей задан", customerPlans.length ? null : ["Задать", "plan"]],
            [Number(c.netPaid) > 0, "Первая оплата получена", Number(c.netPaid) > 0 ? null : ["Внести", "payment"]]
          ],
          primary: ["Внести оплату", "payment"],
          secondary: [["План платежей", "plan"]]
        };
      case "payment":
        return {
          title: "Получить доплату",
          lead:
            Number(c.balance) > 0
              ? "Осталось получить " + paymentRubles(c.balance) + ". После полной оплаты этап сменится сам."
              : "Турист оплатил полностью.",
          checks: [
            [Number(c.balance) <= 0 && c.balance != null, "Турист оплатил полностью"],
            [op.balance != null && Number(op.balance) <= 0, "Туроператор оплачен"]
          ],
          primary: ["Внести оплату", "payment"],
          secondary: [["План платежей", "plan"]]
        };
      case "awaiting_departure":
        return {
          title: "Подготовить туристов к поездке",
          lead:
            (d.dateFrom ? "Вылет " + shortDate(d.dateFrom) + ". " : "") +
            "Отправьте документы и памятку. После возвращения сделка завершится сама.",
          checks: [
            [!!(d.dateFrom && d.dateTo), "Даты поездки указаны", d.dateFrom && d.dateTo ? null : ["Указать", "params"]],
            [op.balance != null && Number(op.balance) <= 0, "Туроператор оплачен", null]
          ],
          primary: ["Туристы вернулись →", "stage:completed"]
        };
      case "completed":
        return {
          title: "Сделка завершена",
          lead: "Спросите отзыв о поездке и предложите следующий отдых.",
          checks: [],
          primary: ["Добавить задачу", "task"],
          noRefuse: true
        };
      case "refused":
        return {
          title: "Сделка в отказе",
          lead: d.lossReason ? "Причина: " + d.lossReason : "Причина не указана.",
          checks: [],
          noRefuse: true
        };
      default:
        return { title: stageName(d.stage), lead: "", checks: [] };
    }
  }
  function tourShort(d) {
    const s = d.tour?.snapshot || {};
    return [
      s.hotel || s.hotelName || s.name,
      isoStart(s.date || s.dateFrom) ? shortDate(isoStart(s.date || s.dateFrom)) : "",
      s.nights ? s.nights + " " + plural(Number(s.nights), "ночь", "ночи", "ночей") : "",
      s.meal
    ]
      .filter(Boolean)
      .join(", ");
  }
  function nowMarkup(d, f) {
    const s = nowSpec(d, f);
    return (
      '<section class="panel deal-now"><h2>' +
      (["completed", "refused"].includes(d.stage) ? "" : "Сейчас: ") +
      esc(["completed", "refused"].includes(d.stage) ? s.title : s.title.charAt(0).toLowerCase() + s.title.slice(1)) +
      "</h2>" +
      (s.lead ? '<p class="now-lead">' + esc(s.lead) + "</p>" : "") +
      (s.checks.length
        ? '<ul class="now-checks">' +
          s.checks
            .map(
              ([ok, text, act]) =>
                '<li class="' +
                (ok ? "ok" : "todo") +
                '"><span class="mark">' +
                (ok ? "✓" : "○") +
                "</span><span>" +
                esc(text) +
                "</span>" +
                (act
                  ? '<button type="button" class="link-btn" data-now="' + act[1] + '">' + esc(act[0]) + "</button>"
                  : "") +
                "</li>"
            )
            .join("") +
          "</ul>"
        : "") +
      '<div class="now-actions">' +
      (s.primary
        ? '<button type="button" class="primary" data-now="' + s.primary[1] + '">' + esc(s.primary[0]) + "</button>"
        : "") +
      (s.secondary || [])
        .map((x) => '<button type="button" class="secondary" data-now="' + x[1] + '">' + esc(x[0]) + "</button>")
        .join("") +
      (CONTRACT_STAGES.has(d.stage)
        ? '<button type="button" class="secondary" data-now="contract">' +
          (d.contractNumber ? "Договор № " + esc(d.contractNumber) : "Сформировать договор") +
          '</button><button type="button" class="secondary" data-now="invoice">Выставить счёт</button>'
        : "") +
      (s.noRefuse ? "" : '<button type="button" class="quiet" data-now="refuse">Отказ</button>') +
      '</div><div id="nowSlot"></div></section>'
    );
  }
  function renderNow() {
    const box = $("#nowBox");
    if (!box || !currentDeal) return;
    box.innerHTML = nowMarkup(currentDeal, finance);
    $$("#nowBox [data-now]").forEach((b) => b.addEventListener("click", () => nowAction(b.dataset.now)));
  }
  async function nowAction(action) {
    const d = currentDeal;
    if (action.startsWith("stage:")) return changeStage(action.slice(6));
    if (action === "tour") {
      editTourSnapshot(d);
      return $("#tourSnapshotForm")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (action === "book") {
      if (d.tour && d.saleAmount != null && d.operator && d.bookingNumber) return changeStage("booking");
      afterTourSave = "booking";
      return stageHint("tour", "Заполните недостающее и нажмите «Сохранить тур»: сделка перейдёт в «Бронь».");
    }
    if (action === "payment") {
      if (finance && finance.paymentPermissions?.customer_to_agency !== true)
        return notice("Внесение платежа недоступно с текущими правами.");
      if (d.saleAmount == null) return stageHint("tour", "Сначала укажите стоимость продажи.");
      return stageHint("payment", "Внесите оплату от туриста.");
    }
    if (action === "plan") {
      openFinanceFull();
      const det = $("#planDetails");
      if (det) {
        det.open = true;
        planDetailsOpen = true;
        det.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      return;
    }
    if (action === "params") return stageHint("params", "Укажите даты поездки.");
    if (action === "task") {
      addTaskForm();
      return $("#dealTaskForm")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    if (action === "refuse") return refusalForm();
    if (action === "contract") return contractForm();
    if (action === "invoice") return invoiceForm();
    if (action === "cabinet") return (location.href = "/cabinet#collectionsPanel");
    if (action === "openCollection") {
      const c = (d.collections || []).find((x) => x.collection_id);
      if (c) window.open("/c/" + encodeURIComponent(c.collection_id), "_blank", "noopener");
    }
  }
  function tasksMarkup(d) {
    const all = d.tasks || [];
    const open = all
      .filter((t) => !t.completed_at && !t.suppressed_at)
      .sort((a, b) => (a.due_at ? new Date(a.due_at) : Infinity) - (b.due_at ? new Date(b.due_at) : Infinity));
    const done = all.filter((t) => t.completed_at);
    return (
      '<section id="dealTasksPanel" class="panel deal-block"><h2 tabindex="-1">Задачи</h2>' +
      (open
        .map((t) => {
          const due = taskDueLabel(t.due_at, t.due_on),
            canWrite = taskCanWrite(t, true);
          return (
            '<div class="deal-task" data-task-row="' +
            esc(t.id) +
            '"><label class="deal-task-label"><input type="checkbox" data-task="' +
            esc(t.id) +
            '" data-task-version="' +
            esc(t.version) +
            '" aria-label="Завершить задачу"' +
            (canWrite ? "" : " disabled") +
            "><span>" +
            esc(t.text) +
            '<small class="task-tone-' +
            due.tone +
            '">' +
            esc(due.detail) +
            "</small></span></label>" +
            (canWrite ? taskRescheduleButton(t) : "") +
            "</div>"
          );
        })
        .join("") || '<p class="muted">Открытых задач нет</p>') +
      '<button class="quiet" id="addDealTask">＋ Добавить задачу</button><div id="taskFormSlot"></div>' +
      (done.length
        ? '<details class="done-tasks"><summary>Выполненные (' +
          done.length +
          ")</summary>" +
          done
            .map(
              (t) =>
                '<div class="event">' +
                esc(t.text) +
                "<small>" +
                shortDate(t.completed_at) +
                "</small>" +
                (t.contact_outcome
                  ? '<p class="task-result-text">' + esc(contactOutcomeLabel(t.contact_outcome)) + "</p>"
                  : "") +
                (t.result ? '<p class="task-result-text">Результат: ' + esc(t.result) + "</p>" : "") +
                "</div>"
            )
            .join("") +
          "</details>"
        : "") +
      "</section>"
    );
  }
  function eventActor(e) {
    if (e.actor_id) return managerNames[e.actor_id] || (crmMe && crmMe.id === e.actor_id ? crmMe.name || "Вы" : "");
    if (["share_first_opened", "contact_clicked", "request_received", "request_repeated"].includes(e.type))
      return "Клиент";
    return "";
  }
  function historyText(e) {
    const p = e.payload || {};
    if (e.type === "payment_plan_updated" && p.next)
      return "план оплаты изменён: " + money(p.next.amount) + (p.next.dueAt ? " до " + shortDate(p.next.dueAt) : "");
    if (e.type === "request_repeated" || e.type === "request_received")
      return "клиент нажал «Забронировать»" + (p.offer ? ": " + p.offer : "");
    return eventText(e);
  }
  const historyTabs = [
    ["all", "Все"],
    ["tasks", "Задачи и контакты"],
    ["collections", "Подборки"],
    ["payments", "Оплаты"],
    ["changes", "Изменения"],
    ["documents", "Документы"]
  ];
  function historyValue(value, format, timeZone) {
    if (value == null || value === "") return "—";
    if (format === "amount") {
      const n = Number(value);
      return Number.isSafeInteger(n) && n >= 0 ? money(n) : "—";
    }
    if (format === "date") {
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return shortDate(value);
      if (!Number.isFinite(Date.parse(value))) return "—";
      return shortDate(taskDay(value, timeZone)) + ", " + timeInOrg(value, timeZone);
    }
    return String(value);
  }
  function historyItemTitle(e, timeZone) {
    let title = e.title || "Событие";
    if (e.type === "payment_recorded" || e.type === "collection_offers_added") {
      const field = (e.details || []).find((x) => x.label === (e.type === "payment_recorded" ? "Сумма" : "Добавлено"));
      if (field) title += " " + historyValue(field.value, field.format, timeZone);
    }
    return title;
  }
  function historyMarkup(d) {
    const history = d.history,
      timeZone = d.timeZone || taskTimeZone,
      rows = [];
    // Legacy event data remains available to the existing «Сейчас» workflow.
    // The new history uses only the server's business-facing projection.
    const recent = history
      ? history.items
      : (d.events || [])
          .filter((e) => e.type !== "task_updated" || e.payload?.completed || e.payload?.deadlineChanged)
          .slice(0, 8)
          .map((e) => ({
            title: historyText(e),
            actor: eventActor(e),
            created_at: e.created_at,
            type: e.type
          }));
    for (const e of recent || []) {
      const text = historyItemTitle(e, timeZone),
        who = e.actor || "",
        day = shortDate(taskDay(e.created_at, timeZone)),
        last = rows.at(-1);
      if (last && last.text === text && last.who === who && last.day === day) last.count++;
      else rows.push({ text, who, day, at: e.created_at, count: 1 });
    }
    const total = history?.total ?? recent.length;
    return (
      '<section class="panel deal-block deal-history-preview"><div class="history-preview-head"><h2>История' +
      (history ? '<span class="history-preview-count">' + esc(total) + "</span>" : "") +
      "</h2>" +
      (total ? '<button type="button" class="secondary" id="historyMore">Вся история →</button>' : "") +
      "</div>" +
      (total ? '<small class="muted">Последние события</small>' : "") +
      '<div class="history">' +
      (rows
        .map(
          (r) =>
            '<div class="hist"><span>' +
            (r.who ? "<b>" + esc(r.who) + ":</b> " : "") +
            esc(r.text.charAt(0).toUpperCase() + r.text.slice(1)) +
            (r.count > 1 ? " ×" + r.count : "") +
            '</span><small class="muted">' +
            esc(r.day + ", " + timeInOrg(r.at, timeZone)) +
            "</small></div>"
        )
        .join("") || '<p class="muted">Событий пока нет</p>') +
      "</div></section>"
    );
  }
  function historyDetailValue(field, timeZone) {
    if (Object.hasOwn(field, "before") || Object.hasOwn(field, "after"))
      return (
        historyValue(field.before, field.format, timeZone) + " → " + historyValue(field.after, field.format, timeZone)
      );
    return historyValue(field.value, field.format, timeZone);
  }
  function historyDateHeading(at, timeZone) {
    return new Date(at).toLocaleDateString("ru-RU", { timeZone, day: "numeric", month: "long", year: "numeric" });
  }
  function renderHistoryRows(container, items, timeZone, q) {
    const open = new Set(
      [...container.querySelectorAll("details[open]")].map(
        (x) => x.closest("[data-history-event]")?.dataset.historyEvent
      )
    );
    let lastDay = "";
    const normalized = (s) =>
      String(s || "")
        .toLocaleLowerCase("ru-RU")
        .replace(/ё/g, "е");
    container.innerHTML =
      items
        .map((e) => {
          const day = taskDay(e.created_at, timeZone),
            heading =
              day !== lastDay
                ? '<h3 class="history-day">' + esc(historyDateHeading(e.created_at, timeZone)) + "</h3>"
                : "";
          lastDay = day;
          const fields = (e.details || []).map((field) => ({
            label: field.label,
            value: historyDetailValue(field, timeZone)
          }));
          const matched = !!q && fields.some((f) => normalized(f.label + " " + f.value).includes(normalized(q)));
          return (
            heading +
            '<article class="history-event" data-history-event="' +
            esc(e.id) +
            '"><time>' +
            esc(timeInOrg(e.created_at, timeZone)) +
            '</time><div class="history-event-main"><div class="history-event-heading"><b>' +
            esc(historyItemTitle(e, timeZone)) +
            '</b><span class="history-category">' +
            esc(Object.fromEntries(historyTabs)[e.category] || "Изменения") +
            '</span></div><small class="history-actor">' +
            esc(e.actor || "Система") +
            "</small>" +
            (fields.length
              ? "<details" +
                (open.has(e.id) || matched ? " open" : "") +
                '><summary><span class="history-detail-show">Показать детали ↓</span><span class="history-detail-hide">Показать меньше ↑</span></summary><dl>' +
                fields.map((f) => "<div><dt>" + esc(f.label) + "</dt><dd>" + esc(f.value) + "</dd></div>").join("") +
                "</dl></details>"
              : "") +
            "</div></article>"
          );
        })
        .join("") || '<p class="history-empty">Нет событий по выбранным условиям.</p>';
  }
  function openDealHistory(d) {
    if ($("#dealHistoryDialog")?.open) return;
    const trigger = $("#historyMore"),
      dialog = document.createElement("dialog");
    dialog.id = "dealHistoryDialog";
    dialog.setAttribute("aria-labelledby", "dealHistoryTitle");
    dialog.innerHTML =
      '<div class="history-dialog-frame"><header class="history-dialog-header"><div><h2 id="dealHistoryTitle">История сделки</h2><p>' +
      esc([d.client?.name, d.destination].filter(Boolean).join(" · ") || "Сделка") +
      '</p></div><button type="button" class="history-close" aria-label="Закрыть историю">×</button></header>' +
      '<div class="history-toolbar"><label class="history-search"><span aria-hidden="true">⌕</span><input type="search" maxlength="200" placeholder="Поиск по истории" aria-label="Поиск по истории"><button type="button" class="history-clear" aria-label="Очистить поиск" hidden>×</button></label>' +
      '<div class="history-tabs" role="group" aria-label="Фильтры истории">' +
      historyTabs
        .map(
          ([key, label]) =>
            '<button type="button" data-history-filter="' +
            key +
            '" aria-pressed="' +
            (key === "all") +
            '"><span>' +
            label +
            "</span><small></small></button>"
        )
        .join("") +
      '</div><div class="history-list-head"><b class="history-match-count" aria-live="polite"></b><small class="history-zone"></small></div></div>' +
      '<div class="history-dialog-scroll"><div class="history-results" aria-live="polite"></div><div class="history-list-footer"><small class="history-loaded"></small><button type="button" class="history-more" hidden>Показать ещё</button></div></div>' +
      '<footer class="history-dialog-footer"><small>Детали доступны только для сохранённых событий и в рамках ваших прав.</small><button type="button" class="history-done">Закрыть</button></footer></div>';
    document.body.append(dialog);
    let category = "all",
      q = "",
      seq = 0,
      timer = null,
      next = null,
      items = [],
      timeZone = d.timeZone || taskTimeZone,
      busy = false;
    const input = dialog.querySelector("input"),
      clear = dialog.querySelector(".history-clear"),
      results = dialog.querySelector(".history-results"),
      more = dialog.querySelector(".history-more"),
      count = dialog.querySelector(".history-match-count"),
      loaded = dialog.querySelector(".history-loaded"),
      scroll = dialog.querySelector(".history-dialog-scroll");
    const setTabs = (data) => {
      dialog.querySelectorAll("[data-history-filter]").forEach((b) => {
        const key = b.dataset.historyFilter;
        b.setAttribute("aria-pressed", String(key === category));
        if (data) b.querySelector("small").textContent = String(key === "all" ? data.total : data.counts?.[key] || 0);
      });
    };
    setTabs(d.history);
    const valid = () => dialog.open && dialog.isConnected && currentDeal?.id === d.id && !$("#detailView").hidden;
    async function fetchHistory(append = false) {
      if (!valid() || (append && (!next || busy))) return;
      const request = ++seq,
        cursor = append ? next : null;
      const params = new URLSearchParams({ category, q });
      if (cursor) {
        params.set("afterAt", cursor.at);
        params.set("afterId", cursor.id);
      }
      busy = true;
      more.disabled = true;
      more.hidden = !append;
      if (!append) {
        items = [];
        next = null;
        results.innerHTML = '<p class="history-empty" role="status">Загружаем историю…</p>';
        loaded.textContent = "";
        count.textContent = "";
        scroll.scrollTop = 0;
      }
      try {
        const data = await api("/api/crm/deals/" + encodeURIComponent(d.id) + "/history?" + params);
        if (request !== seq || !valid()) return;
        timeZone = data.timeZone || timeZone;
        const seen = new Set(items.map((x) => x.id));
        for (const e of data.items || [])
          if (!seen.has(e.id)) {
            items.push(e);
            seen.add(e.id);
          }
        next = data.next || null;
        setTabs(data);
        const categoryTotal = category === "all" ? data.total : data.counts?.[category] || 0;
        count.textContent = q
          ? "Найдено " + data.filteredTotal + " из " + categoryTotal + " событий"
          : data.filteredTotal + " событий";
        dialog.querySelector(".history-zone").textContent = "Новые сначала · " + timeZone;
        renderHistoryRows(results, items, timeZone, q);
        loaded.textContent = items.length + " из " + data.filteredTotal + " событий";
        more.hidden = !next;
        more.disabled = false;
      } catch (e) {
        if (request !== seq || !valid()) return;
        if (!append) results.innerHTML = '<p class="error" role="alert">' + esc(e.message) + "</p>";
        else {
          more.hidden = false;
          more.disabled = false;
          loaded.textContent = e.message;
        }
      } finally {
        if (request === seq) busy = false;
      }
    }
    function selectSearch() {
      q = input.value.trim();
      clear.hidden = !input.value;
      clearTimeout(timer);
      ++seq;
      busy = false;
      next = null;
      items = [];
      more.hidden = true;
      results.innerHTML = '<p class="history-empty" role="status">Поиск…</p>';
      loaded.textContent = "";
      count.textContent = "";
      timer = setTimeout(() => fetchHistory(), 260);
    }
    input.addEventListener("input", selectSearch);
    clear.onclick = () => {
      input.value = "";
      input.focus();
      selectSearch();
    };
    dialog.querySelector(".history-tabs").onclick = (e) => {
      const b = e.target.closest("[data-history-filter]");
      if (!b || b.dataset.historyFilter === category) return;
      category = b.dataset.historyFilter;
      setTabs();
      clearTimeout(timer);
      fetchHistory();
    };
    more.onclick = () => fetchHistory(true);
    dialog.querySelector(".history-close").onclick = () => dialog.close();
    dialog.querySelector(".history-done").onclick = () => dialog.close();
    dialog.addEventListener("close", () => {
      clearTimeout(timer);
      ++seq;
      dialog.remove();
      if (trigger?.isConnected) trigger.focus();
    });
    dialog.showModal();
    fetchHistory();
  }
  async function openDeal(id, initialAction = null) {
    const request = ++dealOpenRequest;
    try {
      const d = await api("/api/crm/deals/" + encodeURIComponent(id));
      if (request !== dealOpenRequest) return;
      if (!currentDeal || currentDeal.id !== d.id) {
        $("#dealHistoryDialog")?.close();
        planDetailsOpen = false;
        financeExpanded = false;
        afterTourSave = null;
      }
      currentDeal = d;
      taskTimeZone = d.timeZone || taskTimeZone;
      finance = null;
      view("detail");
      $("#dealDetail").innerHTML =
        dealHeadMarkup(d) +
        dealResponseMarkup(d) +
        dealStepsMarkup(d) +
        '<div class="deal-grid"><div class="deal-main"><div id="nowBox"></div>' +
        tourMarkup(d) +
        '<div id="financeSlot"><div class="panel">Загружаем оплаты…</div></div></div><aside class="deal-side">' +
        tasksMarkup(d) +
        historyMarkup(d) +
        "</aside></div>";
      renderNow();
      renderManagerControl(d);
      bindDealResponse(d);
      $$("#dealDetail [data-step]").forEach((b) => b.addEventListener("click", () => changeStage(b.dataset.step)));
      $("#editDeal").addEventListener("click", () => editDealForm(d));
      $("[data-copy-phone]")?.addEventListener("click", (e) => {
        navigator.clipboard?.writeText(e.currentTarget.dataset.copyPhone).catch(() => {});
        notice("Номер клиента скопирован: найдите его в поиске MAX.");
      });
      $("#editTourSnapshot").addEventListener("click", () => editTourSnapshot(d));
      $("#addDealTask").addEventListener("click", addTaskForm);
      $("#openDealClient")?.addEventListener("click", () => openClient(d.clientId));
      $("#historyMore")?.addEventListener("click", () => openDealHistory(d));
      // Task actions do not depend on access to the finance section.
      if (initialAction === "tasks" || initialAction === "task-add") jumpToDealTasks(d, initialAction);
      const loaded = await loadFinance(d.id, request);
      if (request !== dealOpenRequest || !loaded) return;
      if (initialAction === "payment") {
        if (
          dealWriteAllowed(d) &&
          isActiveDeal(d) &&
          finance?.paymentPermissions?.customer_to_agency === true &&
          d.saleAmount != null &&
          Number(finance.customer?.balance) > 0
        ) {
          await stageHint("payment", "");
        } else {
          scrollDealTarget($("#financeSlot"));
          notice("Проверьте актуальные данные оплаты: остаток изменился или операция недоступна.");
        }
      } else if (initialAction === "next") {
        // Keep the deal context, focus the existing next action; never send a collection or move a stage.
        scrollDealTarget($("#nowBox .now-actions button.primary") || $("#nowBox"));
      }
    } catch (e) {
      if (request === dealOpenRequest) notice(e.message);
    }
  }
  function scrollDealTarget(el) {
    if (!el) return;
    if (!el.matches("button,input,textarea,select,[tabindex]")) el.tabIndex = -1;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.focus({ preventScroll: true });
  }
  function jumpToDealTasks(d, action) {
    const open = (d.tasks || []).some((t) => !t.completed_at && !t.suppressed_at);
    if (action === "task-add" && !open && dealWriteAllowed(d) && isActiveDeal(d)) {
      addTaskForm();
      scrollDealTarget($("#dealTaskForm input[name=text]"));
    } else scrollDealTarget($("#dealTasksPanel h2"));
  }
  async function loadFinance(id, request = dealOpenRequest) {
    const data = await api("/api/crm/deals/" + encodeURIComponent(id) + "/finance");
    if (request !== dealOpenRequest || currentDeal?.id !== id || $("#detailView").hidden) return false;
    finance = data;
    renderNow();
    const slot = $("#financeSlot");
    const d = currentDeal || {};
    const hasMoney = (finance.payments || []).length || (finance.plans || []).some((p) => p.status !== "cancelled");
    if (slot && EARLY_STAGES.includes(d.stage) && !hasMoney && !financeExpanded) {
      slot.innerHTML =
        '<section class="panel finance-collapsed"><b>Оплаты</b> · появятся после брони: план предоплаты, платежи туриста, оплата туроператору, комиссия. <button class="link-btn" id="showFinance">Открыть сейчас</button></section>';
      $("#showFinance").addEventListener("click", openFinanceFull);
      return true;
    }
    if (slot) slot.innerHTML = paymentsMarkup(d, finance);
    wireFinance();
    $("#togglePaymentForm")?.addEventListener("click", () => {
      const s = $("#paymentFormSlot");
      s.hidden = !s.hidden;
      $("#togglePaymentForm").setAttribute("aria-expanded", String(!s.hidden));
      if (!s.hidden) $("#paymentForm input[name=amount]")?.focus({ preventScroll: true });
    });
    $$("[data-void-payment]").forEach((b) =>
      b.addEventListener("click", async () => {
        const reason = prompt("Причина аннулирования платежа");
        if (!reason || !reason.trim()) return;
        try {
          await api("/api/crm/payments/" + encodeURIComponent(b.dataset.voidPayment) + "/void", {
            method: "POST",
            body: JSON.stringify({ reason: reason.trim() })
          });
          await refreshDeal();
          load();
        } catch (e) {
          notice(e.message);
        }
      })
    );
    return true;
  }
  function editTourSnapshot(d) {
    const s = d.tour?.snapshot || {};
    const f = (name, label, value, type) =>
      "<label>" +
      label +
      '<input name="' +
      name +
      '"' +
      (type ? ' type="' + type + '"' : "") +
      ' value="' +
      esc(value ?? "") +
      '"></label>';
    // Variants from the collections linked to the deal: the manager picks one and the form is filled from it.
    const variants = [];
    const seen = new Set();
    for (const c of d.collections || []) {
      if (!c.collection_id || seen.has(c.collection_id) || !(c.offers || []).length) continue;
      seen.add(c.collection_id);
      variants.push(c);
    }
    const offerLabel = (o) =>
      [
        o.hotel || o.name || "Вариант " + (o.index + 1),
        o.stars ? o.stars + "★" : "",
        isoStart(o.date || o.dateFrom) ? shortDate(isoStart(o.date || o.dateFrom)) : "",
        o.nights ? o.nights + " " + plural(Number(o.nights), "ночь", "ночи", "ночей") : "",
        o.meal,
        o.priceKopecks != null ? money(o.priceKopecks) : o.price
      ]
        .filter(Boolean)
        .join(" · ");
    const picker = variants.length
      ? '<label>Выбрать вариант из подборки<select id="tourVariantSelect"><option value="">— не выбран —</option>' +
        variants
          .map(
            (c) =>
              '<optgroup label="' +
              esc(
                (c.title_snapshot || "Подборка") + (c.sent_at ? " (" + shortDate(c.sent_at) + ")" : " (не отправлена)")
              ) +
              '">' +
              c.offers
                .map(
                  (o) =>
                    '<option value="' + esc(c.collection_id + ":" + o.index) + '">' + esc(offerLabel(o)) + "</option>"
                )
                .join("") +
              "</optgroup>"
          )
          .join("") +
        "</select></label>"
      : "";
    let chosen = null;
    $("#tourSnapshotSlot").innerHTML =
      '<form id="tourSnapshotForm" class="inline-form">' +
      picker +
      f("hotel", "Отель", s.hotel || s.hotelName || s.name || s.title) +
      '<div class="formrow">' +
      f(
        "date",
        "Дата начала/вылета",
        isoStart(s.date || s.dateFrom || s.departureDate) || (d.dateFrom ? String(d.dateFrom).slice(0, 10) : ""),
        "date"
      ) +
      f("meal", "Питание", s.meal || s.food || s.board) +
      '</div><div class="formrow">' +
      f("nights", "Ночей", s.nights, "number") +
      f("departureCity", "Город вылета", s.departureCity || s.cityFrom || s.from) +
      "</div>" +
      f("room", "Номер", s.room) +
      '<div class="formrow">' +
      f("saleAmount", "Стоимость продажи, ₽", d.saleAmount == null ? "" : d.saleAmount / 100, "number") +
      f("operator", "Туроператор", d.operator) +
      "</div>" +
      f("bookingNumber", "Номер брони", d.bookingNumber) +
      '<label class="checkline"><input type="checkbox" name="noFlight" ' +
      (s.noFlight === true || d.hasFlight === false ? "checked" : "") +
      "> Тур без перелёта (этап «Ожидает вылета» пропускается, сделка завершается после полной оплаты)</label>" +
      f("url", "Ссылка на предложение", s.url, "url") +
      '<details class="tour-contract-fields"' +
      (s.flights || s.transfer || s.insurance || s.excursions || s.extras ? " open" : "") +
      "><summary>Для договора: перелёт, трансфер, страховка</summary>" +
      f("flights", "Рейсы (маршрут, дата, класс)", s.flights) +
      f("transfer", "Трансфер", s.transfer) +
      f("insurance", "Медицинская страховка", s.insurance) +
      f("excursions", "Экскурсии", s.excursions) +
      f("extras", "Дополнительные услуги", s.extras) +
      "</details>" +
      '<p class="muted small">Остальные данные из подборки сохранятся без изменений.</p><button class="secondary">Сохранить тур</button></form>';
    $("#tourVariantSelect")?.addEventListener("change", (e) => {
      const [collectionId, index] = String(e.target.value || "").split(":");
      const c = variants.find((x) => x.collection_id === collectionId);
      const o = c?.offers?.find((x) => String(x.index) === index);
      if (!o) {
        chosen = null;
        return;
      }
      const { index: offerIndex, priceKopecks, ...offer } = o;
      chosen = { ...offer, collectionId, selectedOfferIndex: offerIndex };
      const form = $("#tourSnapshotForm");
      const set = (name, value) => {
        if (form.elements[name]) form.elements[name].value = value ?? "";
      };
      set("hotel", o.hotel || o.name);
      set("date", isoStart(o.date || o.dateFrom));
      set("meal", o.meal);
      set("nights", o.nights);
      set("departureCity", o.departureCity);
      set("room", o.room);
      set("url", o.sourceUrl || o.descriptionLink);
      if (priceKopecks != null) set("saleAmount", priceKopecks / 100);
      if (form.elements.noFlight && o.flightIncluded != null && o.flightIncluded !== "")
        form.elements.noFlight.checked = /нет|без|не вкл|^false$/i.test(String(o.flightIncluded));
    });
    $("#tourSnapshotForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      const noFlight = fd.get("noFlight") === "on";
      fd.delete("noFlight");
      const dealPatch = {};
      const saleRaw = String(fd.get("saleAmount") || "")
        .trim()
        .replace(",", ".");
      const sale = saleRaw === "" ? null : Math.round(Number(saleRaw) * 100);
      if (sale !== null && (!Number.isFinite(sale) || sale < 0))
        return notice("Стоимость продажи должна быть неотрицательным числом.");
      if (sale !== (d.saleAmount == null ? null : Number(d.saleAmount))) dealPatch.saleAmount = sale;
      for (const k of ["operator", "bookingNumber"]) {
        const t = String(fd.get(k) || "").trim() || null;
        if (t !== (d[k] || null)) dealPatch[k] = t;
      }
      for (const k of ["saleAmount", "operator", "bookingNumber"]) fd.delete(k);
      const v = Object.fromEntries(fd);
      const next = { ...(chosen || s), noFlight };
      for (const [k, val] of Object.entries(v)) {
        const t = String(val).trim();
        if (t) next[k] = ["stars", "nights"].includes(k) ? Number(t) : t;
        else delete next[k];
      }
      if (!next.hotel) return notice("Укажите отель.");
      try {
        await api("/api/crm/deals/" + encodeURIComponent(d.id) + "/tour", {
          method: "PUT",
          body: JSON.stringify({ snapshot: next })
        });
        const replaceDates = !!chosen;
        if (next.date && (replaceDates || !d.dateFrom)) dealPatch.dateFrom = next.date;
        const nightsN = Number(next.nights);
        if (
          next.date &&
          Number.isInteger(nightsN) &&
          nightsN > 0 &&
          (replaceDates || (!d.dateTo && (!d.dateFrom || isoDate(d.dateFrom) === next.date)))
        ) {
          const end = new Date(next.date + "T00:00:00Z");
          end.setUTCDate(end.getUTCDate() + nightsN);
          dealPatch.dateTo = end.toISOString().slice(0, 10);
        }
        if (Object.keys(dealPatch).length) {
          const fresh = await api("/api/crm/deals/" + encodeURIComponent(d.id));
          await api("/api/crm/deals/" + encodeURIComponent(d.id), {
            method: "PATCH",
            body: JSON.stringify({ version: fresh.version, ...dealPatch })
          });
        }
        await refreshDeal();
        if (afterTourSave === "booking") {
          afterTourSave = null;
          const x = currentDeal;
          if (x.stage === "discussion" && x.tour && x.saleAmount != null && x.operator && x.bookingNumber)
            await changeStage("booking");
        }
      } catch (err) {
        notice(err.message);
      }
    });
  }
  async function stageHint(kind, text) {
    let form = null;
    if (kind === "tour") {
      editTourSnapshot(currentDeal);
      form = $("#tourSnapshotForm");
    } else if (kind === "params") {
      await editDealForm(currentDeal);
      form = $("#dealEditForm");
    } else if (kind === "payment") {
      if (!$("#paymentFormSlot")) {
        financeExpanded = true;
        if (!(await loadFinance(currentDeal.id))) return;
      }
      if (!$("#paymentFormSlot")) return notice("Внесение платежа недоступно с текущими правами.");
      const slot = $("#paymentFormSlot");
      if (slot && slot.hidden) $("#togglePaymentForm")?.click();
      form = $("#paymentForm");
      if (form) {
        const direction = form.elements.direction;
        if (![...direction.options].some((option) => option.value === "customer_to_agency"))
          return notice("Внесение платежа от туриста недоступно с текущими правами.");
        if (direction.value !== "customer_to_agency") {
          direction.value = "customer_to_agency";
          direction.dispatchEvent(new Event("change"));
        }
      }
    }
    if (!form) return notice(text);
    form.querySelector(".notice-inline")?.remove();
    if (text) {
      const hint = document.createElement("p");
      hint.className = "notice-inline";
      hint.textContent = text;
      form.prepend(hint);
    }
    form.scrollIntoView({ behavior: "smooth", block: "center" });
    const first = [...form.elements].find(
      (el) => el.name && !el.value && el.type !== "hidden" && el.type !== "checkbox"
    );
    (first || form.elements[0])?.focus();
  }
  const CONTRACT_STAGES = new Set(["booking", "payment", "awaiting_departure", "completed"]);
  // Договор из сделки. Паспортные данные вводятся здесь и уходят только в файл: форма их не
  // сохраняет (ни черновиков, ни локального хранилища), после скачивания поля очищаются.
  async function contractForm() {
    const d = currentDeal;
    $("#contractSlot")?.remove();
    let info;
    try {
      info = await api("/api/crm/deals/" + encodeURIComponent(d.id) + "/contract");
    } catch (e) {
      return notice(e.message);
    }
    const box = document.createElement("form");
    box.id = "contractSlot";
    box.className = "inline-form contract-form";
    box.autocomplete = "off";
    const count = Math.max(
      1,
      Math.min(20, Number(info.travellers.adults || 0) + Number(info.travellers.children || 0))
    );
    const settingsLink = info.isAdmin
      ? ' <a href="/cabinet#settingsPanel" target="_blank" rel="noopener">Заполнить в настройках</a>'
      : " Попросите администратора заполнить их в настройках.";
    const missing = info.missing || [];
    const missingTour = missing.some((m) => m.area === "tour");
    const touristRow = (i) =>
      '<div class="contract-tourist" data-tourist>' +
      '<span class="muted small">' +
      (i + 1) +
      ".</span>" +
      '<input name="t_name" placeholder="ФИО латиницей, как в загранпаспорте" maxlength="200" autocomplete="off">' +
      '<select name="t_gender"><option value="">Пол</option><option>М</option><option>Ж</option></select>' +
      '<input name="t_birth" type="date" title="Дата рождения" autocomplete="off">' +
      '<input name="t_doc" placeholder="Загранпаспорт: серия, номер" maxlength="300" autocomplete="off">' +
      "</div>";
    box.innerHTML =
      "<h3>Договор № " +
      esc(info.number) +
      "</h3>" +
      (missing.length
        ? '<div class="contract-missing"><p>Не заполнено, в договоре останутся пропуски:</p><ul>' +
          missing.map((m) => "<li>" + esc(m.label) + "</li>").join("") +
          "</ul>" +
          (info.registrySuggestion
            ? '<p class="small">«' +
              esc(info.registrySuggestion.name) +
              "» есть в реестре туроператоров (" +
              esc(info.registrySuggestion.registryNumber) +
              ").</p>" +
              (info.isAdmin
                ? '<button type="button" class="link-btn" data-contract-registry>Добавить в справочник из реестра</button>'
                : '<p class="small">Попросите администратора добавить его в справочник в настройках.</p>')
            : "") +
          (missing.some((m) => m.area !== "tour")
            ? '<p class="small">Реквизиты и туроператоры.' + settingsLink + "</p>"
            : "") +
          (missingTour ? '<button type="button" class="link-btn" data-contract-tour>Дополнить тур</button>' : "") +
          "</div>"
        : "") +
      '<div class="formrow"><label>Номер договора<input name="number" value="' +
      esc(info.number) +
      '" maxlength="50"></label><label>Туроператор<select name="operatorId"><option value="">Не выбран</option>' +
      (info.operators || [])
        .map(
          (o) =>
            '<option value="' +
            esc(o.id) +
            '"' +
            (o.id === info.operatorId ? " selected" : "") +
            ">" +
            esc(o.name) +
            "</option>"
        )
        .join("") +
      "</select></label></div>" +
      "<h4>Заказчик</h4>" +
      '<label>ФИО<input name="c_name" value="' +
      esc(info.customerName) +
      '" maxlength="200" autocomplete="off"></label>' +
      '<div class="formrow"><label>Дата рождения<input name="c_birth" type="date" autocomplete="off"></label>' +
      '<label>Паспорт: серия, номер, кем и когда выдан<input name="c_doc" maxlength="300" autocomplete="off"></label></div>' +
      '<label>Адрес регистрации<input name="c_address" maxlength="300" autocomplete="off"></label>' +
      "<h4>Туристы</h4>" +
      '<div id="contractTourists">' +
      Array.from({ length: count }, (_, i) => touristRow(i)).join("") +
      "</div>" +
      '<button type="button" class="link-btn" data-add-tourist>＋ Турист</button>' +
      '<p class="muted small">Паспортные данные не сохраняются в TourBoard: они попадут только в файл договора.</p>' +
      '<div class="formrow contract-format"><label class="checkline"><input type="radio" name="format" value="docx" checked> Word</label>' +
      '<label class="checkline"><input type="radio" name="format" value="pdf"' +
      (info.pdfAvailable ? "" : " disabled") +
      "> PDF" +
      (info.pdfAvailable ? "" : ' <span class="muted small">(пока недоступен на сервере)</span>') +
      "</label></div>" +
      '<div class="formrow"><button class="primary">Скачать договор</button><button type="button" class="quiet" data-cancel>Закрыть</button></div>';
    ($("#nowSlot") || $("#dealDetail")).appendChild(box);
    box.querySelector("[data-cancel]").addEventListener("click", () => box.remove());
    box.querySelector("[data-contract-tour]")?.addEventListener("click", () => nowAction("tour"));
    box.querySelector("[data-contract-registry]")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      try {
        await api("/api/crm/documents/operators", {
          method: "POST",
          body: JSON.stringify({ registryNumber: info.registrySuggestion.registryNumber })
        });
        contractForm();
      } catch (err) {
        e.currentTarget.disabled = false;
        alert(err.message);
      }
    });
    box.querySelector("[data-add-tourist]").addEventListener("click", () => {
      const list = $("#contractTourists");
      if (list.children.length >= 20) return;
      list.insertAdjacentHTML("beforeend", touristRow(list.children.length));
    });
    box.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(box);
      const tourists = [...box.querySelectorAll("[data-tourist]")].map((row) => ({
        name: row.querySelector("[name=t_name]").value.trim(),
        gender: row.querySelector("[name=t_gender]").value,
        birthDate: row.querySelector("[name=t_birth]").value,
        document: row.querySelector("[name=t_doc]").value.trim()
      }));
      const payload = {
        format: fd.get("format") === "pdf" ? "pdf" : "docx",
        number: String(fd.get("number") || "").trim(),
        operatorId: fd.get("operatorId") || null,
        customer: {
          name: String(fd.get("c_name") || "").trim(),
          birthDate: fd.get("c_birth") || "",
          document: String(fd.get("c_doc") || "").trim(),
          address: String(fd.get("c_address") || "").trim()
        },
        tourists: tourists.filter((t) => t.name || t.document)
      };
      const btn = box.querySelector("button.primary");
      btn.disabled = true;
      btn.textContent = "Формируем…";
      try {
        const r = await fetch("/api/crm/deals/" + encodeURIComponent(d.id) + "/contract", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (!r.ok) {
          let err = {};
          try {
            err = await r.json();
          } catch {}
          throw Error(err.error || "Не удалось сформировать договор");
        }
        const blob = await r.blob();
        const name = "Договор " + (payload.number || info.number) + (payload.format === "pdf" ? ".pdf" : ".docx");
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        box.reset();
        await openDeal(d.id);
        notice("Договор скачан: " + name);
      } catch (err) {
        notice(err.message);
        btn.disabled = false;
        btn.textContent = "Скачать договор";
      }
    });
  }
  // Скачивание файла, который сервер отдаёт в ответ на POST.
  async function downloadPost(url, payload, fallbackName) {
    const r = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!r.ok) {
      let err = {};
      try {
        err = await r.json();
      } catch {}
      throw Error(err.error || "Не удалось сформировать документ");
    }
    const blob = await r.blob();
    const m = /filename\*=UTF-8''([^;]+)/.exec(r.headers.get("Content-Disposition") || "");
    const name = m ? decodeURIComponent(m[1]) : fallbackName;
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10000);
    return name;
  }
  // Счёт из сделки: строки счёта подставляются из плана платежей или остатка, их можно поправить.
  async function invoiceForm() {
    const d = currentDeal;
    $("#invoiceSlot")?.remove();
    let info;
    try {
      info = await api("/api/crm/deals/" + encodeURIComponent(d.id) + "/invoice");
    } catch (e) {
      return notice(e.message);
    }
    const options = info.options || [];
    const first = options[0];
    const box = document.createElement("form");
    box.id = "invoiceSlot";
    box.className = "inline-form contract-form";
    const itemRow = (name, amount) =>
      '<div class="invoice-item" data-item><input name="i_name" maxlength="500" placeholder="Наименование услуги" value="' +
      esc(name || "") +
      '"><input name="i_amount" type="number" min="0" step="0.01" placeholder="Сумма, ₽" value="' +
      (amount != null ? amount / 100 : "") +
      '"><button type="button" class="link-btn" data-remove-item title="Убрать строку">×</button></div>';
    const missing = info.missing || [];
    box.innerHTML =
      "<h3>Счёт на оплату</h3>" +
      (missing.length
        ? '<div class="contract-missing"><p>Не заполнено, в счёте останутся пропуски:</p><ul>' +
          missing.map((m) => "<li>" + esc(m.label) + "</li>").join("") +
          '</ul><p class="small">' +
          (info.isAdmin
            ? '<a href="/cabinet#settingsPanel" target="_blank" rel="noopener">Заполнить в настройках</a>'
            : "Попросите администратора заполнить реквизиты в настройках.") +
          "</p></div>"
        : "") +
      (options.length
        ? '<label>Что оплачивает турист<select name="option">' +
          options
            .map(
              (o) =>
                '<option value="' +
                esc(o.id) +
                '">' +
                esc(o.label + " — " + money(o.amount) + (o.dueDate ? " до " + shortDate(o.dueDate) : "")) +
                "</option>"
            )
            .join("") +
          '<option value="custom">Другая сумма</option></select></label>'
        : '<p class="muted small">Плана платежей нет и стоимость не указана: впишите сумму вручную.</p>') +
      '<div class="formrow"><label>Номер счёта<input name="number" value="' +
      esc(info.number) +
      '" maxlength="50"></label><label>Оплатить до<input name="dueDate" type="date" value="' +
      esc((first && first.dueDate && first.dueDate >= info.date ? first.dueDate : info.defaultDueDate) || "") +
      '"></label></div>' +
      '<h4>Строки счёта</h4><div id="invoiceItems">' +
      itemRow(first ? first.itemName : info.fallbackItemName, first ? first.amount : null) +
      "</div>" +
      '<button type="button" class="link-btn" data-add-item>＋ Строка</button>' +
      '<p class="small" id="invoiceTotal"></p>' +
      '<div class="formrow contract-format"><label class="checkline"><input type="radio" name="format" value="docx" checked> Word</label>' +
      '<label class="checkline"><input type="radio" name="format" value="pdf"' +
      (info.pdfAvailable ? "" : " disabled") +
      "> PDF" +
      (info.pdfAvailable ? "" : ' <span class="muted small">(пока недоступен на сервере)</span>') +
      "</label></div>" +
      '<div class="formrow"><button class="primary">Скачать счёт</button><button type="button" class="quiet" data-cancel>Закрыть</button></div>';
    ($("#nowSlot") || $("#dealDetail")).appendChild(box);
    const items = () =>
      [...box.querySelectorAll("[data-item]")].map((row) => ({
        name: row.querySelector("[name=i_name]").value.trim(),
        amount: Math.round(Number(String(row.querySelector("[name=i_amount]").value).replace(",", ".")) * 100)
      }));
    const total = () => {
      const sum = items().reduce((a, x) => a + (Number.isFinite(x.amount) ? x.amount : 0), 0);
      $("#invoiceTotal").textContent = "Итого к оплате: " + money(sum);
    };
    total();
    box.addEventListener("input", total);
    box.addEventListener("click", (e) => {
      const rm = e.target.closest("[data-remove-item]");
      if (rm && box.querySelectorAll("[data-item]").length > 1) {
        rm.closest("[data-item]").remove();
        total();
      }
    });
    box.querySelector("[name=option]")?.addEventListener("change", (e) => {
      const o = options.find((x) => x.id === e.target.value);
      $("#invoiceItems").innerHTML = itemRow(o ? o.itemName : info.fallbackItemName, o ? o.amount : null);
      if (o?.dueDate && o.dueDate >= info.date) box.elements.dueDate.value = o.dueDate;
      total();
    });
    box.querySelector("[data-add-item]").addEventListener("click", () => {
      $("#invoiceItems").insertAdjacentHTML("beforeend", itemRow("", null));
    });
    box.querySelector("[data-cancel]").addEventListener("click", () => box.remove());
    box.addEventListener("submit", async (e) => {
      e.preventDefault();
      const list = items().filter((x) => x.name || x.amount);
      if (!list.length || list.some((x) => !x.name || !(x.amount > 0)))
        return notice("У каждой строки счёта должны быть название и сумма больше нуля.");
      const fd = new FormData(box);
      const btn = box.querySelector("button.primary");
      btn.disabled = true;
      btn.textContent = "Формируем…";
      try {
        const format = fd.get("format") === "pdf" ? "pdf" : "docx";
        const name = await downloadPost(
          "/api/crm/deals/" + encodeURIComponent(d.id) + "/invoice",
          {
            format,
            number: String(fd.get("number") || "").trim(),
            dueDate: fd.get("dueDate") || "",
            items: list
          },
          "Счёт." + format
        );
        await openDeal(d.id);
        notice("Счёт скачан: " + name);
      } catch (err) {
        notice(err.message);
        btn.disabled = false;
        btn.textContent = "Скачать счёт";
      }
    });
  }
  function refusalForm() {
    const reasons = currentDeal.lossReasons || [];
    $("#refusalSlot")?.remove();
    const box = document.createElement("form");
    box.id = "refusalSlot";
    box.className = "inline-form";
    box.innerHTML =
      "<label>Причина отказа" +
      (reasons.length
        ? '<select name="reason" required><option value="">Выберите причину</option>' +
          reasons.map((r) => "<option>" + esc(r) + "</option>").join("") +
          "</select>"
        : '<input name="reason" required maxlength="300">') +
      '</label><div class="formrow"><button class="primary">Перевести в отказ</button><button type="button" class="quiet" data-cancel>Отмена</button></div>';
    ($("#nowSlot") || $("#dealDetail")).appendChild(box);
    box.querySelector("[data-cancel]").addEventListener("click", () => box.remove());
    box.addEventListener("submit", (e) => {
      e.preventDefault();
      const reason = String(new FormData(box).get("reason") || "").trim();
      if (reason) postStage("refused", { reason });
    });
    box.querySelector("[name=reason]").focus();
  }
  async function postStage(target, { reason = "", channel = "", confirm = false } = {}) {
    try {
      await api("/api/crm/deals/" + encodeURIComponent(currentDeal.id) + "/stage", {
        method: "POST",
        body: JSON.stringify({ stage: target, version: currentDeal.version, reason, channel, confirm })
      });
      await load();
      await openDeal(currentDeal.id);
    } catch (e) {
      const d = currentDeal;
      if (target === "booking" && (!d.tour || d.saleAmount == null))
        return stageHint(
          "tour",
          "Для этапа «Бронь» нужны тур и стоимость продажи. Заполните форму и сохраните, затем смените этап."
        );
      if (target === "payment") {
        if (d.saleAmount == null)
          return stageHint("tour", "Укажите стоимость продажи, затем внесите оплату от туриста.");
        return stageHint("payment", "Этап «Оплата» ставится сам после первой оплаты туриста. Внесите оплату.");
      }
      if (target === "awaiting_departure") {
        if (!d.dateFrom || !d.dateTo)
          return stageHint("params", "Для этапа «Ожидает вылета» укажите даты вылета и возвращения.");
        if (d.saleAmount == null) return stageHint("tour", "Укажите стоимость продажи.");
        if (e.data?.code === "CUSTOMER_DEBT_REMAINS")
          return stageHint(
            "payment",
            "Турист оплатил не всю сумму. После полной оплаты этап «Ожидает вылета» поставится сам."
          );
      }
      notice(e.message);
    }
  }
  async function changeStage(target) {
    if (!target || target === currentDeal.stage) return;
    const order = stageSteps
      .map((x) => x[0])
      .filter((k) => !(currentDeal.hasFlight === false && k === "awaiting_departure"));
    const from = order.indexOf(currentDeal.stage),
      to = order.indexOf(target);
    if (from >= 0 && to > from + 1)
      return notice(
        "Этапы идут по порядку. Сейчас можно перейти на «" + stageSteps.find((x) => x[0] === order[from + 1])[1] + "»."
      );
    let reason = "",
      channel = "",
      confirm = false;
    if (target === "refused") return refusalForm();
    if (stages.findIndex((x) => x[0] === target) < stages.findIndex((x) => x[0] === currentDeal.stage)) {
      reason = prompt("Причина возврата на предыдущий этап");
      if (!reason) return;
      confirm = true;
    }
    if (target === "completed") {
      if (
        !window.confirm(
          currentDeal.hasFlight === false
            ? "Завершить сделку? Тур без перелёта завершается после полной оплаты."
            : "Завершить сделку?"
        )
      )
        return;
      confirm = true;
    }
    if (target === "booking" && (!currentDeal.tour || currentDeal.saleAmount == null))
      return stageHint(
        "tour",
        "Для этапа «Бронь» нужны тур и стоимость продажи. Заполните форму и сохраните, затем смените этап."
      );
    if (target === "collection_sent" && !(currentDeal.collections || []).length) {
      channel = prompt("Укажите подборку или канал отправки");
      if (!channel) return;
    }
    return postStage(target, { reason, channel, confirm });
  }
  async function editDealForm(d, draft) {
    $("#dealEditSlot").innerHTML =
      '<form id="dealEditForm" class="inline-form"><label>Направление<input name="destination" value="' +
      esc(d.destination || "") +
      '"></label><div class="formrow"><label>Дата начала/вылета<input name="dateFrom" type="date" value="' +
      isoDate(d.dateFrom) +
      '"></label><label>Дата возвращения<input name="dateTo" type="date" value="' +
      isoDate(d.dateTo) +
      '"></label></div><div class="formrow"><label>Взрослые<input name="adults" type="number" min="0" value="' +
      (d.adults ?? "") +
      '"></label><label>Дети<input name="children" type="number" min="0" value="' +
      (d.children ?? "") +
      '"></label></div><label>Бюджет, ₽<input name="budget" type="number" min="0" value="' +
      (d.budget == null ? "" : d.budget / 100) +
      '"></label><label>Стоимость продажи, ₽<input name="saleAmount" type="number" min="0" value="' +
      (d.saleAmount == null ? "" : d.saleAmount / 100) +
      '"></label><label>Удержание, ₽<input name="retentionAmount" type="number" min="0" value="' +
      (d.retentionAmount == null ? "" : d.retentionAmount / 100) +
      '"></label><label>Туроператор<input name="operator" value="' +
      esc(d.operator || "") +
      '"></label><label>Номер брони<input name="bookingNumber" value="' +
      esc(d.bookingNumber || "") +
      '"></label><button class="primary">Сохранить изменения</button></form>';
    const form = $("#dealEditForm");
    if (!draft) {
      try {
        draft = await api("/api/crm/drafts?entity_type=deal&entity_id=" + encodeURIComponent(d.id));
      } catch {
        draft = null;
      }
    }
    if (draft && draft.draft_payload) {
      fillForm(form, draft.draft_payload);
      draftStatus(form, "Восстановлены несохранённые изменения от " + shortDate(draft.updated_at));
    }
    attachDraft(form, "deal", d.id, draft && draft.id ? draft : null);
    $("#dealEditForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.currentTarget));
      for (const k of ["budget", "saleAmount", "retentionAmount"])
        v[k] = v[k] === "" ? null : Math.round(Number(v[k]) * 100);
      for (const k of ["adults", "children"]) v[k] = v[k] === "" ? null : Number(v[k]);
      v.version = d.version;
      try {
        await api("/api/crm/deals/" + encodeURIComponent(d.id), { method: "PATCH", body: JSON.stringify(v) });
        await dropDraft(form);
        await refreshDeal();
      } catch (err) {
        notice(err.message);
      }
    });
  }
  function addTaskForm() {
    $("#taskFormSlot").innerHTML =
      '<form id="dealTaskForm" class="inline-form"><label>Текст задачи<input name="text" required maxlength="2000" placeholder="Позвонить клиенту" data-pii-check></label><div class="formrow"><label>Срок<input name="dueDate" type="date"></label><label>Время (необязательно)<input name="dueTime" type="time"></label><label>Тип<select name="type"><option value="call">Звонок</option><option value="reminder">Напоминание</option><option value="payment">Оплата</option><option value="other">Другое</option></select></label></div><button class="secondary">Создать задачу</button></form>';
    $("#dealTaskForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.currentTarget));
      v.dealId = currentDeal.id;
      v.clientId = currentDeal.clientId;
      if (v.dueTime && !v.dueDate) {
        notice("Укажите дату задачи");
        return;
      }
      Object.assign(v, deadlineInput(v.dueDate, v.dueTime));
      delete v.dueDate;
      delete v.dueTime;
      try {
        await api("/api/crm/tasks", { method: "POST", body: JSON.stringify(v) });
        await refreshDeal();
        await load();
      } catch (err) {
        notice(err.message);
      }
    });
  }
  function reactionMarkup(c) {
    if (c.ledToPurchase) return '<span class="green-text">Привела к покупке</span>';
    if (!c.views) return '<span class="amber-text">Не открыта</span>';
    return (
      '<span class="' +
      (c.views >= 3 ? "green-text" : "muted") +
      '">Открыта ' +
      c.views +
      " " +
      plural(c.views, "раз", "раза", "раз") +
      "</span>"
    );
  }
  function clientSince(v) {
    return v
      ? new Date(v)
          .toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" })
          .replace(/^\d+\s/, "")
          .replace(" г.", "")
      : "";
  }
  function closeClientCard() {
    $("#clientDetailSlot").innerHTML = "";
    $("#clientsView").classList.remove("client-open");
    renderClients();
  }
  function tripDates(trip) {
    if (!trip?.dateFrom) return "";
    const format = (v, opts) => new Date(v + "T12:00:00Z").toLocaleDateString("ru-RU", { ...opts, timeZone: "UTC" });
    const from = trip.dateFrom.slice(0, 10);
    const to = trip.dateTo?.slice(0, 10);
    const full = { day: "numeric", month: "long", year: "numeric" };
    if (!to || to === from) return format(from, full);
    if (from.slice(0, 7) === to.slice(0, 7)) return Number(from.slice(8)) + "–" + format(to, full);
    return format(from, full) + " – " + format(to, full);
  }
  function clientOverviewTiles(overview) {
    const trip = overview.nextTrip;
    const debt = overview.customerDebt;
    if (!debt && !trip) return "";
    const link = (id, label) =>
      '<button type="button" class="quiet client-overview-link" data-deal="' +
      esc(id) +
      '">' +
      esc(label) +
      " →</button>";
    const debtRows = debt?.deals || [];
    const nearest = debtRows.find((d) => d.dueAt);
    const note =
      (debt?.restricted ? "По доступным оплатам · " : "") +
      (debtRows.length
        ? debtRows.length + " " + plural(debtRows.length, "сделка", "сделки", "сделок")
        : "Нет рассчитанного остатка") +
      (nearest ? " · доплата до " + shortDate(nearest.dueAt) : "");
    return (
      '<div class="client-overview-tiles"><section class="panel client-overview-tile">' +
      '<small>Ближайшая поездка</small><strong class="' +
      (trip ? "client-trip-value" : "") +
      '">' +
      esc(trip ? tripDates(trip) : "Нет запланированных") +
      "</strong>" +
      '<span class="muted small">' +
      esc(trip?.destination || (trip ? stageName(trip.stage) : "Подтверждённые поездки с датой")) +
      "</span>" +
      (trip ? link(trip.id, "Открыть") : "") +
      '</section><section class="panel client-overview-tile"><small>Остаток к оплате</small><strong class="' +
      (debtRows.length ? "amber-text" : "") +
      '">' +
      esc(debt ? paymentRubles(debt.amount) : "—") +
      '</strong><span class="muted small">' +
      esc(debt ? note : "Нет данных") +
      "</span>" +
      (debtRows.length === 1
        ? link(debtRows[0].id, "Открыть")
        : debtRows.length > 1
          ? '<details class="client-debt-details"><summary>Показать сделки</summary>' +
            debtRows
              .map(
                (d) =>
                  '<div class="client-debt-row">' +
                  link(d.id, d.destination || "Сделка") +
                  "<span>" +
                  esc(paymentRubles(d.balance)) +
                  "</span></div>"
              )
              .join("") +
            "</details>"
          : "") +
      "</section></div>"
    );
  }
  async function openClient(id) {
    try {
      let c = clients.find((x) => x.id === id);
      const [overview, profile] = await Promise.all([
        api("/api/crm/clients/" + encodeURIComponent(id) + "/overview"),
        api("/api/crm/clients/" + encodeURIComponent(id) + "/profile")
      ]);
      clientProfile = profile;
      c = c || { id, ...overview.client };
      const archived = !!(c.profile?.archivedAt || profile.archivedAt || overview.client?.archivedAt);
      const canCreate = !archived && overview.canWrite === true;
      view("clients");
      $("#clientsView").classList.add("client-open");
      const prefs = [
        ...(profile.tags || []),
        ...Object.values(profile.preferences || {}).filter((v) => typeof v === "string" || typeof v === "number")
      ]
        .map(String)
        .filter(Boolean);
      const companions = (profile.companions || [])
        .map((x) => (x.relation ? x.name + " (" + x.relation + ")" : x.name))
        .join(", ");
      const st = overview.stats || {};
      const sourceName =
        {
          website: "сайт",
          site: "сайт",
          instagram: "Instagram",
          telegram: "Telegram",
          whatsapp: "WhatsApp",
          referral: "рекомендация",
          phone: "звонок"
        }[profile.source] || profile.source;
      $("#clientDetailSlot").innerHTML =
        '<button class="quiet back" id="clientBack">← Все клиенты</button><div class="client-grid"><aside class="panel client-card"><h1>' +
        esc(c.name || "Клиент") +
        "</h1><p>" +
        esc(c.phone || "") +
        "<br>" +
        esc(c.email || "") +
        '</p><p class="muted">' +
        [
          sourceName ? "Источник: " + esc(sourceName) : "",
          profile.createdAt || c.createdAt ? "клиент с " + esc(clientSince(profile.createdAt || c.createdAt)) : ""
        ]
          .filter(Boolean)
          .join(" · ") +
        "</p>" +
        (archived ? '<span class="tag tag-archived">В архиве</span>' : "") +
        "<h3>Предпочтения</h3>" +
        (prefs.length
          ? '<div class="pref-chips">' +
            prefs.map((p) => '<span class="chip chip-purple">' + esc(p) + "</span>").join("") +
            "</div>"
          : '<p class="muted">Пока не указаны</p>') +
        "<h3>Путешествуют вместе</h3><p>" +
        (companions ? esc(companions) : '<span class="muted">Не указано</span>') +
        "</p>" +
        (profile.comment ? "<h3>Комментарий</h3><p>" + esc(profile.comment) + "</p>" : "") +
        (canCreate
          ? '<div class="client-create-actions"><button type="button" class="primary wide" id="clientNewDeal">＋ Новая заявка</button>' +
            '<a class="secondary wide" href="/cabinet#new?clientId=' +
            encodeURIComponent(id) +
            '">＋ Подборка для клиента</a></div>'
          : "") +
        '</aside><div class="client-main"><div class="client-stats"><div class="panel stat"><small>Покупок</small><strong>' +
        (st.purchases || 0) +
        '</strong></div><div class="panel stat"><small>Сумма туров</small><strong>' +
        money(st.total || 0) +
        '</strong></div><div class="panel stat"><small>Средний чек</small><strong>' +
        money(st.averageCheck) +
        "</strong></div></div>" +
        clientOverviewTiles(overview) +
        '<section class="panel"><h2>Сделки</h2>' +
        ((overview.deals || [])
          .map(
            (d) =>
              '<div class="client-deal" data-deal="' +
              esc(d.id) +
              '" tabindex="0"><span><b>' +
              esc(d.destination || "Направление не указано") +
              (d.dateFrom
                ? ", " +
                  esc(
                    new Date(d.dateFrom)
                      .toLocaleDateString("ru-RU", { month: "long", year: "numeric" })
                      .replace(" г.", "")
                  )
                : "") +
              "</b> · " +
              esc(d.stage === "completed" ? "отдохнули" : stageName(d.stage).toLowerCase()) +
              "</span><b>" +
              money(d.saleAmount) +
              "</b></div>"
          )
          .join("") || '<p class="muted">Сделок пока нет</p>') +
        '</section><section class="panel"><h2>Подборки и реакция</h2>' +
        ((overview.collections || [])
          .map(
            (x) =>
              '<div class="client-coll"><span>' +
              esc(x.title) +
              (x.offers ? ", " + x.offers + " " + plural(x.offers, "отель", "отеля", "отелей") : "") +
              " · " +
              shortDate(x.sentAt) +
              "</span>" +
              reactionMarkup(x) +
              "</div>"
          )
          .join("") || '<p class="muted">Подборки клиенту ещё не отправлялись</p>') +
        "</section>" +
        (archived
          ? '<p class="muted">Эта запись архивная и доступна только для просмотра.</p>'
          : '<details class="panel more"><summary>Изменить контакты</summary><form id="clientContactsForm" class="inline-form"><label>Имя<input name="name" maxlength="150" value="' +
            esc(c.name || "") +
            '"></label><div class="formrow"><label>Телефон<input name="phone" maxlength="80" value="' +
            esc(c.phone || "") +
            '"></label><label>Email<input name="email" type="email" maxlength="150" value="' +
            esc(c.email || "") +
            '"></label></div><div id="contactsDupHint"></div><button class="primary">Сохранить контакты</button>' +
            (crmRole === "admin"
              ? '<button type="button" class="quiet danger-text" id="archiveClient">Архивировать клиента</button>'
              : "") +
            '</form></details><details class="panel more"><summary>Редактировать профиль</summary><form id="clientProfileForm" class="inline-form"><label>Источник<input name="source" value="' +
            esc(profile.source || "") +
            '"></label><label>Дата рождения<input type="date" name="birthday" value="' +
            isoDate(profile.birthday) +
            '"></label><label>Предпочтения через запятую<input name="tags" value="' +
            esc((profile.tags || []).join(", ")) +
            '" placeholder="Песчаный пляж, Отели 5★, Прямой рейс"></label><label>Путешествуют вместе (по одному на строку: имя — кто)<textarea name="companions" rows="3">' +
            esc((profile.companions || []).map((x) => x.name + (x.relation ? " — " + x.relation : "")).join("\n")) +
            '</textarea></label><label>Комментарий<textarea name="comment" rows="3" data-pii-check>' +
            esc(profile.comment || "") +
            "</textarea></label>" +
            piiNote() +
            '<label class="checkline"><input type="checkbox" name="marketingConsent" ' +
            (profile.marketingConsentAt ? "checked" : "") +
            '> Есть согласие на маркетинговую рассылку</label><button class="primary">Сохранить профиль</button></form></details>') +
        (crmRole === "admin" && !archived
          ? '<details class="panel more"><summary>Объединить дубликат</summary><p class="muted">Перенесёт сделки и историю в выбранную карточку. Исходная запись останется в архиве.</p><form id="clientMergeForm" class="inline-form"><label>Основная карточка<select name="targetClientId" required><option value="">Выберите клиента</option>' +
            clients
              .filter((x) => x.id !== id && !x.profile?.archivedAt)
              .map(
                (x) =>
                  '<option value="' +
                  esc(x.id) +
                  '">' +
                  esc(x.name || x.phone || x.id) +
                  " · " +
                  esc(x.phone || x.email || "") +
                  "</option>"
              )
              .join("") +
            '</select></label><label>Причина объединения<input name="reason" required maxlength="1000" placeholder="Например, обнаружен дубликат"></label><button class="secondary" type="submit">Проверить и объединить</button></form></details>'
          : "") +
        "</div></div>";
      $("#clientBack").addEventListener("click", closeClientCard);
      $("#clientNewDeal")?.addEventListener("click", () => newDeal(null, c));
      const contactsForm = $("#clientContactsForm");
      if (contactsForm) {
        watchDuplicates(contactsForm, $("#contactsDupHint"), null, id);
        contactsForm.addEventListener("submit", async (e) => {
          e.preventDefault();
          const v = Object.fromEntries(new FormData(contactsForm));
          if (!v.name.trim() && !v.phone.trim() && !v.email.trim())
            return notice("Заполните хотя бы одно поле: имя, телефон или email.");
          try {
            await api("/api/clients/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(v) });
            await load();
            await openClient(id);
            notice("Контакты клиента сохранены.");
          } catch (err) {
            notice(err.message);
          }
        });
        $("#archiveClient")?.addEventListener("click", async () => {
          if (
            !window.confirm(
              "Архивировать клиента «" +
                (c.name || "Клиент") +
                "»? Сделки и история сохранятся, карточка станет доступна только для просмотра."
            )
          )
            return;
          try {
            await api("/api/clients/" + encodeURIComponent(id), { method: "DELETE" });
            await load();
            closeClientCard();
            notice("Клиент перенесён в архив.");
          } catch (err) {
            notice(err.message);
          }
        });
      }
      // Clicks are handled once by the shared document handler. Existing rows also support Enter.
      $$("#clientDetailSlot .client-deal[data-deal]").forEach((el) =>
        el.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            openDeal(el.dataset.deal);
          }
        })
      );
      const profileForm = $("#clientProfileForm");
      if (profileForm) {
        api("/api/crm/drafts?entity_type=client&entity_id=" + encodeURIComponent(id))
          .then((dr) => {
            if (dr && dr.draft_payload) {
              fillForm(profileForm, dr.draft_payload);
              draftStatus(profileForm, "Восстановлены несохранённые изменения от " + shortDate(dr.updated_at));
              profileForm.closest("details").open = true;
            }
            attachDraft(profileForm, "client", id, dr && dr.id ? dr : null);
          })
          .catch(() => attachDraft(profileForm, "client", id, null));
      }
      if (profileForm)
        profileForm.addEventListener("submit", async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const companionsList = String(f.get("companions") || "")
            .split("\n")
            .map((line) => {
              const [name, ...rest] = line.split("—");
              return { name: name.trim(), relation: rest.join("—").trim() };
            })
            .filter((x) => x.name);
          const v = {
            version: clientProfile.version,
            source: f.get("source"),
            birthday: f.get("birthday") || null,
            preferences: clientProfile.preferences || {},
            tags: String(f.get("tags") || "")
              .split(",")
              .map((x) => x.trim())
              .filter(Boolean),
            companions: companionsList,
            comment: f.get("comment"),
            marketingConsentAt: f.get("marketingConsent")
              ? clientProfile.marketingConsentAt || new Date().toISOString()
              : null
          };
          try {
            await api("/api/crm/clients/" + encodeURIComponent(id) + "/profile", {
              method: "PUT",
              body: JSON.stringify(v)
            });
            await dropDraft(profileForm);
            notice("Профиль клиента сохранён.");
            await openClient(id);
          } catch (err) {
            notice(err.message);
          }
        });
      const mergeForm = $("#clientMergeForm");
      if (mergeForm)
        mergeForm.addEventListener("submit", async (e) => {
          e.preventDefault();
          const v = Object.fromEntries(new FormData(mergeForm));
          if (!v.targetClientId || !v.reason.trim()) return notice("Выберите основную карточку и укажите причину.");
          const target = clients.find((x) => x.id === v.targetClientId);
          if (
            !confirm(
              "Объединить «" +
                (c.name || "Клиент") +
                "» с «" +
                (target?.name || "выбранным клиентом") +
                "»? Сделки и история будут перенесены в основную карточку, исходная запись уйдёт в архив."
            )
          )
            return;
          try {
            await api("/api/crm/clients/merge", {
              method: "POST",
              body: JSON.stringify({ sourceClientId: id, targetClientId: v.targetClientId, reason: v.reason.trim() })
            });
            await load();
            await openClient(v.targetClientId);
            notice("Клиенты объединены. Исходная запись находится в архиве.");
          } catch (err) {
            notice(err.message);
          }
        });
    } catch (e) {
      notice(e.message);
    }
  }
  function inboxStatusName(s) {
    return (
      {
        pending: "В очереди",
        processing: "Обрабатывается",
        processed: "Обработана",
        deferred: "Отложена",
        manual_review: "Нужна проверка",
        failed: "Ошибка обработки"
      }[s] ||
      s ||
      "—"
    );
  }
  async function loadInbox(status = "") {
    try {
      const d = await api("/api/crm/inbox" + (status ? "?status=" + encodeURIComponent(status) : "")),
        items = d.items || [];
      $("#inboxList").innerHTML =
        '<div class="inbox-toolbar"><label>Статус заявки<select id="inboxStatus"><option value="">Все статусы</option>' +
          ["pending", "processing", "processed", "deferred", "manual_review", "failed"]
            .map(
              (s) =>
                '<option value="' + s + '" ' + (status === s ? "selected" : "") + ">" + inboxStatusName(s) + "</option>"
            )
            .join("") +
          '</select></label><span class="muted">Всего: ' +
          esc(d.total ?? items.length) +
          "</span></div>" +
          items
            .map(
              (x) =>
                '<div class="inbox-row ' +
                (["manual_review", "failed"].includes(x.status) ? "inbox-row-alert" : "") +
                '" data-inbox="' +
                esc(x.id) +
                '"><div><strong>Заявка ' +
                esc(x.request_id || x.id) +
                "</strong><small>" +
                date(x.created_at) +
                " · " +
                inboxStatusName(x.status) +
                '</small></div><div class="inbox-row-meta"><span class="tag">' +
                inboxStatusName(x.status) +
                "</span><small>Попыток: " +
                esc(x.attempts) +
                "</small></div></div>"
            )
            .join("") || '<div class="empty">Заявок с таким статусом нет</div>';
      $("#inboxStatus").onchange = (e) => loadInbox(e.target.value);
    } catch (e) {
      $("#inboxList").textContent = e.message;
    }
  }
  async function openInbox(id) {
    try {
      const x = await api("/api/crm/inbox/" + encodeURIComponent(id)),
        p = x.payload || {},
        c = p.client || p.contact || p.customer || p,
        actionable = !["processed", "processing"].includes(x.status);
      $("#inboxList").innerHTML =
        '<button class="quiet" id="inboxBack">← К входящим</button><div class="inbox-detail-head"><div><p class="eyebrow">ВХОДЯЩЕЕ ОБРАЩЕНИЕ</p><h2>Заявка ' +
        esc(x.request_id || x.id) +
        '</h2><p class="muted">' +
        date(x.created_at) +
        " · " +
        inboxStatusName(x.status) +
        '</p></div><span class="tag">' +
        inboxStatusName(x.status) +
        '</span></div><section class="inbox-contact"><p class="eyebrow">КОНТАКТЫ</p><h3>' +
        esc(c.name || c.fullName || "Имя не указано") +
        "</h3><p>" +
        esc(c.phone || "Телефон не указан") +
        " · " +
        esc(c.email || "Email не указан") +
        '</p></section><div class="inbox-facts"><div><small>Попыток обработки</small><b>' +
        esc(x.attempts ?? 0) +
        "</b></div><div><small>Следующая попытка</small><b>" +
        date(x.next_attempt_at) +
        "</b></div><div><small>Обработана</small><b>" +
        date(x.processed_at) +
        "</b></div></div>" +
        (x.last_error ? '<div class="inbox-error"><b>Последняя ошибка</b><p>' + esc(x.last_error) + "</p></div>" : "") +
        (x.resolution
          ? '<div class="event"><b>Решение: ' +
            esc(x.resolution.action) +
            "</b><small>" +
            esc(x.resolution.reason || "Причина не указана") +
            "</small></div>"
          : "") +
        '<details class="payload-details"><summary>Исходные данные заявки</summary><pre class="payload">' +
        esc(JSON.stringify(p, null, 2)) +
        "</pre></details>" +
        (actionable
          ? '<section class="inbox-resolve"><h3>Ручная обработка</h3><form id="inboxResolveForm" class="inline-form"><label>Действие<select name="action"><option value="create_deal">Создать сделку / продолжить обработку</option><option value="link_client">Привязать к существующему клиенту</option><option value="duplicate">Отметить как дубль</option><option value="spam">Закрыть как спам</option></select></label><label id="inboxClientField" hidden>Существующий клиент<select name="clientId"><option value="">Выберите клиента</option>' +
            clients
              .filter((z) => !z.profile?.archivedAt)
              .map(
                (z) =>
                  '<option value="' +
                  esc(z.id) +
                  '">' +
                  esc(z.name || z.phone || z.id) +
                  " · " +
                  esc(z.phone || z.email || "") +
                  "</option>"
              )
              .join("") +
            '</select></label><label id="inboxReasonField" hidden>Причина закрытия<input name="reason" maxlength="1000" placeholder="Укажите причину"></label><button class="primary">Подтвердить обработку</button></form><button class="secondary" id="inboxRetry">Поставить в очередь повторной обработки</button></section>'
          : "");
      $("#inboxBack").onclick = () => loadInbox();
      const form = $("#inboxResolveForm");
      if (form) {
        const action = form.elements.action;
        const update = () => {
          const link = action.value === "link_client",
            needsReason = ["duplicate", "spam"].includes(action.value);
          $("#inboxClientField").hidden = !link;
          $("#inboxReasonField").hidden = !needsReason;
          form.elements.clientId.required = link;
          form.elements.reason.required = needsReason;
        };
        action.onchange = update;
        update();
        form.onsubmit = async (e) => {
          e.preventDefault();
          const v = Object.fromEntries(new FormData(form));
          if (v.action === "link_client" && !v.clientId) return notice("Выберите клиента.");
          if (["duplicate", "spam"].includes(v.action) && !v.reason.trim()) return notice("Укажите причину.");
          await resolveInbox(id, x.version, v.action, v.clientId || null, v.reason || "");
        };
      }
      $("#inboxRetry")?.addEventListener("click", async () => {
        try {
          await api("/api/crm/inbox/" + encodeURIComponent(id) + "/retry", {
            method: "POST",
            body: JSON.stringify({ version: x.version })
          });
          notice("Заявка поставлена в очередь повторной обработки.");
          loadInbox();
        } catch (e) {
          notice(e.message);
        }
      });
    } catch (e) {
      notice(e.message);
    }
  }
  async function resolveInbox(id, version, action, clientId, reason) {
    try {
      await api("/api/crm/inbox/" + encodeURIComponent(id) + "/resolve", {
        method: "POST",
        body: JSON.stringify({ version, action, clientId, reason })
      });
      notice("Заявка обработана.");
      await load();
      await loadInbox();
    } catch (e) {
      notice(e.message);
    }
  }
  async function loadSettings() {
    const panel = $("#settingsPanel");
    if (!panel) return;
    try {
      const s = await api("/api/crm/settings");
      const p = s.managerPermissions || {},
        t = s.signalThresholds || {},
        n = s.notifications || {};
      panel.innerHTML =
        '<form id="settingsForm" class="inline-form"><h2>Доступ менеджеров</h2><label class="checkline"><input type="checkbox" name="managersCanViewAllDeals" ' +
        (s.managersCanViewAllDeals ? "checked" : "") +
        '> Менеджеры видят все сделки организации</label><div class="permission-list"><label class="checkline"><input type="checkbox" name="operator_payments" ' +
        (p.operator_payments ? "checked" : "") +
        '> Разрешить оплату оператору</label><label class="checkline"><input type="checkbox" name="refunds" ' +
        (p.refunds ? "checked" : "") +
        '> Разрешить оформление возвратов</label><label class="checkline"><input type="checkbox" name="close_operator_settlement" ' +
        (p.close_operator_settlement ? "checked" : "") +
        '> Разрешить закрытие расчёта с оператором</label><label class="checkline"><input type="checkbox" name="manage_inbox" ' +
        (p.manage_inbox ? "checked" : "") +
        '> Разрешить ручную обработку входящих заявок</label></div><h2>Сигналы CRM</h2><label>За сколько дней до вылета сигнализировать о долге<input name="debtDays" type="number" min="0" max="60" step="1" value="' +
        esc(t.debt_before_departure_days ?? 7) +
        '"></label><h2>Причины отказа</h2><label>Одна причина на строку<textarea name="lossReasons" rows="5">' +
        esc((s.lossReasons || []).join("\n")) +
        '</textarea></label><h2>Уведомления</h2><label>Настройки уведомлений (JSON-объект)<textarea name="notifications" rows="5">' +
        esc(JSON.stringify(n, null, 2)) +
        '</textarea></label><input type="hidden" name="version" value="' +
        esc(s.version) +
        '"><button class="primary">Сохранить настройки</button></form>';
      $("#settingsForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        let notifications = {};
        try {
          notifications = JSON.parse(f.get("notifications") || "{}");
          if (!notifications || Array.isArray(notifications) || typeof notifications !== "object") throw Error();
        } catch {
          return notice("Уведомления должны быть корректным JSON-объектом.");
        }
        const debtDays = Number(f.get("debtDays"));
        if (!Number.isInteger(debtDays) || debtDays < 0 || debtDays > 60)
          return notice("Порог долга должен быть от 0 до 60 дней.");
        const v = {
          version: Number(f.get("version")),
          managersCanViewAllDeals: f.get("managersCanViewAllDeals") === "on",
          managerPermissions: {
            operator_payments: f.get("operator_payments") === "on",
            refunds: f.get("refunds") === "on",
            close_operator_settlement: f.get("close_operator_settlement") === "on",
            manage_inbox: f.get("manage_inbox") === "on"
          },
          signalThresholds: { debt_before_departure_days: debtDays },
          lossReasons: String(f.get("lossReasons") || "")
            .split("\n")
            .map((x) => x.trim())
            .filter(Boolean),
          notifications
        };
        try {
          await api("/api/crm/settings", { method: "PUT", body: JSON.stringify(v) });
          notice("Настройки CRM сохранены.");
          await loadSettings();
        } catch (err) {
          notice(err.message);
          if (err.message.includes("изменились")) await loadSettings();
        }
      });
    } catch (e) {
      if (/разреш|доступ/i.test(e.message)) {
        const nav = $("#settingsNav");
        if (nav) nav.hidden = true;
        panel.textContent = "Настройки доступны только администратору организации.";
      } else panel.textContent = e.message;
    }
  }
  let reportPeriod = { from: "", to: "" },
    reportRequest = 0,
    responseListRequest = 0;
  let responseListState = null;
  function responseMetricsMarkup(data) {
    if (!data) return "";
    const active = responseListState?.filter;
    const count = (n) => Number(n || 0).toLocaleString("ru-RU");
    const percent = data.percentage == null ? "—" : count(data.percentage) + "%";
    return (
      '<div class="response-metrics">' +
      '<button type="button" class="response-metric recorded" data-response-filter="recorded" aria-pressed="' +
      String(active === "recorded") +
      '"' +
      (!data.recorded ? " disabled" : "") +
      "><small>Ответ зафиксирован</small><strong>" +
      count(data.recorded) +
      " из " +
      count(data.total) +
      "</strong><span>" +
      percent +
      " новых заявок" +
      (data.recorded ? " · открыть →" : "") +
      "</span></button>" +
      '<button type="button" class="response-metric missing" data-response-filter="missing" aria-pressed="' +
      String(active === "missing") +
      '"' +
      (!data.missing ? " disabled" : "") +
      "><small>Ответ не зафиксирован</small><strong>" +
      count(data.missing) +
      "</strong><span>" +
      count(data.missingActive) +
      " активных · " +
      count(data.missingClosed) +
      " закрыты" +
      (data.missing ? " · открыть →" : "") +
      "</span></button>" +
      '<div class="response-metric"><small>Медиана времени до отметки</small><strong>' +
      esc(responseDuration(data.medianSeconds)) +
      "</strong><span>По " +
      count(data.recorded) +
      " заявкам с отметкой</span></div></div>"
    );
  }
  function responseSectionMarkup(data, timeZone) {
    if (!data) return "";
    return (
      '<section class="report-section" id="responseReport"><div class="response-report-head"><div><h3>Скорость обработки заявок</h3>' +
      '<p class="muted">От создания заявки в CRM до отметки первого ответа менеджером.</p></div><small class="muted" id="responseAsOf">' +
      "На " +
      esc(responseDate(data.asOf, timeZone)) +
      " · " +
      esc(timeZone) +
      '</small></div><div id="responseMetrics">' +
      responseMetricsMarkup(data) +
      '</div><p class="muted response-report-note">Период — дата создания заявки. Недозвон и автоматические уведомления не считаются ответом. ' +
      "Заявки до запуска учёта исключены. Отсутствие отметки не доказывает отсутствие ответа.</p>" +
      (!data.total ? '<p class="empty">Нет новых заявок с учётом ответа за этот период.</p>' : "") +
      '<div id="responseList" hidden></div></section>'
    );
  }
  async function showResponseList(filter, activeOnly, timeZone, extend = false) {
    const holder = $("#responseList");
    if (!holder) return;
    const request = ++responseListRequest,
      report = reportRequest;
    const cursor = extend ? responseListState?.next : null;
    if (extend && !cursor) return;
    if (!extend) responseListState = { filter, activeOnly, items: [], next: null };
    const q = new URLSearchParams({ response: filter, responseActive: activeOnly ? "1" : "0" });
    if (reportPeriod.from) q.set("from", reportPeriod.from);
    if (reportPeriod.to) q.set("to", reportPeriod.to);
    if (cursor) {
      q.set("responseAfterAt", cursor.at);
      q.set("responseAfterId", cursor.id);
    }
    holder.hidden = false;
    holder.setAttribute("aria-busy", "true");
    if (!extend) holder.innerHTML = '<p class="muted">Загружаем заявки…</p>';
    else holder.querySelector("#responseMore")?.setAttribute("disabled", "");
    try {
      const result = await api("/api/crm/reports/summary?" + q);
      if (request !== responseListRequest || report !== reportRequest || !holder.isConnected) return;
      const data = result.responseTracking;
      const items = [...responseListState.items];
      const seen = new Set(items.map((x) => x.id));
      for (const item of data.items)
        if (!seen.has(item.id)) {
          items.push(item);
          seen.add(item.id);
        }
      responseListState = { filter, activeOnly, items, next: data.next };
      $("#responseMetrics").innerHTML = responseMetricsMarkup(data);
      $("#responseAsOf").textContent = "На " + responseDate(data.asOf, timeZone) + " · " + timeZone;
      const stageLabels = Object.fromEntries(stages);
      const rows = items
        .map(
          (x) =>
            "<tr><td><b>" +
            esc([x.client_name, x.destination].filter(Boolean).join(" · ") || "Заявка") +
            "</b></td><td>" +
            esc(responseDate(x.created_at, timeZone)) +
            "</td><td>" +
            esc(x.manager_name || "Не назначен") +
            "</td><td>" +
            esc(stageLabels[x.stage] || x.stage) +
            "</td><td>" +
            esc(responseDuration(x.elapsed_seconds)) +
            '</td><td><button type="button" class="secondary" data-deal="' +
            esc(x.id) +
            '">Открыть →</button></td></tr>'
        )
        .join("");
      holder.innerHTML =
        '<div class="response-list-head"><h4>' +
        (filter === "missing" ? "Ответ не зафиксирован" : "Ответ зафиксирован") +
        '</h4><div class="response-list-actions">' +
        (filter === "missing"
          ? '<button type="button" class="secondary" data-response-active="' +
            (activeOnly ? "0" : "1") +
            '" aria-pressed="' +
            String(activeOnly) +
            '">' +
            "Только активные · " +
            data.missingActive +
            "</button>"
          : "") +
        '<button type="button" class="quiet" id="responseClose">Свернуть</button></div></div>' +
        (rows
          ? '<div class="report-table-wrap"><table class="report-table response-list-table"><thead><tr><th>Клиент / направление</th><th>Создана</th><th>Менеджер</th><th>Этап</th><th>' +
            (filter === "missing" ? "С момента создания" : "До отметки") +
            "</th><th></th></tr></thead><tbody>" +
            rows +
            "</tbody></table></div>"
          : '<p class="empty">Нет заявок по этому фильтру.</p>') +
        '<div class="response-list-footer"><small class="muted">Показано ' +
        items.length +
        " · всего " +
        data.filteredTotal +
        "</small>" +
        (data.next ? '<button class="secondary" type="button" id="responseMore">Показать ещё</button>' : "") +
        "</div>";
    } catch (err) {
      if (request !== responseListRequest || report !== reportRequest || !holder.isConnected) return;
      if (extend) {
        holder.querySelector("#responseMore")?.removeAttribute("disabled");
        notice(err.message);
      } else holder.innerHTML = '<p class="error">' + esc(err.message) + "</p>";
    } finally {
      if (request === responseListRequest && holder.isConnected) holder.removeAttribute("aria-busy");
    }
  }
  function bindResponseReport(timeZone) {
    const section = $("#responseReport");
    if (!section) return;
    section.onclick = (e) => {
      const metric = e.target.closest("[data-response-filter]");
      if (metric && !metric.disabled) {
        const filter = metric.dataset.responseFilter;
        showResponseList(filter, false, timeZone);
        return;
      }
      const active = e.target.closest("[data-response-active]");
      if (active && responseListState) {
        showResponseList(responseListState.filter, active.dataset.responseActive === "1", timeZone);
        return;
      }
      if (e.target.closest("#responseMore") && responseListState) {
        showResponseList(responseListState.filter, responseListState.activeOnly, timeZone, true);
        return;
      }
      if (e.target.closest("#responseClose")) {
        ++responseListRequest;
        responseListState = null;
        $("#responseList").hidden = true;
        $$("[data-response-filter]").forEach((b) => b.setAttribute("aria-pressed", "false"));
      }
    };
  }
  async function loadReports(from = "", to = "") {
    const request = ++reportRequest;
    ++responseListRequest;
    responseListState = null;
    reportPeriod = { from, to };
    $("#reports").innerHTML = '<p class="muted" role="status">Загружаем отчёты…</p>';
    try {
      const q = new URLSearchParams();
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      const d = await api("/api/crm/reports/summary" + (q.size ? "?" + q.toString() : "")),
        s = d.sales || {},
        f = d.finance || {},
        a = d.activity || {};
      if (request !== reportRequest || $("#reportsView").hidden) return;
      const stageLabels = Object.fromEntries(stages),
        rows = d.stages || [],
        max = Math.max(1, ...rows.map((x) => Number(x.deals) || 0));
      const fmt = (v) => money(v),
        count = (v) => Number(v || 0).toLocaleString("ru-RU");
      const history = d.financialHistory || [];
      const historyDate = (v) => String(v || "").slice(8, 10) + "." + String(v || "").slice(5, 7);
      const historyChart = (field, title, countField) => {
        if (!history.length)
          return (
            '<section class="report-section"><h3>' +
            title +
            '</h3><div class="empty">История начнёт формироваться после первого ежедневного снимка</div></section>'
          );
        const values = history.map((x) => Number(x[field]) || 0),
          maxValue = Math.max(1, ...values),
          coords = values.map((v, i) => {
            const x = history.length === 1 ? 320 : 24 + (i / (history.length - 1)) * 592;
            const y = 104 - (v / maxValue) * 78;
            return { x, y };
          }),
          points = coords.map((p) => p.x.toFixed(1) + "," + p.y.toFixed(1)).join(" "),
          last = history[history.length - 1];
        return (
          '<section class="report-section report-history-card"><div class="report-line"><h3>' +
          title +
          "</h3><b>" +
          fmt(last[field]) +
          '</b></div><svg viewBox="0 0 640 125" role="img" aria-label="' +
          title +
          '"><line x1="20" y1="105" x2="620" y2="105" stroke="#e8e2ef" stroke-width="1"/><polyline points="' +
          points +
          '" fill="none" stroke="#7654bd" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' +
          coords
            .map((p) => '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="3.5" fill="#7654bd"/>')
            .join("") +
          '</svg><div class="report-history-dates"><small>' +
          historyDate(history[0].date) +
          "</small><small>" +
          historyDate(last.date) +
          '</small></div><small class="muted">' +
          count(last[countField]) +
          " сделок с остатком</small></section>"
        );
      };
      const historyHtml =
        '<section class="report-history"><div><p class="eyebrow">ИСТОРИЯ БАЛАНСОВ</p><h3>Динамика задолженности</h3><p class="muted">Ежедневные снимки по состоянию на дату фиксации.</p></div><div class="report-history-grid">' +
        historyChart("customer_debt", "Долг туристов", "customer_debt_deals") +
        historyChart("operator_balance", "Остаток оператору", "operator_debt_deals") +
        historyChart("customer_refund_due", "К возврату туристам", "refund_due_deals") +
        "</div></section>";
      const metrics = [
        ["Заявки", count(a.applications)],
        ["Продажи", count(s.deals)],
        ["Сумма продаж", fmt(s.amount)],
        ["Средний чек", fmt(s.average_amount)],
        ["Завершено", count(a.completed)],
        ["Отказы", count(a.refused)],
        ["Долг туристов", fmt(f.customer_debt)],
        ["Остаток оператору", fmt(f.operator_balance)],
        ["К возврату туристам", fmt(f.customer_refund_due ?? f.customer_overpayment)],
        ["Отказы без закрытого расчёта (сейчас)", count(f.unresolved_refusals)],
        ["Ожидаемая комиссия", fmt(f.expected_commission)],
        ["Фактическая комиссия", fmt(f.actual_commission)]
      ];
      const lossRows = (d.lossReasons || [])
        .map(
          (x) =>
            '<div class="report-line"><span>' +
            esc(x.reason) +
            "</span><b>" +
            count(x.deals) +
            " · " +
            esc(x.share) +
            "%</b></div>"
        )
        .join("");
      const overdueRows = (d.overdue || [])
        .map(
          (x) =>
            "<tr><td>" +
            esc(x.direction === "customer_to_agency" ? "От туристов" : "Оператору") +
            "</td><td>" +
            esc(x.age_bucket) +
            "</td><td>" +
            count(x.plans) +
            "</td><td>" +
            fmt(x.amount) +
            "</td></tr>"
        )
        .join("");
      const effectivenessRows = d.effectiveness || [];
      const effectivenessGroup = (dimension, title) => {
        const items = effectivenessRows.filter((x) => x.dimension === dimension);
        return (
          '<section class="report-section"><h3>' +
          title +
          "</h3>" +
          (items.length
            ? items
                .map(
                  (x) =>
                    '<div class="report-line"><span>' +
                    esc(x.label) +
                    " · " +
                    count(x.deals) +
                    " сдел.</span><b>" +
                    fmt(x.sales_amount) +
                    "</b></div>"
                )
                .join("")
            : '<div class="empty">Нет данных за период</div>') +
          "</section>"
        );
      };
      const effectivenessHtml =
        d.level === "extended"
          ? '<div class="report-two-col">' +
            effectivenessGroup("manager", "Сравнение менеджеров") +
            effectivenessGroup("source", "Источники заявок") +
            effectivenessGroup("destination", "Направления") +
            "</div>"
          : "";
      $("#reports").innerHTML =
        '<form id="reportFilters" class="report-filters"><div><p class="eyebrow">АНАЛИТИКА TOURBOARD</p><h2>Показатели за период</h2><small class="muted">Даты событий · ' +
        esc(d.period.timeZone || "часовой пояс организации") +
        "</small></div>" +
        '<label>С даты<input name="from" type="date" value="' +
        esc(from) +
        '"></label><label>По дату<input name="to" type="date" value="' +
        esc(to) +
        '"></label><button class="secondary">Применить</button>' +
        (d.scope === "organization"
          ? '<button type="button" class="primary" id="reportExport">Экспорт CSV</button>'
          : "") +
        "</form>" +
        '<div class="metric-grid report-metrics">' +
        metrics
          .map(([k, v]) => '<div class="metric"><small>' + k + "</small><strong>" + esc(v) + "</strong></div>")
          .join("") +
        "</div>" +
        responseSectionMarkup(d.responseTracking, d.period.timeZone || taskTimeZone) +
        historyHtml +
        '<section class="report-section"><h3>Воронка сделок</h3>' +
        (rows.some((r) => Number(r.deals) > 0)
          ? rows
              .map(
                (r) =>
                  '<div class="report-stage"><div><b>' +
                  esc(stageLabels[r.stage] || r.stage) +
                  "</b><span>" +
                  count(r.deals) +
                  " · " +
                  fmt(r.sales) +
                  '</span></div><div class="report-bar"><i style="width:' +
                  Math.max(0, (Number(r.deals) / max) * 100) +
                  '%"></i></div><small class="muted">' +
                  (r.stage === "refused" ? "Доля от заявок" : "Конверсия с предыдущего этапа") +
                  ": " +
                  (r.conversion_from_previous == null ? "—" : esc(r.conversion_from_previous) + "%") +
                  "</small></div>"
              )
              .join("")
          : '<div class="empty">Нет событий за выбранный период</div>') +
        "</section>" +
        '<div class="report-two-col"><section class="report-section"><h3>Продажи и активность</h3><div class="report-line"><span>Создано заявок</span><b>' +
        count(a.applications) +
        '</b></div><div class="report-line"><span>Перешли в бронь</span><b>' +
        count(s.deals) +
        '</b></div><div class="report-line"><span>Завершено поездок</span><b>' +
        count(a.completed) +
        '</b></div><div class="report-line"><span>Отказы</span><b>' +
        count(a.refused) +
        "</b></div></section>" +
        '<section class="report-section"><h3>Причины отказов</h3>' +
        (lossRows || '<div class="empty">Отказов за период нет</div>') +
        "</section></div>" +
        '<div class="report-two-col"><section class="report-section"><h3>Комиссия</h3><div class="report-line"><span>Ожидаемая</span><b>' +
        fmt(f.expected_commission) +
        '</b></div><div class="report-line"><span>Фактическая, по закрытым расчётам</span><b>' +
        fmt(f.actual_commission) +
        '</b></div><p class="muted">Комиссия не является прибылью. Финансовые остатки показаны на текущий момент.</p></section>' +
        (d.level === "extended"
          ? '<section class="report-section"><h3>Просроченные платежи</h3>' +
            (overdueRows
              ? '<div class="report-table-wrap"><table class="report-table"><thead><tr><th>Поток</th><th>Срок</th><th>Платежей</th><th>Остаток</th></tr></thead><tbody>' +
                overdueRows +
                "</tbody></table></div>"
              : '<div class="empty">Просроченных платежей нет</div>') +
            "</section>"
          : "") +
        "</div>" +
        effectivenessHtml +
        '<p class="muted report-footnote">' +
        (d.scope === "own" ? "Показаны только ваши сделки." : "Показатели организации.") +
        " Период событий: " +
        esc(d.period.from || "без начала") +
        " — " +
        esc(d.period.to || "по настоящее время") +
        ". Остатки и просрочки отражают текущее состояние. Исторические снимки создаются один раз в сутки.</p>";
      bindResponseReport(d.period.timeZone || taskTimeZone);
      $("#reportFilters").onsubmit = (e) => {
        e.preventDefault();
        const v = new FormData(e.currentTarget);
        loadReports(v.get("from"), v.get("to"));
      };
      $("#reportExport")?.addEventListener("click", async () => {
        try {
          const params = new URLSearchParams({ format: "csv" });
          if (from) params.set("from", from);
          if (to) params.set("to", to);
          const r = await fetch("/api/crm/reports/summary?" + params, { credentials: "same-origin" });
          if (!r.ok) {
            const er = await r.json().catch(() => ({}));
            throw Error(er.error || "Не удалось экспортировать отчёт");
          }
          const blob = await r.blob(),
            url = URL.createObjectURL(blob),
            link = document.createElement("a");
          link.href = url;
          link.download = "tourboard-crm-report.csv";
          link.click();
          URL.revokeObjectURL(url);
        } catch (e) {
          notice(e.message);
        }
      });
    } catch (e) {
      if (request === reportRequest && !$("#reportsView").hidden) $("#reports").textContent = e.message;
    }
  }
  function toggleNewClient() {
    const isNew = $("#dealClient").value === "__new";
    $("#newClientFields").hidden = !isNew;
    $("#newClientFields")
      .querySelectorAll("input")
      .forEach((i) => (i.disabled = !isNew));
  }
  function newDeal(draft, contextClient = null) {
    if (draft instanceof Event) draft = null;
    const form = $("#dealForm");
    const sel = $("#dealClient");
    form.reset();
    const availableClients = clients.filter((c) => !c.profile?.archivedAt);
    if (contextClient && !availableClients.some((c) => c.id === contextClient.id))
      availableClients.unshift(contextClient);
    sel.innerHTML =
      '<option value="">Выберите клиента</option><option value="__new">＋ Новый клиент</option>' +
      availableClients
        .map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name || c.phone || c.id) + "</option>")
        .join("");
    $("#dealFormError").textContent = "";
    $("#dealDupHint").innerHTML = "";
    form.querySelector(".draft-status")?.remove();
    form.querySelectorAll(".pii-warning").forEach((x) => x.remove());
    if (draft) fillForm(form, draft.draft_payload);
    if (contextClient) sel.value = contextClient.id;
    const clientHint = $("#dealClientContext");
    clientHint.hidden = !contextClient;
    clientHint.dataset.clientId = contextClient?.id || "";
    toggleNewClient();
    if (!form._dealWired) {
      form._dealWired = true;
      sel.addEventListener("change", () => {
        toggleNewClient();
        clientHint.hidden = !clientHint.dataset.clientId || sel.value !== clientHint.dataset.clientId;
      });
      watchDuplicates(form, $("#dealDupHint"), (id) => {
        sel.value = id;
        toggleNewClient();
        $("#dealDupHint").innerHTML = "";
        form.dispatchEvent(new Event("change"));
      });
    }
    attachDraft(form, "deal", null, draft);
    if (draft && sel.value === "__new")
      form.elements.newClientName.dispatchEvent(new Event("input", { bubbles: true }));
    $("#dealDialog").showModal();
  }
  $$("nav button").forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.view === "clients" && $("#clientsView").classList.contains("client-open")) closeClientCard();
      view(b.dataset.view);
    })
  );
  $$("[data-view]").forEach((b) => {
    if (!b.closest("nav")) b.addEventListener("click", () => view(b.dataset.view));
  });
  $$('[data-action="new-deal"]').forEach((b) => b.addEventListener("click", () => newDeal()));
  $$('[data-action="close-dialog"]').forEach((b) => b.addEventListener("click", () => $("#dealDialog").close()));
  $("#dealForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const v = Object.fromEntries(new FormData(form));
    let clientId = v.clientId;
    const err = $("#dealFormError");
    err.textContent = "";
    if (clientId === "__new") {
      if (!v.newClientName && !v.newClientPhone && !v.newClientEmail) {
        err.textContent = "Укажите имя, телефон или email нового клиента.";
        return;
      }
      try {
        const c = await api("/api/crm/clients", {
          method: "POST",
          body: JSON.stringify({
            name: v.newClientName,
            phone: v.newClientPhone,
            email: v.newClientEmail,
            source: v.source || null
          })
        });
        clientId = c.id;
      } catch (x) {
        if (x.data?.clientId) {
          err.textContent = x.message + ". Выберите его в списке или используйте подсказку выше.";
          const sel = $("#dealClient");
          if (![...sel.options].some((o) => o.value === x.data.clientId)) {
            await load();
          }
          return;
        }
        err.textContent = x.message;
        return;
      }
    }
    const deal = {
      clientId,
      destination: v.destination,
      dateFrom: v.dateFrom,
      dateTo: v.dateTo,
      source: v.source || undefined,
      adults: v.adults === "" ? null : Number(v.adults),
      children: v.children === "" ? null : Number(v.children),
      budget: v.budget === "" ? null : Math.round(Number(v.budget) * 100)
    };
    try {
      const created = await api("/api/crm/deals", { method: "POST", body: JSON.stringify(deal) });
      await dropDraft(form);
      $("#dealDialog").close();
      form.reset();
      await load();
      loadDrafts();
      if (created?.id) openDeal(created.id);
      else view("deals");
    } catch (x) {
      err.textContent = x.message;
    }
  });
  document.addEventListener("click", (e) => {
    const deal = e.target.closest("[data-deal]");
    if (deal) {
      const shortcut = e.target.closest("[data-deal-action]");
      openDeal(deal.dataset.deal, shortcut?.dataset.dealAction || null);
      return;
    }
    const client = e.target.closest("[data-client]");
    if (client) {
      openClient(client.dataset.client);
      return;
    }
    const inbox = e.target.closest("[data-inbox]");
    if (inbox) openInbox(inbox.dataset.inbox);
  });
  function visibleTask(row) {
    const id = row?.dataset.taskRow;
    if (!id) return null;
    if (row.closest("#dealDetail")) return (currentDeal?.tasks || []).find((t) => t.id === id);
    if (row.closest("#todayTasks")) return (todayData?.tasks || []).find((t) => t.id === id);
    return tasks.find((t) => t.id === id);
  }
  function deadlineInput(day, time) {
    return time ? { dueLocal: day + "T" + time } : { dueOn: day || null };
  }
  function closeTaskEditor(editor, focus = false) {
    const row = editor.previousElementSibling,
      check = row?.querySelector("[data-task]");
    if (check) {
      check.checked = false;
      check.removeAttribute("aria-expanded");
    }
    if (focus) (editor.dataset.editor === "schedule" ? row?.querySelector("[data-task-reschedule]") : check)?.focus();
    editor.remove();
  }
  function taskDateFields(day, time, required = false) {
    return (
      '<div class="formrow task-date-fields"><label>Дата<input type="date" name="taskDate" value="' +
      esc(day) +
      '"' +
      (required ? " required" : "") +
      "></label>" +
      '<label>Время (необязательно)<input type="time" name="taskTime" value="' +
      esc(time || "") +
      '"></label></div>' +
      '<small class="muted">Часовой пояс организации: ' +
      esc(taskTimeZone) +
      ". Без времени — до конца дня.</small>"
    );
  }
  function contactOutcomeLabel(outcome) {
    return outcome === "answered"
      ? "Ответил клиенту"
      : outcome === "unreachable"
        ? "Не удалось связаться"
        : "Не отмечено";
  }
  function contactOutcomeFields(t) {
    if (t.type !== "call") return "";
    return (
      '<fieldset class="contact-outcome"><legend>Итог контакта (необязательно)</legend><div class="contact-outcome-options">' +
      [
        ["answered", "Ответил клиенту"],
        ["unreachable", "Не удалось связаться"],
        ["", "Не отмечено"]
      ]
        .map(
          ([value, label]) =>
            '<label><input type="radio" name="contactOutcome" value="' +
            value +
            '"' +
            (value === "" ? " checked" : "") +
            "><span>" +
            label +
            "</span></label>"
        )
        .join("") +
      '</div><p class="muted">Ответ — состоявшийся разговор или отправленное содержательное сообщение. Учитывается время отметки, только для новых заявок.</p></fieldset>'
    );
  }
  function openTaskEditor(row, action) {
    const t = visibleTask(row),
      detail = !!row?.closest("#dealDetail");
    if (!t || !taskCanWrite(t, detail)) return;
    const existing = row.nextElementSibling;
    if (existing?.classList.contains("task-editor") && existing.dataset.editor === action) {
      closeTaskEditor(existing, true);
      return;
    }
    $$(".task-editor").forEach((e) => closeTaskEditor(e));
    const form = document.createElement("form");
    form.className = "task-editor inline-form";
    form.dataset.editor = action;
    const today = taskDay(Date.now()),
      currentDay = t.due_on || (t.due_at ? taskDay(t.due_at) : today);
    const currentTime = t.due_at && !t.due_on ? timeInOrg(t.due_at) : "";
    const title = action === "schedule" ? "Перенести задачу" : "Завершить задачу";
    form.innerHTML =
      '<div class="task-editor-heading"><h3>' +
      title +
      '</h3><button type="button" class="quiet" data-close-editor aria-label="Закрыть">×</button></div>' +
      (action === "schedule"
        ? '<p class="muted">Текущий срок: ' +
          esc(dueText(t.due_at, t.due_on)) +
          "</p>" +
          '<div class="task-presets"><button type="button" class="secondary" data-task-days="0">Сегодня</button><button type="button" class="secondary" data-task-days="1">Завтра</button><button type="button" class="secondary" data-task-days="7">Через неделю</button></div>' +
          taskDateFields(currentDay, currentTime, true)
        : contactOutcomeFields(t) +
          '<label>Результат контакта (необязательно)<textarea name="result" maxlength="2000" rows="2" placeholder="Например, договорились о следующем звонке"></textarea></label>' +
          '<label class="task-follow-up-label"><input type="checkbox" name="followUp">Запланировать следующий контакт</label><div class="task-follow-up" hidden>' +
          '<label>Текст следующей задачи<input name="nextText" maxlength="2000" value="Связаться с клиентом"></label>' +
          taskDateFields(shiftTaskDay(today, 1), "") +
          "</div>") +
      '<p class="error task-editor-error" role="alert" hidden></p><div class="task-editor-actions"><button type="button" class="quiet" data-close-editor>Отмена</button>' +
      '<button class="primary">' +
      (action === "schedule" ? "Сохранить срок" : "Завершить задачу") +
      "</button></div>";
    row.after(form);
    const check = row.querySelector("[data-task]");
    if (action === "complete" && check) {
      check.checked = true;
      check.setAttribute("aria-expanded", "true");
    }
    form.querySelectorAll("[data-close-editor]").forEach((b) => (b.onclick = () => closeTaskEditor(form, true)));
    form.querySelectorAll("[data-task-days]").forEach(
      (b) =>
        (b.onclick = () => {
          form.elements.taskDate.value = shiftTaskDay(today, Number(b.dataset.taskDays));
          form.querySelectorAll("[data-task-days]").forEach((x) => x.classList.toggle("chosen", x === b));
        })
    );
    const toggle = form.elements.followUp;
    if (toggle)
      toggle.onchange = () => {
        form.querySelector(".task-follow-up").hidden = !toggle.checked;
        form.elements.taskDate.required = toggle.checked;
        form.elements.nextText.required = toggle.checked;
      };
    form.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeTaskEditor(form, true);
      }
    });
    form.onsubmit = async (e) => {
      e.preventDefault();
      const error = form.querySelector(".task-editor-error"),
        submit = form.querySelector("button.primary");
      const payload = { version: t.version };
      if (action === "schedule")
        Object.assign(payload, deadlineInput(form.elements.taskDate.value, form.elements.taskTime.value));
      else {
        payload.completed = true;
        payload.result = form.elements.result.value;
        if (form.elements.contactOutcome) payload.contactOutcome = form.elements.contactOutcome.value || null;
        if (toggle.checked)
          payload.followUp = {
            text: form.elements.nextText.value,
            ...deadlineInput(form.elements.taskDate.value, form.elements.taskTime.value)
          };
      }
      submit.disabled = true;
      error.hidden = true;
      try {
        await api("/api/crm/tasks/" + encodeURIComponent(t.id), { method: "PATCH", body: JSON.stringify(payload) });
        closeTaskEditor(form);
        if (detail && currentDeal?.tasks?.some((x) => x.id === t.id) && !$("#detailView").hidden) await refreshDeal();
        await load();
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
        submit.disabled = false;
      }
    };
    (form.querySelector("textarea") || form.querySelector("input[type=date]"))?.focus();
  }
  document.addEventListener("click", (e) => {
    const button = e.target.closest("[data-task-reschedule]");
    if (button) openTaskEditor(button.closest("[data-task-row]"), "schedule");
  });
  document.addEventListener("change", (e) => {
    if (!e.target.matches("[data-task]")) return;
    const row = e.target.closest("[data-task-row]");
    if (!row) return;
    if (e.target.checked) openTaskEditor(row, "complete");
    else if (row.nextElementSibling?.classList.contains("task-editor")) closeTaskEditor(row.nextElementSibling);
  });
  $("#clientSearch").addEventListener("input", () => {
    $("#clientDetailSlot").innerHTML = "";
    renderClients();
  });
  $("#newClient").addEventListener("click", openClientCreateForm);
  load();

  let crmMe = null,
    crmManagers = null;
  async function renderManagerControl(d) {
    const slot = $("#managerSlot");
    if (!slot) return;
    try {
      if (!crmMe) crmMe = (await api("/api/auth/me")).user || null;
      const role = crmMe?.role || crmRole;
      if (role === "admin" && !crmManagers) crmManagers = await api("/api/managers");
      const list = Array.isArray(crmManagers) ? crmManagers : [];
      const current = d.managerId
        ? list.find((m) => m.id === d.managerId) || (crmMe && crmMe.id === d.managerId ? crmMe : null)
        : null;
      const label = d.managerId ? (current ? current.name || current.username : "Назначен") : "Не назначен";
      let control = "";
      if (role === "admin") {
        control =
          '<form id="managerForm"><select name="managerId" aria-label="Ответственный"><option value="">Не назначен</option>' +
          list
            .map(
              (m) =>
                '<option value="' +
                esc(m.id) +
                '"' +
                (m.id === d.managerId ? " selected" : "") +
                ">" +
                esc(m.name || m.username) +
                "</option>"
            )
            .join("") +
          "</select></form>";
      } else if (role === "manager" && !d.managerId) {
        control = '<button class="secondary" type="button" id="takeDeal">Взять на себя</button>';
      }
      slot.innerHTML =
        '<div class="manager-inline"><small>Ответственный</small>' +
        (control || "<b>" + esc(label) + "</b>") +
        '</div><p id="managerError" class="error"></p>';
      const save = async (managerId) => {
        try {
          await api("/api/crm/deals/" + encodeURIComponent(d.id), {
            method: "PATCH",
            body: JSON.stringify({ version: d.version, managerId: managerId || null })
          });
          await load();
          openDeal(d.id);
        } catch (e) {
          $("#managerError").textContent = e.message;
        }
      };
      $("#managerForm select")?.addEventListener("change", (e) => save(e.target.value));
      $("#takeDeal")?.addEventListener("click", () => save(crmMe.id));
    } catch (e) {
      slot.innerHTML = '<p class="error">' + esc(e.message) + "</p>";
    }
  }

  async function initShell() {
    try {
      const a = await api("/api/crm/access");
      crmRole = a.role || crmRole;
      crmAccessCanWrite = a.canWrite === true;
      crmAccessUserId = a.userId || null;
      document.body.classList.toggle("crm-readonly", !crmAccessCanWrite);
      try {
        crmMe = (await api("/api/auth/me")).user || null;
      } catch {}
      crmAccessUserId = crmAccessUserId || crmMe?.id || null;
      loadDealColumnPrefs();
      renderDeals();
      if (taskGroupCounts) renderTasks();
      if (todayData && !$("#todayView").hidden) loadToday();
      orgMessengers = a.messengers || {};
      $("#userRole").textContent = a.role === "admin" ? "Администратор" : "Менеджер";
      $("#userName").textContent = a.name || "";
      renderTodayHeading();
      $$("[data-admin-only]").forEach((x) => (x.hidden = a.role !== "admin"));
      const settingsLink = $("#cabinetSettingsLink");
      if (settingsLink && a.role !== "admin") settingsLink.href = "/cabinet#managerSettings";
      const sn = $("#settingsNav");
      if (sn) sn.hidden = a.role !== "admin";
      $("#readonlyBanner").hidden = a.canWrite !== false;
      document.body.classList.toggle("crm-readonly", a.canWrite === false);
      if (a.role === "admin") {
        window.TBClientTransfer.mount($("#clientTransfer"), {
          allowImport: a.canWrite !== false,
          onImported: load
        });
      }
      if (a.role === "admin") {
        $("#managerFilterLabel").hidden = false;
        try {
          const ms = await api("/api/managers");
          const sel = $("#dealFilters").elements.manager;
          (Array.isArray(ms) ? ms : []).forEach((m) => {
            managerNames[m.id] = m.name || m.username;
          });
          sel.insertAdjacentHTML(
            "beforeend",
            (Array.isArray(ms) ? ms : [])
              .map((m) => '<option value="' + esc(m.id) + '">' + esc(m.name || m.username) + "</option>")
              .join("")
          );
        } catch {}
      }
    } catch (e) {
      notice(e.message);
    }
  }
  $("#logoutButton")?.addEventListener("click", async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      location.replace("/login");
    }
  });
  {
    const f = $("#dealFilters");
    if (f) {
      const apply = () => {
        dealFilterValues = Object.fromEntries(new FormData(f));
        if (["completed", "refused"].includes(dealFilterValues.stage)) dealQuick = "all";
        reloadDeals(true);
      };
      f.addEventListener("change", apply);
      let timer;
      f.elements.destination.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(apply, 350);
      });
      f.addEventListener("submit", (e) => {
        e.preventDefault();
        apply();
      });
      f.addEventListener("reset", () => {
        dealQuick = "active";
        dealSort = "updated";
        dealSortDirection = "desc";
        setTimeout(apply, 0);
      });
      const tg = $("#dealFiltersToggle");
      const label = () => {
        const n = Object.values(dealFilterValues).filter(Boolean).length;
        tg.textContent = n ? "Фильтры · " + n : "Фильтры";
      };
      f.addEventListener("change", label);
      f.addEventListener("reset", () => setTimeout(label, 0));
      f.elements.destination.addEventListener("input", () => setTimeout(label, 400));
      tg.addEventListener("click", () => {
        const open = !f.classList.contains("open");
        f.classList.toggle("open", open);
        tg.setAttribute("aria-expanded", String(open));
      });
    }
    $$("[data-deal-mode]").forEach((b) =>
      b.addEventListener("click", () => {
        if (dealMode === b.dataset.dealMode) return;
        dealMode = b.dataset.dealMode;
        closeDealColumns();
        reloadDeals(true);
      })
    );
  }
  $("#dealQuickFilters").addEventListener("click", (e) => {
    const button = e.target.closest("[data-deal-quick]");
    if (!button) return;
    dealQuick = button.dataset.dealQuick;
    if (dealQuick !== "all" && ["completed", "refused"].includes(dealFilterValues.stage)) {
      $("#dealFilters").elements.stage.value = "";
      dealFilterValues.stage = "";
    }
    reloadDeals(true);
  });
  $("#dealTable").addEventListener("click", (e) => {
    const page = e.target.closest("[data-deal-page]"),
      sort = e.target.closest("[data-deal-sort]");
    if (page && !page.disabled) {
      dealPage = Number(page.dataset.dealPage);
      reloadDeals();
    }
    if (sort) {
      const key = sort.dataset.dealSort;
      dealSortDirection = dealSort === key && dealSortDirection === "asc" ? "desc" : "asc";
      dealSort = key;
      reloadDeals(true);
    }
  });
  $("#dealTable").addEventListener("change", (e) => {
    if (e.target.id === "dealPageSize") {
      dealPageSize = Number(e.target.value);
      reloadDeals(true);
    }
  });
  $("#kanban").addEventListener("click", (e) => {
    const b = e.target.closest("[data-board-more]");
    if (b) loadMoreBoard(b.dataset.boardMore);
  });
  $("#dealColumnsButton").addEventListener("click", showDealColumns);
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-close-columns]") || !e.target.closest(".deal-columns-wrap")) closeDealColumns();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#dealColumnsMenu").hidden) {
      closeDealColumns();
      $("#dealColumnsButton").focus();
    }
  });
  document.addEventListener("click", (e) => {
    const v = e.target.closest("[data-view]");
    if (v && !v.closest("nav") && v.closest("#todayTasks")) view(v.dataset.view);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches("[data-deal][tabindex]")) openDeal(e.target.dataset.deal);
  });
  $("#draftsPanel")?.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const items = $("#draftsPanel")._items || [];
    if (b.dataset.draftOpen) {
      const x = items.find((i) => i.id === b.dataset.draftOpen);
      if (x) openDraft(x);
    } else if (b.dataset.draftDelete) {
      if (!window.confirm("Удалить черновик?")) return;
      try {
        await api("/api/crm/drafts/" + encodeURIComponent(b.dataset.draftDelete), { method: "DELETE" });
        loadDrafts();
      } catch (err) {
        notice(err.message);
      }
    }
  });
  $("#dealDialog")?.addEventListener("close", () => loadDrafts());
  // Ссылка на карточку клиента (поиск в шапке): /crm#client/<id>.
  function openClientFromHash() {
    const m = location.hash.match(/^#client\/(.+)$/);
    if (!m) return false;
    openClient(decodeURIComponent(m[1]));
    return true;
  }
  function openDealFromHash() {
    const m = location.hash.match(/^#deal\/(.+)$/);
    if (!m) return false;
    try {
      openDeal(decodeURIComponent(m[1]));
    } catch {
      view("deals");
    }
    return true;
  }
  window.addEventListener("hashchange", () => {
    if (openDealFromHash() || openClientFromHash()) return;
    const v = (location.hash || "#today").slice(1);
    if (v === "clients" && $("#clientsView").classList.contains("client-open")) closeClientCard();
    view(v);
  });
  window.TBNotificationMenu.init({
    bell: $("#crmBell"),
    badge: $("#crmBellCount"),
    menu: $("#crmBellMenu"),
    crmAccess: Promise.resolve(true),
    openDeal
  });
  initShell();
  if (!openDealFromHash() && !openClientFromHash()) view((location.hash || "#today").slice(1));
})();
