import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { post, signUpShop, startApp, uniqueSlug } from './harness';

describe('password policy at sign-up and when adding staff', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('refuses sign-up with a common password and creates nothing', async () => {
    const slug = uniqueSlug('weak');
    const res = await request(app.getHttpServer())
      .post('/v1/onboarding/signup')
      .send({
        businessName: 'Weak Shoes',
        tenantSlug: slug,
        ownerName: 'W',
        email: 'w@example.com',
        password: 'unbelievable',
      })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details[0].path).toBe('password');
    // The slug is still free, so the transaction left nothing behind.
    await request(app.getHttpServer())
      .post('/v1/onboarding/signup')
      .send({
        businessName: 'Weak Shoes',
        tenantSlug: slug,
        ownerName: 'W',
        email: 'w@example.com',
        password: 'a much better pass phrase',
      })
      .expect(201);
  });

  it('refuses sign-up when the password is the shop ID', async () => {
    const slug = uniqueSlug('sameasslug');
    await request(app.getHttpServer())
      .post('/v1/onboarding/signup')
      .send({
        businessName: 'Same',
        tenantSlug: slug,
        ownerName: 'S',
        email: 's@example.com',
        password: slug,
      })
      .expect(400);
  });

  it('refuses a common password for a new staff member', async () => {
    const shop = await signUpShop(app);
    const res = await post(shop, '/v1/users')
      .send({
        name: 'Cashier',
        email: 'c@example.com',
        password: 'scandinavian',
        roles: ['cashier'],
        locationIds: [shop.locationId],
      })
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});
