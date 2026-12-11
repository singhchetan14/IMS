import { proportionalShare, saleTotals } from '@ims/shared';
import type { SaleLine } from '../api';

export interface ReturnPick {
  quantity: number;
  restock: boolean;
}

export interface ExchangeItem {
  variantId: string;
  label: string;
  unitPriceMinor: number;
  quantity: number;
}

/** What the customer gets back or still owes for a return with an optional exchange. */
export function returnDifference(
  lines: Pick<SaleLine, 'id' | 'quantity' | 'returnedQuantity' | 'lineTotalMinor'>[],
  picks: Record<string, ReturnPick>,
  exchange: ExchangeItem[],
): { returnedMinor: number; exchangeMinor: number; refundMinor: number; owedMinor: number } {
  let returnedMinor = 0;
  for (const l of lines) {
    const q = picks[l.id]?.quantity ?? 0;
    if (q > 0)
      returnedMinor += proportionalShare(l.lineTotalMinor, l.quantity, l.returnedQuantity, q);
  }
  const exchangeMinor = saleTotals(exchange.map((x) => ({ ...x, discountMinor: 0 }))).totalMinor;
  const diff = returnedMinor - exchangeMinor;
  return {
    returnedMinor,
    exchangeMinor,
    refundMinor: Math.max(diff, 0),
    owedMinor: Math.max(-diff, 0),
  };
}
