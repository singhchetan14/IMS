# Runbook: restore IMS from a backup (self-hosted)

For the person who looks after the shop's server. Read it once before you need it, and run
the drill (step 6) after any change to the server or backups.

## What you have

| Item                 | Where                                                         | Notes                                                                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backups              | `./backups` next to `docker-compose.yml`                      | `ims-<UTC time>.dump` plus a `.sha256` checksum, one every 6 hours, kept 14 days                                                                                                                                                              |
| Off-site copy        | Wherever you copy `./backups` (USB drive, NAS, cloud storage) | **Required.** A backup on the same disk is lost with the disk                                                                                                                                                                                 |
| Settings and secrets | `.env` next to `docker-compose.yml`                           | Keep a copy in a password manager. Without `JWT_SECRET` users just sign in again; without the database passwords you set new ones; without `MFA_ENCRYPTION_KEY` everyone with two-factor sign-in must use a recovery code and set it up again |

**How much can be lost (RPO):** up to 6 hours of changes with the default schedule (set
`BACKUP_INTERVAL_HOURS` lower to lose less). Sales rung up on paper while the system is down
must be entered again.

**How long a restore takes (RTO):** an estimated 30 minutes on prepared hardware for a small shop
(minutes for the restore itself; the rest is installing Docker and copying files).

## 1. Pick the backup

Use the newest file you trust, normally the last `ims-*.dump` in `./backups` or your off-site
copy. Check it is complete:

```sh
cd backups && sha256sum --check ims-20261210T180000Z.dump.sha256
```

## 2. Prepare the server

On the old server after a database problem, skip to step 3. On a new server:

1. Install Docker and Docker Compose, and copy the project folder (or clone the repository).
2. Put the saved `.env` in place (or copy `.env.example` to `.env` and fill it in).
3. Copy the backup file into `./backups`.

## 3. Start an empty database

```sh
docker compose stop api web           # nobody may write while you restore
docker compose up -d --wait db
docker compose exec db psql -U "$POSTGRES_USER" -d postgres -c 'DROP DATABASE IF EXISTS ims WITH (FORCE)' -c 'CREATE DATABASE ims'
```

(`POSTGRES_USER` and the database name are in `.env`; the default database is `ims`.)
Dropping the database deletes what is in it now. Only do this when you are sure the backup
is the copy you want.

## 4. Restore

```sh
docker compose exec -T db psql -U "$POSTGRES_USER" -d ims -c "DO \$\$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ims_app') THEN CREATE ROLE ims_app NOLOGIN; END IF; END \$\$;"
docker compose exec -T db pg_restore -U "$POSTGRES_USER" --dbname=ims --no-owner --exit-on-error --single-transaction < backups/ims-20261210T180000Z.dump
docker compose run --rm migrate       # sets the app's database password and applies newer migrations
docker compose up -d --wait api web
```

Outside Docker, `scripts/backup/restore.sh <dump> <owner-database-url>` does the first two
commands; then run the migrate step.

## 5. Check the shop

1. Open the app and sign in.
2. If audit anchoring is on (`AUDIT_ANCHOR_KEY`), first record the backup's time, so anchors
   for events the restore removed are set aside
   ([rotate-secrets.md, section 3](rotate-secrets.md#3-audit-log-anchors-audit_anchor_key)):
   `docker compose exec api node dist/modules/audit/anchor-cli.js --restored-from 2026-12-10T18:00:00Z`.
   Restore the `audit-anchors` volume from your off-site copy too if the server was lost.
3. **Audit** page: press **Verify chain**. It must say all events check out.
4. **Stock**: spot-check a few items you know.
5. Check the ledger: signed in as an owner, admin or auditor, open
   `/v1/inventory/reconcile` in the browser. It must show `"ok":true`.
6. Enter any sales made on paper since the backup time.

If the audit chain or the ledger check fails, stop and keep the server offline: restore an
older backup into a test server and compare.

## 6. Practise: the restore drill

On a development machine or CI (never on the live server):

```sh
pnpm install && pnpm build
ADMIN_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres pnpm drill
```

It creates a shop, records stock, backs up, deletes the database, restores, signs in again
and checks balances, the audit chain and the ledger, then prints `RESTORE DRILL: PASS`. CI
runs it every night. `DRILL_MODE=compose pnpm drill` runs the same drill against the Docker
Compose stack on a test server (it drops that stack's database).

To check a real backup file without touching the live database:

```sh
ADMIN_DATABASE_URL=postgres://<superuser>:<password>@localhost:5432/postgres scripts/backup/verify-restore.sh ./backups
```
