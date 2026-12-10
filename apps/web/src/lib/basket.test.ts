import { describe, expect, it } from 'vitest';
import { basketReducer, basketTotals, buildPayment, type BasketItem } from './basket';

const shoe = { variantId: 'v1', sku: 'RUN-9', label: 'Runner 9', unitPriceMinor: 799_900 };

describe('basket', () => {
  it('adds one more when the same item is scanned again', () => {
    let items: BasketItem[] = [];
    items = basketReducer(items, { type: 'add', item: shoe });
    items = basketReducer(items, { type: 'add', item: shoe });
    expect(items).toHaveLength(1);
    expect(items[0]!.quantity).toBe(2);
  });

  it('removes a line when its quantity reaches zero and caps discounts', () => {
    let items = basketReducer([], { type: 'add', item: shoe });
    items = basketReducer(items, {
      type: 'setDiscount',
      variantId: 'v1',
      discountMinor: 9_999_999,
    });
    expect(items[0]!.discountMinor).toBe(799_900);
    items = basketReducer(items, { type: 'setQuantity', variantId: 'v1', quantity: 0 });
    expect(items).toEqual([]);
  });

  it('computes 13% VAT-inclusive totals like the server', () => {
    const items = basketReducer(basketReducer([], { type: 'add', item: shoe }), {
      type: 'add',
      item: shoe,
    });
    expect(basketTotals(items)).toMatchObject({ totalMinor: 1_599_800, vatMinor: 184_048 });
  });

  it('only lets cash be over-tendered', () => {
    expect(buildPayment('cash', 1000, 2000)).toEqual({ method: 'cash', amountMinor: 2000 });
    expect(buildPayment('esewa', 1000, 2000, ' ESW-1 ')).toEqual({
      method: 'esewa',
      amountMinor: 1000,
      reference: 'ESW-1',
    });
    expect(buildPayment('cash', 1000, null)).toEqual({ method: 'cash', amountMinor: 1000 });
  });
});
