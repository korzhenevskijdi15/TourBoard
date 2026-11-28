"use strict";

const assert = require("assert");
const { Pool } = require("pg");
const { initStore, read, write } = require("./store");

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query(require("fs").readFileSync(require("path").join(__dirname, "schema.sql"), "utf8"));
  await pool.query("TRUNCATE app_state, organizations, users, clients, collections, analytics_shares, analytics_events");
  await pool.query("INSERT INTO organizations(id,admin_id,payload) VALUES($1,$2,$3::jsonb)", ["org1","admin1",JSON.stringify({id:"org1",adminId:"admin1",settings:{companyName:"Test"}})]);
  await pool.query("INSERT INTO users(id,organization_id,role,payload) VALUES($1,$2,$3,$4::jsonb)", ["admin1","org1","admin",JSON.stringify({id:"admin1",role:"admin",organizationId:"org1"})]);
  await pool.query("INSERT INTO collections(id,organization_id,owner_id,client_id,payload) VALUES($1,$2,$3,$4,$5::jsonb)", ["c1","org1","admin1",null,JSON.stringify({id:"c1",title:"Initial",offers:[]})]);
  await pool.query("INSERT INTO app_state(id,payload) VALUES('legacy',$1::jsonb)", [JSON.stringify({settings:{timezone:"UTC"}})]);
  await pool.end();

  await initStore();
  const db = read();
  assert.equal(db.collections.c1.title, "Initial");
  assert.equal(db.users.admin1.role, "admin");
  assert.equal(db.settings.timezone, "UTC");

  db.collections.c1.title = "Updated";
  db.analyticsEvents = [{id:"event1",collectionId:"c1",type:"page_view",createdAt:new Date().toISOString()}];
  await write(db);

  const verify = new Pool({ connectionString: process.env.DATABASE_URL });
  const state = await verify.query("SELECT payload FROM app_state WHERE id='runtime'");
  assert.equal(state.rows[0].payload.collections.c1.title, "Updated");
  const collection = await verify.query("SELECT payload FROM collections WHERE id='c1'");
  assert.equal(collection.rows[0].payload.title, "Updated");
  const events = await verify.query("SELECT COUNT(*)::int AS count FROM analytics_events");
  assert.equal(events.rows[0].count, 1);
  await verify.end();
  console.log("PostgreSQL runtime store integration test passed.");
}
main().catch(error => { console.error(error); process.exit(1); });
