import type { SessionUser, StockBalance } from '@ims/shared';

export interface Variant {
  id: string;
  styleId: string;
  sku: string;
  color: string;
  size: string;
  width: string | null;
  barcode: string | null;
  active: boolean;
}

export interface Style {
  id: string;
  code: string;
  name: string;
  brand: string | null;
  category: string | null;
  sizeSystem: string;
  priceMinor: number | null;
  currency: string;
  active: boolean;
  createdAt: string;
  variants: Variant[];
}

export interface Location {
  id: string;
  code: string;
  name: string;
  type: 'store' | 'warehouse' | 'display' | 'in_transit';
  createdAt: string;
}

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

export interface BalanceRow extends StockBalance {
  variant: VariantSummary | null;
}

export interface Movement {
  id: string;
  seq: number;
  variantId: string;
  locationId: string;
  quantity: number;
  reason: string;
  note: string | null;
  balanceAfter: number;
  createdBy: string;
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  seq: number;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
  hash: string;
}

export interface AuditVerification {
  valid: boolean;
  checked: number;
  brokenAtSeq?: number;
}

export type { SessionUser };
