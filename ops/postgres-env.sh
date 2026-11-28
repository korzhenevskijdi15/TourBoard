#!/usr/bin/env bash
# Shared DATABASE_URL parser for TourBoard PostgreSQL maintenance scripts.
tourboard_load_pg_env() {
  local env_file="${1:-/opt/tourboard/server/.env}"
  [[ -r "$env_file" ]] || { echo "Cannot read $env_file" >&2; return 1; }

  local -a parts=()
  mapfile -t parts < <(node - "$env_file" <<'NODE'
const fs = require("fs");
const { URL } = require("url");
const file = process.argv[2];
const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
const line = lines.find(x => /^\s*DATABASE_URL\s*=/.test(x));
if (!line) throw new Error("DATABASE_URL not found");
let raw = line.slice(line.indexOf("=") + 1).trim();
if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) raw = raw.slice(1, -1);
const u = new URL(raw);
const values = [
  u.hostname || "127.0.0.1",
  u.port || "5432",
  decodeURIComponent(u.username),
  decodeURIComponent(u.password),
  decodeURIComponent(u.pathname.replace(/^\//, "")),
  u.searchParams.get("sslmode") || ""
];
for (const value of values) console.log(Buffer.from(value, "utf8").toString("base64"));
NODE
)
  [[ "${#parts[@]}" -eq 6 ]] || { echo "Could not parse DATABASE_URL (value is not displayed)" >&2; return 1; }

  local -a decoded=()
  local item
  for item in "${parts[@]}"; do decoded+=("$(printf '%s' "$item" | base64 --decode)"); done

  export PGHOST="${decoded[0]}" PGPORT="${decoded[1]}" PGUSER="${decoded[2]}"
  export PGPASSWORD="${decoded[3]}" PGDATABASE="${decoded[4]}"
  export PGCONNECT_TIMEOUT=10 PGAPPNAME=tourboard-maintenance
  if [[ -n "${decoded[5]}" ]]; then export PGSSLMODE="${decoded[5]}"; fi

  [[ -n "$PGHOST" && -n "$PGUSER" && -n "$PGDATABASE" ]] || {
    echo "DATABASE_URL is missing host, username or database name" >&2; return 1;
  }
}
