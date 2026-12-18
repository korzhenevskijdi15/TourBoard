-- Договор из сделки: реквизиты агентства, справочник туроператоров, свой шаблон договора
-- и номер договора в сделке. Паспортные данные туристов здесь не хранятся: менеджер вводит
-- их при формировании договора, и они попадают только в файл.
BEGIN;

ALTER TABLE crm_settings ADD COLUMN IF NOT EXISTS requisites JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE crm_settings ADD COLUMN IF NOT EXISTS contract_counter INTEGER NOT NULL DEFAULT 0
  CHECK (contract_counter >= 0);

ALTER TABLE crm_deals ADD COLUMN IF NOT EXISTS contract_number TEXT;
ALTER TABLE crm_deals ADD COLUMN IF NOT EXISTS contract_date DATE;

CREATE TABLE IF NOT EXISTS crm_tour_operators (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (BTRIM(name) <> ''),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_tour_operators_org_name_uidx
  ON crm_tour_operators(organization_id, LOWER(name));

CREATE TABLE IF NOT EXISTS crm_document_templates (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('contract')),
  file_name TEXT NOT NULL,
  content BYTEA NOT NULL,
  uploaded_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, kind)
);

COMMIT;
