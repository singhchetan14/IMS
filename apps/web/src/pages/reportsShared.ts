import type { SellThroughRow } from '../api';

export type ReportTab = 'sell-through' | 'stock-aging' | 'broken-size-runs';

/** First day of the Nepali-time month containing `today` (YYYY-MM-DD). */
export function monthStart(today: string): string {
  return `${today.slice(0, 8)}01`;
}

/** Label for a sell-through row given how it is grouped. */
export function rowLabel(r: SellThroughRow): string {
  if (r.sku) return `${r.styleName ?? ''} · ${r.color ?? ''} ${r.size ?? ''}`.trim();
  if (r.color) return `${r.styleName ?? ''} · ${r.color}`;
  if (r.styleName) return r.styleName;
  return `Size ${r.size ?? '?'}`;
}

export function percent(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1)}%`;
}

/** Same-origin CSV link for a report, keeping the current filters. */
export function csvHref(
  baseUrl: string,
  path: string,
  params: Record<string, string | undefined>,
): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
  sp.set('format', 'csv');
  return `${baseUrl}${path}?${sp.toString()}`;
}
