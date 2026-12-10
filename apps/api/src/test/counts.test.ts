import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createShoe, idemKey, move, post, signUpShop, startApp, type Shop } from './harness';

interface CountLine {
  id: string;
  variantId: string;
  countedQuantity: number | null;
  expectedQuantity: number | null;
  variance: number | null;
  postedVariance: number | null;
  variant: { sku: string } | null;
}
interface CountView {
  id: string;
  number: string;
  status: string;
  showsExpected: boolean;
  summary: { lines: number; counted: number; uncounted: number; netVariance: number | null };
  lines: CountLine[];
}

async function balance(shop: Shop, variantId: string): Promise<number> {
  const res = await shop.agent.get(`/v1/inventory/balances?variantId=${variantId}`).expect(200);
  const row = (res.body.items as { locationId: string; onHand: number }[]).find(
    (r) => r.locationId === shop.locationId,
  );
  return row?.onHand ?? 0;
}

async function startCount(shop: Shop, body: Record<string, unknown> = {}): Promise<CountView> {
  const created = await post(shop, '/v1/counts')
    .send({ locationId: shop.locationId, ...body })
    .expect(201);
  const started = await post(shop, `/v1/counts/${created.body.count.id}/start`).expect(200);
  return started.body.count as CountView;
}

function scan(shop: Shop, countId: string, body: Record<string, unknown>) {
  return post(shop, `/v1/counts/${countId}/lines`).send(body);
}

function postCount(shop: Shop, countId: string, key = idemKey(), body = {}) {
  return post(shop, `/v1/counts/${countId}/post`).set('Idempotency-Key', key).send(body);
}

describe('stock counts', () => {
  let app: INestApplication;
  let shop: Shop;
  let ids: string[];

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app);
    const shoe = await createShoe(shop);
    ids = shoe.variants.map((v) => v.id);
    // Books: size 9 → 10, 9.5 → 6, 10 → 3
    await move(shop, { variantId: ids[0]!, quantity: 10, reason: 'receipt' }).expect(201);
    await move(shop, { variantId: ids[1]!, quantity: 6, reason: 'receipt' }).expect(201);
    await move(shop, { variantId: ids[2]!, quantity: 3, reason: 'receipt' }).expect(201);
  });
  afterAll(async () => {
    await app.close();
  });

  it('posting a count sets balances to the counted quantities', async () => {
    const count = await startCount(shop, { blind: false });
    expect(count.number).toMatch(/^CNT-\d{6}$/);
    expect(count.summary.lines).toBe(3);

    await scan(shop, count.id, { variantId: ids[0], quantity: 8, mode: 'set' }).expect(200);
    // Scan size 9.5 by barcode/SKU one pair at a time.
    for (let i = 0; i < 7; i++) {
      await scan(shop, count.id, { code: 'RUN100-BLA-9.5', quantity: 1 }).expect(200);
    }
    await scan(shop, count.id, { variantId: ids[2], quantity: 3, mode: 'set' }).expect(200);
    await post(shop, `/v1/counts/${count.id}/submit`).expect(200);

    const review = (await shop.agent.get(`/v1/counts/${count.id}`).expect(200)).body
      .count as CountView;
    expect(review.status).toBe('review');
    const bySku = new Map(review.lines.map((l) => [l.variant?.sku, l]));
    expect(bySku.get('RUN100-BLA-9')).toMatchObject({
      countedQuantity: 8,
      expectedQuantity: 10,
      variance: -2,
    });
    expect(bySku.get('RUN100-BLA-9.5')).toMatchObject({
      countedQuantity: 7,
      expectedQuantity: 6,
      variance: 1,
    });
    expect(review.summary.netVariance).toBe(-1);

    const posted = await postCount(shop, count.id).expect(201);
    expect(posted.body.count.status).toBe('posted');
    expect(await balance(shop, ids[0]!)).toBe(8);
    expect(await balance(shop, ids[1]!)).toBe(7);
    expect(await balance(shop, ids[2]!)).toBe(3);

    const ledger = await shop.agent.get(`/v1/inventory/movements?variantId=${ids[0]}`).expect(200);
    expect(ledger.body.items[0]).toMatchObject({
      reason: 'count_correction',
      quantity: -2,
      referenceId: count.number,
    });
  });

  it('applies a retried post only once', async () => {
    const count = await startCount(shop);
    await scan(shop, count.id, { variantId: ids[2], quantity: 5, mode: 'set' }).expect(200);
    await post(shop, `/v1/counts/${count.id}/submit`).expect(200);
    const key = idemKey();
    await postCount(shop, count.id, key).expect(201);
    const retry = await postCount(shop, count.id, key).expect(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(await balance(shop, ids[2]!)).toBe(5);
    await postCount(shop, count.id, key, { zeroUncounted: true }).expect(422);
    await postCount(shop, count.id).expect(409);
  });

  it('hides expected quantities from counters during a blind count', async () => {
    const cashier = {
      name: 'Counter',
      email: 'counter@example.com',
      password: 'counter password 1',
      roles: ['cashier'],
      locationIds: [shop.locationId],
    };
    await post(shop, '/v1/users').send(cashier).expect(201);
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/v1/auth/login')
      .send({ tenantSlug: shop.slug, email: cashier.email, password: cashier.password })
      .expect(200);

    const count = await startCount(shop); // blind by default
    const owner = (await shop.agent.get(`/v1/counts/${count.id}`).expect(200)).body
      .count as CountView;
    expect(owner.showsExpected).toBe(false);
    expect(owner.lines.every((l) => l.expectedQuantity === null)).toBe(true);

    const res = await agent
      .post(`/v1/counts/${count.id}/lines`)
      .set('X-Requested-With', 'ims')
      .send({ variantId: ids[0], quantity: 8 })
      .expect(200);
    expect(res.body.line.expectedQuantity).toBeNull();
    expect(res.body.line.variance).toBeNull();
    await agent.post(`/v1/counts/${count.id}/submit`).set('X-Requested-With', 'ims').expect(200);

    // Still hidden from the cashier in review; visible to the owner, who may adjust stock.
    const asCashier = (await agent.get(`/v1/counts/${count.id}`).expect(200)).body
      .count as CountView;
    expect(asCashier.lines.every((l) => l.expectedQuantity === null)).toBe(true);
    const asOwner = (await shop.agent.get(`/v1/counts/${count.id}`).expect(200)).body
      .count as CountView;
    expect(asOwner.showsExpected).toBe(true);

    // A cashier can count but not post.
    await agent
      .post(`/v1/counts/${count.id}/post`)
      .set('X-Requested-With', 'ims')
      .set('Idempotency-Key', idemKey())
      .send({})
      .expect(403);
    await post(shop, `/v1/counts/${count.id}/cancel`).expect(200);
  });

  it('keeps sales made during the count (variance against the book at count time)', async () => {
    const before = await balance(shop, ids[0]!); // 8
    const count = await startCount(shop);
    // Counter finds 7 on the shelf: one pair is missing.
    await scan(shop, count.id, { variantId: ids[0], quantity: 7, mode: 'set' }).expect(200);
    // After the shelf was counted, the till sells 2 pairs.
    await move(shop, { variantId: ids[0]!, quantity: -2, reason: 'sale' }).expect(201);
    await post(shop, `/v1/counts/${count.id}/submit`).expect(200);
    await postCount(shop, count.id).expect(201);
    // Book was 8 at count time, counted 7 → −1; the 2 sold later are still deducted.
    expect(await balance(shop, ids[0]!)).toBe(before - 1 - 2);
  });

  it('treats uncounted items as zero only when asked', async () => {
    const count = await startCount(shop, { scope: 'variants', variantIds: [ids[1], ids[2]] });
    expect(count.summary.lines).toBe(2);
    await scan(shop, count.id, { variantId: ids[1], quantity: 7, mode: 'set' }).expect(200);
    await post(shop, `/v1/counts/${count.id}/submit`).expect(200);
    await postCount(shop, count.id, idemKey(), { zeroUncounted: true }).expect(201);
    expect(await balance(shop, ids[2]!)).toBe(0);
  });

  it('refuses scans before start and after submit', async () => {
    const created = await post(shop, '/v1/counts')
      .send({ locationId: shop.locationId })
      .expect(201);
    await scan(shop, created.body.count.id, { variantId: ids[0], quantity: 1 }).expect(409);
    await post(shop, `/v1/counts/${created.body.count.id}/start`).expect(200);
    await post(shop, `/v1/counts/${created.body.count.id}/submit`).expect(200);
    await scan(shop, created.body.count.id, { variantId: ids[0], quantity: 1 }).expect(409);
    await post(shop, `/v1/counts/${created.body.count.id}/reopen`).expect(200);
    await scan(shop, created.body.count.id, { variantId: ids[0], quantity: 1 }).expect(200);
    await post(shop, `/v1/counts/${created.body.count.id}/cancel`).expect(200);
  });

  it('isolates counts between shops', async () => {
    const other = await signUpShop(app, 'Other Shop');
    const count = await startCount(shop);
    await other.agent.get(`/v1/counts/${count.id}`).expect(404);
    await scan(other, count.id, { variantId: ids[0], quantity: 1 }).expect(404);
    await post(other, '/v1/counts').send({ locationId: shop.locationId }).expect(404);
    expect((await other.agent.get('/v1/counts').expect(200)).body.items).toHaveLength(0);
    await post(shop, `/v1/counts/${count.id}/cancel`).expect(200);
  });

  it('keeps every balance equal to its ledger', async () => {
    const res = await shop.agent.get('/v1/inventory/reconcile').expect(200);
    expect(res.body).toEqual({ ok: true, mismatches: [] });
  });

  it('counts a retried "add" scan with the same Idempotency-Key only once (SEC-16)', async () => {
    const count = await startCount(shop, { blind: false });
    const key = idemKey();
    const first = await scan(shop, count.id, { code: 'RUN100-BLA-10', quantity: 1 })
      .set('Idempotency-Key', key)
      .expect(200);
    expect(first.body.line.countedQuantity).toBe(1);
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const retry = await scan(shop, count.id, { code: 'RUN100-BLA-10', quantity: 1 })
      .set('Idempotency-Key', key)
      .expect(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.line.countedQuantity).toBe(1);

    // Two retries racing each other still count once.
    const raceKey = idemKey();
    const raced = await Promise.all(
      [1, 2, 3].map(() =>
        scan(shop, count.id, { code: 'RUN100-BLA-10', quantity: 1 }).set(
          'Idempotency-Key',
          raceKey,
        ),
      ),
    );
    expect(raced.map((r) => r.status)).toEqual([200, 200, 200]);
    const view = (await shop.agent.get(`/v1/counts/${count.id}`).expect(200)).body
      .count as CountView;
    expect(view.lines.find((l) => l.variantId === ids[2])?.countedQuantity).toBe(2);

    // The same key with a different scan is refused, not silently replayed.
    await scan(shop, count.id, { code: 'RUN100-BLA-10', quantity: 5 })
      .set('Idempotency-Key', key)
      .expect(422);
    // Without a key, scans still add up as before.
    const plain = await scan(shop, count.id, { code: 'RUN100-BLA-10', quantity: 1 }).expect(200);
    expect(plain.body.line.countedQuantity).toBe(3);
    await post(shop, `/v1/counts/${count.id}/cancel`).expect(200);
  });
});
