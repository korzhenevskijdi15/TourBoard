-- Preserve evidence that a visitor explicitly accepted the personal-data policy
-- when submitting a public booking inquiry.
CREATE TABLE IF NOT EXISTS booking_consents (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  collection_id TEXT NOT NULL,
  offer_index INTEGER NOT NULL CHECK (offer_index >= 0),
  client_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  privacy_consent BOOLEAN NOT NULL CHECK (privacy_consent = TRUE),
  policy_version TEXT NOT NULL,
  policy_url TEXT NOT NULL,
  consented_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (NULLIF(BTRIM(phone), '') IS NOT NULL OR NULLIF(BTRIM(email), '') IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS booking_consents_organization_created_idx
  ON booking_consents (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS booking_consents_collection_created_idx
  ON booking_consents (collection_id, created_at DESC);
