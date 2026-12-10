import {
  boolean,
  index,
  integer,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, tenantId, updatedAt } from '../../db/columns';

export const counts = pgSchema('counts');

export const countStatus = counts.enum('count_status', [
  'draft',
  'counting',
  'review',
  'posted',
  'cancelled',
]);
export const countScope = counts.enum('count_scope', ['all', 'category', 'variants']);

export const stockCounts = counts.table(
  'stock_counts',
  {
    id: id(),
    tenantId: tenantId(),
    seq: integer('seq').notNull(),
    number: text('number').notNull(),
    locationId: uuid('location_id').notNull(),
    scope: countScope('scope').notNull(),
    category: text('category'),
    blind: boolean('blind').notNull().default(true),
    status: countStatus('status').notNull().default('draft'),
    note: text('note'),
    createdBy: uuid('created_by').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'date' }),
    submittedAt: timestamp('submitted_at', { withTimezone: true, mode: 'date' }),
    postedAt: timestamp('posted_at', { withTimezone: true, mode: 'date' }),
    postedBy: uuid('posted_by'),
    postIdempotencyKey: text('post_idempotency_key'),
    postRequestHash: text('post_request_hash'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('stock_counts_tenant_seq_key').on(t.tenantId, t.seq),
    uniqueIndex('stock_counts_tenant_number_key').on(t.tenantId, t.number),
    index('stock_counts_location_idx').on(t.tenantId, t.locationId, t.status),
  ],
);

/**
 * One item in a count. `expectedAtCount` is the book quantity at the moment the item was last
 * counted, so sales and receipts during the count do not distort the variance: posting applies
 * (counted − expectedAtCount) on top of whatever the balance is by then.
 */
export const stockCountLines = counts.table(
  'stock_count_lines',
  {
    id: id(),
    tenantId: tenantId(),
    countId: uuid('count_id').notNull(),
    variantId: uuid('variant_id').notNull(),
    inScope: boolean('in_scope').notNull().default(true),
    countedQuantity: integer('counted_quantity'),
    expectedAtCount: integer('expected_at_count'),
    countedBy: uuid('counted_by'),
    countedAt: timestamp('counted_at', { withTimezone: true, mode: 'date' }),
    postedVariance: integer('posted_variance'),
    movementId: uuid('movement_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('stock_count_lines_count_variant_key').on(t.tenantId, t.countId, t.variantId),
  ],
);

/**
 * Scans already applied to a count, by Idempotency-Key, so a retried "add" scan (for example
 * after a dropped Wi-Fi connection) is not counted twice (SEC-16).
 */
export const countScans = counts.table(
  'count_scans',
  {
    id: id(),
    tenantId: tenantId(),
    countId: uuid('count_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    variantId: uuid('variant_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('count_scans_key').on(t.tenantId, t.countId, t.idempotencyKey)],
);
