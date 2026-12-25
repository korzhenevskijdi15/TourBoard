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
function preserveCommittedRoles(db) {
  // A cloned state prepared before the role transaction may be written afterward.
  // Never let unrelated writes roll back a committed permission change in memory.
  for (const [id, user] of Object.entries(db.users || {})) {
    const current = runtime.dbCache?.users?.[id];
    if (current && current !== user && ["manager", "admin"].includes(current.role)) user.role = current.role;
  }
}
function write(db, options = {}) {
  preserveCommittedRoles(db);
  const snapshot = JSON.parse(JSON.stringify(db));
  if (runtime.pgStore && options.organizationDeletion) {
    runtime.pendingDbWrite = runtime.pendingDbWrite
      .catch(() => {})
      .then(() => runtime.pgStore.persist(snapshot, options))
      .then(() => {
        preserveCommittedRoles(db);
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

// Use the same queue as app-state persistence. Apply to the live cache only after
// the transaction and journal commit; stale snapshots cannot overwrite users.role.
async function changeOrganizationRole(input) {
  const operation = runtime.pendingDbWrite
    .catch(() => {})
    .then(async () => {
      const result = await runtime.pgStore.changeOrganizationRole(input);
      if (result.status !== 200) return result;
      const user = read().users?.[input.targetId];
      if (!user) throw Error("User disappeared from the live cache");
      user.role = input.role;
      try {
        const tmp = DATA + "." + process.pid + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(read(), null, 2), "utf8");
        fs.renameSync(tmp, DATA);
      } catch (error) {
        console.error("Local snapshot refresh after role change failed:", error.message);
      }
      return { ...result, user };
    });
  runtime.pendingDbWrite = operation;
  return operation;
}

module.exports = { read, write, waitForDatabaseWrite, changeOrganizationRole };
