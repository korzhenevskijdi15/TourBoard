-- Tariff system foundation. These tables are intentionally independent of the
-- legacy JSONB snapshot so later organization deletion cannot erase audit records.
CREATE TABLE IF NOT EXISTS tariffs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  publish_on_site BOOLEAN NOT NULL DEFAULT FALSE,
  user_limit INTEGER NOT NULL CHECK (user_limit >= 1),
  available_templates JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(available_templates) = 'array'),
  analytics_level TEXT NOT NULL CHECK (analytics_level IN ('basic', 'advanced')),
  monthly_price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (monthly_price >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tariffs_public_active_idx ON tariffs (status, publish_on_site) WHERE status = 'active';

-- No foreign keys to organizations or tariffs: immutable history must survive
-- organization removal and tariff archival/deletion workflows.
CREATE TABLE IF NOT EXISTS organization_tariff_history (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  previous_tariff_id TEXT,
  new_tariff_id TEXT,
  action TEXT NOT NULL,
  reason TEXT,
  actor_user_id TEXT,
  effective_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS organization_tariff_history_org_time_idx
  ON organization_tariff_history (organization_id, effective_at DESC);
CREATE INDEX IF NOT EXISTS organization_tariff_history_actor_idx
  ON organization_tariff_history (actor_user_id, effective_at DESC);

CREATE TABLE IF NOT EXISTS organization_access_history (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  access_type TEXT,
  reason TEXT,
  actor_user_id TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS organization_access_history_org_time_idx
  ON organization_access_history (organization_id, occurred_at DESC);

-- Trial eligibility is retained independently from the organization record.
-- browser_hash stores a one-way hash, never a raw browser identifier.
CREATE TABLE IF NOT EXISTS trial_registry (
  id TEXT PRIMARY KEY,
  normalized_email TEXT NOT NULL,
  browser_hash TEXT,
  organization_id TEXT,
  first_trial_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  max_trial_days INTEGER NOT NULL DEFAULT 7 CHECK (max_trial_days BETWEEN 1 AND 14),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS trial_registry_email_idx ON trial_registry (normalized_email);
CREATE INDEX IF NOT EXISTS trial_registry_browser_hash_idx ON trial_registry (browser_hash) WHERE browser_hash IS NOT NULL;

-- Central append-only administrative event journal.
CREATE TABLE IF NOT EXISTS system_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT,
  event_type TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS system_events_org_time_idx ON system_events (organization_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS system_events_type_time_idx ON system_events (event_type, occurred_at DESC);

-- Idempotency key prevents duplicate emails when periodic jobs are retried.
CREATE TABLE IF NOT EXISTS notification_deliveries (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  organization_id TEXT,
  recipient TEXT NOT NULL,
  notification_type TEXT NOT NULL,
  scheduled_for TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  last_error TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS notification_deliveries_pending_idx
  ON notification_deliveries (scheduled_for) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS notification_deliveries_org_idx
  ON notification_deliveries (organization_id, scheduled_for DESC);
