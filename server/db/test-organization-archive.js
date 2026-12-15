"use strict";

const assert = require("node:assert/strict");
const zlib = require("node:zlib");
const { crc32, createZip } = require("../organization-archive");

function readZipSingleFile(archive) {
  assert.equal(archive.readUInt32LE(0), 0x04034b50);
  const nameLength = archive.readUInt16LE(26),
    extraLength = archive.readUInt16LE(28);
  const compressedSize = archive.readUInt32LE(18),
    expectedSize = archive.readUInt32LE(22);
  const name = archive.subarray(30, 30 + nameLength).toString("utf8");
  const start = 30 + nameLength + extraLength;
  const data = zlib.inflateRawSync(archive.subarray(start, start + compressedSize));
  assert.equal(data.length, expectedSize);
  assert.equal(crc32(data), archive.readUInt32LE(14));
  return { name, data };
}

const payload = JSON.stringify({ organization: "Тестовая организация", collections: [{ id: "c1" }] });
const archive = createZip([{ name: "organization.json", content: payload }], {
  date: new Date("2026-01-02T03:04:06Z")
});
const extracted = readZipSingleFile(archive);
assert.equal(extracted.name, "organization.json");
assert.equal(extracted.data.toString("utf8"), payload);
assert.equal(archive.readUInt32LE(archive.length - 22), 0x06054b50);
assert.throws(() => createZip([{ name: "../unsafe.json", content: "{}" }]), /Invalid ZIP entry name/);
assert.throws(() => createZip([{ name: "large.json", content: "12345" }], { maxBytes: 4 }), /size limit/);
console.log("Organization archive tests passed: ZIP structure, UTF-8 payload, CRC32 and entry validation.");
