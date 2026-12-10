import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgSchema, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { createdAt, tenantId, updatedAt } from '../../db/columns';

export const replenishment = pgSchema('replenishment');

/**
 * Reorder rule for one item (variant) at one location. "Low stock" means available is at or
 * below the reorder point; suggestions fill up to max. Rules are switched off, not deleted.
 */
export const reorderRules = replenishment.table(
  'rules',
  {
    tenantId: tenantId(),
    variantId: uuid('variant_id').notNull(),
    locationId: uuid('location_id').notNull(),
    min: integer('min').notNull(),
    max: integer('max').notNull(),
    reorderPoint: integer('reorder_point').notNull(),
    preferredSupplierId: uuid('preferred_supplier_id'),
    active: boolean('active').notNull().default(true),
    updatedBy: uuid('updated_by').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.variantId, t.locationId] }),
    index('rules_location_idx').on(t.tenantId, t.locationId),
    check(
      'rules_values_valid',
      sql`${t.min} >= 0 AND ${t.max} >= ${t.min} AND ${t.reorderPoint} >= 0 AND ${t.reorderPoint} <= ${t.max}`,
    ),
  ],
);

/** One row per shop: the rule used for items that have no rule of their own. */
export const replenishmentSettings = replenishment.table(
  'settings',
  {
    tenantId: uuid('tenant_id').primaryKey(),
    defaultReorderPoint: integer('default_reorder_point').notNull(),
    defaultMax: integer('default_max').notNull(),
    updatedBy: uuid('updated_by').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'settings_values_valid',
      sql`${t.defaultReorderPoint} >= 0 AND ${t.defaultMax} >= ${t.defaultReorderPoint}`,
    ),
  ],
);
