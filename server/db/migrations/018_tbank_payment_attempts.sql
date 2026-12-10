-- Persist the active T-Bank payment attempt so checkout retries do not create duplicate charges.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS provider_order_id TEXT,
  ADD COLUMN IF NOT EXISTS payment_url TEXT,
  ADD COLUMN IF NOT EXISTS payment_attempt INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS orders_provider_order_idx
  ON orders (payment_provider, provider_order_id)
  WHERE payment_provider IS NOT NULL AND provider_order_id IS NOT NULL;
