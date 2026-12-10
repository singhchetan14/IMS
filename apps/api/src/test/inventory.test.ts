import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createShoe,
  idemKey,
  move,
  signUpShop,
  startApp,
  withAdmin,
  withAppRole,
  type Shop,
} from './harness';

describe('stock ledger', () => {
  let app: INestApplication;
  let shop: Shop;
  let variantId: string;

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app);
    const shoe = await createShoe(shop);
    variantId = shoe.variants[0]!.id;
  });
  afterAll(async () => {
    await app.close();
  });

  it('receives and sells stock, recording each change in the ledger', async () => {
    const received = await move(shop, { variantId, quantity: 12, reason: 'receipt' }).expect(201);
    expect(received.body.balance).toMatchObject({ onHand: 12, available: 12 });
    const sold = await move(shop, { variantId, quantity: -2, reason: 'sale' }).expect(201);
    expect(sold.body.balance.onHand).toBe(10);
    expect(sold.body.movement.balanceAfter).toBe(10);

    const ledger = await shop.agent
      .get(`/v1/inventory/movements?variantId=${variantId}`)
      .expect(200);
    expect(ledger.body.items.map((m: { quantity: number }) => m.quantity)).toEqual([-2, 12]);
  });

  it('refuses to sell more than is available', async () => {
    const res = await move(shop, { variantId, quantity: -1000, reason: 'sale' }).expect(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(res.body.error.details.available).toBe(10);
  });

  it('applies a retried request only once (idempotency)', async () => {
    const key = idemKey();
    const first = await move(shop, { variantId, quantity: -1, reason: 'sale' }, key).expect(201);
    const retry = await move(shop, { variantId, quantity: -1, reason: 'sale' }, key).expect(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.movement.id).toBe(first.body.movement.id);
    const bal = await shop.agent.get(`/v1/inventory/balances?variantId=${variantId}`).expect(200);
    expect(bal.body.items[0].onHand).toBe(9);
    expect(bal.body.items[0].variant.sku).toBe('RUN100-BLA-9');
  });

  it('rejects a reused key with a different body', async () => {
    const key = idemKey();
    await move(shop, { variantId, quantity: -1, reason: 'sale' }, key).expect(201);
    const res = await move(shop, { variantId, quantity: -2, reason: 'sale' }, key).expect(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('requires an Idempotency-Key header', async () => {
    const res = await shop.agent
      .post('/v1/inventory/movements')
      .set('X-Requested-With', 'ims')
      .send({ variantId, locationId: shop.locationId, quantity: 1, reason: 'receipt' })
      .expect(400);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('never oversells under concurrent sales of the last pairs', async () => {
    const shoe = await createShoe(shop, 'RACE1');
    const id = shoe.variants[0]!.id;
    await move(shop, { variantId: id, quantity: 5, reason: 'receipt' }).expect(201);
    const results = await Promise.all(
      Array.from({ length: 20 }, () => move(shop, { variantId: id, quantity: -1, reason: 'sale' })),
    );
    const ok = results.filter((r) => r.status === 201).length;
    const refused = results.filter((r) => r.status === 409).length;
    expect(ok).toBe(5);
    expect(refused).toBe(15);
    const bal = await shop.agent.get(`/v1/inventory/balances?variantId=${id}`).expect(200);
    expect(bal.body.items[0].onHand).toBe(0);
  });

  it('keeps every balance equal to the sum of its ledger rows', async () => {
    const res = await shop.agent.get('/v1/inventory/reconcile').expect(200);
    expect(res.body).toEqual({ ok: true, mismatches: [] });
  });

  it('makes the ledger append-only, even for a database superuser', async () => {
    await withAppRole(async (c) => {
      await expect(c.query('update inventory.stock_movements set quantity = 1')).rejects.toThrow(
        /permission denied/,
      );
      await expect(c.query('delete from inventory.stock_movements')).rejects.toThrow(
        /permission denied/,
      );
    });
    await withAdmin(async (c) => {
      await expect(c.query('update inventory.stock_movements set quantity = 1')).rejects.toThrow(
        /append-only/,
      );
      await expect(c.query('delete from inventory.stock_movements')).rejects.toThrow(/append-only/);
    });
  });

  it('enforces the reason sign rules (a receipt cannot be negative)', async () => {
    await move(shop, { variantId, quantity: -1, reason: 'receipt' }).expect(400);
  });
});
