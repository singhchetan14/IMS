#!/bin/sh
# Runs inside the test container on every start. Migrations are idempotent and the demo
# seed does nothing when the shop already exists, so restarts are safe.
set -e
# Neon's copy-paste strings carry channel_binding, which node-postgres does not need.
MIGRATION_DATABASE_URL=$(node -e "const u=new URL(process.env.MIGRATION_DATABASE_URL);u.searchParams.delete('channel_binding');console.log(u.toString())")
export MIGRATION_DATABASE_URL
# Without DATABASE_URL, connect as ims_app on the same database (password set by migrate).
if [ -z "$DATABASE_URL" ]; then
  DATABASE_URL=$(node -e "const u=new URL(process.env.MIGRATION_DATABASE_URL);u.username='ims_app';u.password=process.env.APP_DATABASE_PASSWORD;console.log(u.toString())")
  export DATABASE_URL
fi
node dist/db/migrate.js
if [ -n "$SEED_OWNER_PASSWORD" ]; then node dist/db/seed.js; fi
exec node dist/main.js
