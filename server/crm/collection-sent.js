"use strict";

const crypto = require("crypto");

function makeId(prefix) { return prefix + "_" + crypto.randomBytes(12).toString("hex"); }

// Records a successfully emailed collection in the CRM. The newest open deal of the
// recipient gets the collection link and, if it is still a new lead, moves to
// "collection_sent" (ТЗ v1.5, раздел 6). Without an open deal only a client event is kept.
async function recordCollectionSent(pool, { organizationId, clientId, shareId, collectionId, title, actorId, recipient, sentAt }) {
  const sentAtIso = sentAt || new Date().toISOString();
  const collectionTitle = String(title || "Подборка").slice(0, 300);
  const eventPayload = { collectionId, title: collectionTitle, sentAt: sentAtIso, channel: "email", recipient };
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const deal = await db.query(
      "SELECT id,stage,version,manager_id,source,destination,sale_amount FROM crm_deals WHERE organization_id=$1 AND client_id=$2 AND stage NOT IN ('completed','refused') ORDER BY updated_at DESC LIMIT 1 FOR UPDATE",
      [organizationId, clientId]
    );
    if (!deal.rowCount) {
      await db.query(
        "INSERT INTO crm_events(id,organization_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'collection_sent',$5,'email',$6::jsonb)",
        [makeId("crm_event"), organizationId, clientId, shareId, actorId, JSON.stringify(eventPayload)]
      );
      await db.query("COMMIT");
      return { dealId: null, stageChanged: false };
    }
    const row = deal.rows[0];
    await db.query(
      "INSERT INTO crm_deal_collections(id,organization_id,deal_id,client_id,share_id,collection_id,title_snapshot,sent_at,channel) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'email') ON CONFLICT(deal_id,share_id) DO UPDATE SET sent_at=EXCLUDED.sent_at,channel=EXCLUDED.channel,title_snapshot=EXCLUDED.title_snapshot,updated_at=NOW()",
      [makeId("crm_collection"), organizationId, row.id, clientId, shareId, collectionId, collectionTitle, sentAtIso]
    );
    await db.query(
      "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'collection_sent',$6,'email',$7::jsonb)",
      [makeId("crm_event"), organizationId, row.id, clientId, shareId, actorId, JSON.stringify(eventPayload)]
    );
    let stageChanged = false;
    if (row.stage === "new_lead") {
      const updated = await db.query(
        "UPDATE crm_deals SET stage='collection_sent',version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2 AND stage='new_lead' RETURNING version",
        [row.id, organizationId]
      );
      if (updated.rowCount) {
        stageChanged = true;
        await db.query(
          "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'deal_stage_changed',$6,'system',$7::jsonb)",
          [makeId("crm_event"), organizationId, row.id, clientId, shareId, actorId, JSON.stringify({
            previousStage: "new_lead", newStage: "collection_sent", reason: "Подборка отправлена по email",
            trigger: "collection_email", channel: "email", version: updated.rows[0].version,
            saleAmount: row.sale_amount == null ? null : Number(row.sale_amount),
            managerId: row.manager_id || null, source: row.source || null, destination: row.destination || null
          })]
        );
      }
    }
    await db.query("COMMIT");
    return { dealId: row.id, stageChanged };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

module.exports = { recordCollectionSent };
