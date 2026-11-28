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
    return this.load();
  }
  async load() {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const stateResult = await client.query("SELECT payload FROM app_state WHERE id='legacy'");
      if (!stateResult.rows[0]) {
        throw new Error("PostgreSQL is not initialized: app_state legacy row is missing. Import the verified JSON snapshot before starting TourBoard.");
      }
      const db = stateResult.rows[0].payload || {};
      // Keep all reads on one repeatable-read snapshot, but execute them sequentially.
      const orgs = await client.query("SELECT id,payload FROM organizations");
      const users = await client.query("SELECT id,payload FROM users");
      const clients = await client.query("SELECT id,payload FROM clients");
      const collections = await client.query("SELECT id,payload FROM collections");
      const shares = await client.query("SELECT id,payload FROM analytics_shares");
      const events = await client.query("SELECT id,payload FROM analytics_events ORDER BY created_at NULLS FIRST,id");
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
      const orgRows = entries(db.organizations).map(([id,row]) => ({id:String(row.id||id),admin_id:row.adminId||null,payload:row}));
      const userRows = entries(db.users).map(([id,row]) => ({id:String(row.id||id),organization_id:row.organizationId||row.adminId||(row.role==="admin"?row.id||id:null),role:row.role||null,payload:row}));
      const clientRows = entries(db.clients).map(([id,row]) => ({id:String(row.id||id),organization_id:row.organizationId||row.adminId||null,payload:row}));
      const collectionRows = entries(db.collections).map(([id,row]) => ({id:String(row.id||id),organization_id:row.organizationId||row.adminId||null,owner_id:row.ownerId||null,client_id:row.clientId||null,created_at:validDate(row.createdAt),payload:row}));
      const shareRows = entries(db.analyticsShares).map(([id,row]) => ({id:String(row.id||id),collection_id:row.collectionId||null,organization_id:row.organizationId||null,created_at:validDate(row.createdAt),payload:row}));
      const events = Array.isArray(db.analyticsEvents) ? db.analyticsEvents : [];
      const eventRows = events.map((row,index) => ({id:eventId(row||{},index),share_id:row?.shareId||null,collection_id:row?.collectionId||null,organization_id:row?.organizationId||null,event_type:row?.type||null,created_at:validDate(row?.createdAt),payload:row||{}}));
      await client.query("INSERT INTO organizations(id,admin_id,payload) SELECT id,admin_id,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,admin_id text,payload jsonb)",[JSON.stringify(orgRows)]);
      await client.query("INSERT INTO users(id,organization_id,role,payload) SELECT id,organization_id,role,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,organization_id text,role text,payload jsonb)",[JSON.stringify(userRows)]);
      await client.query("INSERT INTO clients(id,organization_id,payload) SELECT id,organization_id,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,organization_id text,payload jsonb)",[JSON.stringify(clientRows)]);
      await client.query("INSERT INTO collections(id,organization_id,owner_id,client_id,created_at,payload) SELECT id,organization_id,owner_id,client_id,created_at,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,organization_id text,owner_id text,client_id text,created_at timestamptz,payload jsonb)",[JSON.stringify(collectionRows)]);
      await client.query("INSERT INTO analytics_shares(id,collection_id,organization_id,created_at,payload) SELECT id,collection_id,organization_id,created_at,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,collection_id text,organization_id text,created_at timestamptz,payload jsonb)",[JSON.stringify(shareRows)]);
      await client.query("INSERT INTO analytics_events(id,share_id,collection_id,organization_id,event_type,created_at,payload) SELECT id,share_id,collection_id,organization_id,event_type,created_at,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,share_id text,collection_id text,organization_id text,event_type text,created_at timestamptz,payload jsonb)",[JSON.stringify(eventRows)]);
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
