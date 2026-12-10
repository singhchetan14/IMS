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

export interface Supplier {
  id: string;
  code: string;
  name: string;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  panNumber: string | null;
  leadTimeDays: number;
  notes: string | null;
  active: boolean;
}

export type PurchaseOrderStatus =
  'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';

export interface PurchaseOrderSummary {
  id: string;
  number: string;
  status: PurchaseOrderStatus;
  supplierId: string;
  supplierName: string;
  locationId: string;
  expectedDate: string | null;
  subtotalMinor: number;
  vatMinor: number;
  totalMinor: number;
  createdAt: string;
}

export interface PurchaseOrderLine {
  id: string;
  lineNo: number;
  variantId: string;
  quantityOrdered: number;
  quantityReceived: number;
  quantityOutstanding: number;
  unitCostMinor: number;
  vatMinor: number;
  variant: VariantSummary | null;
}

export interface PurchaseOrder extends PurchaseOrderSummary {
  notes: string | null;
  lines: PurchaseOrderLine[];
  receipts: { id: string; createdAt: string; lines: { orderLineId: string; quantity: number }[] }[];
}
