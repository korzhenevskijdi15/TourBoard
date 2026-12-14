-- CRM becomes an explicit tariff option that the Creator switches on in tariff settings.
BEGIN;

ALTER TABLE tariffs ADD COLUMN IF NOT EXISTS crm_enabled BOOLEAN NOT NULL DEFAULT FALSE;

-- Keep current access: tariffs of the «Команда» and «Агентство» families already include CRM.
UPDATE tariffs
   SET crm_enabled = TRUE
 WHERE split_part(btrim(name), ' ', 1) IN ('Команда', 'команда', 'КОМАНДА', 'Агентство', 'агентство', 'АГЕНТСТВО');

COMMIT;
