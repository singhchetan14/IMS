import { z } from 'zod';

/**
 * Reorder rules: per item (variant) per location. When no rule exists, the shop's default
 * rule applies. "Low stock" means available ≤ reorder point.
 */
const qty = z.number().int().min(0).max(1_000_000);

export const ruleValuesSchema = z
  .strictObject({
    min: qty,
    max: qty,
    reorderPoint: qty,
    preferredSupplierId: z.uuid().nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.max < v.min)
      ctx.addIssue({ code: 'custom', path: ['max'], message: 'Max must be at least min' });
    if (v.reorderPoint > v.max) {
      ctx.addIssue({
        code: 'custom',
        path: ['reorderPoint'],
        message: 'Reorder point cannot exceed max',
      });
    }
  });
export type RuleValues = z.infer<typeof ruleValuesSchema>;

export const setRuleSchema = z.strictObject({
  variantId: z.uuid(),
  locationId: z.uuid(),
  rule: ruleValuesSchema,
});
export type SetRuleInput = z.infer<typeof setRuleSchema>;

/** Sets the same rule for every size of a style at one location, or per-size overrides. */
export const setStyleRulesSchema = z.strictObject({
  styleId: z.uuid(),
  locationId: z.uuid(),
  rule: ruleValuesSchema,
  /** Optional per-variant overrides, e.g. more of the best-selling sizes. */
  overrides: z
    .array(z.strictObject({ variantId: z.uuid(), rule: ruleValuesSchema }))
    .max(500)
    .optional(),
});
export type SetStyleRulesInput = z.infer<typeof setStyleRulesSchema>;

export const defaultRuleSchema = z
  .strictObject({ reorderPoint: qty, max: qty })
  .refine((v) => v.reorderPoint <= v.max, {
    path: ['reorderPoint'],
    message: 'Reorder point cannot exceed max',
  });
export type DefaultRuleInput = z.infer<typeof defaultRuleSchema>;

export const DEFAULT_REORDER_POINT = 2;
export const DEFAULT_MAX = 6;

export const listRulesQuerySchema = z.object({
  locationId: z.uuid().optional(),
  styleId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

export const lowStockQuerySchema = z.object({
  locationId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

export const createDraftOrdersSchema = z.strictObject({
  locationId: z.uuid().optional(),
  /** Used for items that have no preferred supplier. Without it those items are skipped. */
  fallbackSupplierId: z.uuid().optional(),
  /** Only these items; all suggestions when omitted. */
  variantIds: z.array(z.uuid()).max(1000).optional(),
});
export type CreateDraftOrdersInput = z.infer<typeof createDraftOrdersSchema>;

/**
 * How many to order: fill up to max, counting what is already on order. Never negative; rounded
 * up to a whole case when a case pack is known.
 */
export function suggestedQuantity(input: {
  max: number;
  available: number;
  onOrder: number;
  casePack?: number | null;
}): number {
  const raw = Math.max(0, input.max - input.available - input.onOrder);
  const pack = input.casePack && input.casePack > 1 ? input.casePack : 1;
  return Math.ceil(raw / pack) * pack;
}

/** Nepal Standard Time is UTC+05:45 all year (no daylight saving). */
export const KATHMANDU_OFFSET_MINUTES = 345;

/** Today's date in Kathmandu as YYYY-MM-DD. */
export function kathmanduDate(now: Date = new Date()): string {
  return new Date(now.getTime() + KATHMANDU_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}

/** The UTC instants where a Kathmandu calendar day starts and ends: [start, end). */
export function kathmanduDayRange(date: string): { start: Date; end: Date } {
  const midnightUtc = Date.parse(`${date}T00:00:00.000Z`);
  if (Number.isNaN(midnightUtc)) throw new Error(`Invalid date: ${date}`);
  const start = new Date(midnightUtc - KATHMANDU_OFFSET_MINUTES * 60_000);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

export const dashboardQuerySchema = z.object({
  /** Kathmandu calendar day; today when omitted. */
  date: z.iso.date().optional(),
  locationId: z.uuid().optional(),
});
