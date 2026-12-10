import type { CreateSaleInput } from '@ims/shared';
import { uuidv7 } from 'uuidv7';
import { ApiError, type ApiClient, type Receipt, type Sale } from '../api';
import { offlineDb, type QueuedSale, type QueuedSaleError } from './db';

/** Synced sales are kept a while as a local history, then pruned. */
const KEEP_SYNCED_MS = 7 * 24 * 60 * 60 * 1000;

/** A new sale id, made on the device. Time-ordered, so the queue replays in selling order. */
export function newSaleId(): string {
  return uuidv7();
}

export async function enqueueSale(args: {
  id: string;
  tenantId: string;
  userId: string;
  body: CreateSaleInput;
  receipt: Receipt;
  now?: Date;
}): Promise<QueuedSale> {
  const createdAt = (args.now ?? new Date()).toISOString();
  const sale: QueuedSale = {
    id: args.id,
    tenantId: args.tenantId,
    userId: args.userId,
    createdAt,
    // The note tells the back office when the sale really happened.
    body: {
      ...args.body,
      note: [args.body.note, `Sold offline on this device at ${createdAt} (id ${args.id})`]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 500),
    },
    status: 'queued',
    attempts: 0,
    receipt: args.receipt,
  };
  const db = await offlineDb();
  // Same id twice (double tap) keeps the first copy.
  const existing = await db.get('sales', sale.id);
  if (existing) return existing;
  await db.put('sales', sale);
  return sale;
}

export async function listSales(tenantId: string): Promise<QueuedSale[]> {
  const db = await offlineDb();
  const rows = await db.getAllFromIndex('sales', 'byTenant', tenantId);
  return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export interface QueueCounts {
  queued: number;
  needsAttention: number;
}

export async function queueCounts(tenantId: string): Promise<QueueCounts> {
  const rows = await listSales(tenantId);
  return {
    queued: rows.filter((r) => r.status === 'queued').length,
    needsAttention: rows.filter((r) => r.status === 'needs_attention').length,
  };
}

/** Units of each item sold on this device and not yet on the server (for local stock). */
export async function queuedQuantities(tenantId: string): Promise<Map<string, number>> {
  const totals = new Map<string, number>();
  for (const s of await listSales(tenantId)) {
    if (s.status === 'synced') continue;
    for (const l of s.body.lines) {
      totals.set(l.variantId, (totals.get(l.variantId) ?? 0) + l.quantity);
    }
  }
  return totals;
}

export interface SyncResult {
  synced: number;
  needsAttention: number;
  remaining: number;
  /** Why the run stopped early: still offline, server trouble, or signed out. */
  stoppedBy?: 'network' | 'server' | 'session';
}

/**
 * Sends queued sales to the server, oldest first, each with its own id as the Idempotency-Key,
 * so a sale that reached the server before the connection dropped is never recorded twice.
 * A sale the server refuses (for example not enough stock) is kept for a manager to review:
 * it is never silently dropped.
 */
export async function syncQueue(
  api: ApiClient,
  who: { tenantId: string; userId: string },
  now: () => Date = () => new Date(),
): Promise<SyncResult> {
  const db = await offlineDb();
  const result: SyncResult = { synced: 0, needsAttention: 0, remaining: 0 };
  const pending = (await listSales(who.tenantId)).filter(
    (s) => s.status === 'queued' && s.userId === who.userId,
  );

  for (let i = 0; i < pending.length; i++) {
    const sale = pending[i]!;
    const attemptAt = now().toISOString();
    try {
      const { sale: saved } = await api.post<{ sale: Sale }>('/v1/sales', sale.body, {
        idempotencyKey: sale.id,
      });
      await db.put('sales', {
        ...sale,
        status: 'synced',
        attempts: sale.attempts + 1,
        lastAttemptAt: attemptAt,
        lastError: undefined,
        serverSaleId: saved.id,
        serverNumber: saved.number,
        syncedAt: attemptAt,
      });
      result.synced++;
    } catch (err) {
      const error = toQueuedError(err);
      const transient = error.status === 0 || error.status >= 500 || error.status === 429;
      const session = error.status === 401;
      await db.put('sales', {
        ...sale,
        status: transient || session ? 'queued' : 'needs_attention',
        attempts: sale.attempts + 1,
        lastAttemptAt: attemptAt,
        lastError: error,
      });
      if (transient || session) {
        result.stoppedBy = session ? 'session' : error.status === 0 ? 'network' : 'server';
        result.remaining = pending.length - i;
        break;
      }
      result.needsAttention++;
    }
  }
  await pruneSynced(who.tenantId, now());
  return result;
}

/** A manager sends a "needs attention" sale again, for example after receiving stock. */
export async function retrySale(id: string): Promise<void> {
  const db = await offlineDb();
  const sale = await db.get('sales', id);
  if (sale && sale.status === 'needs_attention') {
    await db.put('sales', { ...sale, status: 'queued' });
  }
}

/** A manager removes a sale that was handled another way (for example refunded in cash). */
export async function discardSale(id: string): Promise<void> {
  const db = await offlineDb();
  await db.delete('sales', id);
}

/** On sign-out: forget the shop's catalog copy and synced history; keep unsynced sales. */
export async function clearTenantData(tenantId: string): Promise<void> {
  const db = await offlineDb();
  const tx = db.transaction(['snapshots', 'sales'], 'readwrite');
  for (const key of await tx.objectStore('snapshots').getAllKeys()) {
    if (String(key).startsWith(`${tenantId}:`)) await tx.objectStore('snapshots').delete(key);
  }
  for (const s of await tx.objectStore('sales').index('byTenant').getAll(tenantId)) {
    if (s.status === 'synced') await tx.objectStore('sales').delete(s.id);
  }
  await tx.done;
}

async function pruneSynced(tenantId: string, now: Date): Promise<void> {
  const db = await offlineDb();
  for (const s of await listSales(tenantId)) {
    if (
      s.status === 'synced' &&
      s.syncedAt &&
      now.getTime() - Date.parse(s.syncedAt) > KEEP_SYNCED_MS
    ) {
      await db.delete('sales', s.id);
    }
  }
}

function toQueuedError(err: unknown): QueuedSaleError {
  if (err instanceof ApiError) {
    return { status: err.status, code: err.code, message: err.message, details: err.details };
  }
  return { status: 0, code: 'NETWORK', message: (err as Error)?.message ?? 'Unknown error' };
}

/** True when a failed sale should be kept on the device and sent later. */
export function shouldQueue(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.status === 0 || err.status === 502 || err.status === 503 || err.status === 504)
  );
}
