#!/usr/bin/env bash
# Daily freshness check of offsite backups: fails (and shows in the journal) when the newest
# backup is older than BACKUP_MAX_AGE_HOURS or the remote holds too few copies.
set -Eeuo pipefail
umask 077

log() { printf '[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }
RCLONE_CONFIG="${RCLONE_CONFIG:-/etc/tourboard/rclone/rclone.conf}"
BACKUP_REMOTE="${TOURBOARD_BACKUP_REMOTE:-gdrive-crypt:TourBoard_PostgreSQL}"
BACKUP_MAX_AGE_HOURS="${BACKUP_MAX_AGE_HOURS:-26}"
BACKUP_MIN_COUNT="${BACKUP_MIN_COUNT:-1}"
command -v rclone >/dev/null 2>&1 || { log "Missing required command: rclone"; exit 127; }

listing="$(rclone --config "$RCLONE_CONFIG" lsf "$BACKUP_REMOTE" --include 'tourboard_*.dump' --format tp --separator '|')"
count="$(printf '%s\n' "$listing" | grep -c '|' || true)"
[[ "$count" -ge "$BACKUP_MIN_COUNT" ]] || { log "ERROR: only $count backups in $BACKUP_REMOTE (expected at least $BACKUP_MIN_COUNT)"; exit 1; }

newest="$(printf '%s\n' "$listing" | sort | tail -n 1)"
newest_time="${newest%%|*}"
newest_name="${newest#*|}"
age_hours=$(( ( $(date -u +%s) - $(date -u -d "$newest_time" +%s) ) / 3600 ))
[[ "$age_hours" -le "$BACKUP_MAX_AGE_HOURS" ]] || { log "ERROR: newest backup $newest_name is ${age_hours}h old (limit ${BACKUP_MAX_AGE_HOURS}h)"; exit 1; }
log "OK: $count backups, newest $newest_name (${age_hours}h old)"
