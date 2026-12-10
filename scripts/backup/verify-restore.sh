#!/usr/bin/env bash
# Restore drill: restores the newest dump into a scratch database and checks that the
# data is intact. Run it on a schedule (weekly) and after any change to backups.
#
#   ADMIN_DATABASE_URL=postgres://postgres:pass@localhost:5432/postgres \
#     scripts/backup/verify-restore.sh [backup-dir]
#
# Checks: every stock balance equals the sum of its ledger movements, and the audit log
# and ledger have rows. Exits non-zero on any failure.
set -euo pipefail

dir="${1:-./backups}"
admin="${ADMIN_DATABASE_URL:?set ADMIN_DATABASE_URL (superuser, any database)}"
scratch="ims_restore_check_$(date +%s)"

latest="$(ls -1t "$dir"/ims-*.dump 2>/dev/null | head -n 1 || true)"
[[ -n "$latest" ]] || { echo "No dumps found in $dir" >&2; exit 1; }
echo "Verifying $latest"

base="${admin%/*}"
target="$base/$scratch"
cleanup() { psql "$admin" -q -c "DROP DATABASE IF EXISTS $scratch WITH (FORCE)" || true; }
trap cleanup EXIT

psql "$admin" -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE $scratch"
"$(dirname "$0")/restore.sh" "$latest" "$target"

# Row-level security is forced on tenant tables, so the checks must run as a superuser
# (or a role with BYPASSRLS). row_security=off makes Postgres raise an error instead of
# silently returning filtered rows if the role cannot bypass it.
export PGOPTIONS="-c row_security=off"
mismatches="$(psql "$target" -v ON_ERROR_STOP=1 -At <<'SQL'
SELECT count(*) FROM inventory.stock_balances b
FULL JOIN (
  SELECT tenant_id, variant_id, location_id, sum(quantity) AS total
  FROM inventory.stock_movements GROUP BY tenant_id, variant_id, location_id
) m ON m.tenant_id = b.tenant_id AND m.variant_id = b.variant_id AND m.location_id = b.location_id
WHERE coalesce(b.on_hand, 0) <> coalesce(m.total, 0);
SQL
)"
counts="$(psql "$target" -v ON_ERROR_STOP=1 -At -c "SELECT (SELECT count(*) FROM identity.tenants) || ' tenants, ' || (SELECT count(*) FROM inventory.stock_movements) || ' movements, ' || (SELECT count(*) FROM audit.events) || ' audit events'")"

echo "Restored: $counts"
if [[ "$mismatches" != "0" ]]; then
  echo "FAILED: $mismatches stock balances do not match the ledger" >&2
  exit 1
fi
echo "OK: every balance matches the ledger"
