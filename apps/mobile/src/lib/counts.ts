import type { CountLine, CountSummary } from './types';

/** Counts a person can scan into from the phone: only those being counted, newest first. */
export function openForCounting(counts: CountSummary[]): CountSummary[] {
  return counts
    .filter((c) => c.status === 'counting')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Lines already counted, sorted by SKU so the list does not jump around between scans. */
export function countedLines(lines: CountLine[]): CountLine[] {
  return lines
    .filter((l) => l.countedQuantity !== null)
    .sort((a, b) => (a.variant?.sku ?? '').localeCompare(b.variant?.sku ?? ''));
}
