import type { CountLine, CountStatus, TransferLine, TransferStatus } from '../api';

export const COUNT_STATUS_LABEL: Record<CountStatus, string> = {
  draft: 'Draft',
  counting: 'Counting',
  review: 'In review',
  posted: 'Posted',
  cancelled: 'Cancelled',
};

export const TRANSFER_STATUS_LABEL: Record<TransferStatus, string> = {
  requested: 'Requested',
  approved: 'Approved',
  in_transit: 'In transit',
  received: 'Received',
  cancelled: 'Cancelled',
};

/** Lines with a difference first (largest first), then uncounted, then matching lines. */
export function sortForReview(lines: readonly CountLine[]): CountLine[] {
  const rank = (l: CountLine) =>
    l.countedQuantity === null ? 1 : l.variance !== null && l.variance !== 0 ? 0 : 2;
  return [...lines].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Math.abs(b.variance ?? 0) - Math.abs(a.variance ?? 0) ||
      (a.variant?.sku ?? '').localeCompare(b.variant?.sku ?? ''),
  );
}

export function formatVariance(v: number | null): string {
  if (v === null) return '–';
  return v > 0 ? `+${v}` : String(v);
}

/**
 * Builds the receive body from typed quantities. Empty fields mean "arrived in full";
 * returns an error for anything that is not a whole number between 0 and the shipped amount.
 */
export function receiveLines(
  lines: readonly TransferLine[],
  typed: Record<string, string>,
): { lines: { lineId: string; quantity: number }[] } | { error: string } {
  const out: { lineId: string; quantity: number }[] = [];
  for (const line of lines) {
    const raw = typed[line.id]?.trim();
    if (!raw) continue;
    const q = Number(raw);
    if (!Number.isInteger(q) || q < 0 || q > line.quantityShipped) {
      return { error: `Enter 0 to ${line.quantityShipped} for ${line.variant?.sku ?? 'an item'}` };
    }
    if (q !== line.quantityShipped) out.push({ lineId: line.id, quantity: q });
  }
  return { lines: out };
}
