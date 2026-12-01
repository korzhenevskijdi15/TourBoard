-- Efficiently claim Creator-level organization event notifications.
CREATE INDEX IF NOT EXISTS notification_deliveries_creator_due_idx
  ON notification_deliveries (scheduled_for)
  WHERE notification_type LIKE 'creator_event_%' AND status IN ('pending','failed');
