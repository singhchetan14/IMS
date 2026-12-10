import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createShoe, idemKey, move, post, signUpShop, startApp, type Shop } from './harness';

type Agent = ReturnType<typeof request.agent>;

/**
 * Issue #27: store roles (store manager, cashier) see and change only the outlets they are
 * assigned to. Anything at another outlet answers 404, exactly as if it did not exist.
 */
describe('outlet scope for store roles', () => {
  let app: INestApplication;
  let shop: Shop;
  let outletA: string;
  let outletB: string;
  let warehouse: string;
  let variant: string;
  let cashierA: Agent;
  let managerA: Agent;
  let saleA: string;
  let saleB: string;

  async function staff(role: 'cashier' | 'store_manager', locationIds: string[]): Promise<Agent> {
    const email = `${role}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    const password = `${role} password long enough`;
    const created = await post(shop, '/v1/users')
      .send({ name: role, email, password, roles: [role], locationIds })
      .expect(201);
    expect(created.body.user.locationIds).toEqual(locationIds);
    const agent = request.agent(app.getHttpServer());
    const login = await agent
      .post('/v1/auth/login')
      .send({ tenantSlug: shop.slug, email, password })
      .expect(200);
    expect(login.body.user.locationIds).toEqual(locationIds);
    return agent;
  }

  function sell(agent: Agent, locationId: string, quantity = 1) {
    return agent
      .post('/v1/sales')
      .set('X-Requested-With', 'ims')
      .set('Idempotency-Key', idemKey())
      .send({
        locationId,
        lines: [{ variantId: variant, quantity }],
        payments: [{ method: 'cash', amountMinor: 799_900 * quantity }],
      });
  }

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app, 'Two Outlets');
    outletA = shop.locationId;
    const b = await post(shop, '/v1/inventory/locations')
      .send({ code: 'B', name: 'Outlet B', type: 'store' })
      .expect(201);
    outletB = b.body.location.id;
    const wh = await post(shop, '/v1/inventory/locations')
      .send({ code: 'WH', name: 'Warehouse', type: 'warehouse' })
      .expect(201);
    warehouse = wh.body.location.id;
    const shoe = await createShoe(shop);
    variant = shoe.variants[0]!.id;
    for (const locationId of [outletA, outletB, warehouse]) {
      await move(shop, { variantId: variant, locationId, quantity: 10, reason: 'receipt' }).expect(
        201,
      );
    }
    saleA = (await sell(shop.agent, outletA).expect(201)).body.sale.id;
    saleB = (await sell(shop.agent, outletB, 2).expect(201)).body.sale.id;
    cashierA = await staff('cashier', [outletA]);
    managerA = await staff('store_manager', [outletA]);
  });
  afterAll(async () => {
    await app.close();
  });

  it('requires at least one known outlet for store staff', async () => {
    const base = { name: 'X', password: 'cashier password long enough', roles: ['cashier'] };
    await post(shop, '/v1/users')
      .send({ ...base, email: 'none@example.com' })
      .expect(400);
    await post(shop, '/v1/users')
      .send({ ...base, email: 'empty@example.com', locationIds: [] })
      .expect(400);
    const other = await signUpShop(app, 'Elsewhere');
    await post(shop, '/v1/users')
      .send({ ...base, email: 'foreign@example.com', locationIds: [other.locationId] })
      .expect(400);
    const list = await shop.agent.get('/v1/users').expect(200);
    const owner = (list.body.items as { roles: string[]; locationIds: unknown }[]).find((u) =>
      u.roles.includes('owner'),
    );
    expect(owner?.locationIds).toBeNull();
  });

  it('lists only the assigned outlets', async () => {
    const res = await cashierA.get('/v1/inventory/locations').expect(200);
    expect((res.body.items as { id: string }[]).map((l) => l.id)).toEqual([outletA]);
  });

  it("keeps a cashier away from another outlet's balances and movements", async () => {
    const balances = await cashierA.get(`/v1/inventory/balances?variantId=${variant}`).expect(200);
    expect((balances.body.items as { locationId: string }[]).map((r) => r.locationId)).toEqual([
      outletA,
    ]);
    await cashierA.get(`/v1/inventory/balances?locationId=${outletB}`).expect(404);

    const movements = await cashierA.get('/v1/inventory/movements').expect(200);
    const seen = new Set(
      (movements.body.items as { locationId: string }[]).map((m) => m.locationId),
    );
    expect([...seen]).toEqual([outletA]);
    await cashierA.get(`/v1/inventory/movements?locationId=${outletB}`).expect(404);
  });

  it("keeps a cashier away from another outlet's sales", async () => {
    const list = await cashierA.get('/v1/sales').expect(200);
    const ids = (list.body.items as { id: string }[]).map((s) => s.id);
    expect(ids).toContain(saleA);
    expect(ids).not.toContain(saleB);
    await cashierA.get(`/v1/sales/${saleA}`).expect(200);
    await cashierA.get(`/v1/sales/${saleB}`).expect(404);
    await cashierA.get(`/v1/sales/${saleB}/receipt`).expect(404);
  });

  it('lets a cashier sell only from an assigned outlet', async () => {
    await sell(cashierA, outletA).expect(201);
    const res = await sell(cashierA, outletB).expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    // Nothing left outlet B.
    const b = await shop.agent
      .get(`/v1/inventory/balances?locationId=${outletB}&variantId=${variant}`)
      .expect(200);
    expect(b.body.items[0].onHand).toBe(8);
  });

  it('lets a manager return only sales made at an assigned outlet', async () => {
    const sale = await shop.agent.get(`/v1/sales/${saleB}`).expect(200);
    await managerA
      .post(`/v1/sales/${saleB}/returns`)
      .set('X-Requested-With', 'ims')
      .set('Idempotency-Key', idemKey())
      .send({ lines: [{ orderLineId: sale.body.sale.lines[0].id, quantity: 1 }] })
      .expect(404);
  });

  it('only lets a store ship transfers from its own outlets', async () => {
    // B → A: visible to the manager at A (who may receive it) but not theirs to ship.
    const inbound = await post(shop, '/v1/transfers')
      .send({
        fromLocationId: outletB,
        toLocationId: outletA,
        lines: [{ variantId: variant, quantity: 1 }],
      })
      .expect(201);
    const inboundId = inbound.body.transfer.id as string;
    await post(shop, `/v1/transfers/${inboundId}/approve`).expect(200);
    await managerA.get(`/v1/transfers/${inboundId}`).expect(200);
    await managerA
      .post(`/v1/transfers/${inboundId}/ship`)
      .set('X-Requested-With', 'ims')
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(403);

    // B → warehouse: neither end is the manager's, so the transfer does not exist for them.
    const elsewhere = await post(shop, '/v1/transfers')
      .send({
        fromLocationId: outletB,
        toLocationId: warehouse,
        lines: [{ variantId: variant, quantity: 1 }],
      })
      .expect(201);
    const elsewhereId = elsewhere.body.transfer.id as string;
    await post(shop, `/v1/transfers/${elsewhereId}/approve`).expect(200);
    await managerA.get(`/v1/transfers/${elsewhereId}`).expect(404);
    await managerA
      .post(`/v1/transfers/${elsewhereId}/ship`)
      .set('X-Requested-With', 'ims')
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(404);
    const list = await managerA.get('/v1/transfers').expect(200);
    const ids = (list.body.items as { id: string }[]).map((t) => t.id);
    expect(ids).toContain(inboundId);
    expect(ids).not.toContain(elsewhereId);

    // A cashier cannot ship at all, whatever the outlet.
    await cashierA
      .post(`/v1/transfers/${inboundId}/ship`)
      .set('X-Requested-With', 'ims')
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(403);
  });

  it("shows a store manager only their outlet's numbers on the dashboard", async () => {
    const owner = await shop.agent.get('/v1/dashboard/today').expect(200);
    const manager = await managerA.get('/v1/dashboard/today').expect(200);
    // Owner: A sold 1 + 1 (cashier), B sold 2.
    expect(owner.body.sales.count).toBe(3);
    expect(owner.body.sales.totalMinor).toBe(799_900 * 4);
    expect(manager.body.sales.count).toBe(2);
    expect(manager.body.sales.totalMinor).toBe(799_900 * 2);
    for (const m of manager.body.recentMovements as {
      locationId?: string;
      location?: { id: string };
    }[]) {
      expect(m.locationId ?? m.location?.id).toBe(outletA);
    }
    await managerA.get(`/v1/dashboard/today?locationId=${outletB}`).expect(404);
  });

  it('limits reports to the assigned outlets', async () => {
    const owner = await shop.agent.get('/v1/reports/stock-aging').expect(200);
    const manager = await managerA.get('/v1/reports/stock-aging').expect(200);
    const ownerLocs = new Set(
      (owner.body.rows as { locationId: string }[]).map((r) => r.locationId),
    );
    const managerLocs = new Set(
      (manager.body.rows as { locationId: string }[]).map((r) => r.locationId),
    );
    expect(ownerLocs.has(outletB)).toBe(true);
    expect([...managerLocs]).toEqual([outletA]);
    await managerA.get(`/v1/reports/stock-aging?locationId=${outletB}`).expect(404);
  });

  it('lets the owner see both outlets', async () => {
    const locs = await shop.agent.get('/v1/inventory/locations').expect(200);
    const ids = (locs.body.items as { id: string }[]).map((l) => l.id);
    expect(ids).toEqual(expect.arrayContaining([outletA, outletB, warehouse]));
    await shop.agent.get(`/v1/sales/${saleB}`).expect(200);
    const sales = await shop.agent.get('/v1/sales').expect(200);
    expect((sales.body.items as { id: string }[]).map((s) => s.id)).toEqual(
      expect.arrayContaining([saleA, saleB]),
    );
  });

  it('keeps store staff tied to an outlet when their roles or outlets are edited', async () => {
    const email = `edit-${Date.now()}@example.com`;
    const created = await post(shop, '/v1/users')
      .send({ name: 'Edit me', email, password: 'buyer password long enough', roles: ['buyer'] })
      .expect(201);
    const id = created.body.user.id as string;
    // Becoming a cashier without outlets would give a store role every location.
    await shop.agent
      .patch(`/v1/users/${id}`)
      .set('X-Requested-With', 'ims')
      .send({ roles: ['cashier'] })
      .expect(400);
    const ok = await shop.agent
      .patch(`/v1/users/${id}`)
      .set('X-Requested-With', 'ims')
      .send({ roles: ['cashier'], locationIds: [outletA] })
      .expect(200);
    expect(ok.body.user.locationIds).toEqual([outletA]);
    await shop.agent
      .patch(`/v1/users/${id}`)
      .set('X-Requested-With', 'ims')
      .send({ locationIds: null })
      .expect(400);
    await shop.agent
      .patch(`/v1/users/${id}`)
      .set('X-Requested-With', 'ims')
      .send({ locationIds: ['0191d1c4-7c35-7d0a-a1b2-1234567890ab'] })
      .expect(400);
  });
});
