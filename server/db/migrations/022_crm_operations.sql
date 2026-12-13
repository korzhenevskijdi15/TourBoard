-- CRM v1.5 operational indexes and durable inbox resolution metadata.
BEGIN;

ALTER TABLE booking_consents ADD COLUMN request_id TEXT;
CREATE UNIQUE INDEX booking_consents_org_request_uq ON booking_consents(organization_id,request_id) WHERE request_id IS NOT NULL;

ALTER TABLE crm_inbox
  ADD COLUMN locked_at TIMESTAMPTZ,
  ADD COLUMN resolved_at TIMESTAMPTZ,
  ADD COLUMN resolved_by TEXT,
  ADD COLUMN resolution JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD CONSTRAINT crm_inbox_resolved_by_org_fk
    FOREIGN KEY (resolved_by, organization_id) REFERENCES users(id, organization_id) ON DELETE SET NULL (resolved_by);

ALTER TABLE crm_events ADD COLUMN share_id TEXT;
ALTER TABLE crm_events
  ADD CONSTRAINT crm_events_share_org_fk
    FOREIGN KEY (share_id, organization_id) REFERENCES analytics_shares(id, organization_id)
    ON DELETE SET NULL (share_id);

CREATE INDEX crm_inbox_due_retry_idx
  ON crm_inbox(status, next_attempt_at, created_at)
  WHERE status IN ('pending', 'failed', 'processing');
CREATE INDEX crm_inbox_org_resolved_idx
  ON crm_inbox(organization_id, resolved_at DESC)
  WHERE resolved_at IS NOT NULL;
CREATE INDEX crm_events_share_created_idx
  ON crm_events(organization_id, share_id, created_at DESC)
  WHERE share_id IS NOT NULL;
CREATE INDEX crm_tasks_open_due_idx
  ON crm_tasks(organization_id, due_at, assignee_id)
  WHERE completed_at IS NULL AND suppressed_at IS NULL;
CREATE INDEX crm_deals_open_manager_idx
  ON crm_deals(organization_id, manager_id, date_from)
  WHERE stage NOT IN ('completed', 'refused');

COMMIT;
