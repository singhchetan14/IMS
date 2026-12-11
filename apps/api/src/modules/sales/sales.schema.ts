import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgSchema,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, tenantId, updatedAt } from '../../db/columns';

export const sales = pgSchema('sales');

export const orderStatus = sales.enum('order_status', [
  'completed',
  'partially_returned',
  'returned',
]);
export const paymentMethod = sales.enum('payment_method', [
  'cash',
  'card',
  'esewa',
  'khalti',
  'fonepay',
  'other',
]);

/** Personal data: kept minimal and never written to logs. */
export const customers = sales.table(
  'customers',
  {
    id: id(),
    tenantId: tenantId(),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    footNotes: text('foot_notes'),
    marketingConsent: boolean('marketing_consent').notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('customers_tenant_name_idx').on(t.tenantId, t.name),
    index('customers_tenant_phone_idx').on(t.tenantId, t.phone),
  ],
);

/**
 * A completed sale. Immutable once paid: only `status` changes (when items come back); the
 * returns themselves are separate records.
 */
export const orders = sales.table(
  'orders',
  {
    id: id(),
    tenantId: tenantId(),
    seq: integer('seq').notNull(),
    number: text('number').notNull(),
    channel: text('channel').notNull().default('pos'),
    locationId: uuid('location_id').notNull(),
    customerId: uuid('customer_id'),
    status: orderStatus('status').notNull().default('completed'),
    currency: text('currency').notNull().default('NPR'),
    subtotalMinor: bigint('subtotal_minor', { mode: 'number' }).notNull(),
    discountMinor: bigint('discount_minor', { mode: 'number' }).notNull(),
    totalMinor: bigint('total_minor', { mode: 'number' }).notNull(),
    vatMinor: bigint('vat_minor', { mode: 'number' }).notNull(),
    paidMinor: bigint('paid_minor', { mode: 'number' }).notNull(),
    changeMinor: bigint('change_minor', { mode: 'number' }).notNull(),
    note: text('note'),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('orders_tenant_seq_key').on(t.tenantId, t.seq),
    uniqueIndex('orders_tenant_number_key').on(t.tenantId, t.number),
    uniqueIndex('orders_tenant_idempotency_key').on(t.tenantId, t.idempotencyKey),
    index('orders_customer_idx').on(t.tenantId, t.customerId),
    // Dashboard and reports read sales by day.
    index('orders_created_idx').on(t.tenantId, t.createdAt),
  ],
);

export const orderLines = sales.table(
  'order_lines',
  {
    id: id(),
    tenantId: tenantId(),
    orderId: uuid('order_id').notNull(),
    lineNo: integer('line_no').notNull(),
    variantId: uuid('variant_id').notNull(),
    sku: text('sku').notNull(),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'number' }).notNull(),
    discountMinor: bigint('discount_minor', { mode: 'number' }).notNull(),
    lineTotalMinor: bigint('line_total_minor', { mode: 'number' }).notNull(),
    vatMinor: bigint('vat_minor', { mode: 'number' }).notNull(),
  },
  (t) => [
    uniqueIndex('order_lines_order_line_key').on(t.tenantId, t.orderId, t.lineNo),
    check('order_lines_quantity_positive', sql`${t.quantity} > 0`),
    check('order_lines_amounts_valid', sql`${t.lineTotalMinor} >= 0 AND ${t.discountMinor} >= 0`),
  ],
);

export const returns = sales.table(
  'returns',
  {
    id: id(),
    tenantId: tenantId(),
    orderId: uuid('order_id').notNull(),
    seq: integer('seq').notNull(),
    number: text('number').notNull(),
    /** Value of the items brought back (VAT-inclusive). */
    returnedMinor: bigint('returned_minor', { mode: 'number' }).notNull(),
    returnedVatMinor: bigint('returned_vat_minor', { mode: 'number' }).notNull(),
    /** Value of the items given in exchange (VAT-inclusive). */
    exchangeMinor: bigint('exchange_minor', { mode: 'number' }).notNull(),
    exchangeVatMinor: bigint('exchange_vat_minor', { mode: 'number' }).notNull(),
    /** Positive: refunded to the customer. Negative: the customer paid the difference. */
    refundMinor: bigint('refund_minor', { mode: 'number' }).notNull(),
    reason: text('reason'),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('returns_tenant_seq_key').on(t.tenantId, t.seq),
    uniqueIndex('returns_tenant_number_key').on(t.tenantId, t.number),
    uniqueIndex('returns_tenant_idempotency_key').on(t.tenantId, t.idempotencyKey),
    index('returns_order_idx').on(t.tenantId, t.orderId),
  ],
);

export const returnLines = sales.table(
  'return_lines',
  {
    id: id(),
    tenantId: tenantId(),
    returnId: uuid('return_id').notNull(),
    orderLineId: uuid('order_line_id').notNull(),
    quantity: integer('quantity').notNull(),
    restock: boolean('restock').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    vatMinor: bigint('vat_minor', { mode: 'number' }).notNull(),
  },
  (t) => [
    index('return_lines_order_line_idx').on(t.tenantId, t.orderLineId),
    check('return_lines_quantity_positive', sql`${t.quantity} > 0`),
  ],
);

/** Items handed over in an exchange, for example the same shoe one size up. */
export const exchangeLines = sales.table(
  'exchange_lines',
  {
    id: id(),
    tenantId: tenantId(),
    returnId: uuid('return_id').notNull(),
    lineNo: integer('line_no').notNull(),
    variantId: uuid('variant_id').notNull(),
    sku: text('sku').notNull(),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'number' }).notNull(),
    discountMinor: bigint('discount_minor', { mode: 'number' }).notNull(),
    lineTotalMinor: bigint('line_total_minor', { mode: 'number' }).notNull(),
    vatMinor: bigint('vat_minor', { mode: 'number' }).notNull(),
  },
  (t) => [check('exchange_lines_quantity_positive', sql`${t.quantity} > 0`)],
);

/** Money in (positive) or out (negative, refunds). No card data is ever stored. */
export const payments = sales.table(
  'payments',
  {
    id: id(),
    tenantId: tenantId(),
    orderId: uuid('order_id').notNull(),
    returnId: uuid('return_id'),
    method: paymentMethod('method').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    reference: text('reference'),
    createdAt: createdAt(),
  },
  (t) => [
    index('payments_order_idx').on(t.tenantId, t.orderId),
    check('payments_amount_nonzero', sql`${t.amountMinor} <> 0`),
  ],
);
