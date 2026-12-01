-- Internal order records are created before payment. Organization provisioning
-- remains a separate post-payment operation and is not implemented by this migration.
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  buyer_email TEXT NOT NULL,
  tariff_id TEXT NOT NULL,
  period_months INTEGER NOT NULL DEFAULT 1 CHECK (period_months = 1),
  payment_type TEXT NOT NULL DEFAULT 'one_time' CHECK (payment_type = 'one_time'),
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'cancelled')),
  snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  payment_provider TEXT,
  provider_payment_id TEXT,
  organization_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ,
  access_starts_at TIMESTAMPTZ,
  access_expires_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((status <> 'paid') OR paid_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS orders_email_created_idx ON orders (buyer_email, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_status_created_idx ON orders (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS orders_provider_payment_idx
  ON orders (payment_provider, provider_payment_id)
  WHERE payment_provider IS NOT NULL AND provider_payment_id IS NOT NULL;

-- Generic webhook inbox for future provider integration. A provider event can
-- be accepted only once; signature verification and processing stay provider-specific.
CREATE TABLE IF NOT EXISTS payment_webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  order_id TEXT,
  processing_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (processing_status IN ('pending', 'processed', 'failed')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  UNIQUE (provider, external_event_id)
);
CREATE INDEX IF NOT EXISTS payment_webhook_events_order_idx
  ON payment_webhook_events (order_id, received_at DESC);
