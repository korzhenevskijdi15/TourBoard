-- Indexes for Creator event journal filtering and chronological browsing.
CREATE INDEX IF NOT EXISTS system_events_time_id_idx
  ON system_events (occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS system_events_actor_time_idx
  ON system_events (actor_user_id, occurred_at DESC);
