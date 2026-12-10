import { recordMovementSchema } from '@ims/shared';
import { describe, expect, it, vi } from 'vitest';
import { addItem, saveLines, setQuantity, toMovement, totalUnits, variantLabel } from './receive';
import type { VariantSummary } from './types';

const variant = (id: string): VariantSummary => ({
  id,
  styleId: '0193b0a0-0000-7000-8000-000000000001',
  styleName: 'Runner',
  sku: `RUN-${id.slice(-2)}`,
  color: 'Black',
  size: '42',
  width: null,
  barcode: null,
  active: true,
});
const A = variant('0193b0a0-0000-7000-8000-0000000000aa');
const B = variant('0193b0a0-0000-7000-8000-0000000000bb');
const LOC = '0193b0a0-0000-7000-8000-0000000000cc';

function keys() {
  let n = 0;
  return () => `key-${String(++n).padStart(4, '0')}`;
}

describe('receive lines', () => {
  it('merges scans of the same item and puts new items on top', () => {
    const k = keys();
    let lines = addItem([], A, k);
    lines = addItem(lines, B, k);
    lines = addItem(lines, A, k);
    expect(lines.map((l) => [l.variant.id, l.quantity])).toEqual([
      [B.id, 1],
      [A.id, 2],
    ]);
    expect(totalUnits(lines)).toBe(3);
  });

  it('gives a line a new idempotency key when its quantity changes, not otherwise', () => {
    const k = keys();
    const lines = addItem([], A, k);
    const same = setQuantity(lines, A.id, 1, k);
    expect(same[0]!.idempotencyKey).toBe(lines[0]!.idempotencyKey);
    const changed = setQuantity(lines, A.id, 5, k);
    expect(changed[0]!.quantity).toBe(5);
    expect(changed[0]!.idempotencyKey).not.toBe(lines[0]!.idempotencyKey);
  });

  it('removes a line at zero and clamps silly numbers', () => {
    const k = keys();
    const lines = addItem([], A, k);
    expect(setQuantity(lines, A.id, 0, k)).toEqual([]);
    expect(setQuantity(lines, A.id, Number.NaN, k)).toEqual([]);
    expect(setQuantity(lines, A.id, 10_000_000, k)[0]!.quantity).toBe(100_000);
    expect(setQuantity(lines, A.id, 2.7, k)[0]!.quantity).toBe(2);
  });

  it('builds a body the API accepts as a receipt', () => {
    const [line] = addItem([], A, keys());
    const body = toMovement(line!, LOC, '  invoice 12 ');
    expect(body).toEqual({
      variantId: A.id,
      locationId: LOC,
      quantity: 1,
      reason: 'receipt',
      note: 'invoice 12',
    });
    expect(recordMovementSchema.safeParse(body).success).toBe(true);
    expect('note' in toMovement(line!, LOC, '  ')).toBe(false);
  });

  it('saves in order and keeps what failed, with its key, for a retry', async () => {
    const k = keys();
    const lines = addItem(addItem(addItem([], A, k), A, k), B, k); // B×1, A×2
    const post = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('offline'));
    const r = await saveLines(lines, LOC, post);
    expect(r.saved).toBe(1);
    expect(r.remaining).toEqual([lines[1]]);
    expect((r.error as Error).message).toBe('offline');
    expect(post).toHaveBeenNthCalledWith(1, toMovement(lines[0]!, LOC), lines[0]!.idempotencyKey);
    expect(post).toHaveBeenNthCalledWith(2, toMovement(lines[1]!, LOC), lines[1]!.idempotencyKey);

    const retry = await saveLines(r.remaining, LOC, vi.fn().mockResolvedValue({}));
    expect(retry).toEqual({ saved: 2, remaining: [], error: null });
  });

  it('labels variants', () => {
    expect(variantLabel(A)).toBe('Runner · Black · 42');
    expect(variantLabel(null)).toBe('Item');
  });
});
