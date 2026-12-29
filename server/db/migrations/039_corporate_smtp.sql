-- Existing preset connections and their encrypted credentials remain unchanged.
ALTER TABLE organization_mail_connections
  DROP CONSTRAINT organization_mail_connections_provider_check,
  ADD COLUMN smtp_host TEXT,
  ADD COLUMN smtp_port INTEGER,
  ADD COLUMN smtp_user TEXT,
  ADD CONSTRAINT organization_mail_connections_provider_check
    CHECK (provider IN ('yandex', 'mail', 'gmail', 'custom')),
  ADD CONSTRAINT organization_mail_connections_custom_check
    CHECK (
      (provider = 'custom' AND smtp_host IS NOT NULL AND smtp_host <> ''
        AND smtp_port IS NOT NULL AND smtp_port IN (465,587)
        AND smtp_user IS NOT NULL AND smtp_user <> '')
      OR (provider <> 'custom' AND smtp_host IS NULL AND smtp_port IS NULL AND smtp_user IS NULL)
    );
