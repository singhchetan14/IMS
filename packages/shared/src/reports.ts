import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const format = z.enum(['json', 'csv']).default('json');

export const SELL_THROUGH_GROUPS = ['variant', 'style', 'color', 'size'] as const;

/** Sell-through for a period: units sold ÷ (stock at the start + units received). */
export const sellThroughQuerySchema = z
  .object({
    from: isoDate,
    to: isoDate,
    locationId: z.uuid().optional(),
    groupBy: z.enum(SELL_THROUGH_GROUPS).default('variant'),
    format,
  })
  .refine((v) => v.from <= v.to, { message: '`from` must be on or before `to`', path: ['from'] });
export type SellThroughQuery = z.infer<typeof sellThroughQuerySchema>;

export const AGING_BUCKETS = ['0-30', '31-60', '61-90', '90+'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export const stockAgingQuerySchema = z.object({
  locationId: z.uuid().optional(),
  /** Age is measured up to this date (default today). */
  asOf: isoDate.optional(),
  format,
});
export type StockAgingQuery = z.infer<typeof stockAgingQuerySchema>;

export const brokenSizeRunsQuerySchema = z.object({
  locationId: z.uuid().optional(),
  /**
   * Comma-separated core sizes (default: the middle of each style's own size range, i.e.
   * every size except the smallest and largest).
   */
  coreSizes: z
    .string()
    .max(200)
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .optional(),
  format,
});
export type BrokenSizeRunsQuery = z.infer<typeof brokenSizeRunsQuerySchema>;

/** Days between the last receipt and `asOf`, bucketed. */
export function agingBucket(days: number): AgingBucket {
  if (days <= 30) return '0-30';
  if (days <= 60) return '31-60';
  if (days <= 90) return '61-90';
  return '90+';
}

/** Sell-through as a percentage with one decimal; null when nothing was available to sell. */
export function sellThroughPercent(sold: number, opening: number, received: number): number | null {
  const available = opening + received;
  if (available <= 0) return null;
  return Math.round((sold / available) * 1000) / 10;
}
