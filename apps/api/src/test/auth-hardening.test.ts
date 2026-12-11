import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rotateMfaKey } from '../db/rotate-mfa-key';
import { SecretBox } from '../modules/identity/secret-box';
import { MailService } from '../modules/mail';
import { ADMIN_URL, TEST_DB, urlFor } from './config';
import { keyId } from '../modules/identity/token.service';
import { signUpShop, startApp, uniqueSlug, withAdmin } from './harness';

function decodeHeader(jwt: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(jwt.split('.')[0]!, 'base64url').toString('utf8'));
}

function accessCookie(res: request.Response): string {
  const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const c = cookies.find((v) => v.startsWith('ims_access='));
  if (!c) throw new Error('no access cookie');
  return c.split(';')[0]!.slice('ims_access='.length);
}

describe('signing-key rotation (SEC-11)', () => {
  const oldSecret = randomBytes(32).toString('hex');
  const newSecret = randomBytes(32).toString('hex');
  const apps: INestApplication[] = [];
  afterAll(async () => {
    await Promise.all(apps.map((a) => a.close()));
  });

  it('keeps sessions signed with the previous key valid, and drops them once it is removed', async () => {
    const before = await startApp({ JWT_SECRET: oldSecret });
    apps.push(before);
    const shop = await signUpShop(before);
    const me = await shop.agent.get('/v1/auth/me').expect(200);
    expect(me.body.user.id).toBe(shop.user.id);

    // Grab the access token the old deployment issued.
    const login = await request(before.getHttpServer())
      .post('/v1/auth/login')
      .set('X-Requested-With', 'ims')
      .send({ tenantSlug: shop.slug, email: 'owner@example.com', password: shop.password })
      .expect(200);
    const oldToken = accessCookie(login);
    expect(decodeHeader(oldToken)).toMatchObject({ alg: 'HS256', kid: keyId(oldSecret) });

    // Rotate: new key signs, old key still verifies.
    const rotated = await startApp({ JWT_SECRET: newSecret, JWT_PREVIOUS_SECRETS: oldSecret });
    apps.push(rotated);
    await request(rotated.getHttpServer())
      .get('/v1/auth/me')
      .set('Cookie', `ims_access=${oldToken}`)
      .expect(200);
    const relogin = await request(rotated.getHttpServer())
      .post('/v1/auth/login')
      .set('X-Requested-With', 'ims')
      .send({ tenantSlug: shop.slug, email: 'owner@example.com', password: shop.password })
      .expect(200);
    expect(decodeHeader(accessCookie(relogin)).kid).toBe(keyId(newSecret));

    // Rotation finished: the old key is gone, so its tokens stop working.
    const after = await startApp({ JWT_SECRET: newSecret });
    apps.push(after);
    await request(after.getHttpServer())
      .get('/v1/auth/me')
      .set('Cookie', `ims_access=${oldToken}`)
      .expect(401);
    await request(after.getHttpServer())
      .get('/v1/auth/me')
      .set('Cookie', `ims_access=${accessCookie(relogin)}`)
      .expect(200);
  });

  it('never reveals the secret in the key id', () => {
    expect(keyId(oldSecret)).not.toContain(oldSecret.slice(0, 8));
    expect(keyId(oldSecret)).toHaveLength(16);
    expect(keyId(oldSecret)).not.toBe(keyId(newSecret));
  });
});

describe('email verification (EMAIL_VERIFICATION=on)', () => {
  let app: INestApplication;
  let mail: MailService;
  const password = 'correct horse battery staple';

  beforeAll(async () => {
    app = await startApp({ EMAIL_VERIFICATION: 'on', APP_BASE_URL: 'https://ims.example.np' });
    mail = app.get(MailService);
  });
  afterAll(async () => {
    await app.close();
  });

  function http() {
    return request(app.getHttpServer());
  }
  function login(slug: string, email = 'owner@example.com') {
    return http()
      .post('/v1/auth/login')
      .set('X-Requested-With', 'ims')
      .send({ tenantSlug: slug, email, password });
  }
  function tokenFrom(text: string): string {
    const url = new URL(/https:\/\/\S+/.exec(text)![0]);
    expect(url.origin + url.pathname).toBe('https://ims.example.np/verify-email');
    return url.searchParams.get('token')!;
  }

  async function signUp(slug: string) {
    const res = await http()
      .post('/v1/onboarding/signup')
      .set('X-Requested-With', 'ims')
      .send({
        businessName: 'Verified Shoes',
        tenantSlug: slug,
        ownerName: 'Owner',
        email: 'owner@example.com',
        password,
      })
      .expect(201);
    return res;
  }

  it('signs nobody in until the emailed link is opened, and the link works once', async () => {
    const slug = uniqueSlug('verify');
    const sent = mail.testOutbox.length;
    const res = await signUp(slug);
    expect(res.body).toEqual({
      verificationRequired: true,
      email: 'owner@example.com',
      tenantSlug: slug,
    });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(mail.testOutbox).toHaveLength(sent + 1);
    const message = mail.testOutbox.at(-1)!;
    expect(message.to).toBe('owner@example.com');
    const token = tokenFrom(message.text);

    // Right password, unverified address: a clear, specific answer (and no session).
    const blocked = await login(slug).expect(403);
    expect(blocked.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    // Wrong password: the usual answer, so nothing is revealed about the account.
    await http()
      .post('/v1/auth/login')
      .set('X-Requested-With', 'ims')
      .send({ tenantSlug: slug, email: 'owner@example.com', password: 'wrong wrong wrong' })
      .expect(401);

    const verified = await http()
      .post('/v1/auth/email/verify')
      .set('X-Requested-With', 'ims')
      .send({ token })
      .expect(200);
    expect(verified.body).toEqual({ verified: true, tenantSlug: slug });
    await login(slug).expect(200);

    const reused = await http()
      .post('/v1/auth/email/verify')
      .set('X-Requested-With', 'ims')
      .send({ token })
      .expect(400);
    expect(reused.body.error.code).toBe('INVALID_TOKEN');
  });

  it('stores only a hash of the link, which expires after 24 hours', async () => {
    const slug = uniqueSlug('verify');
    await signUp(slug);
    const token = tokenFrom(mail.testOutbox.at(-1)!.text);
    const secret = token.split('.')[1]!;
    const rows = await withAdmin(
      async (c) =>
        (
          await c.query<{ token_hash: string; hours: number }>(
            `select t.token_hash, extract(epoch from t.expires_at - t.created_at) / 3600 as hours
             from identity.email_verification_tokens t
             join identity.tenants n on n.id = t.tenant_id where n.slug = $1`,
            [slug],
          )
        ).rows,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.token_hash).not.toContain(secret);
    expect(Math.round(Number(rows[0]!.hours))).toBe(24);

    await withAdmin((c) =>
      c.query(
        `update identity.email_verification_tokens set created_at = now() - interval '2 days',
                expires_at = now() - interval '1 day'
          where tenant_id = (select id from identity.tenants where slug = $1)`,
        [slug],
      ),
    );
    await http()
      .post('/v1/auth/email/verify')
      .set('X-Requested-With', 'ims')
      .send({ token })
      .expect(400);
  });

  it('resends a link without revealing whether the account exists', async () => {
    const slug = uniqueSlug('verify');
    await signUp(slug);
    const count = mail.testOutbox.length;
    // Within a minute of the last link: accepted, but nothing new is sent.
    await http()
      .post('/v1/auth/email/resend')
      .set('X-Requested-With', 'ims')
      .send({ tenantSlug: slug, email: 'owner@example.com' })
      .expect(202);
    expect(mail.testOutbox).toHaveLength(count);
    await withAdmin((c) =>
      c.query(
        `update identity.email_verification_tokens set created_at = now() - interval '2 minutes'
          where tenant_id = (select id from identity.tenants where slug = $1)`,
        [slug],
      ),
    );
    await http()
      .post('/v1/auth/email/resend')
      .set('X-Requested-With', 'ims')
      .send({ tenantSlug: slug, email: 'owner@example.com' })
      .expect(202);
    expect(mail.testOutbox).toHaveLength(count + 1);
    // Unknown accounts get the same answer and no email.
    for (const body of [
      { tenantSlug: slug, email: 'nobody@example.com' },
      { tenantSlug: 'no-such-shop', email: 'owner@example.com' },
    ]) {
      const res = await http()
        .post('/v1/auth/email/resend')
        .set('X-Requested-With', 'ims')
        .send(body)
        .expect(202);
      expect(res.body).toEqual({ accepted: true });
    }
    expect(mail.testOutbox).toHaveLength(count + 1);
  });

  it('treats staff added by an owner as verified', async () => {
    const slug = uniqueSlug('verify');
    await signUp(slug);
    await http()
      .post('/v1/auth/email/verify')
      .set('X-Requested-With', 'ims')
      .send({ token: tokenFrom(mail.testOutbox.at(-1)!.text) })
      .expect(200);
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/v1/auth/login')
      .set('X-Requested-With', 'ims')
      .send({ tenantSlug: slug, email: 'owner@example.com', password })
      .expect(200);
    await agent
      .post('/v1/users')
      .set('X-Requested-With', 'ims')
      .send({
        name: 'Cashier',
        email: 'cashier@example.com',
        password: 'another long passphrase here',
        roles: ['admin'],
      })
      .expect(201);
    await http()
      .post('/v1/auth/login')
      .set('X-Requested-With', 'ims')
      .send({
        tenantSlug: slug,
        email: 'cashier@example.com',
        password: 'another long passphrase here',
      })
      .expect(200);
  });

  it('rejects malformed links', async () => {
    for (const token of ['x'.repeat(60), `not-a-uuid.${'a'.repeat(43)}`]) {
      const res = await http()
        .post('/v1/auth/email/verify')
        .set('X-Requested-With', 'ims')
        .send({ token })
        .expect(400);
      expect(res.body.error.code).toBe('INVALID_TOKEN');
    }
  });
});

describe('two-factor key rotation', () => {
  it('re-encrypts every stored secret, or nothing when the old key is wrong', async () => {
    const oldKey = randomBytes(32).toString('base64');
    const newKey = randomBytes(32).toString('base64');
    const app = await startApp({ MFA_ENCRYPTION_KEY: oldKey });
    try {
      const shop = await signUpShop(app);
      const aad = `${shop.user.tenantId}:${shop.user.id}`;
      const seed = randomBytes(20);
      await withAdmin((c) =>
        c.query(
          `insert into identity.user_security (tenant_id, user_id, totp_secret_enc)
           values ($1, $2, $3)
           on conflict (tenant_id, user_id) do update set totp_secret_enc = excluded.totp_secret_enc`,
          [shop.user.tenantId, shop.user.id, new SecretBox(oldKey).seal(seed, aad)],
        ),
      );
      const url = urlFor(ADMIN_URL, TEST_DB);
      const wrong = randomBytes(32).toString('base64');
      const only = [shop.user.tenantId];
      await expect(rotateMfaKey(url, wrong, newKey, only)).rejects.toThrow();
      expect(await rotateMfaKey(url, oldKey, newKey, only)).toBe(1);
      const stored = await withAdmin(
        async (c) =>
          (
            await c.query<{ enc: string }>(
              'select totp_secret_enc as enc from identity.user_security where user_id = $1',
              [shop.user.id],
            )
          ).rows[0]!.enc,
      );
      expect(new SecretBox(newKey).open(stored, aad).equals(seed)).toBe(true);
      expect(() => new SecretBox(oldKey).open(stored, aad)).toThrow();
    } finally {
      await app.close();
    }
  });
});
