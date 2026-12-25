(() => {
  "use strict";
  let hint = null;
  async function request(action) {
    try {
      return await chrome.runtime.sendMessage({ type: "tourboard:first-run-" + action });
    } catch {
      return { ready: false };
    }
  }
  async function refresh() {
    const state = await request("status");
    if (!state?.ready || !state.added) {
      hint?.remove();
      hint = null;
      return;
    }
    if (hint) return;
    const save = document.getElementById("save");
    if (!save) return;
    hint = document.createElement("aside");
    hint.className = "tb-popup-guide";
    const head = document.createElement("div");
    const label = document.createElement("strong");
    label.textContent = "БЫСТРЫЙ СТАРТ · 3/5";
    const skip = document.createElement("button");
    skip.type = "button";
    skip.textContent = "Пропустить ×";
    skip.onclick = async () => {
      const result = await request("skip");
      if (!result?.ready && !result?.failure) {
        hint?.remove();
        hint = null;
      } else skip.textContent = "Повторить пропуск";
    };
    head.append(label, skip);
    const title = document.createElement("b");
    title.textContent = "Сохраните подборку";
    const text = document.createElement("p");
    text.textContent = "Укажите название, нажмите «Сохранить для клиента» и выберите клиента.";
    hint.append(head, title, text);
    save.closest("footer")?.prepend(hint);
  }
  void refresh();
  setInterval(refresh, 5000);
})();
