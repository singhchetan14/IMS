import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nepalToday } from '../modules/reports/reports.service';
import { createShoe, idemKey, move, post, signUpShop, startApp, type Shop } from './harness';

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

describe('reports', () => {
  let app: INestApplication;
  let shop: Shop;
  let shoe: Awaited<ReturnType<typeof createShoe>>;
  const today = nepalToday();

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app);
    // Runner 100, Black, sizes 9 / 9.5 / 10.
    shoe = await createShoe(shop, 'REP1');
    const [v9, v95, v10] = shoe.variants.map((v) => v.id) as [string, string, string];
    await move(shop, { variantId: v9, quantity: 10, reason: 'receipt' }).expect(201);
    await move(shop, { variantId: v95, quantity: 4, reason: 'receipt' }).expect(201);
    await move(shop, { variantId: v10, quantity: 6, reason: 'receipt' }).expect(201);
    // Sell 3 × size 9 and all 4 × size 9.5 through the till; one size 9 comes back.
    const sale = await post(shop, '/v1/sales')
      .set('Idempotency-Key', idemKey())
      .send({
        locationId: shop.locationId,
        lines: [
          { variantId: v9, quantity: 3 },
          { variantId: v95, quantity: 4 },
        ],
        payments: [{ method: 'cash', amountMinor: 7 * 799_900 }],
      })
      .expect(201);
    const line9 = sale.body.sale.lines.find((l: { variantId: string }) => l.variantId === v9);
    await post(shop, `/v1/sales/${sale.body.sale.id}/returns`)
      .set('Idempotency-Key', idemKey())
      .send({ lines: [{ orderLineId: line9.id, quantity: 1, restock: true }] })
      .expect(201);
    await move(shop, { variantId: v10, quantity: -1, reason: 'damage' }).expect(201);
  });
  afterAll(async () => {
    await app.close();
  });

  it('computes sell-through per variant for today', async () => {
    const res = await shop.agent
      .get(`/v1/reports/sell-through?from=${today}&to=${today}`)
      .expect(200);
    const bySku = Object.fromEntries(res.body.items.map((r: { sku: string }) => [r.sku, r]));
    expect(bySku['REP1-BLA-9']).toMatchObject({
      opening: 0,
      received: 10,
      sold: 2,
      closing: 8,
      sellThroughPercent: 20,
    });
    expect(bySku['REP1-BLA-9.5']).toMatchObject({
      received: 4,
      sold: 4,
      closing: 0,
      sellThroughPercent: 100,
    });
    // Damage is not a sale.
    expect(bySku['REP1-BLA-10']).toMatchObject({
      received: 6,
      sold: 0,
      closing: 5,
      sellThroughPercent: 0,
    });
  });

  it('groups by style and counts earlier stock as opening', async () => {
    const style = await shop.agent
      .get(`/v1/reports/sell-through?from=${today}&to=${today}&groupBy=style`)
      .expect(200);
    expect(style.body.items).toHaveLength(1);
    expect(style.body.items[0]).toMatchObject({
      received: 20,
      sold: 6,
      closing: 13,
      sellThroughPercent: 30,
    });

    const tomorrow = addDays(today, 1);
    const later = await shop.agent
      .get(`/v1/reports/sell-through?from=${tomorrow}&to=${tomorrow}&groupBy=style`)
      .expect(200);
    expect(later.body.items[0]).toMatchObject({
      opening: 13,
      received: 0,
      sold: 0,
      closing: 13,
      sellThroughPercent: 0,
    });

    const bySize = await shop.agent
      .get(`/v1/reports/sell-through?from=${today}&to=${today}&groupBy=size`)
      .expect(200);
    expect(bySize.body.items.map((r: { size: string }) => r.size).sort()).toEqual([
      '10',
      '9',
      '9.5',
    ]);
  });

  it('buckets stock by days since it was last received', async () => {
    const now = await shop.agent.get('/v1/reports/stock-aging').expect(200);
    expect(now.body.asOf).toBe(today);
    expect(now.body.totals).toEqual({ '0-30': 13, '31-60': 0, '61-90': 0, '90+': 0 });
    expect(now.body.rows.every((r: { ageDays: number }) => r.ageDays === 0)).toBe(true);
    // Size 9.5 sold out, so it does not appear.
    expect(now.body.rows.map((r: { sku: string }) => r.sku).sort()).toEqual([
      'REP1-BLA-10',
      'REP1-BLA-9',
    ]);

    const in45 = await shop.agent
      .get(`/v1/reports/stock-aging?asOf=${addDays(today, 45)}`)
      .expect(200);
    expect(in45.body.totals['31-60']).toBe(13);
    const in100 = await shop.agent
      .get(`/v1/reports/stock-aging?asOf=${addDays(today, 100)}`)
      .expect(200);
    expect(in100.body.rows[0]).toMatchObject({ ageDays: 100, bucket: '90+' });
  });

  it('finds broken size runs', async () => {
    const res = await shop.agent.get('/v1/reports/broken-size-runs?coreSizes=9,9.5,10').expect(200);
    expect(res.body.items).toEqual([
      expect.objectContaining({
        styleCode: 'REP1',
        color: 'Black',
        coreSizes: ['9', '9.5', '10'],
        inStock: ['9', '10'],
        missing: ['9.5'],
      }),
    ]);
    // Default core sizes drop the smallest and largest: only 9.5 is core, and it is
    // missing with nothing else in stock, so the run is simply sold out, not broken.
    const defaults = await shop.agent.get('/v1/reports/broken-size-runs').expect(200);
    expect(defaults.body.items).toEqual([]);
  });

  it('exports CSV with formula injection neutralised', async () => {
    await post(shop, '/v1/catalog/styles')
      .send({
        code: 'EVIL1',
        name: '=HYPERLINK("http://evil.example","click")',
        priceMinor: 1000,
        variants: [{ sku: 'EVIL1-X', color: '@Red', size: '40' }],
      })
      .expect(201);
    const evil = (await shop.agent.get('/v1/catalog/styles?q=EVIL1').expect(200)).body.items[0];
    await move(shop, { variantId: evil.variants[0].id, quantity: 1, reason: 'receipt' }).expect(
      201,
    );

    const res = await shop.agent
      .get(`/v1/reports/sell-through?from=${today}&to=${today}&format=csv`)
      .expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="sell-through-/);
    expect(res.text.charCodeAt(0)).toBe(0xfeff);
    expect(res.text).toContain(`"'=HYPERLINK(""http://evil.example"",""click"")"`);
    expect(res.text).toContain("'@Red");
    expect(res.text).not.toMatch(/(^|,)=HYPERLINK/m);

    const aging = await shop.agent.get('/v1/reports/stock-aging?format=csv').expect(200);
    expect(aging.text.split('\r\n')[0]).toContain('Age (days)');
  });

  it('keeps each shop to its own figures and needs reports:read', async () => {
    const other = await signUpShop(app, 'Other');
    const res = await other.agent
      .get(`/v1/reports/sell-through?from=${today}&to=${today}`)
      .expect(200);
    expect(res.body.items).toEqual([]);
    expect((await other.agent.get('/v1/reports/stock-aging').expect(200)).body.rows).toEqual([]);
    expect((await other.agent.get('/v1/reports/broken-size-runs').expect(200)).body.items).toEqual(
      [],
    );

    const email = `cashier-${Date.now()}@example.com`;
    await post(shop, '/v1/users')
      .send({
        name: 'C',
        email,
        password: 'cashier password long',
        roles: ['cashier'],
        locationIds: [shop.locationId],
      })
      .expect(201);
    const { default: request } = await import('supertest');
    const cashier = request.agent(app.getHttpServer());
    await cashier
      .post('/v1/auth/login')
      .send({ tenantSlug: shop.slug, email, password: 'cashier password long' })
      .expect(200);
    await cashier.get('/v1/reports/stock-aging').expect(403);
  });

  it('validates the period', async () => {
    await shop.agent.get(`/v1/reports/sell-through?from=${today}&to=2000-01-01`).expect(400);
    await shop.agent.get('/v1/reports/sell-through?from=nope&to=nope').expect(400);
  });
});
