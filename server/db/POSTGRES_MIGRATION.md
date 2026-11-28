# PostgreSQL migration — initial stage

This repository now contains an initial PostgreSQL schema and a one-time importer.
The PostgreSQL runtime adapter is now being developed on the `postgres-runtime-integration` branch. Do not deploy or restart production from this branch until CI and a staging cutover have been verified.

## Prerequisites
- PostgreSQL 14+ recommended
- Node.js version supported by the current server
- A PostgreSQL database and a dedicated application/migration role
- A current backup of `server/data.json`

## Configure connection
Add a `DATABASE_URL` to `server/.env` on the VPS. Example format (replace all values; do not commit credentials):

```env
DATABASE_URL=postgresql://tourboard_app:REPLACE_PASSWORD@127.0.0.1:5432/tourboard
```

Keep this file private and readable only by the service account.

## Install dependencies
From the server directory:

```bash
npm install
```

## Dry run
The dry run only reads `data.json` and prints record counts:

```bash
npm run db:migrate-json -- --dry-run
```

## Import
Stop the application first so the JSON snapshot cannot change during import. Make a separate backup of `data.json`, then run:

```bash
npm run db:migrate-json
```

The import is transactional and uses upserts, so rerunning it against the same snapshot is safe. It preserves original IDs and stores full entity payloads as JSONB while adding indexed columns for common relationships and analytics queries.

After import, compare the reported source counts with PostgreSQL counts in each table. Keep `data.json` untouched as the rollback source.

## Runtime implementation and cutover caution
The runtime adapter loads the full application state from PostgreSQL `app_state.runtime` at startup and persists changes transactionally to PostgreSQL. The normalized tables are synchronized in the same transaction; the legacy JSON file is not used for live reads or writes after the switch.

The initial deployment must have the completed JSON import and a valid `DATABASE_URL`. The service should remain stopped until the runtime code is deployed. Keep the JSON backup and the separate pre-migration backup. After cutover, new changes are stored in PostgreSQL, so returning to the old JSON-only release requires exporting the latest runtime state from PostgreSQL first; simply restarting the old release would use stale JSON data.

Before production cutover, verify syntax/CI, deploy during a maintenance window, confirm the service logs show `TourBoard PostgreSQL store initialized`, then test login, collections, editing, client pages, analytics, and email. Do not treat a successful initial import alone as proof that runtime cutover is complete.
