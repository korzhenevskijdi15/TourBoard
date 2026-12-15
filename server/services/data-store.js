"use strict";

// Данные приложения: чтение кэша и запись в PostgreSQL (с зеркалом data.json).
// Перенесено из server.js без изменений логики.

const fs = require("fs");
const { runtime } = require("./runtime");
const { DATA } = require("./config");

function read() {
  if (runtime.dbCache) return runtime.dbCache;
  try {
    return JSON.parse(fs.readFileSync(DATA, "utf8"));
  } catch {
    return { collections: {} };
  }
}
function write(db, options = {}) {
  const snapshot = JSON.parse(JSON.stringify(db));
  if (runtime.pgStore && options.organizationDeletion) {
    runtime.pendingDbWrite = runtime.pendingDbWrite
      .catch(() => {})
      .then(() => runtime.pgStore.persist(snapshot, options))
      .then(() => {
        runtime.dbCache = db;
        try {
          const tmp = DATA + "." + process.pid + ".tmp";
          fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), "utf8");
          fs.renameSync(tmp, DATA);
        } catch (error) {
          console.error("Local snapshot refresh after organization deletion failed:", error.message);
        }
      });
    return runtime.pendingDbWrite;
  }
  runtime.dbCache = db;
  const tmp = DATA + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), "utf8");
  fs.renameSync(tmp, DATA);
  if (runtime.pgStore)
    runtime.pendingDbWrite = runtime.pendingDbWrite
      .catch(() => {})
      .then(() => runtime.pgStore.persist(snapshot, options));
  return runtime.pendingDbWrite;
}
async function waitForDatabaseWrite(res) {
  try {
    await runtime.pendingDbWrite;
    return true;
  } catch (error) {
    console.error("PostgreSQL persistence error:", error.message);
    if (!res.writableEnded) {
      res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ error: "Не удалось сохранить данные в PostgreSQL" }));
    }
    return false;
  }
}

module.exports = { read, write, waitForDatabaseWrite };
