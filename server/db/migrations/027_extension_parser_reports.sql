-- Сбои парсеров расширения Chrome: расширение сообщает, что на сайте туроператора
-- не нашлось нужное поле или сохранение упало. Одинаковые сбои схлопываются
-- в одну строку со счётчиком, чтобы Создатель видел, какой сайт сломался.
BEGIN;

CREATE TABLE IF NOT EXISTS extension_parser_reports (
  id TEXT PRIMARY KEY,
  report_key TEXT NOT NULL UNIQUE,
  site TEXT NOT NULL,
  parser TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('error', 'missing_fields')),
  fields TEXT[] NOT NULL DEFAULT '{}',
  message TEXT NOT NULL DEFAULT '',
  extension_version TEXT NOT NULL DEFAULT '',
  last_page TEXT NOT NULL DEFAULT '',
  last_organization_id TEXT,
  organization_ids TEXT[] NOT NULL DEFAULT '{}',
  occurrences INTEGER NOT NULL DEFAULT 1,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS extension_parser_reports_last_seen_idx ON extension_parser_reports(last_seen_at DESC);

COMMIT;
