-- Общий для сервиса справочник туроператоров по выпискам из единого федерального реестра туроператоров.
-- Организация копирует туроператора из него в свой справочник (crm_tour_operators) и дополняет
-- агентским договором и финансовым обеспечением, которых в выписке нет.
CREATE TABLE IF NOT EXISTS tour_operator_registry (
  registry_number TEXT PRIMARY KEY,
  brand TEXT NOT NULL CHECK (BTRIM(brand) <> ''),
  aliases TEXT[] NOT NULL DEFAULT '{}',
  full_name TEXT NOT NULL,
  short_name TEXT NOT NULL DEFAULT '',
  inn TEXT NOT NULL DEFAULT '',
  ogrn TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  activity TEXT NOT NULL DEFAULT '',
  registry_order TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Внесён',
  checked_on DATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO tour_operator_registry
  (registry_number, brand, aliases, full_name, short_name, inn, ogrn, address, website, activity, registry_order, checked_on)
VALUES
  ('РТО 018486', 'Anex', ARRAY['anex', 'анекс', 'anex tour', 'анекс тур', 'анекс туризм'],
   'Общество с ограниченной ответственностью «АНЕКС ТУРИЗМ»', 'ООО «АНЕКС ТУРИЗМ»', '7743184470', '5167746402324',
   '127254, г. Москва, вн.тер.г. муниципальный округ Бутырский, пр-д Огородный, д. 16/1, стр. 5, помещ. 701',
   'www.anextour.ru', 'внутренний туризм, въездной туризм, выездной туризм', '34-Пр-17 от 30.01.2017', '2026-12-18'),
  ('РТО 016576', 'Pegas Touristik', ARRAY['pegas', 'пегас', 'pegas touristik', 'пегас туристик'],
   'Общество с ограниченной ответственностью «ПЕГАС ТУРИСТИК»', 'ООО «ПЕГАС ТУРИСТИК»', '7714126996', '1027700175293',
   '125319, г. Москва, ул. Коккинаки, д. 4, пом. IV',
   '', 'внутренний туризм, въездной туризм, выездной туризм', '83-Пр-16 от 15.03.2016', '2026-12-18'),
  ('РТО 016582', 'Coral Travel', ARRAY['coral', 'корал', 'coral travel', 'корал тревел'],
   'Общество с ограниченной ответственностью «КОРАЛ ТРЕВЕЛ»', 'ООО «КОРАЛ ТРЕВЕЛ»', '7707255341', '1027739844021',
   '107031, г. Москва, ул. Петровка, д. 15/13, стр. 5, этаж 3, пом. 1, комната 36',
   'www.coral.ru', 'внутренний туризм, въездной туризм, выездной туризм', '83-Пр-16 от 15.03.2016', '2026-12-18'),
  ('РТО 023654', 'Алеан', ARRAY['alean', 'алеан', 'туроператор алеан'],
   'Общество с ограниченной ответственностью «ТУРОПЕРАТОР АЛЕАН»', 'ООО «ТУРОПЕРАТОР АЛЕАН»', '7714480725', '1227700022450',
   '127083, г. Москва, ул. Верхняя Масловка, д. 20, эт. 1, пом. 30, ком. 3',
   'www.alean.ru', 'внутренний туризм, въездной туризм, выездной туризм', '201-Пр-22 от 16.05.2022', '2026-12-18'),
  ('РТО 017308', 'Дельфин', ARRAY['delfin', 'дельфин', 'то дельфин', 'туроператор дельфин'],
   'Общество с ограниченной ответственностью «ТУРОПЕРАТОР ДЕЛЬФИН»', 'ООО «ТО ДЕЛЬФИН»', '7714368843', '5157746261052',
   '127015, г. Москва, Бумажный проезд, д. 14, стр. 2, эт. 8, пом. I, ком. 17',
   'delfin-tour.ru', 'внутренний туризм, въездной туризм, выездной туризм', '244-Пр-16 от 20.06.2016', '2026-12-18'),
  ('РТО 011961', 'Мультитур', ARRAY['multitour', 'мультитур', 'мультитур.ру', 'multitour.ru'],
   'Общество с ограниченной ответственностью «МУЛЬТИТУР.РУ»', 'ООО «МУЛЬТИТУР.РУ»', '7707818467', '5137746066937',
   '127474, г. Москва, вн.тер.г. муниципальный округ Бескудниковский, ш. Дмитровское, д. 60А',
   'www.multitour.ru', 'внутренний туризм, въездной туризм, выездной туризм (сопредельные страны)', '415-Пр-14 от 17.11.2014', '2026-12-18')
ON CONFLICT (registry_number) DO UPDATE SET
  brand = EXCLUDED.brand, aliases = EXCLUDED.aliases, full_name = EXCLUDED.full_name, short_name = EXCLUDED.short_name,
  inn = EXCLUDED.inn, ogrn = EXCLUDED.ogrn, address = EXCLUDED.address, website = EXCLUDED.website,
  activity = EXCLUDED.activity, registry_order = EXCLUDED.registry_order, checked_on = EXCLUDED.checked_on, updated_at = NOW();
