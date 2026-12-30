-- Configurable notification types per tariff, with the old CRM defaults preserved.
ALTER TABLE tariffs ADD COLUMN IF NOT EXISTS messenger_signal_types TEXT[];
UPDATE tariffs SET messenger_signal_types=CASE WHEN crm_enabled THEN
  ARRAY['crm_share_first_opened','crm_booking_request','crm_contact_clicked','crm_share_reopened','crm_share_high_interest','crm_share_not_opened']::TEXT[]
  ELSE ARRAY['crm_share_first_opened','crm_contact_clicked','crm_share_reopened','crm_share_not_opened']::TEXT[] END
WHERE messenger_signal_types IS NULL;
ALTER TABLE tariffs ALTER COLUMN messenger_signal_types SET DEFAULT
  ARRAY['crm_share_first_opened','crm_contact_clicked','crm_share_reopened','crm_share_not_opened']::TEXT[];
ALTER TABLE tariffs ALTER COLUMN messenger_signal_types SET NOT NULL;
-- Collection notifications are not attached to any CRM deal.
ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS share_id TEXT;
ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS source_event_id TEXT;
ALTER TABLE messenger_outbox ADD COLUMN IF NOT EXISTS source_event_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS messenger_outbox_share_idx ON messenger_outbox(organization_id,share_id,event_type) WHERE share_id IS NOT NULL;
