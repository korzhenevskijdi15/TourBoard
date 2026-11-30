-- TourBoard PostgreSQL initial schema.
-- JSONB payloads preserve the existing data model during the first migration stage.
CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  admin_id TEXT,
  payload JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  organization_id TEXT,
  role TEXT,
  payload JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS users_organization_id_idx ON users (organization_id);
CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  organization_id TEXT,
  payload JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS clients_organization_id_idx ON clients (organization_id);
CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  organization_id TEXT,
  owner_id TEXT,
  client_id TEXT,
  created_at TIMESTAMPTZ,
  payload JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS collections_organization_id_idx ON collections (organization_id);
CREATE INDEX IF NOT EXISTS collections_owner_id_idx ON collections (owner_id);
CREATE INDEX IF NOT EXISTS collections_client_id_idx ON collections (client_id);
CREATE INDEX IF NOT EXISTS collections_created_at_idx ON collections (created_at);
CREATE TABLE IF NOT EXISTS analytics_shares (
  id TEXT PRIMARY KEY,
  collection_id TEXT,
  organization_id TEXT,
  created_at TIMESTAMPTZ,
  payload JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS analytics_shares_collection_id_idx ON analytics_shares (collection_id);
CREATE INDEX IF NOT EXISTS analytics_shares_organization_id_idx ON analytics_shares (organization_id);
CREATE TABLE IF NOT EXISTS analytics_events (
  id TEXT PRIMARY KEY,
  share_id TEXT,
  collection_id TEXT,
  organization_id TEXT,
  event_type TEXT,
  created_at TIMESTAMPTZ,
  payload JSONB NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS analytics_events_collection_created_idx ON analytics_events (collection_id, created_at);
CREATE INDEX IF NOT EXISTS analytics_events_share_id_idx ON analytics_events (share_id);
CREATE INDEX IF NOT EXISTS analytics_events_organization_created_idx ON analytics_events (organization_id, created_at);
CREATE INDEX IF NOT EXISTS analytics_events_type_created_idx ON analytics_events (event_type, created_at);
CREATE TABLE IF NOT EXISTS app_state (
  id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Versioned, additive database migrations. Each migration is applied once at startup.
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
