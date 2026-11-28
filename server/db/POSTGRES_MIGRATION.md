# PostgreSQL runtime migration

The runtime storage adapter is now implemented in `server/db/postgres-store.js`.

## Runtime behavior
- PostgreSQL is the authoritative store. On startup, TourBoard reads the entities and application state from PostgreSQL before opening the HTTP port.
- The existing synchronous route logic uses a memory snapshot loaded from PostgreSQL.
- Each mutation also updates `server/data.json` as a local recovery mirror and queues a transactional PostgreSQL snapshot write.
- JSON API responses wait for pending database writes. Tracked redirect and email-open tracking responses also wait for their event writes.
- The deploy script preserves `server/.env` and `server/data.json`, so deployment keeps the connection string and JSON recovery copy.
- If PostgreSQL is unavailable or the connection string is missing, the server fails startup rather than silently falling back to JSON.

## Before deploying
1. Confirm the PostgreSQL import is complete and table counts match the source snapshot.
2. Keep the application stopped only while taking a consistent backup/import. Do not rerun the importer after the runtime has begun writing to PostgreSQL; it would overwrite newer rows with the JSON snapshot.
3. Ensure `DATABASE_URL` is present in `server/.env`, owned by root/service user as appropriate, and not committed.
4. Deploy the runtime change, then check service logs and the health endpoint.
5. Test login, collection list/open/save, manager/client settings, tracked link, analytics event, and email flow before considering the cutover complete.

## Backup and rollback
The current deploy script creates a backup before deploying and rolls back the release if its health check fails. Keep the `data.json` backup and PostgreSQL dump separately.

After PostgreSQL runtime writes begin, `data.json` is a mirror and may lag if a database write fails. For recovery, restore from a PostgreSQL backup or use the deploy rollback together with a verified data snapshot. Do not switch back to JSON-only runtime without exporting the latest PostgreSQL data.

## One-time JSON import
Only use the importer for the initial snapshot, before runtime cutover:

```bash
npm run db:migrate-json -- --dry-run
npm run db:migrate-json
```

The import is transactional and preserves existing IDs. Do not rerun it on a live production database.
