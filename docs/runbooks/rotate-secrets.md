# Runbook: rotate secrets and keep the audit log anchored (self-hosted)

For the person who looks after the shop's server. Every secret lives in `.env` next to
`docker-compose.yml`. Keep a copy of `.env` in a password manager, never in the repository.

Generate a new random value with:

```sh
openssl rand -hex 32        # JWT_SECRET, AUDIT_ANCHOR_KEY
openssl rand -base64 32     # MFA_ENCRYPTION_KEY (exactly 32 bytes, base64)
```

Rotate a secret when someone who knew it leaves, when it may have been copied (a lost laptop
or a leaked backup of `.env`), and otherwise once a year.

## 1. Sign-in token key (`JWT_SECRET`)

Access tokens carry a key id (`kid`), so you can rotate without signing anyone out.

1. Move the current value to `JWT_PREVIOUS_SECRETS` and put a new value in `JWT_SECRET`:

   ```sh
   JWT_SECRET=<new value>
   JWT_PREVIOUS_SECRETS=<old value>
   ```

2. Restart the API: `docker compose up -d api`. New tokens are signed with the new key, and
   tokens signed with the old key keep working.
3. After at least `ACCESS_TOKEN_TTL_SECONDS` (10 minutes by default), empty
   `JWT_PREVIOUS_SECRETS` and restart the API again. Tokens signed with the old key now stop
   working; browsers renew them silently with their refresh cookie, so nobody notices.

If the old key may have leaked, skip the waiting: set the new `JWT_SECRET`, leave
`JWT_PREVIOUS_SECRETS` empty and restart. Everyone's access token is refused at once, and the
next request renews it through the refresh cookie (refresh tokens are not JWTs and stay valid).
To end every session as well, use "Sign out everywhere" for each user on the Staff page.

## 2. Two-factor key (`MFA_ENCRYPTION_KEY`)

Two-factor secrets are encrypted with this key. Changing it without re-encrypting locks every
two-factor user out (they would need a recovery code), so re-encrypt in one step:

```sh
docker compose stop api
docker compose run --rm \
  -e MIGRATION_DATABASE_URL="postgres://$POSTGRES_USER:$POSTGRES_PASSWORD@db:5432/${POSTGRES_DB:-ims}" \
  -e OLD_MFA_ENCRYPTION_KEY='<current value>' \
  -e NEW_MFA_ENCRYPTION_KEY='<new value>' \
  api node dist/db/rotate-mfa-key.js
# then put the new value in .env as MFA_ENCRYPTION_KEY
docker compose up -d api
```

The script changes every secret or none: if the old key is wrong it stops and changes nothing.

## 3. Audit-log anchors (`AUDIT_ANCHOR_KEY`)

The audit log is a hash chain: changing or deleting an event breaks it, and **Audit → Verify**
reports where. Someone with full database access could still rewrite the whole chain so that
it looks consistent. Anchors catch that: every hour, each shop's latest audit position and hash
are signed with `AUDIT_ANCHOR_KEY` and appended to a file in the `audit-anchors` volume
(`/var/lib/ims/audit-anchors/audit-anchors-YYYY-MM-DD.jsonl`). Verification then checks that the
chain still contains every anchored hash.

**Turn it on:** set `AUDIT_ANCHOR_KEY` in `.env` and restart the API. Without it the API logs a
warning at start-up and Verify shows anchors as "off".

**Keep the anchors away from the database.** Anchors only help if whoever can change the
database cannot also change the anchors and the key. In order of strength:

- Point the volume at write-once storage: an S3 bucket with Object Lock (on AWS, mounted with
  mountpoint-s3) or a MinIO bucket with retention, so files cannot be changed or deleted.
- Copy `audit-anchors` off the server with your backups (USB drive, NAS, cloud storage), at
  least daily.
- Keep `AUDIT_ANCHOR_KEY` in the password manager, not only on the server.

**Write anchors now** (before a backup, or after an upgrade):
`docker compose exec api node dist/modules/audit/anchor-cli.js`.

**Rotate the key:** put the old value in `AUDIT_ANCHOR_PREVIOUS_KEYS` (comma separated), the new
value in `AUDIT_ANCHOR_KEY`, and restart. Old anchors keep verifying; new ones use the new key.
Keep old keys listed for as long as you keep their anchor files.

**What Verify can report:**

| Anchors  | Meaning                                                                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| off      | `AUDIT_ANCHOR_KEY` is not set                                                                                                                      |
| none     | No anchor yet for this shop (it is written within the hour)                                                                                        |
| ok       | The log contains every anchored hash                                                                                                               |
| mismatch | The log no longer contains an anchored hash: it was rewritten or cut short. Treat it as a security incident unless you have just restored a backup |
| invalid  | An anchor line's signature is wrong: the anchor files were edited                                                                                  |

**After restoring a backup** (see [restore.md](restore.md)), anchors written after the backup was
taken describe events the restore removed, so Verify reports "mismatch". Record the backup's
time, and those anchors are set aside (Verify shows how many as `superseded`) and anchoring
resumes:

```sh
docker compose exec api node dist/modules/audit/anchor-cli.js --restored-from 2026-12-10T18:00:00Z
```

The time is in the backup's file name (`ims-20261210T180000Z.dump` → `2026-12-10T18:00:00Z`).

## 4. Database passwords

`APP_DATABASE_PASSWORD`: set a new value in `.env` and run `docker compose up -d migrate api`;
the migrate step sets the new password before the API starts. `POSTGRES_PASSWORD` only works
when the database is first created: change it inside Postgres
(`ALTER ROLE ims_owner PASSWORD '...'`), then in `.env`.
