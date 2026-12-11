import { describe, expect, it } from 'vitest';
import {
  expandSizeGrid,
  hasPermission,
  recordMovementSchema,
  registerTenantSchema,
} from './index.js';

describe('expandSizeGrid', () => {
  it('builds one variant per colour × size × width with predictable SKUs', () => {
    const variants = expandSizeGrid({
      styleCode: 'RUN100',
      colors: ['Black', 'White'],
      sizes: ['9', '9.5'],
      widths: ['M', 'W'],
    });
    expect(variants).toHaveLength(8);
    expect(variants[0]).toEqual({ sku: 'RUN100-BLA-9-M', color: 'Black', size: '9', width: 'M' });
    expect(new Set(variants.map((v) => v.sku)).size).toBe(8);
  });

  it('omits width when none is given', () => {
    const [first] = expandSizeGrid({ styleCode: 'S1', colors: ['Red'], sizes: ['10'] });
    expect(first).toEqual({ sku: 'S1-RED-10', color: 'Red', size: '10' });
  });
});

describe('recordMovementSchema', () => {
  const base = {
    variantId: '0191d1c4-7c35-7d0a-a1b2-1234567890ab',
    locationId: '0191d1c4-7c35-7d0a-a1b2-1234567890ac',
  };

  it('rejects a receipt with a negative quantity', () => {
    expect(
      recordMovementSchema.safeParse({ ...base, quantity: -1, reason: 'receipt' }).success,
    ).toBe(false);
  });

  it('rejects a sale with a positive quantity', () => {
    expect(recordMovementSchema.safeParse({ ...base, quantity: 1, reason: 'sale' }).success).toBe(
      false,
    );
  });

  it('allows adjustments in either direction but never zero', () => {
    expect(
      recordMovementSchema.safeParse({ ...base, quantity: -3, reason: 'adjustment' }).success,
    ).toBe(true);
    expect(
      recordMovementSchema.safeParse({ ...base, quantity: 0, reason: 'adjustment' }).success,
    ).toBe(false);
  });

  it('rejects unknown fields (mass assignment)', () => {
    expect(
      recordMovementSchema.safeParse({ ...base, quantity: 1, reason: 'receipt', tenantId: 'x' })
        .success,
    ).toBe(false);
  });
});

describe('permissions', () => {
  it('denies by default and grants by role', () => {
    expect(hasPermission([], 'catalog:read')).toBe(false);
    expect(hasPermission(['cashier'], 'inventory:sell')).toBe(true);
    expect(hasPermission(['cashier'], 'inventory:adjust')).toBe(false);
    expect(hasPermission(['auditor'], 'catalog:write')).toBe(false);
    expect(hasPermission(['owner'], 'tenant:manage')).toBe(true);
  });
});

describe('registerTenantSchema', () => {
  it('requires a 12 character password and a clean slug', () => {
    const ok = registerTenantSchema.safeParse({
      businessName: 'Sole Mates',
      tenantSlug: 'Sole-Mates',
      ownerName: 'Ana',
      email: 'Ana@Example.com',
      password: 'correct horse battery',
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.tenantSlug).toBe('sole-mates');
      expect(ok.data.email).toBe('ana@example.com');
    }
    expect(
      registerTenantSchema.safeParse({
        businessName: 'X Shop',
        tenantSlug: 'x-shop',
        ownerName: 'Ana',
        email: 'a@b.co',
        password: 'short',
      }).success,
    ).toBe(false);
  });
});
