(function () {
  "use strict";
  const API = "/api/auth/onboarding";
  const STORE = "https://chromewebstore.google.com/detail/tourboard/pnhhakielfikginbamegicaednabcbmi";
  const SEARCH = "https://tourvisor.ru/search.php?tb_learning=1";
  let state = null,
    page = null,
    target = null,
    card = null,
    key = "",
    busy = false,
    timer = null,
    observer = null;
  let extension = "checking",
    collectionId = "",
    requestId = 0;
  const mobile = () =>
    navigator.userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (matchMedia("(pointer: coarse)").matches && innerWidth < 1000);
  const active = () => state && ["choose", "collect", "share", "stats"].includes(state.step);
  const visible = (el) => !!el && el.getClientRects().length > 0 && !el.closest("[hidden]");
  const byId = (id) => document.getElementById(id);
  const terminal = () => state && ["done", "skipped", "inactive"].includes(state.step);
  const newAnchor = () =>
    visible(byId("startNewCollection")) ? byId("startNewCollection") : byId("headerNewCollection");
  async function api(action, extra = {}) {
    const response = await fetch(API, {
      method: action ? "POST" : "GET",
      cache: "no-store",
      credentials: "same-origin",
      ...(action
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, runId: state?.runId, ...extra })
          }
        : {})
    });
    if (!response.ok) throw Error("Не удалось обновить обучение");
    return response.json();
  }
  function stop() {
    clearInterval(timer);
    timer = null;
    observer?.disconnect();
    observer = null;
    remove();
  }
  function remove() {
    target?.classList.remove("tb-first-run-anchor");
    target = null;
    card?.remove();
    card = null;
    key = "";
  }
  async function bridge(type, runId = null, timeout = 900) {
    // A window message exposes no credentials, client information or account ID.
    // The extension independently validates start against the authenticated server run.
    const nonce = crypto.randomUUID();
    return new Promise((resolve) => {
      const finish = (answer) => {
        clearTimeout(wait);
        removeEventListener("message", receive);
        resolve(answer);
      };
      function receive(event) {
        if (
          event.source !== window ||
          event.origin !== location.origin ||
          event.data?.type !== "tb-first-run-reply" ||
          event.data.nonce !== nonce
        )
          return;
        finish(event.data.ready === true && event.data.protocol === 1);
      }
      const wait = setTimeout(() => finish(false), timeout);
      addEventListener("message", receive);
      postMessage({ type: "tb-first-run-" + type, nonce, ...(runId ? { runId } : {}) }, location.origin);
    });
  }
  async function detect() {
    if (mobile()) return;
    extension = "checking";
    render();
    let result = await bridge("ping");
    if (!result) result = await bridge("ping");
    extension = result ? "ready" : "unknown";
    render();
  }
  function place() {
    if (!card || !target || !visible(target)) return;
    const rect = target.getBoundingClientRect();
    card.hidden = false;
    const height = card.offsetHeight,
      width = card.offsetWidth;
    const left = Math.max(12, Math.min(innerWidth - width - 12, rect.right - width));
    const below = rect.bottom + 12,
      above = rect.top - height - 12;
    const fitsBelow = below + height <= innerHeight - 12;
    const fitsAbove = above >= 12;
    const onScreen = rect.bottom >= 0 && rect.top < innerHeight;
    if (!onScreen) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    const isAbove = !fitsBelow && fitsAbove;
    const top = fitsBelow
      ? below
      : fitsAbove
        ? above
        : Math.max(12, Math.min(innerHeight - height - 12, rect.bottom + 12));
    card.classList.toggle("above", isAbove);
    card.classList.toggle("unanchored", !fitsBelow && !fitsAbove);
    card.style.left = left + "px";
    card.style.top = top + "px";
    card.style.setProperty(
      "--tb-first-run-arrow",
      Math.max(15, Math.min(width - 15, rect.left + rect.width / 2 - left)) + "px"
    );
  }
  function mkButton(label, fn, primary = false, quiet = false) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = primary ? "tb-first-run-primary" : quiet ? "tb-first-run-quiet" : "";
    b.addEventListener("click", fn);
    return b;
  }
  function link(label, href, external = false, primary = false) {
    const a = document.createElement("a");
    a.textContent = label;
    a.href = href;
    if (primary) a.className = "tb-first-run-primary";
    if (external) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    return a;
  }
  async function transition(action, extra = {}) {
    for (let i = 0; busy && i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    if (busy || terminal()) return false;
    busy = true;
    try {
      state = await api(action, extra);
      if (terminal()) stop();
      else render();
      return true;
    } catch {
      const msg = card?.querySelector(".tb-first-run-message");
      if (msg) msg.textContent = "Не удалось обновить обучение. Попробуйте ещё раз.";
      return false;
    } finally {
      busy = false;
    }
  }
  function manual() {
    void transition("manual").then((ok) => {
      if (ok && state.step === "collect" && state.mode === "manual") byId("startNewCollection")?.click();
    });
  }
  function openTourvisor() {
    if (extension !== "ready") return;
    // Open synchronously on the user's click; only navigate after the extension accepts the run.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    const finish = async () => {
      if (state.step === "choose" && !(await transition("extension"))) {
        tab?.close();
        return;
      }
      if (!active() || state.mode !== "extension" || !(await bridge("begin", state.runId, 2500))) {
        tab?.close();
        extension = "unknown";
        render();
        return;
      }
      if (tab) tab.location.replace(SEARCH);
      else location.assign(SEARCH);
    };
    void finish();
  }
  function skip() {
    void transition("skip").then(() => {
      if (terminal()) void bridge("end");
    });
  }
  function show(anchor, step, title, description, actions, badge = "") {
    if (!visible(anchor)) {
      remove();
      return;
    }
    const nextKey = [step, title, description, badge].join("|");
    if (card && key === nextKey && anchor === target) {
      place();
      return;
    }
    remove();
    key = nextKey;
    target = anchor;
    target.classList.add("tb-first-run-anchor");
    card = document.createElement("aside");
    card.className = "tb-first-run";
    card.setAttribute("aria-label", "Быстрый старт");
    card.setAttribute("role", "region");
    const head = document.createElement("div");
    head.className = "tb-first-run-head";
    const progress = document.createElement("span");
    progress.className = "tb-first-run-progress";
    progress.textContent = "БЫСТРЫЙ СТАРТ · " + step;
    head.append(progress, mkButton("Пропустить ×", skip, false, true));
    const h = document.createElement("h2");
    h.textContent = title;
    const p = document.createElement("p");
    p.textContent = description;
    card.append(head, h);
    if (badge) {
      const b = document.createElement("span");
      b.className = "tb-first-run-status " + (extension === "ready" ? "ready" : "unknown");
      b.textContent = badge;
      card.append(b);
    }
    const buttons = document.createElement("div");
    buttons.className = "tb-first-run-actions";
    buttons.append(...actions);
    const msg = document.createElement("div");
    msg.className = "tb-first-run-message";
    msg.setAttribute("role", "status");
    card.append(p, buttons, msg);
    document.body.append(card);
    place();
  }
  function render() {
    if (!active()) {
      remove();
      return;
    }
    const manualMode = state.mode === "manual" || mobile();
    if (page === "cabinet") {
      const collections = visible(byId("collectionsPanel")) && visible(byId("activeCollectionsContent"));
      const editor = visible(byId("editor"));
      if (state.step === "choose" || (state.step === "collect" && state.mode === "extension" && collections)) {
        if (!collections) {
          remove();
          return;
        }
        const anchor = newAnchor();
        if (mobile() || state.mode === "manual") {
          show(
            anchor,
            "1/3",
            "Создайте подборку вручную",
            "На телефоне расширение не требуется. Добавьте предложение в редакторе и сохраните подборку.",
            [mkButton("Создать подборку", manual, true)]
          );
        } else if (extension === "ready") {
          show(
            anchor,
            "1/5",
            "Добавьте первый тур",
            "Откройте Tourvisor, найдите подходящий тур и нажмите «+ В подборку».",
            [mkButton("Открыть Tourvisor", openTourvisor, true), mkButton("Создать вручную", manual)],
            "Расширение подключено"
          );
        } else if (extension === "unknown") {
          show(
            anchor,
            "1/5",
            "Установите расширение",
            "Установите расширение или обновите его до актуальной версии. Затем повторите проверку.",
            [
              link("Установить расширение", STORE, true, true),
              mkButton("Проверить ещё раз", detect),
              mkButton("Создать вручную", manual)
            ],
            "Расширение не обнаружено"
          );
        } else {
          show(
            anchor,
            "1/5",
            "Проверяем расширение",
            "Если расширение не отвечает, вы сможете создать подборку вручную.",
            [mkButton("Создать вручную", manual)]
          );
        }
        return;
      }
      if (state.step === "collect" && manualMode) {
        if (editor) {
          const count = Number(byId("offerCount")?.textContent || 0);
          const anchor = count > 0 ? byId("create") : byId("addOffer");
          show(
            anchor,
            "1/3",
            count ? "Сохраните подборку" : "Добавьте предложение",
            count
              ? "Заполните данные тура, выберите клиента и сохраните подборку."
              : "Нажмите «Добавить предложение» и заполните данные тура.",
            []
          );
        } else if (collections)
          show(
            newAnchor(),
            "1/3",
            "Создайте подборку вручную",
            "Добавьте предложение и сохраните подборку для клиента.",
            [mkButton("Создать подборку", () => byId("startNewCollection")?.click(), true)]
          );
        else remove();
        return;
      }
      if (state.step === "share") {
        const open = [...document.querySelectorAll("[data-link]")].find((b) => b.dataset.link === state.collectionId);
        const anchor = collections ? open || newAnchor() : editor ? byId("result") : null;
        show(
          anchor,
          manualMode ? "2/3" : "4/5",
          "Поделитесь подборкой",
          "Откройте сохранённую подборку. Подготовьте ссылку или письмо для клиента.",
          [link("Открыть подборку", "/c/" + encodeURIComponent(state.collectionId))]
        );
        return;
      }
      if (state.step === "stats" && collections) {
        const stat = [...document.querySelectorAll("[data-stats]")].find((b) => b.dataset.stats === state.collectionId);
        show(
          stat || newAnchor(),
          manualMode ? "3/3" : "5/5",
          "Посмотрите статистику",
          "Здесь появятся просмотры подборки и действия клиента. Если ещё не было просмотров, это нормально.",
          [link("Открыть статистику", "/analytics/" + encodeURIComponent(state.collectionId))]
        );
        return;
      }
    } else if (page === "collection" && state.collectionId === collectionId) {
      // Only the owner in manager mode can reach this branch; never show on a tracked client link or preview.
      if (state.step === "share") {
        if (visible(byId("emailPreviewModal")) || visible(byId("collectionSocialMenu"))) {
          remove();
          return;
        }
        show(
          byId("sendCollectionEmail"),
          manualMode ? "2/3" : "4/5",
          "Поделитесь подборкой",
          "Подготовьте ссылку или письмо для клиента. Отправьте сами, либо перейдите к статистике без отправки.",
          [
            mkButton(
              "К статистике",
              async () => {
                if (await transition("stats")) location.assign("/cabinet");
              },
              true
            )
          ]
        );
        return;
      }
      if (state.step === "stats") {
        show(
          byId("sendCollectionEmail"),
          manualMode ? "3/3" : "5/5",
          "Посмотрите статистику",
          "Вернитесь в список подборок, чтобы увидеть статистику.",
          [link("Мои подборки", "/cabinet")]
        );
        return;
      }
    }
    remove();
  }
  async function refresh() {
    if (busy || terminal() || document.visibilityState === "hidden") return;
    busy = true;
    const id = ++requestId;
    try {
      let next = await api();
      if (id !== requestId) return;
      state = next;
      if (state.step === "new" && page !== "cabinet") {
        stop();
        return;
      }
      if (
        state.step === "new" &&
        page === "cabinet" &&
        (visible(byId("collectionsPanel")) || visible(byId("editor")))
      ) {
        state = await api("start");
        if (visible(byId("editor")) && state.step === "choose") state = await api("manual");
      }
      if (["collect", "share", "stats"].includes(state.step))
        state = await api("sync", collectionId ? { collectionId } : {});
      if (terminal()) {
        stop();
        return;
      }
      render();
      if (
        active() &&
        page === "cabinet" &&
        !mobile() &&
        extension === "checking" &&
        (state.step === "choose" || state.mode === "extension")
      )
        void detect();
    } catch {
      remove();
    } finally {
      busy = false;
    }
  }
  function init(kind, id = "") {
    if (window.parent !== window || page) return;
    page = kind;
    collectionId = id;
    addEventListener("resize", place);
    addEventListener("scroll", place, { passive: true });
    addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    if (kind === "cabinet") {
      // Observe only the actual cabinet/editor state, never our own popup.
      observer = new MutationObserver(() => {
        render();
        if (!state || state.step === "new") void refresh();
      });
      for (const id of [
        "collectionsPanel",
        "activeCollectionsContent",
        "editor",
        "offerCount",
        "collections",
        "result"
      ]) {
        const el = byId(id);
        if (el)
          observer.observe(el, {
            attributes: true,
            attributeFilter: ["hidden"],
            childList: true,
            subtree: id === "collections"
          });
      }
      for (const id of ["startNewCollection", "headerNewCollection"])
        byId(id)?.addEventListener("click", () => {
          if (state?.step === "choose" || (state?.mode === "extension" && state.step === "collect"))
            void transition("manual");
        });
    } else {
      observer = new MutationObserver(render);
      for (const id of ["emailPreviewModal", "collectionSocialMenu"]) {
        const el = byId(id);
        if (el) observer.observe(el, { attributes: true, attributeFilter: ["hidden"] });
      }
    }
    timer = setInterval(refresh, 5000);
    void refresh();
  }
  async function analyticsLoaded(id) {
    try {
      state = await api();
      if (["collect", "share"].includes(state.step)) state = await api("sync", { collectionId: id });
      if (state.step === "stats" && state.collectionId === id) await api("complete", { collectionId: id });
    } catch {}
  }
  window.TBFirstRun = { init, analyticsLoaded, refresh };
})();
