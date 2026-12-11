import { locationAllowed, type StockBalance } from '@ims/shared';
import type { ApiClient, Style, VariantSummary } from '../api';
import { qs } from '../api';
import { offlineDb, type CatalogSnapshot } from './db';

const STYLE_LIMIT = 200;
const BALANCE_LIMIT = 500;

/**
 * Downloads the till's catalog and stock for one location and keeps it on the device.
 * `scope` is the signed-in user's outlets (null = every location): a store user's device
 * never downloads, or reads back, stock for an outlet they are not assigned to (#27).
 */
export async function refreshSnapshot(
  api: ApiClient,
  tenantId: string,
  locationId: string,
  scope: readonly string[] | null = null,
): Promise<CatalogSnapshot> {
  if (!locationAllowed(scope, locationId)) {
    throw new Error('This outlet is not one of yours.');
  }
  const [styles, balances] = await Promise.all([
    api.get<{ items: Style[] }>(`/v1/catalog/styles${qs({ limit: STYLE_LIMIT })}`),
    api.get<{ items: StockBalance[] }>(
      `/v1/inventory/balances${qs({ locationId, limit: BALANCE_LIMIT })}`,
    ),
  ]);
  const snapshot: CatalogSnapshot = {
    key: `${tenantId}:${locationId}`,
    tenantId,
    locationId,
    fetchedAt: new Date().toISOString(),
    styles: styles.items.filter((s) => s.active !== false),
    balances: balances.items.map(stripBalance),
    truncated: styles.items.length >= STYLE_LIMIT || balances.items.length >= BALANCE_LIMIT,
  };
  const db = await offlineDb();
  await db.put('snapshots', snapshot);
  return snapshot;
}

export async function readSnapshot(
  tenantId: string,
  locationId: string,
  scope: readonly string[] | null = null,
): Promise<CatalogSnapshot | undefined> {
  if (!locationAllowed(scope, locationId)) return undefined;
  const db = await offlineDb();
  return db.get('snapshots', `${tenantId}:${locationId}`);
}

export interface LocalMatch {
  style: Style;
  variant: Style['variants'][number];
}

/** Finds an item by barcode or SKU in the device copy (case-insensitive SKU). */
export function findByCode(snapshot: CatalogSnapshot, code: string): LocalMatch | null {
  const wanted = code.trim();
  const upper = wanted.toUpperCase();
  for (const style of snapshot.styles) {
    for (const variant of style.variants) {
      if (!variant.active) continue;
      if (variant.barcode === wanted || variant.sku.toUpperCase() === upper) {
        return { style, variant };
      }
    }
  }
  return null;
}

/** Searches styles by name or code in the device copy, like the server search. */
export function searchStyles(snapshot: CatalogSnapshot, q: string, limit = 20): Style[] {
  const needle = q.trim().toLowerCase();
  if (needle.length < 2) return [];
  return snapshot.styles
    .filter((s) => s.name.toLowerCase().includes(needle) || s.code.toLowerCase().includes(needle))
    .slice(0, limit);
}

/** Stock still available on the device copy after the sales queued on this device. */
export function localAvailable(
  snapshot: CatalogSnapshot,
  variantId: string,
  queuedQuantity = 0,
): number | null {
  const b = snapshot.balances.find((x) => x.variantId === variantId);
  if (!b) return null;
  return b.available - queuedQuantity;
}

export function toVariantSummary(m: LocalMatch): VariantSummary {
  return {
    id: m.variant.id,
    styleId: m.style.id,
    styleName: m.style.name,
    sku: m.variant.sku,
    color: m.variant.color,
    size: m.variant.size,
    width: m.variant.width,
    barcode: m.variant.barcode,
    active: m.variant.active,
  };
}

function stripBalance(b: StockBalance): StockBalance {
  return {
    variantId: b.variantId,
    locationId: b.locationId,
    onHand: b.onHand,
    reserved: b.reserved,
    available: b.available,
  };
}
