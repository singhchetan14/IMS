import { z } from 'zod';

/** VAT rate in Nepal, in basis points (13%). Purchase costs are entered VAT-exclusive. */
export const VAT_RATE_BPS = 1300;

const code = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, digits, underscore or hyphen');

const optionalText = (max: number) => z.string().trim().max(max).optional();

export const createSupplierSchema = z.strictObject({
  code,
  name: z.string().trim().min(1).max(200),
  contactName: optionalText(120),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 -]{6,20}$/, 'Enter a valid phone number')
    .optional(),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  address: optionalText(300),
  /** Nepal PAN/VAT registration number: 9 digits. */
  panNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{9}$/, 'PAN/VAT number has 9 digits')
    .optional(),
  leadTimeDays: z.number().int().min(0).max(365).default(7),
  notes: optionalText(1000),
});
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;

export const updateSupplierSchema = createSupplierSchema
  .omit({ code: true })
  .partial()
  .extend({ active: z.boolean().optional() })
  .strict();
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;

export const PURCHASE_ORDER_STATUSES = [
  'draft',
  'ordered',
  'partially_received',
  'received',
  'cancelled',
] as const;
export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const purchaseOrderLineInputSchema = z.strictObject({
  variantId: z.uuid(),
  quantity: z.number().int().min(1).max(100_000),
  /** Unit cost in paisa, excluding VAT. */
  unitCostMinor: z.number().int().min(0).max(100_000_000),
});
export type PurchaseOrderLineInput = z.infer<typeof purchaseOrderLineInputSchema>;

export const createPurchaseOrderSchema = z
  .strictObject({
    supplierId: z.uuid(),
    locationId: z.uuid(),
    expectedDate: z.iso.date().optional(),
    notes: optionalText(1000),
    lines: z.array(purchaseOrderLineInputSchema).min(1).max(500),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.lines.forEach((line, i) => {
      if (seen.has(line.variantId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['lines', i, 'variantId'],
          message: 'Each item can appear only once',
        });
      }
      seen.add(line.variantId);
    });
  });
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;

export const receivePurchaseOrderSchema = z
  .strictObject({
    note: optionalText(500),
    lines: z
      .array(z.strictObject({ lineId: z.uuid(), quantity: z.number().int().min(1).max(100_000) }))
      .min(1)
      .max(500),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.lines.forEach((line, i) => {
      if (seen.has(line.lineId)) {
        ctx.addIssue({ code: 'custom', path: ['lines', i, 'lineId'], message: 'Duplicate line' });
      }
      seen.add(line.lineId);
    });
  });
export type ReceivePurchaseOrderInput = z.infer<typeof receivePurchaseOrderSchema>;

export interface PurchaseTotals {
  subtotalMinor: number;
  vatMinor: number;
  totalMinor: number;
}

/**
 * VAT on one VAT-exclusive line: quantity × unit cost × 13%, rounded half-up to the paisa.
 * Integer math only, so totals are exact and the same on every device.
 */
export function lineVat(quantity: number, unitCostMinor: number, rateBps = VAT_RATE_BPS): number {
  const net = quantity * unitCostMinor;
  return Math.floor((net * rateBps + 5_000) / 10_000);
}

/** Totals for VAT-exclusive purchase lines: VAT is rounded per line, then summed. */
export function purchaseTotals(
  lines: readonly { quantity: number; unitCostMinor: number }[],
  rateBps = VAT_RATE_BPS,
): PurchaseTotals {
  let subtotalMinor = 0;
  let vatMinor = 0;
  for (const l of lines) {
    subtotalMinor += l.quantity * l.unitCostMinor;
    vatMinor += lineVat(l.quantity, l.unitCostMinor, rateBps);
  }
  return { subtotalMinor, vatMinor, totalMinor: subtotalMinor + vatMinor };
}

export interface SizeRunVariant {
  id: string;
  size: string;
}

/**
 * Builds purchase order lines for a size run, e.g. sizes 39–44 at 2 pairs each.
 * `quantities` maps a size to its quantity; sizes not listed get `defaultQuantity`.
 * Sizes with quantity 0 are left out.
 */
export function sizeRunLines(
  variants: readonly SizeRunVariant[],
  opts: {
    unitCostMinor: number;
    defaultQuantity?: number;
    quantities?: Record<string, number>;
    sizes?: readonly string[];
  },
): PurchaseOrderLineInput[] {
  const wanted = opts.sizes ? new Set(opts.sizes) : undefined;
  const lines: PurchaseOrderLineInput[] = [];
  for (const v of variants) {
    if (wanted && !wanted.has(v.size)) continue;
    const quantity = opts.quantities?.[v.size] ?? opts.defaultQuantity ?? 0;
    if (quantity > 0) lines.push({ variantId: v.id, quantity, unitCostMinor: opts.unitCostMinor });
  }
  return lines;
}
