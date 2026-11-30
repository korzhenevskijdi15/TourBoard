-- In-app notifications delivered to organization administrators and managers.
-- Kept independently from the JSONB snapshot and retained as an auditable record.
CREATE TABLE IF NOT EXISTS organization_notifications (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  notification_type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS organization_notifications_unread_idx
  ON organization_notifications (organization_id, created_at DESC)
  WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS organization_notifications_org_time_idx
  ON organization_notifications (organization_id, created_at DESC);
