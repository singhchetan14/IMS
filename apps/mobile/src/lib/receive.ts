import type { VariantSummary } from './types';

/**
 * A delivery being received on the phone: one line per item, scanned or typed. Each line owns
 * the Idempotency-Key it is saved with, so retrying after a dropped connection never records the
 * same boxes twice. Changing a line's quantity gives it a new key, because it is a new request.
 */
export interface ReceiveLine {
  variant: VariantSummary;
  quantity: number;
  idempotencyKey: string;
}

export type NewKey = () => string;

export const MAX_LINE_QUANTITY = 100_000;

/** Adds one of an item: increments its line, or starts a new line at the top. */
export function addItem(
  lines: ReceiveLine[],
  variant: VariantSummary,
  newKey: NewKey,
): ReceiveLine[] {
  const existing = lines.find((l) => l.variant.id === variant.id);
  if (!existing) return [{ variant, quantity: 1, idempotencyKey: newKey() }, ...lines];
  return setQuantity(lines, variant.id, existing.quantity + 1, newKey);
}

/** Sets a line's quantity; 0 removes the line. Quantities are clamped to 0..MAX_LINE_QUANTITY. */
export function setQuantity(
  lines: ReceiveLine[],
  variantId: string,
  quantity: number,
  newKey: NewKey,
): ReceiveLine[] {
  const q = Number.isFinite(quantity)
    ? Math.min(MAX_LINE_QUANTITY, Math.max(0, Math.trunc(quantity)))
    : 0;
  if (q === 0) return lines.filter((l) => l.variant.id !== variantId);
  return lines.map((l) =>
    l.variant.id === variantId && l.quantity !== q
      ? { ...l, quantity: q, idempotencyKey: newKey() }
      : l,
  );
}

export function totalUnits(lines: ReceiveLine[]): number {
  return lines.reduce((sum, l) => sum + l.quantity, 0);
}

/** The POST /v1/inventory/movements body for one line (reason `receipt`, always positive). */
export function toMovement(line: ReceiveLine, locationId: string, note?: string) {
  return {
    variantId: line.variant.id,
    locationId,
    quantity: line.quantity,
    reason: 'receipt' as const,
    ...(note?.trim() ? { note: note.trim().slice(0, 500) } : {}),
  };
}

/**
 * Saves every line, one request each, in order. Lines that were saved are dropped from the
 * returned `remaining`; the first failure stops the run so the person sees what is left.
 */
export async function saveLines(
  lines: ReceiveLine[],
  locationId: string,
  post: (body: ReturnType<typeof toMovement>, idempotencyKey: string) => Promise<unknown>,
): Promise<{ saved: number; remaining: ReceiveLine[]; error: unknown }> {
  let saved = 0;
  for (const [i, line] of lines.entries()) {
    try {
      await post(toMovement(line, locationId), line.idempotencyKey);
      saved += line.quantity;
    } catch (error) {
      return { saved, remaining: lines.slice(i), error };
    }
  }
  return { saved, remaining: [], error: null };
}

/** "Black · 42 · Wide" style label used across the app. */
export function variantLabel(v: VariantSummary | null | undefined): string {
  if (!v) return 'Item';
  return [v.styleName, v.color, v.size, v.width].filter(Boolean).join(' · ');
}
