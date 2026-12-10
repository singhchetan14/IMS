# IMS: inventory management for retail

IMS is a multi-tenant inventory management platform for shops and chains, built Nepal-first
(NPR, 13% VAT) with a shoe store as the worked example, because size, colour and width
variants are the hardest case. One code base serves a single shop and a multi-outlet chain.

The goal is a system that is **very simple to use day to day** and **never loses or
miscounts stock**.

> **Status (December 2026): phase 0 done, phase 1 mostly built, under review.**
> What works today, end to end and tested:
>
> - Shop sign-up in one step, staff sign-in with 8 roles, deny-by-default permissions
> - Products with colour × size × width grids, edits with conflict protection, archive,
>   in-store EAN-13 barcodes and printable labels, CSV import (English or Nepali headers)
> - Stock through an append-only ledger that cannot oversell; receive, sell, adjust
> - Purchasing: suppliers, purchase orders by size run, partial receiving, 13% VAT
> - Till (POS): sales with VAT-inclusive prices, cash/eSewa/Khalti/Fonepay/card, receipts
>   with Bikram Sambat dates, returns and one-step size exchanges, customers
> - Offline till: keeps selling without internet and syncs safely later
> - Stock counts (blind, with variance review), transfers between locations
> - Reorder points, low-stock alerts, one-click draft orders, owner dashboard
> - Reports: sell-through by size/colour/style, stock aging, broken size runs (CSV export)
> - English and Nepali interface switch
> - Tenant isolation in the database, tamper-evident audit log, security regression tests
> - Self-hosting with Docker Compose, backups every 6 hours, nightly restore drill
>
> A staff phone app (Expo) for scanning, receiving, counting and low stock is in
> [apps/mobile](apps/mobile/README.md); it is a first version, not yet in the stores.
>
> Not built yet: passkeys, SBOM and image signing (#30), snap-to-add product photos,
> card-reader payments, storefront and Orders API (see [Roadmap](#roadmap)). The mobile app
> in `apps/mobile` is a starter that has not yet been run on a real device.
> A guide for shop owners is in [docs/guide/shop-owner.md](docs/guide/shop-owner.md).

## Contents

- [Architecture](#architecture)
- [Self-hosting with Docker Compose](#self-hosting-with-docker-compose)
- [Local development](#local-development)
- [Project layout](#project-layout)
- [Offline till](#offline-till)
- [Security](#security)
- [Backups and recovery](#backups-and-recovery)
- [Roadmap](#roadmap)
- [Contributing](#contributing)

## Architecture

The **inventory core** is one service and the single source of truth. Everything else (POS
sync, storefront, notifications, reporting, integrations, photo processing) is an
**attached service** that talks to the core only through its API and events, never its
database.

```mermaid
flowchart LR
  web[Back office web app] --> api
  pos[POS] --> api
  mobile[Mobile app] --> api
  subgraph core[Inventory core - NestJS]
    api[HTTP API] --> identity & catalog & inventory & audit
    inventory --> outbox[(Outbox)]
  end
  core --> db[(PostgreSQL)]
  outbox -. events .-> services[Attached services: notifications, reporting, integrations]
```

- **Modules with hard boundaries** inside the core: `identity`, `catalog`, `inventory`,
  `audit`, `platform` (outbox), `onboarding`. Each owns its own Postgres schema; a lint rule
  stops one module importing another's tables.
- **Stock ledger:** every stock change is a row in `inventory.stock_movements`
  (append-only). Balances update in the same transaction with a guarded update, so stock
  can never go below zero, and every write carries an `Idempotency-Key` so a retry never
  counts twice.
- **Tenant isolation in the database:** every row has a `tenant_id` and Postgres row-level
  security filters on it. The API connects as a role that cannot bypass it.
- **Transactional outbox:** domain events are stored with the change and relayed later, so
  no event is lost. Set `OUTBOX_RELAY_ENABLED=true` to run the relay; it publishes every
  shop's events in order through a locked-down `ims_relay` database role.

More: [docs/architecture.md](docs/architecture.md) and the decision records in
[docs/adr](docs/adr/README.md).

**Stack:** TypeScript everywhere · Node.js 24 · NestJS 12 · PostgreSQL 18 · Drizzle ORM ·
Zod (shared validation) · React 19 + Vite (web) · pnpm workspaces · Vitest · Docker.

## Self-hosting with Docker Compose

Runs on any Linux server with Docker (an in-house server is fine). Nothing is tied to a
cloud provider; see [ADR 0005](docs/adr/0005-nepal-first-and-self-hosted.md).

```bash
git clone https://github.com/singhchetan14/IMS.git && cd IMS
cp .env.example .env
# Fill in every secret in .env, for example with: openssl rand -base64 48
docker compose up -d --build
curl http://localhost/health/ready   # {"status":"ok","database":"up"}
```

Then open `http://<server-address>/` in a browser on the shop's network and sign up.

What starts:

| Service   | What it does                                                          |
| --------- | --------------------------------------------------------------------- |
| `db`      | PostgreSQL 18 with data checksums, on a named volume, not exposed     |
| `migrate` | One-shot: applies migrations and sets the `ims_app` role's password   |
| `api`     | The inventory core, read-only container, non-root, no capabilities    |
| `backup`  | `pg_dump` every 6 hours into `./backups`, kept 14 days (configurable) |
| `web`     | Caddy: serves the web app and proxies `/v1` and `/health` to the API  |

The browser talks to one address only: Caddy serves the app and forwards API calls, so
session cookies stay `SameSite=Strict` and no CORS is needed. Caddy adds the security
headers (Content-Security-Policy, `frame-ancestors 'none'`, `nosniff`, referrer policy).
The API itself is published only on the server's loopback (`127.0.0.1:3000`).

**HTTPS:** on a local network the default `SITE_ADDRESS=:8080` (host port 80) serves plain HTTP. To serve
over the internet, point a domain at the server, open ports 80 and 443, and set
`SITE_ADDRESS=shop.example.com` in `.env`: Caddy gets and renews a free certificate
automatically, and session cookies become `Secure` (leave `COOKIE_SECURE` empty). Configuration
lives in [deploy/caddy/Caddyfile](deploy/caddy/Caddyfile).

**Main settings** (all in `.env`; [.env.example](.env.example) explains each one):

| Setting                                   | Default            | What it does                                                                                         |
| ----------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------- |
| `JWT_SECRET`                              | required           | Signs sign-in tokens. Rotate it with `JWT_PREVIOUS_SECRETS` without signing anyone out               |
| `JWT_PREVIOUS_SECRETS`                    | empty              | Old signing secrets still accepted during a rotation                                                 |
| `MFA_ENCRYPTION_KEY`                      | empty              | Encrypts two-factor secrets; needed before anyone can turn two-factor on                             |
| `MFA_ENFORCEMENT`                         | `warn`             | Two-factor for owners and admins: `off`, `warn` or `enforce`                                         |
| `SITE_ADDRESS`                            | `:8080`            | A domain turns on HTTPS (Caddy) and secure cookies                                                   |
| `COOKIE_SECURE`                           | derived            | Empty = from `SITE_ADDRESS`. `false` with a domain is refused at start-up                            |
| `AUDIT_ANCHOR_KEY`                        | empty (off)        | Signs hourly audit-log anchors written to the `audit-anchors` volume, so a rewritten log is detected |
| `EMAIL_VERIFICATION`                      | `off`              | `on`: new shop owners confirm their email before signing in                                          |
| `MAIL_TRANSPORT`, `SMTP_URL`, `MAIL_FROM` | `console`          | How email is sent: `console` (to the log) or `smtp`                                                  |
| `APP_BASE_URL`                            | `http://localhost` | Public address of the web app, used in emailed links                                                 |

Rotating secrets, the audit anchor key and the two-factor key:
[docs/runbooks/rotate-secrets.md](docs/runbooks/rotate-secrets.md).

## Local development

Requirements: Node.js 24 (22.12+ works), pnpm 10 (`corepack enable`), Docker.

```bash
pnpm install
docker compose -f docker-compose.dev.yml up -d      # Postgres 18 + Valkey
cp apps/api/.env.example apps/api/.env
pnpm --filter @ims/shared build
pnpm db:migrate                                      # creates schemas, RLS, ims_app role
pnpm dev                                             # API on :3000, web on :5173
pnpm dev:mobile                                      # optional: Expo for the phone app
```

| Command                          | What it does                                        |
| -------------------------------- | --------------------------------------------------- |
| `pnpm test`                      | Unit and integration tests (needs Postgres running) |
| `pnpm lint` / `pnpm format`      | ESLint / Prettier                                   |
| `pnpm typecheck`                 | TypeScript in every package                         |
| `pnpm build`                     | Builds every package in dependency order            |
| `pnpm db:generate`               | Generates a migration from schema changes           |
| `pnpm db:seed`                   | Adds the demo shoe shop (see below)                 |
| `pnpm --filter @ims/api openapi` | Regenerates the API contract `docs/openapi.json`    |
| `pnpm dev:mobile`                | Starts the phone app (see apps/mobile/README.md)    |

Integration tests create a fresh `ims_test` database through `TEST_ADMIN_DATABASE_URL`
(default `postgres://postgres:postgres@localhost:5432/postgres`) and run against the real
database as the `ims_app` role.

### Demo shop

`pnpm db:seed` creates a demo Kathmandu shoe shop (shop ID `demo-shoes`, owner
`demo@example.com`) with a store, a warehouse, ten made-up styles in EU sizes 38–44 and
opening stock. It uses the real services, so the audit log and stock ledger stay valid, and
it does nothing if the shop already exists. Choose the owner's password yourself:

```bash
SEED_OWNER_PASSWORD='choose a long passphrase' pnpm db:seed
```

In Docker Compose: `docker compose run --rm -e SEED_OWNER_PASSWORD='...' api node dist/db/seed.js`.

The API contract is OpenAPI 3.1, built from the same Zod schemas the server validates
with. It is served at `GET /v1/openapi.json` and committed as
[docs/openapi.json](docs/openapi.json); CI fails if a route changes without it.

Try the API:

```bash
curl -c jar -H 'content-type: application/json' -H 'x-requested-with: ims' \
  -d '{"businessName":"Sole Mates","tenantSlug":"sole-mates","ownerName":"Asha","email":"asha@example.com","password":"a long passphrase here"}' \
  http://localhost:3000/v1/onboarding/signup
curl -b jar http://localhost:3000/v1/inventory/locations
```

## Project layout

```text
apps/
  api/                 Inventory core (NestJS)
    src/modules/       identity, catalog, inventory, audit, platform, onboarding, health
    src/db/            database client, tenant-scoped transactions, migrator
    src/test/          integration tests (auth, tenant isolation, ledger, audit)
    drizzle/           SQL migrations (generated + hand-written security migration)
  web/                 Back office web app (React + Vite)
  mobile/              Staff phone app (Expo / React Native): scan, receive, count, low stock
packages/
  shared/              Zod schemas, roles and permissions, shared types
docs/                  Architecture, decision records, decisions log
scripts/backup/        Backup loop, restore, restore drill
.github/               CI, security scans, templates, Dependabot
```

## Offline till

The till (Sell page) keeps working without internet. It is a PWA: a service worker keeps the
app on the device, and the till keeps a copy of the catalog and stock in the browser.

- Offline, sales are saved on the device with their own id and a **provisional receipt** is
  printed. The header shows **Offline** and how many sales are waiting.
- When the connection returns, waiting sales are sent automatically (or with **Sync now**).
  Each sale's id is its Idempotency-Key, so a sale is never recorded twice.
- If the server refuses a sale (for example another till sold the last pair), it appears under
  **Needs attention** on the Sales page for a manager. It is never dropped.
- Card payments are not taken offline. Use a dedicated device or browser profile for the till:
  the offline data is stored unencrypted in the browser. See
  [ADR 0006](docs/adr/0006-offline-pos.md).

## Security

The target is **OWASP ASVS 5.0 Level 2**, checked against the OWASP Top 10:2025 and the API
Security Top 10. In place today:

- Tenant isolation with Postgres row-level security (forced), same-tenant foreign keys, and
  cross-tenant tests that run on every build.
- Deny-by-default authorization: every route needs a session unless marked public, and
  permissions come from roles (owner, admin, buyer, warehouse, store manager, cashier,
  accountant, auditor).
- Argon2id password hashing, account lockout, rate-limited sign-in, identical errors for
  wrong email or password.
- Short-lived access tokens and rotating refresh tokens in `HttpOnly`, `SameSite=Strict`
  cookies (never in browser storage), with refresh-token reuse detection, plus an
  anti-forgery header on every cookie-authenticated write.
- Strict input validation (unknown fields rejected), no stack traces in responses, security
  headers (Helmet), CORS allow-list, request body limits, redacted logs.
- Append-only ledger and hash-chained audit log, enforced by database triggers.
- CI: CodeQL, gitleaks secret scanning, dependency review, `pnpm audit`, Trivy.

Report vulnerabilities privately: see [SECURITY.md](SECURITY.md). This repository is public:
never commit secrets, real customer data or `.env` files.

## Backups and recovery

- The `backup` service writes a verified, checksummed `pg_dump` to `./backups` on a schedule.
  **Copy that folder to another machine or storage**; a backup on the same disk does not
  survive a disk failure.
- `scripts/backup/restore.sh <dump> <database-url>` restores a dump.
- `scripts/backup/verify-restore.sh` restores the newest dump into a scratch database and
  checks that every stock balance equals the sum of its ledger rows. Run it weekly.
- `pnpm drill` (`scripts/drill/restore-drill.sh`) is the full end-to-end restore drill: it
  creates a shop and stock over HTTP, backs up, drops the database, restores, then signs in
  again and checks balances, the audit chain and the ledger. It prints `RESTORE DRILL: PASS`
  or `FAIL`. CI runs it every night (03:00 Nepal time). Use `DRILL_MODE=local` (default,
  needs `pnpm build` and Postgres client tools) or `DRILL_MODE=compose` on a **test** server
  only (it drops the compose database).
- Step-by-step instructions for a real restore: [docs/runbooks/restore.md](docs/runbooks/restore.md).
- In a cloud deployment, add point-in-time recovery (WAL archiving or a managed database)
  and an off-site copy that cannot be deleted.

## Roadmap

| Phase             | Delivers                                                                                                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. Foundations ✅ | Monorepo, CI, sign-in, tenants with row-level security, stock ledger and balances, audit log, self-hosting, backups                                                                                         |
| 1. Starter        | Catalog with size grid, stock in/out, purchase orders and receiving, counts, online POS, owner dashboard, low-stock alerts, NPR and 13% VAT                                                                 |
| 2. Pilot          | Offline POS sync service (a first offline till already works, ADR 0006), card/QR payments, storefront and Orders API, NATS JetStream event bus adapter, one real shoe store live, external penetration test |
| 3. Growth         | Multiple outlets, transfers, auto-replenishment, in-store pickup, e-commerce and accounting sync, public API                                                                                                |
| 4. Enterprise     | Single sign-on, dedicated databases, approval chains, bins, advanced analytics                                                                                                                              |

Phase 1 is built except snap-to-add photos (the mobile app has a first version without it)
and per-outlet access limits.
Transfers and reorder points (planned for phase 3) were built early because they were cheap
on top of the ledger. Progress is tracked in GitHub issues and milestones.

## End-to-end tests

`pnpm build && pnpm e2e` runs the browser tests in `e2e/` against the production builds on a
fresh database (`ims_e2e`, superuser URL in `E2E_ADMIN_DATABASE_URL`, default
`postgres://postgres:postgres@localhost:5432/postgres`), on desktop Chrome and a Pixel 7.
Install the browser once with `pnpm --filter @ims/e2e exec playwright install chromium`, or point
`PW_CHROMIUM_PATH` at an existing Chromium.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development process, branch and commit rules,
and the definition of done.

## License

To be decided by the owner. Until a license is added, all rights are reserved.
