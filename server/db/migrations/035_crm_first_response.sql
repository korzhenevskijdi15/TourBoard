-- Only deals created after this migration participate in response tracking.
-- Do not infer a response or a missing contact from historic task/activity data.
ALTER TABLE crm_deals ADD COLUMN response_tracking_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE crm_deals ALTER COLUMN response_tracking_enabled SET DEFAULT TRUE;

ALTER TABLE crm_tasks ADD COLUMN contact_outcome TEXT
  CHECK (contact_outcome IS NULL OR contact_outcome IN ('answered','unreachable'));

-- The first explicitly recorded answer is immutable and unique per deal.
CREATE UNIQUE INDEX crm_events_first_response_uidx
  ON crm_events(organization_id,deal_id)
  WHERE type='first_response_recorded' AND deal_id IS NOT NULL;
CREATE INDEX crm_deals_response_cohort_idx
  ON crm_deals(organization_id,created_at,id) WHERE response_tracking_enabled;
