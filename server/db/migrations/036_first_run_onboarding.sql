-- Only accounts created after this migration are eligible. No existing account is backfilled.
CREATE TABLE first_run_onboarding (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  run_id UUID NOT NULL UNIQUE,
  step TEXT NOT NULL CHECK (step IN ('choose','collect','share','stats','done','skipped')),
  mode TEXT CHECK (mode IN ('extension','manual')),
  collection_id TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
