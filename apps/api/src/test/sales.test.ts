import type { INestApplication } from '@nestjs/common';
import { isoBs } from '@ims/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createShoe, idemKey, move, post, signUpShop, startApp, type Shop } from './harness';

type Agent = ReturnType<typeof request.agent>;

interface SaleBody {
  locationId?: string;
  customerId?: string;
  lines: { variantId: string; quantity: number; unitPriceMinor?: number; discountMinor?: number }[];
  payments: { method: string; amountMinor: number; reference?: string }[];
}

function sell(agent: Agent, shop: Shop, body: SaleBody, key = idemKey()) {
  return agent
    .post('/v1/sales')
    .set('X-Requested-With', 'ims')
    .set('Idempotency-Key', key)
    .send({ locationId: shop.locationId, ...body });
}

function giveBack(agent: Agent, saleId: string, body: object, key = idemKey()) {
  return agent
    .post(`/v1/sales/${saleId}/returns`)
    .set('X-Requested-With', 'ims')
    .set('Idempotency-Key', key)
    .send(body);
}

async function onHand(shop: Shop, variantId: string): Promise<number> {
  const res = await shop.agent.get(`/v1/inventory/balances?variantId=${variantId}`).expect(200);
  return res.body.items[0]?.onHand ?? 0;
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

describe('POS sales, returns and exchanges', () => {
  let app: INestApplication;
  let shop: Shop;
  let v9: string;
  let v95: string;
  let v10: string;

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app, 'Kathmandu Kicks');
    const shoe = await createShoe(shop); // Rs 7,999.00 VAT-inclusive
    [v9, v95, v10] = shoe.variants.map((v) => v.id) as [string, string, string];
    await move(shop, { variantId: v9, quantity: 5, reason: 'receipt' }).expect(201);
  });
  afterAll(async () => {
    await app.close();
  });

  let saleId: string;
  let lineId: string;

  it('sells at the catalog price with 13% VAT exact to the paisa and gives cash change', async () => {
    const res = await sell(shop.agent, shop, {
      lines: [{ variantId: v9, quantity: 2 }],
      payments: [{ method: 'cash', amountMinor: 1_600_000 }],
    }).expect(201);
    const sale = res.body.sale;
    expect(sale.number).toBe('S-000001');
    expect(sale.totalMinor).toBe(1_599_800);
    // 1,599,800 × 13 / 113 = 184,047.79 → 184,048 paisa (Rs 1,840.48)
    expect(sale.vatMinor).toBe(184_048);
    expect(sale.changeMinor).toBe(200);
    expect(sale.lines[0]).toMatchObject({
      quantity: 2,
      unitPriceMinor: 799_900,
      vatMinor: 184_048,
    });
    expect(await onHand(shop, v9)).toBe(3);
    saleId = sale.id;
    lineId = sale.lines[0].id;
  });

  it('applies a retried sale only once', async () => {
    const key = idemKey();
    const body = {
      lines: [{ variantId: v9, quantity: 1 }],
      payments: [{ method: 'esewa', amountMinor: 799_900, reference: 'ESW-123' }],
    };
    const first = await sell(shop.agent, shop, body, key).expect(201);
    const retry = await sell(shop.agent, shop, body, key).expect(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.sale.id).toBe(first.body.sale.id);
    expect(await onHand(shop, v9)).toBe(2);
    await sell(shop.agent, shop, { ...body, lines: [{ variantId: v9, quantity: 2 }] }, key).expect(
      422,
    );
  });

  it('rolls back the whole sale when one item is out of stock', async () => {
    const before = (await shop.agent.get('/v1/sales').expect(200)).body.items.length;
    const res = await sell(shop.agent, shop, {
      lines: [
        { variantId: v9, quantity: 1 },
        { variantId: v10, quantity: 1 },
      ],
      payments: [{ method: 'cash', amountMinor: 2_000_000 }],
    }).expect(409);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(res.body.error.details.sku).toBe('RUN100-BLA-10');
    expect(await onHand(shop, v9)).toBe(2);
    expect((await shop.agent.get('/v1/sales').expect(200)).body.items.length).toBe(before);
  });

  it('checks that payment covers the total and that only cash gives change', async () => {
    await sell(shop.agent, shop, {
      lines: [{ variantId: v9, quantity: 1 }],
      payments: [{ method: 'cash', amountMinor: 100 }],
    }).expect(400);
    await sell(shop.agent, shop, {
      lines: [{ variantId: v9, quantity: 1 }],
      payments: [{ method: 'khalti', amountMinor: 900_000 }],
    }).expect(400);
    expect(await onHand(shop, v9)).toBe(2);
  });

  it('lets only permitted roles give discounts', async () => {
    const cashier = await staff(app, shop, 'cashier');
    const body = {
      lines: [{ variantId: v9, quantity: 1, discountMinor: 50_000 }],
      payments: [{ method: 'cash', amountMinor: 749_900 }],
    };
    await sell(cashier, shop, body).expect(403);
    const ok = await sell(shop.agent, shop, body).expect(201);
    expect(ok.body.sale.totalMinor).toBe(749_900);
    expect(ok.body.sale.discountMinor).toBe(50_000);
    expect(await onHand(shop, v9)).toBe(1);
  });

  it('does not let a cashier take returns', async () => {
    const cashier = await staff(app, shop, 'cashier');
    await giveBack(cashier, saleId, { lines: [{ orderLineId: lineId, quantity: 1 }] }).expect(403);
  });

  it('restocks a return, refunds its share and never returns more than was sold', async () => {
    const first = await giveBack(shop.agent, saleId, {
      lines: [{ orderLineId: lineId, quantity: 1, restock: true }],
    }).expect(201);
    expect(first.body.return.refundMinor).toBe(799_900);
    expect(first.body.return.returnedVatMinor).toBe(92_024);
    expect(first.body.sale.status).toBe('partially_returned');
    expect(await onHand(shop, v9)).toBe(2);

    // Damaged pair: recorded and refunded, but not put back on the shelf.
    const second = await giveBack(shop.agent, saleId, {
      lines: [{ orderLineId: lineId, quantity: 1, restock: false }],
    }).expect(201);
    expect(second.body.sale.status).toBe('returned');
    expect(first.body.return.returnedVatMinor + second.body.return.returnedVatMinor).toBe(184_048);
    expect(await onHand(shop, v9)).toBe(2);

    const over = await giveBack(shop.agent, saleId, {
      lines: [{ orderLineId: lineId, quantity: 1 }],
    }).expect(409);
    expect(over.body.error.code).toBe('CONFLICT');
  });

  it('swaps sizes in one step and charges only the difference', async () => {
    await move(shop, { variantId: v95, quantity: 2, reason: 'receipt' }).expect(201);
    const sale = await sell(shop.agent, shop, {
      lines: [{ variantId: v9, quantity: 1 }],
      payments: [{ method: 'cash', amountMinor: 799_900 }],
    }).expect(201);
    expect(await onHand(shop, v9)).toBe(1);

    const exchange = await giveBack(shop.agent, sale.body.sale.id, {
      lines: [{ orderLineId: sale.body.sale.lines[0].id, quantity: 1 }],
      exchangeLines: [{ variantId: v95, quantity: 1, unitPriceMinor: 849_900 }],
      payments: [{ method: 'cash', amountMinor: 50_000 }],
    }).expect(201);
    expect(exchange.body.return.refundMinor).toBe(-50_000);
    expect(exchange.body.return.exchangeLines[0].sku).toBe('RUN100-BLA-9.5');
    expect(await onHand(shop, v9)).toBe(2);
    expect(await onHand(shop, v95)).toBe(1);

    // Paying when a refund is due, or not paying when money is owed, is refused.
    const sale2 = await sell(shop.agent, shop, {
      lines: [{ variantId: v9, quantity: 1 }],
      payments: [{ method: 'cash', amountMinor: 799_900 }],
    }).expect(201);
    await giveBack(shop.agent, sale2.body.sale.id, {
      lines: [{ orderLineId: sale2.body.sale.lines[0].id, quantity: 1 }],
      exchangeLines: [{ variantId: v95, quantity: 1, unitPriceMinor: 849_900 }],
    }).expect(400);
  });

  it('prints a receipt with the shop name and the VAT breakdown', async () => {
    const res = await shop.agent.get(`/v1/sales/${saleId}/receipt`).expect(200);
    const r = res.body.receipt;
    expect(r.shop.name).toBe('Kathmandu Kicks');
    expect(r.totals).toMatchObject({
      vatRatePercent: 13,
      vatMinor: 184_048,
      totalMinor: 1_599_800,
    });
    expect(r.totals.taxableMinor + r.totals.vatMinor).toBe(r.totals.totalMinor);
    expect(r.vatInclusive).toBe(true);
    // Bikram Sambat date of the sale, in Nepal time.
    expect(r.issuedAtBs).toBe(isoBs(r.issuedAt));
    expect(r.issuedAtBs).toMatch(/^20[89]\d-(0[1-9]|1[0-2])-\d{2}$/);
  });

  it('keeps stock equal to the ledger after sales and returns', async () => {
    const res = await shop.agent.get('/v1/inventory/reconcile').expect(200);
    expect(res.body).toEqual({ ok: true, mismatches: [] });
  });

  it("keeps another shop out of this shop's sales", async () => {
    const other = await signUpShop(app, 'Other Shoes');
    await other.agent.get(`/v1/sales/${saleId}`).expect(404);
    await other.agent.get(`/v1/sales/${saleId}/receipt`).expect(404);
    await giveBack(other.agent, saleId, { lines: [{ orderLineId: lineId, quantity: 1 }] }).expect(
      404,
    );
    expect((await other.agent.get('/v1/sales').expect(200)).body.items).toHaveLength(0);
    await sell(other.agent, other, {
      lines: [{ variantId: v9, quantity: 1, unitPriceMinor: 100 }],
      payments: [{ method: 'cash', amountMinor: 100 }],
    }).expect(404);
  });
});

describe('customers', () => {
  let app: INestApplication;
  let shop: Shop;

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app);
  });
  afterAll(async () => {
    await app.close();
  });

  it('creates, finds and updates a customer, and links them to a sale', async () => {
    const created = await post(shop, '/v1/customers')
      .send({ name: 'Sita Sharma', phone: '9841234567', footNotes: 'EU 38, wide' })
      .expect(201);
    const id = created.body.customer.id;
    const found = await shop.agent.get('/v1/customers?q=984123').expect(200);
    expect(found.body.items.map((c: { id: string }) => c.id)).toEqual([id]);
    const updated = await shop.agent
      .patch(`/v1/customers/${id}`)
      .set('X-Requested-With', 'ims')
      .send({ marketingConsent: true })
      .expect(200);
    expect(updated.body.customer.marketingConsent).toBe(true);

    const shoe = await createShoe(shop, 'CUST1');
    await move(shop, { variantId: shoe.variants[0]!.id, quantity: 1, reason: 'receipt' }).expect(
      201,
    );
    const sale = await sell(shop.agent, shop, {
      customerId: id,
      lines: [{ variantId: shoe.variants[0]!.id, quantity: 1 }],
      payments: [{ method: 'fonepay', amountMinor: 799_900 }],
    }).expect(201);
    expect(sale.body.sale.customerId).toBe(id);
    const receipt = await shop.agent.get(`/v1/sales/${sale.body.sale.id}/receipt`).expect(200);
    expect(receipt.body.receipt.customer).toEqual({ name: 'Sita Sharma' });
  });

  it('does not write customer details into the audit log', async () => {
    const res = await shop.agent.get('/v1/audit/events?limit=200').expect(200);
    const text = JSON.stringify(res.body.items);
    expect(text).not.toContain('9841234567');
    expect(text).not.toContain('Sita Sharma');
  });

  it('rejects a bad phone number and unknown fields', async () => {
    await post(shop, '/v1/customers').send({ name: 'X', phone: '123' }).expect(400);
    await post(shop, '/v1/customers').send({ name: 'X', tenantId: shop.user.tenantId }).expect(400);
  });

  it('keeps customers per shop', async () => {
    const other = await signUpShop(app);
    expect((await other.agent.get('/v1/customers').expect(200)).body.items).toHaveLength(0);
  });
});
