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
  return (
    "legacy-" +
    crypto
      .createHash("sha256")
      .update(JSON.stringify(event) + ":" + index)
      .digest("hex")
      .slice(0, 40)
  );
}

class PostgresStore {
  constructor(connectionString) {
    if (!connectionString) throw new Error("DATABASE_URL is required for PostgreSQL runtime");
    this.pool = new Pool({ connectionString, max: 8, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000 });
  }
  async initialize(schemaSql, migrations = []) {
    await this.pool.query(schemaSql);
    const client = await this.pool.connect();
    try {
      // Serialize startup migrations if more than one application process starts together.
      await client.query("SELECT pg_advisory_lock(hashtext('tourboard-schema-migrations'))");
      for (const migration of migrations) {
        await client.query("BEGIN");
        try {
          const applied = await client.query("SELECT 1 FROM schema_migrations WHERE version = $1", [migration.name]);
          if (!applied.rowCount) {
            await client.query(migration.sql);
            await client.query("INSERT INTO schema_migrations(version) VALUES($1)", [migration.name]);
          }
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK").catch(() => {});
          throw new Error("Database migration " + migration.name + " failed: " + error.message);
        }
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext('tourboard-schema-migrations'))").catch(() => {});
      client.release();
    }
    return this.load();
  }
  async load() {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const stateResult = await client.query("SELECT payload FROM app_state WHERE id='legacy'");
      if (!stateResult.rows[0]) {
        throw new Error(
          "PostgreSQL is not initialized: app_state legacy row is missing. Import the verified JSON snapshot before starting TourBoard."
        );
      }
      const db = stateResult.rows[0].payload || {};
      // Keep all reads on one repeatable-read snapshot, but execute them sequentially.
      const tariffRows = await client.query(
        "SELECT id,name,publish_on_site,user_limit,available_templates,analytics_level,crm_enabled,telegram_enabled,max_enabled,messenger_signal_types,status,monthly_price,period_prices,created_at,updated_at FROM tariffs"
      );
      const orgs = await client.query("SELECT id,admin_id,payload FROM organizations");
      const users = await client.query("SELECT id,organization_id,role,payload FROM users");
      const clients = await client.query("SELECT id,organization_id,payload FROM clients");
      const collections = await client.query(
        "SELECT id,organization_id,owner_id,client_id,created_at,payload FROM collections"
      );
      const shares = await client.query(
        "SELECT id,collection_id,organization_id,client_id,created_at,payload FROM analytics_shares"
      );
      const events = await client.query(
        "SELECT id,share_id,collection_id,organization_id,event_type,created_at,payload FROM analytics_events ORDER BY created_at NULLS FIRST,id"
      );
      db.tariffs = Object.fromEntries(
        tariffRows.rows.map((row) => [
          row.id,
          {
            id: row.id,
            name: row.name,
            publishOnSite: row.publish_on_site,
            userLimit: row.user_limit,
            availableTemplates: row.available_templates || [],
            analyticsLevel: row.analytics_level,
            crmEnabled: row.crm_enabled === true,
            telegramEnabled: row.telegram_enabled === true,
            maxEnabled: row.max_enabled === true,
            messengerSignalTypes: row.messenger_signal_types,
            status: row.status,
            monthlyPrice: Number(row.monthly_price || 0),
            periodPrices: row.period_prices || { 1: Number(row.monthly_price || 0) },
            createdAt: row.created_at,
            updatedAt: row.updated_at
          }
        ])
      );
      db.organizations = Object.fromEntries(
        orgs.rows.map((row) => [
          row.id,
          { ...(row.payload || {}), id: row.id, adminId: row.admin_id || row.payload?.adminId || null }
        ])
      );
      db.users = Object.fromEntries(
        users.rows.map((row) => [
          row.id,
          {
            ...(row.payload || {}),
            id: row.id,
            role: row.role || row.payload?.role || null,
            organizationId: row.organization_id || row.payload?.organizationId || null,
            ...(["manager", "admin"].includes(row.role) && row.id !== row.organization_id && !row.payload?.adminId
              ? { adminId: row.organization_id }
              : {})
          }
        ])
      );
      db.clients = Object.fromEntries(
        clients.rows.map((row) => [
          row.id,
          {
            ...(row.payload || {}),
            id: row.id,
            organizationId: row.organization_id || row.payload?.organizationId || null
          }
        ])
      );
      db.collections = Object.fromEntries(
        collections.rows.map((row) => [
          row.id,
          {
            ...(row.payload || {}),
            id: row.id,
            organizationId: row.organization_id || row.payload?.organizationId || null,
            ownerId: row.owner_id,
            clientId: row.client_id,
            createdAt: row.created_at
          }
        ])
      );
      db.analyticsShares = Object.fromEntries(
        shares.rows.map((row) => [
          row.id,
          {
            ...(row.payload || {}),
            id: row.id,
            collectionId: row.collection_id,
            organizationId: row.organization_id,
            clientId: row.client_id,
            createdAt: row.created_at
          }
        ])
      );
      db.analyticsEvents = events.rows.map((row) => ({
        ...(row.payload || {}),
        id: row.id,
        shareId: row.share_id,
        collectionId: row.collection_id,
        organizationId: row.organization_id,
        type: row.event_type,
        createdAt: row.created_at
      }));
      await client.query("COMMIT");
      return db;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async persist(db, options = {}) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (options.organizationDeletion) {
        const organizationId = options.organizationDeletion.organizationId;
        // Remove CRM dependants before the organization, users, clients and shares.
        await client.query("DELETE FROM crm_events WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM crm_deal_collections WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM crm_deal_tour WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM crm_payments WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM crm_payment_plans WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM crm_tasks WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM crm_drafts WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM crm_inbox WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM crm_client_profiles WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM crm_settings WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM crm_deals WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM booking_consents WHERE organization_id=$1", [organizationId]);

        // Remove analytics dependants before clients: the generic client cleanup
        // intentionally preserves clients still referenced by analytics_shares.
        // For an explicit organization deletion these rows are all in scope.
        await client.query("DELETE FROM analytics_events WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM analytics_shares WHERE organization_id=$1", [organizationId]);
        await client.query("DELETE FROM collections WHERE organization_id=$1", [organizationId]);
      }
      const state = { ...db };
      for (const key of [
        "organizations",
        "users",
        "clients",
        "collections",
        "analyticsShares",
        "analyticsEvents",
        "tariffs"
      ])
        delete state[key];

      const orgRows = entries(db.organizations).map(([id, row]) => ({
        id: String(row.id || id),
        admin_id: row.adminId || null,
        payload: row
      }));
      const userRows = entries(db.users).map(([id, row]) => ({
        id: String(row.id || id),
        organization_id: row.organizationId || row.adminId || (row.role === "admin" ? row.id || id : null),
        role: row.role || null,
        payload: row
      }));
      const clientRows = entries(db.clients).map(([id, row]) => ({
        id: String(row.id || id),
        organization_id: row.organizationId || row.adminId || null,
        payload: row
      }));
      const collectionRows = entries(db.collections).map(([id, row]) => ({
        id: String(row.id || id),
        organization_id: row.organizationId || row.adminId || null,
        owner_id: row.ownerId || null,
        client_id: row.clientId || null,
        created_at: validDate(row.createdAt),
        payload: row
      }));
      const shareRows = entries(db.analyticsShares).map(([id, row]) => ({
        id: String(row.id || id),
        collection_id: row.collectionId || null,
        organization_id: row.organizationId || null,
        client_id: row.clientId || null,
        created_at: validDate(row.createdAt),
        payload: row
      }));
      const events = Array.isArray(db.analyticsEvents) ? db.analyticsEvents : [];
      const eventRows = events.map((row, index) => ({
        id: eventId(row || {}, index),
        share_id: row?.shareId || null,
        collection_id: row?.collectionId || null,
        organization_id: row?.organizationId || null,
        event_type: row?.type || null,
        created_at: validDate(row?.createdAt),
        payload: row || {}
      }));

      // Upsert only changed records. Unchanged JSONB payloads and indexed columns
      // are left untouched, preserving imported_at and avoiding needless writes.
      await client.query(
        `
        INSERT INTO organizations(id,admin_id,payload)
        SELECT id,admin_id,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,admin_id text,payload jsonb)
        ON CONFLICT(id) DO UPDATE SET admin_id=EXCLUDED.admin_id,payload=EXCLUDED.payload
        WHERE (organizations.admin_id,organizations.payload) IS DISTINCT FROM (EXCLUDED.admin_id,EXCLUDED.payload)
      `,
        [JSON.stringify(orgRows)]
      );
      await client.query(
        `
        INSERT INTO users(id,organization_id,role,payload)
        SELECT id,organization_id,role,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,organization_id text,role text,payload jsonb)
        ON CONFLICT(id) DO UPDATE SET organization_id=EXCLUDED.organization_id,
          role=COALESCE(users.role,EXCLUDED.role),
          payload=CASE WHEN users.role IS NULL THEN EXCLUDED.payload
            ELSE jsonb_set(EXCLUDED.payload,'{role}',to_jsonb(users.role)) END
        WHERE (users.organization_id,users.role,users.payload) IS DISTINCT FROM
          (EXCLUDED.organization_id,COALESCE(users.role,EXCLUDED.role),
            CASE WHEN users.role IS NULL THEN EXCLUDED.payload
              ELSE jsonb_set(EXCLUDED.payload,'{role}',to_jsonb(users.role)) END)
      `,
        [JSON.stringify(userRows)]
      );
      await client.query(
        `
        INSERT INTO clients(id,organization_id,payload)
        SELECT id,organization_id,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,organization_id text,payload jsonb)
        ON CONFLICT(id) DO UPDATE SET organization_id=EXCLUDED.organization_id,
          payload=CASE WHEN clients.payload ? 'mergedInto' THEN clients.payload ELSE EXCLUDED.payload END
        WHERE clients.organization_id IS DISTINCT FROM EXCLUDED.organization_id
          OR (NOT (clients.payload ? 'mergedInto') AND clients.payload IS DISTINCT FROM EXCLUDED.payload)
      `,
        [JSON.stringify(clientRows)]
      );
      await client.query(
        `
        INSERT INTO collections(id,organization_id,owner_id,client_id,created_at,payload)
        SELECT id,organization_id,owner_id,client_id,created_at,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,organization_id text,owner_id text,client_id text,created_at timestamptz,payload jsonb)
        ON CONFLICT(id) DO UPDATE SET organization_id=EXCLUDED.organization_id,owner_id=EXCLUDED.owner_id,client_id=EXCLUDED.client_id,created_at=EXCLUDED.created_at,payload=EXCLUDED.payload
        WHERE (collections.organization_id,collections.owner_id,collections.client_id,collections.created_at,collections.payload)
          IS DISTINCT FROM (EXCLUDED.organization_id,EXCLUDED.owner_id,EXCLUDED.client_id,EXCLUDED.created_at,EXCLUDED.payload)
      `,
        [JSON.stringify(collectionRows)]
      );
      await client.query(
        `
        INSERT INTO analytics_shares(id,collection_id,organization_id,client_id,created_at,payload)
        SELECT id,collection_id,organization_id,client_id,created_at,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,collection_id text,organization_id text,client_id text,created_at timestamptz,payload jsonb)
        ON CONFLICT(id) DO UPDATE SET collection_id=EXCLUDED.collection_id,organization_id=EXCLUDED.organization_id,
          client_id=CASE WHEN EXISTS (SELECT 1 FROM crm_deal_collections dc WHERE dc.share_id=analytics_shares.id AND dc.organization_id=analytics_shares.organization_id)
            THEN analytics_shares.client_id ELSE EXCLUDED.client_id END,
          created_at=EXCLUDED.created_at,payload=EXCLUDED.payload
        WHERE (analytics_shares.collection_id,analytics_shares.organization_id,analytics_shares.created_at,analytics_shares.payload)
          IS DISTINCT FROM (EXCLUDED.collection_id,EXCLUDED.organization_id,EXCLUDED.created_at,EXCLUDED.payload)
          OR (NOT EXISTS (SELECT 1 FROM crm_deal_collections dc WHERE dc.share_id=analytics_shares.id AND dc.organization_id=analytics_shares.organization_id)
            AND analytics_shares.client_id IS DISTINCT FROM EXCLUDED.client_id)
      `,
        [JSON.stringify(shareRows)]
      );
      await client.query(
        `
        INSERT INTO analytics_events(id,share_id,collection_id,organization_id,event_type,created_at,payload)
        SELECT id,share_id,collection_id,organization_id,event_type,created_at,payload FROM jsonb_to_recordset($1::jsonb) AS x(id text,share_id text,collection_id text,organization_id text,event_type text,created_at timestamptz,payload jsonb)
        ON CONFLICT(id) DO UPDATE SET share_id=EXCLUDED.share_id,collection_id=EXCLUDED.collection_id,organization_id=EXCLUDED.organization_id,event_type=EXCLUDED.event_type,created_at=EXCLUDED.created_at,payload=EXCLUDED.payload
        WHERE (analytics_events.share_id,analytics_events.collection_id,analytics_events.organization_id,analytics_events.event_type,analytics_events.created_at,analytics_events.payload)
          IS DISTINCT FROM (EXCLUDED.share_id,EXCLUDED.collection_id,EXCLUDED.organization_id,EXCLUDED.event_type,EXCLUDED.created_at,EXCLUDED.payload)
      `,
        [JSON.stringify(eventRows)]
      );

      // Remove only rows whose IDs disappeared from the in-memory snapshot.
      // Empty ID arrays intentionally delete all rows in that specific table.
      await client.query("DELETE FROM organizations WHERE NOT (id = ANY($1::text[]))", [orgRows.map((row) => row.id)]);
      await client.query("DELETE FROM users WHERE NOT (id = ANY($1::text[]))", [userRows.map((row) => row.id)]);
      await client.query(
        `DELETE FROM clients c
         WHERE NOT (c.id = ANY($1::text[])) AND NOT (c.payload ? 'mergedInto')
           AND NOT EXISTS (SELECT 1 FROM crm_client_profiles p WHERE p.client_id=c.id AND p.organization_id=c.organization_id)
           AND NOT EXISTS (SELECT 1 FROM crm_deals d WHERE d.client_id=c.id AND d.organization_id=c.organization_id)
           AND NOT EXISTS (SELECT 1 FROM crm_tasks t WHERE t.client_id=c.id AND t.organization_id=c.organization_id)
           AND NOT EXISTS (SELECT 1 FROM crm_events e WHERE e.client_id=c.id AND e.organization_id=c.organization_id)
           AND NOT EXISTS (SELECT 1 FROM crm_deal_collections dc WHERE dc.client_id=c.id AND dc.organization_id=c.organization_id)
           AND NOT EXISTS (SELECT 1 FROM analytics_shares s WHERE s.client_id=c.id AND s.organization_id=c.organization_id)`,
        [clientRows.map((row) => row.id)]
      );
      await client.query("DELETE FROM collections WHERE NOT (id = ANY($1::text[]))", [
        collectionRows.map((row) => row.id)
      ]);
      await client.query(
        "DELETE FROM analytics_shares s WHERE NOT (s.id = ANY($1::text[])) AND NOT EXISTS (SELECT 1 FROM crm_deal_collections dc WHERE dc.share_id=s.id AND dc.organization_id=s.organization_id) AND NOT EXISTS (SELECT 1 FROM crm_events e WHERE e.share_id=s.id AND e.organization_id=s.organization_id)",
        [shareRows.map((row) => row.id)]
      );
      await client.query("DELETE FROM analytics_events WHERE NOT (id = ANY($1::text[]))", [
        eventRows.map((row) => row.id)
      ]);

      if (options.organizationDeletion) {
        const deletion = options.organizationDeletion;
        await client.query("DELETE FROM organization_notifications WHERE organization_id=$1", [
          deletion.organizationId
        ]);
        await client.query("DELETE FROM notification_deliveries WHERE organization_id=$1", [deletion.organizationId]);
        // Keep trial eligibility after deletion so the same customer cannot reset the trial.
        await client.query("UPDATE trial_registry SET organization_id=NULL WHERE organization_id=$1", [
          deletion.organizationId
        ]);
        await client.query(
          "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,'organization_deleted',$3,$4,$5::jsonb,$6) ON CONFLICT(event_key) DO NOTHING",
          [
            deletion.eventId,
            deletion.organizationId,
            "Создатель удалил организацию «" + deletion.organizationName + "»",
            deletion.actorUserId,
            JSON.stringify(deletion),
            "organization-deleted:" + deletion.organizationId + ":" + deletion.deletedAt
          ]
        );
      }

      await client.query(
        "INSERT INTO app_state(id,payload,updated_at) VALUES('legacy',$1::jsonb,NOW()) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload,updated_at=NOW() WHERE app_state.payload IS DISTINCT FROM EXCLUDED.payload",
        [JSON.stringify(state)]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  // The role is authoritative in users.role, not in an older queued app-state snapshot.
  // Change the indexed role, JSON payload and journal event in the same transaction.
  async changeOrganizationRole({ organizationId, actorId, targetId, role, expectedRole }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `SELECT id,role,payload,organization_id FROM users
         WHERE organization_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE`,
        [organizationId, [actorId, targetId]]
      );
      const actor = result.rows.find((row) => row.id === actorId);
      const target = result.rows.find((row) => row.id === targetId);
      let outcome;
      if (!actor || actor.role !== "admin" || actor.payload?.disabled)
        outcome = { status: 403, error: "Доступно только администратору" };
      else if (targetId === organizationId)
        outcome = { status: 403, error: "Роль основного администратора изменить нельзя" };
      else if (!target || !["manager", "admin"].includes(target.role) || target.payload?.disabled)
        outcome = { status: 404, error: "Сотрудник не найден" };
      else if (target.role !== expectedRole)
        outcome = { status: 409, error: "Роль уже изменена. Обновите список сотрудников." };
      else if (target.role === role) outcome = { status: 200, changed: false };
      else {
        const time = new Date().toISOString();
        await client.query(
          "UPDATE users SET role=$1,payload=jsonb_set(payload,'{role}',to_jsonb($1::text)) WHERE id=$2 AND organization_id=$3 AND id<>organization_id",
          [role, targetId, organizationId]
        );
        await client.query(
          "INSERT INTO system_events(id,organization_id,event_type,description,actor_user_id,payload,event_key) VALUES($1,$2,'organization_user_role_changed',$3,$4,$5::jsonb,$6)",
          [
            crypto.randomBytes(12).toString("hex"),
            organizationId,
            "Изменена роль сотрудника организации",
            actorId,
            JSON.stringify({ targetUserId: targetId, previousRole: target.role, newRole: role, changedAt: time }),
            "organization-user-role:" + crypto.randomUUID()
          ]
        );
        outcome = { status: 200, changed: true };
      }
      await client.query("COMMIT");
      return outcome;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  async close() {
    await this.pool.end();
  }
}
module.exports = { PostgresStore };
