import type { INestApplication } from '@nestjs/common';
import { isValidEan13 } from '@ims/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createShoe, idemKey, move, post, signUpShop, startApp, type Shop } from './harness';

function patch(shop: Shop, path: string, etag?: string) {
  const req = shop.agent.patch(path).set('X-Requested-With', 'ims');
  return etag ? req.set('If-Match', etag) : req;
}

describe('catalog editing, archiving and barcodes', () => {
  let app: INestApplication;
  let shop: Shop;

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app);
  });
  afterAll(async () => {
    await app.close();
  });

  it('edits a style with If-Match and records before/after in the audit log', async () => {
    const shoe = await createShoe(shop, 'EDIT1');
    const read = await shop.agent.get(`/v1/catalog/styles/${shoe.id}`).expect(200);
    const etag = read.headers.etag as string;
    expect(etag).toBe(read.body.style.etag);

    const res = await patch(shop, `/v1/catalog/styles/${shoe.id}`, etag)
      .send({ name: 'Runner 100 Pro', priceMinor: 899_900 })
      .expect(200);
    expect(res.body.style).toMatchObject({ name: 'Runner 100 Pro', priceMinor: 899_900 });
    expect(res.headers.etag).not.toBe(etag);

    const audit = await shop.agent.get('/v1/audit/events?limit=200').expect(200);
    const event = audit.body.items.find(
      (e: { action: string }) => e.action === 'catalog.style_updated',
    );
    expect(event.before).toEqual({ name: 'Runner 100', priceMinor: 799_900 });
    expect(event.after).toEqual({ name: 'Runner 100 Pro', priceMinor: 899_900 });
  });

  it('requires If-Match (428) and rejects a stale ETag (412)', async () => {
    const shoe = await createShoe(shop, 'EDIT2');
    const read = await shop.agent.get(`/v1/catalog/styles/${shoe.id}`).expect(200);
    const etag = read.headers.etag as string;

    const missing = await patch(shop, `/v1/catalog/styles/${shoe.id}`)
      .send({ name: 'X' })
      .expect(428);
    expect(missing.body.error.code).toBe('PRECONDITION_REQUIRED');

    await patch(shop, `/v1/catalog/styles/${shoe.id}`, etag)
      .send({ brand: 'Himal Trek' })
      .expect(200);
    const stale = await patch(shop, `/v1/catalog/styles/${shoe.id}`, etag)
      .send({ brand: 'Other' })
      .expect(412);
    expect(stale.body.error.code).toBe('PRECONDITION_FAILED');
  });

  it('edits a variant with its own ETag', async () => {
    const shoe = await createShoe(shop, 'EDIT3');
    const read = await shop.agent.get(`/v1/catalog/styles/${shoe.id}`).expect(200);
    const v = read.body.style.variants[0];
    const res = await patch(shop, `/v1/catalog/variants/${v.id}`, v.etag)
      .send({ color: 'Charcoal', width: 'W' })
      .expect(200);
    expect(res.body.variant).toMatchObject({ color: 'Charcoal', width: 'W' });
  });

  it('adds sizes to an existing style', async () => {
    const shoe = await createShoe(shop, 'EDIT4');
    const res = await post(shop, `/v1/catalog/styles/${shoe.id}/variants`)
      .send({ variants: [{ sku: 'EDIT4-BLA-11', color: 'Black', size: '11' }] })
      .expect(201);
    expect(res.body.variants).toHaveLength(1);
    const read = await shop.agent.get(`/v1/catalog/styles/${shoe.id}`).expect(200);
    expect(read.body.style.variants).toHaveLength(4);
  });

  it('blocks selling, receiving and moving archived items', async () => {
    const shoe = await createShoe(shop, 'ARCH1');
    const variantId = shoe.variants[0]!.id;
    await move(shop, { variantId, quantity: 3, reason: 'receipt' }).expect(201);

    // A purchase order raised before the item is archived.
    const supplier = await post(shop, '/v1/purchasing/suppliers')
      .send({ code: 'SUP1', name: 'Supplier' })
      .expect(201);
    const order = await post(shop, '/v1/purchasing/orders')
      .send({
        supplierId: supplier.body.supplier.id,
        locationId: shop.locationId,
        lines: [{ variantId, quantity: 2, unitCostMinor: 100_000 }],
      })
      .expect(201);
    await post(shop, `/v1/purchasing/orders/${order.body.order.id}/place`).send({}).expect(200);

    const read = await shop.agent.get(`/v1/catalog/styles/${shoe.id}`).expect(200);
    await patch(shop, `/v1/catalog/styles/${shoe.id}`, read.headers.etag as string)
      .send({ active: false })
      .expect(200);
    const after = await shop.agent.get(`/v1/catalog/styles/${shoe.id}`).expect(200);
    expect(after.body.style.variants.every((v: { active: boolean }) => !v.active)).toBe(true);

    await post(shop, '/v1/sales')
      .set('Idempotency-Key', idemKey())
      .send({
        locationId: shop.locationId,
        lines: [{ variantId, quantity: 1 }],
        payments: [{ method: 'cash', amountMinor: 799_900 }],
      })
      .expect(404);
    await post(shop, `/v1/purchasing/orders/${order.body.order.id}/receipts`)
      .set('Idempotency-Key', idemKey())
      .send({ lines: [{ lineId: order.body.order.lines[0].id, quantity: 1 }] })
      .expect(404);
    await move(shop, { variantId, quantity: 1, reason: 'receipt' }).expect(404);

    // Restoring a size of an archived style is refused until the style is restored.
    const v = after.body.style.variants[0];
    await patch(shop, `/v1/catalog/variants/${v.id}`, v.etag).send({ active: true }).expect(409);
  });

  it('assigns valid in-store EAN-13 barcodes only to items without one, continuing the sequence', async () => {
    const shoe = await createShoe(shop, 'BAR1');
    const first = await post(shop, '/v1/catalog/barcodes/assign').send({}).expect(200);
    expect(first.body.assigned.length).toBeGreaterThanOrEqual(3);
    for (const a of first.body.assigned) {
      expect(isValidEan13(a.barcode)).toBe(true);
      expect(a.barcode.startsWith('20')).toBe(true);
    }
    const codes = first.body.assigned.map((a: { barcode: string }) => a.barcode);
    expect(new Set(codes).size).toBe(codes.length);

    const again = await post(shop, '/v1/catalog/barcodes/assign').send({}).expect(200);
    expect(again.body.assigned).toEqual([]);

    await post(shop, `/v1/catalog/styles/${shoe.id}/variants`)
      .send({ variants: [{ sku: 'BAR1-BLA-12', color: 'Black', size: '12' }] })
      .expect(201);
    const next = await post(shop, '/v1/catalog/barcodes/assign').send({}).expect(200);
    expect(next.body.assigned).toHaveLength(1);
    const max = codes
      .map((c: string) => Number(c.slice(2, 12)))
      .sort((a: number, b: number) => b - a)[0];
    expect(Number(next.body.assigned[0].barcode.slice(2, 12))).toBe(max + 1);

    const lookup = await shop.agent.get(`/v1/catalog/lookup/${codes[0]}`).expect(200);
    expect(lookup.body.variant.barcode).toBe(codes[0]);
  });

  it("returns label data with copies, and 404 for another shop's items", async () => {
    const shoe = await createShoe(shop, 'LAB1');
    const ids = shoe.variants.slice(0, 2).map((v) => v.id);
    const res = await shop.agent
      .get(`/v1/catalog/labels?variantIds=${ids.join(',')}&copies=2`)
      .expect(200);
    expect(res.body.items).toHaveLength(4);
    expect(res.body.items[0]).toMatchObject({
      styleName: 'Runner 100',
      priceMinor: 799_900,
      currency: 'NPR',
    });

    const other = await signUpShop(app, 'Other');
    await other.agent.get(`/v1/catalog/labels?variantIds=${ids[0]}`).expect(404);
    const read = await shop.agent.get(`/v1/catalog/styles/${shoe.id}`).expect(200);
    await patch(other, `/v1/catalog/styles/${shoe.id}`, read.headers.etag as string)
      .send({ name: 'Hacked' })
      .expect(404);
  });

  it('only lets catalog:write roles edit', async () => {
    const shoe = await createShoe(shop, 'PERM1');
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
    await cashier
      .patch(`/v1/catalog/styles/${shoe.id}`)
      .set('X-Requested-With', 'ims')
      .set('If-Match', '*')
      .send({ name: 'X' })
      .expect(403);
  });
});
