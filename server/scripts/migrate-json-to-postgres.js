"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Client } = require("pg");

const SERVER_DIR = path.resolve(__dirname, "..");
const DATA_FILE = path.join(SERVER_DIR, "data.json");
const SCHEMA_FILE = path.join(SERVER_DIR, "db", "schema.sql");

function loadLocalEnv() {
  try {
    for (const line of fs.readFileSync(path.join(SERVER_DIR, ".env"), "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (match && !process.env[match[1]]) {
        process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, "$2");
      }
    }
  } catch {}
}

function entries(value) {
  if (Array.isArray(value)) return value.map((item, index) => [String(item?.id || index), item]);
  return Object.entries(value || {});
}

function stableEventId(event, index) {
  if (event?.id) return String(event.id);
  return (
    "legacy-" +
    crypto
      .createHash("sha256")
      .update(JSON.stringify(event) + ":" + index)
      .digest("hex")
      .slice(0, 40)
  );
}

function validDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function main() {
  loadLocalEnv();
  const dryRun = process.argv.includes("--dry-run");
  if (!dryRun && !process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required. Set it in server/.env before running the migration.");
  }
  if (!fs.existsSync(DATA_FILE)) throw new Error("data.json was not found at " + DATA_FILE);

  const db = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  const orgs = entries(db.organizations);
  const users = entries(db.users);
  const clients = entries(db.clients);
  const collections = entries(db.collections);
  const shares = entries(db.analyticsShares);
  const events = Array.isArray(db.analyticsEvents) ? db.analyticsEvents : [];

  console.log("Source snapshot:", DATA_FILE);
  console.log("Organizations:", orgs.length);
  console.log("Users:", users.length);
  console.log("Clients:", clients.length);
  console.log("Collections:", collections.length);
  console.log("Analytics shares:", shares.length);
  console.log("Analytics events:", events.length);
  if (dryRun) {
    console.log("Dry run only. PostgreSQL was not modified.");
    return;
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(fs.readFileSync(SCHEMA_FILE, "utf8"));

    for (const [id, row] of orgs) {
      await client.query(
        "INSERT INTO organizations(id, admin_id, payload) VALUES($1,$2,$3::jsonb) ON CONFLICT(id) DO UPDATE SET admin_id=EXCLUDED.admin_id,payload=EXCLUDED.payload",
        [String(row.id || id), row.adminId || null, JSON.stringify(row)]
      );
    }
    for (const [id, row] of users) {
      await client.query(
        "INSERT INTO users(id, organization_id, role, payload) VALUES($1,$2,$3,$4::jsonb) ON CONFLICT(id) DO UPDATE SET organization_id=EXCLUDED.organization_id,role=EXCLUDED.role,payload=EXCLUDED.payload",
        [
          String(row.id || id),
          row.organizationId || row.adminId || (row.role === "admin" ? row.id || id : null),
          row.role || null,
          JSON.stringify(row)
        ]
      );
    }
    for (const [id, row] of clients) {
      await client.query(
        "INSERT INTO clients(id, organization_id, payload) VALUES($1,$2,$3::jsonb) ON CONFLICT(id) DO UPDATE SET organization_id=EXCLUDED.organization_id,payload=EXCLUDED.payload",
        [String(row.id || id), row.organizationId || row.adminId || null, JSON.stringify(row)]
      );
    }
    for (const [id, row] of collections) {
      await client.query(
        "INSERT INTO collections(id, organization_id, owner_id, client_id, created_at, payload) VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT(id) DO UPDATE SET organization_id=EXCLUDED.organization_id,owner_id=EXCLUDED.owner_id,client_id=EXCLUDED.client_id,created_at=EXCLUDED.created_at,payload=EXCLUDED.payload",
        [
          String(row.id || id),
          row.organizationId || row.adminId || null,
          row.ownerId || null,
          row.clientId || null,
          validDate(row.createdAt),
          JSON.stringify(row)
        ]
      );
    }
    for (const [id, row] of shares) {
      await client.query(
        "INSERT INTO analytics_shares(id, collection_id, organization_id, created_at, payload) VALUES($1,$2,$3,$4,$5::jsonb) ON CONFLICT(id) DO UPDATE SET collection_id=EXCLUDED.collection_id,organization_id=EXCLUDED.organization_id,created_at=EXCLUDED.created_at,payload=EXCLUDED.payload",
        [
          String(row.id || id),
          row.collectionId || null,
          row.organizationId || null,
          validDate(row.createdAt),
          JSON.stringify(row)
        ]
      );
    }
    for (let index = 0; index < events.length; index++) {
      const row = events[index] || {};
      await client.query(
        "INSERT INTO analytics_events(id, share_id, collection_id, organization_id, event_type, created_at, payload) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT(id) DO UPDATE SET share_id=EXCLUDED.share_id,collection_id=EXCLUDED.collection_id,organization_id=EXCLUDED.organization_id,event_type=EXCLUDED.event_type,created_at=EXCLUDED.created_at,payload=EXCLUDED.payload",
        [
          stableEventId(row, index),
          row.shareId || null,
          row.collectionId || null,
          row.organizationId || null,
          row.type || null,
          validDate(row.createdAt),
          JSON.stringify(row)
        ]
      );
    }

    const state = { ...db };
    for (const key of ["organizations", "users", "clients", "collections", "analyticsShares", "analyticsEvents"])
      delete state[key];
    await client.query(
      "INSERT INTO app_state(id,payload) VALUES('legacy',$1::jsonb) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,updated_at=NOW()",
      [JSON.stringify(state)]
    );
    await client.query("COMMIT");
    console.log("Migration completed and committed.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("Migration failed:", error.message);
  process.exitCode = 1;
});
