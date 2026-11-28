"use strict";

const { Pool } = require("pg");
const crypto = require("crypto");

function entries(value) {
  if (Array.isArray(value)) return value.map((item, index) => [String(item?.id || index), item]);
  return Object.entries(value || {});
}
function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function eventId(event, index) {
  if (event?.id) return String(event.id);
  return "legacy-" + crypto.createHash("sha256").update(JSON.stringify(event) + ":" + index).digest("hex").slice(0, 40);
}

class PostgresStore {
  constructor(connectionString) {
    if (!connectionString) throw new Error("DATABASE_URL is required for PostgreSQL runtime");
    this.pool = new Pool({ connectionString, max: 8, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000 });
  }
  async initialize(schemaSql) {
    await this.pool.query(schemaSql);
    const result = await this.load();
    return result;
  }
  async load() {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const stateResult = await client.query("SELECT payload FROM app_state WHERE id='legacy'");
      const db = stateResult.rows[0]?.payload || {};
      const [orgs, users, clients, collections, shares, events] = await Promise.all([
        client.query("SELECT id,payload FROM organizations"),
        client.query("SELECT id,payload FROM users"),
        client.query("SELECT id,payload FROM clients"),
        client.query("SELECT id,payload FROM collections"),
        client.query("SELECT id,payload FROM analytics_shares"),
        client.query("SELECT id,payload FROM analytics_events ORDER BY created_at NULLS FIRST,id")
      ]);
      db.organizations = Object.fromEntries(orgs.rows.map(row => [row.id, row.payload]));
      db.users = Object.fromEntries(users.rows.map(row => [row.id, row.payload]));
      db.clients = Object.fromEntries(clients.rows.map(row => [row.id, row.payload]));
      db.collections = Object.fromEntries(collections.rows.map(row => [row.id, row.payload]));
      db.analyticsShares = Object.fromEntries(shares.rows.map(row => [row.id, row.payload]));
      db.analyticsEvents = events.rows.map(row => row.payload);
      await client.query("COMMIT");
      return db;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async persist(db) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const state = { ...db };
      for (const key of ["organizations", "users", "clients", "collections", "analyticsShares", "analyticsEvents"]) delete state[key];
      await client.query("DELETE FROM organizations");
      await client.query("DELETE FROM users");
      await client.query("DELETE FROM clients");
      await client.query("DELETE FROM collections");
      await client.query("DELETE FROM analytics_shares");
      await client.query("DELETE FROM analytics_events");
      for (const [id, row] of entries(db.organizations)) {
        await client.query("INSERT INTO organizations(id,admin_id,payload) VALUES($1,$2,$3::jsonb)", [String(row.id || id), row.adminId || null, JSON.stringify(row)]);
      }
      for (const [id, row] of entries(db.users)) {
        await client.query("INSERT INTO users(id,organization_id,role,payload) VALUES($1,$2,$3,$4::jsonb)", [String(row.id || id), row.organizationId || row.adminId || (row.role === "admin" ? row.id || id : null), row.role || null, JSON.stringify(row)]);
      }
      for (const [id, row] of entries(db.clients)) {
        await client.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [String(row.id || id), row.organizationId || row.adminId || null, JSON.stringify(row)]);
      }
      for (const [id, row] of entries(db.collections)) {
        await client.query("INSERT INTO collections(id,organization_id,owner_id,client_id,created_at,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)", [String(row.id || id), row.organizationId || row.adminId || null, row.ownerId || null, row.clientId || null, validDate(row.createdAt), JSON.stringify(row)]);
      }
      for (const [id, row] of entries(db.analyticsShares)) {
        await client.query("INSERT INTO analytics_shares(id,collection_id,organization_id,created_at,payload) VALUES($1,$2,$3,$4,$5::jsonb)", [String(row.id || id), row.collectionId || null, row.organizationId || null, validDate(row.createdAt), JSON.stringify(row)]);
      }
      const events = Array.isArray(db.analyticsEvents) ? db.analyticsEvents : [];
      for (let index = 0; index < events.length; index++) {
        const row = events[index] || {};
        await client.query("INSERT INTO analytics_events(id,share_id,collection_id,organization_id,event_type,created_at,payload) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)", [eventId(row, index), row.shareId || null, row.collectionId || null, row.organizationId || null, row.type || null, validDate(row.createdAt), JSON.stringify(row)]);
      }
      await client.query("INSERT INTO app_state(id,payload,updated_at) VALUES('legacy',$1::jsonb,NOW()) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,updated_at=NOW()", [JSON.stringify(state)]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async close() { await this.pool.end(); }
}
module.exports = { PostgresStore };
