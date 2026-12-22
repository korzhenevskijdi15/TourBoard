-- Preferences remain available when a messenger is disconnected.
CREATE TABLE IF NOT EXISTS messenger_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  signal_types TEXT[] NOT NULL DEFAULT ARRAY['crm_share_first_opened','crm_booking_request','crm_contact_clicked']::TEXT[],
  scope TEXT NOT NULL DEFAULT 'own' CHECK (scope IN ('own','organization')),
  quiet_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  quiet_start TEXT NOT NULL DEFAULT '22:00' CHECK (quiet_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_end TEXT NOT NULL DEFAULT '08:00' CHECK (quiet_end ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  time_zone TEXT NOT NULL DEFAULT 'Europe/Moscow',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (NOT quiet_enabled OR quiet_start <> quiet_end)
);
