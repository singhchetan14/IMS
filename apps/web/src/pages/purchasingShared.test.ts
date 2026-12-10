import { describe, expect, it } from 'vitest';
import type { PurchaseOrderLine, Variant } from '../api';
import { linesFromSizeRun, mergeLines, receiptLines } from './purchasingShared';

const variants: Variant[] = ['38', '39', '40', '41'].flatMap((size) =>
  ['Black', 'Brown'].map((color) => ({
    id: `${color}-${size}`,
    styleId: 's',
    sku: `S-${color}-${size}`,
    color,
    size,
    width: null,
    barcode: null,
    active: true,
  })),
);

describe('linesFromSizeRun', () => {
  it('builds lines for one colour and the chosen sizes', () => {
    const res = linesFromSizeRun(variants, {
      color: 'Black',
      sizes: ['39', '40'],
      quantityPerSize: '2',
      unitCost: '1,500',
    });
    expect(res).toEqual({
      lines: [
        { variantId: 'Black-39', quantity: 2, unitCostMinor: 150_000 },
        { variantId: 'Black-40', quantity: 2, unitCostMinor: 150_000 },
      ],
    });
  });

  it('explains what is wrong', () => {
    expect(
      linesFromSizeRun(variants, { color: '', sizes: [], quantityPerSize: '2', unitCost: '1' }),
    ).toEqual({
      error: 'Pick at least one size',
    });
    expect(
      linesFromSizeRun(variants, { color: '', sizes: ['39'], quantityPerSize: '0', unitCost: '1' }),
    ).toHaveProperty('error');
    expect(
      linesFromSizeRun(variants, {
        color: '',
        sizes: ['39'],
        quantityPerSize: '1',
        unitCost: 'abc',
      }),
    ).toHaveProperty('error');
  });
});

describe('mergeLines', () => {
  it('sums the same item instead of duplicating it', () => {
    const a = [{ variantId: 'x', quantity: 1, unitCostMinor: 100 }];
    const merged = mergeLines(a, [
      { variantId: 'x', quantity: 2, unitCostMinor: 120 },
      { variantId: 'y', quantity: 1, unitCostMinor: 50 },
    ]);
    expect(merged).toEqual([
      { variantId: 'x', quantity: 3, unitCostMinor: 120 },
      { variantId: 'y', quantity: 1, unitCostMinor: 50 },
    ]);
    expect(a[0]!.quantity).toBe(1);
  });
});

describe('receiptLines', () => {
  const lines = [
    { id: 'l1', quantityOutstanding: 3, variant: { sku: 'A' } },
    { id: 'l2', quantityOutstanding: 0, variant: { sku: 'B' } },
  ] as unknown as PurchaseOrderLine[];

  it('skips blanks and refuses more than outstanding', () => {
    expect(receiptLines(lines, { l1: '2', l2: '' })).toEqual({
      lines: [{ lineId: 'l1', quantity: 2 }],
    });
    expect(receiptLines(lines, { l1: '4' })).toEqual({ error: 'Only 3 outstanding for A' });
    expect(receiptLines(lines, {})).toEqual({ error: 'Enter at least one quantity' });
  });
});
