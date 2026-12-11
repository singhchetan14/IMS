import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createShoe, move, signUpShop, startApp, withAdmin, type Shop } from './harness';

describe('audit log', () => {
  let app: INestApplication;
  let shop: Shop;

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app);
    const shoe = await createShoe(shop);
    await move(shop, { variantId: shoe.variants[0]!.id, quantity: 3, reason: 'receipt' }).expect(
      201,
    );
  });
  afterAll(async () => {
    await app.close();
  });

  it('records who did what, in order', async () => {
    const res = await shop.agent.get('/v1/audit/events').expect(200);
    const actions = res.body.items.map((e: { action: string }) => e.action);
    expect(actions).toEqual([
      'tenant.created',
      'inventory.location_created',
      'catalog.style_created',
      'inventory.stock_moved',
    ]);
    expect(res.body.items.map((e: { seq: number }) => e.seq)).toEqual([1, 2, 3, 4]);
    expect(res.body.items[3].actorId).toBe(shop.user.id);
  });

  it('verifies an untouched hash chain', async () => {
    const res = await shop.agent.get('/v1/audit/verify').expect(200);
    expect(res.body).toEqual({ valid: true, checked: 4, anchors: { status: 'off', checked: 0 } });
  });

  it("detects a row edited behind the application's back", async () => {
    await withAdmin(async (c) => {
      await c.query('alter table audit.events disable trigger audit_events_append_only');
      await c.query(
        `update audit.events set after = '{"onHand": 999}' where tenant_id = $1 and seq = 4`,
        [shop.user.tenantId],
      );
      await c.query('alter table audit.events enable trigger audit_events_append_only');
    });
    const res = await shop.agent.get('/v1/audit/verify').expect(200);
    expect(res.body).toMatchObject({ valid: false, brokenAtSeq: 4 });
  });
});
