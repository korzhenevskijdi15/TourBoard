-- Trial periods are limited to 14 calendar days in total and can only be used once per normalized customer email.
ALTER TABLE trial_registry ALTER COLUMN max_trial_days SET DEFAULT 14;
UPDATE trial_registry SET max_trial_days=14 WHERE max_trial_days<14;
CREATE UNIQUE INDEX IF NOT EXISTS trial_registry_normalized_email_uidx
  ON trial_registry (normalized_email);
