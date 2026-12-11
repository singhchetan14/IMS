import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createShoe, idemKey, post, signUpShop, startApp, type Shop } from './harness';

const CSV = [
  'Style Code,Product Name,Brand,Category,Colour,Size,Barcode,MRP,Qty',
  'HT1,Himal Trek,Himal,Hiking,Black,40,2001234500007,"Rs 4,500",3',
  'HT1,Himal Trek,Himal,Hiking,Black,41,,4500,2',
  'HT1,Himal Trek,Himal,Hiking,Brown,41,,4500,',
  'KR2,Kathmandu Runner,KR,Running,कालो,42,,रु २९९९,१',
].join('\r\n');

function commit(shop: Shop, body: object, key = idemKey()) {
  return post(shop, '/v1/catalog/import/commit').set('Idempotency-Key', key).send(body);
}

async function preview(shop: Shop, csv: string) {
  return post(shop, '/v1/catalog/import/preview').send({ csv }).expect(200);
}

async function balanceOf(shop: Shop, sku: string): Promise<number | undefined> {
  const res = await shop.agent.get('/v1/inventory/balances?limit=500').expect(200);
  return res.body.items.find((b: { variant: { sku: string } }) => b.variant.sku === sku)?.onHand;
}

describe('product import', () => {
  let app: INestApplication;
  let shop: Shop;

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app);
  });
  afterAll(async () => {
    await app.close();
  });

  it('previews: suggests the mapping, shows what will happen, saves nothing', async () => {
    const res = await preview(shop, CSV);
    expect(res.body.mapping).toMatchObject({
      styleCode: 0,
      name: 1,
      color: 4,
      size: 5,
      price: 7,
      quantity: 8,
    });
    expect(res.body.errors).toEqual([]);
    expect(res.body.validRows).toBe(4);
    expect(res.body.rows.map((r: { status: string }) => r.status)).toEqual([
      'new_style',
      'new_style',
      'new_style',
      'new_style',
    ]);
    expect(res.body.summary).toMatchObject({ stylesCreated: 2, variantsCreated: 4, stockUnits: 6 });
    const styles = await shop.agent.get('/v1/catalog/styles').expect(200);
    expect(styles.body.items).toHaveLength(0);
  });

  it('needs a location for opening stock', async () => {
    const { body } = await preview(shop, CSV);
    const res = await commit(shop, { csv: CSV, mapping: body.mapping }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('imports styles, sizes and opening stock in one go, with one audit event', async () => {
    const { body } = await preview(shop, CSV);
    const res = await commit(shop, {
      csv: CSV,
      mapping: body.mapping,
      locationId: shop.locationId,
    }).expect(201);
    expect(res.body).toEqual({
      summary: {
        stylesCreated: 2,
        stylesUpdated: 0,
        variantsCreated: 4,
        variantsExisting: 0,
        stockLines: 3,
        stockUnits: 6,
      },
      replayed: false,
    });
    const styles = (await shop.agent.get('/v1/catalog/styles').expect(200)).body.items;
    const kr = styles.find((s: { code: string }) => s.code === 'KR2');
    expect(kr).toMatchObject({ name: 'Kathmandu Runner', priceMinor: 299_900, currency: 'NPR' });
    expect(kr.variants[0]).toMatchObject({ sku: 'KR2-C1-42', color: 'कालो', size: '42' });
    expect(await balanceOf(shop, 'HT1-BLA-40')).toBe(3);
    expect(await balanceOf(shop, 'KR2-C1-42')).toBe(1);
    const lookup = await shop.agent.get('/v1/catalog/lookup/2001234500007').expect(200);
    expect(lookup.body.variant.sku).toBe('HT1-BLA-40');
    const audit = (await shop.agent.get('/v1/audit/events?limit=200').expect(200)).body.items;
    expect(audit.filter((e: { action: string }) => e.action === 'catalog.imported')).toHaveLength(
      1,
    );
    expect((await shop.agent.get('/v1/inventory/reconcile').expect(200)).body.ok).toBe(true);
  });

  it('applies a retried commit once', async () => {
    const other = await signUpShop(app);
    const { body } = await preview(other, CSV);
    const key = idemKey();
    const payload = { csv: CSV, mapping: body.mapping, locationId: other.locationId };
    await commit(other, payload, key).expect(201);
    const retry = await commit(other, payload, key).expect(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(await balanceOf(other, 'HT1-BLA-40')).toBe(3);
  });

  it('adds new sizes to existing styles, updates details and never deletes', async () => {
    const csv = [
      'Style Code,Product Name,Colour,Size,MRP',
      'HT1,Himal Trek Pro,Black,42,4800',
      'HT1,Himal Trek Pro,Black,40,4800',
    ].join('\n');
    const pv = await preview(shop, csv);
    expect(pv.body.rows.map((r: { status: string }) => r.status)).toEqual(['new_size', 'existing']);
    const res = await commit(shop, { csv, mapping: pv.body.mapping }).expect(201);
    expect(res.body.summary).toMatchObject({
      stylesUpdated: 1,
      variantsCreated: 1,
      variantsExisting: 1,
    });
    const styles = (await shop.agent.get('/v1/catalog/styles?q=HT1').expect(200)).body.items;
    expect(styles[0]).toMatchObject({ name: 'Himal Trek Pro', priceMinor: 480_000 });
    expect(styles[0].variants.map((v: { sku: string }) => v.sku)).toEqual([
      'HT1-BLA-40',
      'HT1-BLA-41',
      'HT1-BLA-42',
      'HT1-BRO-41',
    ]);
  });

  it('reports a barcode that another product already uses, and refuses to commit it', async () => {
    await createShoe(shop, 'X9');
    const csv = ['Code,Name,Colour,Size,Barcode', 'ZZ1,Zed,Red,40,2001234500007'].join('\n');
    const pv = await preview(shop, csv);
    expect(pv.body.errors).toEqual([
      { line: 2, field: 'barcode', message: 'Barcode already used by HT1-BLA-40' },
    ]);
    const res = await commit(shop, { csv, mapping: pv.body.mapping }).expect(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('refuses a file with row errors', async () => {
    const csv = ['Name,Colour,Size,Price', 'Good,Red,40,100', 'Bad,,41,abc'].join('\n');
    const pv = await preview(shop, csv);
    expect(pv.body.errors.map((e: { field: string }) => e.field)).toEqual(['color', 'price']);
    const res = await commit(shop, { csv, mapping: pv.body.mapping }).expect(400);
    expect(res.body.error.details).toHaveLength(2);
  });

  it('keeps shops apart: the same codes in another shop are new there', async () => {
    const other = await signUpShop(app);
    const pv = await preview(other, CSV);
    expect(pv.body.rows.every((r: { status: string }) => r.status === 'new_style')).toBe(true);
  });

  it('is only for roles that can edit the catalog', async () => {
    const cashier = {
      name: 'Cash',
      email: `cash-${Date.now()}@example.com`,
      password: 'cashier password 1',
      roles: ['cashier'],
      locationIds: [shop.locationId],
    };
    await post(shop, '/v1/users').send(cashier).expect(201);
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/v1/auth/login')
      .send({ tenantSlug: shop.slug, email: cashier.email, password: cashier.password })
      .expect(200);
    await agent
      .post('/v1/catalog/import/preview')
      .set('X-Requested-With', 'ims')
      .send({ csv: CSV })
      .expect(403);
  });

  it('imports 1,000 rows with opening stock in well under 30 seconds', async () => {
    const big = await signUpShop(app);
    const lines = ['Style Code,Name,Colour,Size,Price,Qty'];
    for (let s = 0; s < 100; s++) {
      for (let size = 36; size < 46; size++) lines.push(`ST${s},Style ${s},Black,${size},2500,2`);
    }
    const csv = lines.join('\n');
    const started = Date.now();
    const pv = await preview(big, csv);
    expect(pv.body.validRows).toBe(1000);
    const res = await commit(big, {
      csv,
      mapping: pv.body.mapping,
      locationId: big.locationId,
    }).expect(201);
    const seconds = (Date.now() - started) / 1000;
    expect(res.body.summary).toMatchObject({
      stylesCreated: 100,
      variantsCreated: 1000,
      stockUnits: 2000,
    });
    expect(seconds).toBeLessThan(30);
    expect((await big.agent.get('/v1/inventory/reconcile').expect(200)).body.ok).toBe(true);
  }, 60_000);

  it('accepts files over the normal 1 MB request limit on the import route only', async () => {
    const lines = ['Name,Colour,Size,Note'];
    const filler = 'x'.repeat(400);
    for (let i = 0; i < 3000; i++) lines.push(`Big ${i % 50},Black,${i},${filler}`);
    const csv = lines.join('\n');
    expect(csv.length).toBeGreaterThan(1_100_000);
    await preview(shop, csv);
    // Other routes keep the 1 MB limit.
    const res = await post(shop, '/v1/inventory/locations').send({
      code: 'X',
      name: csv,
      type: 'store',
    });
    expect(res.status).toBe(413);
  });
});
