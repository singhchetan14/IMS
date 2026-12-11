import { describe, expect, it } from 'vitest';
import {
  addDays,
  defaultRuleSchema,
  kathmanduDate,
  kathmanduDayRange,
  ruleValuesSchema,
  suggestedQuantity,
} from './index.js';

describe('suggestedQuantity', () => {
  it('fills up to max, counting stock on order', () => {
    expect(suggestedQuantity({ max: 6, available: 1, onOrder: 2 })).toBe(3);
  });
  it('is never negative', () => {
    expect(suggestedQuantity({ max: 6, available: 5, onOrder: 4 })).toBe(0);
  });
  it('rounds up to whole case packs', () => {
    expect(suggestedQuantity({ max: 10, available: 1, onOrder: 0, casePack: 12 })).toBe(12);
    expect(suggestedQuantity({ max: 30, available: 1, onOrder: 0, casePack: 12 })).toBe(36);
  });
});

describe('Kathmandu day', () => {
  it('starts at 18:15 UTC the previous evening', () => {
    const { start, end } = kathmanduDayRange('2026-12-11');
    expect(start.toISOString()).toBe('2026-12-10T18:15:00.000Z');
    expect(end.toISOString()).toBe('2026-12-11T18:15:00.000Z');
  });
  it('rolls over at 18:15 UTC', () => {
    expect(kathmanduDate(new Date('2026-12-10T18:14:59Z'))).toBe('2026-12-10');
    expect(kathmanduDate(new Date('2026-12-10T18:15:00Z'))).toBe('2026-12-11');
  });
  it('adds days across month ends', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
  });
});

describe('rule validation', () => {
  it('rejects a reorder point above max and max below min', () => {
    expect(ruleValuesSchema.safeParse({ min: 0, max: 4, reorderPoint: 5 }).success).toBe(false);
    expect(ruleValuesSchema.safeParse({ min: 5, max: 4, reorderPoint: 1 }).success).toBe(false);
    expect(ruleValuesSchema.safeParse({ min: 1, max: 6, reorderPoint: 2 }).success).toBe(true);
    expect(defaultRuleSchema.safeParse({ reorderPoint: 3, max: 2 }).success).toBe(false);
  });
});
