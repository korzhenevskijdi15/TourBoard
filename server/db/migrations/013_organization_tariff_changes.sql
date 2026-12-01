-- Pending tariff downgrades are kept separately from the active organization tariff.
CREATE TABLE IF NOT EXISTS organization_tariff_changes (
  organization_id TEXT PRIMARY KEY,
  previous_tariff_id TEXT NOT NULL,
  new_tariff_id TEXT NOT NULL,
  effective_at TIMESTAMPTZ NOT NULL,
  actor_user_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS organization_tariff_changes_due_idx ON organization_tariff_changes(effective_at);
