"use strict";

const crypto = require("crypto");

function makeId(prefix) { return prefix + "_" + crypto.randomBytes(12).toString("hex"); }
function object(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function normalizePhone(value) { return String(value || "").replace(/\D/g, ""); }
function normalizeEmail(value) { return String(value || "").trim().toLowerCase(); }

async function processInboxItem(pool, item) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const locked = await db.query("SELECT * FROM crm_inbox WHERE id=$1 AND organization_id=$2 AND status='processing' FOR UPDATE",
      [item.id, item.organization_id]);
    if (!locked.rowCount) { await db.query("ROLLBACK"); return; }
    const row = locked.rows[0];
    const payload = object(row.payload);
    const contact = object(payload.client || payload.contact || payload.customer || payload);
    const name = String(contact.name || contact.fullName || "").trim().slice(0, 150);
    const phone = String(contact.phone || "").trim().slice(0, 80);
    const email = String(contact.email || "").trim().slice(0, 150);
    const phoneDigits = normalizePhone(phone);
    const emailNormalized = normalizeEmail(email);
    let clientId = payload.existingClientId || null;

    if (clientId) {
      const known = await db.query("SELECT id FROM clients WHERE id=$1 AND organization_id=$2", [clientId, row.organization_id]);
      if (!known.rowCount) clientId = null;
    }
    if (!clientId && (phoneDigits || emailNormalized)) {
      const matches = await db.query(
        `SELECT id FROM clients WHERE organization_id=$1 AND (
          ($2<>'' AND regexp_replace(coalesce(payload->>'phone',''),'[^0-9]','','g')=$2)
          OR ($3<>'' AND lower(coalesce(payload->>'email',''))=$3)
        ) ORDER BY id LIMIT 3`,
        [row.organization_id, phoneDigits, emailNormalized]
      );
      if (matches.rowCount > 1) {
        await db.query("UPDATE crm_inbox SET status='manual_review',last_error='Найдено несколько клиентов с совпадающими контактами',locked_at=NULL,updated_at=NOW() WHERE id=$1", [row.id]);
        await db.query("COMMIT");
        return;
      }
      clientId = matches.rows[0]?.id || null;
    }
    if (!clientId) {
      if (!name && !phoneDigits && !emailNormalized) throw new Error("В заявке отсутствуют контакты клиента");
      clientId = makeId("client");
      await db.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)",
        [clientId, row.organization_id, JSON.stringify({ name, phone, email, createdAt: new Date().toISOString(), source: "website_request" })]);
    }

    let managerId = payload.managerId ? String(payload.managerId) : null;
    if (managerId) {
      const manager = await db.query("SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role='manager'", [managerId, row.organization_id]);
      if (!manager.rowCount) managerId = null;
    }
    const shareId = row.share_id || null;
    let deal = null;
    if (shareId) {
      const existing = await db.query(
        `SELECT d.id,d.stage,d.manager_id FROM crm_deals d
         JOIN crm_deal_collections dc ON dc.deal_id=d.id AND dc.organization_id=d.organization_id
         WHERE d.organization_id=$1 AND d.client_id=$2 AND dc.share_id=$3
           AND d.stage NOT IN ('completed','refused')
         ORDER BY d.updated_at DESC LIMIT 1 FOR UPDATE OF d`,
        [row.organization_id, clientId, shareId]
      );
      deal = existing.rows[0] || null;
    }
    if (!deal) {
      const dealId = makeId("crm_deal");
      const offer = object(payload.offer);
      await db.query(
        "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,destination,source) VALUES($1,$2,$3,$4,'new_lead',$5,'website_request')",
        [dealId, row.organization_id, clientId, managerId, String(offer.destination || offer.hotel || payload.collectionTitle || "").trim().slice(0, 200) || null]
      );
      deal = { id: dealId, stage: "new_lead", manager_id: managerId };
      if (Object.keys(offer).length) {
        await db.query("INSERT INTO crm_deal_tour(id,organization_id,deal_id,snapshot,copied_at) VALUES($1,$2,$3,$4::jsonb,NOW())",
          [makeId("crm_tour"), row.organization_id, dealId, JSON.stringify(offer)]);
      }
      const dedupeKey = "inbox-contact:" + row.dedupe_key;
      await db.query(
        "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,type,text,due_at,source,dedupe_key) VALUES($1,$2,$3,$4,$5,'call','Связаться',NOW()+INTERVAL '1 hour','inbox',$6) ON CONFLICT (organization_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING",
        [makeId("crm_task"), row.organization_id, dealId, clientId, managerId, dedupeKey]
      );
    } else {
      await db.query("INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'request_repeated',NULL,'inbox',$6::jsonb)",
        [makeId("crm_event"), row.organization_id, deal.id, clientId, shareId, JSON.stringify({ requestId: row.request_id, dedupeKey: row.dedupe_key })]);
    }

    if (shareId) {
      const share = await db.query("SELECT collection_id,payload FROM analytics_shares WHERE id=$1 AND organization_id=$2", [shareId, row.organization_id]);
      if (share.rowCount) {
        const collection = share.rows[0].collection_id ? await db.query("SELECT payload FROM collections WHERE id=$1 AND organization_id=$2", [share.rows[0].collection_id, row.organization_id]) : { rows: [] };
        const title = String(object(collection.rows[0]?.payload).title || object(collection.rows[0]?.payload).name || payload.collectionTitle || "Подборка").slice(0, 300);
        await db.query(
          "INSERT INTO crm_deal_collections(id,organization_id,deal_id,client_id,share_id,collection_id,title_snapshot,sent_at,channel) VALUES($1,$2,$3,$4,$5,$6,$7,NOW(),'website_request') ON CONFLICT(deal_id,share_id) DO NOTHING",
          [makeId("crm_collection"), row.organization_id, deal.id, clientId, shareId, share.rows[0].collection_id, title]
        );
      }
    }

    await db.query("INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'request_received',NULL,'inbox',$6::jsonb)",
      [makeId("crm_event"), row.organization_id, deal.id, clientId, shareId, JSON.stringify({ requestId: row.request_id, dedupeKey: row.dedupe_key, existingDeal: !!(deal && deal.id) })]);
    await db.query("UPDATE crm_inbox SET status='processed',processed_at=NOW(),last_error=NULL,locked_at=NULL,version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2",
      [row.id, row.organization_id]);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    const attempts = Number(item.attempts || 1);
    const terminal = attempts >= 5;
    const delaySeconds = Math.min(3600, 60 * Math.pow(2, Math.max(0, attempts - 1)));
    await pool.query(
      "UPDATE crm_inbox SET status=$1,last_error=$2,next_attempt_at=CASE WHEN $1='failed' THEN NOW()+($3::text||' seconds')::interval ELSE NULL END,locked_at=NULL,updated_at=NOW() WHERE id=$4 AND organization_id=$5 AND status='processing'",
      [terminal ? "manual_review" : "failed", String(error.message || "Inbox processing failed").slice(0, 2000), delaySeconds, item.id, item.organization_id]
    ).catch(updateError => console.error("CRM inbox retry update failed:", updateError.message));
  } finally { db.release(); }
}

async function runCrmWorker({ pool }) {
  const lock = await pool.query("SELECT pg_try_advisory_lock(72419031) AS locked");
  if (!lock.rows[0]?.locked) return { skipped: true, processed: 0 };
  let processed = 0;
  try {
    await pool.query("DELETE FROM crm_drafts WHERE expires_at<=NOW()");
    await pool.query(
      "UPDATE crm_inbox SET status='failed',next_attempt_at=NOW(),locked_at=NULL,last_error=COALESCE(last_error,'Обработка прервана перезапуском сервера'),updated_at=NOW() WHERE status='processing' AND locked_at<NOW()-INTERVAL '5 minutes'"
    );
    const db = await pool.connect();
    let items;
    try {
      await db.query("BEGIN");
      const selected = await db.query(
        "SELECT id,organization_id,attempts FROM crm_inbox WHERE status IN ('pending','failed') AND (next_attempt_at IS NULL OR next_attempt_at<=NOW()) ORDER BY created_at,id LIMIT 25 FOR UPDATE SKIP LOCKED"
      );
      items = selected.rows;
      for (const item of items) {
        await db.query("UPDATE crm_inbox SET status='processing',attempts=attempts+1,locked_at=NOW(),updated_at=NOW() WHERE id=$1 AND organization_id=$2", [item.id, item.organization_id]);
        item.attempts = Number(item.attempts || 0) + 1;
      }
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    } finally { db.release(); }
    for (const item of items) {
      await processInboxItem(pool, item);
      processed++;
    }
    return { skipped: false, processed };
  } finally {
    await pool.query("SELECT pg_advisory_unlock(72419031)").catch(() => {});
  }
}

module.exports = { runCrmWorker, processInboxItem };
