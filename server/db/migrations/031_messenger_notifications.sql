-- Private messenger subscriptions and durable notification outbox.
CREATE TABLE IF NOT EXISTS messenger_connections (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('telegram','max')),
  chat_id TEXT NOT NULL,
  generation TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_test_at TIMESTAMPTZ,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, provider),
  UNIQUE (provider, chat_id),
  UNIQUE (user_id, provider, generation)
);

CREATE TABLE IF NOT EXISTS messenger_link_tokens (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('telegram','max')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (user_id, provider)
);

CREATE TABLE IF NOT EXISTS messenger_outbox (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  generation TEXT NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  event_type TEXT NOT NULL,
  deal_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','sending','sent','failed','unknown','cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  last_error TEXT,
  FOREIGN KEY (user_id, provider, generation)
    REFERENCES messenger_connections(user_id, provider, generation) ON DELETE CASCADE,
  UNIQUE (user_id, provider, generation, event_key)
);
CREATE INDEX IF NOT EXISTS messenger_outbox_pending_idx
  ON messenger_outbox (next_attempt_at, id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS messenger_outbox_org_idx ON messenger_outbox (organization_id);
