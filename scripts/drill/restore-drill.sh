#!/usr/bin/env bash
# Restore drill (Phase 0 gate, issue #7): proves that a backup can be restored and that the
# restored shop works, end to end.
#
#   fresh database -> migrate -> start API -> sign up a shop and record stock over HTTP
#   (receipt, POS sale, stock count) -> back up (same pg_dump flags as the backup service)
#   -> drop the database -> restore -> verify-restore.sh (ledger vs balances)
#   -> restart the API on the restored database -> sign in, compare balances,
#   audit chain valid, ledger reconcile ok.
#
# Modes:
#   DRILL_MODE=local    (default) local Postgres client tools + the built API (pnpm build first).
#                       ADMIN_DATABASE_URL must be a superuser URL; a scratch database
#                       DRILL_DATABASE (default ims_e2e_drill) is created and dropped.
#   DRILL_MODE=compose  the Docker Compose stack in this repo (uses .env). DESTRUCTIVE: it
#                       drops and restores the compose database. Run it only on a test server.
#
# Needs: bash, curl, jq; local mode also needs node, psql, pg_dump, pg_restore.
# Exits non-zero on any failure and prints PASS or FAIL.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
mode="${DRILL_MODE:-local}"
work="$(mktemp -d "${TMPDIR:-/tmp}/ims-drill.XXXXXX")"
backup_dir="$work/backups"
mkdir -p "$backup_dir"
jar="$work/cookies.txt"
api_pid=""
failures=0

log() { printf '[drill] %s\n' "$*"; }
fail() { printf '[drill] FAIL: %s\n' "$*" >&2; failures=$((failures + 1)); }
die() { printf '[drill] FAIL: %s\n' "$*" >&2; printf '\nRESTORE DRILL: FAIL\n'; exit 1; }

# ------------------------------------------------------------------ mode: local

admin_url="${ADMIN_DATABASE_URL:-postgres://postgres:postgres@localhost:5432/postgres}"
db="${DRILL_DATABASE:-ims_e2e_drill}"
app_password="${APP_DATABASE_PASSWORD:-ims_app_dev}"
api_port="${DRILL_API_PORT:-3402}"

db_url() { # db_url <database> [user] [password]
  node -e '
    const u = new URL(process.argv[1]); u.pathname = "/" + process.argv[2];
    if (process.argv[3]) { u.username = process.argv[3]; u.password = process.argv[4] ?? ""; }
    console.log(u.toString());' "$admin_url" "$@"
}

local_setup() {
  [[ "$db" =~ ^ims_e2e[a-z0-9_]*$ ]] || die "DRILL_DATABASE must start with ims_e2e"
  [[ -f "$root/apps/api/dist/main.js" ]] || die "build the API first: pnpm build"
  for tool in node psql pg_dump pg_restore curl jq; do
    command -v "$tool" >/dev/null || die "$tool is required"
  done
}
local_psql() { PGOPTIONS='-c client_min_messages=warning' psql "$admin_url" -v ON_ERROR_STOP=1 -q "$@"; }
local_create_db() { local_psql -c "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db"; }
local_drop_db() { local_psql -c "DROP DATABASE IF EXISTS $db WITH (FORCE)"; }
local_migrate() {
  MIGRATION_DATABASE_URL="$(db_url "$db")" APP_DATABASE_PASSWORD="$app_password" \
    node "$root/apps/api/dist/db/migrate.js"
}
local_start_api() {
  NODE_ENV=production COOKIE_SECURE=false PORT="$api_port" LOG_LEVEL=warn \
    DATABASE_URL="$(db_url "$db" ims_app "$app_password")" \
    JWT_SECRET="$(node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))')" \
    CORS_ORIGINS="http://localhost:$api_port" \
    node "$root/apps/api/dist/main.js" >"$work/api.log" 2>&1 &
  api_pid=$!
  base="http://127.0.0.1:$api_port"
}
local_stop_api() {
  if [[ -n "$api_pid" ]] && kill -0 "$api_pid" 2>/dev/null; then
    kill "$api_pid"
    wait "$api_pid" 2>/dev/null || true
  fi
  api_pid=""
}
local_backup() { # same flags as scripts/backup/backup-loop.sh
  local out="$backup_dir/ims-$(date -u +%Y%m%dT%H%M%SZ).dump"
  pg_dump --format=custom --compress=9 --no-owner --file="$out" "$(db_url "$db")"
  pg_restore --list "$out" >/dev/null
  (cd "$backup_dir" && sha256sum "$(basename "$out")" >"$(basename "$out").sha256")
  echo "$out"
}
local_restore() { # restore.sh needs an existing, empty database
  local_psql -c "CREATE DATABASE $db"
  "$root/scripts/backup/restore.sh" "$1" "$(db_url "$db")"
}
local_verify_backup() { ADMIN_DATABASE_URL="$admin_url" "$root/scripts/backup/verify-restore.sh" "$backup_dir"; }
local_cleanup() {
  local_stop_api
  if [[ "${DRILL_KEEP:-0}" != "1" ]]; then local_drop_db || true; fi
}

# ------------------------------------------------------------------ mode: compose

dc() { docker compose --project-directory "$root" "$@"; }
compose_env() { # read a value from .env without sourcing it
  grep -E "^$1=" "$root/.env" | tail -n 1 | cut -d= -f2-
}
compose_setup() {
  command -v docker >/dev/null || die "docker is required"
  [[ -f "$root/.env" ]] || die "create .env from .env.example first"
  for tool in curl jq; do command -v "$tool" >/dev/null || die "$tool is required"; done
  pg_user="$(compose_env POSTGRES_USER)"
  pg_db="$(compose_env POSTGRES_DB)"
  pg_db="${pg_db:-ims}"
  api_port="$(compose_env API_PORT)"
  api_port="${api_port:-3000}"
  base="http://127.0.0.1:$api_port"
}
compose_psql() { dc exec -T db psql -U "$pg_user" -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
compose_create_db() { dc up -d --wait db; compose_psql -c "DROP DATABASE IF EXISTS $pg_db WITH (FORCE)" -c "CREATE DATABASE $pg_db"; }
compose_drop_db() { compose_psql -c "DROP DATABASE IF EXISTS $pg_db WITH (FORCE)"; }
compose_migrate() { dc run --rm migrate; }
compose_start_api() { dc up -d --wait api; }
compose_stop_api() { dc stop api; }
compose_backup() {
  local out="$backup_dir/ims-$(date -u +%Y%m%dT%H%M%SZ).dump"
  dc exec -T db pg_dump -U "$pg_user" --format=custom --compress=9 --no-owner "$pg_db" >"$out"
  (cd "$backup_dir" && sha256sum "$(basename "$out")" >"$(basename "$out").sha256")
  echo "$out"
}
compose_restore() {
  compose_psql -c "CREATE DATABASE $pg_db"
  dc exec -T db psql -U "$pg_user" -d "$pg_db" -v ON_ERROR_STOP=1 -q -c \
    "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_app') THEN CREATE ROLE ims_app NOLOGIN; END IF; END \$\$;"
  dc exec -T db pg_restore -U "$pg_user" --dbname="$pg_db" --no-owner --exit-on-error --single-transaction <"$1"
  # Re-run migrations: a no-op on the schema, and it restores the ims_app login password.
  dc run --rm migrate
}
compose_verify_backup() {
  local mismatches
  mismatches="$(dc exec -T -e PGOPTIONS='-c row_security=off' db psql -U "$pg_user" -d "$pg_db" -At -v ON_ERROR_STOP=1 -c "
    SELECT count(*) FROM inventory.stock_balances b FULL JOIN (
      SELECT tenant_id, variant_id, location_id, sum(quantity) AS total
      FROM inventory.stock_movements GROUP BY 1, 2, 3) m
    ON m.tenant_id = b.tenant_id AND m.variant_id = b.variant_id AND m.location_id = b.location_id
    WHERE coalesce(b.on_hand, 0) <> coalesce(m.total, 0)")"
  [[ "$mismatches" == "0" ]] || { echo "FAILED: $mismatches balances do not match the ledger" >&2; return 1; }
  echo "OK: every balance matches the ledger"
}
compose_cleanup() { :; }

# ------------------------------------------------------------------ HTTP helpers

case "$mode" in
  local) setup=local_setup create_db=local_create_db drop_db=local_drop_db migrate=local_migrate \
    start_api=local_start_api stop_api=local_stop_api backup=local_backup restore=local_restore \
    verify_backup=local_verify_backup cleanup=local_cleanup ;;
  compose) setup=compose_setup create_db=compose_create_db drop_db=compose_drop_db migrate=compose_migrate \
    start_api=compose_start_api stop_api=compose_stop_api backup=compose_backup restore=compose_restore \
    verify_backup=compose_verify_backup cleanup=compose_cleanup ;;
  *) die "DRILL_MODE must be local or compose" ;;
esac

finish() {
  local code=$?
  "$cleanup" || true
  if [[ $code -ne 0 && -f "$work/api.log" ]]; then
    echo "--- API log (last 30 lines) ---" >&2
    tail -n 30 "$work/api.log" >&2 || true
  fi
  rm -rf "$work"
}
trap finish EXIT

wait_ready() {
  for _ in $(seq 1 60); do
    curl -fsS "$base/health/ready" >/dev/null 2>&1 && return 0
    sleep 1
  done
  die "API did not become ready at $base"
}

# api <METHOD> <path> [json-body] [idempotency-key]; prints the body; fails on HTTP >= 400.
api() {
  local method="$1" path="$2" body="${3:-}" key="${4:-}"
  local args=(-sS -o "$work/body.json" -w '%{http_code}' -X "$method" -b "$jar" -c "$jar"
    -H 'X-Requested-With: ims' -H 'Content-Type: application/json')
  [[ -n "$body" ]] && args+=(--data "$body")
  [[ -n "$key" ]] && args+=(-H "Idempotency-Key: $key")
  local status
  status="$(curl "${args[@]}" "$base$path")"
  if [[ "$status" -ge 400 ]]; then
    die "$method $path returned $status: $(cat "$work/body.json")"
  fi
  cat "$work/body.json"
}

balances() { api GET '/v1/inventory/balances?limit=500' | jq -c '[.items[] | {variantId, locationId, onHand}] | sort_by(.variantId, .locationId)'; }

# ------------------------------------------------------------------ the drill

"$setup"
log "mode: $mode"

log "1/8 fresh database and migrations"
"$create_db"
"$migrate" >/dev/null 2>&1 || die "migrations failed"

log "2/8 start the API"
"$start_api"
wait_ready

log "3/8 sign up a shop and record stock over HTTP"
slug="drill-$(date +%s)"
password='drill password for restore checks'
signup="$(api POST /v1/onboarding/signup "$(jq -nc --arg s "$slug" --arg p "$password" \
  '{businessName: "Drill Shoes", tenantSlug: $s, ownerName: "Drill", email: "drill@example.com", password: $p}')")"
location="$(jq -r '.location.id' <<<"$signup")"
style="$(api POST /v1/catalog/styles '{"code":"DRL1","name":"Drill Runner","priceMinor":250000,
  "variants":[{"sku":"DRL1-BLK-40","color":"Black","size":"40"},{"sku":"DRL1-BLK-41","color":"Black","size":"41"}]}')"
v40="$(jq -r '.style.variants[] | select(.size == "40") | .id' <<<"$style")"
v41="$(jq -r '.style.variants[] | select(.size == "41") | .id' <<<"$style")"
api POST /v1/inventory/movements "{\"variantId\":\"$v40\",\"locationId\":\"$location\",\"quantity\":10,\"reason\":\"receipt\"}" "drill-rcv-40" >/dev/null
api POST /v1/inventory/movements "{\"variantId\":\"$v41\",\"locationId\":\"$location\",\"quantity\":6,\"reason\":\"receipt\"}" "drill-rcv-41" >/dev/null
api POST /v1/sales "{\"locationId\":\"$location\",\"lines\":[{\"variantId\":\"$v40\",\"quantity\":3}],
  \"payments\":[{\"method\":\"cash\",\"amountMinor\":750000}]}" "drill-sale-1" >/dev/null
count="$(api POST /v1/counts "{\"locationId\":\"$location\",\"scope\":\"variants\",\"variantIds\":[\"$v41\"],\"blind\":false}")"
count_id="$(jq -r '.count.id' <<<"$count")"
api POST "/v1/counts/$count_id/start" >/dev/null
api POST "/v1/counts/$count_id/lines" "{\"variantId\":\"$v41\",\"quantity\":5,\"mode\":\"set\"}" >/dev/null
api POST "/v1/counts/$count_id/submit" >/dev/null
api POST "/v1/counts/$count_id/post" '{}' "drill-count-1" >/dev/null

before="$(balances)"
audit_before="$(api GET /v1/audit/verify)"
log "   balances before backup: $before"
[[ "$(jq -r --arg v "$v40" '.[] | select(.variantId == $v) | .onHand' <<<"$before")" == "7" ]] \
  || fail "size 40 should be 7 before the backup"
[[ "$(jq -r --arg v "$v41" '.[] | select(.variantId == $v) | .onHand' <<<"$before")" == "5" ]] \
  || fail "size 41 should be 5 before the backup"
[[ "$(jq -r '.valid' <<<"$audit_before")" == "true" ]] || fail "audit chain invalid before the backup"

log "4/8 back up"
dump="$("$backup")"
log "   wrote $(basename "$dump") ($(du -h "$dump" | cut -f1))"

log "5/8 disaster: stop the API and drop the database"
"$stop_api"
"$drop_db"

log "6/8 restore from the backup"
"$restore" "$dump" >/dev/null
[[ "$mode" == "local" ]] && { local_migrate >/dev/null 2>&1 || die "migrate after restore failed"; } # restores the ims_app login (roles are not in dumps)

log "7/8 verify the backup independently (ledger vs balances)"
"$verify_backup" || fail "verify-restore reported a problem"

log "8/8 restart the API on the restored database and check the shop"
"$start_api"
wait_ready
rm -f "$jar"
api POST /v1/auth/login "$(jq -nc --arg s "$slug" --arg p "$password" \
  '{tenantSlug: $s, email: "drill@example.com", password: $p}')" >/dev/null || fail "sign-in after restore"
after="$(balances)"
[[ "$after" == "$before" ]] || fail "balances differ after restore: $after"
audit_after="$(api GET /v1/audit/verify)"
[[ "$(jq -r '.valid' <<<"$audit_after")" == "true" ]] || fail "audit chain invalid after restore: $audit_after"
[[ "$(jq -r '.checked' <<<"$audit_after")" -ge "$(jq -r '.checked' <<<"$audit_before")" ]] \
  || fail "audit events missing after restore"
reconcile="$(api GET /v1/inventory/reconcile)"
[[ "$(jq -r '.ok' <<<"$reconcile")" == "true" ]] || fail "ledger reconcile failed: $reconcile"

echo
printf '  balances:     %s\n' "$after"
printf '  audit chain:  %s\n' "$audit_after"
printf '  reconcile:    %s\n' "$(jq -c . <<<"$reconcile")"
if [[ $failures -gt 0 ]]; then
  printf '\nRESTORE DRILL: FAIL (%d problem(s))\n' "$failures"
  exit 1
fi
printf '\nRESTORE DRILL: PASS\n'
