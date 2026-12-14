#!/usr/bin/env bash
# TourBoard PostgreSQL backup: local custom-format dump + SHA-256, upload to an encrypted
# rclone remote (rclone crypt over Google Drive), size check, local and remote retention.
# This is the only supported backup script; see docs/CRM_BACKUP_RUNBOOK.md.
set -Eeuo pipefail
umask 077

APP_DIR="${TOURBOARD_APP_DIR:-/opt/tourboard/server}"
BACKUP_DIR="${TOURBOARD_BACKUP_DIR:-/opt/tourboard/backups/postgresql}"
LOCAL_RETENTION_DAYS="${TOURBOARD_BACKUP_RETENTION_DAYS:-14}"
REMOTE_RETENTION_DAYS="${TOURBOARD_REMOTE_RETENTION_DAYS:-30}"
RCLONE_CONFIG="${RCLONE_CONFIG:-/etc/tourboard/rclone/rclone.conf}"
BACKUP_REMOTE="${TOURBOARD_BACKUP_REMOTE:-gdrive-crypt:TourBoard_PostgreSQL}"
ENV_FILE="$APP_DIR/.env"

log() { printf '[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }
[[ "$LOCAL_RETENTION_DAYS" =~ ^[0-9]+$ ]] || { log "Invalid local retention days"; exit 1; }
[[ "$REMOTE_RETENTION_DAYS" =~ ^[0-9]+$ && "$REMOTE_RETENTION_DAYS" -ge 30 ]] || { log "Remote retention must be at least 30 days"; exit 1; }
[[ "$BACKUP_REMOTE" == *:?* && "${BACKUP_REMOTE%%:*}" != "local" ]] || { log "BACKUP_REMOTE must be a non-local rclone remote with a folder"; exit 1; }
for command in pg_dump pg_restore rclone sha256sum flock; do
  command -v "$command" >/dev/null 2>&1 || { log "Missing required command: $command"; exit 127; }
done

source "$(dirname "$(readlink -f "$0")")/postgres-env.sh"
tourboard_load_pg_env "$ENV_FILE"

install -d -o root -g root -m 0700 "$BACKUP_DIR"
chmod 0700 "$BACKUP_DIR"
exec 9>/run/lock/tourboard-postgres-backup.lock
flock -n 9 || { log "Another TourBoard backup is already running"; exit 0; }

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FINAL="$BACKUP_DIR/tourboard_$STAMP.dump"
TMP="$BACKUP_DIR/.tourboard_$STAMP.dump.tmp"
SUM_TMP="$BACKUP_DIR/.tourboard_$STAMP.sha256.tmp"
trap 'rm -f "$TMP" "$SUM_TMP"' EXIT

log "Starting PostgreSQL backup: database=$PGDATABASE timestamp=$STAMP"
pg_dump --no-password --host="$PGHOST" --port="$PGPORT" --username="$PGUSER" \
  --dbname="$PGDATABASE" --format=custom --compress=6 --no-owner --no-acl --file="$TMP"
test -s "$TMP"
pg_restore --list "$TMP" >/dev/null
mv "$TMP" "$FINAL"
( cd "$BACKUP_DIR" && sha256sum "$(basename "$FINAL")" > "$SUM_TMP" )
mv "$SUM_TMP" "$FINAL.sha256"
chmod 0600 "$FINAL" "$FINAL.sha256"

remote_file="${BACKUP_REMOTE%/}/$(basename "$FINAL")"
log "Uploading to $BACKUP_REMOTE"
rclone --config "$RCLONE_CONFIG" copyto "$FINAL" "$remote_file" --retries 3 --low-level-retries 5
rclone --config "$RCLONE_CONFIG" copyto "$FINAL.sha256" "$remote_file.sha256" --retries 3 --low-level-retries 5

local_size="$(stat -c '%s' "$FINAL")"
remote_size="$(rclone --config "$RCLONE_CONFIG" size "$remote_file" --json | sed -n 's/.*"bytes":\([0-9]*\).*/\1/p')"
[[ "$local_size" == "$remote_size" ]] || { log "ERROR: remote size mismatch: local=$local_size remote=${remote_size:-none}"; exit 1; }
log "Remote copy verified: $local_size bytes"

# Retention runs only after a verified upload, so a failing upload never removes older copies.
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'tourboard_*.dump' -mtime "+$LOCAL_RETENTION_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'tourboard_*.dump.sha256' -mtime "+$LOCAL_RETENTION_DAYS" -delete
rclone --config "$RCLONE_CONFIG" delete "$BACKUP_REMOTE" --min-age "${REMOTE_RETENTION_DAYS}d" \
  --include 'tourboard_*.dump' --include 'tourboard_*.dump.sha256'

log "Backup completed: $FINAL"
log "SHA256: $(awk '{print $1}' "$FINAL.sha256")"
