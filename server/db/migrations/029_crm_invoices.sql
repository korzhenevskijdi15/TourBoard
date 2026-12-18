-- Счёт из сделки: свой счётчик номеров и свой шаблон Word рядом с шаблоном договора.
BEGIN;

ALTER TABLE crm_settings ADD COLUMN IF NOT EXISTS invoice_counter INTEGER NOT NULL DEFAULT 0
  CHECK (invoice_counter >= 0);

ALTER TABLE crm_document_templates DROP CONSTRAINT IF EXISTS crm_document_templates_kind_check;
ALTER TABLE crm_document_templates ADD CONSTRAINT crm_document_templates_kind_check
  CHECK (kind IN ('contract', 'invoice'));

COMMIT;
