"use strict";

const crypto = require("crypto");
const { captureFinancialSnapshots } = require("./financial-snapshots");

function makeId(prefix) {
  return prefix + "_" + crypto.randomBytes(12).toString("hex");
}
function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
// Last 10 digits, so +7 900..., 8 900... and 900... are the same number (as in the CRM duplicate check).
function normalizePhone(value) {
  return String(value || "")
    .replace(/\D/g, "")
    .slice(-10);
}
function normalizeEmail(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

// Start date of the chosen offer (ISO yyyy-mm-dd), from "2027-01-15" or "15.01.2027".
function offerStartDate(offer) {
  const raw = String(offer?.dateFrom || offer?.departureDate || offer?.date || "").trim();
  let m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  let iso = null;
  if (m) iso = m[1] + "-" + m[2] + "-" + m[3];
  else {
    m = raw.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
    if (m) iso = m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0");
  }
  if (!iso) return null;
  const parsed = new Date(iso + "T00:00:00Z");
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

// Price of the chosen offer in kopecks, only for rouble prices ("245 000 ₽", "245000", "245 000,50 руб."), discount applied.
function offerPriceKopecks(offer) {
  const raw = String(offer?.price ?? "").trim();
  const currency = String(offer?.currency || "")
    .trim()
    .toUpperCase();
  if (!raw || (currency && currency !== "RUB")) return null;
  if (/[$€₸₺₾֏₴]|\b(?:USD|EUR|KZT|BYN|TRY|AED|GEL|AMD|UAH)\b/i.test(raw)) return null;
  const m = raw.match(/\d[\d\s\u00a0\u202f]*(?:[.,]\d{1,2})?/);
  if (!m) return null;
  let amount = Number(m[0].replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
  const discount = Math.min(100, Math.max(0, Number(offer?.discountPercent) || 0));
  if (discount > 0) amount = Math.round(amount * (1 - discount / 100));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const kopecks = Math.round(amount * 100);
  return Number.isSafeInteger(kopecks) ? kopecks : null;
}

// Return date: start date plus the number of nights.
function offerEndDate(offer) {
  const start = offerStartDate(offer);
  const nights = Number.parseInt(String(offer?.nights ?? "").replace(/\D/g, ""), 10);
  if (!start || !Number.isInteger(nights) || nights <= 0 || nights > 365) return null;
  const end = new Date(start + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + nights);
  return end.toISOString().slice(0, 10);
}

async function processInboxItem(pool, item) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const locked = await db.query(
      "SELECT * FROM crm_inbox WHERE id=$1 AND organization_id=$2 AND status='processing' FOR UPDATE",
      [item.id, item.organization_id]
    );
    if (!locked.rowCount) {
      await db.query("ROLLBACK");
      return;
    }
    const row = locked.rows[0];
    const payload = object(row.payload);
    const contact = object(payload.client || payload.contact || payload.customer || payload);
    const name = String(contact.name || contact.fullName || "")
      .trim()
      .slice(0, 150);
    const phone = String(contact.phone || "")
      .trim()
      .slice(0, 80);
    const email = String(contact.email || "")
      .trim()
      .slice(0, 150);
    const phoneDigits = normalizePhone(phone);
    const emailNormalized = normalizeEmail(email);
    let shareId = row.share_id || null;
    let shareClientId = null;
    let shareCollectionId = payload.collectionId || null;
    if (shareId) {
      const share = await db.query(
        "SELECT client_id,collection_id FROM analytics_shares WHERE id=$1 AND organization_id=$2",
        [shareId, row.organization_id]
      );
      if (share.rowCount) {
        shareClientId = share.rows[0].client_id || null;
        shareCollectionId = share.rows[0].collection_id || shareCollectionId;
      } else shareId = null;
    }
    if (!shareId && shareCollectionId) {
      const generalShare = await db.query(
        "SELECT id,client_id FROM analytics_shares WHERE collection_id=$1 AND organization_id=$2 AND (client_id IS NULL OR client_id=$3) ORDER BY created_at DESC LIMIT 1",
        [shareCollectionId, row.organization_id, payload.existingClientId || null]
      );
      if (generalShare.rowCount) {
        shareId = generalShare.rows[0].id;
        shareClientId = generalShare.rows[0].client_id || null;
      }
    }

    // The collection was made for a specific client. If that client already has an open deal,
    // a booking request from this collection belongs to it, even when the contacts typed in the form differ.
    let anchorDeal = null;
    const anchorClientId = shareClientId || payload.existingClientId || null;
    if (anchorClientId) {
      const anchored = await db.query(
        `SELECT d.id,d.stage,d.manager_id,d.client_id FROM crm_deals d
         WHERE d.organization_id=$1 AND d.client_id=$2 AND d.stage NOT IN ('completed','refused')
         ORDER BY EXISTS(SELECT 1 FROM crm_deal_collections dc WHERE dc.deal_id=d.id AND dc.collection_id=$3) DESC,d.updated_at DESC
         LIMIT 1 FOR UPDATE OF d`,
        [row.organization_id, anchorClientId, shareCollectionId]
      );
      anchorDeal = anchored.rows[0] || null;
    }

    let clientId = anchorDeal ? anchorDeal.client_id : null;
    if (!clientId && (phoneDigits || emailNormalized)) {
      const matches = await db.query(
        `SELECT id FROM clients WHERE organization_id=$1 AND (
          ($2<>'' AND right(regexp_replace(coalesce(payload->>'phone',''),'[^0-9]','','g'),10)=$2)
          OR ($3<>'' AND lower(coalesce(payload->>'email',''))=$3)
        ) ORDER BY id LIMIT 3`,
        [row.organization_id, phoneDigits, emailNormalized]
      );
      if (matches.rowCount > 1) {
        await db.query(
          "UPDATE crm_inbox SET status='manual_review',last_error='Найдено несколько клиентов с совпадающими контактами',locked_at=NULL,updated_at=NOW() WHERE id=$1",
          [row.id]
        );
        await db.query(
          "INSERT INTO crm_events(id,organization_id,type,source,payload) VALUES($1,$2,'inbox_manual_review_required','signal',$3::jsonb)",
          [
            makeId("crm_event"),
            row.organization_id,
            JSON.stringify({ inboxId: row.id, requestId: row.request_id, reason: "ambiguous_client_match" })
          ]
        );
        await db.query("COMMIT");
        return;
      }
      clientId = matches.rows[0]?.id || null;
    }
    if (!clientId && !phoneDigits && !emailNormalized && shareClientId) {
      const recipient = await db.query("SELECT id FROM clients WHERE id=$1 AND organization_id=$2", [
        shareClientId,
        row.organization_id
      ]);
      clientId = recipient.rows[0]?.id || null;
    }
    const linkForwarded = !!(shareClientId && clientId && shareClientId !== clientId);
    if (!clientId) {
      if (!name && !phoneDigits && !emailNormalized) throw new Error("В заявке отсутствуют контакты клиента");
      clientId = makeId("client");
      await db.query("INSERT INTO clients(id,organization_id,payload) VALUES($1,$2,$3::jsonb)", [
        clientId,
        row.organization_id,
        JSON.stringify({ name, phone, email, createdAt: new Date().toISOString(), source: "website_request" })
      ]);
    }

    let managerId = payload.managerId ? String(payload.managerId) : null;
    if (managerId) {
      const manager = await db.query(
        "SELECT id FROM users WHERE id=$1 AND organization_id=$2 AND role IN ('manager','admin') AND id<>organization_id AND COALESCE((payload->>'disabled')::boolean,FALSE)=FALSE",
        [managerId, row.organization_id]
      );
      if (!manager.rowCount) managerId = null;
    }
    let deal = anchorDeal ? { id: anchorDeal.id, stage: anchorDeal.stage, manager_id: anchorDeal.manager_id } : null;
    if (!deal && shareId) {
      const existing = await db.query(
        `SELECT d.id,d.stage,d.manager_id FROM crm_deals d
         JOIN crm_deal_collections dc ON dc.deal_id=d.id AND dc.organization_id=d.organization_id
         WHERE d.organization_id=$1 AND d.client_id=$2
           AND (($3::text IS NOT NULL AND dc.share_id=$3) OR ($4::text IS NOT NULL AND dc.collection_id=$4))
           AND d.stage NOT IN ('completed','refused')
         ORDER BY d.updated_at DESC LIMIT 1 FOR UPDATE OF d`,
        [row.organization_id, clientId, shareId, shareCollectionId]
      );
      deal = existing.rows[0] || null;
    }
    if (!deal) {
      // A repeated request from a client with any open deal does not create a second deal.
      const open = await db.query(
        "SELECT id,stage,manager_id FROM crm_deals WHERE organization_id=$1 AND client_id=$2 AND stage NOT IN ('completed','refused') ORDER BY updated_at DESC LIMIT 1 FOR UPDATE",
        [row.organization_id, clientId]
      );
      deal = open.rows[0] || null;
    }
    const existingDeal = !!deal;
    const offerForTask = object(payload.offer);
    const offerTitle = String(offerForTask.hotel || offerForTask.name || payload.collectionTitle || "")
      .trim()
      .slice(0, 150);
    if (!deal) {
      const dealId = makeId("crm_deal");
      const offer = object(payload.offer);
      await db.query(
        "INSERT INTO crm_deals(id,organization_id,client_id,manager_id,stage,destination,source,date_from,date_to,sale_amount) VALUES($1,$2,$3,$4,'new_lead',$5,$6,$7,$8,$9)",
        [
          dealId,
          row.organization_id,
          clientId,
          managerId,
          String(offer.destination || offer.hotel || payload.collectionTitle || "")
            .trim()
            .slice(0, 200) || null,
          linkForwarded ? "forwarded_share_request" : "website_request",
          offerStartDate(offer),
          offerEndDate(offer),
          offerPriceKopecks(offer)
        ]
      );
      deal = { id: dealId, stage: "new_lead", manager_id: managerId };
      if (Object.keys(offer).length) {
        await db.query(
          "INSERT INTO crm_deal_tour(id,organization_id,deal_id,snapshot,copied_at) VALUES($1,$2,$3,$4::jsonb,NOW())",
          [makeId("crm_tour"), row.organization_id, dealId, JSON.stringify(offer)]
        );
      }
      const dedupeKey = "inbox-contact:" + row.dedupe_key;
      await db.query(
        "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,type,text,due_at,source,dedupe_key) VALUES($1,$2,$3,$4,$5,'call','Связаться',NOW()+INTERVAL '1 hour','inbox',$6) ON CONFLICT (organization_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING",
        [makeId("crm_task"), row.organization_id, dealId, clientId, managerId, dedupeKey]
      );
    } else {
      await db.query(
        "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'request_repeated',NULL,'inbox',$6::jsonb)",
        [
          makeId("crm_event"),
          row.organization_id,
          deal.id,
          clientId,
          shareId,
          JSON.stringify({
            requestId: row.request_id,
            dedupeKey: row.dedupe_key,
            offer: offerTitle || null,
            offerIndex: Number.isInteger(payload.offerIndex) ? payload.offerIndex : null,
            contact: { name: name || null, phone: phone || null, email: email || null }
          })
        ]
      );
      await db.query(
        "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,type,text,due_at,source,dedupe_key) VALUES($1,$2,$3,$4,$5,'call',$6,NOW()+INTERVAL '1 hour','inbox',$7) ON CONFLICT (organization_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING",
        [
          makeId("crm_task"),
          row.organization_id,
          deal.id,
          clientId,
          deal.manager_id || null,
          ("Клиент хочет забронировать" + (offerTitle ? ": " + offerTitle : "") + ". Связаться").slice(0, 300),
          "inbox-repeat:" + row.dedupe_key
        ]
      );
      // The client picked a specific variant: copy it into the deal. Before booking the chosen variant
      // replaces dates and price; once the tour is booked only empty fields are filled.
      const fillFrom = offerStartDate(offerForTask),
        fillTo = offerEndDate(offerForTask),
        fillSale = offerPriceKopecks(offerForTask),
        fillDestination =
          String(offerForTask.destination || offerForTask.hotel || "")
            .trim()
            .slice(0, 200) || null;
      const beforeBooking = ["new_lead", "collection_sent", "discussion"].includes(deal.stage);
      if (fillFrom || fillTo || fillSale != null || fillDestination) {
        if (beforeBooking) {
          await db.query(
            `UPDATE crm_deals SET date_from=COALESCE($3::date,date_from),
               date_to=CASE WHEN $3::date IS NOT NULL OR $4::date IS NOT NULL THEN $4::date ELSE date_to END,
               sale_amount=COALESCE($5::bigint,sale_amount),destination=COALESCE(NULLIF(destination,''),$6),
               version=version+1,updated_at=NOW()
             WHERE id=$1 AND organization_id=$2`,
            [deal.id, row.organization_id, fillFrom, fillTo, fillSale, fillDestination]
          );
        } else {
          await db.query(
            `UPDATE crm_deals SET date_from=COALESCE(date_from,$3::date),date_to=CASE WHEN date_to IS NULL AND COALESCE(date_from,$3::date)=$3::date THEN $4::date ELSE date_to END,sale_amount=COALESCE(sale_amount,$5::bigint),
               version=version+1,updated_at=NOW()
             WHERE id=$1 AND organization_id=$2 AND ((date_from IS NULL AND $3::date IS NOT NULL) OR (date_to IS NULL AND $4::date IS NOT NULL) OR (sale_amount IS NULL AND $5::bigint IS NOT NULL))`,
            [deal.id, row.organization_id, fillFrom, fillTo, fillSale]
          );
        }
      }
      if (Object.keys(offerForTask).length) {
        await db.query(
          beforeBooking
            ? "INSERT INTO crm_deal_tour(id,organization_id,deal_id,snapshot,copied_at) VALUES($1,$2,$3,$4::jsonb,NOW()) ON CONFLICT(deal_id) DO UPDATE SET snapshot=EXCLUDED.snapshot,copied_at=EXCLUDED.copied_at,updated_at=NOW()"
            : "INSERT INTO crm_deal_tour(id,organization_id,deal_id,snapshot,copied_at) VALUES($1,$2,$3,$4::jsonb,NOW()) ON CONFLICT(deal_id) DO NOTHING",
          [makeId("crm_tour"), row.organization_id, deal.id, JSON.stringify(offerForTask)]
        );
      }
    }

    if (shareId) {
      const share = await db.query(
        "SELECT collection_id,payload FROM analytics_shares WHERE id=$1 AND organization_id=$2",
        [shareId, row.organization_id]
      );
      if (share.rowCount) {
        const collection = share.rows[0].collection_id
          ? await db.query("SELECT payload FROM collections WHERE id=$1 AND organization_id=$2", [
              share.rows[0].collection_id,
              row.organization_id
            ])
          : { rows: [] };
        const title = String(
          object(collection.rows[0]?.payload).title ||
            object(collection.rows[0]?.payload).name ||
            payload.collectionTitle ||
            "Подборка"
        ).slice(0, 300);
        const emailSent = await db.query(
          "SELECT MIN(created_at) AS sent_at FROM analytics_events WHERE organization_id=$1 AND share_id=$2 AND event_type='email_sent'",
          [row.organization_id, shareId]
        );
        const sentAt = emailSent.rows[0]?.sent_at || null;
        await db.query(
          "INSERT INTO crm_deal_collections(id,organization_id,deal_id,client_id,share_id,collection_id,title_snapshot,sent_at,channel) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(deal_id,share_id) DO NOTHING",
          [
            makeId("crm_collection"),
            row.organization_id,
            deal.id,
            clientId,
            shareId,
            share.rows[0].collection_id,
            title,
            sentAt,
            sentAt ? "email" : "website_link"
          ]
        );
      }
    }

    await db.query(
      "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,actor_id,source,payload) VALUES($1,$2,$3,$4,$5,'request_received',NULL,'inbox',$6::jsonb)",
      [
        makeId("crm_event"),
        row.organization_id,
        deal.id,
        clientId,
        shareId,
        JSON.stringify({
          requestId: row.request_id,
          dedupeKey: row.dedupe_key,
          linkForwarded,
          shareRecipientClientId: shareClientId,
          existingDeal
        })
      ]
    );
    await db.query(
      "UPDATE crm_inbox SET status='processed',processed_at=NOW(),last_error=NULL,locked_at=NULL,version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2",
      [row.id, row.organization_id]
    );
    await db.query("COMMIT");
    await notifyOrganization(
      pool,
      row.organization_id,
      "crm_booking_request",
      "Запрос на бронирование",
      [name || "Клиент", offerTitle].filter(Boolean).join(" · ") +
        (existingDeal ? " · по открытой заявке" : " · новая заявка"),
      { dealId: deal.id, clientId, managerId: deal.manager_id || null, shareId, collectionId: shareCollectionId }
    );
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    const attempts = Number(item.attempts || 1);
    const terminal = attempts >= 5;
    const delaySeconds = Math.min(3600, 60 * Math.pow(2, Math.max(0, attempts - 1)));
    await pool
      .query(
        "UPDATE crm_inbox SET status=$1,last_error=$2,next_attempt_at=CASE WHEN $1='failed' THEN NOW()+($3::text||' seconds')::interval ELSE NULL END,locked_at=NULL,updated_at=NOW() WHERE id=$4 AND organization_id=$5 AND status='processing'",
        [
          terminal ? "manual_review" : "failed",
          String(error.message || "Inbox processing failed").slice(0, 2000),
          delaySeconds,
          item.id,
          item.organization_id
        ]
      )
      .catch((updateError) => console.error("CRM inbox retry update failed:", updateError.message));
    if (terminal) {
      await pool
        .query(
          "INSERT INTO crm_events(id,organization_id,type,source,payload) VALUES($1,$2,'inbox_manual_review_required','signal',$3::jsonb)",
          [
            makeId("crm_event"),
            item.organization_id,
            JSON.stringify({
              inboxId: item.id,
              reason: "retry_limit_exceeded",
              lastError: String(error.message || "").slice(0, 1000)
            })
          ]
        )
        .catch(() => {});
    }
  } finally {
    db.release();
  }
}

async function createTask(pool, organizationId, dealId, clientId, assigneeId, type, text, dueAt, dedupeKey) {
  try {
    await pool.query(
      "INSERT INTO crm_tasks(id,organization_id,deal_id,client_id,assignee_id,type,text,due_at,source,dedupe_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'signal',$9) ON CONFLICT (organization_id,dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING",
      [
        makeId("crm_task"),
        organizationId,
        dealId || null,
        clientId || null,
        assigneeId || null,
        type,
        text,
        dueAt || null,
        dedupeKey
      ]
    );
  } catch (error) {
    console.error("CRM signal task creation failed:", dedupeKey, error.message);
  }
}

// Check a payment reminder again after locking the deal, just like finance writes do.
// A payment that arrives during the worker pass must not leave a new obsolete task.
async function createPaymentReminder(pool, organizationId, row) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const locked = await db.query(
      "SELECT id,client_id,manager_id FROM crm_deals WHERE organization_id=$1 AND id=$2 FOR UPDATE",
      [organizationId, row.deal_id]
    );
    if (locked.rowCount) {
      const due = await db.query(
        `SELECT p.direction,p.due_at FROM crm_payment_plans p
        JOIN crm_payment_plan_progress($1,$2) progress ON progress.plan_id=p.id
        WHERE p.organization_id=$1 AND p.deal_id=$2 AND p.id=$3 AND progress.balance>0
          AND p.due_at BETWEEN NOW() AND NOW()+INTERVAL '2 days'`,
        [organizationId, row.deal_id, row.id]
      );
      if (due.rowCount) {
        const plan = due.rows[0],
          deal = locked.rows[0];
        await createTask(
          db,
          organizationId,
          deal.id,
          deal.client_id,
          deal.manager_id,
          "payment",
          plan.direction === "customer_to_agency" ? "Напомнить об оплате туристу" : "Проверить оплату оператору",
          plan.due_at,
          "payment-reminder:" + row.id
        );
      }
    }
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    console.error("CRM payment reminder creation failed:", row.id, error.message);
  } finally {
    db.release();
  }
}

// In-app notification for the organization bell (ТЗ: notify about first open and contact click).
async function notifyOrganization(pool, organizationId, type, title, body, payload) {
  try {
    await pool.query(
      "INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload) VALUES($1,$2,$3,$4,$5,$6::jsonb)",
      [
        makeId("org_notification"),
        organizationId,
        type,
        title,
        String(body || "").slice(0, 300),
        JSON.stringify({ ...payload, url: payload.dealId ? "/crm#deals" : "/crm#today" })
      ]
    );
  } catch (error) {
    console.error("CRM notification failed:", type, error.message);
  }
}

// Messenger-only signals share the durable notification stream but not the bell.
async function notifyMessengerSignal(pool, organizationId, type, title, payload, key) {
  try {
    await pool.query(
      `INSERT INTO organization_notifications(id,organization_id,notification_type,title,body,payload,notification_key,read_at)
       VALUES($1,$2,$3,$4,'',$5::jsonb,$6,NOW()) ON CONFLICT(notification_key) WHERE notification_key IS NOT NULL DO NOTHING`,
      [makeId("org_notification"), organizationId, type, title, JSON.stringify(payload), key]
    );
  } catch (error) {
    console.error("CRM messenger signal creation failed:", type, error.message);
  }
}

async function runAutomations(pool, writableOrgIds = null) {
  const orgs = await pool.query(
    `SELECT DISTINCT orgs.organization_id,
       COALESCE(s.signal_thresholds->>'debt_before_departure_days','7')::int AS debt_days
     FROM (
       SELECT organization_id FROM crm_deals
       UNION SELECT organization_id FROM crm_client_profiles
       UNION SELECT organization_id FROM crm_deal_collections
     ) orgs LEFT JOIN crm_settings s ON s.organization_id=orgs.organization_id`
  );
  let created = 0;
  for (const org of orgs.rows) {
    const orgId = org.organization_id;
    if (writableOrgIds && !writableOrgIds.has(orgId)) continue;
    try {
      // Only collections linked to open deals are scanned, so the per-minute cost does not grow with old history.
      const opens = await pool.query(
        `SELECT dc.share_id,dc.deal_id,dc.client_id,d.manager_id,d.destination,c.payload->>'name' AS client_name,
         stats.first_open,stats.views_24h,stats.last_open,stats.total_views,
         EXISTS (SELECT 1 FROM crm_events ce WHERE ce.organization_id=dc.organization_id AND ce.share_id=dc.share_id
           AND ce.type='share_first_opened') AS first_recorded
       FROM crm_deal_collections dc
       JOIN crm_deals d ON d.id=dc.deal_id AND d.organization_id=dc.organization_id
       LEFT JOIN clients c ON c.id=dc.client_id AND c.organization_id=dc.organization_id
       CROSS JOIN LATERAL (
         SELECT MIN(e.created_at) AS first_open, MAX(e.created_at) AS last_open, COUNT(*)::int AS total_views,
           COUNT(*) FILTER (WHERE e.created_at>=NOW()-INTERVAL '24 hours')::int AS views_24h
         FROM analytics_events e
         WHERE e.organization_id=dc.organization_id AND e.share_id=dc.share_id AND e.event_type='page_view'
           AND COALESCE(e.payload->>'viewerUserId','')=''
       ) stats
       WHERE dc.organization_id=$1 AND d.stage NOT IN ('completed','refused') AND stats.first_open IS NOT NULL
       LIMIT 500`,
        [orgId]
      );
      for (const open of opens.rows) {
        if (!open.first_recorded) {
          await pool.query(
            "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,source,payload) VALUES($1,$2,$3,$4,$5,'share_first_opened','signal',$6::jsonb)",
            [
              makeId("crm_event"),
              orgId,
              open.deal_id,
              open.client_id,
              open.share_id,
              JSON.stringify({ shareId: open.share_id, firstOpenedAt: open.first_open })
            ]
          );
          await notifyOrganization(
            pool,
            orgId,
            "crm_share_first_opened",
            "Клиент открыл подборку",
            [open.client_name, open.destination].filter(Boolean).join(" · "),
            { dealId: open.deal_id, clientId: open.client_id, managerId: open.manager_id, shareId: open.share_id }
          );
        }
        const latest = new Date(open.last_open);
        if (open.first_recorded && Number(open.total_views) >= 2 && Date.now() - latest.getTime() < 60 * 60 * 1000) {
          const hour = latest.toISOString().slice(0, 13);
          await notifyMessengerSignal(
            pool,
            orgId,
            "crm_share_reopened",
            "Подборка открыта повторно",
            { dealId: open.deal_id, managerId: open.manager_id, shareId: open.share_id },
            "messenger-reopen:" + orgId + ":" + open.share_id + ":" + hour
          );
        }
        if (Number(open.views_24h) >= 3) {
          if (Date.now() - latest.getTime() < 60 * 60 * 1000) {
            await notifyMessengerSignal(
              pool,
              orgId,
              "crm_share_high_interest",
              "Повышенная активность по подборке",
              { dealId: open.deal_id, managerId: open.manager_id, shareId: open.share_id },
              "messenger-interest:" + orgId + ":" + open.share_id + ":" + latest.toISOString().slice(0, 10)
            );
          }
          await createTask(
            pool,
            orgId,
            open.deal_id,
            open.client_id,
            open.manager_id,
            "call",
            "Позвонить: клиент несколько раз открыл подборку",
            null,
            "share-open-call:" + open.deal_id + ":" + new Date().toISOString().slice(0, 10)
          );
        }
      }

      const contacts = await pool.query(
        `SELECT e.id,e.share_id,e.created_at,dc.deal_id,dc.client_id,d.manager_id,d.destination,c.payload->>'name' AS client_name
       FROM analytics_events e JOIN crm_deal_collections dc
         ON dc.share_id=e.share_id AND dc.organization_id=e.organization_id
       JOIN crm_deals d ON d.id=dc.deal_id AND d.organization_id=dc.organization_id
       LEFT JOIN clients c ON c.id=dc.client_id AND c.organization_id=dc.organization_id
       WHERE e.organization_id=$1 AND e.event_type='contact_click' AND e.created_at>=NOW()-INTERVAL '7 days'
         AND COALESCE(e.payload->>'viewerUserId','')=''
         AND NOT EXISTS (SELECT 1 FROM crm_events ce WHERE ce.organization_id=e.organization_id
           AND ce.type='contact_clicked' AND ce.payload->>'analyticsEventId'=e.id)
       ORDER BY e.created_at DESC LIMIT 100`,
        [orgId]
      );
      for (const event of contacts.rows) {
        await pool.query(
          "INSERT INTO crm_events(id,organization_id,deal_id,client_id,share_id,type,source,payload) VALUES($1,$2,$3,$4,$5,'contact_clicked','signal',$6::jsonb)",
          [
            makeId("crm_event"),
            orgId,
            event.deal_id,
            event.client_id,
            event.share_id,
            JSON.stringify({ analyticsEventId: event.id, clickedAt: event.created_at })
          ]
        );
        await notifyOrganization(
          pool,
          orgId,
          "crm_contact_clicked",
          "Клиент нажал на контакт в подборке",
          [event.client_name, event.destination].filter(Boolean).join(" · "),
          {
            dealId: event.deal_id,
            clientId: event.client_id,
            managerId: event.manager_id,
            shareId: event.share_id,
            analyticsEventId: event.id
          }
        );
      }

      const noOpen = await pool.query(
        `SELECT dc.deal_id,dc.client_id,dc.share_id,d.manager_id,dc.sent_at
       FROM crm_deal_collections dc JOIN crm_deals d ON d.id=dc.deal_id AND d.organization_id=dc.organization_id
       WHERE dc.organization_id=$1 AND dc.sent_at IS NOT NULL AND dc.sent_at<=NOW()-INTERVAL '48 hours'
         AND d.stage NOT IN ('completed','refused')
         AND NOT EXISTS (SELECT 1 FROM analytics_events e WHERE e.organization_id=dc.organization_id AND e.share_id=dc.share_id
           AND e.event_type='page_view' AND COALESCE(e.payload->>'viewerUserId','')='')
       LIMIT 100`,
        [orgId]
      );
      for (const row of noOpen.rows) {
        await createTask(
          pool,
          orgId,
          row.deal_id,
          row.client_id,
          row.manager_id,
          "reminder",
          "Напомнить: клиент не открывал подборку",
          null,
          "share-no-open:" + row.share_id
        );
        if (row.sent_at && Date.now() - new Date(row.sent_at).getTime() < 49 * 60 * 60 * 1000) {
          await notifyMessengerSignal(
            pool,
            orgId,
            "crm_share_not_opened",
            "Подборка не открыта 48 часов",
            { dealId: row.deal_id, managerId: row.manager_id, shareId: row.share_id },
            "messenger-no-open:" + orgId + ":" + row.share_id
          );
        }
      }

      const paymentDue = await pool.query(
        `SELECT p.id,p.deal_id,p.direction,d.client_id,d.manager_id,p.due_at
       FROM crm_payment_plans p JOIN crm_deals d ON d.id=p.deal_id AND d.organization_id=p.organization_id
       JOIN crm_payment_plan_progress($1,NULL) progress ON progress.plan_id=p.id
       WHERE p.organization_id=$1 AND p.direction IN ('customer_to_agency','agency_to_operator') AND progress.balance>0
         AND p.due_at BETWEEN NOW() AND NOW()+INTERVAL '2 days' LIMIT 100`,
        [orgId]
      );
      for (const row of paymentDue.rows) await createPaymentReminder(pool, orgId, row);

      const feedback = await pool.query(
        `SELECT id,client_id,manager_id,date_to FROM crm_deals
       WHERE organization_id=$1 AND date_to<=CURRENT_DATE-3 AND date_to>CURRENT_DATE-30 AND stage IN ('completed','awaiting_departure') LIMIT 100`,
        [orgId]
      );
      for (const row of feedback.rows)
        await createTask(
          pool,
          orgId,
          row.id,
          row.client_id,
          row.manager_id,
          "feedback",
          "Узнать впечатления после поездки",
          null,
          "trip-feedback:" + row.id
        );

      const birthdays = await pool.query(
        `SELECT p.client_id,d.id AS deal_id,d.manager_id,
         EXTRACT(YEAR FROM (NOW() AT TIME ZONE COALESCE(o.payload #>> '{settings,timeZone}','Europe/Moscow')))::int AS local_year
       FROM crm_client_profiles p
       LEFT JOIN LATERAL (SELECT id,manager_id FROM crm_deals x WHERE x.organization_id=p.organization_id AND x.client_id=p.client_id
         ORDER BY x.updated_at DESC LIMIT 1) d ON TRUE
       JOIN organizations o ON o.id=p.organization_id
       WHERE p.organization_id=$1 AND p.birthday IS NOT NULL
         AND EXTRACT(MONTH FROM p.birthday)=EXTRACT(MONTH FROM (NOW() AT TIME ZONE COALESCE(o.payload #>> '{settings,timeZone}','Europe/Moscow')))
         AND EXTRACT(DAY FROM p.birthday)=EXTRACT(DAY FROM (NOW() AT TIME ZONE COALESCE(o.payload #>> '{settings,timeZone}','Europe/Moscow')))
       LIMIT 100`,
        [orgId]
      );
      for (const row of birthdays.rows)
        await createTask(
          pool,
          orgId,
          row.deal_id,
          row.client_id,
          row.manager_id,
          "birthday",
          "Поздравить клиента с днём рождения",
          null,
          "client-birthday:" + row.client_id + ":" + row.local_year
        );

      const debtDeals = await pool.query(
        `SELECT d.id,d.client_id,d.manager_id,d.date_from,d.sale_amount,
        COALESCE(pay.received,0)-COALESCE(pay.refunded,0) AS net_paid
       FROM crm_deals d LEFT JOIN (
         SELECT deal_id,
           SUM(amount) FILTER (WHERE direction='customer_to_agency' AND voided_at IS NULL) AS received,
           SUM(amount) FILTER (WHERE direction='agency_to_customer' AND voided_at IS NULL) AS refunded
         FROM crm_payments WHERE organization_id=$1 GROUP BY deal_id
       ) pay ON pay.deal_id=d.id
       WHERE d.organization_id=$1 AND d.stage NOT IN ('completed','refused')
         AND d.date_from IS NOT NULL AND d.date_from>=CURRENT_DATE AND d.date_from<=CURRENT_DATE+$2::int
         AND d.sale_amount IS NOT NULL
         AND d.sale_amount>COALESCE(pay.received,0)-COALESCE(pay.refunded,0)
       LIMIT 100`,
        [orgId, Math.max(0, Math.min(60, Number(org.debt_days) || 7))]
      );
      for (const row of debtDeals.rows)
        await createTask(
          pool,
          orgId,
          row.id,
          row.client_id,
          row.manager_id,
          "debt",
          "Проверить долг до вылета",
          null,
          "debt-before-flight:" + row.id + ":" + String(row.date_from).slice(0, 10)
        );

      const returned = await pool.query(
        `SELECT d.id,d.client_id,d.manager_id,d.date_to,d.sale_amount,
        COALESCE(pay.received,0)-COALESCE(pay.refunded,0) AS net_paid
       FROM crm_deals d LEFT JOIN (
         SELECT deal_id,
           SUM(amount) FILTER (WHERE direction='customer_to_agency' AND voided_at IS NULL) AS received,
           SUM(amount) FILTER (WHERE direction='agency_to_customer' AND voided_at IS NULL) AS refunded
         FROM crm_payments WHERE organization_id=$1 GROUP BY deal_id
       ) pay ON pay.deal_id=d.id
       WHERE d.organization_id=$1 AND d.stage='awaiting_departure' AND d.date_to<CURRENT_DATE
       LIMIT 100`,
        [orgId]
      );
      for (const row of returned.rows) {
        const debt = row.sale_amount != null && Number(row.sale_amount) > Number(row.net_paid || 0);
        if (debt) {
          await createTask(
            pool,
            orgId,
            row.id,
            row.client_id,
            row.manager_id,
            "debt",
            "Разобрать долг после возвращения",
            null,
            "post-return-debt:" + row.id
          );
        } else {
          const done = await pool.query(
            "UPDATE crm_deals SET stage='completed',version=version+1,updated_at=NOW() WHERE id=$1 AND organization_id=$2 AND stage='awaiting_departure' RETURNING version",
            [row.id, orgId]
          );
          if (done.rowCount)
            await pool.query(
              "INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,source,payload) VALUES($1,$2,$3,$4,'deal_stage_changed','system',$5::jsonb)",
              [
                makeId("crm_event"),
                orgId,
                row.id,
                row.client_id,
                JSON.stringify({
                  previousStage: "awaiting_departure",
                  newStage: "completed",
                  reason: "Автоматическое завершение после даты возвращения",
                  version: done.rows[0].version
                })
              ]
            );
        }
      }
      created +=
        opens.rows.length +
        paymentDue.rowCount +
        feedback.rowCount +
        birthdays.rowCount +
        debtDeals.rowCount +
        returned.rowCount;
    } catch (error) {
      console.error("CRM automation organization failed:", orgId, error.message);
    }
  }
  return { organizations: orgs.rowCount, checked: created };
}

async function runCrmWorker({ pool, read, crmAccessState }) {
  const lockClient = await pool.connect();
  let lock;
  try {
    lock = await lockClient.query("SELECT pg_try_advisory_lock(72419031) AS locked");
  } catch (error) {
    lockClient.release();
    throw error;
  }
  if (!lock.rows[0]?.locked) {
    lockClient.release();
    return { skipped: true, processed: 0 };
  }
  let processed = 0;
  let financialSnapshots = { inserted: 0 };
  try {
    try {
      financialSnapshots = await captureFinancialSnapshots(pool);
    } catch (error) {
      console.error("CRM financial snapshot capture failed:", error.message);
    }
    await pool.query("DELETE FROM crm_drafts WHERE expires_at<=NOW()");
    let writableOrgIds = null;
    if (typeof read === "function" && typeof crmAccessState === "function") {
      const state = read() || {};
      writableOrgIds = new Set();
      const crmOrgs = await pool.query(
        "SELECT organization_id FROM crm_deals UNION SELECT organization_id FROM crm_client_profiles UNION SELECT organization_id FROM crm_inbox"
      );
      for (const orgRow of crmOrgs.rows) {
        const admin = state.users?.[orgRow.organization_id];
        const access = admin ? crmAccessState(state, admin, { hasCrmData: true }) : { allowed: false, canWrite: false };
        if (access.allowed && access.canWrite) {
          writableOrgIds.add(orgRow.organization_id);
          await pool.query(
            "UPDATE crm_inbox SET status='pending',next_attempt_at=NOW(),last_error=NULL,updated_at=NOW() WHERE organization_id=$1 AND status='deferred'",
            [orgRow.organization_id]
          );
        } else {
          await pool.query(
            "UPDATE crm_inbox SET status='deferred',next_attempt_at=NULL,locked_at=NULL,last_error='CRM временно недоступна: ожидается восстановление доступа',updated_at=NOW() WHERE organization_id=$1 AND status IN ('pending','failed')",
            [orgRow.organization_id]
          );
        }
      }
    }
    let automationResult = { error: null };
    try {
      automationResult = await runAutomations(pool, writableOrgIds);
    } catch (error) {
      automationResult.error = String(error.message || "CRM automation failed").slice(0, 1000);
      console.error("CRM automation error:", automationResult.error);
    }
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
        await db.query(
          "UPDATE crm_inbox SET status='processing',attempts=attempts+1,locked_at=NOW(),updated_at=NOW() WHERE id=$1 AND organization_id=$2",
          [item.id, item.organization_id]
        );
        item.attempts = Number(item.attempts || 0) + 1;
      }
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      db.release();
    }
    for (const item of items) {
      try {
        await processInboxItem(pool, item);
        processed++;
      } catch (error) {
        console.error("CRM inbox item processing failed:", item.id, error.message);
      }
    }
    return { skipped: false, processed, automations: automationResult, financialSnapshots };
  } finally {
    await lockClient.query("SELECT pg_advisory_unlock(72419031)").catch(() => {});
    lockClient.release();
  }
}

module.exports = { runCrmWorker, processInboxItem, offerPriceKopecks, offerEndDate };
