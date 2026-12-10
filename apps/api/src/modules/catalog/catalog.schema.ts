import { bigint, boolean, index, pgSchema, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, tenantId, updatedAt } from '../../db/columns';

export const catalog = pgSchema('catalog');

/** A style is the product as a shopper thinks of it, for example "Runner 100". */
export const styles = catalog.table(
  'styles',
  {
    id: id(),
    tenantId: tenantId(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    brand: text('brand'),
    category: text('category'),
    sizeSystem: text('size_system').notNull().default('US'),
    priceMinor: bigint('price_minor', { mode: 'number' }),
    currency: text('currency').notNull().default('NPR'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('styles_tenant_code_key').on(t.tenantId, t.code)],
);

/** A variant is one sellable item: style × colour × size × width, with its own SKU and barcode. */
export const variants = catalog.table(
  'variants',
  {
    id: id(),
    tenantId: tenantId(),
    styleId: uuid('style_id')
      .notNull()
      .references(() => styles.id),
    sku: text('sku').notNull(),
    color: text('color').notNull(),
    size: text('size').notNull(),
    width: text('width'),
    barcode: text('barcode'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('variants_tenant_sku_key').on(t.tenantId, t.sku),
    uniqueIndex('variants_tenant_barcode_key').on(t.tenantId, t.barcode),
    index('variants_style_idx').on(t.tenantId, t.styleId),
  ],
);
