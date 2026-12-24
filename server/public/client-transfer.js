// Client database transfer controls shared by CRM and the basic cabinet.
(function () {
  "use strict";
  function mount(root, { allowImport, onImported }) {
    if (!root || root.dataset.mounted) return;
    root.dataset.mounted = "1";
    root.hidden = false;
    root.innerHTML =
      '<div class="transfer-toolbar">' +
      (allowImport ? '<button type="button" data-import aria-expanded="false">Импорт</button>' : "") +
      '<button type="button" data-export aria-expanded="false">Экспорт</button></div>' +
      '<div class="transfer-panel" data-export-panel hidden><strong>Экспорт клиентской базы</strong>' +
      '<p>Все активные клиенты организации: имя, телефон, Email и дата рождения. Архивные клиенты не выгружаются.</p>' +
      '<div class="transfer-links"><a href="/api/clients/export?format=xlsx" download>Скачать Excel (.xlsx)</a>' +
      '<a href="/api/clients/export?format=csv" download>Скачать CSV</a></div></div>' +
      (allowImport
        ? '<div class="transfer-panel" data-import-panel hidden><strong>Импорт клиентов</strong>' +
          '<p>CSV или Excel (.xlsx), до 5000 строк и 3 МБ. Первый лист, первая строка — заголовки: Имя, Телефон, Email, Дата рождения. Дата необязательна (ДД.ММ.ГГГГ или ГГГГ-ММ-ДД). Телефоны в Excel рекомендуется хранить как текст.</p>' +
          '<div class="transfer-links"><a href="/api/clients/export?format=xlsx&amp;template=1" download>Шаблон Excel</a>' +
          '<a href="/api/clients/export?format=csv&amp;template=1" download>Шаблон CSV</a></div>' +
          '<label>Файл клиентской базы<input type="file" accept=".csv,.xlsx" data-file></label>' +
          '<p>Дубли пропускаются. Существующие данные не меняются. Импорт начнётся только после подтверждения.</p>' +
          '<button type="button" data-preview disabled>Проверить файл</button>' +
          '<div class="transfer-report" data-report aria-live="polite"></div>' +
          '<button type="button" data-confirm hidden>Импортировать клиентов</button></div>'
        : "");
    const find = (selector) => root.querySelector(selector);
    const importButton = find("[data-import]"),
      exportButton = find("[data-export]"),
      importPanel = find("[data-import-panel]"),
      exportPanel = find("[data-export-panel]");
    function toggle(panel, button, other, otherButton) {
      panel.hidden = !panel.hidden;
      button.setAttribute("aria-expanded", String(!panel.hidden));
      if (other) other.hidden = true;
      if (otherButton) otherButton.setAttribute("aria-expanded", "false");
    }
    exportButton.onclick = () => toggle(exportPanel, exportButton, importPanel, importButton);
    if (!allowImport) return;
    importButton.onclick = () => toggle(importPanel, importButton, exportPanel, exportButton);
    const fileInput = find("[data-file]"),
      previewButton = find("[data-preview]"),
      confirmButton = find("[data-confirm]"),
      report = find("[data-report]");
    let checked = null;
    fileInput.onchange = () => {
      checked = null;
      report.textContent = "";
      confirmButton.hidden = true;
      previewButton.disabled = !fileInput.files.length;
    };
    function encode(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(Error("Не удалось прочитать файл"));
        reader.readAsDataURL(file);
      });
    }
    async function request(url, payload) {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload)
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Не удалось выполнить импорт");
      return result;
    }
    function render(result, done) {
      report.replaceChildren();
      const summary = document.createElement("strong");
      summary.textContent =
        "Всего строк: " +
        result.total +
        " · " +
        (done ? "Добавлено: " : "Будет добавлено: ") +
        result.added +
        " · Дубли: " +
        result.duplicates +
        " · Ошибки: " +
        result.invalid;
      report.append(summary);
      if (!done && result.sample.length) {
        const list = document.createElement("ul");
        for (const client of result.sample) {
          const line = document.createElement("li");
          const birthday = client.birthday ? client.birthday.split("-").reverse().join(".") : "";
          line.textContent = [client.name, client.phone, client.email, birthday].filter(Boolean).join(" · ");
          list.append(line);
        }
        report.append(list);
      }
      if (result.issues.length) {
        const title = document.createElement("p");
        title.textContent = "Пропущенные строки (первые 50):";
        const list = document.createElement("ul");
        for (const issue of result.issues) {
          const line = document.createElement("li");
          line.textContent = "Строка " + issue.row + ": " + issue.reason;
          list.append(line);
        }
        report.append(title, list);
      }
    }
    function busy(value) {
      fileInput.disabled = value;
      previewButton.disabled = value || !fileInput.files.length;
      confirmButton.disabled = value;
    }
    previewButton.onclick = async () => {
      checked = null;
      confirmButton.hidden = true;
      const file = fileInput.files[0];
      if (!file) return;
      const format = file.name.split(".").pop().toLowerCase();
      if (!["csv", "xlsx"].includes(format) || file.size > 3 * 1024 * 1024) {
        report.textContent = "Выберите CSV или XLSX размером до 3 МБ.";
        return;
      }
      busy(true);
      report.textContent = "Проверяем файл…";
      try {
        const payload = { format, content: await encode(file) };
        const result = await request("/api/clients/import/preview", payload);
        render(result, false);
        if (result.added) {
          checked = payload;
          confirmButton.textContent = "Импортировать (" + result.added + ")";
          confirmButton.hidden = false;
        }
      } catch (error) {
        report.textContent = error.message;
      } finally {
        busy(false);
      }
    };
    confirmButton.onclick = async () => {
      if (!checked) return;
      busy(true);
      report.textContent = "Импортируем клиентов…";
      try {
        const result = await request("/api/clients/import", checked);
        checked = null;
        confirmButton.hidden = true;
        fileInput.value = "";
        render(result, true);
        await onImported?.();
      } catch (error) {
        report.textContent = error.message;
      } finally {
        busy(false);
      }
    };
  }
  window.TBClientTransfer = { mount };
})();
