-- Daily historical CRM financial balances, split by organization and manager.
BEGIN;

CREATE TABLE crm_financial_snapshots (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  snapshot_date DATE NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('organization', 'manager')),
  manager_id TEXT,
  manager_scope_id TEXT GENERATED ALWAYS AS (COALESCE(manager_id, '')) STORED,
  customer_debt BIGINT NOT NULL DEFAULT 0 CHECK (customer_debt >= 0),
  operator_balance BIGINT NOT NULL DEFAULT 0 CHECK (operator_balance >= 0),
  customer_refund_due BIGINT NOT NULL DEFAULT 0 CHECK (customer_refund_due >= 0),
  customer_debt_deals INTEGER NOT NULL DEFAULT 0 CHECK (customer_debt_deals >= 0),
  operator_debt_deals INTEGER NOT NULL DEFAULT 0 CHECK (operator_debt_deals >= 0),
  refund_due_deals INTEGER NOT NULL DEFAULT 0 CHECK (refund_due_deals >= 0),
  captured_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (scope_type = 'organization' AND manager_id IS NULL)
    OR scope_type = 'manager'
  ),
  FOREIGN KEY (manager_id, organization_id)
    REFERENCES users(id, organization_id) ON DELETE SET NULL (manager_id)
);

CREATE UNIQUE INDEX crm_financial_snapshots_scope_day_uidx
  ON crm_financial_snapshots(organization_id, snapshot_date, scope_type, manager_scope_id);
CREATE INDEX crm_financial_snapshots_history_idx
  ON crm_financial_snapshots(organization_id, scope_type, manager_id, snapshot_date DESC);

COMMIT;
