-- Credentials are isolated from application state, organization exports and API payloads.
CREATE TABLE organization_mail_connections (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('yandex', 'mail', 'gmail')),
  email TEXT NOT NULL,
  encrypted_password TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
