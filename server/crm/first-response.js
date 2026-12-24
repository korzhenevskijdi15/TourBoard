"use strict";

const crypto = require("node:crypto");

const CONTACT_OUTCOMES = new Set(["answered", "unreachable"]);

// Only a confirmed user action can call this function. The partial unique
// index makes simultaneous marks/retries idempotent without changing a deal's
// stage, assignment, update time or version. Keep the event in the audit log.
async function recordFirstResponse(db, { organizationId, dealId, actorId, taskId = null, managerId = null }) {
  const result = await db.query(
    `INSERT INTO crm_events(id,organization_id,deal_id,client_id,type,actor_id,source,payload,created_at)
     SELECT $1,d.organization_id,d.id,d.client_id,'first_response_recorded',$4,'user',$5::jsonb,
       clock_timestamp()
     FROM crm_deals d WHERE d.id=$2 AND d.organization_id=$3 AND d.response_tracking_enabled AND d.created_at <= clock_timestamp()
       AND ($6::text IS NULL OR d.manager_id IS NULL OR d.manager_id=$6)
     ON CONFLICT (organization_id,deal_id) WHERE type='first_response_recorded' AND deal_id IS NOT NULL DO NOTHING
     RETURNING created_at`,
    [
      "crm_event_" + crypto.randomBytes(12).toString("hex"),
      dealId,
      organizationId,
      actorId,
      JSON.stringify(taskId ? { via: "task", taskId } : { via: "deal" }),
      managerId
    ]
  );
  return result.rows[0]?.created_at || null;
}

// A cohort of deals CREATED in the selected organization-local range.
// Responses are measured as of this query (not events limited to the period).
// Historical, untracked deals never enter the denominator.
async function responseReport(
  pool,
  {
    organizationId,
    managerId,
    fromAt,
    toExclusive,
    filter = "",
    activeOnly = false,
    afterAt = null,
    afterId = null,
    limit = 20
  }
) {
  const result = await pool.query(
    `WITH cohort AS MATERIALIZED (
      SELECT d.id,d.created_at,d.created_at::text AS cursor_at,d.stage,d.destination,d.manager_id,
        d.stage NOT IN ('completed','refused') AS active,
        c.payload->>'name' AS client_name,u.payload->>'name' AS manager_name,
        e.created_at AS answered_at,
        EXTRACT(EPOCH FROM (e.created_at-d.created_at)) AS answer_seconds
      FROM crm_deals d
      JOIN clients c ON c.id=d.client_id AND c.organization_id=d.organization_id
      LEFT JOIN users u ON u.id=d.manager_id AND u.organization_id=d.organization_id
      LEFT JOIN crm_events e ON e.organization_id=d.organization_id AND e.deal_id=d.id AND e.type='first_response_recorded'
      WHERE d.organization_id=$1 AND d.response_tracking_enabled AND d.created_at<=NOW()
        AND ($2::text IS NULL OR d.manager_id=$2)
        AND ($3::timestamptz IS NULL OR d.created_at >= $3)
        AND ($4::timestamptz IS NULL OR d.created_at < $4)
    ), picked AS (
      SELECT * FROM cohort
      WHERE ($5='recorded' AND answered_at IS NOT NULL OR $5='missing' AND answered_at IS NULL)
        AND (NOT $6::boolean OR active)
    ), page AS (
      SELECT id,created_at,cursor_at,stage,destination,manager_id,client_name,manager_name,answered_at,
        CASE WHEN answered_at IS NOT NULL THEN answer_seconds
             WHEN active THEN EXTRACT(EPOCH FROM (NOW()-created_at)) END AS elapsed_seconds
      FROM picked
      WHERE ($7::timestamptz IS NULL OR (created_at,id)>($7::timestamptz,$8::text))
      ORDER BY created_at,id LIMIT $9
    )
    SELECT NOW() AS as_of,COUNT(*)::int AS total,
      COUNT(answered_at)::int AS recorded,
      COUNT(*) FILTER (WHERE answered_at IS NULL AND active)::int AS missing_active,
      COUNT(*) FILTER (WHERE answered_at IS NULL AND NOT active)::int AS missing_closed,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY answer_seconds) FILTER (WHERE answered_at IS NOT NULL) AS median_seconds,
      (SELECT COUNT(*)::int FROM picked) AS filtered_total,
      COALESCE((SELECT jsonb_agg(to_jsonb(page) ORDER BY created_at,id) FROM page),'[]'::jsonb) AS items
    FROM cohort`,
    [organizationId, managerId, fromAt, toExclusive, filter, activeOnly, afterAt, afterId, limit + 1]
  );
  const row = result.rows[0],
    items = row.items.slice(0, limit);
  const last = items.at(-1);
  return {
    asOf: row.as_of,
    total: row.total,
    recorded: row.recorded,
    missing: row.missing_active + row.missing_closed,
    missingActive: row.missing_active,
    missingClosed: row.missing_closed,
    percentage: row.total ? Math.round((row.recorded / row.total) * 1000) / 10 : null,
    medianSeconds: row.median_seconds == null ? null : Number(row.median_seconds),
    ...(filter
      ? {
          filter,
          activeOnly,
          filteredTotal: row.filtered_total,
          items,
          next: row.items.length > limit && last ? { at: last.cursor_at, id: last.id } : null
        }
      : {})
  };
}

module.exports = { CONTACT_OUTCOMES, recordFirstResponse, responseReport };
