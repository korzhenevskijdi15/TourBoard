-- Independent prices for 1, 3, 6 and 12-month order periods.
ALTER TABLE tariffs ADD COLUMN IF NOT EXISTS period_prices JSONB NOT NULL DEFAULT '{}'::jsonb;
UPDATE tariffs SET period_prices = jsonb_build_object('1', monthly_price) WHERE period_prices = '{}'::jsonb;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_period_months_check;
ALTER TABLE orders ADD CONSTRAINT orders_period_months_check CHECK (period_months IN (1, 3, 6, 12));
