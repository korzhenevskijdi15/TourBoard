-- One-time links for setting an administrator password after manual order confirmation.
CREATE TABLE IF NOT EXISTS account_setup_tokens (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS account_setup_tokens_user_created_idx
  ON account_setup_tokens (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS account_setup_tokens_order_idx
  ON account_setup_tokens (order_id, created_at DESC);
