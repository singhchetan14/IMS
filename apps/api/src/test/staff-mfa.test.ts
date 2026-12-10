import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { base32Decode, totp } from '../modules/identity/totp';
import { post, type Shop, signUpShop, startApp, withAdmin } from './harness';

type Agent = ReturnType<typeof request.agent>;
const STEP_MS = 30_000;
const H = { 'X-Requested-With': 'ims' };

/** A code for the time step `offset` steps from now (the server accepts -1, 0 and +1). */
function codeAt(secret: string, offset = 0): string {
  return totp(base32Decode(secret), Date.now() + offset * STEP_MS);
}

function cookies(res: request.Response): string[] {
  return ([] as string[]).concat(res.headers['set-cookie'] ?? []);
}

async function enrol(shop: Shop, offset = 0): Promise<{ secret: string; recoveryCodes: string[] }> {
  const setup = await post(shop, '/v1/auth/mfa/totp/setup').expect(200);
  const secret = setup.body.secret as string;
  const confirm = await post(shop, '/v1/auth/mfa/totp/confirm')
    .send({ code: codeAt(secret, offset) })
    .expect(200);
  return { secret, recoveryCodes: confirm.body.recoveryCodes };
}

async function passwordStep(app: INestApplication, shop: Shop, email = 'owner@example.com') {
  const agent = request.agent(app.getHttpServer());
  const res = await agent
    .post('/v1/auth/login')
    .set(H)
    .send({ tenantSlug: shop.slug, email, password: shop.password })
    .expect(200);
  return { agent, res };
}

function verify(agent: Agent, body: Record<string, string>) {
  return agent.post('/v1/auth/mfa/verify').set(H).send(body);
}

async function addStaff(shop: Shop, email: string, roles: string[]) {
  const password = `${email} long password`;
  const res = await post(shop, '/v1/users')
    .send({
      name: email.split('@')[0],
      email,
      password,
      roles,
      // Store-only roles must be assigned to at least one outlet (#27).
      ...(roles.every((r) => r === 'cashier' || r === 'store_manager')
        ? { locationIds: [shop.locationId] }
        : {}),
    })
    .expect(201);
  return { id: res.body.user.id as string, email, password };
}

async function signIn(app: INestApplication, slug: string, email: string, password: string) {
  const agent = request.agent(app.getHttpServer());
  await agent.post('/v1/auth/login').set(H).send({ tenantSlug: slug, email, password }).expect(200);
  return agent;
}

describe('two-factor sign-in (TOTP)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('enrols, then asks for a code at sign-in and refuses a replayed code', async () => {
    const shop = await signUpShop(app);
    const me0 = await shop.agent.get('/v1/auth/me').expect(200);
    expect(me0.body.mfa).toEqual({ enabled: false, enrolmentRequired: true, enforced: false });

    const setup = await post(shop, '/v1/auth/mfa/totp/setup').expect(200);
    expect(setup.body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(setup.body.otpauthUri).toMatch(/^otpauth:\/\/totp\/.+\?secret=[A-Z2-7]+/);
    await post(shop, '/v1/auth/mfa/totp/confirm').send({ code: '000000' }).expect(400);
    const confirm = await post(shop, '/v1/auth/mfa/totp/confirm')
      .send({ code: codeAt(setup.body.secret) })
      .expect(200);
    expect(confirm.body.recoveryCodes).toHaveLength(10);
    expect(confirm.body.recoveryCodes[0]).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
    const me1 = await shop.agent.get('/v1/auth/me').expect(200);
    expect(me1.body.mfa).toMatchObject({ enabled: true, enrolmentRequired: false });
    await post(shop, '/v1/auth/mfa/totp/setup').expect(409);

    // Password step: no session yet, only the short-lived challenge cookie.
    const { agent, res } = await passwordStep(app, shop);
    expect(res.body).toEqual({ mfaRequired: true });
    const set = cookies(res);
    expect(set.some((c) => c.startsWith('ims_access='))).toBe(false);
    const mfaCookie = set.find((c) => c.startsWith('ims_mfa='));
    expect(mfaCookie).toMatch(/HttpOnly/i);
    expect(mfaCookie).toMatch(/SameSite=Strict/i);
    expect(mfaCookie).toMatch(/Max-Age=300/);
    await agent.get('/v1/auth/me').expect(401);

    const code = codeAt(setup.body.secret, 1);
    const ok = await verify(agent, { code }).expect(200);
    expect(ok.body.user.email).toBe('owner@example.com');
    await agent.get('/v1/auth/me').expect(200);

    // The same code again, on a fresh sign-in, is refused.
    const second = await passwordStep(app, shop);
    await verify(second.agent, { code }).expect(401);
  });

  it('needs the challenge cookie', async () => {
    await request(app.getHttpServer())
      .post('/v1/auth/mfa/verify')
      .set(H)
      .send({ code: '123456' })
      .expect(401);
  });

  it('counts wrong codes toward the account lockout', async () => {
    const shop = await signUpShop(app);
    const { secret } = await enrol(shop, -1);
    const { agent } = await passwordStep(app, shop);
    for (let i = 0; i < 10; i++) {
      await verify(agent, { code: String(100000 + i) }).expect(401);
    }
    // Locked: even the right code no longer works, nor does the password step.
    await verify(agent, { code: codeAt(secret) }).expect(401);
    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .set(H)
      .send({ tenantSlug: shop.slug, email: 'owner@example.com', password: shop.password })
      .expect(401);
    const events = await withAdmin((c) =>
      c.query(
        `select action from audit.events where tenant_id = $1 and action like 'auth.%' order by created_at`,
        [shop.user.tenantId],
      ),
    );
    const actions = events.rows.map((r) => r.action as string);
    expect(actions.filter((a) => a === 'auth.mfa_failed')).toHaveLength(9);
    expect(actions).toContain('auth.account_locked');
    expect(actions).toContain('auth.mfa_enabled');
  });

  it('accepts a recovery code once', async () => {
    const shop = await signUpShop(app);
    const { recoveryCodes } = await enrol(shop);
    const first = await passwordStep(app, shop);
    await verify(first.agent, { recoveryCode: recoveryCodes[3]!.toLowerCase() }).expect(200);
    await first.agent.get('/v1/auth/me').expect(200);
    const again = await passwordStep(app, shop);
    await verify(again.agent, { recoveryCode: recoveryCodes[3]! }).expect(401);
    await verify(again.agent, { recoveryCode: recoveryCodes[4]!.replace('-', '') }).expect(200);
  });

  it('keeps the secret encrypted and recovery codes hashed', async () => {
    const shop = await signUpShop(app);
    const { secret, recoveryCodes } = await enrol(shop);
    const rows = await withAdmin(async (c) => {
      const sec = await c.query(
        'select totp_secret_enc from identity.user_security where user_id = $1',
        [shop.user.id],
      );
      const codes = await c.query(
        'select code_hash from identity.mfa_recovery_codes where user_id = $1',
        [shop.user.id],
      );
      return { sec: sec.rows[0].totp_secret_enc as string, codes: codes.rows };
    });
    expect(rows.sec).toMatch(/^v1\./);
    expect(rows.sec).not.toContain(secret);
    expect(rows.codes).toHaveLength(10);
    const dump = JSON.stringify(rows.codes);
    for (const code of recoveryCodes) expect(dump).not.toContain(code.replace('-', ''));
  });

  it('turns two-factor off only with a current code', async () => {
    const shop = await signUpShop(app);
    const { secret } = await enrol(shop, -1);
    await post(shop, '/v1/auth/mfa/disable').send({ code: '000000' }).expect(400);
    await post(shop, '/v1/auth/mfa/disable')
      .send({ code: codeAt(secret) })
      .expect(204);
    const { res } = await passwordStep(app, shop);
    expect(res.body.user.email).toBe('owner@example.com');
    await post(shop, '/v1/auth/mfa/disable').send({ code: '123456' }).expect(409);
  });
});

describe('two-factor enforcement and configuration', () => {
  it('blocks owners without two-factor when MFA_ENFORCEMENT=enforce, except set-up', async () => {
    const app = await startApp({ MFA_ENFORCEMENT: 'enforce' });
    try {
      const shop = await signUpShop(app);
      const blocked = await shop.agent.get('/v1/catalog/styles').expect(403);
      expect(blocked.body.error.code).toBe('MFA_ENROLMENT_REQUIRED');
      const me = await shop.agent.get('/v1/auth/me').expect(200);
      expect(me.body.mfa).toEqual({ enabled: false, enrolmentRequired: true, enforced: true });
      await enrol(shop);
      await shop.agent.get('/v1/catalog/styles').expect(200);

      // A cashier is not asked to enrol.
      const cashier = await addStaff(shop, 'till@example.com', ['cashier']);
      const till = await signIn(app, shop.slug, cashier.email, cashier.password);
      await till.get('/v1/catalog/styles').expect(200);
    } finally {
      await app.close();
    }
  });

  it('fails set-up clearly when MFA_ENCRYPTION_KEY is missing', async () => {
    const app = await startApp({ MFA_ENCRYPTION_KEY: undefined, MFA_ENFORCEMENT: 'off' });
    try {
      const shop = await signUpShop(app);
      const res = await post(shop, '/v1/auth/mfa/totp/setup').expect(503);
      expect(res.body.error.message).toMatch(/MFA_ENCRYPTION_KEY/);
      const me = await shop.agent.get('/v1/auth/me').expect(200);
      expect(me.body.mfa.enrolmentRequired).toBe(false);
    } finally {
      await app.close();
    }
  });
});

describe('staff lifecycle', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('lists staff with status and two-factor state', async () => {
    const shop = await signUpShop(app);
    await addStaff(shop, 'buyer@example.com', ['buyer']);
    const res = await shop.agent.get('/v1/users').expect(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0]).toMatchObject({ active: true, mfaEnabled: false });
  });

  it('edits name and roles, audits it, and signs the person out', async () => {
    const shop = await signUpShop(app);
    const staff = await addStaff(shop, 'clerk@example.com', ['cashier']);
    const clerk = await signIn(app, shop.slug, staff.email, staff.password);
    const res = await shop.agent
      .patch(`/v1/users/${staff.id}`)
      .set(H)
      .send({ name: 'Senior clerk', roles: ['cashier', 'buyer'] })
      .expect(200);
    expect(res.body.user).toMatchObject({ name: 'Senior clerk', roles: ['buyer', 'cashier'] });
    await clerk.get('/v1/auth/me').expect(401);
    const audit = await withAdmin((c) =>
      c.query(
        `select before, after from audit.events where tenant_id = $1 and action = 'user.updated'`,
        [shop.user.tenantId],
      ),
    );
    expect(audit.rows[0].before).toMatchObject({ roles: ['cashier'] });
    expect(audit.rows[0].after).toMatchObject({ roles: ['buyer', 'cashier'] });
    await shop.agent.patch(`/v1/users/${staff.id}`).set(H).send({}).expect(400);
  });

  it('enforces the owner rules', async () => {
    const shop = await signUpShop(app);
    // Nobody changes their own roles.
    await shop.agent
      .patch(`/v1/users/${shop.user.id}`)
      .set(H)
      .send({ roles: ['admin'] })
      .expect(403);
    await post(shop, `/v1/users/${shop.user.id}/deactivate`).expect(403);

    // An admin can manage staff but cannot grant, remove or deactivate an owner.
    const admin = await addStaff(shop, 'admin@example.com', ['admin']);
    const adminAgent = await signIn(app, shop.slug, admin.email, admin.password);
    const cashier = await addStaff(shop, 'c2@example.com', ['cashier']);
    await adminAgent
      .patch(`/v1/users/${cashier.id}`)
      .set(H)
      .send({ roles: ['owner'] })
      .expect(403);
    await adminAgent
      .patch(`/v1/users/${shop.user.id}`)
      .set(H)
      .send({ roles: ['admin'] })
      .expect(403);
    await adminAgent.post(`/v1/users/${shop.user.id}/deactivate`).set(H).expect(403);
    await adminAgent.post(`/v1/users/${cashier.id}/deactivate`).set(H).expect(200);
  });

  it('always keeps one active owner, even when two owners remove each other at once', async () => {
    const shop = await signUpShop(app);
    const second = await addStaff(shop, 'owner2@example.com', ['owner']);
    const other = await signIn(app, shop.slug, second.email, second.password);
    const results = await Promise.all([
      post(shop, `/v1/users/${second.id}/deactivate`),
      other.post(`/v1/users/${shop.user.id}/deactivate`).set(H),
    ]);
    const statuses = results.map((r) => r.status).sort((x, y) => x - y);
    expect(statuses[0]).toBe(200);
    expect([401, 409]).toContain(statuses[1]);
    const owners = await withAdmin((c) =>
      c.query(
        `select count(*)::int as n from identity.users where tenant_id = $1 and active and 'owner' = any(roles)`,
        [shop.user.tenantId],
      ),
    );
    expect(owners.rows[0].n).toBe(1);
  });

  it('refuses to demote the last owner', async () => {
    const shop = await signUpShop(app);
    const second = await addStaff(shop, 'owner2@example.com', ['owner']);
    const other = await signIn(app, shop.slug, second.email, second.password);
    // The second owner demotes the first: fine, one owner remains...
    await other
      .patch(`/v1/users/${shop.user.id}`)
      .set(H)
      .send({ roles: ['admin'] })
      .expect(200);
    // ...and the remaining owner cannot be demoted by anyone left.
    const relogged = await signIn(app, shop.slug, 'owner@example.com', shop.password);
    await relogged
      .patch(`/v1/users/${second.id}`)
      .set(H)
      .send({ roles: ['admin'] })
      .expect(403);
  });

  it('deactivation blocks sign-in and ends every session; reactivation lets them back', async () => {
    const shop = await signUpShop(app);
    const staff = await addStaff(shop, 'leaver@example.com', ['cashier']);
    const leaver = await signIn(app, shop.slug, staff.email, staff.password);
    await leaver.get('/v1/auth/me').expect(200);

    const res = await post(shop, `/v1/users/${staff.id}/deactivate`).expect(200);
    expect(res.body.user.active).toBe(false);
    await leaver.get('/v1/auth/me').expect(401);
    await leaver.post('/v1/auth/refresh').set(H).expect(401);
    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .set(H)
      .send({ tenantSlug: shop.slug, email: staff.email, password: staff.password })
      .expect(401);

    await post(shop, `/v1/users/${staff.id}/reactivate`).expect(200);
    await signIn(app, shop.slug, staff.email, staff.password);
  });

  it('signs a staff member out everywhere', async () => {
    const shop = await signUpShop(app);
    const staff = await addStaff(shop, 'phone@example.com', ['cashier']);
    const a = await signIn(app, shop.slug, staff.email, staff.password);
    const b = await signIn(app, shop.slug, staff.email, staff.password);
    await post(shop, `/v1/users/${staff.id}/sessions/revoke`).expect(204);
    for (const agent of [a, b]) {
      await agent.get('/v1/auth/me').expect(401);
      await agent.post('/v1/auth/refresh').set(H).expect(401);
    }
    // A fresh sign-in works and is not affected by the old revocation.
    const c = await signIn(app, shop.slug, staff.email, staff.password);
    await c.get('/v1/auth/me').expect(200);
  });

  it('cannot reach staff of another shop', async () => {
    const a = await signUpShop(app, 'Shop A');
    const b = await signUpShop(app, 'Shop B');
    const staff = await addStaff(a, 'a-staff@example.com', ['cashier']);
    await b.agent.patch(`/v1/users/${staff.id}`).set(H).send({ name: 'Hijacked' }).expect(404);
    await post(b, `/v1/users/${staff.id}/deactivate`).expect(404);
    await post(b, `/v1/users/${staff.id}/sessions/revoke`).expect(404);
    await post(b, `/v1/users/${a.user.id}/reactivate`).expect(404);
    const list = await a.agent.get('/v1/users').expect(200);
    expect(list.body.items.map((u: { name: string }) => u.name)).not.toContain('Hijacked');
  });

  it('only users with users:manage change staff', async () => {
    const shop = await signUpShop(app);
    const staff = await addStaff(shop, 'till2@example.com', ['cashier']);
    const till = await signIn(app, shop.slug, staff.email, staff.password);
    await till.post(`/v1/users/${shop.user.id}/sessions/revoke`).set(H).expect(403);
    await till
      .patch(`/v1/users/${staff.id}`)
      .set(H)
      .send({ roles: ['owner'] })
      .expect(403);
  });
});

describe('changing your own password', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('needs the current password and signs out other devices', async () => {
    const shop = await signUpShop(app);
    const otherDevice = await signIn(app, shop.slug, 'owner@example.com', shop.password);
    const wrong = await post(shop, '/v1/auth/password')
      .send({ currentPassword: 'not it', newPassword: 'a brand new passphrase' })
      .expect(400);
    expect(wrong.body.error.code).toBe('VALIDATION_FAILED');
    await post(shop, '/v1/auth/password')
      .send({ currentPassword: shop.password, newPassword: 'a brand new passphrase' })
      .expect(200);
    await shop.agent.get('/v1/auth/me').expect(200);
    await otherDevice.get('/v1/auth/me').expect(401);
    await signIn(app, shop.slug, 'owner@example.com', 'a brand new passphrase');
    await request(app.getHttpServer())
      .post('/v1/auth/login')
      .set(H)
      .send({ tenantSlug: shop.slug, email: 'owner@example.com', password: shop.password })
      .expect(401);
  });
});
