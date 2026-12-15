"use strict";

const SNAPSHOT_SQL = `
WITH eligible_orgs AS (
  SELECT o.id AS organization_id,
    (($1::timestamptz AT TIME ZONE COALESCE(
      NULLIF(o.payload->>'timeZone',''),
      NULLIF(o.payload->>'timezone',''),
      NULLIF(o.payload->>'time_zone',''),
      'Europe/Moscow'
    ))::date) AS snapshot_date
  FROM organizations o
  WHERE EXISTS (SELECT 1 FROM crm_deals d WHERE d.organization_id=o.id)
    AND NOT EXISTS (
      SELECT 1 FROM crm_financial_snapshots s
      WHERE s.organization_id=o.id
        AND s.scope_type='organization'
        AND s.snapshot_date=(($1::timestamptz AT TIME ZONE COALESCE(
          NULLIF(o.payload->>'timeZone',''),
          NULLIF(o.payload->>'timezone',''),
          NULLIF(o.payload->>'time_zone',''),
          'Europe/Moscow'
        ))::date)
    )
), payment_totals AS (
  SELECT deal_id,
    COALESCE(SUM(amount) FILTER (WHERE direction='customer_to_agency'),0)::bigint AS customer_received,
    COALESCE(SUM(amount) FILTER (WHERE direction='agency_to_customer'),0)::bigint AS customer_refunded,
    COALESCE(SUM(amount) FILTER (WHERE direction='agency_to_operator'),0)::bigint AS operator_paid,
    COALESCE(SUM(amount) FILTER (WHERE direction='operator_to_agency'),0)::bigint AS operator_refunded
  FROM crm_payments
  WHERE organization_id IN (SELECT organization_id FROM eligible_orgs)
    AND voided_at IS NULL
  GROUP BY deal_id
), plan_totals AS (
  SELECT deal_id,
    COALESCE(SUM(amount) FILTER (WHERE direction='customer_to_agency'),0)::bigint AS customer_planned,
    COALESCE(SUM(amount) FILTER (WHERE direction='agency_to_operator'),0)::bigint AS operator_planned
  FROM crm_payment_plans
  WHERE organization_id IN (SELECT organization_id FROM eligible_orgs)
    AND status<>'cancelled'
  GROUP BY deal_id
), deal_balances AS (
  SELECT d.organization_id, d.manager_id,
    COALESCE(u.payload->>'name',u.payload->>'username','Менеджер') AS manager_name,
    o.snapshot_date,
    CASE
      WHEN d.stage='refused' AND d.retention_amount IS NULL THEN NULL
      ELSE GREATEST(0,
        COALESCE(CASE WHEN d.stage='refused' THEN d.retention_amount ELSE COALESCE(d.sale_amount,pt.customer_planned) END,0)
        - (COALESCE(pay.customer_received,0)-COALESCE(pay.customer_refunded,0))
      )
    END AS customer_debt,
    GREATEST(0,
      COALESCE(CASE WHEN d.operator_settlement_closed THEN d.operator_final_amount ELSE pt.operator_planned END,0)
      - (COALESCE(pay.operator_paid,0)-COALESCE(pay.operator_refunded,0))
    ) AS operator_balance,
    CASE
      WHEN d.stage='refused' AND d.retention_amount IS NULL THEN NULL
      ELSE GREATEST(0,
        (COALESCE(pay.customer_received,0)-COALESCE(pay.customer_refunded,0))
        - COALESCE(CASE WHEN d.stage='refused' THEN d.retention_amount ELSE COALESCE(d.sale_amount,pt.customer_planned) END,0)
      )
    END AS customer_refund_due
  FROM crm_deals d
  JOIN eligible_orgs o ON o.organization_id=d.organization_id
  LEFT JOIN payment_totals pay ON pay.deal_id=d.id
  LEFT JOIN plan_totals pt ON pt.deal_id=d.id
  LEFT JOIN users u ON u.id=d.manager_id AND u.organization_id=d.organization_id
), grouped AS (
  SELECT organization_id, snapshot_date,
    CASE WHEN GROUPING(manager_id)=1 THEN 'organization' ELSE 'manager' END AS scope_type,
    CASE WHEN GROUPING(manager_id)=1 THEN NULL ELSE manager_id END AS manager_id,
    CASE WHEN GROUPING(manager_id)=1 THEN NULL ELSE MAX(manager_name) END AS manager_name,
    COALESCE(SUM(customer_debt),0)::bigint AS customer_debt,
    COALESCE(SUM(operator_balance),0)::bigint AS operator_balance,
    COALESCE(SUM(customer_refund_due),0)::bigint AS customer_refund_due,
    COUNT(*) FILTER (WHERE COALESCE(customer_debt,0)>0)::int AS customer_debt_deals,
    COUNT(*) FILTER (WHERE operator_balance>0)::int AS operator_debt_deals,
    COUNT(*) FILTER (WHERE COALESCE(customer_refund_due,0)>0)::int AS refund_due_deals
  FROM deal_balances
  GROUP BY GROUPING SETS (
    (organization_id, snapshot_date),
    (organization_id, snapshot_date, manager_id, manager_name)
  )
  HAVING GROUPING(manager_id)=1 OR manager_id IS NOT NULL
)
INSERT INTO crm_financial_snapshots(
  id,organization_id,snapshot_date,scope_type,manager_id,manager_name,
  customer_debt,operator_balance,customer_refund_due,
  customer_debt_deals,operator_debt_deals,refund_due_deals,captured_at
)
SELECT
  'crm_snapshot_' || md5(g.organization_id || ':' || g.snapshot_date::text || ':' || g.scope_type || ':' || COALESCE(g.manager_id,'')),
  g.organization_id,g.snapshot_date,g.scope_type,g.manager_id,g.manager_name,
  g.customer_debt,g.operator_balance,g.customer_refund_due,
  g.customer_debt_deals,g.operator_debt_deals,g.refund_due_deals,$1::timestamptz
FROM grouped g
ON CONFLICT (organization_id,snapshot_date,scope_type,manager_scope_id) DO NOTHING
RETURNING organization_id,snapshot_date,scope_type,manager_id,
  customer_debt,operator_balance,customer_refund_due,
  customer_debt_deals,operator_debt_deals,refund_due_deals;
`;

async function captureFinancialSnapshots(pool, capturedAt = new Date()) {
  const at = capturedAt instanceof Date ? capturedAt.toISOString() : new Date(capturedAt).toISOString();
  const result = await pool.query(SNAPSHOT_SQL, [at]);
  return { inserted: result.rowCount, rows: result.rows };
}

async function listFinancialSnapshots(
  pool,
  { organizationId, scopeType = "organization", managerId = null, from, to }
) {
  const result = await pool.query(
    `SELECT snapshot_date::text AS date,
       customer_debt,operator_balance,customer_refund_due,
       manager_name,customer_debt_deals,operator_debt_deals,refund_due_deals,captured_at
     FROM crm_financial_snapshots
     WHERE organization_id=$1 AND scope_type=$2
       AND manager_id IS NOT DISTINCT FROM $3::text
       AND ($4::date IS NULL OR snapshot_date >= $4::date)
       AND ($5::date IS NULL OR snapshot_date <= $5::date)
     ORDER BY snapshot_date ASC`,
    [organizationId, scopeType, managerId, from || null, to || null]
  );
  return result.rows.map((row) => ({
    date: row.date,
    customer_debt: Number(row.customer_debt) || 0,
    operator_balance: Number(row.operator_balance) || 0,
    customer_refund_due: Number(row.customer_refund_due) || 0,
    manager_name: row.manager_name || null,
    customer_debt_deals: Number(row.customer_debt_deals) || 0,
    operator_debt_deals: Number(row.operator_debt_deals) || 0,
    refund_due_deals: Number(row.refund_due_deals) || 0,
    captured_at: row.captured_at
  }));
}

module.exports = { captureFinancialSnapshots, listFinancialSnapshots, SNAPSHOT_SQL };
