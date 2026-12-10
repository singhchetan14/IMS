import { describe, expect, it } from 'vitest';
import type { CountLine, TransferLine } from '../api';
import { formatVariance, receiveLines, sortForReview } from './countsShared';

const line = (sku: string, counted: number | null, variance: number | null): CountLine => ({
  id: sku,
  variantId: sku,
  variant: {
    id: sku,
    styleId: 's',
    styleName: 'S',
    sku,
    color: 'Black',
    size: '9',
    width: null,
    barcode: null,
    active: true,
  },
  inScope: true,
  countedQuantity: counted,
  countedAt: null,
  expectedQuantity: counted === null ? null : counted - (variance ?? 0),
  variance,
  postedVariance: null,
});

describe('sortForReview', () => {
  it('puts differences first, then uncounted, then matches', () => {
    const sorted = sortForReview([
      line('A', 5, 0),
      line('B', null, null),
      line('C', 3, -1),
      line('D', 9, 4),
    ]);
    expect(sorted.map((l) => l.id)).toEqual(['D', 'C', 'B', 'A']);
  });
});

describe('formatVariance', () => {
  it('shows a sign', () => {
    expect(formatVariance(2)).toBe('+2');
    expect(formatVariance(-1)).toBe('-1');
    expect(formatVariance(null)).toBe('–');
  });
});

describe('receiveLines', () => {
  const lines: TransferLine[] = [
    {
      id: 'l1',
      variantId: 'v',
      variant: null,
      quantityRequested: 5,
      quantityShipped: 5,
      quantityReceived: 0,
      quantityShort: 0,
    },
  ];
  it('treats empty as arrived in full and sends only short lines', () => {
    expect(receiveLines(lines, {})).toEqual({ lines: [] });
    expect(receiveLines(lines, { l1: '5' })).toEqual({ lines: [] });
    expect(receiveLines(lines, { l1: '3' })).toEqual({ lines: [{ lineId: 'l1', quantity: 3 }] });
  });
  it('rejects more than shipped', () => {
    expect(receiveLines(lines, { l1: '6' })).toHaveProperty('error');
  });
});
