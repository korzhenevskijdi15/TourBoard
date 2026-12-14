-- Indexes for the per-minute CRM signal scan and for client duplicate checks.
BEGIN;

-- Client opens and contact clicks of one shared collection.
CREATE INDEX IF NOT EXISTS analytics_events_org_share_type_created_idx
  ON analytics_events (organization_id, share_id, event_type, created_at);

-- "Was this contact click already turned into a CRM event?"
CREATE INDEX IF NOT EXISTS crm_events_contact_click_source_idx
  ON crm_events (organization_id, (payload->>'analyticsEventId'))
  WHERE type = 'contact_clicked';

-- Normalized contacts: last 10 phone digits (8 and +7 match) and lower-case email.
CREATE INDEX IF NOT EXISTS clients_org_phone_key_idx
  ON clients (organization_id, right(regexp_replace(coalesce(payload->>'phone', ''), '[^0-9]', '', 'g'), 10));
CREATE INDEX IF NOT EXISTS clients_org_email_idx
  ON clients (organization_id, lower(coalesce(payload->>'email', '')));

COMMIT;
