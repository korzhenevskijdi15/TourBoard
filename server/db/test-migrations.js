"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const { PostgresStore } = require("./postgres-store");

async function main() {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "DATABASE_URL must point to a disposable test database");

  const root = __dirname;
  const schemaSql = fs.readFileSync(path.join(root, "schema.sql"), "utf8");
  const migrationsDir = path.join(root, "migrations");
  const migrations = fs.readdirSync(migrationsDir)
    .filter(name => /^\d{3}_.+\.sql$/.test(name))
    .sort()
    .map(name => ({ name, sql: fs.readFileSync(path.join(migrationsDir, name), "utf8") }));

  assert.deepEqual(migrations.map(item => item.name), [
    "001_tariff_foundation.sql",
    "002_subscription_lifecycle.sql",
    "003_subscription_notification_hygiene.sql",
    "004_uncertain_notification_delivery.sql",
    "005_organization_notifications.sql",
    "006_creator_notifications.sql",
    "007_creator_event_journal.sql"
  ], "The expected ordered subscription migrations must be present");

  const bootstrap = new Pool({ connectionString, max: 1 });
  const store = new PostgresStore(connectionString);
  try {
    await bootstrap.query(schemaSql);
    await bootstrap.query(
      "INSERT INTO app_state(id,payload) VALUES('legacy',$1::jsonb) ON CONFLICT(id) DO NOTHING",
      [JSON.stringify({ organizations: {}, users: {}, clients: {}, collections: {} })]
    );

    const loaded = await store.initialize(schemaSql, migrations);
    assert.deepEqual(loaded.tariffs, {}, "The store should load an empty tariff table");
    const inAppTable = await bootstrap.query("SELECT to_regclass('organization_notifications') AS table_name");
    assert.equal(inAppTable.rows[0].table_name, "organization_notifications", "The in-app organization notification table must be migrated");
    const journalIndex = await bootstrap.query("SELECT to_regclass('system_events_actor_time_idx') AS index_name");
    assert.equal(journalIndex.rows[0].index_name, "system_events_actor_time_idx", "Creator journal actor/time index must be migrated");

    // Re-running initialization must be safe and must not reapply migrations.
    await store.initialize(schemaSql, migrations);
    const applied = await bootstrap.query("SELECT version FROM schema_migrations ORDER BY version");
    assert.deepEqual(applied.rows.map(row => row.version), migrations.map(item => item.name));

    const deliveryId = "ci-delivery-" + process.pid;
    const dedupeKey = "ci-dedupe-" + process.pid;
    await bootstrap.query(
      "INSERT INTO notification_deliveries(id,dedupe_key,organization_id,recipient,notification_type,scheduled_for) VALUES($1,$2,'ci-org','ci@example.test','subscription_7',NOW())",
      [deliveryId, dedupeKey]
    );

    for (const status of ["pending", "sending", "sent", "failed", "cancelled", "skipped", "unknown"]) {
      await bootstrap.query("UPDATE notification_deliveries SET status=$2 WHERE id=$1", [deliveryId, status]);
    }
    await assert.rejects(
      bootstrap.query("UPDATE notification_deliveries SET status='not-a-real-status' WHERE id=$1", [deliveryId]),
      error => error.code === "23514",
      "Unknown notification statuses must be rejected by the database"
    );

    await assert.rejects(
      bootstrap.query(
        "INSERT INTO notification_deliveries(id,dedupe_key,organization_id,recipient,notification_type,scheduled_for) VALUES($1,$2,'ci-org','ci@example.test','subscription_7',NOW())",
        [deliveryId + "-duplicate", dedupeKey]
      ),
      error => error.code === "23505",
      "Notification deduplication keys must be unique"
    );

    await bootstrap.query(
      "INSERT INTO system_events(id,event_type,description,event_key) VALUES('ci-event-a','ci_test','first','ci-event-key') ON CONFLICT(event_key) DO NOTHING"
    );
    await bootstrap.query(
      "INSERT INTO system_events(id,event_type,description,event_key) VALUES('ci-event-b','ci_test','duplicate','ci-event-key') ON CONFLICT(event_key) DO NOTHING"
    );
    const eventCount = await bootstrap.query("SELECT COUNT(*)::int AS count FROM system_events WHERE event_key='ci-event-key'");
    assert.equal(eventCount.rows[0].count, 1, "System event idempotency key must prevent duplicates");

    await bootstrap.query(
      "INSERT INTO organization_access_history(id,organization_id,event_type,dedupe_key) VALUES('ci-access-a','ci-org','ci_test','ci-access-key') ON CONFLICT(dedupe_key) DO NOTHING"
    );
    await bootstrap.query(
      "INSERT INTO organization_access_history(id,organization_id,event_type,dedupe_key) VALUES('ci-access-b','ci-org','ci_test','ci-access-key') ON CONFLICT(dedupe_key) DO NOTHING"
    );
    const accessCount = await bootstrap.query("SELECT COUNT(*)::int AS count FROM organization_access_history WHERE dedupe_key='ci-access-key'");
    assert.equal(accessCount.rows[0].count, 1, "Access history idempotency key must prevent duplicates");

    console.log("PostgreSQL migration tests passed: ordered migrations, repeat initialization, status CHECK, and idempotency constraints.");
  } finally {
    await store.close();
    await bootstrap.end();
  }
}

main().catch(error => {
  console.error("PostgreSQL migration tests failed:", error);
  process.exitCode = 1;
});
