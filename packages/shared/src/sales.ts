import { z } from 'zod';

/** Nepal VAT rate, in percent. Retail prices in Nepal are usually quoted VAT-inclusive. */
export const VAT_RATE_PERCENT = 13;

export const PAYMENT_METHODS = ['cash', 'card', 'esewa', 'khalti', 'fonepay', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Integer division rounded half up, for non-negative numerators. */
export function divRoundHalfUp(numerator: number, denominator: number): number {
  if (numerator < 0) return -divRoundHalfUp(-numerator, denominator);
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/**
 * VAT contained in a VAT-inclusive amount (minor units):
 * vat = round_half_up(amount × 13 / 113). For Rs 7,999.00 (799900 paisa) that is 92024 paisa (Rs 920.24).
 */
export function vatFromInclusive(amountMinor: number, ratePercent = VAT_RATE_PERCENT): number {
  return divRoundHalfUp(amountMinor * ratePercent, 100 + ratePercent);
}

export interface PricedLine {
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
}

export interface LineAmounts {
  grossMinor: number;
  discountMinor: number;
  lineTotalMinor: number;
  vatMinor: number;
}

export function lineAmounts(line: PricedLine): LineAmounts {
  const grossMinor = line.quantity * line.unitPriceMinor;
  const lineTotalMinor = grossMinor - line.discountMinor;
  return {
    grossMinor,
    discountMinor: line.discountMinor,
    lineTotalMinor,
    vatMinor: vatFromInclusive(lineTotalMinor),
  };
}

export interface SaleTotals {
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  vatMinor: number;
  taxableMinor: number;
}

/** Totals for VAT-inclusive lines. VAT is computed per line, then summed. */
export function saleTotals(lines: PricedLine[]): SaleTotals {
  let subtotalMinor = 0;
  let discountMinor = 0;
  let vatMinor = 0;
  for (const l of lines) {
    const a = lineAmounts(l);
    subtotalMinor += a.grossMinor;
    discountMinor += a.discountMinor;
    vatMinor += a.vatMinor;
  }
  const totalMinor = subtotalMinor - discountMinor;
  return {
    subtotalMinor,
    discountMinor,
    totalMinor,
    vatMinor,
    taxableMinor: totalMinor - vatMinor,
  };
}

/**
 * Share of a line's amount for returning `quantity` units after `alreadyReturned`, computed so
 * that returning every unit gives back exactly the line amount (no rounding drift).
 */
export function proportionalShare(
  amountMinor: number,
  soldQuantity: number,
  alreadyReturned: number,
  quantity: number,
): number {
  const upTo = (q: number) => divRoundHalfUp(amountMinor * q, soldQuantity);
  return upTo(alreadyReturned + quantity) - upTo(alreadyReturned);
}

/** Nepal phone numbers: mobiles 97/98XXXXXXXX, landlines like 01-4XXXXXX, optional +977. */
export const nepalPhoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s()]/g, ''))
  .refine(
    (v) => /^(\+977-?)?(9[678]\d{8}|0\d{1,2}-?\d{6,7})$/.test(v),
    'Enter a Nepal phone number, e.g. 98XXXXXXXX or 01-4XXXXXX',
  );

export const createCustomerSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  phone: nepalPhoneSchema.optional(),
  email: z.string().trim().toLowerCase().email().max(254).optional(),
  footNotes: z.string().trim().max(500).optional(),
  marketingConsent: z.boolean().default(false),
});
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;

export const updateCustomerSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    phone: nepalPhoneSchema.nullable(),
    email: z.string().trim().toLowerCase().email().max(254).nullable(),
    footNotes: z.string().trim().max(500).nullable(),
    marketingConsent: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

const money = z.number().int().nonnegative().max(10_000_000_000);

export const saleLineInputSchema = z.strictObject({
  variantId: z.uuid(),
  quantity: z.number().int().min(1).max(1000),
  /** VAT-inclusive unit price in paisa. Defaults to the product's price. */
  unitPriceMinor: money.optional(),
  discountMinor: money.default(0),
});
export type SaleLineInput = z.infer<typeof saleLineInputSchema>;

export const paymentInputSchema = z.strictObject({
  method: z.enum(PAYMENT_METHODS),
  amountMinor: z.number().int().positive().max(10_000_000_000),
  /** Wallet or terminal transaction reference. Never a card number. */
  reference: z
    .string()
    .trim()
    .max(80)
    .refine((v) => !/\d{13,19}/.test(v.replace(/[\s-]/g, '')), 'Do not enter card numbers')
    .optional(),
});
export type PaymentInput = z.infer<typeof paymentInputSchema>;

export const createSaleSchema = z.strictObject({
  locationId: z.uuid(),
  customerId: z.uuid().optional(),
  lines: z.array(saleLineInputSchema).min(1).max(200),
  payments: z.array(paymentInputSchema).min(1).max(10),
  note: z.string().trim().max(500).optional(),
});
export type CreateSaleInput = z.infer<typeof createSaleSchema>;

export const createReturnSchema = z.strictObject({
  lines: z
    .array(
      z.strictObject({
        orderLineId: z.uuid(),
        quantity: z.number().int().min(1).max(1000),
        /** True puts the item back on the shelf; false records it as damaged (no stock added). */
        restock: z.boolean().default(true),
      }),
    )
    .min(1)
    .max(200),
  /** New items given in exchange (for example the same shoe one size up). */
  exchangeLines: z.array(saleLineInputSchema).max(200).default([]),
  /** Needed when the exchange costs more than what is returned. */
  payments: z.array(paymentInputSchema).max(10).default([]),
  /** How the difference is refunded when the return is worth more. */
  refundMethod: z.enum(PAYMENT_METHODS).default('cash'),
  reason: z.string().trim().max(500).optional(),
});
export type CreateReturnInput = z.infer<typeof createReturnSchema>;
