/**
 * Re-encrypts every stored two-factor (TOTP) secret from one MFA_ENCRYPTION_KEY to another,
 * in one transaction: either every secret moves to the new key or nothing changes.
 * Runs as the database superuser (the migration role), because it must see every shop's rows.
 *
 *   MIGRATION_DATABASE_URL=postgres://owner:...@host/db \
 *   OLD_MFA_ENCRYPTION_KEY=... NEW_MFA_ENCRYPTION_KEY=... node dist/db/rotate-mfa-key.js
 *
 * Stop the API first (or deploy the new key right after), so no secret is written with the old
 * key in between. See docs/runbooks/rotate-secrets.md.
 */
import { Client } from 'pg';
import { SecretBox } from '../modules/identity/secret-box';

interface Row {
  tenant_id: string;
  user_id: string;
  totp_secret_enc: string | null;
  totp_pending_enc: string | null;
}

/** `tenantIds` limits the rotation to some shops (tests share one database); default all. */
export async function rotateMfaKey(
  url: string,
  oldKey: string,
  newKey: string,
  tenantIds?: string[],
): Promise<number> {
  const from = new SecretBox(oldKey);
  const to = new SecretBox(newKey);
  const client = new Client({ connectionString: url, application_name: 'ims-rotate-mfa-key' });
  await client.connect();
  try {
    await client.query('begin');
    const { rows } = await client.query<Row>(
      `select tenant_id, user_id, totp_secret_enc, totp_pending_enc
         from identity.user_security
        where (totp_secret_enc is not null or totp_pending_enc is not null)
          and ($1::uuid[] is null or tenant_id = any($1::uuid[]))
          for update`,
      [tenantIds ?? null],
    );
    for (const r of rows) {
      const aad = `${r.tenant_id}:${r.user_id}`;
      const reseal = (v: string | null) => (v === null ? null : to.seal(from.open(v, aad), aad));
      await client.query(
        `update identity.user_security set totp_secret_enc = $3, totp_pending_enc = $4
          where tenant_id = $1 and user_id = $2`,
        [r.tenant_id, r.user_id, reseal(r.totp_secret_enc), reseal(r.totp_pending_enc)],
      );
    }
    await client.query('commit');
    return rows.length;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  const url = process.env.MIGRATION_DATABASE_URL;
  const oldKey = process.env.OLD_MFA_ENCRYPTION_KEY;
  const newKey = process.env.NEW_MFA_ENCRYPTION_KEY;
  if (!url || !oldKey || !newKey) {
    console.error(
      'MIGRATION_DATABASE_URL, OLD_MFA_ENCRYPTION_KEY and NEW_MFA_ENCRYPTION_KEY are required',
    );
    process.exit(1);
  }
  rotateMfaKey(url, oldKey, newKey)
    .then((n) => process.stdout.write(`Re-encrypted two-factor secrets for ${n} user(s).\n`))
    .catch((err: unknown) => {
      console.error('Nothing was changed:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
