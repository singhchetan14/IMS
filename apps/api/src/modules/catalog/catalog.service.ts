import { Injectable } from '@nestjs/common';
import type { CreateStyleInput } from '@ims/shared';
import { and, asc, eq, ilike, inArray, or } from 'drizzle-orm';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { conflict, notFound } from '../../common/errors';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService } from '../audit';
import { OutboxService } from '../platform';
import { styles, variants } from './catalog.schema';

export type Style = typeof styles.$inferSelect;
export type Variant = typeof variants.$inferSelect;
export type StyleWithVariants = Style & { variants: Variant[] };

export interface VariantPricing extends VariantSummary {
  priceMinor: number | null;
  currency: string;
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

@Injectable()
export class CatalogService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async createStyle(
    auth: AuthUser,
    input: CreateStyleInput,
    meta: RequestMeta,
  ): Promise<StyleWithVariants> {
    const skus = new Set(input.variants.map((v) => v.sku));
    if (skus.size !== input.variants.length) throw conflict('Each variant needs a different SKU');
    const barcodes = input.variants.flatMap((v) => (v.barcode ? [v.barcode] : []));
    if (new Set(barcodes).size !== barcodes.length)
      throw conflict('Each variant needs a different barcode');

    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [style] = await tx
        .insert(styles)
        .values({
          tenantId: auth.tenantId,
          code: input.code,
          name: input.name,
          brand: input.brand,
          category: input.category,
          sizeSystem: input.sizeSystem,
          priceMinor: input.priceMinor,
          currency: input.currency,
        })
        .returning();
      if (!style) throw new Error('Style insert returned no row');
      const created = await tx
        .insert(variants)
        .values(
          input.variants.map((v) => ({
            tenantId: auth.tenantId,
            styleId: style.id,
            sku: v.sku,
            color: v.color,
            size: v.size,
            width: v.width,
            barcode: v.barcode,
          })),
        )
        .returning();
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'catalog.style_created',
        entityType: 'style',
        entityId: style.id,
        after: { code: style.code, name: style.name, variants: created.map((v) => v.sku) },
        meta,
      });
      await this.outbox.publish(tx, auth.tenantId, {
        topic: 'catalog.style_created',
        aggregateType: 'style',
        aggregateId: style.id,
        payload: { styleId: style.id, variantIds: created.map((v) => v.id) },
      });
      return { ...style, variants: created };
    });
  }

  async listStyles(
    auth: AuthUser,
    opts: { q?: string; limit: number },
  ): Promise<StyleWithVariants[]> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const pattern = opts.q ? `%${escapeLike(opts.q)}%` : undefined;
      const found = await tx
        .select()
        .from(styles)
        .where(pattern ? or(ilike(styles.name, pattern), ilike(styles.code, pattern)) : undefined)
        .orderBy(asc(styles.name))
        .limit(opts.limit);
      if (found.length === 0) return [];
      const vs = await tx
        .select()
        .from(variants)
        .where(
          inArray(
            variants.styleId,
            found.map((s) => s.id),
          ),
        )
        .orderBy(asc(variants.sku));
      return found.map((s) => ({ ...s, variants: vs.filter((v) => v.styleId === s.id) }));
    });
  }

  async getStyle(auth: AuthUser, styleId: string): Promise<StyleWithVariants> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [style] = await tx.select().from(styles).where(eq(styles.id, styleId));
      if (!style) throw notFound('Style');
      const vs = await tx
        .select()
        .from(variants)
        .where(eq(variants.styleId, styleId))
        .orderBy(asc(variants.sku));
      return { ...style, variants: vs };
    });
  }

  async findByBarcode(auth: AuthUser, code: string): Promise<VariantSummary> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [found] = await this.summaries(
        tx,
        or(eq(variants.barcode, code), eq(variants.sku, code)),
      );
      if (!found) throw notFound('Item');
      return found;
    });
  }

  /** Public API for other modules: variant summaries inside the caller's transaction. */
  async variantSummaries(tx: Tx, ids: string[]): Promise<VariantSummary[]> {
    if (ids.length === 0) return [];
    return this.summaries(tx, inArray(variants.id, ids));
  }

  /** Public API for other modules: variant summaries with the style's price (VAT-inclusive). */
  async variantPricing(tx: Tx, ids: string[]): Promise<VariantPricing[]> {
    if (ids.length === 0) return [];
    return tx
      .select({
        id: variants.id,
        styleId: variants.styleId,
        styleName: styles.name,
        sku: variants.sku,
        color: variants.color,
        size: variants.size,
        width: variants.width,
        barcode: variants.barcode,
        active: variants.active,
        priceMinor: styles.priceMinor,
        currency: styles.currency,
      })
      .from(variants)
      .innerJoin(styles, eq(styles.id, variants.styleId))
      .where(inArray(variants.id, ids));
  }

  /** Public API for other modules: the variant with this barcode or SKU, inside a transaction. */
  async variantByCodeInTx(tx: Tx, code: string): Promise<VariantSummary | null> {
    const [found] = await this.summaries(
      tx,
      or(eq(variants.barcode, code), eq(variants.sku, code)),
    );
    return found ?? null;
  }

  /** Public API for other modules: ids of active variants, optionally of one category. */
  async activeVariantIdsInTx(tx: Tx, opts: { category?: string } = {}): Promise<string[]> {
    const rows = await tx
      .select({ id: variants.id })
      .from(variants)
      .innerJoin(styles, eq(styles.id, variants.styleId))
      .where(
        and(
          eq(variants.active, true),
          eq(styles.active, true),
          opts.category ? eq(styles.category, opts.category) : undefined,
        ),
      )
      .orderBy(asc(variants.sku));
    return rows.map((r) => r.id);
  }

  /** Public API for other modules: is this variant in the catalog and sellable? */
  async assertActiveVariant(tx: Tx, variantId: string): Promise<void> {
    const [v] = await tx
      .select({ id: variants.id })
      .from(variants)
      .where(and(eq(variants.id, variantId), eq(variants.active, true)));
    if (!v) throw notFound('Item');
  }

  private summaries(tx: Tx, where: ReturnType<typeof eq> | undefined): Promise<VariantSummary[]> {
    return tx
      .select({
        id: variants.id,
        styleId: variants.styleId,
        styleName: styles.name,
        sku: variants.sku,
        color: variants.color,
        size: variants.size,
        width: variants.width,
        barcode: variants.barcode,
        active: variants.active,
      })
      .from(variants)
      .innerJoin(styles, eq(styles.id, variants.styleId))
      .where(where);
  }
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
