"use strict";

const ExcelJS = require("exceljs");
const yauzl = require("yauzl");

const MAX_FILE = 3 * 1024 * 1024;
const MAX_ROWS = 5000;
const MAX_COLUMNS = 50;
const HEADERS = ["Имя", "Телефон", "Email", "Дата рождения"];
const ALIASES = {
  name: ["имя", "фио", "клиент", "имя клиента", "ф.и.о.", "name", "full name", "full_name", "client name"],
  phone: ["телефон", "номер телефона", "мобильный", "мобильный телефон", "phone", "mobile", "telephone"],
  email: ["email", "e-mail", "почта", "электронная почта", "эл. почта", "адрес электронной почты"],
  birthday: ["дата рождения", "день рождения", "д.р.", "birthday", "birth date", "birthdate", "date of birth", "dob"]
};

function parseCsv(text, delimiter) {
  const rows = [];
  let row = [],
    field = "",
    quoted = false,
    closed = false;
  function endField() {
    row.push(field);
    if (row.length > MAX_COLUMNS) throw Error("Слишком много столбцов в файле");
    field = "";
    closed = false;
  }
  function endRow() {
    endField();
    rows.push({ row: rows.length + 1, cells: row });
    if (rows.length > MAX_ROWS + 1) throw Error("Не более 5000 строк данных за один импорт");
    row = [];
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else field += ch;
    } else if (ch === delimiter) endField();
    else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else if (ch === '"' && !field && !closed) quoted = true;
    else {
      if (closed || ch === '"') throw Error("Некорректные кавычки в CSV");
      field += ch;
    }
  }
  if (quoted) throw Error("Незакрытые кавычки в CSV");
  if (row.length || field || closed) endRow();
  return rows.filter((entry) => entry.cells.some((value) => String(value).trim()));
}

function headerMap(cells) {
  const keys = {};
  cells.forEach((value, index) => {
    const normalized = String(value ?? "")
      .replace(/^\uFEFF/, "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
    for (const [key, aliases] of Object.entries(ALIASES)) {
      if (!aliases.includes(normalized)) continue;
      if (Object.hasOwn(keys, key)) throw Error("В файле повторяется столбец " + normalized);
      keys[key] = index;
    }
  });
  return keys;
}

function readCsv(buffer) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    text = new TextDecoder("windows-1251").decode(buffer);
  }
  text = text.replace(/^\uFEFF/, "");
  let best = null,
    error;
  for (const delimiter of [";", ",", "\t"]) {
    try {
      const rows = parseCsv(text, delimiter);
      if (!rows.length) continue;
      const score = Object.keys(headerMap(rows[0].cells)).length;
      if (score && (!best || score > best.score)) best = { rows, score };
    } catch (e) {
      error = e;
    }
  }
  if (!best) throw error || Error("Не найдены столбцы Имя, Телефон или Email. Скачайте шаблон.");
  return best.rows;
}

// Bound ZIP entry count and actual inflated size before ExcelJS opens the archive.
function checkZip(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error) return reject(Error("Не удалось прочитать файл Excel"));
      let total = 0;
      const names = new Set();
      const fail = () => {
        zip.close();
        reject(Error("Некорректный или слишком большой файл Excel"));
      };
      if (zip.entryCount > 300) return fail();
      zip.on("error", fail);
      zip.on("end", resolve);
      zip.on("entry", (entry) => {
        total += entry.uncompressedSize;
        if (total > 24 * 1024 * 1024 || names.has(entry.fileName)) return fail();
        names.add(entry.fileName);
        if (entry.fileName.endsWith("/")) return zip.readEntry();
        zip.openReadStream(entry, (err, stream) => {
          if (err) return fail();
          stream.on("error", fail);
          stream.on("end", () => zip.readEntry());
          stream.resume();
        });
      });
      zip.readEntry();
    });
  });
}

async function readXlsx(buffer) {
  await checkZip(buffer);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw Error("В Excel нет листов");
  if (sheet.rowCount > MAX_ROWS + 1 || sheet.columnCount > MAX_COLUMNS)
    throw Error("Не более 5000 строк данных и 50 столбцов");
  const rows = [];
  sheet.eachRow((row, number) => {
    const cells = [];
    row.eachCell((cell, index) => {
      const value = cell.value;
      if (value == null) return;
      if (typeof value === "string") cells[index - 1] = value;
      else if (typeof value === "number" && Number.isSafeInteger(value)) cells[index - 1] = String(value);
      else if (value instanceof Date && Number.isFinite(value.getTime())) cells[index - 1] = value;
      else if (value.richText) cells[index - 1] = cell.text;
      else if (value.hyperlink && !value.formula) cells[index - 1] = String(value.text || "");
      else cells[index - 1] = null;
    });
    if (cells.some((value) => value === null || String(value || "").trim())) rows.push({ row: number, cells });
  });
  return rows;
}

// Birthdays are calendar dates, never timezone-dependent instants.
function parseBirthday(value) {
  if (value == null || value === "") return null;
  let text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).trim();
  if (!text) return null;
  const local = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (local) text = local[3] + "-" + local[2].padStart(2, "0") + "-" + local[1].padStart(2, "0");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || text.startsWith("0000")) throw Error("Некорректная дата рождения");
  const date = new Date(text + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text)
    throw Error("Некорректная дата рождения");
  if (text > new Date().toISOString().slice(0, 10)) throw Error("Дата рождения не может быть в будущем");
  return text;
}

function formatBirthday(value) {
  return value ? String(value).slice(0, 10).split("-").reverse().join(".") : "";
}

async function readClientFile(input) {
  const format = input?.format;
  if (!["csv", "xlsx"].includes(format)) throw Error("Выберите файл CSV или XLSX");
  if (typeof input.content !== "string" || input.content.length > Math.ceil(MAX_FILE / 3) * 4)
    throw Error("Файл слишком большой (максимум 3 МБ)");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(input.content) || input.content.length % 4) throw Error("Некорректный файл");
  const buffer = Buffer.from(input.content, "base64");
  if (!buffer.length || buffer.length > MAX_FILE) throw Error("Файл пустой или превышает 3 МБ");
  const rows = format === "csv" ? readCsv(buffer) : await readXlsx(buffer);
  if (!rows.length) throw Error("Файл пустой");
  const columns = headerMap(rows[0].cells);
  if (!Object.keys(columns).length) throw Error("Не найдены столбцы Имя, Телефон или Email. Скачайте шаблон.");
  return rows.slice(1).map(({ row, cells }) => {
    const values = {};
    let error = "";
    for (const [key, index] of Object.entries(columns)) {
      if (cells[index] === null) error = "Формула или неподдерживаемый тип ячейки";
      if (key === "birthday") {
        try {
          values.birthday = parseBirthday(cells[index]);
        } catch (e) {
          error ||= e.message;
        }
        continue;
      }
      if (cells[index] instanceof Date) error ||= "Неподдерживаемый тип ячейки";
      let value = String(cells[index] ?? "").trim();
      // Reverse the protective apostrophe added by our CSV export.
      if (format === "csv" && /^'(?:[=+\-@]|'[=+\-@])/.test(value)) value = value.slice(1);
      values[key] = value;
    }
    const name = values.name || "",
      phone = values.phone || "",
      email = (values.email || "").toLowerCase();
    if (!name && !phone && !email) error ||= "Нет имени, телефона или Email";
    if (name.length > 150 || phone.length > 80 || email.length > 150) error ||= "Слишком длинное значение";
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) error ||= "Некорректный Email";
    if (phone && !/\d/.test(phone)) error ||= "Некорректный телефон";
    if (/[\u0000-\u001f]/.test(name + phone + email)) error ||= "Недопустимый управляющий символ";
    return { row, name, phone, email, birthday: values.birthday || null, error };
  });
}

function phoneKey(value) {
  return String(value || "")
    .replace(/\D/g, "")
    .slice(-10);
}

function classifyClients(rows, existing) {
  const phones = new Set(),
    emails = new Set(),
    names = new Set();
  function remember(client) {
    const phone = phoneKey(client.phone);
    if (phone) phones.add(phone);
    if (client.email) emails.add(String(client.email).trim().toLowerCase());
    if (client.name) names.add(String(client.name).trim().toLowerCase().replace(/ё/g, "е"));
  }
  existing.forEach(remember);
  const add = [],
    skipped = [],
    invalid = [];
  for (const row of rows) {
    if (row.error) {
      invalid.push({ row: row.row, reason: row.error });
      continue;
    }
    const phone = phoneKey(row.phone);
    const email = row.email;
    const name = row.name.toLowerCase().replace(/ё/g, "е");
    if ((phone && phones.has(phone)) || (email && emails.has(email)) || (!phone && !email && names.has(name))) {
      skipped.push({ row: row.row, reason: "Возможный дубль" });
      continue;
    }
    add.push(row);
    remember(row);
  }
  return { add, skipped, invalid };
}

function summarize(result) {
  return {
    total: result.add.length + result.skipped.length + result.invalid.length,
    added: result.add.length,
    duplicates: result.skipped.length,
    invalid: result.invalid.length,
    sample: result.add
      .slice(0, 10)
      .map(({ row, name, phone, email, birthday }) => ({ row, name, phone, email, birthday })),
    issues: [...result.skipped, ...result.invalid].sort((a, b) => a.row - b.row).slice(0, 50)
  };
}

function csvCell(value) {
  let text = String(value ?? "");
  if (/^\s*'?[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

async function exportClients(clients, format) {
  const rows = [
    HEADERS,
    ...clients.map((client) => [
      client.name || "",
      client.phone || "",
      client.email || "",
      formatBirthday(client.birthday)
    ])
  ];
  if (format === "csv")
    return Buffer.from("\uFEFF" + rows.map((row) => row.map(csvCell).join(";")).join("\r\n"), "utf8");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Клиенты");
  sheet.columns = [{ width: 35 }, { width: 25 }, { width: 38 }, { width: 20 }];
  sheet.addRows(rows.map((row) => row.map(String)));
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = "A1:D1";
  sheet.getColumn(2).numFmt = "@";
  sheet.getColumn(4).numFmt = "@";
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

module.exports = { readClientFile, classifyClients, summarize, exportClients };
