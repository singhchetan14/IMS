import type { MovementReason } from '@ims/shared';

export const LOW_STOCK_THRESHOLD = 2;

const LABELS: Record<string, string> = {
  receipt: 'Received',
  return: 'Returned',
  transfer_in: 'Transfer in',
  sale: 'Sold',
  transfer_out: 'Transfer out',
  damage: 'Damaged',
  shrinkage: 'Lost',
  adjustment: 'Adjusted',
  count_correction: 'Count fix',
};

export function reasonLabel(reason: string): string {
  return LABELS[reason] ?? reason;
}

export type QuickAction = 'receive' | 'sell' | 'adjust';

/** Converts a quick action and a positive amount into the signed movement the API expects. */
export function toMovement(
  action: QuickAction,
  amount: number,
  direction: 'add' | 'remove' = 'add',
): { quantity: number; reason: MovementReason } {
  switch (action) {
    case 'receive':
      return { quantity: Math.abs(amount), reason: 'receipt' };
    case 'sell':
      return { quantity: -Math.abs(amount), reason: 'sale' };
    case 'adjust':
      return {
        quantity: direction === 'add' ? Math.abs(amount) : -Math.abs(amount),
        reason: 'adjustment',
      };
  }
}
