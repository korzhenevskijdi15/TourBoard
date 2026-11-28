# TourBoard PostgreSQL backups

## What is included

- Daily PostgreSQL custom-format dump at 03:20 UTC (with up to 10 minutes randomized delay).
- Backups stored in `/opt/tourboard/backups/postgresql`, owned by root and mode 0700; dump/checksum files mode 0600.
- Archive integrity is checked with `pg_restore --list` before it is accepted.
- SHA-256 checksum is written next to each dump.
- Local retention is 14 days by default.
- A separate restore-verification script restores a selected dump into a uniquely named NEW database. It never drops or modifies the production database and leaves the test database for inspection.

## Install on the VPS (does not deploy or restart TourBoard)

Run as root:

```bash
install -d -o root -g root -m 0700 /opt/tourboard/ops
install -d -o root -g root -m 0700 /opt/tourboard/backups/postgresql
BASE=https://raw.githubusercontent.com/korzhenevskijdi15/TourBoard/main/ops
curl -fsSL "$BASE/postgres-env.sh" -o /opt/tourboard/ops/postgres-env.sh
curl -fsSL "$BASE/postgres-backup.sh" -o /opt/tourboard/ops/postgres-backup.sh
curl -fsSL "$BASE/postgres-restore-verify.sh" -o /opt/tourboard/ops/postgres-restore-verify.sh
curl -fsSL "$BASE/tourboard-postgres-backup.service" -o /etc/systemd/system/tourboard-postgres-backup.service
curl -fsSL "$BASE/tourboard-postgres-backup.timer" -o /etc/systemd/system/tourboard-postgres-backup.timer
chown -R root:root /opt/tourboard/ops /opt/tourboard/backups/postgresql
chmod 0700 /opt/tourboard/ops
chmod 0600 /opt/tourboard/ops/postgres-env.sh
chmod 0700 /opt/tourboard/ops/postgres-backup.sh /opt/tourboard/ops/postgres-restore-verify.sh
chmod 0644 /etc/systemd/system/tourboard-postgres-backup.service /etc/systemd/system/tourboard-postgres-backup.timer
systemctl daemon-reload
systemctl enable --now tourboard-postgres-backup.timer
```

Run the first backup immediately and inspect its result:

```bash
systemctl start tourboard-postgres-backup.service
systemctl status tourboard-postgres-backup.service --no-pager -l
ls -lh /opt/tourboard/backups/postgresql
```

Then verify a backup (replace the filename with the exact file just created):

```bash
cd /opt/tourboard/backups/postgresql && sha256sum -c EXACT_BACKUP_FILENAME.dump.sha256
/opt/tourboard/ops/postgres-restore-verify.sh /opt/tourboard/backups/postgresql/EXACT_BACKUP_FILENAME.dump
```

The restore test creates a separate database such as `tourboard_restore_verify_YYYYMMDD_HHMMSS`. Inspect it before removing it. The script prints the exact safe `dropdb` command; do not drop the production database.

## Check timer and logs

```bash
systemctl list-timers tourboard-postgres-backup.timer --all
journalctl -u tourboard-postgres-backup.service -n 50 --no-pager
```

## Important operational notes

- This is a local VPS backup, not an off-site backup. A VPS/storage failure could affect both the application and these copies. Add encrypted off-site replication to independent storage before treating this as a complete disaster-recovery plan.
- Do not put `DATABASE_URL`, passwords, or backup contents in GitHub.
- Do not delete `server/data.json`, the existing backup directory, or the staging database as part of this setup.
- Retention can be changed with `TOURBOARD_BACKUP_RETENTION_DAYS` in the systemd service override. The default is 14 days.
- The backup service does not restart, stop, or modify `tourboard.service`.
