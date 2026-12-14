#!/usr/bin/env bash
# Restore check: restores a backup into a NEW isolated database and checks the main tables.
# Never touches the production database.
#   restore-postgres.sh /path/tourboard_YYYYMMDDTHHMMSSZ.dump   restore a local file
#   restore-postgres.sh --latest [--drop]                       download the newest offsite copy
# --drop removes the verification database after a successful check (used by the monthly timer).
set -Eeuo pipefail
umask 077

APP_DIR="${TOURBOARD_APP_DIR:-/opt/tourboard/server}"
RCLONE_CONFIG="${RCLONE_CONFIG:-/etc/tourboard/rclone/rclone.conf}"
BACKUP_REMOTE="${TOURBOARD_BACKUP_REMOTE:-gdrive-crypt:TourBoard_PostgreSQL}"
log() { printf '[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }

SOURCE="${1:-}"; DROP_AFTER="no"
[[ "${2:-}" == "--drop" ]] && DROP_AFTER="yes"
[[ -n "$SOURCE" ]] || { echo "Usage: $0 /path/to/tourboard_*.dump | --latest [--drop]" >&2; exit 2; }
for command in pg_restore createdb psql sudo sha256sum; do
  command -v "$command" >/dev/null 2>&1 || { log "Missing required command: $command"; exit 127; }
done

tmpdir="$(mktemp -d "${TMPDIR:-/tmp}/tourboard-restore.XXXXXX")"
CREATED_DB=""
cleanup() {
  local rc=$?
  rm -rf "$tmpdir"
  if (( rc != 0 )) && [[ "$DROP_AFTER" == "yes" && -n "$CREATED_DB" ]]; then
    sudo -u postgres dropdb --if-exists "$CREATED_DB" && log "Verification database removed after failure: $CREATED_DB"
  fi
}
trap cleanup EXIT
if [[ "$SOURCE" == "--latest" ]]; then
  command -v rclone >/dev/null 2>&1 || { log "Missing required command: rclone"; exit 127; }
  newest="$(rclone --config "$RCLONE_CONFIG" lsf "$BACKUP_REMOTE" --include 'tourboard_*.dump' | sort | tail -n 1)"
  [[ -n "$newest" ]] || { log "ERROR: no backups found in $BACKUP_REMOTE"; exit 1; }
  log "Downloading $newest"
  rclone --config "$RCLONE_CONFIG" copyto "${BACKUP_REMOTE%/}/$newest" "$tmpdir/$newest"
  rclone --config "$RCLONE_CONFIG" copyto "${BACKUP_REMOTE%/}/$newest.sha256" "$tmpdir/$newest.sha256"
  ( cd "$tmpdir" && sha256sum -c "$newest.sha256" )
  BACKUP_FILE="$tmpdir/$newest"
else
  BACKUP_FILE="$(readlink -f "$SOURCE")"
  [[ -s "$BACKUP_FILE" ]] || { log "Backup file not found: $SOURCE"; exit 2; }
fi

source "$(dirname "$(readlink -f "$0")")/postgres-env.sh"
tourboard_load_pg_env "$APP_DIR/.env"
if [[ ! "$PGHOST" =~ ^(127\.0\.0\.1|localhost|::1)$ ]]; then
  log "Refusing restore test: DATABASE_URL does not point to local PostgreSQL."; exit 1
fi

VERIFY_DB="tourboard_restore_verify_$(date -u +%Y%m%d_%H%M%S)"
if sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='$VERIFY_DB'" | grep -q 1; then
  log "Verification database already exists; refusing to overwrite it."; exit 1
fi
log "Creating isolated restore target: $VERIFY_DB"
sudo -u postgres createdb --owner="$PGUSER" --template=template0 "$VERIFY_DB"
CREATED_DB="$VERIFY_DB"
started="$(date +%s)"
# The archive is passed on stdin, so the postgres user needs no access to the root-only backup folder.
sudo -u postgres pg_restore --exit-on-error --no-owner --no-acl --role="$PGUSER" --dbname="$VERIFY_DB" < "$BACKUP_FILE"

REQUIRED_TABLES=(organizations users clients collections analytics_shares analytics_events)
# CRM tables exist only after the CRM migrations; production may not have them yet.
OPTIONAL_TABLES=(crm_deals crm_payments crm_events)
EXISTING="$(sudo -u postgres psql -d "$VERIFY_DB" -At -c "SELECT table_name FROM information_schema.tables WHERE table_schema='public'")"
for table in "${REQUIRED_TABLES[@]}" app_state; do
  grep -qx "$table" <<<"$EXISTING" || { log "Missing restored table: $table"; exit 1; }
done
QUERY="SELECT 'app_state_legacy', count(*) FROM app_state WHERE id='legacy'"
for table in "${REQUIRED_TABLES[@]}" "${OPTIONAL_TABLES[@]}"; do
  if grep -qx "$table" <<<"$EXISTING"; then
    QUERY="$QUERY UNION ALL SELECT '$table', count(*) FROM $table"
  else
    log "Optional table not in backup (skipped): $table"
  fi
done
RESULT="$(sudo -u postgres psql -d "$VERIFY_DB" -At -F '|' -c "$QUERY")"
printf '%s\n' "$RESULT"
grep -q '^app_state_legacy|1$' <<<"$RESULT" || { log "Restore check failed: app_state legacy row is missing."; exit 1; }
log "PASS: $(basename "$BACKUP_FILE") restored in $(( $(date +%s) - started ))s into $VERIFY_DB"

if [[ "$DROP_AFTER" == "yes" ]]; then
  sudo -u postgres dropdb --if-exists "$VERIFY_DB"
  log "Verification database removed: $VERIFY_DB"
else
  log "Verification database kept for inspection. Remove it with: sudo -u postgres dropdb --if-exists '$VERIFY_DB'"
fi
