-- Reconcile the schedule against actual net receipts without modifying the payment ledger.
-- Explicit links take priority (up to each plan amount). Remaining funds cover the earliest
-- outstanding instalments, with stable tie-breaking. Refunds reduce the available net funds;
-- voided entries are excluded. Both directions and organizations are completely independent.
CREATE FUNCTION crm_payment_plan_progress(scope_org TEXT, scope_deal TEXT DEFAULT NULL)
RETURNS TABLE(plan_id TEXT, paid BIGINT, balance BIGINT, overpayment BIGINT, effective_status TEXT)
LANGUAGE SQL STABLE AS $$
  WITH flows AS (
    SELECT organization_id,deal_id,
      CASE WHEN direction IN ('customer_to_agency','agency_to_customer')
        THEN 'customer_to_agency' ELSE 'agency_to_operator' END AS direction,
      GREATEST(0,SUM(CASE WHEN direction IN ('customer_to_agency','agency_to_operator')
        THEN amount ELSE -amount END)) AS net
    FROM crm_payments
    WHERE voided_at IS NULL
      AND (scope_org IS NULL OR organization_id=scope_org)
      AND (scope_deal IS NULL OR deal_id=scope_deal)
    GROUP BY 1,2,3
  ), linked AS (
    SELECT organization_id,deal_id,direction,plan_id,SUM(amount) AS gross
    FROM crm_payments
    WHERE voided_at IS NULL AND plan_id IS NOT NULL
      AND (scope_org IS NULL OR organization_id=scope_org)
      AND (scope_deal IS NULL OR deal_id=scope_deal)
    GROUP BY 1,2,3,4
  ), base AS (
    SELECT p.id,p.organization_id,p.deal_id,p.direction,p.amount,p.due_at,p.created_at,
      COALESCE(f.net,0) AS net,
      LEAST(p.amount,COALESCE(l.gross,0)) AS linked_target,
      GREATEST(0,COALESCE(l.gross,0)-p.amount) AS linked_excess
    FROM crm_payment_plans p
    LEFT JOIN flows f USING (organization_id,deal_id,direction)
    LEFT JOIN linked l ON l.plan_id=p.id AND l.organization_id=p.organization_id
      AND l.deal_id=p.deal_id AND l.direction=p.direction
    WHERE p.status<>'cancelled'
      AND (scope_org IS NULL OR p.organization_id=scope_org)
      AND (scope_deal IS NULL OR p.deal_id=scope_deal)
  ), reserved AS (
    SELECT *,
      LEAST(linked_target,GREATEST(0,net-COALESCE(SUM(linked_target) OVER prior_rows,0))) AS direct_paid,
      GREATEST(0,net-SUM(linked_target) OVER whole_flow) AS available,
      GREATEST(0,net-SUM(amount) OVER whole_flow) AS surplus
    FROM base
    WINDOW whole_flow AS (PARTITION BY organization_id,deal_id,direction),
      prior_rows AS (PARTITION BY organization_id,deal_id,direction ORDER BY due_at,created_at,id
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
  ), allocated AS (
    SELECT *,
      direct_paid + LEAST(amount-direct_paid,
        GREATEST(0,available-COALESCE(SUM(amount-direct_paid) OVER prior_rows,0))) AS covered,
      -- Preserve a genuine explicit-plan overpayment only after all other instalments are covered.
      LEAST(linked_excess,GREATEST(0,surplus-COALESCE(SUM(linked_excess) OVER prior_rows,0))) AS excess
    FROM reserved
    WINDOW prior_rows AS (PARTITION BY organization_id,deal_id,direction ORDER BY due_at,created_at,id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
  )
  SELECT id,(covered+excess)::bigint,(amount-covered)::bigint,excess::bigint,
    CASE WHEN covered>=amount THEN 'paid' WHEN covered>0 THEN 'partial' ELSE 'expected' END
  FROM allocated;
$$;

-- Keep stored statuses in sync for existing readers. Changes are derived from the ledger and
-- do not change plan revisions, payment records, deal amounts or settlement state.
CREATE FUNCTION crm_sync_payment_plan_statuses(scope_org TEXT, scope_deal TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE SQL AS $$
  UPDATE crm_payment_plans p
  SET status=progress.effective_status,updated_at=NOW()
  FROM crm_payment_plan_progress(scope_org,scope_deal) progress
  WHERE p.id=progress.plan_id AND p.status IS DISTINCT FROM progress.effective_status
    AND p.status<>'cancelled';

  -- Only automatically generated, still-open payment reminders are suppressed. A refund or
  -- void can reopen the same reminder; manual tasks and completed tasks remain untouched.
  UPDATE crm_tasks t
  SET suppressed_at=CASE WHEN p.status IN ('paid','cancelled') THEN NOW() ELSE NULL END,
      version=t.version+1,updated_at=NOW()
  FROM crm_payment_plans p
  WHERE t.organization_id=p.organization_id AND t.deal_id=p.deal_id
    AND t.dedupe_key='payment-reminder:'||p.id AND t.source='signal' AND t.type='payment'
    AND t.completed_at IS NULL
    AND (scope_org IS NULL OR p.organization_id=scope_org)
    AND (scope_deal IS NULL OR p.deal_id=scope_deal)
    AND ((p.status IN ('paid','cancelled') AND t.suppressed_at IS NULL)
      OR (p.status IN ('expected','partial') AND t.suppressed_at IS NOT NULL));
$$;

-- Repair existing schedules, including payments recorded before any plan was created.
SELECT crm_sync_payment_plan_statuses(NULL,NULL);
