import { describe, expect, it } from 'vitest';
import {
  countLineInputSchema,
  countVariance,
  createCountSchema,
  createTransferSchema,
  hasPermission,
} from './index.js';

const loc = '0191d1c4-7c35-7d0a-a1b2-1234567890ab';
const loc2 = '0191d1c4-7c35-7d0a-a1b2-1234567890ac';

describe('counts schemas', () => {
  it('needs a category or items for scoped counts', () => {
    expect(createCountSchema.safeParse({ locationId: loc }).success).toBe(true);
    expect(createCountSchema.safeParse({ locationId: loc, scope: 'category' }).success).toBe(false);
    expect(createCountSchema.safeParse({ locationId: loc, scope: 'variants' }).success).toBe(false);
  });

  it('takes either an item id or a code, not both', () => {
    expect(countLineInputSchema.safeParse({ code: 'ABC', quantity: 1 }).success).toBe(true);
    expect(countLineInputSchema.safeParse({ quantity: 1 }).success).toBe(false);
    expect(countLineInputSchema.safeParse({ code: 'A', variantId: loc, quantity: 1 }).success).toBe(
      false,
    );
  });

  it('computes variance as counted minus expected', () => {
    expect(countVariance(7, 10)).toBe(-3);
    expect(countVariance(null, 10)).toBeNull();
  });
});

describe('transfer schemas', () => {
  it('rejects same-location transfers and duplicate items', () => {
    const line = { variantId: loc, quantity: 1 };
    expect(
      createTransferSchema.safeParse({ fromLocationId: loc, toLocationId: loc2, lines: [line] })
        .success,
    ).toBe(true);
    expect(
      createTransferSchema.safeParse({ fromLocationId: loc, toLocationId: loc, lines: [line] })
        .success,
    ).toBe(false);
    expect(
      createTransferSchema.safeParse({
        fromLocationId: loc,
        toLocationId: loc2,
        lines: [line, line],
      }).success,
    ).toBe(false);
  });
});

describe('count and transfer permissions', () => {
  it('lets cashiers count but not manage or post', () => {
    expect(hasPermission(['cashier'], 'counts:count')).toBe(true);
    expect(hasPermission(['cashier'], 'counts:manage')).toBe(false);
    expect(hasPermission(['cashier'], 'transfers:manage')).toBe(false);
    expect(hasPermission(['warehouse'], 'transfers:manage')).toBe(true);
    expect(hasPermission(['auditor'], 'counts:manage')).toBe(false);
  });
});
