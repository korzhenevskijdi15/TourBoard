#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

log() { printf '[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }
fail() { local code=$?; log "ERROR: backup failed (exit ${code})"; exit "$code"; }
trap fail ERR

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_REMOTE:?BACKUP_REMOTE must be an rclone destination, e.g. gdrive:tourboard-postgres}"
: "${AGE_RECIPIENT:?AGE_RECIPIENT must be an age public recipient}"
: "${RCLONE_CONFIG:?RCLONE_CONFIG must point to the restricted rclone config}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"
remote_name="${BACKUP_REMOTE%%:*}"
remote_path="${BACKUP_REMOTE#*:}"
[[ "$BACKUP_REMOTE" == *:* && -n "$remote_path" && "$remote_name" != "local" ]] || { log "BACKUP_REMOTE must be a non-local rclone remote and a dedicated folder"; exit 2; }
[[ "$BACKUP_KEEP_DAYS" =~ ^[0-9]+$ && "$BACKUP_KEEP_DAYS" -ge 30 ]] || { log "BACKUP_KEEP_DAYS must be an integer of at least 30"; exit 2; }

for command in pg_dump pg_restore age rclone; do
  command -v "$command" >/dev/null 2>&1 || { log "Missing required command: $command"; exit 127; }
done

tmpdir="$(mktemp -d "${TMPDIR:-/tmp}/tourboard-pg-backup.XXXXXX")"
trap 'rm -rf "$tmpdir"' EXIT
stamp="$(date -u +'%Y%m%dT%H%M%SZ')"
dump="$tmpdir/tourboard-postgres-$stamp.dump"
encrypted="$dump.age"
remote="${BACKUP_REMOTE%/}/$(basename "$encrypted")"

log "Creating PostgreSQL custom-format dump"
pg_dump --format=custom --no-owner --no-acl --file="$dump" "$DATABASE_URL"
pg_restore --list "$dump" >/dev/null

log "Encrypting dump with age"
age --recipient "$AGE_RECIPIENT" --output "$encrypted" "$dump"
local_size="$(stat -c '%s' "$encrypted")"

log "Uploading encrypted backup to offsite storage"
rclone copyto "$encrypted" "$remote"

log "Verifying remote object size"
remote_size="$(rclone size "$remote" --json | sed -n 's/.*"bytes":\([0-9]*\).*/\1/p')"
[[ "$local_size" == "$remote_size" ]] || { log "Remote size mismatch: local=$local_size remote=$remote_size"; exit 1; }

log "Applying ${BACKUP_KEEP_DAYS}-day retention"
rclone delete "$BACKUP_REMOTE" --min-age "${BACKUP_KEEP_DAYS}d" --include 'tourboard-postgres-*.dump.age' --rmdirs

log "Backup completed: $remote ($local_size bytes)"
