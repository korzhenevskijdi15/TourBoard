-- A deal is created when a collection is saved, before it is sent: the link exists
-- without a share until the collection is sent (by email or by a tracked link).
BEGIN;

ALTER TABLE crm_deal_collections ALTER COLUMN share_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS crm_deal_collections_unsent_uidx
  ON crm_deal_collections(deal_id, collection_id)
  WHERE share_id IS NULL AND collection_id IS NOT NULL;

COMMIT;
