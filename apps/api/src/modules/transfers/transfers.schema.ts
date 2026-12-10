import { index, integer, pgSchema, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, tenantId, updatedAt } from '../../db/columns';

export const transfers = pgSchema('transfers');

export const transferStatus = transfers.enum('transfer_status', [
  'requested',
  'approved',
  'in_transit',
  'received',
  'cancelled',
]);

export const stockTransfers = transfers.table(
  'stock_transfers',
  {
    id: id(),
    tenantId: tenantId(),
    seq: integer('seq').notNull(),
    number: text('number').notNull(),
    fromLocationId: uuid('from_location_id').notNull(),
    toLocationId: uuid('to_location_id').notNull(),
    transitLocationId: uuid('transit_location_id'),
    status: transferStatus('status').notNull().default('requested'),
    note: text('note'),
    requestedBy: uuid('requested_by').notNull(),
    approvedBy: uuid('approved_by'),
    approvedAt: timestamp('approved_at', { withTimezone: true, mode: 'date' }),
    shippedBy: uuid('shipped_by'),
    shippedAt: timestamp('shipped_at', { withTimezone: true, mode: 'date' }),
    shipIdempotencyKey: text('ship_idempotency_key'),
    shipRequestHash: text('ship_request_hash'),
    receivedBy: uuid('received_by'),
    receivedAt: timestamp('received_at', { withTimezone: true, mode: 'date' }),
    receiveIdempotencyKey: text('receive_idempotency_key'),
    receiveRequestHash: text('receive_request_hash'),
    receiveNote: text('receive_note'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('stock_transfers_tenant_seq_key').on(t.tenantId, t.seq),
    uniqueIndex('stock_transfers_tenant_number_key').on(t.tenantId, t.number),
    index('stock_transfers_status_idx').on(t.tenantId, t.status),
  ],
);

export const stockTransferLines = transfers.table(
  'stock_transfer_lines',
  {
    id: id(),
    tenantId: tenantId(),
    transferId: uuid('transfer_id').notNull(),
    variantId: uuid('variant_id').notNull(),
    quantityRequested: integer('quantity_requested').notNull(),
    quantityShipped: integer('quantity_shipped').notNull().default(0),
    quantityReceived: integer('quantity_received').notNull().default(0),
    /** Shipped but not received: written off as shrinkage from the in-transit location. */
    quantityShort: integer('quantity_short').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('stock_transfer_lines_transfer_variant_key').on(
      t.tenantId,
      t.transferId,
      t.variantId,
    ),
  ],
);
