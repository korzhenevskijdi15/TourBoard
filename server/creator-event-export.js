"use strict";

const { createZip } = require("./organization-archive");

function xmlEscape(value) {
  return String(value ?? "")
    .replace(
      /[&<>"']/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&apos;"
        })[char]
    )
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

function cell(value, reference) {
  const text = xmlEscape(value);
  return '<c r="' + reference + '" t="inlineStr"><is><t xml:space="preserve">' + text + "</t></is></c>";
}

function columnName(index) {
  let name = "";
  while (index > 0) {
    const remainder = (index - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    index = Math.floor((index - 1) / 26);
  }
  return name;
}

function createCreatorEventsXlsx(events, generatedAt = new Date()) {
  const headers = ["Дата и время", "Организация", "Тип события", "Описание", "Пользователь", "Дополнительные сведения"];
  const rows = [
    headers,
    ...(events || []).map((event) => [
      event.occurred_at || event.occurredAt || "",
      event.organization_name || event.organizationName || "—",
      event.event_type || event.eventType || "",
      event.description || "",
      event.actor_name || event.actorName || "Система",
      event.payload && typeof event.payload === "object" ? JSON.stringify(event.payload) : String(event.payload || "")
    ])
  ];
  const sheetRows = rows
    .map((row, rowIndex) => {
      const cells = row.map((value, colIndex) => cell(value, columnName(colIndex + 1) + (rowIndex + 1))).join("");
      return '<row r="' + (rowIndex + 1) + '">' + cells + "</row>";
    })
    .join("");
  const sheet =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="18"/><cols><col min="1" max="1" width="23" customWidth="1"/><col min="2" max="2" width="28" customWidth="1"/><col min="3" max="3" width="34" customWidth="1"/><col min="4" max="4" width="58" customWidth="1"/><col min="5" max="5" width="24" customWidth="1"/><col min="6" max="6" width="60" customWidth="1"/></cols>' +
    "<sheetData>" +
    sheetRows +
    '</sheetData><autoFilter ref="A1:F' +
    rows.length +
    '"/></worksheet>';
  const workbook =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Журнал событий" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>';
  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
  return createZip(
    [
      { name: "[Content_Types].xml", content: contentTypes },
      { name: "_rels/.rels", content: rootRels },
      { name: "xl/workbook.xml", content: workbook },
      { name: "xl/_rels/workbook.xml.rels", content: workbookRels },
      { name: "xl/worksheets/sheet1.xml", content: sheet }
    ],
    { date: generatedAt, maxBytes: 100 * 1024 * 1024 }
  );
}

module.exports = { createCreatorEventsXlsx, xmlEscape };
