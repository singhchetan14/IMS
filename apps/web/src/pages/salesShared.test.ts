import { describe, expect, it } from 'vitest';
import { returnDifference } from './salesShared';

const line = { id: 'l1', quantity: 2, returnedQuantity: 0, lineTotalMinor: 1_599_800 };

describe('returnDifference', () => {
  it('refunds the share of the returned items', () => {
    expect(returnDifference([line], { l1: { quantity: 1, restock: true } }, [])).toMatchObject({
      refundMinor: 799_900,
      owedMinor: 0,
    });
  });

  it('charges only the difference for a dearer exchange', () => {
    const diff = returnDifference([line], { l1: { quantity: 1, restock: true } }, [
      { variantId: 'v2', label: 'Size up', unitPriceMinor: 849_900, quantity: 1 },
    ]);
    expect(diff).toMatchObject({ refundMinor: 0, owedMinor: 50_000 });
  });
});
