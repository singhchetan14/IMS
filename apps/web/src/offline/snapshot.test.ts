import { describe, expect, it, vi } from 'vitest';
import type { Style } from '../api';
import type { CatalogSnapshot } from './db';
import {
  findByCode,
  localAvailable,
  readSnapshot,
  refreshSnapshot,
  searchStyles,
} from './snapshot';
import { rememberedUser, rememberUser } from './session';

const style: Style = {
  id: 's1',
  code: 'RUN100',
  name: 'Kathmandu Runner',
  brand: null,
  category: null,
  sizeSystem: 'EU',
  priceMinor: 249_900,
  currency: 'NPR',
  active: true,
  createdAt: '2026-12-10T00:00:00Z',
  variants: [
    {
      id: 'v1',
      styleId: 's1',
      sku: 'RUN100-BLA-41',
      color: 'Black',
      size: '41',
      width: null,
      barcode: '2000000000015',
      active: true,
    },
    {
      id: 'v2',
      styleId: 's1',
      sku: 'RUN100-BLA-42',
      color: 'Black',
      size: '42',
      width: null,
      barcode: null,
      active: false,
    },
  ],
};
const snap: CatalogSnapshot = {
  key: 't:l',
  tenantId: 't',
  locationId: 'l',
  fetchedAt: '2026-12-10T00:00:00Z',
  styles: [style],
  balances: [{ variantId: 'v1', locationId: 'l', onHand: 3, reserved: 0, available: 3 }],
  truncated: false,
};

describe('device copy of the catalog', () => {
  it('finds items by barcode or SKU, never archived ones', () => {
    expect(findByCode(snap, '2000000000015')?.variant.id).toBe('v1');
    expect(findByCode(snap, 'run100-bla-41')?.variant.id).toBe('v1');
    expect(findByCode(snap, 'RUN100-BLA-42')).toBeNull();
    expect(findByCode(snap, 'nope')).toBeNull();
  });

  it('searches by name or style code from two letters', () => {
    expect(searchStyles(snap, 'runner')).toHaveLength(1);
    expect(searchStyles(snap, 'run1')).toHaveLength(1);
    expect(searchStyles(snap, 'r')).toHaveLength(0);
  });

  it('subtracts sales queued on the device from local stock', () => {
    expect(localAvailable(snap, 'v1', 2)).toBe(1);
    expect(localAvailable(snap, 'unknown')).toBeNull();
  });
});

describe('remembered user', () => {
  it('stores the profile only, and can be forgotten', () => {
    const user = {
      id: 'u',
      tenantId: 't',
      tenantSlug: 'shop',
      name: 'Ana',
      email: 'a@example.com',
      roles: ['cashier' as const],
      locationIds: ['main'],
    };
    rememberUser(user);
    expect(rememberedUser()).toEqual(user);
    expect(localStorage.getItem('ims.lastUser')).not.toMatch(/token|password/i);
    rememberUser(null);
    expect(rememberedUser()).toBeNull();
  });
});

describe('outlet scope on the device', () => {
  it("never downloads or reads back another outlet's stock", async () => {
    const get = vi.fn();
    const api = { get } as unknown as Parameters<typeof refreshSnapshot>[0];
    await expect(refreshSnapshot(api, 't', 'other', ['main'])).rejects.toThrow(/not one of yours/);
    expect(get).not.toHaveBeenCalled();
    await expect(readSnapshot('t', 'other', ['main'])).resolves.toBeUndefined();
  });
});
