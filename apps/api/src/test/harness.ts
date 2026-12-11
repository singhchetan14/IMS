import { randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { expandSizeGrid, type SessionUser } from '@ims/shared';
import { Client } from 'pg';
import request from 'supertest';
import { createApp } from '../bootstrap';
import { loadEnv } from '../config/env';
import { ADMIN_URL, APP_PASSWORD, TEST_DB, urlFor } from './config';

export async function startApp(
  overrides: Record<string, string | undefined> = {},
): Promise<INestApplication> {
  const env = loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: urlFor(ADMIN_URL, TEST_DB, 'ims_app', APP_PASSWORD),
    // A fresh random secret per run; nothing secret is stored in the repo.
    JWT_SECRET: randomBytes(32).toString('hex'),
    MFA_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    CORS_ORIGINS: 'http://localhost:5173',
    ...overrides,
  });
  const app = await createApp(env);
  await app.init();
  return app;
}

/** A signed-in browser-like agent: keeps cookies and sends the anti-forgery header. */
export interface Shop {
  agent: ReturnType<typeof request.agent>;
  user: SessionUser;
  locationId: string;
  slug: string;
  password: string;
}

let counter = 0;
export function uniqueSlug(prefix = 'shop'): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter}`;
}

export async function signUpShop(app: INestApplication, name = 'Sole Mates'): Promise<Shop> {
  const agent = request.agent(app.getHttpServer());
  const slug = uniqueSlug();
  const password = 'correct horse battery staple';
  const res = await agent
    .post('/v1/onboarding/signup')
    .set('X-Requested-With', 'ims')
    .send({
      businessName: name,
      tenantSlug: slug,
      ownerName: 'Owner',
      email: 'owner@example.com',
      password,
    })
    .expect(201);
  return { agent, user: res.body.user, locationId: res.body.location.id, slug, password };
}

export function post(shop: Shop, path: string) {
  return shop.agent.post(path).set('X-Requested-With', 'ims');
}

export async function createShoe(shop: Shop, code = 'RUN100') {
  const res = await post(shop, '/v1/catalog/styles')
    .send({
      code,
      name: 'Runner 100',
      brand: 'Stride',
      category: 'Running',
      priceMinor: 799_900,
      variants: expandSizeGrid({ styleCode: code, colors: ['Black'], sizes: ['9', '9.5', '10'] }),
    })
    .expect(201);
  return res.body.style as { id: string; variants: { id: string; sku: string }[] };
}

let keyCounter = 0;
export function idemKey(): string {
  keyCounter += 1;
  return `test-key-${Date.now()}-${keyCounter}-${Math.random().toString(36).slice(2)}`;
}

export function move(
  shop: Shop,
  body: { variantId: string; locationId?: string; quantity: number; reason: string },
  key = idemKey(),
) {
  return post(shop, '/v1/inventory/movements')
    .set('Idempotency-Key', key)
    .send({ locationId: shop.locationId, ...body });
}

/** Superuser connection for tests that simulate an attacker with database access. */
export async function withAdmin<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: urlFor(ADMIN_URL, TEST_DB) });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function withAppRole<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({
    connectionString: urlFor(ADMIN_URL, TEST_DB, 'ims_app', APP_PASSWORD),
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}
