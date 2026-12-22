-- Opt-in per tariff and global emergency switches (no credentials in SQL).
ALTER TABLE tariffs ADD COLUMN IF NOT EXISTS telegram_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE tariffs ADD COLUMN IF NOT EXISTS max_enabled BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS messenger_platform_settings (
  provider TEXT PRIMARY KEY CHECK (provider IN ('telegram','max')),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO messenger_platform_settings(provider) VALUES ('telegram'),('max') ON CONFLICT DO NOTHING;
