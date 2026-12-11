import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, tenantId, updatedAt } from '../../db/columns';

export const purchasing = pgSchema('purchasing');

export const purchaseOrderStatus = purchasing.enum('purchase_order_status', [
  'draft',
  'ordered',
  'partially_received',
  'received',
  'cancelled',
]);

export const suppliers = purchasing.table(
  'suppliers',
  {
    id: id(),
    tenantId: tenantId(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    contactName: text('contact_name'),
    phone: text('phone'),
    email: text('email'),
    address: text('address'),
    /** Nepal PAN/VAT registration number. */
    panNumber: text('pan_number'),
    leadTimeDays: integer('lead_time_days').notNull().default(7),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('suppliers_tenant_code_key').on(t.tenantId, t.code)],
);

export const purchaseOrders = purchasing.table(
  'purchase_orders',
  {
    id: id(),
    tenantId: tenantId(),
    /** Per-tenant running number; `number` is its display form, e.g. PO-000001. */
    seq: integer('seq').notNull(),
    number: text('number').notNull(),
    supplierId: uuid('supplier_id').notNull(),
    locationId: uuid('location_id').notNull(),
    status: purchaseOrderStatus('status').notNull().default('draft'),
    expectedDate: date('expected_date', { mode: 'string' }),
    notes: text('notes'),
    currency: text('currency').notNull().default('NPR'),
    subtotalMinor: bigint('subtotal_minor', { mode: 'number' }).notNull(),
    vatMinor: bigint('vat_minor', { mode: 'number' }).notNull(),
    totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
    createdBy: uuid('created_by').notNull(),
    orderedAt: timestamp('ordered_at', { withTimezone: true, mode: 'date' }),
    receivedAt: timestamp('received_at', { withTimezone: true, mode: 'date' }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('purchase_orders_tenant_seq_key').on(t.tenantId, t.seq),
    uniqueIndex('purchase_orders_tenant_number_key').on(t.tenantId, t.number),
    index('purchase_orders_supplier_idx').on(t.tenantId, t.supplierId),
    index('purchase_orders_status_idx').on(t.tenantId, t.status),
  ],
);

export const purchaseOrderLines = purchasing.table(
  'purchase_order_lines',
  {
    id: id(),
    tenantId: tenantId(),
    orderId: uuid('order_id').notNull(),
    lineNo: integer('line_no').notNull(),
    variantId: uuid('variant_id').notNull(),
    quantityOrdered: integer('quantity_ordered').notNull(),
    quantityReceived: integer('quantity_received').notNull().default(0),
    /** Unit cost in paisa, excluding VAT. */
    unitCostMinor: bigint('unit_cost_minor', { mode: 'number' }).notNull(),
    vatMinor: bigint('vat_minor', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('purchase_order_lines_order_line_key').on(t.tenantId, t.orderId, t.lineNo),
    uniqueIndex('purchase_order_lines_order_variant_key').on(t.tenantId, t.orderId, t.variantId),
    check('purchase_order_lines_quantity_positive', sql`${t.quantityOrdered} > 0`),
    check(
      'purchase_order_lines_received_valid',
      sql`${t.quantityReceived} >= 0 AND ${t.quantityReceived} <= ${t.quantityOrdered}`,
    ),
  ],
);

/** A delivery received against a purchase order. Keyed by the request's Idempotency-Key. */
export const purchaseReceipts = purchasing.table(
  'receipts',
  {
    id: id(),
    tenantId: tenantId(),
    orderId: uuid('order_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    note: text('note'),
    receivedBy: uuid('received_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('receipts_tenant_idempotency_key').on(t.tenantId, t.idempotencyKey),
    index('receipts_order_idx').on(t.tenantId, t.orderId),
  ],
);

export const purchaseReceiptLines = purchasing.table(
  'receipt_lines',
  {
    id: id(),
    tenantId: tenantId(),
    receiptId: uuid('receipt_id').notNull(),
    orderLineId: uuid('order_line_id').notNull(),
    quantity: integer('quantity').notNull(),
    /** The stock ledger row this receipt line created. */
    movementId: uuid('movement_id').notNull(),
  },
  (t) => [
    index('receipt_lines_receipt_idx').on(t.tenantId, t.receiptId),
    check('receipt_lines_quantity_positive', sql`${t.quantity} > 0`),
  ],
);
