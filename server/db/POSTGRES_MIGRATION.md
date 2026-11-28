# PostgreSQL migration — initial stage

This repository now contains an initial PostgreSQL schema and a one-time importer.
**The running application still uses `data.json`; this is intentional. Do not point production at PostgreSQL until the application database layer has been implemented and tested.**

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

## Current limitation
This is the migration foundation only. The production server has not yet been switched to PostgreSQL. The next implementation stage is an asynchronous repository/database layer and route-by-route conversion, followed by verification and a planned cutover.
