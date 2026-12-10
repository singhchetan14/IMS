import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { post, signUpShop, startApp } from './harness';

describe('authentication', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('signs up a shop with an owner and a first store, using HttpOnly cookies', async () => {
    const shop = await signUpShop(app);
    expect(shop.user.roles).toEqual(['owner']);
    const me = await shop.agent.get('/v1/auth/me').expect(200);
    expect(me.body.user.email).toBe('owner@example.com');
  });

  it('sets strict HttpOnly cookies and never returns tokens in the body', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/onboarding/signup')
      .send({
        businessName: 'Cookie Shoes',
        tenantSlug: `cookie-${Date.now()}`,
        ownerName: 'C',
        email: 'c@example.com',
        password: 'a long enough password',
      })
      .expect(201);
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    expect(
      cookies.some(
        (c) => c.startsWith('ims_access=') && /HttpOnly/i.test(c) && /SameSite=Strict/i.test(c),
      ),
    ).toBe(true);
    expect(cookies.some((c) => c.startsWith('ims_refresh=') && /Path=\/v1\/auth/.test(c))).toBe(
      true,
    );
    expect(JSON.stringify(res.body)).not.toMatch(/eyJ/);
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it('rejects requests without a session', async () => {
    const res = await request(app.getHttpServer()).get('/v1/catalog/styles').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects a forged access token', async () => {
    await request(app.getHttpServer())
      .get('/v1/auth/me')
      .set('Authorization', 'Bearer eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.')
      .expect(401);
  });

  it('logs in with the right password and gives the same answer for wrong email or password', async () => {
    const shop = await signUpShop(app);
    const anon = request(app.getHttpServer());
    const wrongPassword = await anon
      .post('/v1/auth/login')
      .send({ tenantSlug: shop.slug, email: 'owner@example.com', password: 'nope' })
      .expect(401);
    const wrongEmail = await anon
      .post('/v1/auth/login')
      .send({ tenantSlug: shop.slug, email: 'nobody@example.com', password: 'nope' })
      .expect(401);
    expect(wrongPassword.body.error.message).toBe(wrongEmail.body.error.message);
    await anon
      .post('/v1/auth/login')
      .send({ tenantSlug: shop.slug, email: 'owner@example.com', password: shop.password })
      .expect(200);
  });

  it('requires the anti-forgery header on cookie-authenticated writes', async () => {
    const shop = await signUpShop(app);
    const res = await shop.agent
      .post('/v1/inventory/locations')
      .send({ code: 'WH', name: 'Warehouse', type: 'warehouse' });
    expect(res.status).toBe(403);
    await post(shop, '/v1/inventory/locations')
      .send({ code: 'WH', name: 'Warehouse', type: 'warehouse' })
      .expect(201);
  });

  it('rotates refresh tokens and revokes the session when an old one is reused', async () => {
    const shop = await signUpShop(app);
    await post(shop, '/v1/auth/refresh').expect(200);
    // Keep a copy of the current refresh token, as an attacker who stole it would.
    const stolen = shop.agent.jar.getCookie('ims_refresh', {
      path: '/v1/auth',
      domain: '127.0.0.1',
      secure: false,
      script: false,
    });
    expect(stolen?.value).toBeTruthy();
    await post(shop, '/v1/auth/refresh').expect(200);

    // Replaying the used token (an attacker's stolen copy) fails and kills the family...
    const replay = await request(app.getHttpServer())
      .post('/v1/auth/refresh')
      .set('X-Requested-With', 'ims')
      .set('Cookie', `ims_refresh=${stolen?.value ?? ''}`);
    expect(replay.status).toBe(401);
    // ...so the legitimate holder of the newest token is signed out too.
    await post(shop, '/v1/auth/refresh').expect(401);
  });

  it('locks the account after repeated wrong passwords', async () => {
    const shop = await signUpShop(app);
    const anon = request(app.getHttpServer());
    for (let i = 0; i < 10; i++) {
      await anon
        .post('/v1/auth/login')
        .send({ tenantSlug: shop.slug, email: 'owner@example.com', password: `wrong-${i}` });
    }
    await anon
      .post('/v1/auth/login')
      .send({ tenantSlug: shop.slug, email: 'owner@example.com', password: shop.password })
      .expect(401);
  });

  it('only lets roles with users:manage add staff, and only owners add owners', async () => {
    const shop = await signUpShop(app);
    const cashier = {
      name: 'Cashier',
      email: 'cash@example.com',
      password: 'cashier password 1',
      roles: ['cashier'],
      locationIds: [shop.locationId],
    };
    await post(shop, '/v1/users').send(cashier).expect(201);

    const anon = request.agent(app.getHttpServer());
    await anon
      .post('/v1/auth/login')
      .send({ tenantSlug: shop.slug, email: cashier.email, password: cashier.password })
      .expect(200);
    await anon
      .post('/v1/users')
      .set('X-Requested-With', 'ims')
      .send({ name: 'X', email: 'x@example.com', password: 'another password', roles: ['owner'] })
      .expect(403);
    await anon.post('/v1/catalog/styles').set('X-Requested-With', 'ims').send({}).expect(403);
  });
});
