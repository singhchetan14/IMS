import { sizeRunLines, type PurchaseOrderLineInput } from '@ims/shared';
import type { PurchaseOrderLine, PurchaseOrderStatus, Variant } from '../api';
import { parseMoney } from '../lib/money';

export const STATUS_LABEL: Record<PurchaseOrderStatus, string> = {
  draft: 'Draft',
  ordered: 'Ordered',
  partially_received: 'Part received',
  received: 'Received',
  cancelled: 'Cancelled',
};

export interface SizeRunForm {
  color: string;
  sizes: string[];
  quantityPerSize: string;
  unitCost: string;
}

/**
 * Turns the size-run builder into purchase order lines for one style and colour,
 * e.g. sizes 39–44 at 2 pairs each. Returns an error message when the form is not valid.
 */
export function linesFromSizeRun(
  variants: readonly Variant[],
  form: SizeRunForm,
): { lines: PurchaseOrderLineInput[] } | { error: string } {
  const quantity = Number(form.quantityPerSize);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) {
    return { error: 'Enter how many pairs per size' };
  }
  const unitCostMinor = parseMoney(form.unitCost);
  if (unitCostMinor === null) return { error: 'Enter the cost per pair, e.g. 1500' };
  if (form.sizes.length === 0) return { error: 'Pick at least one size' };
  const ofColor = variants.filter((v) => v.active && (!form.color || v.color === form.color));
  const lines = sizeRunLines(ofColor, {
    unitCostMinor,
    defaultQuantity: quantity,
    sizes: form.sizes,
  });
  if (lines.length === 0) return { error: 'No items match those sizes' };
  return { lines };
}

/** Adds lines to a draft, summing quantities when the same item is added twice. */
export function mergeLines(
  current: readonly PurchaseOrderLineInput[],
  added: readonly PurchaseOrderLineInput[],
): PurchaseOrderLineInput[] {
  const out = current.map((l) => ({ ...l }));
  for (const a of added) {
    const existing = out.find((l) => l.variantId === a.variantId);
    if (existing) {
      existing.quantity += a.quantity;
      existing.unitCostMinor = a.unitCostMinor;
    } else {
      out.push({ ...a });
    }
  }
  return out;
}

/** Pre-fills a receive form with everything still outstanding. */
export function outstandingQuantities(lines: readonly PurchaseOrderLine[]): Record<string, string> {
  return Object.fromEntries(lines.map((l) => [l.id, String(l.quantityOutstanding)]));
}

/** Converts the receive form into API lines, skipping blanks and zeros. */
export function receiptLines(
  lines: readonly PurchaseOrderLine[],
  entered: Record<string, string>,
): { lines: { lineId: string; quantity: number }[] } | { error: string } {
  const out: { lineId: string; quantity: number }[] = [];
  for (const l of lines) {
    const raw = (entered[l.id] ?? '').trim();
    if (raw === '' || raw === '0') continue;
    const q = Number(raw);
    if (!Number.isInteger(q) || q < 0) return { error: 'Quantities must be whole numbers' };
    if (q > l.quantityOutstanding) {
      return {
        error: `Only ${l.quantityOutstanding} outstanding for ${l.variant?.sku ?? 'an item'}`,
      };
    }
    out.push({ lineId: l.id, quantity: q });
  }
  if (out.length === 0) return { error: 'Enter at least one quantity' };
  return { lines: out };
}
