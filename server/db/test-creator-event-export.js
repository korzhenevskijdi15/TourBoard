"use strict";

const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { createCreatorEventsXlsx, xmlEscape } = require("../creator-event-export");

function unzipEntries(buffer) {
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString("utf8", offset + 30, offset + 30 + nameLength);
    const start = offset + 30 + nameLength + extraLength;
    const compressed = buffer.subarray(start, start + compressedSize);
    const content = method === 8 ? zlib.inflateRawSync(compressed) : compressed;
    entries.set(name, content.toString("utf8"));
    offset = start + compressedSize;
  }
  return entries;
}

const workbook = createCreatorEventsXlsx(
  [
    {
      occurred_at: "2026-12-01T10:00:00.000Z",
      organization_name: "Тур & Отдых",
      event_type: "organization_access_updated",
      description: "Изменён тариф",
      actor_name: "Создатель",
      payload: { tariffId: "tariff_1", reason: "Проверка & тест" }
    }
  ],
  new Date("2026-12-01T10:00:00Z")
);
assert.equal(workbook.readUInt32LE(0), 0x04034b50);
const entries = unzipEntries(workbook);
assert.ok(entries.has("[Content_Types].xml"));
assert.ok(entries.has("xl/workbook.xml"));
assert.ok(entries.has("xl/worksheets/sheet1.xml"));
assert.match(entries.get("xl/workbook.xml"), /Журнал событий/);
assert.match(entries.get("xl/worksheets/sheet1.xml"), /Тур &amp; Отдых/);
assert.match(entries.get("xl/worksheets/sheet1.xml"), /Проверка &amp; тест/);
assert.match(entries.get("xl/worksheets/sheet1.xml"), /autoFilter/);
assert.equal(xmlEscape("A<B"), "A&lt;B");
console.log("Creator event export tests passed: valid XLSX package structure, UTF-8 cells, XML escaping and filters.");
