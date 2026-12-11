import { describe, expect, it } from 'vitest';
import { countedLines, openForCounting } from './counts';
import type { CountLine, CountSummary } from './types';

const count = (id: string, status: CountSummary['status'], createdAt: string): CountSummary => ({
  id,
  number: `CNT-${id}`,
  locationId: 'loc',
  scope: 'all',
  category: null,
  blind: false,
  status,
  createdAt,
});

describe('counts helpers', () => {
  it('lists only counts being counted, newest first', () => {
    const r = openForCounting([
      count('1', 'counting', '2026-12-01T00:00:00Z'),
      count('2', 'draft', '2026-12-02T00:00:00Z'),
      count('3', 'counting', '2026-12-03T00:00:00Z'),
      count('4', 'posted', '2026-12-04T00:00:00Z'),
    ]);
    expect(r.map((c) => c.id)).toEqual(['3', '1']);
  });

  it('shows counted lines sorted by SKU', () => {
    const line = (id: string, sku: string, counted: number | null): CountLine => ({
      id,
      variantId: id,
      variant: {
        id,
        styleId: 's',
        styleName: 'S',
        sku,
        color: 'c',
        size: '1',
        width: null,
        barcode: null,
        active: true,
      },
      countedQuantity: counted,
      expectedQuantity: null,
    });
    const r = countedLines([line('a', 'B-2', 1), line('b', 'A-1', 3), line('c', 'C-3', null)]);
    expect(r.map((l) => l.id)).toEqual(['b', 'a']);
  });
});
