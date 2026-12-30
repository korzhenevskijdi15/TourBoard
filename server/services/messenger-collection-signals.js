"use strict";

const { COLLECTION_SIGNAL_TYPES, DEFAULT_SIGNAL_TYPES } = require("./messenger-policy");

// Track actual guest page views and contact clicks on the same tracked links
// used by collection analytics. A share link is created when a manager prepares
// a messenger send; for email, wait until email_sent. No deal or CRM event is
// generated. The durable outbox keys make each first/contact/48h and each
// hourly reopening idempotent, including retries, quiet hours and restarts.
async function collectCollectionSignals(pool, providers, organizationIds) {
  if (!providers.length || !organizationIds.length) return 0;
  const result = await pool.query(
    `WITH recent AS (
      SELECT e.id,e.organization_id,e.share_id,e.collection_id,e.event_type,e.created_at,
        CASE WHEN e.event_type='page_view' THEN EXISTS (
          SELECT 1 FROM analytics_events older WHERE older.organization_id=e.organization_id
            AND older.share_id=e.share_id AND older.collection_id=e.collection_id
            AND older.event_type='page_view' AND COALESCE(older.payload->>'viewerUserId','')=''
            AND (older.created_at,older.id)<(e.created_at,e.id)
        ) ELSE FALSE END AS seen_before
      FROM analytics_events e
      WHERE e.organization_id=ANY($1::text[]) AND e.share_id IS NOT NULL
        AND e.event_type IN ('page_view','contact_click')
        AND COALESCE(e.payload->>'viewerUserId','')=''
        AND e.created_at>=NOW()-INTERVAL '24 hours' AND e.created_at<=NOW()
    ), reopened AS (
      SELECT DISTINCT ON (r.organization_id,r.share_id,date_trunc('hour',r.created_at AT TIME ZONE 'UTC')) r.*
      FROM recent r WHERE r.event_type='page_view' AND r.seen_before
        AND r.created_at>=NOW()-INTERVAL '1 hour'
      ORDER BY r.organization_id,r.share_id,date_trunc('hour',r.created_at AT TIME ZONE 'UTC'),r.created_at DESC,r.id DESC
    ), sent AS (
      SELECT s.organization_id,s.id AS share_id,s.collection_id,s.created_at AS sent_at
      FROM analytics_shares s
      WHERE s.organization_id=ANY($1::text[]) AND s.payload->>'source' IN ('telegram','whatsapp','max','vk')
        AND s.created_at BETWEEN NOW()-INTERVAL '49 hours' AND NOW()-INTERVAL '48 hours'
      UNION ALL
      SELECT e.organization_id,e.share_id,e.collection_id,e.created_at
      FROM analytics_events e
      JOIN analytics_shares s ON s.id=e.share_id AND s.organization_id=e.organization_id
        AND s.collection_id=e.collection_id AND s.payload->>'source'='email'
      WHERE e.organization_id=ANY($1::text[]) AND e.event_type='email_sent'
        AND e.created_at BETWEEN NOW()-INTERVAL '49 hours' AND NOW()-INTERVAL '48 hours'
        AND NOT EXISTS (SELECT 1 FROM analytics_events earlier WHERE earlier.organization_id=e.organization_id
          AND earlier.share_id=e.share_id AND earlier.event_type='email_sent'
          AND (earlier.created_at,earlier.id)<(e.created_at,e.id))
    ), signals AS (
      SELECT r.organization_id,r.share_id,r.collection_id,r.id AS source_event_id,r.created_at AS event_at,
        'crm_share_first_opened' AS event_type,'collection-first:'||r.share_id AS event_key
      FROM recent r WHERE r.event_type='page_view' AND NOT r.seen_before
      UNION ALL
      SELECT r.organization_id,r.share_id,r.collection_id,r.id,r.created_at,
        'crm_contact_clicked','collection-contact:'||r.id
      FROM recent r WHERE r.event_type='contact_click'
      UNION ALL
      SELECT r.organization_id,r.share_id,r.collection_id,r.id,r.created_at,
        'crm_share_reopened','collection-reopen:'||r.share_id||':'||to_char(r.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24')
      FROM reopened r
      UNION ALL
      SELECT s.organization_id,s.share_id,s.collection_id,NULL::text,s.sent_at+INTERVAL '48 hours',
        'crm_share_not_opened','collection-no-open:'||s.share_id
      FROM sent s WHERE NOT EXISTS (SELECT 1 FROM analytics_events e WHERE e.organization_id=s.organization_id
        AND e.share_id=s.share_id AND e.collection_id=s.collection_id AND e.event_type='page_view'
        AND COALESCE(e.payload->>'viewerUserId','')='')
    )
    INSERT INTO messenger_outbox(user_id,provider,generation,organization_id,event_key,event_type,share_id,source_event_id,source_event_at)
    SELECT c.user_id,c.provider,c.generation,g.organization_id,g.event_key,g.event_type,g.share_id,g.source_event_id,g.event_at
    FROM signals g
    JOIN analytics_shares s ON s.id=g.share_id AND s.organization_id=g.organization_id AND s.collection_id=g.collection_id
    JOIN collections col ON col.id=g.collection_id AND col.organization_id=g.organization_id
    JOIN organizations org ON org.id=g.organization_id
    JOIN tariffs t ON t.id=org.payload->>'tariffId'
    JOIN messenger_connections c ON c.organization_id=g.organization_id AND c.enabled AND c.provider=ANY($2::text[])
    JOIN users u ON u.id=c.user_id AND u.organization_id=c.organization_id
    JOIN messenger_platform_settings platform ON platform.provider=c.provider AND platform.enabled
    LEFT JOIN messenger_preferences p ON p.user_id=u.id AND p.organization_id=c.organization_id
    WHERE g.event_type=ANY($3::text[]) AND g.event_type=ANY(t.messenger_signal_types)
      AND CASE WHEN c.provider='telegram' THEN t.telegram_enabled ELSE t.max_enabled END
      AND u.role IN ('admin','manager') AND COALESCE(u.payload->>'disabled','false')<>'true'
      AND COALESCE(col.payload->>'archivedAt','')=''
      AND g.event_at>=c.connected_at AND g.event_at>=platform.updated_at
      AND (p.user_id IS NULL OR g.event_at>=p.updated_at)
      AND g.event_type=ANY(COALESCE(p.signal_types,$4::text[]))
      AND (
        (col.owner_id=c.user_id AND COALESCE(NULLIF(s.payload->>'ownerId',''),NULLIF(s.payload->>'managerId',''),col.owner_id)=c.user_id)
        OR (u.role='admin' AND (p.scope='organization' OR (col.owner_id IS NULL AND c.user_id=g.organization_id)))
      )
      AND NOT EXISTS (SELECT 1 FROM messenger_outbox o WHERE o.user_id=c.user_id AND o.provider=c.provider
        AND o.generation=c.generation AND o.event_key=g.event_key)
      AND NOT EXISTS (
        SELECT 1 FROM messenger_outbox o JOIN organization_notifications n ON n.id=o.event_key AND n.organization_id=o.organization_id
        WHERE o.user_id=c.user_id AND o.provider=c.provider AND o.generation=c.generation AND o.organization_id=g.organization_id
          AND n.payload->>'shareId'=g.share_id AND o.event_type=g.event_type
          AND (g.event_type NOT IN ('crm_contact_clicked','crm_share_reopened')
            OR (g.event_type='crm_contact_clicked' AND n.payload->>'analyticsEventId'=g.source_event_id)
            OR (g.event_type='crm_share_reopened' AND right(n.notification_key,13)=to_char(g.event_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24')))
      )
    ORDER BY g.event_at,g.event_key LIMIT 500
    ON CONFLICT(user_id,provider,generation,event_key) DO NOTHING`,
    [organizationIds, providers, COLLECTION_SIGNAL_TYPES, DEFAULT_SIGNAL_TYPES]
  );
  return result.rowCount;
}

async function collectionRecipient(pool, job) {
  const result = await pool.query(
    `SELECT c.chat_id,u.role,col.owner_id AS manager_id,
      COALESCE(NULLIF(s.payload->>'ownerId',''),NULLIF(s.payload->>'managerId',''),col.owner_id) AS event_manager_id,
      client.id AS client_id,col.id AS collection_id,client.payload->>'name' AS client_name,
      COALESCE(NULLIF(col.payload->>'title',''),col.payload->>'name') AS collection_title,
      TRUE AS collection_only
     FROM messenger_connections c
     JOIN users u ON u.id=c.user_id AND u.organization_id=c.organization_id
     JOIN messenger_platform_settings platform ON platform.provider=c.provider AND platform.enabled
     JOIN analytics_shares s ON s.id=$5 AND s.organization_id=c.organization_id
     JOIN collections col ON col.id=s.collection_id AND col.organization_id=s.organization_id
     LEFT JOIN clients client ON client.id=s.client_id AND client.organization_id=s.organization_id
     WHERE c.user_id=$1 AND c.provider=$2 AND c.generation=$3 AND c.organization_id=$4 AND c.enabled
       AND u.role IN ('admin','manager') AND COALESCE(u.payload->>'disabled','false')<>'true'
       AND COALESCE(col.payload->>'archivedAt','')=''
       AND $8::timestamptz>=c.connected_at AND $8::timestamptz>=platform.updated_at
       AND (
        ($6='crm_share_not_opened' AND NOT EXISTS (
          SELECT 1 FROM analytics_events e WHERE e.organization_id=s.organization_id AND e.share_id=s.id
          AND e.collection_id=col.id AND e.event_type='page_view' AND COALESCE(e.payload->>'viewerUserId','')=''
        ))
        OR ($6<>'crm_share_not_opened' AND EXISTS (
          SELECT 1 FROM analytics_events e WHERE e.id=$7 AND e.organization_id=s.organization_id AND e.share_id=s.id
          AND e.collection_id=col.id AND COALESCE(e.payload->>'viewerUserId','')=''
          AND (($6='crm_contact_clicked' AND e.event_type='contact_click') OR
               ($6 IN ('crm_share_first_opened','crm_share_reopened') AND e.event_type='page_view'))
        ))
       )`,
    [
      job.user_id,
      job.provider,
      job.generation,
      job.organization_id,
      job.share_id,
      job.event_type,
      job.source_event_id,
      job.source_event_at
    ]
  );
  return result.rows[0] || null;
}

module.exports = { collectCollectionSignals, collectionRecipient };
