-- Add the idempotency key used by system event writers.
-- A unique index allows multiple NULL values while preventing duplicate keyed events.
ALTER TABLE system_events
  ADD COLUMN IF NOT EXISTS event_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS system_events_event_key_unique_idx
  ON system_events (event_key);
