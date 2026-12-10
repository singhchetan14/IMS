import { z } from 'zod';

export const COUNT_STATUSES = ['draft', 'counting', 'review', 'posted', 'cancelled'] as const;
export type CountStatus = (typeof COUNT_STATUSES)[number];

export const COUNT_SCOPES = ['all', 'category', 'variants'] as const;
export type CountScope = (typeof COUNT_SCOPES)[number];

/**
 * A stock count for one location. Scope decides which items are expected to be counted:
 * every active item, one category, or an explicit list. Blind counts hide expected
 * quantities from the people counting.
 */
export const createCountSchema = z
  .strictObject({
    locationId: z.uuid(),
    scope: z.enum(COUNT_SCOPES).default('all'),
    category: z.string().trim().min(1).max(120).optional(),
    variantIds: z.array(z.uuid()).min(1).max(5000).optional(),
    blind: z.boolean().default(true),
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.scope === 'category' && !v.category) {
      ctx.addIssue({ code: 'custom', path: ['category'], message: 'Choose a category' });
    }
    if (v.scope === 'variants' && !v.variantIds?.length) {
      ctx.addIssue({ code: 'custom', path: ['variantIds'], message: 'Choose at least one item' });
    }
  });
export type CreateCountInput = z.infer<typeof createCountSchema>;

/**
 * One scan or entry. `add` adds to what was counted so far (scanning pairs one by one);
 * `set` replaces it (correcting a typed number). Identify the item by id or by barcode/SKU.
 */
export const countLineInputSchema = z
  .strictObject({
    variantId: z.uuid().optional(),
    code: z.string().trim().min(1).max(64).optional(),
    quantity: z.number().int().min(0).max(1_000_000),
    mode: z.enum(['add', 'set']).default('add'),
  })
  .refine((v) => Boolean(v.variantId) !== Boolean(v.code), {
    message: 'Give either variantId or code',
    path: ['variantId'],
  });
export type CountLineInput = z.infer<typeof countLineInputSchema>;

export const postCountSchema = z.strictObject({
  /** Treat items in scope that nobody counted as zero (a full wall-to-wall count). */
  zeroUncounted: z.boolean().default(false),
});
export type PostCountInput = z.infer<typeof postCountSchema>;

/** Variance = counted − expected. Positive means more stock was found than the books said. */
export function countVariance(counted: number | null, expected: number): number | null {
  return counted === null ? null : counted - expected;
}
