# PostgreSQL schema and migrations

TourBoard uses PostgreSQL at runtime. The base schema is applied during startup, followed by ordered, versioned SQL migrations from `server/db/migrations/`.

## Runtime behavior

- `server/db/schema.sql` creates the base application tables and the `schema_migrations` registry.
- Files matching `NNN_description.sql` are applied in lexicographical order.
- Each migration runs in its own transaction and is recorded only after successful execution.
- A PostgreSQL advisory lock serializes migration startup across multiple application processes.
- Applied migrations are not executed again.
- Migrations must be additive and safe for existing production data. Do not edit an already-applied migration; add a new numbered file instead.

## Tariff foundation migration

The first tariff migration creates dedicated tables for:

- tariff definitions;
- organization tariff history;
- organization access history;
- trial-period eligibility records;
- append-only system events;
- notification delivery idempotency.

Audit/history tables intentionally do not use cascading foreign keys to organization or tariff rows. This allows required history to survive an organization deletion or tariff archival workflow. Browser identifiers are stored only as one-way hashes.

## Database connection

Set `DATABASE_URL` in the private `server/.env` file on the VPS. Example (replace all values; never commit credentials):

```env
DATABASE_URL=postgresql://tourboard_app:REPLACE_PASSWORD@127.0.0.1:5432/tourboard
```

Keep the file private and readable only by the service account.

## Initial JSON import

For a new environment that has not yet been initialized, use the existing importer:

```bash
npm run db:migrate-json -- --dry-run
npm run db:migrate-json
```

Stop the application before importing a production snapshot, take a separate backup, and compare source counts with PostgreSQL counts after import. Keep the original JSON snapshot untouched as a rollback source.

## Operational notes

- The application startup applies pending schema migrations automatically.
- A failed migration aborts startup; it is not silently marked as applied.
- Back up PostgreSQL before deploying a release that introduces a migration.
- Never put credentials or customer data in migration files.
