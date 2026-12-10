import type { INestApplication } from '@nestjs/common';
import { purchaseTotals } from '@ims/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createShoe, idemKey, post, signUpShop, startApp, type Shop } from './harness';

interface OrderView {
  id: string;
  number: string;
  status: string;
  subtotalMinor: number;
  vatMinor: number;
  totalMinor: number;
  lines: {
    id: string;
    variantId: string;
    quantityOrdered: number;
    quantityReceived: number;
    quantityOutstanding: number;
    variant: { sku: string } | null;
  }[];
}

async function createSupplier(shop: Shop, code = 'HIMAL') {
  const res = await post(shop, '/v1/purchasing/suppliers')
    .send({
      code,
      name: 'Himal Footwear Traders',
      contactName: 'Sita',
      phone: '+977 9800000000',
      panNumber: '123456789',
      leadTimeDays: 10,
    })
    .expect(201);
  return res.body.supplier as { id: string; active: boolean };
}

async function createOrder(shop: Shop, supplierId: string, variants: { id: string }[]) {
  const res = await post(shop, '/v1/purchasing/orders')
    .send({
      supplierId,
      locationId: shop.locationId,
      expectedDate: '2026-12-20',
      lines: variants.map((v) => ({ variantId: v.id, quantity: 4, unitCostMinor: 250_000 })),
    })
    .expect(201);
  return res.body.order as OrderView;
}

function receive(
  shop: Shop,
  orderId: string,
  lines: { lineId: string; quantity: number }[],
  key = idemKey(),
) {
  return post(shop, `/v1/purchasing/orders/${orderId}/receipts`)
    .set('Idempotency-Key', key)
    .send({ lines });
}

async function balance(shop: Shop, variantId: string): Promise<number> {
  const res = await shop.agent.get(`/v1/inventory/balances?variantId=${variantId}`).expect(200);
  return res.body.items[0]?.onHand ?? 0;
}

describe('purchasing', () => {
  let app: INestApplication;
  let shop: Shop;
  let shoe: Awaited<ReturnType<typeof createShoe>>;
  let supplierId: string;

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app);
    shoe = await createShoe(shop, 'TREK1');
    supplierId = (await createSupplier(shop)).id;
  });
  afterAll(async () => {
    await app.close();
  });

  it('creates and updates suppliers with an audit trail', async () => {
    const list = await shop.agent.get('/v1/purchasing/suppliers').expect(200);
    expect(list.body.items).toHaveLength(1);
    const updated = await shop.agent
      .patch(`/v1/purchasing/suppliers/${supplierId}`)
      .set('X-Requested-With', 'ims')
      .send({ leadTimeDays: 14 })
      .expect(200);
    expect(updated.body.supplier.leadTimeDays).toBe(14);
    await post(shop, '/v1/purchasing/suppliers').send({ code: 'HIMAL', name: 'Dup' }).expect(409);
    await post(shop, '/v1/purchasing/suppliers')
      .send({ code: 'BAD', name: 'x', panNumber: '12' })
      .expect(400);
    const audit = await shop.agent.get('/v1/audit/events?limit=200').expect(200);
    const update = audit.body.items.find(
      (e: { action: string }) => e.action === 'purchasing.supplier_updated',
    );
    expect(update.before.leadTimeDays).toBe(10);
    expect(update.after.leadTimeDays).toBe(14);
  });

  it('creates a numbered draft order with exact 13% VAT totals', async () => {
    const order = await createOrder(shop, supplierId, shoe.variants);
    expect(order.number).toMatch(/^PO-\d{6}$/);
    expect(order.status).toBe('draft');
    const expected = purchaseTotals(
      shoe.variants.map(() => ({ quantity: 4, unitCostMinor: 250_000 })),
    );
    expect(expected).toEqual({
      subtotalMinor: 3_000_000,
      vatMinor: 390_000,
      totalMinor: 3_390_000,
    });
    expect({
      subtotalMinor: order.subtotalMinor,
      vatMinor: order.vatMinor,
      totalMinor: order.totalMinor,
    }).toEqual(expected);
    expect(order.lines[0]?.variant?.sku).toBe('TREK1-BLA-9');
    const second = await createOrder(shop, supplierId, shoe.variants.slice(0, 1));
    expect(Number(second.number.slice(3))).toBe(Number(order.number.slice(3)) + 1);
  });

  it('refuses to receive a draft, then receives partially and fully, updating stock and status', async () => {
    const order = await createOrder(shop, supplierId, shoe.variants);
    const [l1, l2, l3] = order.lines;
    const refused = await receive(shop, order.id, [{ lineId: l1!.id, quantity: 1 }]).expect(409);
    expect(refused.body.error.message).toMatch(/ordered/);

    await post(shop, `/v1/purchasing/orders/${order.id}/place`).expect(200);
    const before = await balance(shop, l1!.variantId);

    const partial = await receive(shop, order.id, [
      { lineId: l1!.id, quantity: 4 },
      { lineId: l2!.id, quantity: 1 },
    ]).expect(201);
    expect(partial.body.order.status).toBe('partially_received');
    expect(await balance(shop, l1!.variantId)).toBe(before + 4);

    const over = await receive(shop, order.id, [{ lineId: l2!.id, quantity: 4 }]).expect(409);
    expect(over.body.error.details).toMatchObject({ outstanding: 3, requested: 4 });

    const rest = await receive(shop, order.id, [
      { lineId: l2!.id, quantity: 3 },
      { lineId: l3!.id, quantity: 4 },
    ]).expect(201);
    expect(rest.body.order.status).toBe('received');
    expect(rest.body.order.receipts).toHaveLength(2);
    expect(
      rest.body.order.lines.every(
        (l: { quantityOutstanding: number }) => l.quantityOutstanding === 0,
      ),
    ).toBe(true);

    const movements = await shop.agent
      .get(`/v1/inventory/movements?variantId=${l2!.variantId}`)
      .expect(200);
    const fromPo = movements.body.items.filter(
      (m: { referenceId: string }) => m.referenceId === order.number,
    );
    expect(fromPo.map((m: { quantity: number }) => m.quantity).sort()).toEqual([1, 3]);

    await post(shop, `/v1/purchasing/orders/${order.id}/cancel`).expect(409);
  });

  it('applies a retried receipt only once', async () => {
    const order = await createOrder(shop, supplierId, shoe.variants.slice(0, 1));
    await post(shop, `/v1/purchasing/orders/${order.id}/place`).expect(200);
    const line = order.lines[0]!;
    const before = await balance(shop, line.variantId);
    const key = idemKey();
    const first = await receive(shop, order.id, [{ lineId: line.id, quantity: 2 }], key).expect(
      201,
    );
    const retry = await receive(shop, order.id, [{ lineId: line.id, quantity: 2 }], key).expect(
      200,
    );
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.receiptId).toBe(first.body.receiptId);
    expect(await balance(shop, line.variantId)).toBe(before + 2);
    await receive(shop, order.id, [{ lineId: line.id, quantity: 1 }], key).expect(422);
    await post(shop, `/v1/purchasing/orders/${order.id}/receipts`)
      .send({ lines: [{ lineId: line.id, quantity: 1 }] })
      .expect(400);
  });

  it('cancels a draft or ordered purchase order, which then cannot be received', async () => {
    const order = await createOrder(shop, supplierId, shoe.variants.slice(0, 1));
    await post(shop, `/v1/purchasing/orders/${order.id}/place`).expect(200);
    const cancelled = await post(shop, `/v1/purchasing/orders/${order.id}/cancel`).expect(200);
    expect(cancelled.body.order.status).toBe('cancelled');
    await receive(shop, order.id, [{ lineId: order.lines[0]!.id, quantity: 1 }]).expect(409);
  });

  it('keeps the stock ledger reconciled after receiving', async () => {
    const res = await shop.agent.get('/v1/inventory/reconcile').expect(200);
    expect(res.body).toEqual({ ok: true, mismatches: [] });
  });

  it("does not let another shop see or receive this shop's orders", async () => {
    const other = await signUpShop(app, 'Other Shoes');
    const order = await createOrder(shop, supplierId, shoe.variants.slice(0, 1));
    expect((await other.agent.get('/v1/purchasing/suppliers').expect(200)).body.items).toHaveLength(
      0,
    );
    expect((await other.agent.get('/v1/purchasing/orders').expect(200)).body.items).toHaveLength(0);
    await other.agent.get(`/v1/purchasing/orders/${order.id}`).expect(404);
    await receive(other, order.id, [{ lineId: order.lines[0]!.id, quantity: 1 }]).expect(404);
    // An order cannot point at another shop's supplier or items.
    await post(other, '/v1/purchasing/orders')
      .send({
        supplierId,
        locationId: other.locationId,
        lines: [{ variantId: shoe.variants[0]!.id, quantity: 1, unitCostMinor: 1 }],
      })
      .expect(404);
  });

  it('stops the order creator from receiving once the shop has other receivers', async () => {
    const team = await signUpShop(app, 'Team Shoes');
    const teamShoe = await createShoe(team, 'TEAM1');
    const sup = await createSupplier(team, 'SUP1');
    const order = await createOrder(team, sup.id, teamShoe.variants.slice(0, 1));
    await post(team, `/v1/purchasing/orders/${order.id}/place`).expect(200);

    const warehouse = {
      name: 'Ram',
      email: 'ram@example.com',
      password: 'warehouse password 1',
      roles: ['warehouse'],
    };
    await post(team, '/v1/users').send(warehouse).expect(201);

    const blocked = await receive(team, order.id, [
      { lineId: order.lines[0]!.id, quantity: 1 },
    ]).expect(403);
    expect(blocked.body.error.message).toMatch(/cannot also receive/);

    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/v1/auth/login')
      .send({ tenantSlug: team.slug, email: warehouse.email, password: warehouse.password })
      .expect(200);
    const ok = await agent
      .post(`/v1/purchasing/orders/${order.id}/receipts`)
      .set('X-Requested-With', 'ims')
      .set('Idempotency-Key', idemKey())
      .send({ lines: [{ lineId: order.lines[0]!.id, quantity: 4 }] })
      .expect(201);
    expect(ok.body.order.status).toBe('received');
    // Warehouse staff can read orders but not create them.
    await agent
      .post('/v1/purchasing/suppliers')
      .set('X-Requested-With', 'ims')
      .send({ code: 'X', name: 'X' })
      .expect(403);
  });
});
