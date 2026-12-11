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
  /** Send as If-Match when editing. */
  etag?: string;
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
  etag?: string;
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
  /** Check against the signed anchors kept outside the database (off when not configured). */
  anchors?: {
    status: 'off' | 'none' | 'ok' | 'mismatch' | 'invalid';
    checked: number;
    latestSeq?: number;
    latestAt?: string;
    mismatchAtSeq?: number;
    invalid?: number;
    superseded?: number;
  };
}

export type { SessionUser };

export type PaymentMethod = 'cash' | 'card' | 'esewa' | 'khalti' | 'fonepay' | 'other';

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  footNotes: string | null;
  marketingConsent: boolean;
  createdAt: string;
}

export interface SaleLine {
  id: string;
  lineNo: number;
  variantId: string;
  sku: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  lineTotalMinor: number;
  vatMinor: number;
  returnedQuantity: number;
}

export interface SalePayment {
  id: string;
  returnId: string | null;
  method: PaymentMethod;
  amountMinor: number;
  reference: string | null;
}

export interface SaleReturnSummary {
  id: string;
  number: string;
  returnedMinor: number;
  exchangeMinor: number;
  refundMinor: number;
  createdAt: string;
}

export interface Sale {
  id: string;
  seq: number;
  number: string;
  locationId: string;
  customerId: string | null;
  status: 'completed' | 'partially_returned' | 'returned';
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  vatMinor: number;
  paidMinor: number;
  changeMinor: number;
  createdAt: string;
  lines?: SaleLine[];
  payments?: SalePayment[];
  returns?: SaleReturnSummary[];
}

export interface Receipt {
  shop: { name: string; panNumber: string | null; location: string | null };
  number: string;
  issuedAt: string;
  issuedAtBs: string | null;
  customer: { name: string } | null;
  currency: string;
  lines: {
    lineNo: number;
    sku: string;
    description: string;
    quantity: number;
    unitPriceMinor: number;
    discountMinor: number;
    lineTotalMinor: number;
    vatMinor: number;
    returnedQuantity: number;
  }[];
  totals: {
    subtotalMinor: number;
    discountMinor: number;
    taxableMinor: number;
    vatMinor: number;
    vatRatePercent: number;
    totalMinor: number;
    paidMinor: number;
    changeMinor: number;
  };
  vatInclusive: boolean;
  payments: { method: PaymentMethod; amountMinor: number; reference: string | null }[];
  status: Sale['status'];
  /** Printed on the device while offline; the server has not confirmed the sale yet. */
  provisional?: boolean;
}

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

// ---------------------------------------------------------------- replenishment and dashboard

export interface EffectiveRule {
  min: number;
  max: number;
  reorderPoint: number;
  preferredSupplierId: string | null;
  source: 'rule' | 'default';
}

export interface LowStockItem {
  variantId: string;
  locationId: string;
  variant: VariantSummary | null;
  onHand: number;
  available: number;
  onOrder: number;
  rule: EffectiveRule;
  suggestedQuantity: number;
}

export interface ReorderRule {
  variantId: string;
  locationId: string;
  min: number;
  max: number;
  reorderPoint: number;
  preferredSupplierId: string | null;
  active: boolean;
  variant: VariantSummary | null;
}

export interface DefaultRule {
  reorderPoint: number;
  max: number;
}

export interface DraftOrdersResult {
  orders: { id: string; number: string; supplierId: string; supplierName: string; lines: number }[];
  skipped: { variantId: string; locationId: string; reason: 'no_supplier' | 'nothing_to_order' }[];
}

export type DashboardAction = 'sell' | 'reorder' | 'receive' | 'view_stock';

export interface OwnerDashboard {
  date: string;
  locationId: string | null;
  sales: { count: number; totalMinor: number; vatMinor: number; action: DashboardAction } | null;
  topSelling: { variant: VariantSummary | null; quantity: number; totalMinor: number }[] | null;
  lowStock: {
    count: number;
    items: (LowStockItem & { soldLast30Days: number })[];
    action: DashboardAction;
  };
  purchaseOrdersDue: {
    count: number;
    items: {
      id: string;
      number: string;
      supplierName: string;
      expectedDate: string | null;
      status: string;
    }[];
    action: DashboardAction;
  } | null;
  recentMovements: (Movement & { variant: VariantSummary | null })[];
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
  note: string | null;
  createdAt: string;
  postedAt: string | null;
}

export interface CountLine {
  id: string;
  variantId: string;
  variant: VariantSummary | null;
  inScope: boolean;
  countedQuantity: number | null;
  countedAt: string | null;
  expectedQuantity: number | null;
  variance: number | null;
  postedVariance: number | null;
}

export interface StockCount extends CountSummary {
  showsExpected: boolean;
  summary: { lines: number; counted: number; uncounted: number; netVariance: number | null };
  lines: CountLine[];
}

export type TransferStatus = 'requested' | 'approved' | 'in_transit' | 'received' | 'cancelled';

export interface TransferSummary {
  id: string;
  number: string;
  fromLocationId: string;
  toLocationId: string;
  status: TransferStatus;
  note: string | null;
  createdAt: string;
}

export interface TransferLine {
  id: string;
  variantId: string;
  variant: VariantSummary | null;
  quantityRequested: number;
  quantityShipped: number;
  quantityReceived: number;
  quantityShort: number;
}

export interface Transfer extends TransferSummary {
  fromLocationName: string | null;
  toLocationName: string | null;
  lines: TransferLine[];
}

export interface LabelData {
  variantId: string;
  styleName: string;
  brand: string | null;
  sku: string;
  color: string;
  size: string;
  width: string | null;
  barcode: string | null;
  priceMinor: number | null;
  currency: string;
}

export interface SellThroughRow {
  key: string;
  styleCode: string | null;
  styleName: string | null;
  sku: string | null;
  color: string | null;
  size: string | null;
  opening: number;
  received: number;
  sold: number;
  closing: number;
  sellThroughPercent: number | null;
}

export type AgingBucket = '0-30' | '31-60' | '61-90' | '90+';

export interface AgingRow {
  variantId: string;
  locationId: string;
  locationCode: string;
  sku: string;
  styleName: string;
  color: string;
  size: string;
  onHand: number;
  lastReceivedAt: string | null;
  ageDays: number;
  bucket: AgingBucket;
}

export interface StockAgingReport {
  asOf: string;
  rows: AgingRow[];
  totals: Record<AgingBucket, number>;
}

export interface BrokenRunRow {
  styleId: string;
  styleCode: string;
  styleName: string;
  color: string;
  coreSizes: string[];
  inStock: string[];
  missing: string[];
}
