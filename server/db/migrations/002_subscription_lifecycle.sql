-- Subscription lifecycle: deduplicated access events and retryable email deliveries.
ALTER TABLE organization_access_history ADD COLUMN IF NOT EXISTS dedupe_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS organization_access_history_dedupe_idx
  ON organization_access_history (dedupe_key) WHERE dedupe_key IS NOT NULL;
ALTER TABLE system_events ADD COLUMN IF NOT EXISTS event_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS system_events_event_key_idx
  ON system_events (event_key) WHERE event_key IS NOT NULL;
ALTER TABLE notification_deliveries ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notification_deliveries ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE notification_deliveries DROP CONSTRAINT IF EXISTS notification_deliveries_status_check;
ALTER TABLE notification_deliveries ADD CONSTRAINT notification_deliveries_status_check
  CHECK (status IN ('pending','sending','sent','failed'));
UPDATE notification_deliveries SET updated_at=COALESCE(sent_at,scheduled_for,NOW()) WHERE updated_at IS NULL;
