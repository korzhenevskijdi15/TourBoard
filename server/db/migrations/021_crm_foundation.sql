-- CRM v1.5 relational foundation. CRM-owned records are deliberately kept
-- outside app_state so PostgresStore.persist() cannot delete them.
BEGIN;

-- Composite keys let CRM foreign keys enforce tenant ownership in the database.
ALTER TABLE clients ADD CONSTRAINT clients_id_organization_uidx UNIQUE (id, organization_id);
ALTER TABLE users ADD CONSTRAINT users_id_organization_uidx UNIQUE (id, organization_id);
ALTER TABLE collections ADD CONSTRAINT collections_id_organization_uidx UNIQUE (id, organization_id);
ALTER TABLE analytics_shares ADD CONSTRAINT analytics_shares_id_organization_uidx UNIQUE (id, organization_id);

ALTER TABLE analytics_shares ADD COLUMN client_id TEXT;
UPDATE analytics_shares
SET client_id = NULLIF(payload->>'clientId', '')
WHERE client_id IS NULL
  AND NULLIF(payload->>'clientId', '') IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM clients c
    WHERE c.id = NULLIF(analytics_shares.payload->>'clientId', '')
      AND c.organization_id = analytics_shares.organization_id
  );
ALTER TABLE analytics_shares
  ADD CONSTRAINT analytics_shares_client_org_fk
  FOREIGN KEY (client_id, organization_id) REFERENCES clients(id, organization_id)
  ON DELETE SET NULL (client_id);
CREATE INDEX analytics_shares_client_id_idx ON analytics_shares(client_id);

CREATE TABLE crm_client_profiles (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  source TEXT,
  preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  companions JSONB NOT NULL DEFAULT '[]'::jsonb,
  birthday DATE,
  comment TEXT,
  marketing_consent_at TIMESTAMPTZ,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (client_id),
  UNIQUE (id, organization_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES clients(id, organization_id) ON DELETE CASCADE
);
CREATE INDEX crm_client_profiles_org_archived_idx ON crm_client_profiles(organization_id, archived_at);

CREATE TABLE crm_deals (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  manager_id TEXT,
  stage TEXT NOT NULL CHECK (stage IN ('new_lead','collection_sent','discussion','booking','payment','awaiting_departure','completed','refused')),
  destination TEXT,
  date_from DATE,
  date_to DATE,
  adults INTEGER CHECK (adults IS NULL OR adults >= 0),
  children INTEGER CHECK (children IS NULL OR children >= 0),
  children_ages JSONB NOT NULL DEFAULT '[]'::jsonb,
  budget BIGINT CHECK (budget IS NULL OR budget >= 0),
  sale_amount BIGINT CHECK (sale_amount IS NULL OR sale_amount >= 0),
  retention_amount BIGINT CHECK (retention_amount IS NULL OR retention_amount >= 0),
  operator TEXT,
  booking_number TEXT,
  loss_reason TEXT,
  source TEXT,
  operator_settlement_closed BOOLEAN NOT NULL DEFAULT FALSE,
  operator_settlement_closed_at TIMESTAMPTZ,
  operator_settlement_closed_by TEXT,
  operator_final_amount BIGINT CHECK (operator_final_amount IS NULL OR operator_final_amount >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, organization_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES clients(id, organization_id),
  FOREIGN KEY (manager_id, organization_id) REFERENCES users(id, organization_id),
  FOREIGN KEY (operator_settlement_closed_by, organization_id) REFERENCES users(id, organization_id),
  CHECK (date_to IS NULL OR date_from IS NULL OR date_to >= date_from),
  CHECK (
    (operator_settlement_closed = FALSE AND operator_settlement_closed_at IS NULL
      AND operator_settlement_closed_by IS NULL)
    OR
    (operator_settlement_closed = TRUE AND operator_settlement_closed_at IS NOT NULL
      AND operator_settlement_closed_by IS NOT NULL AND operator_final_amount IS NOT NULL)
  )
);
CREATE INDEX crm_deals_org_stage_idx ON crm_deals(organization_id, stage, created_at DESC);
CREATE INDEX crm_deals_org_manager_idx ON crm_deals(organization_id, manager_id, updated_at DESC);
CREATE INDEX crm_deals_org_client_idx ON crm_deals(organization_id, client_id, created_at DESC);
CREATE INDEX crm_deals_org_departure_idx ON crm_deals(organization_id, date_from);

CREATE TABLE crm_deal_tour (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  copied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (deal_id),
  FOREIGN KEY (deal_id, organization_id) REFERENCES crm_deals(id, organization_id) ON DELETE CASCADE
);

CREATE TABLE crm_deal_collections (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  share_id TEXT NOT NULL,
  collection_id TEXT,
  title_snapshot TEXT NOT NULL,
  sent_at TIMESTAMPTZ,
  channel TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (deal_id, share_id),
  FOREIGN KEY (deal_id, organization_id) REFERENCES crm_deals(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (client_id, organization_id) REFERENCES clients(id, organization_id),
  FOREIGN KEY (share_id, organization_id) REFERENCES analytics_shares(id, organization_id),
  FOREIGN KEY (collection_id, organization_id) REFERENCES collections(id, organization_id) ON DELETE SET NULL (collection_id)
);
CREATE INDEX crm_deal_collections_org_client_idx ON crm_deal_collections(organization_id, client_id, sent_at DESC);
CREATE INDEX crm_deal_collections_collection_idx ON crm_deal_collections(collection_id);

CREATE TABLE crm_tasks (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  deal_id TEXT,
  client_id TEXT,
  assignee_id TEXT,
  type TEXT NOT NULL,
  text TEXT NOT NULL,
  due_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  source TEXT NOT NULL DEFAULT 'manual',
  dedupe_key TEXT,
  suppressed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  FOREIGN KEY (deal_id, organization_id) REFERENCES crm_deals(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (client_id, organization_id) REFERENCES clients(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (assignee_id, organization_id) REFERENCES users(id, organization_id)
);
CREATE UNIQUE INDEX crm_tasks_org_dedupe_uidx ON crm_tasks(organization_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX crm_tasks_org_due_idx ON crm_tasks(organization_id, due_at, completed_at);
CREATE INDEX crm_tasks_org_assignee_idx ON crm_tasks(organization_id, assignee_id, due_at);

CREATE TABLE crm_payment_plans (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('customer_to_agency', 'agency_to_operator')),
  amount BIGINT NOT NULL CHECK (amount > 0),
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'expected' CHECK (status IN ('expected', 'partial', 'paid', 'cancelled')),
  comment TEXT,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, deal_id, organization_id, direction),
  FOREIGN KEY (deal_id, organization_id) REFERENCES crm_deals(id, organization_id) ON DELETE CASCADE,
  CHECK ((status = 'cancelled' AND cancelled_at IS NOT NULL AND NULLIF(BTRIM(cancel_reason), '') IS NOT NULL)
      OR (status <> 'cancelled' AND cancelled_at IS NULL AND cancel_reason IS NULL))
);
CREATE INDEX crm_payment_plans_org_due_idx ON crm_payment_plans(organization_id, due_at, status);
CREATE INDEX crm_payment_plans_deal_idx ON crm_payment_plans(deal_id, due_at);

CREATE TABLE crm_payments (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  deal_id TEXT NOT NULL,
  plan_id TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('customer_to_agency', 'agency_to_customer', 'agency_to_operator', 'operator_to_agency')),
  amount BIGINT NOT NULL CHECK (amount > 0),
  paid_at TIMESTAMPTZ NOT NULL,
  method TEXT,
  comment TEXT,
  reason TEXT,
  voided_at TIMESTAMPTZ,
  void_reason TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (deal_id, organization_id) REFERENCES crm_deals(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (plan_id, deal_id, organization_id, direction)
    REFERENCES crm_payment_plans(id, deal_id, organization_id, direction),
  FOREIGN KEY (created_by, organization_id) REFERENCES users(id, organization_id),
  CHECK (direction IN ('customer_to_agency', 'agency_to_operator') OR plan_id IS NULL),
  CHECK ((voided_at IS NULL AND void_reason IS NULL)
      OR (voided_at IS NOT NULL AND NULLIF(BTRIM(void_reason), '') IS NOT NULL))
);
CREATE INDEX crm_payments_org_deal_paid_idx ON crm_payments(organization_id, deal_id, paid_at);
CREATE INDEX crm_payments_plan_idx ON crm_payments(plan_id) WHERE plan_id IS NOT NULL;

CREATE TABLE crm_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  deal_id TEXT,
  client_id TEXT,
  type TEXT NOT NULL,
  actor_id TEXT,
  source TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (deal_id, organization_id) REFERENCES crm_deals(id, organization_id) ON DELETE SET NULL (deal_id),
  FOREIGN KEY (client_id, organization_id) REFERENCES clients(id, organization_id) ON DELETE SET NULL (client_id),
  FOREIGN KEY (actor_id, organization_id) REFERENCES users(id, organization_id)
);
CREATE INDEX crm_events_org_created_idx ON crm_events(organization_id, created_at DESC);
CREATE INDEX crm_events_deal_created_idx ON crm_events(deal_id, created_at DESC);
CREATE INDEX crm_events_client_created_idx ON crm_events(client_id, created_at DESC);

CREATE TABLE crm_settings (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL UNIQUE REFERENCES organizations(id) ON DELETE CASCADE,
  managers_can_view_all_deals BOOLEAN NOT NULL DEFAULT FALSE,
  manager_permissions JSONB NOT NULL DEFAULT '{"operator_payments":false,"refunds":false,"close_operator_settlement":false,"manage_inbox":false}'::jsonb,
  signal_thresholds JSONB NOT NULL DEFAULT '{"debt_before_departure_days":7}'::jsonb,
  loss_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  notifications JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0)
);

CREATE TABLE crm_inbox (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  share_id TEXT,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'processed', 'deferred', 'manual_review', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ,
  last_error TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, request_id),
  UNIQUE (organization_id, dedupe_key),
  FOREIGN KEY (share_id, organization_id) REFERENCES analytics_shares(id, organization_id) ON DELETE SET NULL (share_id)
);
CREATE INDEX crm_inbox_org_status_next_idx ON crm_inbox(organization_id, status, next_attempt_at);
CREATE INDEX crm_inbox_org_created_idx ON crm_inbox(organization_id, created_at DESC);

CREATE TABLE crm_drafts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('client', 'deal', 'task')),
  entity_id TEXT,
  draft_key UUID NOT NULL,
  draft_payload JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (user_id, organization_id) REFERENCES users(id, organization_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX crm_drafts_key_uidx
  ON crm_drafts(organization_id, user_id, entity_type, draft_key);
CREATE UNIQUE INDEX crm_drafts_entity_uidx
  ON crm_drafts(organization_id, user_id, entity_type, entity_id)
  WHERE entity_id IS NOT NULL;
CREATE INDEX crm_drafts_expiry_idx ON crm_drafts(expires_at);

COMMIT;
