import { describe, expect, it } from 'vitest';
import {
  agingBucket,
  labelsQuerySchema,
  sellThroughPercent,
  sellThroughQuerySchema,
  updateStyleSchema,
} from './index.js';

describe('report helpers', () => {
  it('buckets ages', () => {
    expect([0, 30, 31, 60, 61, 90, 91, 400].map(agingBucket)).toEqual([
      '0-30',
      '0-30',
      '31-60',
      '31-60',
      '61-90',
      '61-90',
      '90+',
      '90+',
    ]);
  });

  it('computes sell-through', () => {
    expect(sellThroughPercent(3, 2, 10)).toBe(25);
    expect(sellThroughPercent(1, 0, 3)).toBe(33.3);
    expect(sellThroughPercent(0, 0, 0)).toBeNull();
  });

  it('validates report and label queries', () => {
    expect(sellThroughQuerySchema.safeParse({ from: '2026-02-01', to: '2026-01-01' }).success).toBe(
      false,
    );
    const ok = sellThroughQuerySchema.parse({ from: '2026-01-01', to: '2026-01-31' });
    expect(ok).toMatchObject({ groupBy: 'variant', format: 'json' });
    const id = '0191d1c4-7c35-7d0a-a1b2-1234567890ab';
    expect(labelsQuerySchema.parse({ variantIds: `${id}, ${id}` }).variantIds).toEqual([id, id]);
    expect(labelsQuerySchema.safeParse({ variantIds: 'nope' }).success).toBe(false);
  });

  it('requires at least one field when updating a style', () => {
    expect(updateStyleSchema.safeParse({}).success).toBe(false);
    expect(updateStyleSchema.safeParse({ brand: null }).success).toBe(true);
    expect(updateStyleSchema.safeParse({ tenantId: 'x' }).success).toBe(false);
  });
});
