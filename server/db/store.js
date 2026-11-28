"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

let pool;
let cache = null;
let writeQueue = Promise.resolve();

function entries(value) {
  if (Array.isArray(value)) return value.map((item, index) => [String(item?.id || index), item]);
  return Object.entries(value || {});
}
function stableEventId(event, index) {
  if (event?.id) return String(event.id);
  return "legacy-" + crypto.createHash("sha256").update(JSON.stringify(event) + ":" + index).digest("hex").slice(0, 40);
}
function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function mapRows(rows) {
  return Object.fromEntries(rows.map(({ id, payload }) => [String(payload?.id || id), payload]));
}
async function loadInitialState() {
  const [orgs, users, clients, collections, shares, events, states] = await Promise.all([
    pool.query("SELECT id,payload FROM organizations"),
    pool.query("SELECT id,payload FROM users"),
    pool.query("SELECT id,payload FROM clients"),
    pool.query("SELECT id,payload FROM collections"),
    pool.query("SELECT id,payload FROM analytics_shares"),
    pool.query("SELECT id,payload FROM analytics_events ORDER BY imported_at,id"),
    pool.query("SELECT id,payload FROM app_state WHERE id <> 'runtime'")
  ]);
  const db = states.rows.find(row => row.id === "legacy")?.payload || {};
  db.organizations = mapRows(orgs.rows);
  db.users = mapRows(users.rows);
  db.clients = mapRows(clients.rows);
  db.collections = mapRows(collections.rows);
  db.analyticsShares = mapRows(shares.rows);
  db.analyticsEvents = events.rows.map(row => row.payload);
  return db;
}
async function initStore() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required. PostgreSQL is now the application database.");
  pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, connectionTimeoutMillis: 10000 });
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  await pool.query(schema);
  const result = await pool.query("SELECT payload FROM app_state WHERE id='runtime'");
  cache = result.rows[0]?.payload || await loadInitialState();
  if (!result.rows[0]) await write(cache);
  console.log("TourBoard PostgreSQL store initialized.");
}
function read() {
  if (!cache) throw new Error("PostgreSQL store has not been initialized");
  return cache;
}
async function persistSnapshot(snapshot) {
  const db = JSON.parse(snapshot);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO app_state(id,payload,updated_at) VALUES('runtime',$1::jsonb,NOW()) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,updated_at=NOW()", [snapshot]);
    const sync = async (table, rows, columns, valuesFor) => {
      const ids = [];
      for (const [key, row] of rows) {
        const id = String(row?.id || key);
        ids.push(id);
        const values = valuesFor(id, row);
        const placeholders = values.map((_, i) => "$" + (i + 1)).join(",");
        const updates = columns.filter(c => c !== "id").map(c => c + "=EXCLUDED." + c).join(",");
        await client.query("INSERT INTO " + table + "(" + columns.join(",") + ") VALUES(" + placeholders + ") ON CONFLICT(id) DO UPDATE SET " + updates, values);
      }
      await client.query("DELETE FROM " + table + " WHERE NOT (id = ANY($1::text[]))", [ids]);
    };
    await sync("organizations", entries(db.organizations), ["id","admin_id","payload"], (id,row)=>[id,row.adminId||null,JSON.stringify(row)]);
    await sync("users", entries(db.users), ["id","organization_id","role","payload"], (id,row)=>[id,row.organizationId||row.adminId||(row.role==="admin"?id:null),row.role||null,JSON.stringify(row)]);
    await sync("clients", entries(db.clients), ["id","organization_id","payload"], (id,row)=>[id,row.organizationId||row.adminId||null,JSON.stringify(row)]);
    await sync("collections", entries(db.collections), ["id","organization_id","owner_id","client_id","created_at","payload"], (id,row)=>[id,row.organizationId||row.adminId||null,row.ownerId||null,row.clientId||null,validDate(row.createdAt),JSON.stringify(row)]);
    await sync("analytics_shares", entries(db.analyticsShares), ["id","collection_id","organization_id","created_at","payload"], (id,row)=>[id,row.collectionId||null,row.organizationId||null,validDate(row.createdAt),JSON.stringify(row)]);
    await sync("analytics_events", (db.analyticsEvents||[]).map((row,index)=>[stableEventId(row,index),row]), ["id","share_id","collection_id","organization_id","event_type","created_at","payload"], (id,row)=>[id,row.shareId||null,row.collectionId||null,row.organizationId||null,row.type||null,validDate(row.createdAt),JSON.stringify(row)]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(()=>{});
    throw error;
  } finally {
    client.release();
  }
}
function write(db) {
  cache = db;
  const snapshot = JSON.stringify(db);
  writeQueue = writeQueue.catch(() => {}).then(() => persistSnapshot(snapshot));
  return writeQueue;
}
module.exports = { initStore, read, write };
