import { describe, expect, it } from 'vitest';
import { createPurchaseOrderSchema, lineVat, purchaseTotals, sizeRunLines } from './index.js';

describe('purchase VAT', () => {
  it('computes 13% per line, rounded half-up to the paisa', () => {
    expect(lineVat(1, 100)).toBe(13);
    // 3 × Rs 12.35 = 3705 paisa → 481.65 → 482
    expect(lineVat(3, 1235)).toBe(482);
    // 1 × 50 paisa → 6.5 → 7 (half-up)
    expect(lineVat(1, 50)).toBe(7);
    expect(lineVat(1, 0)).toBe(0);
  });

  it('sums lines into subtotal, VAT and total', () => {
    expect(
      purchaseTotals([
        { quantity: 12, unitCostMinor: 250_000 },
        { quantity: 3, unitCostMinor: 1235 },
      ]),
    ).toEqual({ subtotalMinor: 3_003_705, vatMinor: 390_482, totalMinor: 3_394_187 });
  });
});

describe('sizeRunLines', () => {
  const variants = ['38', '39', '40', '41', '42', '43', '44', '45'].map((size) => ({
    id: `00000000-0000-7000-8000-0000000000${size}`,
    size,
  }));

  it('builds a 39–44 size run at 2 pairs each', () => {
    const lines = sizeRunLines(variants, {
      unitCostMinor: 150_000,
      defaultQuantity: 2,
      sizes: ['39', '40', '41', '42', '43', '44'],
    });
    expect(lines).toHaveLength(6);
    expect(lines.every((l) => l.quantity === 2 && l.unitCostMinor === 150_000)).toBe(true);
  });

  it('uses per-size quantities and drops zeros', () => {
    const lines = sizeRunLines(variants, {
      unitCostMinor: 100,
      quantities: { '40': 3, '41': 0, '42': 1 },
    });
    expect(lines.map((l) => l.quantity)).toEqual([3, 1]);
  });
});

describe('createPurchaseOrderSchema', () => {
  it('rejects the same item twice', () => {
    const line = {
      variantId: '0191d1c4-7c35-7d0a-a1b2-1234567890ab',
      quantity: 1,
      unitCostMinor: 1,
    };
    expect(
      createPurchaseOrderSchema.safeParse({
        supplierId: '0191d1c4-7c35-7d0a-a1b2-1234567890ac',
        locationId: '0191d1c4-7c35-7d0a-a1b2-1234567890ad',
        lines: [line, line],
      }).success,
    ).toBe(false);
  });
});
