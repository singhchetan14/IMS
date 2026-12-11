import type { INestApplication } from '@nestjs/common';
import { addDays, kathmanduDate, kathmanduDayRange } from '@ims/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createShoe,
  idemKey,
  move,
  post,
  signUpShop,
  startApp,
  withAdmin,
  type Shop,
} from './harness';

type Agent = ReturnType<typeof request.agent>;
const PRICE = 799_900; // Rs 7,999.00 VAT-inclusive, from createShoe

function put(shop: Shop, path: string) {
  return shop.agent.put(path).set('X-Requested-With', 'ims');
}

function sell(shop: Shop, variantId: string, quantity: number) {
  return post(shop, '/v1/sales')
    .set('Idempotency-Key', idemKey())
    .send({
      locationId: shop.locationId,
      lines: [{ variantId, quantity }],
      payments: [{ method: 'cash', amountMinor: PRICE * quantity }],
    });
}

async function supplier(shop: Shop, code: string): Promise<string> {
  const res = await post(shop, '/v1/purchasing/suppliers')
    .send({ code, name: `Supplier ${code}` })
    .expect(201);
  return (res.body.supplier ?? res.body).id;
}

async function lowStock(shop: Shop) {
  const res = await shop.agent.get('/v1/replenishment/low-stock').expect(200);
  return res.body.items as {
    variantId: string;
    available: number;
    onOrder: number;
    suggestedQuantity: number;
    rule: { reorderPoint: number; max: number; source: string };
  }[];
}

async function lowStockEvents(tenantId: string, variantId: string): Promise<number> {
  return withAdmin(async (c) => {
    const { rows } = await c.query(
      `select count(*)::int as n from platform.outbox_events
       where tenant_id = $1 and topic = 'inventory.low_stock' and payload->>'variantId' = $2`,
      [tenantId, variantId],
    );
    return rows[0].n as number;
  });
}

async function staff(app: INestApplication, shop: Shop, role: string): Promise<Agent> {
  const email = `${role}-${Date.now()}@example.com`;
  const password = `${role} password long enough`;
  await post(shop, '/v1/users')
    .send({
      name: role,
      email,
      password,
      roles: [role],
      ...(role === 'cashier' || role === 'store_manager' ? { locationIds: [shop.locationId] } : {}),
    })
    .expect(201);
  const agent = request.agent(app.getHttpServer());
  await agent.post('/v1/auth/login').send({ tenantSlug: shop.slug, email, password }).expect(200);
  return agent;
}

describe('reorder points and low-stock alerts', () => {
  let app: INestApplication;
  let shop: Shop;
  let other: Shop;
  let shoe: Awaited<ReturnType<typeof createShoe>>;
  let v9: string;
  let v95: string;
  let v10: string;
  let himal: string;

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app, 'Thamel Shoes');
    other = await signUpShop(app, 'Other Shop');
    shoe = await createShoe(shop);
    [v9, v95, v10] = shoe.variants.map((v) => v.id) as [string, string, string];
  });
  afterAll(async () => {
    await app.close();
  });

  it('starts with a default rule of reorder at 2, fill to 6, and lets the owner change it', async () => {
    const res = await shop.agent.get('/v1/replenishment/default-rule').expect(200);
    expect(res.body.rule).toEqual({ reorderPoint: 2, max: 6 });
    await put(shop, '/v1/replenishment/default-rule').send({ reorderPoint: 7, max: 3 }).expect(400);
    await put(shop, '/v1/replenishment/default-rule').send({ reorderPoint: 2, max: 8 }).expect(200);
    expect((await shop.agent.get('/v1/replenishment/default-rule')).body.rule).toEqual({
      reorderPoint: 2,
      max: 8,
    });
  });

  it('lists an item as low once sales take it to the reorder point, and alerts once', async () => {
    await move(shop, { variantId: v9, quantity: 5, reason: 'receipt' }).expect(201);
    expect((await lowStock(shop)).some((i) => i.variantId === v9)).toBe(false);

    await sell(shop, v9, 2).expect(201); // 5 -> 3, still above 2
    expect(await lowStockEvents(shop.user.tenantId, v9)).toBe(0);
    await sell(shop, v9, 1).expect(201); // 3 -> 2: crosses the reorder point
    expect(await lowStockEvents(shop.user.tenantId, v9)).toBe(1);
    await sell(shop, v9, 1).expect(201); // 2 -> 1: already low, no new alert
    expect(await lowStockEvents(shop.user.tenantId, v9)).toBe(1);

    const item = (await lowStock(shop)).find((i) => i.variantId === v9);
    expect(item).toMatchObject({
      available: 1,
      onOrder: 0,
      suggestedQuantity: 7,
      rule: { reorderPoint: 2, max: 8, source: 'default' },
    });
  });

  it('does not list never-stocked items that have no rule', async () => {
    expect((await lowStock(shop)).some((i) => i.variantId === v10)).toBe(false);
  });

  it('sets a rule per item, counts stock on order, and validates the rule', async () => {
    const sup = await supplier(shop, 'HIMAL');
    himal = sup;
    await put(shop, '/v1/replenishment/rules')
      .send({
        variantId: v95,
        locationId: shop.locationId,
        rule: { min: 1, max: 3, reorderPoint: 4 },
      })
      .expect(400);
    await put(shop, '/v1/replenishment/rules')
      .send({
        variantId: v95,
        locationId: shop.locationId,
        rule: { min: 2, max: 10, reorderPoint: 4, preferredSupplierId: sup },
      })
      .expect(200);
    let item = (await lowStock(shop)).find((i) => i.variantId === v95);
    expect(item).toMatchObject({ available: 0, suggestedQuantity: 10, rule: { source: 'rule' } });

    const po = await post(shop, '/v1/purchasing/orders')
      .send({
        supplierId: sup,
        locationId: shop.locationId,
        lines: [{ variantId: v95, quantity: 3, unitCostMinor: 400_000 }],
      })
      .expect(201);
    expect(po.status).toBe(201);
    item = (await lowStock(shop)).find((i) => i.variantId === v95);
    expect(item).toMatchObject({ onOrder: 3, suggestedQuantity: 7 });

    const rules = await shop.agent.get('/v1/replenishment/rules').expect(200);
    expect(rules.body.items).toHaveLength(1);
    expect(rules.body.items[0]).toMatchObject({ variantId: v95, reorderPoint: 4, max: 10 });
    expect(rules.body.items[0].variant.sku).toBe('RUN100-BLA-9.5');
  });

  it('sets one rule for every size of a style, with overrides', async () => {
    const res = await put(shop, '/v1/replenishment/rules/style')
      .send({
        styleId: shoe.id,
        locationId: shop.locationId,
        rule: { min: 1, max: 4, reorderPoint: 1 },
        overrides: [
          {
            variantId: v95,
            rule: { min: 2, max: 10, reorderPoint: 4, preferredSupplierId: himal },
          },
        ],
      })
      .expect(200);
    expect(res.body.items).toHaveLength(3);
    const list = await shop.agent.get(`/v1/replenishment/rules?styleId=${shoe.id}`).expect(200);
    const byVariant = Object.fromEntries(
      list.body.items.map((r: { variantId: string; max: number }) => [r.variantId, r.max]),
    );
    expect(byVariant).toEqual({ [v9]: 4, [v95]: 10, [v10]: 4 });
  });

  it('creates draft purchase orders from suggestions, grouped by supplier, without doubling up', async () => {
    const fallback = await supplier(shop, 'FALLBACK');
    const res = await post(shop, '/v1/replenishment/draft-orders')
      .send({ fallbackSupplierId: fallback })
      .expect(201);
    // v95 goes to its preferred supplier; v9 and v10 (rule max 4) to the fallback.
    expect(res.body.orders).toHaveLength(2);
    const orders = await Promise.all(
      res.body.orders.map((o: { id: string }) =>
        shop.agent.get(`/v1/purchasing/orders/${o.id}`).expect(200),
      ),
    );
    const lines = orders.flatMap((o) =>
      o.body.order.lines.map(
        (l: { variantId: string; quantityOrdered: number; unitCostMinor: number }) => [
          l.variantId,
          l.quantityOrdered,
          l.unitCostMinor,
        ],
      ),
    );
    expect(lines).toEqual(
      expect.arrayContaining([
        [v95, 7, 400_000], // last cost paid
        [v9, 3, 0], // 4 - 1 available
        [v10, 4, 0],
      ]),
    );
    expect(orders.every((o) => o.body.order.status === 'draft')).toBe(true);

    const again = await post(shop, '/v1/replenishment/draft-orders')
      .send({ fallbackSupplierId: fallback })
      .expect(201);
    expect(again.body.orders).toHaveLength(0);
    expect(
      again.body.skipped.every((s: { reason: string }) => s.reason === 'nothing_to_order'),
    ).toBe(true);
  });

  it('switches a rule off so the default applies again', async () => {
    await post(shop, '/v1/replenishment/rules/remove')
      .send({ variantId: v10, locationId: shop.locationId })
      .expect(204);
    const rules = await shop.agent.get('/v1/replenishment/rules').expect(200);
    expect(rules.body.items.map((r: { variantId: string }) => r.variantId)).not.toContain(v10);
    await post(shop, '/v1/replenishment/rules/remove')
      .send({ variantId: v10, locationId: shop.locationId })
      .expect(404);
  });

  it('keeps rules and suggestions inside one shop', async () => {
    expect((await other.agent.get('/v1/replenishment/rules').expect(200)).body.items).toHaveLength(
      0,
    );
    expect(await lowStock(other)).toHaveLength(0);
    await put(other, '/v1/replenishment/rules')
      .send({
        variantId: v9,
        locationId: other.locationId,
        rule: { min: 0, max: 5, reorderPoint: 1 },
      })
      .expect(404);
    await put(other, '/v1/replenishment/rules')
      .send({
        variantId: v9,
        locationId: shop.locationId,
        rule: { min: 0, max: 5, reorderPoint: 1 },
      })
      .expect(404);
  });

  it('lets warehouse staff read but not change rules', async () => {
    const warehouse = await staff(app, shop, 'warehouse');
    await warehouse.get('/v1/replenishment/low-stock').expect(200);
    await warehouse
      .put('/v1/replenishment/rules')
      .set('X-Requested-With', 'ims')
      .send({
        variantId: v9,
        locationId: shop.locationId,
        rule: { min: 0, max: 5, reorderPoint: 1 },
      })
      .expect(403);
  });
});

describe('owner dashboard', () => {
  let app: INestApplication;
  let shop: Shop;
  let other: Shop;
  let v9: string;
  let v10: string;

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app, 'Dashboard Shoes');
    other = await signUpShop(app, 'Quiet Shop');
    const shoe = await createShoe(shop);
    [v9, , v10] = shoe.variants.map((v) => v.id) as [string, string, string];
    await move(shop, { variantId: v9, quantity: 6, reason: 'receipt' }).expect(201);
    await move(shop, { variantId: v10, quantity: 3, reason: 'receipt' }).expect(201);
  });
  afterAll(async () => {
    await app.close();
  });

  it("shows today's sales, best sellers, low stock, orders due and recent movements", async () => {
    await sell(shop, v9, 2).expect(201);
    await sell(shop, v9, 1).expect(201);
    await sell(shop, v10, 1).expect(201); // v10: 3 -> 2, low

    const sup = await supplier(shop, 'DUE');
    const today = kathmanduDate();
    const po = await post(shop, '/v1/purchasing/orders')
      .send({
        supplierId: sup,
        locationId: shop.locationId,
        expectedDate: addDays(today, 2),
        lines: [{ variantId: v10, quantity: 4, unitCostMinor: 300_000 }],
      })
      .expect(201);
    const poId = (po.body.order ?? po.body).id;
    await post(shop, `/v1/purchasing/orders/${poId}/place`).expect(200);

    const started = Date.now();
    const res = await shop.agent.get('/v1/dashboard/today').expect(200);
    expect(Date.now() - started).toBeLessThan(1000);
    const d = res.body;
    expect(d.date).toBe(today);
    expect(d.sales).toMatchObject({ count: 3, totalMinor: PRICE * 4, action: 'sell' });
    expect(d.topSelling[0]).toMatchObject({ quantity: 3, variant: { id: v9 } });
    expect(d.lowStock.count).toBe(1);
    expect(d.lowStock.items[0]).toMatchObject({
      variantId: v10,
      available: 2,
      soldLast30Days: 1,
      onOrder: 4,
    });
    expect(d.lowStock.action).toBe('reorder');
    expect(d.purchaseOrdersDue).toMatchObject({ count: 1, action: 'receive' });
    expect(d.purchaseOrdersDue.items[0].id).toBe(poId);
    expect(d.recentMovements).toHaveLength(5);
    expect(d.recentMovements[0].variant.sku).toBeTruthy();
  });

  it('counts a sale on the Kathmandu day it happened, not the UTC day', async () => {
    const today = kathmanduDate();
    const yesterday = addDays(today, -1);
    // Move one sale to 23:59 Kathmandu time yesterday (18:14 UTC).
    const lastMinute = new Date(kathmanduDayRange(today).start.getTime() - 60_000);
    await withAdmin((c) =>
      c.query(
        `update sales.orders set created_at = $2
         where id = (select id from sales.orders where tenant_id = $1 order by seq limit 1)`,
        [shop.user.tenantId, lastMinute.toISOString()],
      ),
    );
    const t = await shop.agent.get(`/v1/dashboard/today?date=${today}`).expect(200);
    expect(t.body.sales.count).toBe(2);
    const y = await shop.agent.get(`/v1/dashboard/today?date=${yesterday}`).expect(200);
    expect(y.body.sales).toMatchObject({ count: 1, totalMinor: PRICE * 2 });
  });

  it('hides sales and purchasing cards from roles that cannot read them', async () => {
    const warehouse = await staff(app, shop, 'warehouse');
    const w = await warehouse.get('/v1/dashboard/today').expect(200);
    expect(w.body.sales).toBeNull();
    expect(w.body.topSelling).toBeNull();
    expect(w.body.purchaseOrdersDue).not.toBeNull();
    const cashier = await staff(app, shop, 'cashier');
    const c = await cashier.get('/v1/dashboard/today').expect(200);
    expect(c.body.sales.count).toBeGreaterThan(0);
    expect(c.body.purchaseOrdersDue).toBeNull();
  });

  it('shows another shop nothing of this one', async () => {
    const res = await other.agent.get('/v1/dashboard/today').expect(200);
    expect(res.body.sales).toMatchObject({ count: 0, totalMinor: 0 });
    expect(res.body.lowStock.count).toBe(0);
    expect(res.body.purchaseOrdersDue.count).toBe(0);
    expect(res.body.recentMovements).toHaveLength(0);
  });
});
