#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${BACKUP_FILE:?BACKUP_FILE must point to a downloaded encrypted .dump.age file}"
: "${AGE_IDENTITY_FILE:?AGE_IDENTITY_FILE must point to the private age identity}"
: "${RESTORE_DATABASE_URL:?RESTORE_DATABASE_URL must point to a separate test/restore database}"
if [[ "${RESTORE_CONFIRM:-}" != "RESTORE_TO_TEST_DATABASE" ]]; then
  echo "Refusing restore. Set RESTORE_CONFIRM=RESTORE_TO_TEST_DATABASE only for a separate test database." >&2
  exit 2
fi
for command in age pg_restore; do
  command -v "$command" >/dev/null 2>&1 || { echo "Missing required command: $command" >&2; exit 127; }
done
[[ -f "$BACKUP_FILE" ]] || { echo "Backup file not found: $BACKUP_FILE" >&2; exit 2; }
[[ -r "$AGE_IDENTITY_FILE" ]] || { echo "Age identity is not readable" >&2; exit 2; }

tmpdir="$(mktemp -d "${TMPDIR:-/tmp}/tourboard-pg-restore.XXXXXX")"
trap 'rm -rf "$tmpdir"' EXIT
dump="$tmpdir/restore.dump"

echo "Decrypting backup"
age --decrypt --identity "$AGE_IDENTITY_FILE" --output "$dump" "$BACKUP_FILE"
pg_restore --list "$dump" >/dev/null

echo "Restoring into the explicitly selected test database"
pg_restore --clean --if-exists --no-owner --no-acl --exit-on-error --single-transaction --dbname="$RESTORE_DATABASE_URL" "$dump"
echo "Restore completed. Run the application smoke checks against the test database."
