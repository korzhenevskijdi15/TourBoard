-- Do not automatically retry SMTP attempts with an uncertain outcome.
ALTER TABLE notification_deliveries DROP CONSTRAINT IF EXISTS notification_deliveries_status_check;
ALTER TABLE notification_deliveries ADD CONSTRAINT notification_deliveries_status_check
  CHECK (status IN ('pending','sending','sent','failed','cancelled','skipped','unknown'));
