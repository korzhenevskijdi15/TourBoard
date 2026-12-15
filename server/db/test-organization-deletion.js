"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { PostgresStore } = require("./postgres-store");

async function main() {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "DATABASE_URL must point to a disposable test database");
  const migrationsDir = path.join(__dirname, "migrations");
  const migrations = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql") && /^[0-9]{3}_/.test(name))
    .sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(migrationsDir, name), "utf8") }));
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  const store = new PostgresStore(connectionString);
  const suffix = process.pid + "-" + Date.now();
  const organizationId = "delete-test-org-" + suffix;
  const adminId = organizationId;
  const clientId = "delete-test-client-" + suffix;
  const collectionId = "delete-test-collection-" + suffix;
  const shareId = "delete-test-share-" + suffix;
  const eventId = "delete-test-analytics-" + suffix;
  const deletionEventId = "delete-test-audit-" + suffix;
  const trialId = "delete-test-trial-" + suffix;
  const tariffHistoryId = "delete-test-tariff-history-" + suffix;
  const accessHistoryId = "delete-test-access-history-" + suffix;

  try {
    await store.pool.query(schema);
    await store.pool.query("INSERT INTO app_state(id,payload) VALUES('legacy','{}'::jsonb) ON CONFLICT(id) DO NOTHING");
    await store.initialize(schema, migrations);
    const db = {
      organizations: {
        [organizationId]: {
          id: organizationId,
          adminId: organizationId,
          settings: { companyName: "Удаляемая тестовая организация" }
        }
      },
      users: { [adminId]: { id: adminId, role: "admin", username: "admin-" + suffix, organizationId } },
      clients: { [clientId]: { id: clientId, organizationId, adminId, name: "Тестовый клиент" } },
      collections: {
        [collectionId]: {
          id: collectionId,
          organizationId,
          adminId,
          ownerId: adminId,
          clientId,
          title: "Тестовая подборка"
        }
      },
      analyticsShares: {
        [shareId]: { id: shareId, organizationId, collectionId, clientId, tokenHash: "a".repeat(64) }
      },
      analyticsEvents: [
        { id: eventId, organizationId, collectionId, shareId, type: "share_click", createdAt: new Date().toISOString() }
      ],
      tariffs: {}
    };
    await store.persist(db);
    const dealId = "delete-test-deal-" + suffix;
    const planId = "delete-test-plan-" + suffix;
    const taskId = "delete-test-task-" + suffix;
    const draftId = "delete-test-draft-" + suffix;
    const inboxId = "delete-test-inbox-" + suffix;
    const crmEventId = "delete-test-crm-event-" + suffix;
    await store.pool.query("INSERT INTO crm_deals(id,organization_id,client_id,stage) VALUES($1,$2,$3,'new_lead')", [
      dealId,
      organizationId,
      clientId
    ]);
    await store.pool.query("INSERT INTO crm_client_profiles(id,organization_id,client_id) VALUES($1,$2,$3)", [
      "delete-test-profile-" + suffix,
      organizationId,
      clientId
    ]);
    await store.pool.query(
      "INSERT INTO crm_payment_plans(id,organization_id,deal_id,direction,amount,due_at) VALUES($1,$2,$3,'customer_to_agency',10000,NOW()+INTERVAL '1 day')",
      [planId, organizationId, dealId]
    );
    await store.pool.query(
      "INSERT INTO crm_payments(id,organization_id,deal_id,plan_id,direction,amount,paid_at,created_by) VALUES($1,$2,$3,$4,'customer_to_agency',1000,NOW(),$5)",
      ["delete-test-payment-" + suffix, organizationId, dealId, planId, adminId]
    );
    await store.pool.query(
      "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,type,text) VALUES($1,$2,$3,$4,$5,'call','Удаление организации')",
      [taskId, organizationId, dealId, clientId, adminId]
    );
    await store.pool.query(
      "INSERT INTO crm_deal_tour(id,organization_id,deal_id,snapshot) VALUES($1,$2,$3,'{}'::jsonb)",
      ["delete-test-tour-" + suffix, organizationId, dealId]
    );
    await store.pool.query(
      "INSERT INTO crm_deal_collections(id,organization_id,deal_id,client_id,share_id,collection_id,title_snapshot) VALUES($1,$2,$3,$4,$5,$6,'Удаляемая подборка')",
      ["delete-test-deal-share-" + suffix, organizationId, dealId, clientId, shareId, collectionId]
    );
    await store.pool.query(
      "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'deal_created',$6,'test','{}'::jsonb)",
      [crmEventId, organizationId, dealId, clientId, shareId, adminId]
    );
    await store.pool.query(
      "INSERT INTO crm_inbox(id,organization_id,request_id,dedupe_key,share_id,payload,status) VALUES($1,$2,$3,$4,$5,'{}'::jsonb,'processed')",
      [inboxId, organizationId, "delete-test-request-" + suffix, "delete-test-dedupe-" + suffix, shareId]
    );
    await store.pool.query(
      "INSERT INTO crm_drafts(id,organization_id,user_id,entity_type,entity_id,draft_key,draft_payload,expires_at) VALUES($1,$2,$3,'deal',$4,$5,'{}'::jsonb,NOW()+INTERVAL '1 day')",
      [draftId, organizationId, adminId, dealId, "550e8400-e29b-41d4-a716-" + suffix.slice(-12).padStart(12, "0")]
    );
    await store.pool.query("INSERT INTO crm_settings(id,organization_id) VALUES($1,$2)", [
      "delete-test-settings-" + suffix,
      organizationId
    ]);
    await store.pool.query(
      "INSERT INTO booking_consents(id,organization_id,request_id,collection_id,offer_index,client_name,phone,privacy_consent,policy_version,policy_url,consented_at) VALUES($1,$2,$3,$4,0,'Тест','+7 900 000 00 01',TRUE,'2.0','https://example.test/privacy',NOW())",
      ["delete-test-consent-" + suffix, organizationId, "delete-test-consent-request-" + suffix, collectionId]
    );
    await store.pool.query(
      "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body) VALUES($1,$2,'test','Тест','Тест')",
      ["delete-test-notification-" + suffix, organizationId]
    );
    await store.pool.query(
      "INSERT INTO notification_deliveries(id,dedupe_key,organization_id,recipient,notification_type,scheduled_for) VALUES($1,$2,$3,'test@example.test','subscription_7',NOW())",
      ["delete-test-delivery-" + suffix, "delete-test-dedupe-" + suffix, organizationId]
    );
    await store.pool.query(
      "INSERT INTO trial_registry(id,normalized_email,organization_id) VALUES($1,'trial@example.test',$2)",
      [trialId, organizationId]
    );
    await store.pool.query(
      "INSERT INTO organization_tariff_history(id,organization_id,action) VALUES($1,$2,'assigned')",
      [tariffHistoryId, organizationId]
    );
    await store.pool.query(
      "INSERT INTO organization_access_history(id,organization_id,event_type,access_type) VALUES($1,$2,'paid_access_created','paid')",
      [accessHistoryId, organizationId]
    );

    const audit = {
      eventId: deletionEventId,
      organizationId,
      organizationName: "Удаляемая тестовая организация",
      adminUsername: "admin-" + suffix,
      actorUserId: "creator-test",
      deletedAt: new Date().toISOString(),
      counts: { users: 1, clients: 1, collections: 1, analyticsShares: 1 }
    };
    const emptySnapshot = {
      organizations: {},
      users: {},
      clients: {},
      collections: {},
      analyticsShares: {},
      analyticsEvents: [],
      tariffs: {}
    };
    await store.persist(emptySnapshot, { organizationDeletion: audit });
    // Retrying the same deletion must remain safe and must not duplicate audit history.
    await store.persist(emptySnapshot, { organizationDeletion: audit });

    for (const table of [
      "organizations",
      "users",
      "clients",
      "collections",
      "analytics_shares",
      "analytics_events",
      "organization_notifications",
      "notification_deliveries"
    ]) {
      const result = await store.pool.query(
        "SELECT COUNT(*)::int AS count FROM " +
          table +
          " WHERE " +
          (table === "users"
            ? "id"
            : table === "collections"
              ? "id"
              : table === "analytics_shares"
                ? "id"
                : table === "analytics_events"
                  ? "id"
                  : table === "clients"
                    ? "id"
                    : table === "organizations"
                      ? "id"
                      : "organization_id") +
          "=$1",
        [
          table === "users"
            ? adminId
            : table === "collections"
              ? collectionId
              : table === "analytics_shares"
                ? shareId
                : table === "analytics_events"
                  ? eventId
                  : table === "clients"
                    ? clientId
                    : table === "organizations"
                      ? organizationId
                      : organizationId
        ]
      );
      assert.equal(result.rows[0].count, 0, table + " organization data should be deleted");
    }
    for (const table of [
      "crm_events",
      "crm_deal_collections",
      "crm_deal_tour",
      "crm_payments",
      "crm_payment_plans",
      "crm_tasks",
      "crm_drafts",
      "crm_inbox",
      "crm_client_profiles",
      "crm_settings",
      "crm_deals",
      "booking_consents"
    ]) {
      const result = await store.pool.query(
        "SELECT COUNT(*)::int AS count FROM " + table + " WHERE organization_id=$1",
        [organizationId]
      );
      assert.equal(result.rows[0].count, 0, table + " CRM organization data should be deleted");
    }
    const trial = await store.pool.query("SELECT organization_id FROM trial_registry WHERE id=$1", [trialId]);
    assert.equal(trial.rows[0].organization_id, null, "Trial eligibility must survive organization deletion");
    const auditRow = await store.pool.query("SELECT event_type,payload FROM system_events WHERE id=$1", [
      deletionEventId
    ]);
    assert.equal(auditRow.rows[0].event_type, "organization_deleted");
    assert.equal(auditRow.rows[0].payload.organizationName, audit.organizationName);
    const auditCount = await store.pool.query("SELECT COUNT(*)::int AS count FROM system_events WHERE event_key=$1", [
      "organization-deleted:" + organizationId + ":" + audit.deletedAt
    ]);
    assert.equal(auditCount.rows[0].count, 1, "Repeated deletion must not duplicate the audit event");
    const tariffHistory = await store.pool.query(
      "SELECT COUNT(*)::int AS count FROM organization_tariff_history WHERE id=$1",
      [tariffHistoryId]
    );
    const accessHistory = await store.pool.query(
      "SELECT COUNT(*)::int AS count FROM organization_access_history WHERE id=$1",
      [accessHistoryId]
    );
    assert.equal(tariffHistory.rows[0].count, 1, "Tariff history must remain as an audit record");
    assert.equal(accessHistory.rows[0].count, 1, "Access history must remain as an audit record");
    console.log(
      "Organization deletion tests passed: related data removed, trial registry and immutable audit histories retained."
    );
  } finally {
    await store.pool.query("DELETE FROM system_events WHERE id=$1", [deletionEventId]).catch(() => {});
    await store.pool.query("DELETE FROM organization_tariff_history WHERE id=$1", [tariffHistoryId]).catch(() => {});
    await store.pool.query("DELETE FROM organization_access_history WHERE id=$1", [accessHistoryId]).catch(() => {});
    await store.pool.query("DELETE FROM trial_registry WHERE id=$1", [trialId]).catch(() => {});
    await store.close();
  }
}

main().catch((error) => {
  console.error("Organization deletion tests failed:", error);
  process.exitCode = 1;
});
