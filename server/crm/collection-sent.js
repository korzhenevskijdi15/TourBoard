"use strict";

const crypto = require("crypto");

function makeId(prefix) {
  return prefix + "_" + crypto.randomBytes(12).toString("hex");
}

// Records a collection sent to a client (by email or by a tracked messenger link) in the CRM.
// The newest open deal of the recipient gets the collection link and, if it is still a new lead,
// moves to "collection_sent" (ТЗ v1.5, раздел 6). Without an open deal a new deal is created
// for the client, with the author of the collection as the responsible manager.
async function recordCollectionSent(
  pool,
  { organizationId, clientId, shareId, collectionId, title, actorId, recipient, sentAt, channel, managerId }
) {
  const sentAtIso = sentAt || new Date().toISOString();
  const collectionTitle = String(title || "Подборка").slice(0, 300);
  const sendChannel = String(channel || "email").slice(0, 40);
  const eventPayload = {
    collectionId,
    title: collectionTitle,
    sentAt: sentAtIso,
    channel: sendChannel,
    recipient: recipient || null
  };
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const deal = await db.query(
      "SELECT id,stage,version,manager_id,source,destination,sale_amount FROM crm_deals WHERE organization_id=$1 AND client_id=$2 AND stage NOT IN ('completed','refused') ORDER BY updated_at DESC LIMIT 1 FOR UPDATE",
      [organizationId, clientId]
    );
    let created = false;
    if (!deal.rowCount) {
      let responsible = managerId ? String(managerId) : null;
      if (responsible) {
        const manager = await db.query(
          "SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role IN ('manager','admin') AND id<>organization_id AND COALESCE((payload->>'disabled')::boolean,FALSE)=FALSE",
          [responsible, organizationId]
        );
        if (!manager.rowCount) responsible = null;
      }
      const dealId = makeId("crm_deal");
      const inserted = await db.query(
        "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,destination,source) VALUES($1,$2,$3,$4,'new_lead',$5,'collection') RETURNING id,stage,version,manager_id,source,destination,sale_amount",
        [dealId, organizationId, clientId, responsible, collectionTitle.slice(0, 200)]
      );
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'deal_created',$6,'system',$7::jsonb)",
        [
          makeId("crm_event"),
          organizationId,
          dealId,
          clientId,
          shareId,
          actorId,
          JSON.stringify({ trigger: "collection_sent", collectionId, title: collectionTitle, managerId: responsible })
        ]
      );
      deal.rows = inserted.rows;
      created = true;
    }
    const row = deal.rows[0];
    // The link made when the collection was saved gets its share; otherwise a new link is added.
    const savedLink = collectionId
      ? await db.query(
          "UPDATE crm_deal_collections SET share_id=$1,sent_at=$2,channel=$3,title_snapshot=$4,updated_at=NOW() WHERE deal_id=$5 AND organization_id=$6 AND collection_id=$7 AND share_id IS NULL RETURNING id",
          [shareId, sentAtIso, sendChannel, collectionTitle, row.id, organizationId, collectionId]
        )
      : { rowCount: 0 };
    if (!savedLink.rowCount) {
      await db.query(
        "INSERT INTO crm_deal_collections(id,organization_id,deal_id,client_id,share_id,collection_id,title_snapshot,sent_at,channel) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(deal_id,share_id) DO UPDATE SET sent_at=EXCLUDED.sent_at,channel=EXCLUDED.channel,title_snapshot=EXCLUDED.title_snapshot,updated_at=NOW()",
        [
          makeId("crm_collection"),
          organizationId,
          row.id,
          clientId,
          shareId,
          collectionId,
          collectionTitle,
          sentAtIso,
          sendChannel
        ]
      );
    }
    await db.query(
      "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'collection_sent',$6,$7,$8::jsonb)",
      [
        makeId("crm_event"),
        organizationId,
        row.id,
        clientId,
        shareId,
        actorId,
        sendChannel,
        JSON.stringify(eventPayload)
      ]
    );
    let stageChanged = false;
    // Sending a collection moves a new lead to "collection_sent".
    if (row.stage === "new_lead") {
      const updated = await db.query(
        "UPDATE crm_deals SET stage='collection_sent',version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2 AND stage='new_lead' RETURNING version",
        [row.id, organizationId]
      );
      if (updated.rowCount) {
        stageChanged = true;
        await db.query(
          "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'deal_stage_changed',$6,'system',$7::jsonb)",
          [
            makeId("crm_event"),
            organizationId,
            row.id,
            clientId,
            shareId,
            actorId,
            JSON.stringify({
              previousStage: "new_lead",
              newStage: "collection_sent",
              reason: sendChannel === "email" ? "Подборка отправлена по email" : "Подборка отправлена ссылкой",
              trigger: "collection_" + sendChannel,
              channel: sendChannel,
              version: updated.rows[0].version,
              saleAmount: row.sale_amount == null ? null : Number(row.sale_amount),
              managerId: row.manager_id || null,
              source: row.source || null,
              destination: row.destination || null
            })
          ]
        );
      }
    }
    await db.query("COMMIT");
    return { dealId: row.id, stageChanged, created };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

// A saved collection belongs to a client, so it starts a deal right away: the newest open deal
// of the client gets the collection, otherwise a new deal ("new_lead") is created with the author
// of the collection as the responsible manager. Saving again never creates a second deal or link.
async function recordCollectionSaved(pool, { organizationId, clientId, collectionId, title, actorId, managerId }) {
  const collectionTitle = String(title || "Подборка").slice(0, 300);
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // One deal per client at a time: serialize saves of the same client.
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      "crm-client-deal:" + organizationId + ":" + clientId
    ]);
    const open = await db.query(
      "SELECT id FROM crm_deals WHERE organization_id=$1 AND client_id=$2 AND stage NOT IN ('completed','refused') ORDER BY updated_at DESC LIMIT 1 FOR UPDATE",
      [organizationId, clientId]
    );
    let dealId = open.rows[0]?.id || null;
    let created = false;
    if (!dealId) {
      let responsible = managerId ? String(managerId) : null;
      if (responsible) {
        const manager = await db.query(
          "SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role IN ('manager','admin') AND id<>organization_id AND COALESCE((payload->>'disabled')::boolean,FALSE)=FALSE",
          [responsible, organizationId]
        );
        if (!manager.rowCount) responsible = null;
      }
      dealId = makeId("crm_deal");
      await db.query(
        "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,destination,source) VALUES($1,$2,$3,$4,'new_lead',$5,'collection')",
        [dealId, organizationId, clientId, responsible, collectionTitle.slice(0, 200)]
      );
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'deal_created',$5,'system',$6::jsonb)",
        [
          makeId("crm_event"),
          organizationId,
          dealId,
          clientId,
          actorId || null,
          JSON.stringify({ trigger: "collection_saved", collectionId, title: collectionTitle, managerId: responsible })
        ]
      );
      created = true;
    }
    const linked = await db.query(
      "SELECT 1 FROM crm_deal_collections WHERE deal_id=$1 AND organization_id=$2 AND collection_id=$3 LIMIT 1",
      [dealId, organizationId, collectionId]
    );
    let attached = false;
    if (!linked.rowCount) {
      await db.query(
        "INSERT INTO crm_deal_collections(id,organization_id,deal_id,client_id,share_id,collection_id,title_snapshot) VALUES($1,$2,$3,$4,NULL,$5,$6)",
        [makeId("crm_collection"), organizationId, dealId, clientId, collectionId, collectionTitle]
      );
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'collection_saved',$5,'system',$6::jsonb)",
        [
          makeId("crm_event"),
          organizationId,
          dealId,
          clientId,
          actorId || null,
          JSON.stringify({ collectionId, title: collectionTitle })
        ]
      );
      attached = true;
    } else {
      await db.query(
        "UPDATE crm_deal_collections SET title_snapshot=$1,updated_at=NOW() WHERE deal_id=$2 AND organization_id=$3 AND collection_id=$4",
        [collectionTitle, dealId, organizationId, collectionId]
      );
    }
    await db.query("COMMIT");
    return { dealId, created, attached };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

// Варианты дописаны в уже сохранённую подборку: запись в истории сделки, к которой привязана подборка
// (последней по времени привязки), без новой сделки и задач. Возвращает id сделки или null, если привязки нет.
async function recordCollectionOffersAdded(
  pool,
  { organizationId, clientId, collectionId, title, actorId, added, total }
) {
  const linked = await pool.query(
    "SELECT deal_id FROM crm_deal_collections WHERE organization_id=$1 AND collection_id=$2 ORDER BY created_at DESC LIMIT 1",
    [organizationId, collectionId]
  );
  const dealId = linked.rows[0]?.deal_id || null;
  if (!dealId) return null;
  await pool.query(
    "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,'collection_offers_added',$5,'system',$6::jsonb)",
    [
      makeId("crm_event"),
      organizationId,
      dealId,
      clientId,
      actorId || null,
      JSON.stringify({ collectionId, title: String(title || "Подборка").slice(0, 300), added, total })
    ]
  );
  return dealId;
}

module.exports = { recordCollectionSent, recordCollectionSaved, recordCollectionOffersAdded };
