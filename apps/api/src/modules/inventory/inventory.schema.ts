import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, tenantId, updatedAt } from '../../db/columns';

export const inventory = pgSchema('inventory');

export const locationType = inventory.enum('location_type', [
  'store',
  'warehouse',
  'display',
  'in_transit',
]);

export const locations = inventory.table(
  'locations',
  {
    id: id(),
    tenantId: tenantId(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    type: locationType('type').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('locations_tenant_code_key').on(t.tenantId, t.code)],
);

/**
 * The stock ledger. Append-only: a database trigger rejects UPDATE and DELETE.
 * Balances are derived from these rows and can always be rebuilt from them.
 */
export const stockMovements = inventory.table(
  'stock_movements',
  {
    id: id(),
    tenantId: tenantId(),
    /** Monotonic per database; gives a total order for replay and reconciliation. */
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
    variantId: uuid('variant_id').notNull(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    quantity: integer('quantity').notNull(),
    reason: text('reason').notNull(),
    note: text('note'),
    referenceType: text('reference_type'),
    referenceId: text('reference_id'),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('stock_movements_idempotency_key').on(t.tenantId, t.idempotencyKey),
    index('stock_movements_item_idx').on(t.tenantId, t.variantId, t.locationId, t.seq),
    check('stock_movements_quantity_nonzero', sql`${t.quantity} <> 0`),
  ],
);

/**
 * Current balance per variant per location. Changed only in the same transaction as a
 * movement, with a guarded update so stock can never go below zero.
 */
export const stockBalances = inventory.table(
  'stock_balances',
  {
    tenantId: tenantId(),
    variantId: uuid('variant_id').notNull(),
    locationId: uuid('location_id')
      .notNull()
      .references(() => locations.id),
    onHand: integer('on_hand').notNull().default(0),
    reserved: integer('reserved').notNull().default(0),
    version: integer('version').notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.variantId, t.locationId] }),
    check('stock_balances_on_hand_nonnegative', sql`${t.onHand} >= 0`),
    check(
      'stock_balances_reserved_valid',
      sql`${t.reserved} >= 0 AND ${t.reserved} <= ${t.onHand}`,
    ),
  ],
);
