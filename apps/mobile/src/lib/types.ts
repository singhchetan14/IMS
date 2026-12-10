/**
 * Response shapes the phone reads. They match apps/web/src/api/types.ts; only the fields the
 * screens use are listed.
 */
import type { SessionUser } from '@ims/shared';

export type { SessionUser };

export interface VariantSummary {
  id: string;
  styleId: string;
  styleName: string;
  sku: string;
  color: string;
  size: string;
  width: string | null;
  barcode: string | null;
  active: boolean;
}

export interface Location {
  id: string;
  code: string;
  name: string;
  type: 'store' | 'warehouse' | 'display' | 'in_transit';
}

export interface BalanceRow {
  variantId: string;
  locationId: string;
  onHand: number;
  reserved: number;
  available: number;
  variant: VariantSummary | null;
}

export interface LowStockItem {
  variantId: string;
  locationId: string;
  variant: VariantSummary | null;
  onHand: number;
  available: number;
  onOrder: number;
  suggestedQuantity: number;
}

export interface OwnerDashboard {
  date: string;
  locationId: string | null;
  sales: { count: number; totalMinor: number; vatMinor: number } | null;
  lowStock: { count: number; items: (LowStockItem & { soldLast30Days: number })[] };
  purchaseOrdersDue: {
    count: number;
    items: { id: string; number: string; supplierName: string; expectedDate: string | null }[];
  } | null;
}

export type CountStatus = 'draft' | 'counting' | 'review' | 'posted' | 'cancelled';

export interface CountSummary {
  id: string;
  number: string;
  locationId: string;
  scope: 'all' | 'category' | 'variants';
  category: string | null;
  blind: boolean;
  status: CountStatus;
  createdAt: string;
}

export interface CountLine {
  id: string;
  variantId: string;
  variant: VariantSummary | null;
  countedQuantity: number | null;
  expectedQuantity: number | null;
}

export interface StockCount extends CountSummary {
  showsExpected: boolean;
  summary: { lines: number; counted: number; uncounted: number; netVariance: number | null };
  lines: CountLine[];
}

export type LoginResult = { user: SessionUser } | { mfaRequired: true };
