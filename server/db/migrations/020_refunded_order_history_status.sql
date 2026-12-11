-- Allow the terminal order status history to record a confirmed full refund.
-- Refund confirmation remains gated by the T-Bank REFUNDED provider status.
ALTER TABLE order_status_history
  DROP CONSTRAINT IF EXISTS order_status_history_new_status_check;

ALTER TABLE order_status_history
  ADD CONSTRAINT order_status_history_new_status_check
  CHECK (new_status IN ('pending', 'paid', 'failed', 'cancelled', 'refunded'));
