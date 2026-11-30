-- Subscription notification hygiene: allow stale and missed reminders to be closed without delivery.
ALTER TABLE notification_deliveries DROP CONSTRAINT IF EXISTS notification_deliveries_status_check;
ALTER TABLE notification_deliveries ADD CONSTRAINT notification_deliveries_status_check
  CHECK (status IN ('pending','sending','sent','failed','cancelled','skipped'));

CREATE INDEX IF NOT EXISTS notification_deliveries_subscription_due_idx
  ON notification_deliveries (scheduled_for)
  WHERE notification_type LIKE 'subscription_%' AND status IN ('pending','failed');
