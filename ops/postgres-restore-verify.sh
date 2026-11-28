#!/usr/bin/env bash
# Restores a selected backup to a NEW isolated database. Never touches production.
set -Eeuo pipefail
umask 077

BACKUP_FILE="${1:-}"
if [[ -z "$BACKUP_FILE" || ! -s "$BACKUP_FILE" ]]; then
  echo "Usage: $0 /absolute/path/to/tourboard_YYYYMMDDTHHMMSSZ.dump" >&2
  exit 2
fi
BACKUP_FILE="$(readlink -f "$BACKUP_FILE")"
command -v pg_restore >/dev/null
command -v createdb >/dev/null
command -v psql >/dev/null
command -v sudo >/dev/null

APP_DIR="${TOURBOARD_APP_DIR:-/opt/tourboard/server}"
source "$(dirname "$0")/postgres-env.sh"
tourboard_load_pg_env "$APP_DIR/.env"

# This verification is deliberately limited to the local PostgreSQL instance.
if [[ ! "$PGHOST" =~ ^(127\.0\.0\.1|localhost|::1)$ ]]; then
  echo "Refusing restore test: DATABASE_URL does not point to local PostgreSQL." >&2
  exit 1
fi

VERIFY_DB="tourboard_restore_verify_$(date -u +%Y%m%d_%H%M%S)"
if sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='$VERIFY_DB'" | grep -q 1; then
  echo "Verification database already exists; refusing to overwrite it." >&2
  exit 1
fi

echo "Creating isolated restore target: $VERIFY_DB"
sudo -u postgres createdb --owner="$PGUSER" --template=template0 "$VERIFY_DB"

echo "Restoring archive into isolated database..."
sudo -u postgres pg_restore --exit-on-error --no-owner --no-acl --role="$PGUSER" \
  --dbname="$VERIFY_DB" "$BACKUP_FILE"

echo "Checking restored tables and legacy state..."
RESULT="$(sudo -u postgres psql -d "$VERIFY_DB" -At -F '|' -c "
SELECT 'organizations', count(*) FROM organizations
UNION ALL SELECT 'users', count(*) FROM users
UNION ALL SELECT 'clients', count(*) FROM clients
UNION ALL SELECT 'collections', count(*) FROM collections
UNION ALL SELECT 'analytics_shares', count(*) FROM analytics_shares
UNION ALL SELECT 'analytics_events', count(*) FROM analytics_events
UNION ALL SELECT 'app_state_legacy', count(*) FROM app_state WHERE id='legacy';
")"
printf '%s\n' "$RESULT"

for table in organizations users clients collections analytics_shares analytics_events; do
  grep -q "^$table|" <<<"$RESULT" || { echo "Missing restored table: $table" >&2; exit 1; }
done
grep -q '^app_state_legacy|1$' <<<"$RESULT" || {
  echo "Restore verification failed: app_state legacy row is missing." >&2; exit 1;
}

echo "PASS: archive restored successfully; all expected tables and app_state legacy row are present."
echo "Verification database retained for manual inspection: $VERIFY_DB"
echo "After inspection, remove only this test database with:"
echo "  sudo -u postgres dropdb --if-exists '$VERIFY_DB'"
