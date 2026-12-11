# Cloudflare test deployment

A test copy of IMS on Cloudflare, named `inventory-management-test`:

- The **web app** is served from Workers static assets.
- The **API** runs in a Cloudflare Container (one instance), started by `src/worker.ts`, which
  forwards `/v1/*` and `/health/*` to it, so the browser sees one origin, as with Caddy.
- The **database** is PostgreSQL 18 on Neon (Cloudflare has no hosted Postgres).
- On every container start, `start.sh` applies migrations and adds the demo shoe shop if it
  is missing, then starts the API. Both steps are safe to repeat.

Needs the Workers Paid plan (Containers) and Docker.

```bash
pnpm install && pnpm --filter @ims/web build
cd deploy/cloudflare && npm install
# Secrets (once). DATABASE_URL uses the ims_app role on the same Neon database.
npx wrangler secret put MIGRATION_DATABASE_URL   # Neon owner connection string
npx wrangler secret put APP_DATABASE_PASSWORD    # any long random string
npx wrangler secret put DATABASE_URL             # postgresql://ims_app:<that password>@<neon host>/neondb?sslmode=require
npx wrangler secret put JWT_SECRET               # openssl rand -base64 48
npx wrangler secret put MFA_ENCRYPTION_KEY       # openssl rand -base64 32
npx wrangler secret put SEED_OWNER_PASSWORD      # password for demo@example.com
npx wrangler deploy
```

This is for testing. It keeps the migration (owner) credentials in the container, which a
production install should not; production stays on the Docker Compose setup in the root README.
