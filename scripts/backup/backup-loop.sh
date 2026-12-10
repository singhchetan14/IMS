#!/bin/sh
# Runs inside the `backup` container (postgres image). Dumps the database every
# BACKUP_INTERVAL_HOURS and deletes dumps older than BACKUP_RETENTION_DAYS.
# Connection settings come from the standard PG* environment variables.
set -eu

INTERVAL_HOURS="${BACKUP_INTERVAL_HOURS:-6}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
DIR="${BACKUP_DIR:-/backups}"
mkdir -p "$DIR"

while true; do
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  tmp="$DIR/.ims-$stamp.dump.partial"
  out="$DIR/ims-$stamp.dump"
  echo "[backup] $(date -u) dumping $PGDATABASE"
  if pg_dump --format=custom --compress=9 --no-owner --file="$tmp" "$PGDATABASE"; then
    # Check the archive is readable before keeping it.
    pg_restore --list "$tmp" >/dev/null
    mv "$tmp" "$out"
    sha256sum "$out" > "$out.sha256"
    echo "[backup] wrote $out ($(du -h "$out" | cut -f1))"
  else
    echo "[backup] pg_dump failed" >&2
    rm -f "$tmp"
  fi
  find "$DIR" -name 'ims-*.dump*' -type f -mtime "+$RETENTION_DAYS" -print -delete || true
  sleep "$((INTERVAL_HOURS * 3600))"
done
