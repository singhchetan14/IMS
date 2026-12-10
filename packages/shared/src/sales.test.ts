import { describe, expect, it } from 'vitest';
import {
  createCustomerSchema,
  divRoundHalfUp,
  paymentInputSchema,
  proportionalShare,
  saleTotals,
  vatFromInclusive,
} from './index.js';

describe('VAT (13%, inclusive)', () => {
  it('extracts VAT from an inclusive price, rounding half up', () => {
    expect(vatFromInclusive(799_900)).toBe(92_024); // 799900 × 13 / 113 = 92023.89
    expect(vatFromInclusive(11_300)).toBe(1_300);
    expect(vatFromInclusive(0)).toBe(0);
    expect(divRoundHalfUp(5, 2)).toBe(3);
    expect(divRoundHalfUp(-5, 2)).toBe(-3);
  });

  it('sums per-line VAT and keeps totals consistent', () => {
    const t = saleTotals([
      { quantity: 2, unitPriceMinor: 249_900, discountMinor: 0 },
      { quantity: 1, unitPriceMinor: 799_900, discountMinor: 10_000 },
    ]);
    expect(t.subtotalMinor).toBe(1_299_700);
    expect(t.discountMinor).toBe(10_000);
    expect(t.totalMinor).toBe(1_289_700);
    expect(t.vatMinor).toBe(vatFromInclusive(499_800) + vatFromInclusive(789_900));
    expect(t.taxableMinor + t.vatMinor).toBe(t.totalMinor);
  });

  it('splits a line for partial returns without rounding drift', () => {
    const parts = [0, 1, 2].map((done) => proportionalShare(1000, 3, done, 1));
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
  });
});

describe('customer and payment validation', () => {
  it('accepts Nepal mobile and landline numbers', () => {
    expect(createCustomerSchema.safeParse({ name: 'Sita', phone: '9841234567' }).success).toBe(
      true,
    );
    expect(createCustomerSchema.safeParse({ name: 'Ram', phone: '+977 9812345678' }).success).toBe(
      true,
    );
    expect(createCustomerSchema.safeParse({ name: 'Hari', phone: '01-4412345' }).success).toBe(
      true,
    );
    expect(createCustomerSchema.safeParse({ name: 'X', phone: '12345' }).success).toBe(false);
  });

  it('refuses card numbers in payment references', () => {
    expect(
      paymentInputSchema.safeParse({
        method: 'card',
        amountMinor: 100,
        reference: '4242 4242 4242 4242',
      }).success,
    ).toBe(false);
    expect(
      paymentInputSchema.safeParse({ method: 'esewa', amountMinor: 100, reference: 'ESW-0001A' })
        .success,
    ).toBe(true);
  });
});
