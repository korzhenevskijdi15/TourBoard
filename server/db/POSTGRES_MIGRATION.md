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


## Subscription lifecycle (migration 002)

Migration `002_subscription_lifecycle.sql` adds deduplication keys for access/system events and retry metadata for email deliveries. The server checks paid access every 15 minutes using Moscow-local expiry timestamps (the stored timestamp represents the end of the selected date in Europe/Moscow). Expired organizations retain read-only cabinet access; published collection pages and public booking requests remain available.

Reminder emails are scheduled for 09:00 Moscow time, 7, 3, and 1 calendar days before expiry, on the expiry date, and after expiry when read-only mode begins. Delivery records use a unique deduplication key and failed attempts are retried by the periodic worker. SMTP uses the existing server configuration (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`).


## Subscription notification hygiene (migration 003)

Migration `003_subscription_notification_hygiene.sql` allows queued subscription notifications to be marked `cancelled` when the access expiry or recipient changes, and `skipped` when a reminder's Moscow-local calendar day has passed. The worker revalidates the current organization expiry and recipient immediately before SMTP delivery. It schedules only the reminder due on the current Moscow date, so downtime does not cause a burst of old reminders after restart. Expired-access notices remain eligible after the stored expiry instant.

## Uncertain SMTP delivery (migration 004)

Migration `004_uncertain_notification_delivery.sql` adds the `unknown` delivery status. If the process is interrupted while a delivery is in progress, or Nodemailer returns an error after `sendMail` has been invoked, the worker does not retry automatically: SMTP may already have accepted the message. Such records are visible only to the Creator in the cabinet's **Уведомления** tab. After checking the recipient mailbox, the Creator can confirm delivery or explicitly authorize a retry; the latter may produce a duplicate. Failures before the SMTP send attempt remain retryable.
