import { z } from 'zod';

export const TRANSFER_STATUSES = [
  'requested',
  'approved',
  'in_transit',
  'received',
  'cancelled',
] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export const createTransferSchema = z
  .strictObject({
    fromLocationId: z.uuid(),
    toLocationId: z.uuid(),
    lines: z
      .array(
        z.strictObject({
          variantId: z.uuid(),
          quantity: z.number().int().min(1).max(100_000),
        }),
      )
      .min(1)
      .max(500),
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.fromLocationId === v.toLocationId) {
      ctx.addIssue({
        code: 'custom',
        path: ['toLocationId'],
        message: 'Choose a different location',
      });
    }
    const ids = v.lines.map((l) => l.variantId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['lines'], message: 'Each item may appear only once' });
    }
  });
export type CreateTransferInput = z.infer<typeof createTransferSchema>;

const lineQuantities = z
  .array(z.strictObject({ lineId: z.uuid(), quantity: z.number().int().min(0).max(100_000) }))
  .max(500);

/** Ship: quantities actually sent per line. Lines left out are sent as requested. */
export const shipTransferSchema = z.strictObject({
  lines: lineQuantities.optional(),
  note: z.string().trim().max(500).optional(),
});
export type ShipTransferInput = z.infer<typeof shipTransferSchema>;

/**
 * Receive: quantities that arrived per line. Lines left out arrived in full. Anything shipped
 * but not received is written off as shrinkage from the in-transit location.
 */
export const receiveTransferSchema = z.strictObject({
  lines: lineQuantities.optional(),
  note: z.string().trim().max(500).optional(),
});
export type ReceiveTransferInput = z.infer<typeof receiveTransferSchema>;
