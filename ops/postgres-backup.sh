#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

APP_DIR="${TOURBOARD_APP_DIR:-/opt/tourboard/server}"
BACKUP_DIR="${TOURBOARD_BACKUP_DIR:-/opt/tourboard/backups/postgresql}"
RETENTION_DAYS="${TOURBOARD_BACKUP_RETENTION_DAYS:-14}"
ENV_FILE="$APP_DIR/.env"

[[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] || { echo "Invalid retention days" >&2; exit 1; }
[[ -x "$(command -v pg_dump)" && -x "$(command -v pg_restore)" ]] || {
  echo "pg_dump and pg_restore must be installed" >&2; exit 1;
}

source "$(dirname "$0")/postgres-env.sh"
tourboard_load_pg_env "$ENV_FILE"

install -d -o root -g root -m 0700 "$BACKUP_DIR"
chmod 0700 "$BACKUP_DIR"
exec 9>/run/lock/tourboard-postgres-backup.lock
flock -n 9 || { echo "Another TourBoard backup is already running"; exit 0; }

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FINAL="$BACKUP_DIR/tourboard_$STAMP.dump"
TMP="$BACKUP_DIR/.tourboard_$STAMP.dump.tmp"
SUM_TMP="$BACKUP_DIR/.tourboard_$STAMP.sha256.tmp"
trap 'rm -f "$TMP" "$SUM_TMP"' EXIT

echo "Starting PostgreSQL backup: database=$PGDATABASE timestamp=$STAMP"
pg_dump --no-password --host="$PGHOST" --port="$PGPORT" --username="$PGUSER" \
  --dbname="$PGDATABASE" --format=custom --compress=6 --no-owner --no-acl --file="$TMP"

test -s "$TMP"
pg_restore --list "$TMP" >/dev/null
mv "$TMP" "$FINAL"
(
  cd "$BACKUP_DIR"
  sha256sum "$(basename "$FINAL")" > "$SUM_TMP"
)
mv "$SUM_TMP" "$FINAL.sha256"
chmod 0600 "$FINAL" "$FINAL.sha256"

find "$BACKUP_DIR" -maxdepth 1 -type f -name 'tourboard_*.dump' -mtime "+$RETENTION_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'tourboard_*.dump.sha256' -mtime "+$RETENTION_DAYS" -delete

echo "Backup completed and archive validated: $FINAL"
echo "SHA256: $(awk '{print $1}' "$FINAL.sha256")"
