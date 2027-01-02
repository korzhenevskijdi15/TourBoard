"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const { PostgresStore } = require("./postgres-store");
const { processInboxItem, runCrmWorker } = require("../crm/worker");
const { collectSignals } = require("../services/messenger-queue");

async function main() {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, "DATABASE_URL must point to a disposable test database");

  // Fixtures that describe past/future events are relative to the test run,
  // while fixed calendar examples continue to exercise date parsing and formatting.
  const testNow = Date.now();
  const dayAt = (days) => new Date(testNow + days * 86400000).toISOString().slice(0, 10);
  const paidDay = dayAt(-2);

  const root = __dirname;
  const schemaSql = fs.readFileSync(path.join(root, "schema.sql"), "utf8");
  const migrationsDir = path.join(root, "migrations");
  const migrations = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d{3}_.+\.sql$/.test(name))
    .sort()
    .map((name) => ({ name, sql: fs.readFileSync(path.join(migrationsDir, name), "utf8") }));

  assert.deepEqual(
    migrations.map((item) => item.name),
    [
      "001_tariff_foundation.sql",
      "002_subscription_lifecycle.sql",
      "003_subscription_notification_hygiene.sql",
      "004_uncertain_notification_delivery.sql",
      "005_organization_notifications.sql",
      "006_creator_notifications.sql",
      "007_creator_event_journal.sql",
      "008_order_foundation.sql",
      "009_order_status_history.sql",
      "010_tariff_period_prices.sql",
      "011_system_event_idempotency.sql",
      "012_organization_auto_renewal.sql",
      "013_organization_tariff_changes.sql",
      "014_trial_period_registry.sql",
      "015_account_setup_tokens.sql",
      "016_booking_consents.sql",
      "017_optional_order_for_account_setup.sql",
      "018_tbank_payment_attempts.sql",
      "019_tbank_full_refunds.sql",
      "020_refunded_order_history_status.sql",
      "021_crm_foundation.sql",
      "022_crm_operations.sql",
      "023_crm_financial_snapshots.sql",
      "024_crm_signal_indexes.sql",
      "025_tariff_crm_enabled.sql",
      "026_crm_collection_saved_link.sql",
      "027_extension_parser_reports.sql",
      "028_crm_documents.sql",
      "029_crm_invoices.sql",
      "030_tour_operator_registry.sql",
      "031_messenger_notifications.sql",
      "032_messenger_preferences.sql",
      "033_messenger_access.sql",
      "034_crm_task_deadline_and_result.sql",
      "035_crm_first_response.sql",
      "036_first_run_onboarding.sql",
      "037_trial_activation_reminders.sql",
      "038_organization_mail.sql",
      "039_corporate_smtp.sql",
      "040_tariff_messenger_signal_types.sql",
      "041_crm_payment_plan_progress.sql"
    ],
    "The expected ordered subscription migrations must be present"
  );

  const bootstrap = new Pool({ connectionString, max: 1 });
  const store = new PostgresStore(connectionString);
  try {
    await bootstrap.query(schemaSql);
    await bootstrap.query("INSERT INTO app_state(id,payload) VALUES('legacy',$1::jsonb) ON CONFLICT(id) DO NOTHING", [
      JSON.stringify({ organizations: {}, users: {}, clients: {}, collections: {} })
    ]);

    // Apply the original tariff foundation first, then seed a legacy tariff before migration 010.
    // initialize() safely replays migration 001 because its DDL is idempotent.
    await bootstrap.query(migrations[0].sql);
    const tariffId = "ci-order-tariff-" + process.pid;
    await bootstrap.query(
      "INSERT INTO tariffs(id,name,user_limit,analytics_level,monthly_price) VALUES($1,'CI order tariff',2,'basic',1490)",
      [tariffId]
    );

    const legacyShareOrg = "ci-legacy-share-org-" + process.pid;
    const validShareClient = "ci-legacy-share-client-" + process.pid;
    await bootstrap.query("INSERT INTO organizations(id,admin_id,payload) VALUES($1,$1,'{}'::jsonb)", [legacyShareOrg]);
    await bootstrap.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,'{}'::jsonb)", [
      validShareClient,
      legacyShareOrg
    ]);
    await bootstrap.query("INSERT INTO analytics_shares(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
      "ci-legacy-valid-share-" + process.pid,
      legacyShareOrg,
      JSON.stringify({ clientId: validShareClient })
    ]);
    await bootstrap.query("INSERT INTO analytics_shares(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
      "ci-legacy-orphan-share-" + process.pid,
      legacyShareOrg,
      JSON.stringify({ clientId: "deleted-client" })
    ]);

    // Reproduce an upgrade from deployed migration 038 with an existing encrypted preset mailbox.
    // Apply the historical schema without loading it using the current store
    // (the current SELECT includes columns introduced in 040).
    for (const migration of migrations.slice(0, -3)) {
      await bootstrap.query("BEGIN");
      try {
        await bootstrap.query(migration.sql);
        await bootstrap.query("INSERT INTO schema_migrations(version) VALUES($1)", [migration.name]);
        await bootstrap.query("COMMIT");
      } catch (error) {
        await bootstrap.query("ROLLBACK");
        throw error;
      }
    }
    const legacyCrmTariffId = "ci-legacy-crm-messenger-" + process.pid;
    await bootstrap.query(
      "INSERT INTO tariffs(id,name,user_limit,analytics_level,monthly_price,crm_enabled) VALUES($1,'Команда legacy',5,'basic',1490,TRUE)",
      [legacyCrmTariffId]
    );
    const mailKey = require("node:crypto").randomBytes(32);
    const mailService = require("../services/organization-mail");
    const legacyEmail = "legacy@example.test",
      legacyPassword = "synthetic-old-smtp-password";
    const oldPassword = mailService.encryptPassword(mailKey, legacyShareOrg, "yandex", legacyEmail, legacyPassword);
    await bootstrap.query(
      "INSERT INTO organization_mail_connections(organization_id,provider,email,encrypted_password) VALUES($1,'yandex',$2,$3)",
      [legacyShareOrg, legacyEmail, oldPassword]
    );
    // Existing deals from the previous release: ordinary payment form wrote no plan_id.
    const legacyPlanDeal = "legacy-payment-deal-" + process.pid;
    await bootstrap.query(
      "INSERT INTO crm_deals(id,organization_id,client_id,stage,sale_amount) VALUES($1,$2,$3,'booking',11332300)",
      [legacyPlanDeal, legacyShareOrg, validShareClient]
    );
    await bootstrap.query(
      `INSERT INTO crm_payment_plans(id,organization_id,deal_id,direction,amount,due_at) VALUES
      ($1||'-prepay',$2,$1,'customer_to_agency',3399690,NOW()),
      ($1||'-final',$2,$1,'customer_to_agency',7932610,NOW()+INTERVAL '1 day'),
      ($1||'-op1',$2,$1,'agency_to_operator',4000000,NOW()),
      ($1||'-op2',$2,$1,'agency_to_operator',6200000,NOW()+INTERVAL '1 day')`,
      [legacyPlanDeal, legacyShareOrg]
    );
    await bootstrap.query(
      `INSERT INTO crm_payments(id,organization_id,deal_id,direction,amount,paid_at) VALUES
      ($1||'-received',$2,$1,'customer_to_agency',11332300,NOW()),
      ($1||'-operator',$2,$1,'agency_to_operator',5000000,NOW())`,
      [legacyPlanDeal, legacyShareOrg]
    );
    await bootstrap.query(
      `INSERT INTO crm_tasks(id,organization_id,deal_id,type,text,source,dedupe_key)
      VALUES($1||'-old-reminder',$2,$1,'payment','Напомнить об оплате туристу','signal','payment-reminder:'||$1||'-prepay')`,
      [legacyPlanDeal, legacyShareOrg]
    );
    const loaded = await store.initialize(schemaSql, migrations);
    const repaired = await bootstrap.query("SELECT id,status FROM crm_payment_plans WHERE deal_id=$1 ORDER BY id", [
      legacyPlanDeal
    ]);
    assert.deepEqual(
      repaired.rows.map((p) => [p.id.slice(legacyPlanDeal.length), p.status]),
      [
        ["-final", "paid"],
        ["-op1", "paid"],
        ["-op2", "partial"],
        ["-prepay", "paid"]
      ],
      "Migration must backfill historical unlinked payment progress independently for both directions"
    );
    const legacyLedger = await bootstrap.query(
      "SELECT amount,plan_id FROM crm_payments WHERE deal_id=$1 ORDER BY amount",
      [legacyPlanDeal]
    );
    assert.deepEqual(
      legacyLedger.rows,
      [
        { amount: "5000000", plan_id: null },
        { amount: "11332300", plan_id: null }
      ],
      "Migration must not split, link or change actual ledger entries"
    );
    assert.ok(
      (await bootstrap.query("SELECT suppressed_at FROM crm_tasks WHERE id=$1||'-old-reminder'", [legacyPlanDeal]))
        .rows[0].suppressed_at
    );
    await bootstrap.query("DELETE FROM crm_deals WHERE id=$1", [legacyPlanDeal]);
    const { COLLECTION_SIGNAL_TYPES, SIGNAL_TYPES } = require("../services/messenger-policy");
    assert.deepEqual(loaded.tariffs[tariffId].messengerSignalTypes, COLLECTION_SIGNAL_TYPES);
    assert.deepEqual(loaded.tariffs[legacyCrmTariffId].messengerSignalTypes, SIGNAL_TYPES);

    const mailbox = (
      await bootstrap.query("SELECT * FROM organization_mail_connections WHERE organization_id=$1", [legacyShareOrg])
    ).rows[0];
    assert.equal(mailbox.encrypted_password, oldPassword);
    assert.equal(mailService.decryptPassword(mailKey, mailbox), legacyPassword);
    assert.equal(mailbox.enabled, true);
    assert.equal(mailbox.smtp_host, null);
    assert.equal(mailbox.smtp_port, null);
    assert.equal(mailbox.smtp_user, null);
    await bootstrap.query("DELETE FROM organization_mail_connections WHERE organization_id=$1", [legacyShareOrg]);
    const shareBackfill = await bootstrap.query("SELECT id,client_id FROM analytics_shares WHERE id IN ($1,$2)", [
      "ci-legacy-valid-share-" + process.pid,
      "ci-legacy-orphan-share-" + process.pid
    ]);
    assert.equal(
      shareBackfill.rows.find((row) => row.id === "ci-legacy-valid-share-" + process.pid).client_id,
      validShareClient
    );
    assert.equal(
      shareBackfill.rows.find((row) => row.id === "ci-legacy-orphan-share-" + process.pid).client_id,
      null,
      "Legacy shares with deleted or foreign clients must remain unassigned"
    );

    const paymentAttemptColumns = await bootstrap.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='orders' AND column_name IN ('provider_order_id','payment_url','payment_attempt')"
    );
    assert.equal(paymentAttemptColumns.rowCount, 3, "T-Bank payment attempt fields must be migrated");
    const paymentEventTable = await bootstrap.query("SELECT to_regclass('payment_webhook_events') AS table_name");
    assert.equal(
      paymentEventTable.rows[0].table_name,
      "payment_webhook_events",
      "The payment webhook inbox must exist"
    );
    const refundColumns = await bootstrap.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='orders' AND column_name IN ('refund_status','refund_amount','refunded_at','refund_error')"
    );
    assert.equal(refundColumns.rowCount, 4, "Full T-Bank refund tracking fields must be migrated");

    assert.equal(
      loaded.tariffs[tariffId]?.monthlyPrice,
      1490,
      "The store should load the legacy tariff seeded before migrations"
    );
    const inAppTable = await bootstrap.query("SELECT to_regclass('organization_notifications') AS table_name");
    assert.equal(
      inAppTable.rows[0].table_name,
      "organization_notifications",
      "The in-app organization notification table must be migrated"
    );

    const eventKeyColumn = await bootstrap.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='system_events' AND column_name='event_key'"
    );
    assert.equal(eventKeyColumn.rowCount, 1, "System events must support idempotency keys");
    const eventKey = "ci-event-key-" + process.pid;
    await bootstrap.query(
      "INSERT INTO system_events(id,organization_id,event_type,description,payload,event_key) VALUES($1,NULL,'ci_test','first',$2::jsonb,$3) ON CONFLICT(event_key) DO NOTHING",
      ["ci-event-first-" + process.pid, "{}", eventKey]
    );
    await bootstrap.query(
      "INSERT INTO system_events(id,organization_id,event_type,description,payload,event_key) VALUES($1,NULL,'ci_test','duplicate',$2::jsonb,$3) ON CONFLICT(event_key) DO NOTHING",
      ["ci-event-duplicate-" + process.pid, "{}", eventKey]
    );
    const eventKeyCount = await bootstrap.query("SELECT COUNT(*)::int AS total FROM system_events WHERE event_key=$1", [
      eventKey
    ]);
    assert.equal(eventKeyCount.rows[0].total, 1, "System event idempotency keys must prevent duplicate rows");

    const orderTables = await bootstrap.query(
      "SELECT to_regclass('orders') AS orders_table, to_regclass('payment_webhook_events') AS webhook_table"
    );
    const orderHistoryTable = await bootstrap.query("SELECT to_regclass('order_status_history') AS table_name");
    assert.equal(orderHistoryTable.rows[0].table_name, "order_status_history", "Order status history must be migrated");
    const setupTokenTable = await bootstrap.query("SELECT to_regclass('account_setup_tokens') AS table_name");
    const setupOrderNullable = await bootstrap.query(
      "SELECT is_nullable FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='account_setup_tokens' AND column_name='order_id'"
    );
    assert.equal(
      setupOrderNullable.rows[0].is_nullable,
      "YES",
      "Trial registrations must be able to issue setup links without a paid order"
    );
    assert.equal(
      setupTokenTable.rows[0].table_name,
      "account_setup_tokens",
      "One-time account setup tokens must be migrated"
    );
    const consentTable = await bootstrap.query("SELECT to_regclass('booking_consents') AS table_name");
    assert.equal(
      consentTable.rows[0].table_name,
      "booking_consents",
      "Public booking consent evidence must be migrated"
    );
    const consentColumns = await bootstrap.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='booking_consents'"
    );
    for (const column of [
      "id",
      "organization_id",
      "collection_id",
      "offer_index",
      "client_name",
      "phone",
      "email",
      "privacy_consent",
      "policy_version",
      "policy_url",
      "consented_at",
      "created_at"
    ])
      assert.ok(
        consentColumns.rows.some((row) => row.column_name === column),
        "Missing booking consent column " + column
      );
    const setupTokenColumns = await bootstrap.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='account_setup_tokens'"
    );
    for (const column of ["id", "order_id", "user_id", "token_hash", "expires_at", "used_at", "created_at"])
      assert.ok(
        setupTokenColumns.rows.some((row) => row.column_name === column),
        "Missing account setup token column " + column
      );
    assert.equal(orderTables.rows[0].orders_table, "orders", "The order table must be migrated");
    assert.equal(
      orderTables.rows[0].webhook_table,
      "payment_webhook_events",
      "The future webhook inbox must be migrated"
    );

    const tariffPrices = await bootstrap.query("SELECT period_prices FROM tariffs WHERE id=$1", [tariffId]);
    assert.deepEqual(
      tariffPrices.rows[0].period_prices,
      { "1": 1490 },
      "Existing tariffs keep their one-month price without inventing longer-period prices"
    );
    await bootstrap.query("UPDATE tariffs SET period_prices=$2::jsonb WHERE id=$1", [
      tariffId,
      JSON.stringify({ "1": 1490, "3": 3990, "6": 7490, "12": 13990 })
    ]);
    const orderId = "ci-order-" + process.pid;
    const orderKey = "ci-order-idempotency-" + process.pid;
    const snapshot = {
      schemaVersion: 1,
      tariffId,
      tariffName: "CI order tariff",
      monthlyPrice: 1490,
      amount: 1490,
      periodMonths: 1,
      paymentType: "one_time"
    };
    await bootstrap.query(
      "INSERT INTO orders(id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,snapshot) VALUES($1,$2,'buyer@example.test',$3,1,'one_time',1490,$4::jsonb)",
      [orderId, orderKey, tariffId, JSON.stringify(snapshot)]
    );
    await bootstrap.query("UPDATE tariffs SET name='Updated tariff',monthly_price=1990 WHERE id=$1", [tariffId]);
    const storedOrder = await bootstrap.query("SELECT amount,snapshot FROM orders WHERE id=$1", [orderId]);
    assert.equal(Number(storedOrder.rows[0].amount), 1490, "The order amount must remain fixed after tariff changes");
    assert.equal(
      storedOrder.rows[0].snapshot.tariffName,
      "CI order tariff",
      "The tariff snapshot must remain unchanged after tariff changes"
    );
    assert.equal(storedOrder.rows[0].snapshot.amount, 1490);
    const multiOrderId = orderId + "-multi";
    await bootstrap.query(
      "INSERT INTO orders(id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,snapshot) VALUES($1,$2,'buyer@example.test',$3,3,'one_time',3990,$4::jsonb)",
      [
        multiOrderId,
        orderKey + "-multi",
        tariffId,
        JSON.stringify({
          schemaVersion: 2,
          tariffId,
          tariffName: "CI order tariff",
          periodPrices: { "1": 1490, "3": 3990, "6": 7490, "12": 13990 },
          amount: 3990,
          periodMonths: 3,
          paymentType: "one_time"
        })
      ]
    );
    await assert.rejects(
      bootstrap.query(
        "INSERT INTO orders(id,idempotency_key,buyer_email,tariff_id,period_months,payment_type,amount,snapshot) VALUES($1,$2,'buyer@example.test',$3,2,'one_time',2000,$4::jsonb)",
        [orderId + "-invalid-period", orderKey + "-invalid-period", tariffId, JSON.stringify(snapshot)]
      ),
      (error) => error.code === "23514",
      "Only 1, 3, 6 and 12-month orders are allowed"
    );

    await assert.rejects(
      bootstrap.query(
        "INSERT INTO orders(id,idempotency_key,buyer_email,tariff_id,amount,snapshot) VALUES($1,$2,'buyer@example.test',$3,1490,$4::jsonb)",
        [orderId + "-duplicate", orderKey, tariffId, JSON.stringify(snapshot)]
      ),
      (error) => error.code === "23505",
      "Order idempotency keys must be unique"
    );
    await bootstrap.query(
      "INSERT INTO payment_webhook_events(id,provider,external_event_id,event_type) VALUES('ci-webhook-a','test-provider','ci-event-id','payment.succeeded')"
    );
    await assert.rejects(
      bootstrap.query(
        "INSERT INTO payment_webhook_events(id,provider,external_event_id,event_type) VALUES('ci-webhook-b','test-provider','ci-event-id','payment.succeeded')"
      ),
      (error) => error.code === "23505",
      "Provider webhook event IDs must be unique"
    );

    const trialRegistry = await bootstrap.query("SELECT to_regclass('trial_registry') AS table_name");
    assert.equal(trialRegistry.rows[0].table_name, "trial_registry", "The one-time trial registry must exist");
    const trialEmailIndex = await bootstrap.query(
      "SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND indexname='trial_registry_normalized_email_uidx'"
    );
    assert.equal(trialEmailIndex.rowCount, 1, "Trial email eligibility must be protected by a unique index");
    assert.match(trialEmailIndex.rows[0].indexdef, /UNIQUE/);
    const trialMaxDays = await bootstrap.query(
      "SELECT column_default FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='trial_registry' AND column_name='max_trial_days'"
    );
    assert.match(trialMaxDays.rows[0].column_default, /14/);

    const tariffChangesTable = await bootstrap.query("SELECT to_regclass('organization_tariff_changes') AS table_name");
    assert.equal(tariffChangesTable.rows[0].table_name, "organization_tariff_changes");
    const autoRenewTable = await bootstrap.query("SELECT to_regclass('organization_auto_renewals') AS table_name");
    assert.equal(autoRenewTable.rows[0].table_name, "organization_auto_renewals");
    const autoRenewColumns = await bootstrap.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='organization_auto_renewals'"
    );
    for (const column of [
      "organization_id",
      "tariff_id",
      "period_months",
      "enabled",
      "status",
      "next_charge_at",
      "last_price",
      "consented_at",
      "consented_by",
      "pending_order_id"
    ])
      assert.ok(
        autoRenewColumns.rows.some((row) => row.column_name === column),
        "Missing auto-renewal column " + column
      );
    await bootstrap.query(
      "INSERT INTO organization_auto_renewals(organization_id,tariff_id,period_months,enabled,status,next_charge_at,last_price,consented_at,consented_by) VALUES('ci-auto-renew','ci-tariff',3,TRUE,'active',NOW()+INTERVAL '3 months',3990,NOW(),'ci-admin')"
    );
    await assert.rejects(
      bootstrap.query(
        "INSERT INTO organization_auto_renewals(organization_id,tariff_id,period_months,enabled,status) VALUES('ci-auto-renew-invalid','ci-tariff',2,TRUE,'active')"
      ),
      (error) => error.code === "23514"
    );
    await bootstrap.query("DELETE FROM organization_auto_renewals WHERE organization_id='ci-auto-renew'");
    const paymentTypeCheck = await bootstrap.query(
      "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='orders'::regclass AND conname='orders_payment_type_check'"
    );
    assert.match(paymentTypeCheck.rows[0].definition, /auto_renew/);
    await bootstrap.query(
      "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,notification_key) VALUES('ci-auto-renew-notice','ci-org','auto_renewal_price_changed','Price changed','New price','ci-auto-renew-price')"
    );
    await assert.rejects(
      bootstrap.query(
        "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,notification_key) VALUES('ci-auto-renew-notice-duplicate','ci-org','auto_renewal_price_changed','Price changed','New price','ci-auto-renew-price')"
      ),
      (error) => error.code === "23505"
    );
    await bootstrap.query("DELETE FROM organization_notifications WHERE id='ci-auto-renew-notice'");
    const journalIndex = await bootstrap.query("SELECT to_regclass('system_events_actor_time_idx') AS index_name");
    assert.equal(
      journalIndex.rows[0].index_name,
      "system_events_actor_time_idx",
      "Creator journal actor/time index must be migrated"
    );

    const crmTables = await bootstrap.query(
      "SELECT name, to_regclass(name) AS table_name FROM unnest(ARRAY['crm_client_profiles','crm_deals','crm_deal_tour','crm_deal_collections','crm_tasks','crm_payment_plans','crm_payments','crm_events','crm_settings','crm_inbox','crm_drafts']) AS name"
    );
    assert.equal(crmTables.rowCount, 11, "All CRM v1.5 relational tables must be created");
    assert.ok(
      crmTables.rows.every((row) => row.table_name === row.name),
      "Every CRM foundation table must exist"
    );
    const crmDealColumns = await bootstrap.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='crm_deals'"
    );
    for (const column of [
      "organization_id",
      "client_id",
      "manager_id",
      "stage",
      "date_from",
      "date_to",
      "sale_amount",
      "retention_amount",
      "operator_settlement_closed",
      "operator_final_amount",
      "version",
      "created_at",
      "updated_at"
    ]) {
      assert.ok(
        crmDealColumns.rows.some((row) => row.column_name === column),
        "Missing crm_deals column " + column
      );
    }
    const crmPaymentColumns = await bootstrap.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='crm_payments'"
    );
    for (const column of ["plan_id", "direction", "amount", "paid_at", "voided_at", "void_reason", "created_by"]) {
      assert.ok(
        crmPaymentColumns.rows.some((row) => row.column_name === column),
        "Missing crm_payments column " + column
      );
    }

    const crmOrg = "ci-crm-org-" + process.pid;
    const crmUser = "ci-crm-user-" + process.pid;
    const crmClient = "ci-crm-client-" + process.pid;
    const crmDeal = "ci-crm-deal-" + process.pid;
    const crmInboxId = "ci-crm-inbox-" + process.pid;
    const crmPlan = "ci-crm-plan-" + process.pid;
    const otherCrmOrg = "ci-crm-other-org-" + process.pid;
    await bootstrap.query("INSERT INTO organizations(id,admin_id,payload) VALUES($1,$1,'{}'::jsonb)", [crmOrg]);
    await bootstrap.query("INSERT INTO organizations(id,admin_id,payload) VALUES($1,$1,'{}'::jsonb)", [otherCrmOrg]);
    await bootstrap.query("INSERT INTO users(id,organization_id,role,payload) VALUES($1,$2,'admin','{}'::jsonb)", [
      crmUser,
      crmOrg
    ]);
    await bootstrap.query(
      "INSERT INTO crm_inbox(id,organization_id,request_id,dedupe_key,payload,status,next_attempt_at) VALUES($1,$2,$3,$4,$5::jsonb,'processing',NOW())",
      [
        crmInboxId,
        crmOrg,
        "ci-request-" + process.pid,
        "ci-dedupe-inbox-" + process.pid,
        JSON.stringify({
          client: { name: "Inbox client", phone: "+7 900 000 00 01", email: "inbox-ci@example.test" },
          offer: { hotel: "Test hotel", date: "2027-01-10", nights: 7, price: "245 000 ₽" }
        })
      ]
    );
    await bootstrap.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,'{}'::jsonb)", [
      crmClient,
      crmOrg
    ]);
    await bootstrap.query(
      "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage) VALUES($1,$2,$3,$4,'new_lead')",
      [crmDeal, crmOrg, crmClient, crmUser]
    );
    await bootstrap.query(
      "INSERT INTO crm_payment_plans(id,organization_id,deal_id,direction,amount,due_at) VALUES($1,$2,$3,'customer_to_agency',10000,NOW())",
      [crmPlan, crmOrg, crmDeal]
    );
    await bootstrap.query(
      "INSERT INTO crm_payments(id,organization_id,deal_id,plan_id,direction,amount,paid_at,created_by) VALUES($1,$2,$3,$4,'customer_to_agency',5000,NOW(),$5)",
      ["ci-crm-payment-" + process.pid, crmOrg, crmDeal, crmPlan, crmUser]
    );
    await bootstrap.query(
      "INSERT INTO crm_payments(id,organization_id,deal_id,direction,amount,paid_at) VALUES($1,$2,$3,'customer_to_agency',500,NOW())",
      ["ci-crm-unplanned-payment-" + process.pid, crmOrg, crmDeal]
    );
    // Unplanned actual payments are valid; refunds must never be attached to a plan.
    await bootstrap.query(
      "INSERT INTO crm_payments(id,organization_id,deal_id,direction,amount,paid_at) VALUES($1,$2,$3,'agency_to_customer',1000,NOW())",
      ["ci-crm-refund-" + process.pid, crmOrg, crmDeal]
    );
    await assert.rejects(
      bootstrap.query("INSERT INTO crm_deals(id,organization_id,client_id,stage) VALUES($1,$2,$3,'new_lead')", [
        "ci-crm-cross-org-deal-" + process.pid,
        otherCrmOrg,
        crmClient
      ]),
      (error) => error.code === "23503",
      "CRM deal must not reference a client from another organization"
    );
    await assert.rejects(
      bootstrap.query(
        "INSERT INTO crm_payments(id,organization_id,deal_id,plan_id,direction,amount,paid_at) VALUES($1,$2,$3,$4,'agency_to_operator',1000,NOW())",
        ["ci-crm-wrong-direction-" + process.pid, crmOrg, crmDeal, crmPlan]
      ),
      (error) => error.code === "23503",
      "A payment linked to a plan must use the same direction"
    );
    await assert.rejects(
      bootstrap.query("INSERT INTO crm_deals(id,organization_id,client_id,stage) VALUES($1,$2,$3,'not_a_stage')", [
        "ci-crm-invalid-stage-" + process.pid,
        crmOrg,
        crmClient
      ]),
      (error) => error.code === "23514",
      "CRM deal stage must be one of the fixed pipeline values"
    );
    await assert.rejects(
      bootstrap.query(
        "INSERT INTO crm_payments(id,organization_id,deal_id,plan_id,direction,amount,paid_at) VALUES($1,$2,$3,$4,'agency_to_customer',1000,NOW())",
        ["ci-crm-refund-plan-" + process.pid, crmOrg, crmDeal, crmPlan]
      ),
      (error) => error.code === "23514",
      "Refunds must not be linked to payment plans"
    );

    let activeCrmUser = { id: crmUser, role: "admin" };
    let activeCrmCanWrite = true;
    const { createCrmHandler } = require("../crm/routes");
    const crmHandler = createCrmHandler({
      pool: bootstrap,
      read: () => ({
        organizations: { [crmOrg]: { id: crmOrg, tariffId: "ci-crm-team", accessType: "paid" } },
        tariffs: { "ci-crm-team": { id: "ci-crm-team", name: "Команда", analyticsLevel: "basic" } }
      }),
      write: async () => {},
      requireCrmUser: (_req, _res) => ({
        user: activeCrmUser,
        organizationId: crmOrg,
        access: { allowed: true, canWrite: activeCrmCanWrite }
      }),
      send: (res, status, payload) => {
        res.statusCode = status;
        res.payload = payload;
        return true;
      },
      body: async (req) => req.payload || {}
    });
    const invokeCrm = async (method, path, payload = {}) => {
      const response = {};
      const handled = await crmHandler({ method, payload }, response, new URL("http://localhost" + path));
      assert.notEqual(handled, false, "CRM route should handle " + method + " " + path);
      return response;
    };
    const clientsResponse = await invokeCrm("GET", "/api/crm/clients");
    assert.equal(clientsResponse.statusCode, 200);
    assert.ok(
      clientsResponse.payload.items.some((item) => item.id === crmClient),
      "CRM client list should return organization clients"
    );
    const emptyProfile = await invokeCrm("GET", "/api/crm/clients/" + crmClient + "/profile");
    assert.equal(emptyProfile.payload.version, 0, "New CRM client profile should start at version zero");
    const savedProfile = await invokeCrm("PUT", "/api/crm/clients/" + crmClient + "/profile", {
      version: 0,
      source: "website",
      preferences: { meal: "breakfast" },
      tags: ["family"],
      companions: [{ name: "Test companion", relation: "family" }],
      birthday: "1990-01-02",
      comment: "CRM profile test",
      marketingConsentAt: null
    });
    assert.equal(savedProfile.statusCode, 200);
    assert.equal(savedProfile.payload.version, 1, "CRM profile updates should increment version");
    const staleProfile = await invokeCrm("PUT", "/api/crm/clients/" + crmClient + "/profile", { version: 0, tags: [] });
    assert.equal(staleProfile.statusCode, 409, "Stale CRM profile updates must conflict");
    const invalidDealDate = await invokeCrm("POST", "/api/crm/deals", { clientId: crmClient, dateFrom: "2026-02-31" });
    assert.equal(invalidDealDate.statusCode, 400, "Invalid calendar dates must be rejected before insert");
    const createdDeal = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      destination: "Тестовое направление"
    });
    assert.equal(createdDeal.statusCode, 201);
    assert.equal(createdDeal.payload.stage, "new_lead");
    const createdDealId = createdDeal.payload.id;
    const listedDeals = await invokeCrm("GET", "/api/crm/deals");
    assert.ok(listedDeals.payload.items.some((item) => item.id === createdDealId));
    const updatedDeal = await invokeCrm("PATCH", "/api/crm/deals/" + createdDealId, {
      version: 1,
      destination: "Обновлённое направление"
    });
    assert.equal(updatedDeal.statusCode, 200);
    assert.equal(updatedDeal.payload.version, 2);
    const staleDeal = await invokeCrm("PATCH", "/api/crm/deals/" + createdDealId, {
      version: 1,
      destination: "Устаревшее значение"
    });
    assert.equal(staleDeal.statusCode, 409, "Stale CRM deal updates must conflict");
    const crossOrgDeal = await invokeCrm("POST", "/api/crm/deals", { clientId: "client-from-another-org" });
    assert.equal(crossOrgDeal.statusCode, 404, "CRM deal creation must reject clients from another organization");

    const missingChannel = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "collection_sent",
      version: 2
    });
    assert.equal(missingChannel.statusCode, 422, "Collection-sent stage requires a channel or collection");
    const sent = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "collection_sent",
      channel: "email",
      version: 2
    });
    assert.equal(sent.statusCode, 200);
    assert.equal(sent.payload.version, 3);
    const discussed = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "discussion",
      version: 3
    });
    assert.equal(discussed.statusCode, 200);
    const bookingWithoutTour = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "booking",
      version: 4
    });
    assert.equal(bookingWithoutTour.statusCode, 422, "Booking requires a selected tour and sale amount");
    const dealForBooking = await invokeCrm("PATCH", "/api/crm/deals/" + createdDealId, {
      version: 4,
      saleAmount: 10000,
      dateFrom: "2020-01-01",
      dateTo: "2020-01-07"
    });
    assert.equal(dealForBooking.statusCode, 200);
    await bootstrap.query("INSERT INTO crm_deal_tour(id,organization_id,deal_id,snapshot) VALUES($1,$2,$3,$4::jsonb)", [
      "ci-crm-tour-" + process.pid,
      crmOrg,
      createdDealId,
      JSON.stringify({ hotel: "Test hotel", departure: "Москва" })
    ]);
    const booked = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "booking",
      version: 5
    });
    assert.equal(booked.statusCode, 200);
    const paymentBeforeMoney = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "payment",
      version: 6
    });
    assert.equal(paymentBeforeMoney.statusCode, 422, "Payment stage requires an actual customer payment");
    await bootstrap.query(
      "INSERT INTO crm_payments(id,organization_id,deal_id,direction,amount,paid_at,created_by) VALUES($1,$2,$3,'customer_to_agency',10000,NOW(),$4)",
      ["ci-crm-stage-payment-" + process.pid, crmOrg, createdDealId, crmUser]
    );
    const paid = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "payment",
      version: 6
    });
    assert.equal(paid.statusCode, 200);
    const awaiting = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "awaiting_departure",
      version: 7
    });
    assert.equal(awaiting.statusCode, 200, "Fully paid deal with tour dates can await departure");
    const rollbackWithoutReason = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "payment",
      version: 8
    });
    assert.equal(rollbackWithoutReason.statusCode, 422, "Manual rollback requires confirmation and a reason");
    const rollback = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "payment",
      version: 8,
      confirm: true,
      reason: "Проверка ручного возврата"
    });
    assert.equal(rollback.statusCode, 200);
    assert.equal(rollback.payload.stage, "payment");
    await bootstrap.query("UPDATE crm_deal_tour SET snapshot=snapshot||'{\"noFlight\":true}'::jsonb WHERE deal_id=$1", [
      createdDealId
    ]);
    const flightlessCompleted = await invokeCrm("POST", "/api/crm/deals/" + createdDealId + "/stage", {
      stage: "completed",
      version: 9,
      confirm: true
    });
    assert.equal(
      flightlessCompleted.statusCode,
      200,
      "A fully paid tour without a flight can complete directly from payment"
    );
    const stageEvents = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM crm_events WHERE deal_id=$1 AND type='deal_stage_changed'",
      [createdDealId]
    );
    assert.equal(stageEvents.rows[0].count, 7, "Every successful stage transition must be audited");

    const financeDealResponse = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      destination: "Финансовый тест"
    });
    assert.equal(financeDealResponse.statusCode, 201);
    const financeDealId = financeDealResponse.payload.id;
    const planResponse = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/payment-plans", {
      direction: "customer_to_agency",
      amount: 10000,
      dueAt: dayAt(15) + "T12:00:00.000Z",
      comment: "Первый платёж"
    });
    assert.equal(planResponse.statusCode, 201);
    const planId = planResponse.payload.id;
    const paymentResponse = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/payments", {
      direction: "customer_to_agency",
      planId,
      amount: 4000,
      paidAt: paidDay + "T10:00:00.000Z",
      method: "card"
    });
    assert.equal(paymentResponse.statusCode, 201);
    const financeAfterPartial = await invokeCrm("GET", "/api/crm/deals/" + financeDealId + "/finance");
    assert.equal(financeAfterPartial.statusCode, 200);
    assert.equal(financeAfterPartial.payload.plans[0].status, "partial");
    assert.equal(financeAfterPartial.payload.plans[0].balance, 6000);
    assert.equal(financeAfterPartial.payload.customer.balance, 6000);
    assert.deepEqual(financeAfterPartial.payload.paymentPermissions, {
      customer_to_agency: true,
      agency_to_operator: true,
      agency_to_customer: true,
      operator_to_agency: true
    });
    activeCrmCanWrite = false;
    const readOnlyFinance = await invokeCrm("GET", "/api/crm/deals/" + financeDealId + "/finance");
    assert.deepEqual(readOnlyFinance.payload.paymentPermissions, {
      customer_to_agency: false,
      agency_to_operator: false,
      agency_to_customer: false,
      operator_to_agency: false
    });
    assert.equal(readOnlyFinance.payload.customer.balance, 6000);
    activeCrmCanWrite = true;
    const excessiveRefund = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/payments", {
      direction: "agency_to_customer",
      amount: 5000,
      paidAt: paidDay + "T10:30:00.000Z",
      method: "bank",
      reason: "Возврат сверх полученного"
    });
    assert.equal(excessiveRefund.statusCode, 422, "Refunds must not exceed the actual received amount");
    const cancelPaidPlan = await invokeCrm("PATCH", "/api/crm/payment-plans/" + planId, {
      version: 1,
      cancel: true,
      reason: "Попытка отмены оплаченного плана"
    });
    assert.equal(cancelPaidPlan.statusCode, 422, "A plan with active payments cannot be cancelled");
    const refundResponse = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/payments", {
      direction: "agency_to_customer",
      amount: 1000,
      paidAt: paidDay + "T11:00:00.000Z",
      method: "bank",
      reason: "Частичный возврат"
    });
    assert.equal(refundResponse.statusCode, 201);
    const financeAfterRefund = await invokeCrm("GET", "/api/crm/deals/" + financeDealId + "/finance");
    assert.equal(financeAfterRefund.payload.customer.netPaid, 3000);
    assert.equal(financeAfterRefund.payload.customer.balance, 7000);
    const blockedVoid = await invokeCrm("POST", "/api/crm/payments/" + paymentResponse.payload.id + "/void", {
      reason: "Нельзя отменить источник действующего возврата"
    });
    assert.equal(
      blockedVoid.statusCode,
      422,
      "A source payment cannot be voided while active refunds exceed the remaining source amount"
    );
    const voidRefund = await invokeCrm("POST", "/api/crm/payments/" + refundResponse.payload.id + "/void", {
      reason: "Возврат внесён ошибочно"
    });
    assert.equal(voidRefund.statusCode, 200);
    const voidPayment = await invokeCrm("POST", "/api/crm/payments/" + paymentResponse.payload.id + "/void", {
      reason: "Ошибка при внесении платежа"
    });
    assert.equal(voidPayment.statusCode, 200);
    const financeAfterVoid = await invokeCrm("GET", "/api/crm/deals/" + financeDealId + "/finance");
    assert.equal(financeAfterVoid.payload.plans[0].status, "expected");
    assert.equal(financeAfterVoid.payload.plans[0].paid, 0);
    assert.equal(financeAfterVoid.payload.customer.netPaid, 0);
    const updatedPlan = await invokeCrm("PATCH", "/api/crm/payment-plans/" + planId, {
      version: 1,
      amount: 12000,
      dueAt: dayAt(20) + "T12:00:00.000Z",
      comment: "Изменённый план"
    });
    assert.equal(updatedPlan.statusCode, 200);
    await bootstrap.query(
      "UPDATE crm_deals SET stage='awaiting_departure',sale_amount=10000,version=1 WHERE id=$1 AND organization_id=$2",
      [financeDealId, crmOrg]
    );
    const saleIncrease = await invokeCrm("PATCH", "/api/crm/deals/" + financeDealId, {
      version: 1,
      saleAmount: 12000
    });
    assert.equal(saleIncrease.statusCode, 200);
    assert.equal(
      saleIncrease.payload.stage,
      "booking",
      "Increasing sale amount with no remaining customer payments must return awaiting-departure deal to booking"
    );
    const financeEvents = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM crm_events WHERE deal_id=$1 AND type IN ('payment_plan_created','payment_recorded','payment_voided','payment_plan_updated')",
      [financeDealId]
    );
    assert.equal(financeEvents.rows[0].count, 6, "Financial operations must be recorded in the CRM event history");

    // Automatic customer stage progression: booking -> payment -> awaiting departure, and rollback after a void.
    const autoStageDeal = await invokeCrm("POST", "/api/crm/deals", { clientId: crmClient, destination: "Автоэтапы" });
    assert.equal(autoStageDeal.statusCode, 201);
    const autoStageDealId = autoStageDeal.payload.id;
    await bootstrap.query(
      "UPDATE crm_deals SET stage='booking',sale_amount=10000,date_from=CURRENT_DATE+30,date_to=CURRENT_DATE+39 WHERE id=$1 AND organization_id=$2",
      [autoStageDealId, crmOrg]
    );
    const firstCustomerPayment = await invokeCrm("POST", "/api/crm/deals/" + autoStageDealId + "/payments", {
      direction: "customer_to_agency",
      amount: 4000,
      paidAt: paidDay + "T10:00:00.000Z",
      method: "card"
    });
    assert.equal(firstCustomerPayment.statusCode, 201);
    assert.equal(
      firstCustomerPayment.payload.stage,
      "payment",
      "The first customer payment must move a booked deal to payment"
    );
    const finalCustomerPayment = await invokeCrm("POST", "/api/crm/deals/" + autoStageDealId + "/payments", {
      direction: "customer_to_agency",
      amount: 6000,
      paidAt: paidDay + "T11:00:00.000Z",
      method: "card"
    });
    assert.equal(finalCustomerPayment.statusCode, 201);
    assert.equal(
      finalCustomerPayment.payload.stage,
      "awaiting_departure",
      "Full customer payment must move the deal to awaiting departure"
    );
    const voidAfterFullPayment = await invokeCrm(
      "POST",
      "/api/crm/payments/" + finalCustomerPayment.payload.id + "/void",
      {
        reason: "Платёж внесён ошибочно"
      }
    );
    assert.equal(voidAfterFullPayment.statusCode, 200);
    assert.equal(
      voidAfterFullPayment.payload.stage,
      "payment",
      "Voiding a payment after awaiting departure must return the deal to payment"
    );
    const autoStageRow = await bootstrap.query("SELECT stage FROM crm_deals WHERE id=$1", [autoStageDealId]);
    assert.equal(autoStageRow.rows[0].stage, "payment");

    const fullAtOnceDeal = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      destination: "Полная оплата сразу"
    });
    await bootstrap.query(
      "UPDATE crm_deals SET stage='booking',sale_amount=5000,date_from=CURRENT_DATE+60,date_to=CURRENT_DATE+64 WHERE id=$1 AND organization_id=$2",
      [fullAtOnceDeal.payload.id, crmOrg]
    );
    const fullAtOncePayment = await invokeCrm("POST", "/api/crm/deals/" + fullAtOnceDeal.payload.id + "/payments", {
      direction: "customer_to_agency",
      amount: 5000,
      paidAt: paidDay + "T12:00:00.000Z",
      method: "cash"
    });
    assert.equal(
      fullAtOncePayment.payload.stage,
      "awaiting_departure",
      "A single full payment on a booked deal must go straight to awaiting departure"
    );

    // A tour without a flight skips «Ожидает вылета»: full payment completes it, a void reopens it.
    const noFlightDeal = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      destination: "Санаторий без перелёта"
    });
    const noFlightDealId = noFlightDeal.payload.id;
    await bootstrap.query(
      "UPDATE crm_deals SET stage='booking',sale_amount=8000,date_from=CURRENT_DATE+90,date_to=CURRENT_DATE+99 WHERE id=$1 AND organization_id=$2",
      [noFlightDealId, crmOrg]
    );
    await bootstrap.query("INSERT INTO crm_deal_tour(id,organization_id,deal_id,snapshot) VALUES($1,$2,$3,$4::jsonb)", [
      "ci-crm-noflight-tour-" + process.pid,
      crmOrg,
      noFlightDealId,
      JSON.stringify({ hotel: "Санаторий", noFlight: true })
    ]);
    const noFlightFirst = await invokeCrm("POST", "/api/crm/deals/" + noFlightDealId + "/payments", {
      direction: "customer_to_agency",
      amount: 3000,
      paidAt: paidDay + "T10:00:00.000Z",
      method: "card"
    });
    assert.equal(noFlightFirst.payload.stage, "payment");
    const noFlightRow = await bootstrap.query("SELECT version FROM crm_deals WHERE id=$1", [noFlightDealId]);
    const noFlightAwaiting = await invokeCrm("POST", "/api/crm/deals/" + noFlightDealId + "/stage", {
      stage: "awaiting_departure",
      version: noFlightRow.rows[0].version
    });
    assert.equal(noFlightAwaiting.statusCode, 422, "A tour without a flight must not enter awaiting departure");
    assert.equal(noFlightAwaiting.payload.code, "TOUR_WITHOUT_FLIGHT");
    const noFlightFinal = await invokeCrm("POST", "/api/crm/deals/" + noFlightDealId + "/payments", {
      direction: "customer_to_agency",
      amount: 5000,
      paidAt: paidDay + "T11:00:00.000Z",
      method: "card"
    });
    assert.equal(noFlightFinal.payload.stage, "completed", "Full payment must complete a tour without a flight");
    const noFlightDetail = await invokeCrm("GET", "/api/crm/deals/" + noFlightDealId);
    assert.equal(noFlightDetail.payload.hasFlight, false);
    const noFlightVoid = await invokeCrm("POST", "/api/crm/payments/" + noFlightFinal.payload.id + "/void", {
      reason: "Ошибочный платёж"
    });
    assert.equal(
      noFlightVoid.payload.stage,
      "payment",
      "Voiding a payment must reopen a completed tour without a flight before the trip ends"
    );

    // Overdue plans and overpayment are computed from actual payments linked to the plan.
    const overduePlan = await invokeCrm("POST", "/api/crm/deals/" + autoStageDealId + "/payment-plans", {
      direction: "customer_to_agency",
      amount: 6000,
      dueAt: dayAt(-7) + "T12:00:00.000Z"
    });
    assert.equal(overduePlan.statusCode, 201);
    const overdueFinance = await invokeCrm("GET", "/api/crm/deals/" + autoStageDealId + "/finance");
    assert.equal(
      overdueFinance.payload.customer.overdue,
      true,
      "An unpaid customer plan past its due date must be overdue"
    );
    const overduePlanRow = overdueFinance.payload.plans.find((plan) => plan.id === overduePlan.payload.id);
    assert.equal(overduePlanRow.overpayment, 0, "Overpayment must be a number, not NaN");
    await invokeCrm("POST", "/api/crm/deals/" + autoStageDealId + "/payments", {
      direction: "customer_to_agency",
      planId: overduePlan.payload.id,
      amount: 6500,
      paidAt: paidDay + "T13:00:00.000Z",
      method: "card"
    });
    const paidOverdueFinance = await invokeCrm("GET", "/api/crm/deals/" + autoStageDealId + "/finance");
    assert.equal(paidOverdueFinance.payload.customer.overdue, false, "A paid plan must not stay overdue");
    assert.equal(paidOverdueFinance.payload.plans.find((plan) => plan.id === overduePlan.payload.id).overpayment, 500);

    // A successful collection email moves a new lead to "collection sent" and links the collection.
    const { recordCollectionSent } = require("../crm/collection-sent");
    const emailDeal = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      destination: "Отправка подборки"
    });
    await bootstrap.query("UPDATE crm_deals SET updated_at=NOW()+INTERVAL '1 day' WHERE id=$1", [emailDeal.payload.id]);
    const emailShareId = "ci-crm-email-share-" + process.pid;
    await bootstrap.query(
      "INSERT INTO analytics_shares(id,organization_id,client_id,payload) VALUES($1,$2,$3,'{}'::jsonb)",
      [emailShareId, crmOrg, crmClient]
    );
    const emailResult = await recordCollectionSent(bootstrap, {
      organizationId: crmOrg,
      clientId: crmClient,
      shareId: emailShareId,
      collectionId: null,
      title: "Тестовая подборка",
      actorId: crmUser,
      recipient: "client@example.test"
    });
    assert.equal(emailResult.dealId, emailDeal.payload.id);
    assert.equal(emailResult.stageChanged, true);
    const emailDealRow = await bootstrap.query("SELECT stage,version FROM crm_deals WHERE id=$1", [
      emailDeal.payload.id
    ]);
    assert.equal(
      emailDealRow.rows[0].stage,
      "collection_sent",
      "Emailing a collection must move a new lead to collection sent"
    );
    const emailLink = await bootstrap.query(
      "SELECT channel FROM crm_deal_collections WHERE deal_id=$1 AND share_id=$2",
      [emailDeal.payload.id, emailShareId]
    );
    assert.equal(emailLink.rows[0].channel, "email");
    const repeatEmail = await recordCollectionSent(bootstrap, {
      organizationId: crmOrg,
      clientId: crmClient,
      shareId: emailShareId,
      collectionId: null,
      title: "Тестовая подборка",
      actorId: crmUser,
      recipient: "client@example.test"
    });
    assert.equal(repeatEmail.stageChanged, false, "A repeated email must not change the stage again");

    // Sending a collection to a client without an open deal creates a new lead with the collection linked.
    const freshClient = "ci-crm-fresh-client-" + process.pid;
    await bootstrap.query(
      'INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,\'{"name":"Новый клиент"}\'::jsonb)',
      [freshClient, crmOrg]
    );
    const linkShareId = "ci-crm-link-share-" + process.pid;
    await bootstrap.query(
      "INSERT INTO analytics_shares(id,organization_id,client_id,payload) VALUES($1,$2,$3,'{}'::jsonb)",
      [linkShareId, crmOrg, freshClient]
    );
    const createdBySend = await recordCollectionSent(bootstrap, {
      organizationId: crmOrg,
      clientId: freshClient,
      shareId: linkShareId,
      collectionId: null,
      title: "Подборка в Telegram",
      actorId: crmUser,
      channel: "telegram",
      managerId: "not-a-manager"
    });
    assert.equal(createdBySend.created, true, "A sent collection must create a deal when the client has none open");
    const createdDealRow = await bootstrap.query(
      "SELECT stage,manager_id,destination,source FROM crm_deals WHERE id=$1",
      [createdBySend.dealId]
    );
    assert.equal(
      createdDealRow.rows[0].stage,
      "collection_sent",
      "A deal created by a send is already at collection sent"
    );
    assert.equal(createdDealRow.rows[0].manager_id, null, "An unknown manager is not assigned");
    assert.equal(createdDealRow.rows[0].source, "collection");
    const createdLink = await bootstrap.query(
      "SELECT channel FROM crm_deal_collections WHERE deal_id=$1 AND share_id=$2",
      [createdBySend.dealId, linkShareId]
    );
    assert.equal(createdLink.rows[0].channel, "telegram", "The sent collection is linked to the new deal");

    // Saving a collection with a client starts a deal right away; saving again or sending reuses it.
    const { recordCollectionSaved } = require("../crm/collection-sent");
    const savedClient = "ci-crm-saved-client-" + process.pid;
    await bootstrap.query(
      'INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,\'{"name":"Клиент из расширения"}\'::jsonb)',
      [savedClient, crmOrg]
    );
    const savedCollection = "ci-crm-saved-collection-" + process.pid;
    await bootstrap.query(
      "INSERT INTO collections(id,organization_id,owner_id,client_id,created_at,payload) VALUES($1,$2,$3,$4,NOW(),'{}'::jsonb)",
      [savedCollection, crmOrg, crmUser, savedClient]
    );
    const firstSave = await recordCollectionSaved(bootstrap, {
      organizationId: crmOrg,
      clientId: savedClient,
      collectionId: savedCollection,
      title: "Крым летом",
      actorId: crmUser
    });
    assert.equal(firstSave.created, true, "Saving a collection for a client without an open deal creates one");
    const savedDealRow = await bootstrap.query("SELECT stage,source,destination FROM crm_deals WHERE id=$1", [
      firstSave.dealId
    ]);
    assert.equal(savedDealRow.rows[0].stage, "new_lead", "A deal created on save starts as a new lead");
    assert.equal(savedDealRow.rows[0].source, "collection");
    const secondSave = await recordCollectionSaved(bootstrap, {
      organizationId: crmOrg,
      clientId: savedClient,
      collectionId: savedCollection,
      title: "Крым летом 2027",
      actorId: crmUser
    });
    assert.equal(secondSave.dealId, firstSave.dealId, "Saving again keeps the same deal");
    assert.equal(secondSave.created, false);
    assert.equal(secondSave.attached, false, "Saving again does not add a second link");
    const savedLinks = await bootstrap.query(
      "SELECT share_id,sent_at,title_snapshot FROM crm_deal_collections WHERE deal_id=$1",
      [firstSave.dealId]
    );
    assert.equal(savedLinks.rowCount, 1);
    assert.equal(savedLinks.rows[0].share_id, null, "An unsent collection is linked without a share");
    assert.equal(savedLinks.rows[0].title_snapshot, "Крым летом 2027");
    const otherCollection = "ci-crm-saved-collection-2-" + process.pid;
    await bootstrap.query(
      "INSERT INTO collections(id,organization_id,owner_id,client_id,created_at,payload) VALUES($1,$2,$3,$4,NOW(),'{}'::jsonb)",
      [otherCollection, crmOrg, crmUser, savedClient]
    );
    const otherSave = await recordCollectionSaved(bootstrap, {
      organizationId: crmOrg,
      clientId: savedClient,
      collectionId: otherCollection,
      title: "Сочи",
      actorId: crmUser
    });
    assert.equal(otherSave.dealId, firstSave.dealId, "A second collection joins the open deal of the client");
    assert.equal(otherSave.attached, true);
    const stageWithLinkedCollection = await invokeCrm("POST", "/api/crm/deals/" + firstSave.dealId + "/stage", {
      stage: "collection_sent",
      version: 1
    });
    assert.equal(stageWithLinkedCollection.statusCode, 200, "A linked collection replaces the channel prompt");
    await bootstrap.query("UPDATE crm_deals SET stage='new_lead' WHERE id=$1", [firstSave.dealId]);
    const savedShareId = "ci-crm-saved-share-" + process.pid;
    await bootstrap.query(
      "INSERT INTO analytics_shares(id,organization_id,client_id,payload) VALUES($1,$2,$3,'{}'::jsonb)",
      [savedShareId, crmOrg, savedClient]
    );
    const sentSaved = await recordCollectionSent(bootstrap, {
      organizationId: crmOrg,
      clientId: savedClient,
      shareId: savedShareId,
      collectionId: savedCollection,
      title: "Крым летом 2027",
      actorId: crmUser,
      channel: "whatsapp"
    });
    assert.equal(sentSaved.dealId, firstSave.dealId);
    assert.equal(sentSaved.stageChanged, true, "Sending the saved collection moves the deal to collection sent");
    const sentLinks = await bootstrap.query(
      "SELECT share_id,channel FROM crm_deal_collections WHERE deal_id=$1 AND collection_id=$2",
      [firstSave.dealId, savedCollection]
    );
    assert.equal(sentLinks.rowCount, 1, "Sending fills the saved link instead of adding one");
    assert.equal(sentLinks.rows[0].share_id, savedShareId);
    assert.equal(sentLinks.rows[0].channel, "whatsapp");

    const operatorPlan = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/payment-plans", {
      direction: "agency_to_operator",
      amount: 3000,
      dueAt: dayAt(18) + "T12:00:00.000Z"
    });
    assert.equal(operatorPlan.statusCode, 201);
    const operatorPayment = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/payments", {
      direction: "agency_to_operator",
      planId: operatorPlan.payload.id,
      amount: 1000,
      paidAt: paidDay + "T12:00:00.000Z",
      method: "bank"
    });
    assert.equal(operatorPayment.statusCode, 201);
    assert.equal(operatorPayment.payload.stage, "booking", "Operator payments must not change the deal stage");
    const operatorFinance = await invokeCrm("GET", "/api/crm/deals/" + financeDealId + "/finance");
    assert.equal(operatorFinance.payload.operator.balance, 2000);
    assert.equal(operatorFinance.payload.commission.expected, 9000);
    assert.equal(operatorFinance.payload.operatorSettlement.closed, false);
    const closeWithoutConfirm = await invokeCrm(
      "POST",
      "/api/crm/deals/" + financeDealId + "/operator-settlement/close",
      {
        finalAmount: 2500
      }
    );
    assert.equal(closeWithoutConfirm.statusCode, 422, "Operator settlement closure requires explicit confirmation");
    const closedSettlement = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/operator-settlement/close", {
      finalAmount: 2500,
      confirm: true,
      comment: "Итог по акту оператора"
    });
    assert.equal(closedSettlement.statusCode, 200);
    const closedFinance = await invokeCrm("GET", "/api/crm/deals/" + financeDealId + "/finance");
    assert.equal(closedFinance.payload.operatorSettlement.closed, true);
    assert.equal(closedFinance.payload.operatorSettlement.finalAmount, 2500);
    assert.equal(closedFinance.payload.commission.actual, 9500);
    assert.equal(closedFinance.payload.commission.actualConfirmed, true);
    const operatorPaymentWithoutReopenReason = await invokeCrm(
      "POST",
      "/api/crm/deals/" + financeDealId + "/payments",
      {
        direction: "agency_to_operator",
        planId: operatorPlan.payload.id,
        amount: 1000,
        paidAt: paidDay + "T13:00:00.000Z",
        method: "bank"
      }
    );
    assert.equal(
      operatorPaymentWithoutReopenReason.statusCode,
      422,
      "Operator payment after settlement closure requires a reopen reason"
    );
    const operatorPaymentAfterClose = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/payments", {
      direction: "agency_to_operator",
      planId: operatorPlan.payload.id,
      amount: 1000,
      paidAt: paidDay + "T13:00:00.000Z",
      method: "bank",
      settlementReopenReason: "Доплата по уточнённому счёту оператора"
    });
    assert.equal(operatorPaymentAfterClose.statusCode, 201);
    const reopenedFinance = await invokeCrm("GET", "/api/crm/deals/" + financeDealId + "/finance");
    assert.equal(reopenedFinance.payload.operatorSettlement.closed, false);
    assert.equal(reopenedFinance.payload.commission.actual, null);
    assert.equal(reopenedFinance.payload.commission.actualConfirmed, false);
    const settlementEvents = await bootstrap.query(
      "SELECT id,type,payload,created_at FROM crm_events WHERE deal_id=$1 AND type IN ('operator_settlement_closed','operator_settlement_reopened') ORDER BY created_at,id",
      [financeDealId]
    );
    assert.deepEqual(
      settlementEvents.rows.map((row) => row.type),
      ["operator_settlement_closed", "operator_settlement_reopened"]
    );
    assert.equal(settlementEvents.rows[0].payload.calculationVersion, closedSettlement.payload.version);
    assert.equal(settlementEvents.rows[1].payload.previousClose.amount, 2500);
    assert.equal(settlementEvents.rows[1].payload.previousCloseEventId, settlementEvents.rows[0].id);
    assert.equal(settlementEvents.rows[1].payload.reopenedBy, crmUser);
    assert.ok(settlementEvents.rows[1].created_at instanceof Date || settlementEvents.rows[1].created_at);
    const closeAgain = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/operator-settlement/close", {
      finalAmount: 2600,
      confirm: true
    });
    assert.equal(closeAgain.statusCode, 200);
    const manualReopen = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/operator-settlement/reopen", {
      reason: "Проверка итогового акта"
    });
    assert.equal(manualReopen.statusCode, 200);
    const fullSettlementHistory = await bootstrap.query(
      "SELECT id,type,payload,created_at FROM crm_events WHERE deal_id=$1 AND type IN ('operator_settlement_closed','operator_settlement_reopened') ORDER BY created_at,id",
      [financeDealId]
    );
    assert.deepEqual(
      fullSettlementHistory.rows.map((row) => row.type),
      [
        "operator_settlement_closed",
        "operator_settlement_reopened",
        "operator_settlement_closed",
        "operator_settlement_reopened"
      ]
    );
    assert.equal(fullSettlementHistory.rows[3].payload.previousCloseEventId, fullSettlementHistory.rows[2].id);
    assert.equal(fullSettlementHistory.rows[3].payload.previousClose.amount, 2600);
    assert.equal(fullSettlementHistory.rows[3].payload.reopenedBy, crmUser);
    assert.ok(fullSettlementHistory.rows[3].created_at);
    const closeBeforeOperatorRefund = await invokeCrm(
      "POST",
      "/api/crm/deals/" + financeDealId + "/operator-settlement/close",
      {
        finalAmount: 2550,
        confirm: true
      }
    );
    assert.equal(closeBeforeOperatorRefund.statusCode, 200);
    const operatorRefundAfterClose = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/payments", {
      direction: "operator_to_agency",
      amount: 500,
      paidAt: paidDay + "T14:00:00.000Z",
      method: "bank",
      reason: "Возврат части оплаты оператором"
    });
    assert.equal(operatorRefundAfterClose.statusCode, 201);
    const reopenedAfterOperatorRefund = await invokeCrm("GET", "/api/crm/deals/" + financeDealId + "/finance");
    assert.equal(reopenedAfterOperatorRefund.payload.operatorSettlement.closed, false);
    assert.equal(reopenedAfterOperatorRefund.payload.commission.actual, null);
    const refundReopenEvent = await bootstrap.query(
      "SELECT payload FROM crm_events WHERE deal_id=$1 AND type='operator_settlement_reopened' ORDER BY created_at DESC LIMIT 1",
      [financeDealId]
    );
    assert.equal(refundReopenEvent.rows[0].payload.action, "operator_refund_recorded");
    assert.equal(refundReopenEvent.rows[0].payload.reason, "Возврат части оплаты оператором");
    const closeBeforeRetentionChange = await invokeCrm(
      "POST",
      "/api/crm/deals/" + financeDealId + "/operator-settlement/close",
      {
        finalAmount: 2500,
        confirm: true
      }
    );
    assert.equal(closeBeforeRetentionChange.statusCode, 200);
    const dealBeforeRetentionChange = await invokeCrm("GET", "/api/crm/deals/" + financeDealId);
    const retentionChangeWithoutReason = await invokeCrm("PATCH", "/api/crm/deals/" + financeDealId, {
      version: dealBeforeRetentionChange.payload.version,
      retentionAmount: 6000
    });
    assert.equal(retentionChangeWithoutReason.statusCode, 422);
    const retentionChange = await invokeCrm("PATCH", "/api/crm/deals/" + financeDealId, {
      version: dealBeforeRetentionChange.payload.version,
      retentionAmount: 6000,
      settlementReopenReason: "Уточнена сумма удержания при отказе"
    });
    assert.equal(retentionChange.statusCode, 200);
    const financeAfterRetentionChange = await invokeCrm("GET", "/api/crm/deals/" + financeDealId + "/finance");
    assert.equal(financeAfterRetentionChange.payload.operatorSettlement.closed, false);
    assert.equal(financeAfterRetentionChange.payload.commission.actual, null);

    await processInboxItem(store.pool, { id: crmInboxId, organization_id: crmOrg, attempts: 1 });
    const processedInbox = await bootstrap.query("SELECT status,processed_at FROM crm_inbox WHERE id=$1", [crmInboxId]);
    assert.equal(processedInbox.rows[0].status, "processed", "Inbox worker must mark a successfully processed request");
    assert.ok(processedInbox.rows[0].processed_at, "Inbox worker must record processing time");
    const inboxDeals = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM crm_deals WHERE organization_id=$1 AND source='website_request'",
      [crmOrg]
    );
    assert.equal(inboxDeals.rows[0].count, 1, "A public request must create one CRM deal");
    const inboxTasks = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM crm_tasks WHERE organization_id=$1 AND source='inbox'",
      [crmOrg]
    );
    assert.equal(inboxTasks.rows[0].count, 1, "A public request must create one contact task");
    await processInboxItem(store.pool, { id: crmInboxId, organization_id: crmOrg, attempts: 2 });
    const inboxDealsAfterRepeat = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM crm_deals WHERE organization_id=$1 AND source='website_request'",
      [crmOrg]
    );
    assert.equal(
      inboxDealsAfterRepeat.rows[0].count,
      1,
      "Reprocessing a completed inbox item must not create duplicate deals"
    );
    const inboxDealDate = await bootstrap.query(
      "SELECT date_from::text AS date_from,date_to::text AS date_to,sale_amount FROM crm_deals WHERE organization_id=$1 AND source='website_request'",
      [crmOrg]
    );
    assert.equal(inboxDealDate.rows[0].date_from, "2027-01-10", "The offer start date becomes the deal departure date");
    assert.equal(inboxDealDate.rows[0].date_to, "2027-01-17", "Start date plus nights becomes the return date");
    assert.equal(
      Number(inboxDealDate.rows[0].sale_amount),
      24500000,
      "The chosen offer price becomes the sale amount in kopecks"
    );
    const requestNotices = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM organization_notifications WHERE organization_id=$1 AND notification_type='crm_booking_request'",
      [crmOrg]
    );
    assert.equal(requestNotices.rows[0].count, 1, "A booking request must notify the organization");
    const repeatInboxId = "ci-crm-inbox-repeat-" + process.pid;
    await bootstrap.query(
      "INSERT INTO crm_inbox(id,organization_id,request_id,dedupe_key,payload,status,next_attempt_at) VALUES($1,$2,$3,$4,$5::jsonb,'processing',NOW())",
      [
        repeatInboxId,
        crmOrg,
        "ci-request-repeat-" + process.pid,
        "ci-dedupe-inbox-repeat-" + process.pid,
        JSON.stringify({
          client: { name: "Inbox client", phone: "8 900 000-00-01" },
          offer: { hotel: "Second hotel", price: "300 000 ₽" }
        })
      ]
    );
    await processInboxItem(store.pool, { id: repeatInboxId, organization_id: crmOrg, attempts: 1 });
    const dealsAfterSecondRequest = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM crm_deals WHERE organization_id=$1 AND source='website_request'",
      [crmOrg]
    );
    assert.equal(
      dealsAfterSecondRequest.rows[0].count,
      1,
      "A request from a client with an open deal must not create a second deal"
    );
    const repeatTask = await bootstrap.query("SELECT text FROM crm_tasks WHERE organization_id=$1 AND dedupe_key=$2", [
      crmOrg,
      "inbox-repeat:ci-dedupe-inbox-repeat-" + process.pid
    ]);
    assert.match(repeatTask.rows[0].text, /Second hotel/, "A repeated request sets the next step on the open deal");
    const saleAfterRepeat = await bootstrap.query(
      "SELECT sale_amount FROM crm_deals WHERE organization_id=$1 AND source='website_request'",
      [crmOrg]
    );
    assert.equal(
      Number(saleAfterRepeat.rows[0].sale_amount),
      30000000,
      "Before booking, the variant the client chose becomes the sale amount"
    );
    const tourAfterRepeat = await bootstrap.query(
      "SELECT t.snapshot->>'hotel' AS hotel FROM crm_deal_tour t JOIN crm_deals d ON d.id=t.deal_id WHERE d.organization_id=$1 AND d.source='website_request'",
      [crmOrg]
    );
    assert.equal(tourAfterRepeat.rows[0].hotel, "Second hotel", "The chosen variant replaces the deal tour");
    const noticesAfterRepeat = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM organization_notifications WHERE organization_id=$1 AND notification_type='crm_booking_request'",
      [crmOrg]
    );
    assert.equal(noticesAfterRepeat.rows[0].count, 2, "A repeated request must also notify the organization");

    // A booking from a collection made for a client with an open deal goes to that deal,
    // even when the contacts typed in the form match nobody.
    const anchorClient = "ci-crm-anchor-client-" + process.pid,
      anchorDeal = "ci-crm-anchor-deal-" + process.pid;
    await bootstrap.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
      anchorClient,
      crmOrg,
      JSON.stringify({ name: "Дмитрий", phone: "+7 901 111-22-33" })
    ]);
    await bootstrap.query(
      "INSERT INTO crm_deals(id,organization_id,client_id,stage,destination,source,sale_amount) VALUES($1,$2,$3,'discussion','Крым','collection',10000000)",
      [anchorDeal, crmOrg, anchorClient]
    );
    const anchorInboxId = "ci-crm-inbox-anchor-" + process.pid;
    await bootstrap.query(
      "INSERT INTO crm_inbox(id,organization_id,request_id,dedupe_key,payload,status,next_attempt_at) VALUES($1,$2,$3,$4,$5::jsonb,'processing',NOW())",
      [
        anchorInboxId,
        crmOrg,
        "ci-request-anchor-" + process.pid,
        "ci-dedupe-inbox-anchor-" + process.pid,
        JSON.stringify({
          existingClientId: anchorClient,
          offerIndex: 1,
          client: { name: "Дима", phone: "+7 999 777-66-55" },
          offer: { hotel: "Золотой берег", price: "226 400 ₽", dateFrom: "2027-07-07", nights: 10 }
        })
      ]
    );
    await processInboxItem(store.pool, { id: anchorInboxId, organization_id: crmOrg, attempts: 1 });
    const anchorInbox = await bootstrap.query("SELECT status,last_error FROM crm_inbox WHERE id=$1", [anchorInboxId]);
    assert.equal(anchorInbox.rows[0].status, "processed", anchorInbox.rows[0].last_error || "Anchor request processed");
    const anchorDeals = await bootstrap.query(
      "SELECT id,stage,sale_amount FROM crm_deals WHERE organization_id=$1 AND client_id=$2",
      [crmOrg, anchorClient]
    );
    assert.equal(anchorDeals.rowCount, 1, "A booking for the collection's client must not create a second deal");
    assert.equal(anchorDeals.rows[0].stage, "discussion", "The open deal keeps its stage");
    assert.equal(Number(anchorDeals.rows[0].sale_amount), 22640000, "The chosen variant price is copied to the deal");
    const strayClients = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM clients WHERE organization_id=$1 AND payload->>'phone'=$2",
      [crmOrg, "+7 999 777-66-55"]
    );
    assert.equal(strayClients.rows[0].count, 0, "Different contacts in the form must not create a new client");
    const anchorTour = await bootstrap.query("SELECT snapshot->>'hotel' AS hotel FROM crm_deal_tour WHERE deal_id=$1", [
      anchorDeal
    ]);
    assert.equal(anchorTour.rows[0]?.hotel, "Золотой берег", "The chosen variant is copied to the deal tour");
    const anchorEvent = await bootstrap.query(
      "SELECT payload FROM crm_events WHERE deal_id=$1 AND type='request_repeated'",
      [anchorDeal]
    );
    assert.equal(
      anchorEvent.rows[0]?.payload?.contact?.phone,
      "+7 999 777-66-55",
      "The history keeps the contacts from the form"
    );

    const shareClientColumn = await bootstrap.query(
      "SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='analytics_shares' AND column_name='client_id'"
    );
    assert.equal(shareClientColumn.rowCount, 1, "Analytics shares must support a nullable client_id");
    const crmManagerId = "ci-crm-manager-" + process.pid;
    const otherManagerId = "ci-crm-other-manager-" + process.pid;
    await bootstrap.query(
      "INSERT INTO users(id,organization_id,role,payload) VALUES($1,$2,'manager','{}'::jsonb),($3,$2,'manager','{}'::jsonb)",
      [crmManagerId, crmOrg, otherManagerId]
    );
    await bootstrap.query(
      "INSERT INTO crm_settings(id,organization_id,manager_permissions,managers_can_view_all_deals) VALUES($1,$2,$3::jsonb,FALSE)",
      [
        "ci-crm-settings-" + process.pid,
        crmOrg,
        JSON.stringify({
          operator_payments: false,
          refunds: false,
          close_operator_settlement: false,
          manage_inbox: false
        })
      ]
    );
    const managerDeal = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      managerId: crmManagerId,
      destination: "Сделка менеджера"
    });
    const unassignedDeal = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      destination: "Неназначенная сделка"
    });
    const otherManagerDeal = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      managerId: otherManagerId,
      destination: "Чужая сделка"
    });
    assert.equal(managerDeal.statusCode, 201);
    assert.equal(unassignedDeal.statusCode, 201);
    assert.equal(otherManagerDeal.statusCode, 201);
    activeCrmUser = { id: crmManagerId, role: "manager" };
    const managerDeals = await invokeCrm("GET", "/api/crm/deals");
    const managerDealIds = managerDeals.payload.items.map((item) => item.id);
    assert.ok(managerDealIds.includes(managerDeal.payload.id), "Manager must see assigned deals");
    assert.ok(managerDealIds.includes(unassignedDeal.payload.id), "Manager must see unassigned deals");
    assert.ok(
      !managerDealIds.includes(otherManagerDeal.payload.id),
      "Manager must not see another manager's deal by default"
    );
    const search = (q) => invokeCrm("GET", "/api/crm/deals/search?q=" + encodeURIComponent(q));
    assert.deepEqual(
      (await search(otherManagerDeal.payload.id)).payload.items,
      [],
      "Deal search obeys manager visibility"
    );
    assert.equal((await search(managerDeal.payload.id)).payload.items[0].id, managerDeal.payload.id);
    assert.equal((await search(unassignedDeal.payload.id)).payload.items[0].id, unassignedDeal.payload.id);
    await bootstrap.query("UPDATE crm_deals SET sale_amount=9876543 WHERE id=$1", [otherManagerDeal.payload.id]);
    await bootstrap.query("UPDATE crm_settings SET managers_can_view_all_deals=TRUE WHERE organization_id=$1", [
      crmOrg
    ]);
    assert.equal((await search(otherManagerDeal.payload.id)).payload.items[0].id, otherManagerDeal.payload.id);
    const managerOverview = await invokeCrm("GET", "/api/crm/clients/" + crmClient + "/overview");
    assert.equal(managerOverview.payload.customerDebt.restricted, true);
    assert.ok(managerOverview.payload.deals.some((d) => d.id === otherManagerDeal.payload.id));
    assert.ok(
      !managerOverview.payload.customerDebt.deals.some((d) => d.id === otherManagerDeal.payload.id),
      "Deal visibility must never grant access to another manager's finance"
    );
    await bootstrap.query("UPDATE crm_settings SET managers_can_view_all_deals=FALSE WHERE organization_id=$1", [
      crmOrg
    ]);
    await bootstrap.query("UPDATE crm_deals SET sale_amount=NULL WHERE id=$1", [otherManagerDeal.payload.id]);
    const hiddenFinance = await invokeCrm("GET", "/api/crm/deals/" + otherManagerDeal.payload.id + "/finance");
    assert.equal(hiddenFinance.statusCode, 404, "Manager must not access another manager's finance");
    const managerFinance = await invokeCrm("GET", "/api/crm/deals/" + managerDeal.payload.id + "/finance");
    assert.deepEqual(
      managerFinance.payload.paymentPermissions,
      {
        customer_to_agency: true,
        agency_to_operator: false,
        agency_to_customer: false,
        operator_to_agency: false
      },
      "The UI can offer only the manager's permitted payment operations"
    );
    const operatorPaymentDenied = await invokeCrm("POST", "/api/crm/deals/" + managerDeal.payload.id + "/payments", {
      direction: "agency_to_operator",
      amount: 1000,
      paidAt: new Date().toISOString(),
      method: "bank"
    });
    assert.equal(operatorPaymentDenied.statusCode, 403, "Operator payments require explicit manager permission");
    const refundDenied = await invokeCrm("POST", "/api/crm/deals/" + managerDeal.payload.id + "/payments", {
      direction: "agency_to_customer",
      amount: 100,
      paidAt: new Date().toISOString(),
      method: "bank",
      reason: "Тест запрета возврата"
    });
    assert.equal(refundDenied.statusCode, 403, "Refunds require explicit manager permission");
    const inboxDenied = await invokeCrm("GET", "/api/crm/inbox");
    assert.equal(inboxDenied.statusCode, 403, "Inbox review requires explicit manager permission");
    const managerSettingsDenied = await invokeCrm("GET", "/api/crm/settings");
    assert.equal(managerSettingsDenied.statusCode, 403, "Organization CRM settings are admin-only");
    const settlementDenied = await invokeCrm(
      "POST",
      "/api/crm/deals/" + managerDeal.payload.id + "/operator-settlement/close",
      {
        finalAmount: 0,
        confirm: true
      }
    );
    assert.equal(settlementDenied.statusCode, 403, "Operator settlement closure requires explicit manager permission");
    const taskAssignOtherManager = await invokeCrm("POST", "/api/crm/tasks", {
      dealId: managerDeal.payload.id,
      assigneeId: otherManagerId,
      type: "call",
      text: "Запрет назначения другому менеджеру"
    });
    assert.equal(taskAssignOtherManager.statusCode, 403, "Managers may not assign tasks to other managers");
    const unassignedTask = await invokeCrm("POST", "/api/crm/tasks", {
      dealId: unassignedDeal.payload.id,
      type: "call",
      text: "Взять задачу неназначенной сделки"
    });
    assert.equal(unassignedTask.statusCode, 201);
    assert.equal(unassignedTask.payload.assigneeId, crmManagerId);
    const claimedTask = await invokeCrm("PATCH", "/api/crm/tasks/" + unassignedTask.payload.id, {
      version: 1,
      completed: true
    });
    assert.equal(claimedTask.statusCode, 200);
    const claimedDeal = await bootstrap.query("SELECT manager_id FROM crm_deals WHERE id=$1", [
      unassignedDeal.payload.id
    ]);
    assert.equal(
      claimedDeal.rows[0].manager_id,
      crmManagerId,
      "Taking an unassigned deal task must assign the deal to the manager"
    );
    const managerOwnPayment = await invokeCrm("POST", "/api/crm/deals/" + managerDeal.payload.id + "/payments", {
      direction: "customer_to_agency",
      amount: 1000,
      paidAt: new Date().toISOString(),
      method: "card"
    });
    assert.equal(managerOwnPayment.statusCode, 201, "A manager may record a customer payment in their own deal");
    const managerVoidDenied = await invokeCrm("POST", "/api/crm/payments/" + managerOwnPayment.payload.id + "/void", {
      reason: "Попытка отмены менеджером"
    });
    assert.equal(managerVoidDenied.statusCode, 403, "Only an administrator may void payments");
    const managerDealVersion = (
      await bootstrap.query("SELECT version FROM crm_deals WHERE id=$1", [managerDeal.payload.id])
    ).rows[0].version;
    const managerReassignDenied = await invokeCrm("PATCH", "/api/crm/deals/" + managerDeal.payload.id, {
      version: managerDealVersion,
      managerId: otherManagerId
    });
    assert.equal(managerReassignDenied.statusCode, 403, "A manager may not hand their deal to another manager");
    const takeUnassigned = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      destination: "Взять на себя"
    });
    assert.equal(takeUnassigned.statusCode, 201);
    assert.equal(
      takeUnassigned.payload.managerId,
      crmManagerId,
      "Deals created by a manager are assigned to that manager"
    );
    activeCrmUser = { id: crmUser, role: "admin" };
    const adminUnassigned = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      destination: "Неназначенная для взятия"
    });
    activeCrmUser = { id: crmManagerId, role: "manager" };
    const claimDeal = await invokeCrm("PATCH", "/api/crm/deals/" + adminUnassigned.payload.id, {
      version: 1,
      managerId: crmManagerId
    });
    assert.equal(claimDeal.statusCode, 200, "A manager may take an unassigned deal");
    assert.equal(claimDeal.payload.managerId, crmManagerId);
    activeCrmUser = { id: crmUser, role: "admin" };
    const managerTaskForHandover = await bootstrap.query(
      "INSERT INTO crm_tasks(id,organization_id,deal_id,assignee_id,type,text) VALUES($1,$2,$3,$4,'call','Передаётся вместе со сделкой') RETURNING id",
      ["ci-crm-handover-task-" + process.pid, crmOrg, managerDeal.payload.id, crmManagerId]
    );
    const reassignVersion = (
      await bootstrap.query("SELECT version FROM crm_deals WHERE id=$1", [managerDeal.payload.id])
    ).rows[0].version;
    const adminReassign = await invokeCrm("PATCH", "/api/crm/deals/" + managerDeal.payload.id, {
      version: reassignVersion,
      managerId: otherManagerId
    });
    assert.equal(adminReassign.statusCode, 200, "An administrator may change the responsible manager");
    assert.equal(adminReassign.payload.managerId, otherManagerId);
    const handedTask = await bootstrap.query("SELECT assignee_id FROM crm_tasks WHERE id=$1", [
      managerTaskForHandover.rows[0].id
    ]);
    assert.equal(handedTask.rows[0].assignee_id, otherManagerId, "Open tasks of the previous manager follow the deal");
    const managerChangeEvents = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM crm_events WHERE deal_id=$1 AND type='deal_manager_changed'",
      [managerDeal.payload.id]
    );
    assert.equal(managerChangeEvents.rows[0].count, 1, "Manager changes must be audited");
    const adminVoid = await invokeCrm("POST", "/api/crm/payments/" + managerOwnPayment.payload.id + "/void", {
      reason: "Отмена администратором"
    });
    assert.equal(adminVoid.statusCode, 200, "An administrator may void payments");
    activeCrmUser = { id: crmManagerId, role: "manager" };
    activeCrmUser = { id: crmUser, role: "admin" };
    await bootstrap.query(
      "UPDATE users SET payload=jsonb_set(COALESCE(payload,'{}'::jsonb),'{disabled}','true'::jsonb) WHERE id=$1 AND organization_id=$2",
      [otherManagerId, crmOrg]
    );
    const disabledManagerAssignment = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      managerId: otherManagerId
    });
    assert.equal(disabledManagerAssignment.statusCode, 400, "Disabled managers must not receive new CRM deals");

    const tasksList = await invokeCrm("GET", "/api/crm/tasks");
    assert.equal(tasksList.statusCode, 200);
    const listedDealTask = tasksList.payload.items.find((task) => task.deal_id);
    assert.ok(listedDealTask, "Task list includes deal tasks");
    assert.ok(
      typeof listedDealTask.client_name === "string" && listedDealTask.client_name.length > 0,
      "Task list carries the client name for the task row"
    );
    assert.ok("destination" in listedDealTask, "Task list carries the deal destination for the task row");
    const todayResponse = await invokeCrm("GET", "/api/crm/today");
    assert.equal(todayResponse.statusCode, 200);

    // Deal list filters and kanban signals (opens, unopened collections, next task, customer payment due).
    const signalDeal = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      destination: "Сигнальные Мальдивы",
      dateFrom: "2027-03-05",
      dateTo: "2027-03-15",
      source: "website"
    });
    assert.equal(signalDeal.statusCode, 201);
    const signalDealId = signalDeal.payload.id;
    const signalShareId = "ci-crm-signal-share-" + process.pid;
    await bootstrap.query(
      "INSERT INTO analytics_shares(id,organization_id,client_id,payload) VALUES($1,$2,$3,'{}'::jsonb)",
      [signalShareId, crmOrg, crmClient]
    );
    await bootstrap.query(
      "INSERT INTO crm_deal_collections(id,organization_id,deal_id,client_id,share_id,title_snapshot,channel,sent_at) VALUES($1,$2,$3,$4,$5,'Мальдивы','email',NOW()-INTERVAL '3 days')",
      ["ci-crm-signal-link-" + process.pid, crmOrg, signalDealId, crmClient, signalShareId]
    );
    const filteredBefore = await invokeCrm(
      "GET",
      "/api/crm/deals?destination=" + encodeURIComponent("сигнальные") + "&scope=active"
    );
    assert.equal(filteredBefore.statusCode, 200);
    assert.deepEqual(
      filteredBefore.payload.items.map((item) => item.id),
      [signalDealId],
      "Destination filter must be case-insensitive"
    );
    assert.equal(filteredBefore.payload.items[0].signals.shareViews, 0);
    assert.ok(
      filteredBefore.payload.items[0].signals.lastSentAt,
      "Deal list must expose the last collection send time"
    );
    const unopenedToday = await invokeCrm("GET", "/api/crm/today");
    assert.ok(
      unopenedToday.payload.signals.some(
        (signal) => signal.type === "share_not_opened" && signal.deal_id === signalDealId
      ),
      "A collection unopened for 48 hours must appear as a today signal"
    );
    for (let index = 0; index < 3; index += 1) {
      await bootstrap.query(
        "INSERT INTO analytics_events(id,share_id,organization_id,event_type,created_at,payload) VALUES($1,$2,$3,'page_view',NOW()-($4||' hours')::interval,'{}'::jsonb)",
        ["ci-crm-signal-view-" + process.pid + "-" + index, signalShareId, crmOrg, String(index + 1)]
      );
    }
    await bootstrap.query(
      "INSERT INTO analytics_events(id,share_id,organization_id,event_type,created_at,payload) VALUES($1,$2,$3,'page_view',NOW(),$4::jsonb)",
      ["ci-crm-signal-staff-view-" + process.pid, signalShareId, crmOrg, JSON.stringify({ viewerUserId: crmUser })]
    );
    const tasksBeforeSignal = await invokeCrm("POST", "/api/crm/tasks", {
      dealId: signalDealId,
      type: "call",
      text: "Позвонить по Мальдивам",
      dueAt: new Date(Date.now() + 86400000).toISOString()
    });
    assert.equal(tasksBeforeSignal.statusCode, 201);
    const filteredAfter = await invokeCrm(
      "GET",
      "/api/crm/deals?departureFrom=2027-03-01&departureTo=2027-03-31&source=website"
    );
    const signalItem = filteredAfter.payload.items.find((item) => item.id === signalDealId);
    assert.ok(signalItem, "Departure and source filters must keep matching deals");
    assert.equal(signalItem.signals.shareViews, 3, "Staff views must not count as client opens");
    assert.equal(signalItem.signals.shareViews24h, 3);
    assert.equal(signalItem.signals.nextTask.text, "Позвонить по Мальдивам");
    const outsideRange = await invokeCrm("GET", "/api/crm/deals?departureFrom=2027-04-01");
    assert.ok(
      !outsideRange.payload.items.some((item) => item.id === signalDealId),
      "Departure filter must exclude earlier departures"
    );
    const otherSource = await invokeCrm("GET", "/api/crm/deals?source=instagram");
    assert.ok(!otherSource.payload.items.some((item) => item.id === signalDealId));
    const unassigned = await invokeCrm("GET", "/api/crm/deals?manager=none");
    assert.ok(
      unassigned.payload.items.every((item) => !item.managerId),
      "manager=none must return only unassigned deals"
    );
    const badDepartureFilter = await invokeCrm("GET", "/api/crm/deals?departureFrom=03.05.2027");
    assert.equal(badDepartureFilter.statusCode, 400);
    const openedToday = await invokeCrm("GET", "/api/crm/today");
    const manyOpens = openedToday.payload.signals.find(
      (signal) => signal.type === "share_many_opens" && signal.deal_id === signalDealId
    );
    assert.ok(manyOpens, "Three client opens within 24 hours must appear as a today signal");
    assert.ok(
      !openedToday.payload.signals.some(
        (signal) => signal.type === "share_not_opened" && signal.deal_id === signalDealId
      )
    );
    const signalTask = openedToday.payload.tasks.find((task) => task.deal_id === signalDealId);
    assert.equal(signalTask && signalTask.destination, "Сигнальные Мальдивы", "Today tasks must carry deal context");

    // Client card overview: purchases count only booked and later deals, collections carry client reaction.
    await bootstrap.query("UPDATE crm_deals SET stage='completed',sale_amount=30000 WHERE id=$1", [signalDealId]);
    const overview = await invokeCrm("GET", "/api/crm/clients/" + crmClient + "/overview");
    assert.equal(overview.statusCode, 200);
    const purchasedDeals = (
      await bootstrap.query(
        "SELECT COUNT(*)::int AS n,COALESCE(SUM(sale_amount),0)::bigint AS total FROM crm_deals WHERE organization_id=$1 AND client_id=$2 AND stage IN ('booking','payment','awaiting_departure','completed')",
        [crmOrg, crmClient]
      )
    ).rows[0];
    assert.equal(overview.payload.stats.purchases, purchasedDeals.n);
    assert.equal(overview.payload.stats.total, Number(purchasedDeals.total));
    assert.equal(overview.payload.stats.averageCheck, Math.round(Number(purchasedDeals.total) / purchasedDeals.n));
    assert.ok(overview.payload.deals.some((item) => item.id === signalDealId && item.stage === "completed"));
    const signalCollection = overview.payload.collections.find((item) => item.shareId === signalShareId);
    assert.equal(signalCollection.views, 3, "Client card must count only client opens");
    assert.equal(
      signalCollection.ledToPurchase,
      true,
      "A collection linked to a purchased deal must be marked as leading to purchase"
    );
    // Isolated client: future confirmed trip, unconfirmed nearer request, cancelled trip,
    // a refund, voided payment, and independent debt sums (no netting against overpayment).
    const uxClient = "ci-ux-client-" + process.pid;
    const foreignClient = "ci-ux-foreign-" + process.pid;
    const uxTrip = "ux-trip-" + process.pid;
    const uxEarlier = "ux-earlier-" + process.pid;
    const uxRefused = "ux-refused-" + process.pid;
    const uxPaid = "ux-paid-" + process.pid;
    const uxForeignDeal = "ux-foreign-deal-" + process.pid;
    await bootstrap.query(
      "INSERT INTO clients(id,organization_id,payload) VALUES ($1,$2,$3::jsonb),($4,$5,$3::jsonb)",
      [
        uxClient,
        crmOrg,
        JSON.stringify({ name: "Ёлкина UX", phone: "+7 900 000 12 34", email: "ux@example.test" }),
        foreignClient,
        otherCrmOrg
      ]
    );
    await bootstrap.query(
      `INSERT INTO crm_deals(id,organization_id,client_id,stage,destination,date_from,date_to,sale_amount,booking_number) VALUES
        ($1,$2,$3,'payment','Демонстрационное направление',CURRENT_DATE+5,CURRENT_DATE+12,14500025,'UX-BR-42'),
        ($4,$2,$3,'new_lead','Запрос без брони',CURRENT_DATE+1,CURRENT_DATE+2,NULL,NULL),
        ($5,$2,$3,'refused','Отказ',CURRENT_DATE+2,CURRENT_DATE+3,9000000,NULL),
        ($6,$2,$3,'completed','Без перелёта',CURRENT_DATE+8,CURRENT_DATE+10,10000,NULL),
        ($7,$8,$9,'payment','Демонстрационное направление',CURRENT_DATE+1,CURRENT_DATE+2,88888888,'UX-BR-42')`,
      [uxTrip, crmOrg, uxClient, uxEarlier, uxRefused, uxPaid, uxForeignDeal, otherCrmOrg, foreignClient]
    );
    await bootstrap.query("INSERT INTO crm_deal_tour(id,deal_id,organization_id,snapshot) VALUES($1,$2,$3,$4::jsonb)", [
      uxTrip + "-tour",
      uxTrip,
      crmOrg,
      JSON.stringify({ hotel: "Отель Лазурь UX" })
    ]);
    await bootstrap.query(
      `INSERT INTO crm_payments(id,organization_id,deal_id,direction,amount,paid_at) VALUES
        ($1,$2,$3,'customer_to_agency',10000000,NOW()),
        ($4,$2,$3,'agency_to_customer',100,NOW()),
        ($5,$2,$6,'customer_to_agency',20000,NOW())`,
      [uxTrip + "-paid", crmOrg, uxTrip, uxTrip + "-refund", uxPaid + "-over", uxPaid]
    );
    for (const q of [
      uxTrip,
      "ux-br-42",
      "елкина ux",
      "Отель Лазурь UX",
      "9000001234",
      "ux@example.test",
      "демонстрационное направление"
    ]) {
      const result = await search(q);
      assert.equal(result.statusCode, 200);
      assert.ok(
        result.payload.items.some((d) => d.id === uxTrip),
        "Search must find " + q
      );
      assert.ok(!result.payload.items.some((d) => d.id === uxForeignDeal), "Search never crosses organizations");
      assert.ok(result.payload.items.length <= 5);
    }
    assert.equal((await search(uxPaid)).payload.items[0].stage, "completed");
    assert.equal((await search(uxRefused)).payload.items[0].stage, "refused");
    assert.deepEqual((await search("%_")).payload.items, [], "Search metacharacters must be literal");
    assert.deepEqual((await search("а")).payload.items, []);
    const uxOverview = await invokeCrm("GET", "/api/crm/clients/" + uxClient + "/overview");
    assert.equal(uxOverview.payload.nextTrip.id, uxTrip, "Earliest confirmed future trip wins");
    assert.equal(uxOverview.payload.customerDebt.amount, 4500125);
    assert.deepEqual(
      uxOverview.payload.customerDebt.deals.map((d) => d.id),
      [uxTrip]
    );
    const uxFinance = await invokeCrm("GET", "/api/crm/deals/" + uxTrip + "/finance");
    assert.equal(uxOverview.payload.customerDebt.amount, uxFinance.payload.customer.balance);
    assert.equal(uxOverview.payload.canWrite, true);
    activeCrmCanWrite = false;
    assert.equal((await invokeCrm("GET", "/api/crm/clients/" + uxClient + "/overview")).payload.canWrite, false);
    activeCrmCanWrite = true;
    await bootstrap.query("DELETE FROM crm_deals WHERE client_id IN ($1,$2)", [uxClient, foreignClient]);
    await bootstrap.query("DELETE FROM clients WHERE id IN ($1,$2)", [uxClient, foreignClient]);
    const missingOverview = await invokeCrm("GET", "/api/crm/clients/missing-client/overview");
    assert.equal(missingOverview.statusCode, 404);

    // Duplicate clients: "8 900…" and "+7 900…" are the same phone; soft hints while typing, hard block on create.
    const dupCreated = await invokeCrm("POST", "/api/crm/clients", {
      name: "Дубль Тестовый",
      phone: "+7 (911) 555-44-33",
      email: "dup@example.test"
    });
    assert.equal(dupCreated.statusCode, 201);
    const dupByEightPrefix = await invokeCrm("POST", "/api/crm/clients", {
      name: "Другое имя",
      phone: "8 911 555 44 33"
    });
    assert.equal(dupByEightPrefix.statusCode, 409, "A phone with 8 instead of +7 must be treated as the same client");
    assert.equal(
      dupByEightPrefix.payload.clientId,
      dupCreated.payload.id,
      "The duplicate error must point to the existing client"
    );
    const dupHints = await invokeCrm(
      "GET",
      "/api/crm/clients/duplicates?phone=" + encodeURIComponent("8-911-555-44-33")
    );
    assert.deepEqual(
      dupHints.payload.items.map((item) => [item.id, item.match]),
      [[dupCreated.payload.id, "phone"]]
    );
    const nameHints = await invokeCrm(
      "GET",
      "/api/crm/clients/duplicates?name=" + encodeURIComponent("дубль тестовый")
    );
    assert.ok(nameHints.payload.items.some((item) => item.id === dupCreated.payload.id && item.match === "name"));
    const shortHints = await invokeCrm("GET", "/api/crm/clients/duplicates?phone=12");
    assert.deepEqual(shortHints.payload.items, [], "Too short input must not return hints");
    const nameSearch = await invokeCrm("GET", "/api/crm/clients?q=" + encodeURIComponent("дубль"));
    assert.deepEqual(
      nameSearch.payload.items.map((item) => item.id),
      [dupCreated.payload.id],
      "A name search must not match every phone"
    );
    const settingsResponse = await invokeCrm("GET", "/api/crm/settings");
    assert.equal(settingsResponse.statusCode, 200);
    const settingsUpdate = await invokeCrm("PUT", "/api/crm/settings", {
      version: settingsResponse.payload.version,
      managersCanViewAllDeals: false,
      managerPermissions: {
        operator_payments: false,
        refunds: false,
        close_operator_settlement: false,
        manage_inbox: true
      },
      signalThresholds: { debt_before_departure_days: 10 },
      lossReasons: ["Цена", "Не подошли даты"],
      notifications: { email: true }
    });
    assert.equal(settingsUpdate.statusCode, 200);
    assert.equal(settingsUpdate.payload.signalThresholds.debt_before_departure_days, 10);
    const draftKey = "550e8400-e29b-41d4-a716-446655440000";
    const savedDraft = await invokeCrm("PUT", "/api/crm/drafts", {
      entityType: "deal",
      entityId: createdDealId,
      draftKey,
      version: 0,
      payload: {
        destination: "Черновик",
        passportNumber: "1234567890",
        paymentDetails: { cardNumber: "4111111111111111" }
      }
    });
    assert.equal(savedDraft.statusCode, 200);
    assert.equal(savedDraft.payload.version, 1);
    assert.equal(savedDraft.payload.payload.passportNumber, undefined);
    assert.equal(savedDraft.payload.payload.paymentDetails, undefined);
    const loadedDraft = await invokeCrm("GET", "/api/crm/drafts?draft_key=" + draftKey);
    assert.equal(loadedDraft.statusCode, 200);
    assert.equal(loadedDraft.payload.draft_payload.destination, "Черновик");
    const deletedDraft = await invokeCrm("DELETE", "/api/crm/drafts/" + savedDraft.payload.id);
    assert.equal(deletedDraft.statusCode, 200);
    const reportsResponse = await invokeCrm("GET", "/api/crm/reports/summary?from=" + dayAt(-30) + "&to=" + dayAt(30));
    assert.equal(reportsResponse.statusCode, 200);
    assert.ok(reportsResponse.payload.activity.applications >= 1);
    assert.ok(reportsResponse.payload.sales.deals >= 1);
    const reportsCsv = await invokeCrm("GET", "/api/crm/reports/summary?format=csv");
    assert.equal(reportsCsv.statusCode, 200);
    assert.match(reportsCsv.payload.csv, /Сумма продаж/);

    const inboxIdForReview = "ci-crm-review-" + process.pid;
    await bootstrap.query(
      "INSERT INTO crm_inbox(id,organization_id,request_id,dedupe_key,payload,status,next_attempt_at) VALUES($1,$2,$3,$4,$5::jsonb,'manual_review',NULL)",
      [
        inboxIdForReview,
        crmOrg,
        "ci-review-request-" + process.pid,
        "ci-review-dedupe-" + process.pid,
        JSON.stringify({ client: { name: "Заявка на разбор", phone: "+7 900 000 00 09" } })
      ]
    );
    const inboxList = await invokeCrm("GET", "/api/crm/inbox?status=manual_review");
    assert.ok(inboxList.payload.items.some((item) => item.id === inboxIdForReview));
    const inboxDetailResponse = await invokeCrm("GET", "/api/crm/inbox/" + inboxIdForReview);
    assert.equal(inboxDetailResponse.statusCode, 200);
    const retryInboxResponse = await invokeCrm("POST", "/api/crm/inbox/" + inboxIdForReview + "/retry", { version: 1 });
    assert.equal(retryInboxResponse.statusCode, 200);
    const resolveInboxResponse = await invokeCrm("POST", "/api/crm/inbox/" + inboxIdForReview + "/resolve", {
      version: 2,
      action: "spam",
      reason: "Интеграционный тест ручного разбора"
    });
    assert.equal(resolveInboxResponse.statusCode, 200);
    assert.equal(resolveInboxResponse.payload.status, "processed");

    const linkedCollection = "ci-crm-collection-" + process.pid;
    const linkedShare = "ci-crm-share-" + process.pid;
    await bootstrap.query(
      "INSERT INTO collections(id,organization_id,owner_id,client_id,created_at,payload) VALUES($1,$2,$3,$4,NOW(),$5::jsonb)",
      [linkedCollection, crmOrg, crmUser, crmClient, JSON.stringify({ title: "Тестовая подборка" })]
    );
    await bootstrap.query(
      "INSERT INTO analytics_shares(id,collection_id,organization_id,client_id,created_at,payload) VALUES($1,$2,$3,$4,NOW(),$5::jsonb)",
      [
        linkedShare,
        linkedCollection,
        crmOrg,
        crmClient,
        JSON.stringify({ clientId: crmClient, collectionId: linkedCollection })
      ]
    );
    const linkCollection = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/collections", {
      shareId: linkedShare,
      channel: "email",
      sentAt: new Date().toISOString()
    });
    assert.equal(linkCollection.statusCode, 201);
    const saveTour = await invokeCrm("PUT", "/api/crm/deals/" + financeDealId + "/tour", {
      snapshot: { hotel: "Тестовый отель", date: "2027-01-10", currency: "RUB" }
    });
    assert.equal(saveTour.statusCode, 200);
    const dealWithTour = await invokeCrm("GET", "/api/crm/deals/" + financeDealId);
    assert.equal(dealWithTour.payload.tour.snapshot.hotel, "Тестовый отель");
    assert.equal(dealWithTour.payload.collections.length, 1);
    const unlinkCollection = await invokeCrm("DELETE", "/api/crm/deals/" + financeDealId + "/collections", {
      shareId: linkedShare
    });
    assert.equal(unlinkCollection.statusCode, 200);
    const createCollectionFromDeal = await invokeCrm("POST", "/api/crm/deals/" + financeDealId + "/collections", {
      collection: { title: "Новая CRM-подборка", offers: [{ hotel: "Отель из CRM", date: "2027-02-01", nights: 7 }] }
    });
    assert.equal(createCollectionFromDeal.statusCode, 201);
    assert.equal(createCollectionFromDeal.payload.collectionCreated, true);
    assert.match(createCollectionFromDeal.payload.token, /^[a-f0-9]{48}$/);
    const createdCollectionRow = await bootstrap.query(
      "SELECT client_id,payload->>'title' AS title FROM collections WHERE id=$1",
      [createCollectionFromDeal.payload.collectionId]
    );
    assert.equal(createdCollectionRow.rows[0].client_id, crmClient);
    assert.equal(createdCollectionRow.rows[0].title, "Новая CRM-подборка");

    const mergeSource = "ci-crm-merge-source-" + process.pid;
    await bootstrap.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
      mergeSource,
      crmOrg,
      JSON.stringify({ name: "Дубликат", phone: "+7 999 111 22 33" })
    ]);
    await bootstrap.query(
      "INSERT INTO crm_client_profiles(id,organization_id,client_id,tags,comment) VALUES($1,$2,$3,$4::jsonb,$5)",
      [
        "ci-crm-merge-profile-" + process.pid,
        crmOrg,
        mergeSource,
        JSON.stringify(["merge-test"]),
        "Комментарий дубликата"
      ]
    );
    const mergeDeal = await invokeCrm("POST", "/api/crm/deals", {
      clientId: mergeSource,
      destination: "Сделка дубликата"
    });
    assert.equal(mergeDeal.statusCode, 201);
    const merged = await invokeCrm("POST", "/api/crm/clients/merge", {
      sourceClientId: mergeSource,
      targetClientId: crmClient,
      reason: "Интеграционный тест объединения"
    });
    assert.equal(merged.statusCode, 200);
    const movedDeal = await bootstrap.query("SELECT client_id FROM crm_deals WHERE id=$1", [mergeDeal.payload.id]);
    assert.equal(movedDeal.rows[0].client_id, crmClient);
    const archivedSource = await bootstrap.query(
      "SELECT payload->>'mergedInto' AS merged_into FROM clients WHERE id=$1",
      [mergeSource]
    );
    assert.equal(archivedSource.rows[0].merged_into, crmClient);
    const mergedTarget = await bootstrap.query(
      "SELECT payload->>'name' AS name,payload->>'phone' AS phone FROM clients WHERE id=$1",
      [crmClient]
    );
    assert.equal(
      mergedTarget.rows[0].name,
      "Дубликат",
      "Client merge must fill missing target contact fields from the source"
    );
    assert.equal(mergedTarget.rows[0].phone, "+7 999 111 22 33");

    const deferredInboxId = "ci-crm-deferred-" + process.pid;
    await bootstrap.query(
      "INSERT INTO crm_inbox(id,organization_id,request_id,dedupe_key,payload,status,next_attempt_at) VALUES($1,$2,$3,$4,$5::jsonb,'deferred',NULL)",
      [
        deferredInboxId,
        crmOrg,
        "ci-deferred-request-" + process.pid,
        "ci-deferred-dedupe-" + process.pid,
        JSON.stringify({ client: { name: "Отложенная заявка", phone: "+7 900 000 00 77" } })
      ]
    );
    // Collection signals: first open and contact click create one CRM event and one bell notification each.
    const notifyDeal = await invokeCrm("POST", "/api/crm/deals", {
      clientId: crmClient,
      destination: "Уведомления",
      managerId: crmManagerId
    });
    assert.equal(notifyDeal.statusCode, 201);
    const notifyShare = "ci-crm-notify-share-" + process.pid;
    await bootstrap.query(
      "INSERT INTO analytics_shares(id,organization_id,client_id,payload) VALUES($1,$2,$3,'{}'::jsonb)",
      [notifyShare, crmOrg, crmClient]
    );
    await bootstrap.query(
      "INSERT INTO crm_deal_collections(id,organization_id,deal_id,client_id,share_id,title_snapshot,channel,sent_at) VALUES($1,$2,$3,$4,$5,'Уведомления','email',NOW()-INTERVAL '1 day')",
      ["ci-crm-notify-link-" + process.pid, crmOrg, notifyDeal.payload.id, crmClient, notifyShare]
    );
    for (let index = 0; index < 3; index += 1) {
      await bootstrap.query(
        "INSERT INTO analytics_events(id,share_id,organization_id,event_type,created_at,payload) VALUES($1,$2,$3,'page_view',NOW()-($4||' minutes')::interval,'{}'::jsonb)",
        ["ci-crm-notify-view-" + process.pid + "-" + index, notifyShare, crmOrg, String(10 + index)]
      );
    }
    await bootstrap.query(
      "INSERT INTO analytics_events(id,share_id,organization_id,event_type,created_at,payload) VALUES($1,$2,$3,'contact_click',NOW(),'{}'::jsonb)",
      ["ci-crm-notify-click-" + process.pid, notifyShare, crmOrg]
    );
    const workerRun = await runCrmWorker({
      pool: store.pool,
      read: () => ({ users: { [crmOrg]: { id: crmOrg, role: "admin" } } }),
      crmAccessState: () => ({ allowed: true, canWrite: true })
    });
    assert.equal(workerRun.skipped, false, "CRM worker must acquire its advisory lock");
    assert.equal(workerRun.processed, 1, "Deferred inbox records must resume after CRM write access is restored");
    const resumedInbox = await bootstrap.query("SELECT status FROM crm_inbox WHERE id=$1", [deferredInboxId]);
    assert.equal(resumedInbox.rows[0].status, "processed");
    assert.ok(!workerRun.automations.error, "CRM automation SQL must execute successfully");
    const notifyCounts = async () =>
      (
        await bootstrap.query(
          `SELECT
         (SELECT COUNT(*)::int FROM crm_events WHERE organization_id=$1 AND share_id=$2 AND type='share_first_opened') AS first_events,
         (SELECT COUNT(*)::int FROM crm_events WHERE organization_id=$1 AND share_id=$2 AND type='contact_clicked') AS click_events,
         (SELECT COUNT(*)::int FROM organization_notifications WHERE organization_id=$1 AND payload->>'shareId'=$2 AND notification_type='crm_share_first_opened') AS first_notices,
         (SELECT COUNT(*)::int FROM organization_notifications WHERE organization_id=$1 AND payload->>'shareId'=$2 AND notification_type='crm_contact_clicked') AS click_notices,
         (SELECT COUNT(*)::int FROM crm_tasks WHERE organization_id=$1 AND deal_id=$3 AND dedupe_key LIKE 'share-open-call:%') AS call_tasks`,
          [crmOrg, notifyShare, notifyDeal.payload.id]
        )
      ).rows[0];
    assert.deepEqual(await notifyCounts(), {
      first_events: 1,
      click_events: 1,
      first_notices: 1,
      click_notices: 1,
      call_tasks: 1
    });
    const notice = await bootstrap.query(
      "SELECT payload FROM organization_notifications WHERE organization_id=$1 AND payload->>'shareId'=$2 AND notification_type='crm_share_first_opened'",
      [crmOrg, notifyShare]
    );
    assert.equal(notice.rows[0].payload.managerId, crmManagerId, "The notification must name the responsible manager");
    assert.equal(notice.rows[0].payload.dealId, notifyDeal.payload.id);
    await runCrmWorker({
      pool: store.pool,
      read: () => ({ users: { [crmOrg]: { id: crmOrg, role: "admin" } } }),
      crmAccessState: () => ({ allowed: true, canWrite: true })
    });
    assert.deepEqual(
      await notifyCounts(),
      { first_events: 1, click_events: 1, first_notices: 1, click_notices: 1, call_tasks: 1 },
      "A repeated worker run must not duplicate events, notifications or tasks"
    );

    // Unassigned deals belong to the administrator for messenger routing, not to arbitrary managers.
    const messengerDeal = "ci-messenger-unassigned-" + process.pid;
    const messengerEvent = "ci-messenger-booking-" + process.pid;
    const assignedEvent = messengerEvent + "-assigned";
    await bootstrap.query("INSERT INTO crm_deals(id,organization_id,client_id,stage) VALUES($1,$2,$3,'new_lead')", [
      messengerDeal,
      crmOrg,
      crmClient
    ]);
    await bootstrap.query("UPDATE messenger_platform_settings SET enabled=TRUE,updated_at=NOW() WHERE provider='max'");
    await bootstrap.query(
      "INSERT INTO messenger_connections(user_id,organization_id,provider,chat_id,generation) VALUES($1,$2,'max','101','admin-test'),($3,$2,'max','102','manager-test')",
      [crmUser, crmOrg, crmManagerId]
    );
    await bootstrap.query(
      "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload) VALUES($1,$2,'crm_booking_request','Booking','',$3::jsonb),($4,$2,'crm_booking_request','Booking','',$5::jsonb)",
      [
        messengerEvent,
        crmOrg,
        JSON.stringify({ dealId: messengerDeal, managerId: null }),
        assignedEvent,
        JSON.stringify({ dealId: notifyDeal.payload.id, managerId: crmManagerId })
      ]
    );
    await collectSignals(store.pool, ["max"]);
    const messengerRecipients = await bootstrap.query(
      "SELECT event_key,user_id FROM messenger_outbox WHERE event_key=ANY($1::text[]) ORDER BY event_key",
      [[messengerEvent, assignedEvent]]
    );
    assert.deepEqual(messengerRecipients.rows, [
      { event_key: messengerEvent, user_id: crmUser },
      { event_key: assignedEvent, user_id: crmManagerId }
    ]);
    await collectSignals(store.pool, ["max"]);
    const messengerDuplicates = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM messenger_outbox WHERE event_key=ANY($1::text[])",
      [[messengerEvent, assignedEvent]]
    );
    assert.equal(messengerDuplicates.rows[0].count, 2, "Messenger routing must not duplicate deliveries");
    await bootstrap.query("DELETE FROM messenger_connections WHERE organization_id=$1", [crmOrg]);
    await bootstrap.query("DELETE FROM organization_notifications WHERE id=ANY($1::text[])", [
      [messengerEvent, assignedEvent]
    ]);
    await bootstrap.query("DELETE FROM crm_deals WHERE id=$1", [messengerDeal]);
    await bootstrap.query("UPDATE messenger_platform_settings SET enabled=FALSE WHERE provider='max'");

    {
      // CRM overview: page totals and stage totals must include rows outside the first 100.
      activeCrmUser = { id: crmUser, role: "admin" };
      const batchPrefix = "ci-deal-page-" + process.pid + "-";
      const batchDestination = "Проверка страниц " + process.pid;
      await bootstrap.query(
        `INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,destination,budget,sale_amount,date_from,source)
       SELECT $1||n,$2,$3,CASE WHEN n <= 120 THEN $4 ELSE $5 END,
         CASE WHEN n <= 121 THEN 'new_lead' WHEN n <= 124 THEN 'payment' WHEN n=125 THEN 'awaiting_departure' ELSE 'completed' END,
         $6,n*1000,CASE WHEN n>121 THEN n*1000 ELSE NULL END,
         (NOW() AT TIME ZONE 'Europe/Moscow')::date + CASE WHEN n=125 THEN 3 ELSE 60 END,'manual'
       FROM generate_series(1,126) AS n`,
        [batchPrefix, crmOrg, crmClient, crmManagerId, otherManagerId, batchDestination]
      );
      const batchUrl = "/api/crm/deals?destination=" + encodeURIComponent(batchDestination);
      const page1 = (await invokeCrm("GET", batchUrl + "&quick=active&limit=10&sort=amount&direction=asc")).payload;
      assert.equal(page1.total, 125);
      assert.equal(page1.amount, 7875000);
      assert.equal(page1.items.length, 10);
      assert.equal(page1.items[0].id, batchPrefix + "1");
      assert.equal(page1.stages.new_lead.count, 121);
      assert.equal(page1.counts.all, 126);
      const page13 = (await invokeCrm("GET", batchUrl + "&quick=active&limit=10&page=13&sort=amount&direction=asc"))
        .payload;
      assert.equal(page13.items.length, 5);
      assert.equal(page13.items.at(-1).id, batchPrefix + "125");
      assert.equal(page13.amount, page1.amount);
      const emptyPage = (await invokeCrm("GET", batchUrl + "&quick=active&limit=10&page=99")).payload;
      assert.equal(emptyPage.items.length, 0);
      assert.equal(emptyPage.total, 125);
      const board = (await invokeCrm("GET", batchUrl + "&quick=active&mode=kanban&limit=20")).payload;
      assert.equal(board.items.filter((x) => x.stage === "new_lead").length, 20);
      assert.equal(board.items.length, 24);
      assert.equal(board.stages.new_lead.count, 121);
      const secondBoard = (
        await invokeCrm("GET", batchUrl + "&quick=active&stage=new_lead&mode=kanban&limit=20&page=2")
      ).payload;
      assert.equal(secondBoard.items.length, 20);
      assert.ok(secondBoard.items.every((x) => !board.items.some((a) => a.id === x.id)));
      assert.equal((await invokeCrm("GET", batchUrl + "&quick=all")).payload.total, 126);
      assert.equal((await invokeCrm("GET", batchUrl + "&quick=payment_due")).payload.total, 4);
      assert.equal((await invokeCrm("GET", batchUrl + "&quick=departure")).payload.total, 1);
      assert.equal((await invokeCrm("GET", batchUrl + "&departureFrom=2027-02-30")).statusCode, 400);
      assert.equal((await invokeCrm("GET", batchUrl + "&sort=constructor")).statusCode, 400);
      activeCrmUser = { id: crmManagerId, role: "manager" };
      const scoped = (await invokeCrm("GET", batchUrl + "&quick=active")).payload;
      assert.equal(scoped.total, 120, "Pagination must not leak other managers' counts");
      assert.equal(scoped.counts.all, 120);
      activeCrmUser = { id: crmUser, role: "admin" };

      const dateTask = await invokeCrm("POST", "/api/crm/tasks", {
        dealId: batchPrefix + "1",
        type: "call",
        text: "Дата без времени",
        dueOn: dayAt(40)
      });
      assert.equal(dateTask.statusCode, 201);
      assert.equal(dateTask.payload.dueAt, dayAt(40) + "T20:59:59.999Z");
      assert.equal(dateTask.payload.dueOn, dayAt(40));
      const timedTask = await invokeCrm("POST", "/api/crm/tasks", {
        dealId: batchPrefix + "2",
        type: "call",
        text: "Точное время",
        dueLocal: "2020-01-02T10:00"
      });
      assert.equal(timedTask.statusCode, 201);
      assert.equal(timedTask.payload.dueAt, "2020-01-02T07:00:00.000Z");
      assert.equal(timedTask.payload.dueOn, null);
      await bootstrap.query(
        "INSERT INTO crm_tasks(id,organization_id,deal_id,type,text,due_at,suppressed_at) VALUES($1,$2,$3,'call','Подавленная',NOW()-INTERVAL '1 day',NOW())",
        [batchPrefix + "suppressed", crmOrg, batchPrefix + "3"]
      );
      const overdue = (await invokeCrm("GET", batchUrl + "&quick=overdue")).payload;
      assert.equal(overdue.total, 1);
      assert.equal(overdue.items[0].id, batchPrefix + "2");
      assert.equal((await invokeCrm("GET", batchUrl + "&quick=no_tasks")).payload.total, 123);
      const move = await invokeCrm("PATCH", "/api/crm/tasks/" + timedTask.payload.id, {
        version: 1,
        dueLocal: dayAt(41) + "T10:00"
      });
      assert.equal(move.statusCode, 200);
      assert.equal(move.payload.dueAt, dayAt(41) + "T07:00:00.000Z");
      assert.equal((await invokeCrm("GET", batchUrl + "&quick=overdue")).payload.total, 0);
      const movedDeal = (await invokeCrm("GET", "/api/crm/deals/" + batchPrefix + "2")).payload;
      assert.ok(
        movedDeal.events.some(
          (e) =>
            e.type === "task_updated" &&
            e.payload.deadlineChanged &&
            e.payload.previousDueAt === "2020-01-02T07:00:00.000Z"
        )
      );
      const completedTask = await invokeCrm("PATCH", "/api/crm/tasks/" + timedTask.payload.id, {
        version: move.payload.version,
        completed: true,
        result: "Клиент подтвердил дату",
        followUp: { text: "Проверить ответ", dueOn: dayAt(42) }
      });
      assert.equal(completedTask.statusCode, 200);
      assert.ok(completedTask.payload.followUpId);
      const repeated = await invokeCrm("PATCH", "/api/crm/tasks/" + timedTask.payload.id, {
        version: move.payload.version,
        completed: true,
        followUp: { text: "Дубликат", dueOn: dayAt(42) }
      });
      assert.equal(repeated.statusCode, 409);
      const finalTaskDeal = (await invokeCrm("GET", "/api/crm/deals/" + batchPrefix + "2")).payload;
      assert.equal(finalTaskDeal.tasks.length, 2);
      assert.equal(finalTaskDeal.tasks.find((t) => t.id === timedTask.payload.id).result, "Клиент подтвердил дату");
      assert.equal(finalTaskDeal.tasks.find((t) => t.id === completedTask.payload.followUpId).due_on, dayAt(42));
      assert.ok(finalTaskDeal.events.some((e) => e.payload?.result === "Клиент подтвердил дату"));
      // Scope and grouping are tested against >100 tasks, date-only local days,
      // timed overdue work, and an independently paged future group.
      const taskGroupUrl = "/api/crm/tasks?status=open&grouped=1";
      const beforeGroups = (await invokeCrm("GET", taskGroupUrl + "&limit=2")).payload;
      activeCrmUser = { id: crmManagerId, role: "manager" };
      const managerBeforeGroups = (await invokeCrm("GET", taskGroupUrl + "&limit=2")).payload;
      activeCrmUser = { id: crmUser, role: "admin" };
      const taskGroupPrefix = batchPrefix + "group-";
      const groupDeal = batchPrefix + "1";
      const foreignTaskClient = taskGroupPrefix + "foreign-client";
      await bootstrap.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,'{}'::jsonb)", [
        foreignTaskClient,
        otherCrmOrg
      ]);
      await bootstrap.query(
        "INSERT INTO crm_tasks(id,organization_id,client_id,type,text) VALUES($1,$2,$3,'call','Чужая организация')",
        [taskGroupPrefix + "foreign-task", otherCrmOrg, foreignTaskClient]
      );
      await bootstrap.query(
        `INSERT INTO crm_tasks(id,organization_id,deal_id,assignee_id,type,text,due_at)
         SELECT $1||'none-'||g,$2,$3,$4,'call','Без срока',NULL
         FROM generate_series(1,110) g`,
        [taskGroupPrefix, crmOrg, groupDeal, crmManagerId]
      );
      await bootstrap.query(
        `INSERT INTO crm_tasks(id,organization_id,deal_id,assignee_id,type,text,due_at)
         SELECT $1||'later-'||g,$2,$3,$4,'call','Будущая задача',NOW()+INTERVAL '3 days'
         FROM generate_series(1,105) g`,
        [taskGroupPrefix, crmOrg, groupDeal, crmManagerId]
      );
      await bootstrap.query(
        `INSERT INTO crm_tasks(id,organization_id,deal_id,assignee_id,type,text,due_at,due_on)
         VALUES ($1||'overdue',$2,$3,$4,'call','Точный прошедший срок',NOW()-INTERVAL '5 minutes',NULL),
           ($1||'today',$2,$3,$4,'call','Дата сегодня',
             (((NOW() AT TIME ZONE 'Europe/Moscow')::date + 1)::timestamp AT TIME ZONE 'Europe/Moscow')-INTERVAL '1 millisecond',
             (NOW() AT TIME ZONE 'Europe/Moscow')::date),
           ($1||'tomorrow',$2,$3,$4,'call','Дата завтра',
             (((NOW() AT TIME ZONE 'Europe/Moscow')::date + 2)::timestamp AT TIME ZONE 'Europe/Moscow')-INTERVAL '1 millisecond',
             (NOW() AT TIME ZONE 'Europe/Moscow')::date+1),
           ($1||'other',$2,$3,$5,'call','Задача другого менеджера',NULL,NULL)`,
        [taskGroupPrefix, crmOrg, groupDeal, crmManagerId, otherManagerId]
      );
      await bootstrap.query(
        `INSERT INTO crm_tasks(id,organization_id,deal_id,type,text,completed_at,suppressed_at)
         VALUES ($1||'complete',$2,$3,'call','Закрыта',NOW(),NULL),
         ($1||'suppressed',$2,$3,'call','Подавлена',NULL,NOW())`,
        [taskGroupPrefix, crmOrg, groupDeal]
      );
      const grouped = (await invokeCrm("GET", taskGroupUrl + "&limit=2")).payload;
      assert.equal(grouped.total, beforeGroups.total + 219);
      for (const [key, count] of Object.entries({ overdue: 1, today: 1, tomorrow: 1, later: 105, no_due: 111 }))
        assert.equal(grouped.counts[key], beforeGroups.counts[key] + count, key);
      assert.ok(grouped.items.length <= 10);
      for (const key of ["overdue", "today", "tomorrow", "later", "no_due"])
        assert.ok(grouped.items.filter((t) => t.due_group === key).length <= 2);
      const laterRows = [];
      for (let offset = 0; offset < grouped.counts.later; offset += 20) {
        const part = (await invokeCrm("GET", taskGroupUrl + "&group=later&limit=20&offset=" + offset)).payload;
        assert.equal(part.counts.later, grouped.counts.later);
        assert.ok(part.items.every((t) => t.due_group === "later"));
        laterRows.push(...part.items);
      }
      assert.equal(new Set(laterRows.map((t) => t.id)).size, grouped.counts.later);
      assert.equal(laterRows.filter((t) => t.id.startsWith(taskGroupPrefix + "later-")).length, 105);
      const dueToday = (await invokeCrm("GET", taskGroupUrl + "&group=today&limit=100")).payload;
      assert.ok(dueToday.items.some((t) => t.id === taskGroupPrefix + "today"));
      const todayGrouped = (await invokeCrm("GET", "/api/crm/today")).payload;
      assert.ok(
        todayGrouped.tasks.some((t) => t.id === taskGroupPrefix + "overdue"),
        "Undated tasks cannot crowd out urgent work"
      );
      assert.ok(todayGrouped.tasks.some((t) => t.id === taskGroupPrefix + "today"));
      assert.deepEqual(todayGrouped.taskCounts, grouped.counts);
      assert.equal((await invokeCrm("GET", taskGroupUrl + "&group=constructor")).statusCode, 400);
      assert.equal((await invokeCrm("GET", taskGroupUrl + "&offset=-1")).statusCode, 400);
      activeCrmUser = { id: crmManagerId, role: "manager" };
      const managerGrouped = (await invokeCrm("GET", taskGroupUrl + "&limit=100")).payload;
      assert.equal(managerGrouped.total, managerBeforeGroups.total + 218);
      assert.ok(!managerGrouped.items.some((t) => t.id === taskGroupPrefix + "other"));
      assert.equal(managerGrouped.counts.no_due, managerBeforeGroups.counts.no_due + 110);
      const movedGroupTask = await invokeCrm("PATCH", "/api/crm/tasks/" + taskGroupPrefix + "overdue", {
        version: 1,
        dueOn: dayAt(41)
      });
      assert.equal(movedGroupTask.statusCode, 200);
      const afterMove = (await invokeCrm("GET", taskGroupUrl + "&limit=2")).payload;
      assert.equal(afterMove.counts.overdue, managerGrouped.counts.overdue - 1);
      assert.equal(afterMove.counts.later, managerGrouped.counts.later + 1);
      assert.equal(afterMove.total, managerGrouped.total);
      activeCrmUser = { id: crmUser, role: "admin" };
      await bootstrap.query("DELETE FROM crm_tasks WHERE organization_id=$1 AND id LIKE $2", [
        crmOrg,
        taskGroupPrefix + "%"
      ]);
      await bootstrap.query("DELETE FROM clients WHERE id=$1 AND organization_id=$2", [foreignTaskClient, otherCrmOrg]);
      const { parseTaskDeadline } = require("../crm/task-deadline");
      assert.deepEqual(parseTaskDeadline({ dueOn: "2026-03-29" }, "Europe/Berlin"), {
        dueOn: "2026-03-29",
        dueAt: "2026-03-29T21:59:59.999Z"
      });
      assert.throws(() => parseTaskDeadline({ dueLocal: "2026-03-29T02:30" }, "Europe/Berlin"), /местного времени/);
      await bootstrap.query("DELETE FROM crm_deals WHERE organization_id=$1 AND destination=$2", [
        crmOrg,
        batchDestination
      ]);
    }

    const snapshotBeforePersist = await store.load();
    // Simulate a CRM worker creating a client after the app-state snapshot was loaded.
    const workerClient = "ci-crm-worker-client-" + process.pid;
    await bootstrap.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
      workerClient,
      crmOrg,
      JSON.stringify({ name: "Inbox client", source: "website_request" })
    ]);
    await bootstrap.query("INSERT INTO crm_client_profiles(id,organization_id,client_id) VALUES($1,$2,$3)", [
      "ci-crm-worker-profile-" + process.pid,
      crmOrg,
      workerClient
    ]);
    await store.persist(snapshotBeforePersist);
    const crmSurvivesPersist = await bootstrap.query("SELECT COUNT(*)::int AS count FROM crm_deals WHERE id=$1", [
      crmDeal
    ]);
    assert.equal(
      crmSurvivesPersist.rows[0].count,
      1,
      "PostgresStore.persist() must not delete independent CRM records"
    );
    const workerClientSurvivesPersist = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM clients WHERE id=$1",
      [workerClient]
    );
    assert.equal(
      workerClientSurvivesPersist.rows[0].count,
      1,
      "PostgresStore.persist() must preserve clients created by CRM after the app-state snapshot"
    );

    // Re-running initialization must be safe and must not reapply migrations.
    await store.initialize(schemaSql, migrations);
    const applied = await bootstrap.query("SELECT version FROM schema_migrations ORDER BY version");
    assert.deepEqual(
      applied.rows.map((row) => row.version),
      migrations.map((item) => item.name)
    );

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
      (error) => error.code === "23514",
      "Unknown notification statuses must be rejected by the database"
    );

    await assert.rejects(
      bootstrap.query(
        "INSERT INTO notification_deliveries(id,dedupe_key,organization_id,recipient,notification_type,scheduled_for) VALUES($1,$2,'ci-org','ci@example.test','subscription_7',NOW())",
        [deliveryId + "-duplicate", dedupeKey]
      ),
      (error) => error.code === "23505",
      "Notification deduplication keys must be unique"
    );

    await bootstrap.query(
      "INSERT INTO system_events(id,event_type,description,event_key) VALUES('ci-event-a','ci_test','first','ci-event-key') ON CONFLICT(event_key) DO NOTHING"
    );
    await bootstrap.query(
      "INSERT INTO system_events(id,event_type,description,event_key) VALUES('ci-event-b','ci_test','duplicate','ci-event-key') ON CONFLICT(event_key) DO NOTHING"
    );
    const eventCount = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM system_events WHERE event_key='ci-event-key'"
    );
    assert.equal(eventCount.rows[0].count, 1, "System event idempotency key must prevent duplicates");

    await bootstrap.query(
      "INSERT INTO organization_access_history(id,organization_id,event_type,dedupe_key) VALUES('ci-access-a','ci-org','ci_test','ci-access-key') ON CONFLICT(dedupe_key) DO NOTHING"
    );
    await bootstrap.query(
      "INSERT INTO organization_access_history(id,organization_id,event_type,dedupe_key) VALUES('ci-access-b','ci-org','ci_test','ci-access-key') ON CONFLICT(dedupe_key) DO NOTHING"
    );
    const accessCount = await bootstrap.query(
      "SELECT COUNT(*)::int AS count FROM organization_access_history WHERE dedupe_key='ci-access-key'"
    );
    assert.equal(accessCount.rows[0].count, 1, "Access history idempotency key must prevent duplicates");

    console.log(
      "PostgreSQL migration tests passed: ordered migrations, repeat initialization, booking consent evidence, order and account setup token tables, status CHECK, and idempotency constraints."
    );
  } finally {
    await store.close();
    await bootstrap.end();
  }
}

main().catch((error) => {
  console.error("PostgreSQL migration tests failed:", error);
  process.exitCode = 1;
});
