import { lineAmounts, saleTotals, VAT_RATE_PERCENT, type CreateSaleInput } from '@ims/shared';
import type { Receipt } from '../api';

export interface ProvisionalLine {
  sku: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
}

/**
 * A receipt printed on the device while offline. Totals use the same shared VAT helpers as the
 * server, so the synced sale matches it to the paisa.
 */
export function provisionalReceipt(args: {
  saleId: string;
  shopName: string;
  locationName: string | null;
  customerName: string | null;
  issuedAt: Date;
  lines: ProvisionalLine[];
  payments: CreateSaleInput['payments'];
}): Receipt {
  const totals = saleTotals(args.lines);
  const paidMinor = args.payments.reduce((sum, p) => sum + p.amountMinor, 0);
  return {
    shop: { name: args.shopName, panNumber: null, location: args.locationName },
    number: `Provisional ${args.saleId.slice(-8).toUpperCase()}`,
    issuedAt: args.issuedAt.toISOString(),
    issuedAtBs: null,
    customer: args.customerName ? { name: args.customerName } : null,
    currency: 'NPR',
    lines: args.lines.map((l, i) => {
      const a = lineAmounts(l);
      return {
        lineNo: i + 1,
        sku: l.sku,
        description: l.description,
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor,
        discountMinor: l.discountMinor,
        lineTotalMinor: a.lineTotalMinor,
        vatMinor: a.vatMinor,
        returnedQuantity: 0,
      };
    }),
    totals: {
      subtotalMinor: totals.subtotalMinor,
      discountMinor: totals.discountMinor,
      taxableMinor: totals.taxableMinor,
      vatMinor: totals.vatMinor,
      vatRatePercent: VAT_RATE_PERCENT,
      totalMinor: totals.totalMinor,
      paidMinor,
      changeMinor: Math.max(0, paidMinor - totals.totalMinor),
    },
    vatInclusive: true,
    payments: args.payments.map((p) => ({
      method: p.method,
      amountMinor: p.amountMinor,
      reference: p.reference ?? null,
    })),
    status: 'completed',
    provisional: true,
  };
}
