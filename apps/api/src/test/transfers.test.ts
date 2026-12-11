import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createShoe, idemKey, move, post, signUpShop, startApp, type Shop } from './harness';

interface TransferView {
  id: string;
  number: string;
  status: string;
  transitLocationId: string | null;
  lines: {
    id: string;
    variantId: string;
    quantityRequested: number;
    quantityShipped: number;
    quantityReceived: number;
    quantityShort: number;
  }[];
}

describe('transfers', () => {
  let app: INestApplication;
  let shop: Shop;
  let warehouseId: string;
  let ids: string[];

  async function onHand(locationId: string, variantId: string): Promise<number> {
    const res = await shop.agent.get(`/v1/inventory/balances?variantId=${variantId}`).expect(200);
    const row = (res.body.items as { locationId: string; onHand: number }[]).find(
      (r) => r.locationId === locationId,
    );
    return row?.onHand ?? 0;
  }

  async function tenantTotal(variantId: string): Promise<number> {
    const res = await shop.agent.get(`/v1/inventory/balances?variantId=${variantId}`).expect(200);
    return (res.body.items as { onHand: number }[]).reduce((s, r) => s + r.onHand, 0);
  }

  async function request(lines: { variantId: string; quantity: number }[]) {
    const res = await post(shop, '/v1/transfers')
      .send({ fromLocationId: warehouseId, toLocationId: shop.locationId, lines })
      .expect(201);
    return res.body.transfer as TransferView;
  }

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app);
    const wh = await post(shop, '/v1/inventory/locations')
      .send({ code: 'WH', name: 'Warehouse', type: 'warehouse' })
      .expect(201);
    warehouseId = wh.body.location.id;
    const shoe = await createShoe(shop);
    ids = shoe.variants.map((v) => v.id);
    await move(shop, {
      variantId: ids[0]!,
      locationId: warehouseId,
      quantity: 20,
      reason: 'receipt',
    }).expect(201);
    await move(shop, {
      variantId: ids[1]!,
      locationId: warehouseId,
      quantity: 10,
      reason: 'receipt',
    }).expect(201);
  });
  afterAll(async () => {
    await app.close();
  });

  it('moves stock through transit and keeps the shop-wide total', async () => {
    const totalBefore = await tenantTotal(ids[0]!);
    const t = await request([{ variantId: ids[0]!, quantity: 6 }]);
    expect(t.number).toMatch(/^TRF-\d{6}$/);
    expect(t.status).toBe('requested');

    await post(shop, `/v1/transfers/${t.id}/ship`)
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(409);
    await post(shop, `/v1/transfers/${t.id}/approve`).expect(200);

    const shipped = await post(shop, `/v1/transfers/${t.id}/ship`)
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(201);
    const transitId = shipped.body.transfer.transitLocationId as string;
    expect(shipped.body.transfer.status).toBe('in_transit');
    expect(await onHand(warehouseId, ids[0]!)).toBe(14);
    expect(await onHand(transitId, ids[0]!)).toBe(6);
    expect(await tenantTotal(ids[0]!)).toBe(totalBefore);

    const received = await post(shop, `/v1/transfers/${t.id}/receive`)
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(201);
    expect(received.body.transfer.status).toBe('received');
    expect(await onHand(shop.locationId, ids[0]!)).toBe(6);
    expect(await onHand(transitId, ids[0]!)).toBe(0);
    expect(await tenantTotal(ids[0]!)).toBe(totalBefore);
  });

  it('writes off a short delivery as shrinkage from transit', async () => {
    const totalBefore = await tenantTotal(ids[1]!);
    const t = await request([{ variantId: ids[1]!, quantity: 5 }]);
    await post(shop, `/v1/transfers/${t.id}/approve`).expect(200);
    const shipped = await post(shop, `/v1/transfers/${t.id}/ship`)
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(201);
    const line = (shipped.body.transfer as TransferView).lines[0]!;
    await post(shop, `/v1/transfers/${t.id}/receive`)
      .set('Idempotency-Key', idemKey())
      .send({ lines: [{ lineId: line.id, quantity: 6 }] })
      .expect(409);
    const received = await post(shop, `/v1/transfers/${t.id}/receive`)
      .set('Idempotency-Key', idemKey())
      .send({ lines: [{ lineId: line.id, quantity: 4 }], note: 'one pair missing' })
      .expect(201);
    expect((received.body.transfer as TransferView).lines[0]).toMatchObject({
      quantityShipped: 5,
      quantityReceived: 4,
      quantityShort: 1,
    });
    expect(await tenantTotal(ids[1]!)).toBe(totalBefore - 1);
    const transit = shipped.body.transfer.transitLocationId as string;
    expect(await onHand(transit, ids[1]!)).toBe(0);
    const ledger = await shop.agent
      .get(`/v1/inventory/movements?variantId=${ids[1]}&locationId=${transit}`)
      .expect(200);
    expect(ledger.body.items[0]).toMatchObject({ reason: 'shrinkage', quantity: -1 });
  });

  it('applies a retried ship only once and refuses a reused key with another body', async () => {
    const t = await request([{ variantId: ids[0]!, quantity: 2 }]);
    await post(shop, `/v1/transfers/${t.id}/approve`).expect(200);
    const before = await onHand(warehouseId, ids[0]!);
    const key = idemKey();
    await post(shop, `/v1/transfers/${t.id}/ship`).set('Idempotency-Key', key).send({}).expect(201);
    const retry = await post(shop, `/v1/transfers/${t.id}/ship`)
      .set('Idempotency-Key', key)
      .send({})
      .expect(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(await onHand(warehouseId, ids[0]!)).toBe(before - 2);
    await post(shop, `/v1/transfers/${t.id}/ship`)
      .set('Idempotency-Key', key)
      .send({ note: 'x' })
      .expect(422);
    await post(shop, `/v1/transfers/${t.id}/ship`)
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(409);
  });

  it('refuses to ship more than the source has', async () => {
    const t = await request([{ variantId: ids[2]!, quantity: 1 }]);
    await post(shop, `/v1/transfers/${t.id}/approve`).expect(200);
    const res = await post(shop, `/v1/transfers/${t.id}/ship`)
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect((await shop.agent.get(`/v1/transfers/${t.id}`).expect(200)).body.transfer.status).toBe(
      'approved',
    );
    await post(shop, `/v1/transfers/${t.id}/cancel`).expect(200);
  });

  it('rejects a transfer to the same location', async () => {
    await post(shop, '/v1/transfers')
      .send({
        fromLocationId: warehouseId,
        toLocationId: warehouseId,
        lines: [{ variantId: ids[0], quantity: 1 }],
      })
      .expect(400);
  });

  it('isolates transfers between shops', async () => {
    const other = await signUpShop(app, 'Other Shop');
    const t = await request([{ variantId: ids[0]!, quantity: 1 }]);
    await other.agent.get(`/v1/transfers/${t.id}`).expect(404);
    await post(other, `/v1/transfers/${t.id}/approve`).expect(404);
    await post(other, '/v1/transfers')
      .send({
        fromLocationId: warehouseId,
        toLocationId: other.locationId,
        lines: [{ variantId: ids[0], quantity: 1 }],
      })
      .expect(404);
    expect((await other.agent.get('/v1/transfers').expect(200)).body.items).toHaveLength(0);
  });

  it('keeps every balance equal to its ledger', async () => {
    const res = await shop.agent.get('/v1/inventory/reconcile').expect(200);
    expect(res.body).toEqual({ ok: true, mismatches: [] });
  });
});
