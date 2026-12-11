#!/bin/sh
# Runs inside the Cloudflare container on every start. Migrations are idempotent and the
# demo seed does nothing when the shop already exists, so restarts are safe.
set -e
node dist/db/migrate.js
if [ -n "$SEED_OWNER_PASSWORD" ]; then node dist/db/seed.js; fi
exec node dist/main.js
