#!/usr/bin/env bash
# Restores an IMS database dump into a database.
#
#   scripts/backup/restore.sh <dump-file> <target-database-url>
#
# The target database must exist and be empty. The URL must be for an owner or superuser.
# After restoring into a fresh server, run the migrate job once so the ims_app role and its
# password exist (roles are not part of a database dump).
set -euo pipefail

dump="${1:?usage: restore.sh <dump-file> <target-database-url>}"
target="${2:?usage: restore.sh <dump-file> <target-database-url>}"

if [[ -f "$dump.sha256" ]]; then
  (cd "$(dirname "$dump")" && sha256sum --check --status "$(basename "$dump").sha256") \
    || { echo "Checksum mismatch for $dump" >&2; exit 1; }
fi

# ims_app must exist before grants in the dump can be restored.
psql "$target" -v ON_ERROR_STOP=1 -q <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ims_app') THEN
    CREATE ROLE ims_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;
SQL

pg_restore --dbname="$target" --no-owner --exit-on-error --single-transaction "$dump"
echo "Restored $dump"
