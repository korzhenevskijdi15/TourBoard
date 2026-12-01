-- Organization opt-in auto-renewal settings and future renewal-order preparation.
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_payment_type_check;
ALTER TABLE orders ADD CONSTRAINT orders_payment_type_check CHECK (payment_type IN ('one_time', 'auto_renew'));
CREATE TABLE IF NOT EXISTS organization_auto_renewals (
  organization_id TEXT PRIMARY KEY,
  tariff_id TEXT NOT NULL,
  period_months INTEGER NOT NULL CHECK (period_months IN (1, 3, 6, 12)),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'disabled' CHECK (status IN ('active', 'awaiting_payment', 'disabled', 'paused')),
  next_charge_at TIMESTAMPTZ,
  last_price NUMERIC(12,2) CHECK (last_price IS NULL OR last_price >= 0),
  pending_order_id TEXT,
  consented_at TIMESTAMPTZ,
  consented_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (NOT enabled OR consented_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS organization_auto_renewals_due_idx ON organization_auto_renewals (next_charge_at) WHERE enabled = TRUE AND status = 'active';
ALTER TABLE organization_notifications ADD COLUMN IF NOT EXISTS notification_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS organization_notifications_notification_key_idx ON organization_notifications (notification_key) WHERE notification_key IS NOT NULL;
