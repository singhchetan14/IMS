import type { CreateSaleInput } from '@ims/shared';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { StockBalance } from '@ims/shared';
import type { Receipt, Style } from '../api';

/**
 * What the till keeps on the device so it can sell without internet.
 * Only what a cashier needs: the catalog and stock of one location, and sales not yet synced.
 * Never tokens or passwords: the session stays in HttpOnly cookies.
 */
export interface CatalogSnapshot {
  /** `${tenantId}:${locationId}` */
  key: string;
  tenantId: string;
  locationId: string;
  fetchedAt: string;
  styles: Style[];
  balances: StockBalance[];
  /** True when the shop has more items than one download holds (see ADR 0006). */
  truncated: boolean;
}

export type QueuedSaleStatus = 'queued' | 'needs_attention' | 'synced';

export interface QueuedSaleError {
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

export interface QueuedSale {
  /** UUIDv7 made on the device: time-ordered, and the Idempotency-Key sent to the server. */
  id: string;
  tenantId: string;
  userId: string;
  createdAt: string;
  body: CreateSaleInput;
  status: QueuedSaleStatus;
  attempts: number;
  lastAttemptAt?: string;
  lastError?: QueuedSaleError;
  serverSaleId?: string;
  serverNumber?: string;
  syncedAt?: string;
  /** Provisional receipt printed while offline. */
  receipt: Receipt;
}

interface OfflineDb extends DBSchema {
  snapshots: { key: string; value: CatalogSnapshot };
  sales: { key: string; value: QueuedSale; indexes: { byTenant: string } };
}

export type OfflineDatabase = IDBPDatabase<OfflineDb>;

export const DB_NAME = 'ims-offline';

let dbPromise: Promise<OfflineDatabase> | null = null;

export function offlineDb(): Promise<OfflineDatabase> {
  dbPromise ??= openDB<OfflineDb>(DB_NAME, 1, {
    upgrade(db) {
      db.createObjectStore('snapshots', { keyPath: 'key' });
      const sales = db.createObjectStore('sales', { keyPath: 'id' });
      sales.createIndex('byTenant', 'tenantId');
    },
  });
  return dbPromise;
}

/** For tests: forget the open connection so a "reload" opens the database again. */
export async function resetOfflineDbConnection(): Promise<void> {
  const db = await dbPromise;
  db?.close();
  dbPromise = null;
}
