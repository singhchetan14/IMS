import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_EMAIL, DEMO_SLUG, DEMO_STYLES, seedDemo } from '../db/seed';
import { startApp } from './harness';

describe('demo seed', () => {
  let app: INestApplication;
  const password = 'demo shop pass phrase';

  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('creates the demo shop through the real services, and is safe to run twice', async () => {
    const first = await seedDemo(app, password);
    expect(first.created).toBe(true);
    expect(first.styles).toBe(DEMO_STYLES.length);
    expect(first.variants).toBeGreaterThan(100);

    const second = await seedDemo(app, password);
    expect(second).toMatchObject({ created: false, tenantId: first.tenantId });

    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/v1/auth/login')
      .send({ tenantSlug: DEMO_SLUG, email: DEMO_EMAIL, password })
      .expect(200);
    const styles = await agent.get('/v1/catalog/styles?limit=200').expect(200);
    expect(styles.body.items).toHaveLength(DEMO_STYLES.length);
    expect(styles.body.items[0].currency).toBe('NPR');

    const locations = await agent.get('/v1/inventory/locations').expect(200);
    expect(locations.body.items.map((l: { code: string }) => l.code)).toEqual(['MAIN', 'WH']);

    // Ledger and audit log are consistent after seeding.
    expect((await agent.get('/v1/inventory/reconcile').expect(200)).body.ok).toBe(true);
    expect((await agent.get('/v1/audit/verify').expect(200)).body.valid).toBe(true);
  });
});
