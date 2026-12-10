import { z } from 'zod';

export const LOCATION_TYPES = ['store', 'warehouse', 'display', 'in_transit'] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];

export const createLocationSchema = z.strictObject({
  code: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(1).max(120),
  type: z.enum(LOCATION_TYPES),
});
export type CreateLocationInput = z.infer<typeof createLocationSchema>;

/**
 * Every stock change has a reason. The sign of the quantity is decided by the reason,
 * so callers cannot, for example, "receive" a negative quantity.
 */
export const MOVEMENT_REASONS = {
  receipt: 'in',
  return: 'in',
  transfer_in: 'in',
  sale: 'out',
  transfer_out: 'out',
  damage: 'out',
  shrinkage: 'out',
  adjustment: 'either',
  count_correction: 'either',
} as const satisfies Record<string, 'in' | 'out' | 'either'>;
export type MovementReason = keyof typeof MOVEMENT_REASONS;
export const MOVEMENT_REASON_KEYS = Object.keys(MOVEMENT_REASONS) as [
  MovementReason,
  ...MovementReason[],
];

export const recordMovementSchema = z
  .strictObject({
    variantId: z.uuid(),
    locationId: z.uuid(),
    /** Signed quantity: positive adds stock, negative removes it. Never zero. */
    quantity: z
      .number()
      .int()
      .refine((q) => q !== 0, 'Quantity cannot be zero')
      .refine((q) => Math.abs(q) <= 1_000_000, 'Quantity too large'),
    reason: z.enum(MOVEMENT_REASON_KEYS),
    note: z.string().trim().max(500).optional(),
    referenceType: z.string().trim().max(40).optional(),
    referenceId: z.string().trim().max(80).optional(),
  })
  .superRefine((value, ctx) => {
    const direction = MOVEMENT_REASONS[value.reason];
    if (direction === 'in' && value.quantity < 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantity'],
        message: `${value.reason} must be positive`,
      });
    }
    if (direction === 'out' && value.quantity > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['quantity'],
        message: `${value.reason} must be negative`,
      });
    }
  });
export type RecordMovementInput = z.infer<typeof recordMovementSchema>;

export interface StockBalance {
  variantId: string;
  locationId: string;
  onHand: number;
  reserved: number;
  available: number;
}

/** Idempotency keys: 8–100 printable characters, as sent in the Idempotency-Key header. */
export const idempotencyKeySchema = z
  .string()
  .min(8)
  .max(100)
  .regex(/^[\x21-\x7E]+$/);
