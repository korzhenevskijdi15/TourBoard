"use strict";

const { messengerAllowed, messengerMode, accountSignalTypes } = require("./messenger-access");
const { collectCollectionSignals, collectionRecipient } = require("./messenger-collection-signals");
const { getPreferences, inQuietHours } = require("./messenger-preferences");

const SIGNALS = Object.freeze({
  crm_share_first_opened: "Клиент открыл подборку",
  crm_booking_request: "Получен запрос на бронирование",
  crm_contact_clicked: "Клиент нажал на контакт в подборке",
  crm_share_reopened: "Подборка открыта повторно",
  crm_share_high_interest: "Повышенная активность по подборке",
  crm_share_not_opened: "Подборка не открыта 48 часов"
});

// Read durable in-app signals instead of coupling the CRM worker to delivery.
async function collectSignals(pool, providers, collectionOrganizationIds = []) {
  if (!providers.length) return 0;
  const result = await pool.query(
    `INSERT INTO messenger_outbox(user_id,provider,generation,organization_id,event_key,event_type,deal_id)
     SELECT c.user_id,c.provider,c.generation,c.organization_id,n.id,n.notification_type,d.id
     FROM organization_notifications n
     JOIN crm_deals d ON d.id=n.payload->>'dealId' AND d.organization_id=n.organization_id
     LEFT JOIN organizations org ON org.id=n.organization_id
     LEFT JOIN tariffs tariff ON tariff.id=org.payload->>'tariffId'
     JOIN messenger_connections c ON c.organization_id=n.organization_id
     JOIN users u ON u.id=c.user_id AND u.organization_id=c.organization_id
     JOIN messenger_platform_settings platform ON platform.provider=c.provider AND platform.enabled
     LEFT JOIN messenger_preferences p ON p.user_id=u.id AND p.organization_id=c.organization_id
     WHERE n.notification_type=ANY($1::text[]) AND c.provider=ANY($2::text[])
       AND NOT(n.organization_id=ANY($3::text[]))
       AND (tariff.id IS NULL OR n.notification_type=ANY(tariff.messenger_signal_types))
       AND n.created_at>=NOW()-INTERVAL '24 hours' AND n.created_at>=c.connected_at AND n.created_at>=platform.updated_at
       AND c.enabled
       AND ((p.user_id IS NULL AND n.notification_type IN ('crm_share_first_opened','crm_booking_request','crm_contact_clicked')) OR n.notification_type=ANY(p.signal_types))
       AND ((d.manager_id=c.user_id AND n.payload->>'managerId'=c.user_id)
         OR (u.role='admin' AND (p.scope='organization' OR (d.manager_id IS NULL AND n.payload->>'managerId' IS NULL))))
       AND (p.user_id IS NULL OR n.created_at>=p.updated_at)
       AND u.role IN ('admin','manager') AND COALESCE(u.payload->>'disabled','false')<>'true'
       AND NOT EXISTS (
         SELECT 1 FROM messenger_outbox o WHERE o.user_id=c.user_id AND o.provider=c.provider
           AND o.generation=c.generation AND o.event_key=n.id
       )
       AND NOT EXISTS (
         SELECT 1 FROM messenger_outbox o WHERE o.user_id=c.user_id AND o.provider=c.provider AND o.generation=c.generation
           AND o.organization_id=n.organization_id AND o.share_id=n.payload->>'shareId' AND o.event_type=n.notification_type
           AND (n.notification_type NOT IN ('crm_contact_clicked','crm_share_reopened')
             OR (n.notification_type='crm_contact_clicked' AND o.source_event_id=n.payload->>'analyticsEventId')
             OR (n.notification_type='crm_share_reopened' AND right(n.notification_key,13)=to_char(o.source_event_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24')))
       )
     ORDER BY n.created_at,n.id LIMIT 500
     ON CONFLICT(user_id,provider,generation,event_key) DO NOTHING`,
    [Object.keys(SIGNALS), providers, collectionOrganizationIds]
  );
  return result.rowCount;
}

function buildMessengerButtons(publicUrl, recipient) {
  const buttons = [];
  if (recipient.collection_id)
    buttons.push({
      text: "Открыть подборку",
      url: new URL("/c/" + encodeURIComponent(recipient.collection_id), publicUrl).href
    });
  if (recipient.client_id && !recipient.collection_only)
    buttons.push({
      text: "Открыть карточку клиента",
      url: new URL("/crm#client/" + encodeURIComponent(recipient.client_id), publicUrl).href
    });
  return buttons;
}

function buildMessengerText(publicUrl, eventType, recipient) {
  const clean = (value) =>
    String(value || "")
      .replace(/[\s\x00-\x1f\x7f]+/g, " ")
      .trim()
      .slice(0, 300);
  const client = clean(recipient.client_name) || "Не указан";
  const collection = clean(recipient.collection_title) || "Не указана";
  return (
    "TourBoard · " +
    SIGNALS[eventType] +
    "\n" +
    new URL(recipient.collection_only ? "/cabinet" : "/crm#deals", publicUrl).href +
    "\n\nКлиент: " +
    client +
    "\nПодборка: " +
    collection
  );
}

async function runMessengerQueue({ pool, read, transports, publicUrl }) {
  // A crashed sender may have reached the provider. Do not retry blindly.
  await pool.query(
    "UPDATE messenger_outbox SET status='unknown',last_error='interrupted',locked_at=NULL WHERE status='sending' AND locked_at<NOW()-INTERVAL '5 minutes'"
  );
  const providers = Object.keys(transports).filter((key) => transports[key]?.send);
  if (!providers.length) return;
  const state = read();
  const collectionOrganizationIds = Object.keys(state.organizations || {}).filter((organizationId) => {
    const owner = { id: organizationId, role: "admin", organizationId };
    return messengerMode(state, owner, organizationId) === "collection";
  });
  await collectSignals(pool, providers, collectionOrganizationIds);
  await collectCollectionSignals(pool, providers, collectionOrganizationIds);
  await pool.query(
    "UPDATE messenger_outbox SET status='cancelled',last_error='expired' WHERE status='pending' AND created_at<NOW()-INTERVAL '24 hours'"
  );
  await pool.query("DELETE FROM messenger_link_tokens WHERE expires_at<=NOW()");
  for (let i = 0; i < 20; i++) {
    const claimed = await pool.query(
      `WITH candidate AS (
        SELECT id FROM messenger_outbox WHERE status='pending' AND next_attempt_at<=NOW()
          AND provider=ANY($1::text[]) ORDER BY next_attempt_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
      ) UPDATE messenger_outbox o SET status='sending',attempts=attempts+1,locked_at=NOW()
        FROM candidate WHERE o.id=candidate.id RETURNING o.*`,
      [providers]
    );
    const job = claimed.rows[0];
    if (!job) break;
    let outcome = { status: "cancelled", reason: "access_revoked" };
    try {
      const recipient = job.share_id
        ? await collectionRecipient(pool, job)
        : (
            await pool.query(
              `SELECT c.chat_id,u.role,d.manager_id,n.payload->>'managerId' AS event_manager_id,
          client.id AS client_id,collection.id AS collection_id,
          client.payload->>'name' AS client_name,
          COALESCE(NULLIF(collection.payload->>'title',''),collection.payload->>'name') AS collection_title
         FROM messenger_connections c
         JOIN users u ON u.id=c.user_id AND u.organization_id=c.organization_id
         JOIN crm_deals d ON d.id=$5 AND d.organization_id=c.organization_id
         JOIN organization_notifications n ON n.id=$6 AND n.organization_id=c.organization_id AND n.payload->>'dealId'=d.id
         LEFT JOIN clients client ON client.id=d.client_id AND client.organization_id=d.organization_id
         LEFT JOIN analytics_shares share ON share.id=n.payload->>'shareId' AND share.organization_id=d.organization_id
         LEFT JOIN collections collection ON collection.organization_id=d.organization_id
           AND collection.id=COALESCE(share.collection_id,n.payload->>'collectionId')
         WHERE c.user_id=$1 AND c.provider=$2 AND c.generation=$3 AND c.organization_id=$4
           AND c.enabled AND u.role IN ('admin','manager') AND COALESCE(u.payload->>'disabled','false')<>'true'
           AND d.stage NOT IN ('completed','refused')
           AND (n.notification_type<>'crm_share_not_opened' OR EXISTS (
             SELECT 1 FROM crm_deal_collections dc
             WHERE dc.organization_id=c.organization_id AND dc.deal_id=d.id AND dc.share_id=n.payload->>'shareId'
               AND dc.sent_at IS NOT NULL AND dc.sent_at<=NOW()-INTERVAL '48 hours'
               AND NOT EXISTS (SELECT 1 FROM analytics_events e WHERE e.organization_id=dc.organization_id
                 AND e.share_id=dc.share_id AND e.event_type='page_view' AND COALESCE(e.payload->>'viewerUserId','')='')
           ))`,
              [job.user_id, job.provider, job.generation, job.organization_id, job.deal_id, job.event_key]
            )
          ).rows[0];
      if (
        recipient &&
        (await messengerAllowed(
          pool,
          read,
          job.user_id,
          job.organization_id,
          job.provider,
          job.event_type,
          job.share_id ? "collection" : "crm"
        )) &&
        Object.hasOwn(SIGNALS, job.event_type)
      ) {
        const preferences = await getPreferences(pool, {
          userId: job.user_id,
          organizationId: job.organization_id,
          role: recipient.role,
          allowedTypes: accountSignalTypes(read(), job.organization_id)
        });
        if (
          preferences.signalTypes.includes(job.event_type) &&
          ((recipient.manager_id === job.user_id && recipient.event_manager_id === job.user_id) ||
            (recipient.role === "admin" &&
              (preferences.scope === "organization" ||
                (recipient.manager_id === null &&
                  recipient.event_manager_id === null &&
                  (!recipient.collection_only || job.user_id === job.organization_id)))))
        ) {
          if (inQuietHours(preferences)) {
            await pool.query(
              "UPDATE messenger_outbox SET status='pending',attempts=GREATEST(0,attempts-1),locked_at=NULL,next_attempt_at=NOW()+INTERVAL '1 minute' WHERE id=$1 AND status='sending'",
              [job.id]
            );
            continue;
          }
          outcome = await transports[job.provider].send({
            chatId: recipient.chat_id,
            text: buildMessengerText(publicUrl, job.event_type, recipient),
            buttons: buildMessengerButtons(publicUrl, recipient)
          });
        }
      }
    } catch {
      outcome = { status: "unknown", reason: "delivery_exception" };
    }
    const retry = outcome.status === "retry" && job.attempts < 5;
    const status = retry ? "pending" : outcome.status === "retry" ? "failed" : outcome.status;
    const delay = Math.min(86400, Math.max(1, Number(outcome.retryAfter) || 60));
    await pool.query(
      `UPDATE messenger_outbox SET status=$2,last_error=$3,locked_at=NULL,
        sent_at=CASE WHEN $2='sent' THEN NOW() ELSE sent_at END,
        next_attempt_at=CASE WHEN $2='pending' THEN NOW()+($4::int * INTERVAL '1 second') ELSE next_attempt_at END
        WHERE id=$1 AND status='sending'`,
      [job.id, status, outcome.reason || null, delay]
    );
  }
}

module.exports = { SIGNALS, collectSignals, runMessengerQueue, buildMessengerButtons, buildMessengerText };
