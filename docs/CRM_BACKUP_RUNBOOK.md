# TourBoard PostgreSQL backup and restore runbook

## Launch gate

CRM must not be enabled for real organizations until a daily encrypted PostgreSQL backup has been uploaded outside the VPS and a restore has been verified against a separate database. A green GitHub build does not prove that the offsite destination or restore procedure is configured.

## Backup design

- `pg_dump` custom-format dump of the complete PostgreSQL database.
- Local encryption with `age` using a public recipient. The VPS does not need the private identity.
- Upload with `rclone` to a restricted offsite remote (for example, Google Drive).
- Remote object size is checked after upload.
- Default retention is 30 days.
- systemd runs the backup daily at 02:30 UTC with persistence after missed runs.
- Logs are available in the systemd journal.

## VPS prerequisites

Install and verify `postgresql-client`, `age` and `rclone`. Create a dedicated service account and ensure it can read the application database but cannot administer the VPS. Configure an rclone remote that can write only to the dedicated backup folder.

Create `/etc/tourboard/backup.env` with mode `0640` and ownership `root:tourboard`:

```bash
DATABASE_URL='postgresql://...'
RCLONE_CONFIG=/etc/tourboard/rclone.conf
BACKUP_REMOTE='gdrive:tourboard-postgres'
AGE_RECIPIENT='age1...'
BACKUP_KEEP_DAYS=30
```

Do not commit this file, the rclone configuration, database credentials, or an age private identity to Git. Keep the age private identity in a separate secure location outside the VPS and restrict access to it.

## Install and activate the timer

After deploying the repository to `/opt/tourboard`:

```bash
sudo install -o root -g tourboard -m 0750 scripts/backup-postgres.sh /opt/tourboard/scripts/backup-postgres.sh
sudo install -o root -g root -m 0644 deploy/systemd/tourboard-backup.service /etc/systemd/system/
sudo install -o root -g root -m 0644 deploy/systemd/tourboard-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tourboard-backup.timer
sudo systemctl start tourboard-backup.service
sudo systemctl status tourboard-backup.service
sudo journalctl -u tourboard-backup.service --since today
```

Confirm that a new `.dump.age` object exists in the offsite destination and that the service reports success. Confirm the configured retention path contains only TourBoard backup files before the first retention run.

## Daily freshness check

`scripts/check-backups.sh` lists the offsite folder and fails when the newest `.dump.age` is older than `BACKUP_MAX_AGE_HOURS` (default 26) or fewer than `BACKUP_MIN_COUNT` copies exist. The failure shows in `journalctl -u tourboard-backup-check.service`.

```bash
sudo install -o root -g tourboard -m 0750 scripts/check-backups.sh /opt/tourboard/scripts/check-backups.sh
sudo install -o root -g root -m 0644 deploy/systemd/tourboard-backup-check.service /etc/systemd/system/
sudo install -o root -g root -m 0644 deploy/systemd/tourboard-backup-check.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tourboard-backup-check.timer
sudo systemctl start tourboard-backup-check.service
```

## Switching from the old local backup (`ops/`)

This script is the only supported backup. The older `ops/postgres-backup.sh` (local unencrypted dumps, 14 days, timer `tourboard-postgres-backup.timer`) and any separate job that copies those dumps to Google Drive are replaced by it.

1. Install and run the new backup as described above and confirm a `.dump.age` object in the offsite folder.
2. Run the freshness check once and confirm `OK`.
3. Disable the old timer: `sudo systemctl disable --now tourboard-postgres-backup.timer`.
4. Disable the old Google Drive copy job (cron entry or timer) so unencrypted dumps are no longer uploaded.
5. Keep the existing local dumps in `/opt/tourboard/backups/postgresql` and the old unencrypted copies on Google Drive until the first monthly restore check of an encrypted backup succeeds, then delete them.
6. Remove the old files: `/opt/tourboard/ops/`, `/etc/systemd/system/tourboard-postgres-backup.{service,timer}`, then `sudo systemctl daemon-reload`.

The new timer runs at 02:30 UTC (05:30 Moscow time). To change it, use `sudo systemctl edit tourboard-backup.timer`.

## Restore verification (required before release and monthly)

1. Download one encrypted backup to a separate trusted workstation or restore host.
2. Create an empty, isolated PostgreSQL test database. Never point the restore command at production.
3. Set `BACKUP_FILE`, `AGE_IDENTITY_FILE` and `RESTORE_DATABASE_URL` in the restore environment.
4. Run `RESTORE_CONFIRM=RESTORE_TO_TEST_DATABASE bash scripts/restore-postgres.sh`.
5. Verify the restored schema, organization/client/deal counts, CRM tables, migration versions, and a representative application read.
6. Record the backup timestamp, destination, restore duration, database tested, result, operator and any corrective action.

Example restore environment:

```bash
BACKUP_FILE=/secure/restore/tourboard-postgres-YYYYMMDDTHHMMSSZ.dump.age
AGE_IDENTITY_FILE=/secure/keys/tourboard-backup.agekey
RESTORE_DATABASE_URL='postgresql://.../tourboard_restore_test'
RESTORE_CONFIRM=RESTORE_TO_TEST_DATABASE
```

The private age identity must remain outside the VPS. The restore script refuses to run unless the explicit test-database confirmation is supplied.

## Operational checks

- Daily: `systemctl list-timers tourboard-backup.timer` and `journalctl -u tourboard-backup.service`.
- After every backup: confirm successful upload and matching remote byte count.
- Monthly: perform a full restore to a separate database and record the result.
- Before a CRM release or migration: run a backup manually and verify the resulting encrypted object.
- Owner: assign a named operational owner in the deployment checklist; this repository cannot verify a remote account, private key custody, or VPS timer state.

## Limitations

These files define the backup procedure but do not install software, create the rclone remote, provision the age key, enable the timer on the VPS, or perform a restore. Those operational steps must be completed and evidenced before the CRM launch gate is cleared.
