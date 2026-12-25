-- Only public trial registrations created after this migration are enrolled.
-- Keep successful actions independently of current sessions and collections,
-- so signing out or deleting a collection cannot trigger an irrelevant email.
CREATE TABLE trial_activation_state (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  registered_at TIMESTAMPTZ NOT NULL,
  access_sent_at TIMESTAMPTZ,
  first_login_at TIMESTAMPTZ,
  first_collection_at TIMESTAMPTZ,
  opted_out_at TIMESTAMPTZ
);

CREATE TABLE trial_activation_opt_out_tokens (
  token_hash TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES trial_activation_state(organization_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX trial_activation_opt_out_org_idx ON trial_activation_opt_out_tokens(organization_id);

CREATE INDEX notification_deliveries_trial_activation_due_idx
  ON notification_deliveries(scheduled_for)
  WHERE status='pending' AND notification_type IN ('trial_activation_no_login','trial_activation_no_collection');

CREATE FUNCTION trial_activation_mark_collection() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.organization_id IS NOT NULL THEN
    UPDATE trial_activation_state SET first_collection_at=COALESCE(first_collection_at,NOW())
      WHERE organization_id=NEW.organization_id AND first_collection_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trial_activation_collection_saved
  AFTER INSERT ON collections FOR EACH ROW EXECUTE FUNCTION trial_activation_mark_collection();
