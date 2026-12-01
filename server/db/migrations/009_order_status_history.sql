-- Immutable audit trail for order status transitions.
CREATE TABLE IF NOT EXISTS order_status_history (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  previous_status TEXT,
  new_status TEXT NOT NULL CHECK (new_status IN ('pending', 'paid', 'failed', 'cancelled')),
  source TEXT NOT NULL DEFAULT 'system',
  comment TEXT,
  actor_user_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS order_status_history_order_created_idx ON order_status_history (order_id, created_at ASC, id ASC);
INSERT INTO order_status_history(id, order_id, previous_status, new_status, source, comment, created_at)
SELECT 'order-status-initial-' || md5(o.id), o.id, NULL, o.status, 'migration',
       'Начальный статус перенесён при создании истории заказа', o.created_at
FROM orders o
WHERE NOT EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id);
