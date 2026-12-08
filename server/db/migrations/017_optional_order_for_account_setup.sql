-- Public trial registration can issue a password setup link without creating a paid order.
ALTER TABLE account_setup_tokens ALTER COLUMN order_id DROP NOT NULL;
