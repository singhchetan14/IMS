import 'fake-indexeddb/auto';
import { saleTotals, vatFromInclusive } from '@ims/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, type ApiClient } from '../api';
import { basketTotals } from '../lib/basket';
import { DB_NAME, resetOfflineDbConnection } from './db';
import {
  clearTenantData,
  enqueueSale,
  listSales,
  newSaleId,
  queueCounts,
  queuedQuantities,
  retrySale,
  shouldQueue,
  syncQueue,
} from './queue';
import { provisionalReceipt } from './receipt';

const T = '0191d1c4-7c35-7d0a-a1b2-1234567890aa';
const U = '0191d1c4-7c35-7d0a-a1b2-1234567890ab';
const LOC = '0191d1c4-7c35-7d0a-a1b2-1234567890ac';
const V = '0191d1c4-7c35-7d0a-a1b2-1234567890ad';

function body(quantity = 1) {
  return {
    locationId: LOC,
    lines: [{ variantId: V, quantity, unitPriceMinor: 249_900, discountMinor: 0 }],
    payments: [{ method: 'cash' as const, amountMinor: 249_900 * quantity }],
  };
}

async function queue(quantity = 1, userId = U) {
  const id = newSaleId();
  const b = body(quantity);
  await enqueueSale({
    id,
    tenantId: T,
    userId,
    body: b,
    receipt: provisionalReceipt({
      saleId: id,
      shopName: 'Shop',
      locationName: 'Main',
      customerName: null,
      issuedAt: new Date(),
      lines: [
        { sku: 'S-1', description: 'Shoe', quantity, unitPriceMinor: 249_900, discountMinor: 0 },
      ],
      payments: b.payments,
    }),
  });
  // UUIDv7 ids are ordered by time; keep them distinct in the same millisecond.
  await new Promise((r) => setTimeout(r, 2));
  return id;
}

/** A fake server that applies each Idempotency-Key once, like the real API. */
function fakeServer(
  behaviour: (key: string, call: number) => 'ok' | 'drop-after-commit' | ApiError = () => 'ok',
) {
  const recorded = new Map<string, { id: string; number: string }>();
  const calls: string[] = [];
  const api = {
    post: async (_path: string, _body: unknown, extra: { idempotencyKey?: string } = {}) => {
      const key = extra.idempotencyKey!;
      calls.push(key);
      const outcome = behaviour(key, calls.length);
      if (outcome instanceof ApiError) throw outcome;
      if (!recorded.has(key))
        recorded.set(key, { id: `srv-${recorded.size + 1}`, number: `S-${recorded.size + 1}` });
      if (outcome === 'drop-after-commit') {
        throw new ApiError(0, 'NETWORK', 'Cannot reach the server.');
      }
      return { sale: recorded.get(key) };
    },
  } as unknown as ApiClient;
  return { api, calls, recorded };
}

beforeEach(async () => {
  await resetOfflineDbConnection();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});
afterEach(async () => {
  await resetOfflineDbConnection();
});

describe('offline sale queue', () => {
  it('replays queued sales oldest first, each with its own id as the Idempotency-Key', async () => {
    const ids = [await queue(), await queue(), await queue()];
    const server = fakeServer();
    const result = await syncQueue(server.api, { tenantId: T, userId: U });
    expect(result).toMatchObject({ synced: 3, needsAttention: 0 });
    expect(server.calls).toEqual(ids);
    const rows = await listSales(T);
    expect(rows.map((r) => r.status)).toEqual(['synced', 'synced', 'synced']);
    expect(rows[0]!.serverNumber).toBe('S-1');
    expect(rows[0]!.body.note).toMatch(/Sold offline on this device/);
  });

  it('never records a sale twice when the answer was lost after the server saved it', async () => {
    await queue();
    const server = fakeServer((_k, call) => (call === 1 ? 'drop-after-commit' : 'ok'));
    const first = await syncQueue(server.api, { tenantId: T, userId: U });
    expect(first.stoppedBy).toBe('network');
    expect((await listSales(T))[0]!.status).toBe('queued');
    await syncQueue(server.api, { tenantId: T, userId: U });
    expect(server.calls).toHaveLength(2);
    expect(server.recorded.size).toBe(1);
    expect((await listSales(T))[0]!.status).toBe('synced');
  });

  it('keeps a refused sale for a manager and carries on with the next one', async () => {
    const [a, b, c] = [await queue(), await queue(5), await queue()];
    const server = fakeServer((key) =>
      key === b
        ? new ApiError(409, 'INSUFFICIENT_STOCK', 'Not enough stock', { available: 1 })
        : 'ok',
    );
    const result = await syncQueue(server.api, { tenantId: T, userId: U });
    expect(result).toMatchObject({ synced: 2, needsAttention: 1 });
    const rows = await listSales(T);
    expect(rows.find((r) => r.id === b)).toMatchObject({
      status: 'needs_attention',
      lastError: { status: 409, code: 'INSUFFICIENT_STOCK' },
    });
    expect(rows.find((r) => r.id === a)!.status).toBe('synced');
    expect(rows.find((r) => r.id === c)!.status).toBe('synced');
    expect(await queueCounts(T)).toEqual({ queued: 0, needsAttention: 1 });

    // A refused sale is never sent again on its own, only when a manager asks.
    await syncQueue(server.api, { tenantId: T, userId: U });
    expect(server.calls.filter((k) => k === b)).toHaveLength(1);
    await retrySale(b);
    await syncQueue(fakeServer().api, { tenantId: T, userId: U });
    expect((await listSales(T)).find((r) => r.id === b)!.status).toBe('synced');
  });

  it('stops and keeps everything queued when still offline or signed out', async () => {
    await queue();
    await queue();
    const offline = await syncQueue(fakeServer(() => new ApiError(0, 'NETWORK', 'offline')).api, {
      tenantId: T,
      userId: U,
    });
    expect(offline).toMatchObject({ synced: 0, stoppedBy: 'network', remaining: 2 });
    const signedOut = await syncQueue(
      fakeServer(() => new ApiError(401, 'UNAUTHENTICATED', 'Sign in')).api,
      { tenantId: T, userId: U },
    );
    expect(signedOut.stoppedBy).toBe('session');
    expect(await queueCounts(T)).toEqual({ queued: 2, needsAttention: 0 });
  });

  it('only sends the sales of the person who made them', async () => {
    await queue(1, U);
    await queue(1, '0191d1c4-7c35-7d0a-a1b2-1234567890ff');
    const server = fakeServer();
    await syncQueue(server.api, { tenantId: T, userId: U });
    expect(server.calls).toHaveLength(1);
    expect((await queueCounts(T)).queued).toBe(1);
  });

  it('keeps queued sales across an app reload', async () => {
    const id = await queue(2);
    await resetOfflineDbConnection();
    const rows = await listSales(T);
    expect(rows.map((r) => r.id)).toEqual([id]);
    expect((await queuedQuantities(T)).get(V)).toBe(2);
  });

  it('ignores a double tap that queues the same sale id twice', async () => {
    const id = newSaleId();
    const args = {
      id,
      tenantId: T,
      userId: U,
      body: body(),
      receipt: provisionalReceipt({
        saleId: id,
        shopName: 's',
        locationName: null,
        customerName: null,
        issuedAt: new Date(),
        lines: [],
        payments: body().payments,
      }),
    };
    await enqueueSale(args);
    await enqueueSale(args);
    expect(await listSales(T)).toHaveLength(1);
  });

  it('on sign-out forgets synced history but keeps unsynced sales', async () => {
    await queue();
    await syncQueue(fakeServer().api, { tenantId: T, userId: U });
    await queue();
    await clearTenantData(T);
    const rows = await listSales(T);
    expect(rows.map((r) => r.status)).toEqual(['queued']);
  });

  it('queues only on network or gateway errors, not on refusals', () => {
    expect(shouldQueue(new ApiError(0, 'NETWORK', 'x'))).toBe(true);
    expect(shouldQueue(new ApiError(503, 'INTERNAL', 'x'))).toBe(true);
    expect(shouldQueue(new ApiError(409, 'INSUFFICIENT_STOCK', 'x'))).toBe(false);
    expect(shouldQueue(new ApiError(400, 'VALIDATION_FAILED', 'x'))).toBe(false);
  });
});

describe('VAT parity between the till and the server', () => {
  it('provisional receipts use the same totals as the server helper, to the paisa', () => {
    const lines = [
      { sku: 'A', description: 'A', quantity: 1, unitPriceMinor: 799_900, discountMinor: 0 },
      { sku: 'B', description: 'B', quantity: 3, unitPriceMinor: 249_950, discountMinor: 1_001 },
    ];
    const r = provisionalReceipt({
      saleId: newSaleId(),
      shopName: 's',
      locationName: null,
      customerName: null,
      issuedAt: new Date(),
      lines,
      payments: [{ method: 'cash', amountMinor: 1_600_000 }],
    });
    const server = saleTotals(lines);
    expect(r.totals).toMatchObject({
      totalMinor: server.totalMinor,
      vatMinor: server.vatMinor,
      taxableMinor: server.taxableMinor,
    });
    expect(vatFromInclusive(799_900)).toBe(92_024);
    expect(r.totals.changeMinor).toBe(1_600_000 - server.totalMinor);
    expect(r.provisional).toBe(true);
  });

  it('the basket matches the server helper for many random baskets', () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      const items = Array.from({ length: 1 + rand(5) }, (_, k) => {
        const unitPriceMinor = 1 + rand(2_000_000);
        const quantity = 1 + rand(4);
        return {
          variantId: `v${k}`,
          sku: `S${k}`,
          label: 'x',
          unitPriceMinor,
          quantity,
          discountMinor: rand(unitPriceMinor * quantity),
        };
      });
      expect(basketTotals(items)).toEqual(saleTotals(items));
    }
  });
});
