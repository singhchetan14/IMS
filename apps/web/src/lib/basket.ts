import { saleTotals, type SaleTotals } from '@ims/shared';
import type { PaymentMethod } from '../api';

export interface BasketItem {
  variantId: string;
  sku: string;
  label: string;
  unitPriceMinor: number;
  quantity: number;
  discountMinor: number;
}

export type BasketAction =
  | { type: 'add'; item: Omit<BasketItem, 'quantity' | 'discountMinor'> }
  | { type: 'setQuantity'; variantId: string; quantity: number }
  | { type: 'setDiscount'; variantId: string; discountMinor: number }
  | { type: 'remove'; variantId: string }
  | { type: 'clear' };

/** Basket for the till. Scanning the same item again adds one more instead of a new line. */
export function basketReducer(items: BasketItem[], action: BasketAction): BasketItem[] {
  switch (action.type) {
    case 'add': {
      const existing = items.find((i) => i.variantId === action.item.variantId);
      if (existing) {
        return items.map((i) =>
          i.variantId === action.item.variantId ? { ...i, quantity: i.quantity + 1 } : i,
        );
      }
      return [...items, { ...action.item, quantity: 1, discountMinor: 0 }];
    }
    case 'setQuantity':
      if (action.quantity <= 0) return items.filter((i) => i.variantId !== action.variantId);
      return items.map((i) =>
        i.variantId === action.variantId ? { ...i, quantity: Math.min(action.quantity, 1000) } : i,
      );
    case 'setDiscount':
      return items.map((i) =>
        i.variantId === action.variantId
          ? {
              ...i,
              discountMinor: Math.max(
                0,
                Math.min(action.discountMinor, i.unitPriceMinor * i.quantity),
              ),
            }
          : i,
      );
    case 'remove':
      return items.filter((i) => i.variantId !== action.variantId);
    case 'clear':
      return [];
  }
}

export function basketTotals(items: BasketItem[]): SaleTotals {
  return saleTotals(items);
}

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  esewa: 'eSewa',
  khalti: 'Khalti',
  fonepay: 'Fonepay',
  card: 'Card',
  other: 'Other',
};

/**
 * One payment for the till. Cash may be more than the total (the till shows change);
 * other methods are charged exactly the total.
 */
export function buildPayment(
  method: PaymentMethod,
  totalMinor: number,
  tenderedMinor: number | null,
  reference?: string,
): { method: PaymentMethod; amountMinor: number; reference?: string } {
  const amountMinor =
    method === 'cash' && tenderedMinor !== null && tenderedMinor > totalMinor
      ? tenderedMinor
      : totalMinor;
  return { method, amountMinor, ...(reference?.trim() ? { reference: reference.trim() } : {}) };
}
