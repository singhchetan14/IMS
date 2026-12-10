import { Injectable } from '@nestjs/common';
import {
  type AddVariantsInput,
  type CreateStyleInput,
  type ImportRow,
  inStoreEan13,
  type UpdateStyleInput,
  type UpdateVariantInput,
} from '@ims/shared';
import { and, asc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { AppError, conflict, notFound } from '../../common/errors';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService } from '../audit';
import { OutboxService } from '../platform';
import { styles, variants } from './catalog.schema';

export type Style = typeof styles.$inferSelect & { etag: string };
export type Variant = typeof variants.$inferSelect & { etag: string };
export type StyleWithVariants = Style & { variants: Variant[] };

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

/**
 * Optimistic concurrency token. A row's updated_at changes on every write, so a client
 * that edits a stale copy gets 412 instead of silently overwriting someone else's change.
 */
export function etagOf(row: { id: string; updatedAt: Date }): string {
  return `"${row.id.slice(-12)}-${row.updatedAt.getTime().toString(36)}"`;
}

function withEtag<T extends { id: string; updatedAt: Date }>(row: T): T & { etag: string } {
  return { ...row, etag: etagOf(row) };
}

function checkIfMatch(ifMatch: string | undefined, current: string): void {
  if (!ifMatch) {
    throw new AppError(
      'PRECONDITION_REQUIRED',
      'Send the If-Match header with the ETag you last read',
      428,
    );
  }
  const accepted = ifMatch.split(',').map((t) => t.trim().replace(/^W\//, ''));
  if (!accepted.includes(current) && !accepted.includes('*')) {
    throw new AppError(
      'PRECONDITION_FAILED',
      'Someone else changed this item. Reload it and try again.',
      412,
      { etag: current },
    );
  }
}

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

export interface ImportLookup {
  /** Existing styles by code. */
  styles: Map<string, { id: string; name: string; active: boolean }>;
  /** Existing variants by SKU. */
  variants: Map<string, { id: string; styleId: string; barcode: string | null; active: boolean }>;
  /** Barcodes already used, with the SKU that holds each. */
  barcodes: Map<string, string>;
}

export interface CatalogImportResult {
  stylesCreated: number;
  stylesUpdated: number;
  variantsCreated: number;
  variantsExisting: number;
  /** Every row's variant id by SKU, for opening stock. */
  variantIdBySku: Map<string, string>;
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
      return { ...withEtag(style), variants: created.map(withEtag) };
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
      return found.map((s) => ({
        ...withEtag(s),
        variants: vs.filter((v) => v.styleId === s.id).map(withEtag),
      }));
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
      return { ...withEtag(style), variants: vs.map(withEtag) };
    });
  }

  async updateStyle(
    auth: AuthUser,
    styleId: string,
    input: UpdateStyleInput,
    ifMatch: string | undefined,
    meta: RequestMeta,
  ): Promise<Style> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [current] = await tx.select().from(styles).where(eq(styles.id, styleId)).for('update');
      if (!current) throw notFound('Style');
      checkIfMatch(ifMatch, etagOf(current));
      const [updated] = await tx
        .update(styles)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(styles.id, styleId))
        .returning();
      if (!updated) throw notFound('Style');
      // Archiving a style archives its variants too, so none of them can be sold or received.
      if (input.active === false) {
        await tx
          .update(variants)
          .set({ active: false, updatedAt: new Date() })
          .where(and(eq(variants.styleId, styleId), eq(variants.active, true)));
      }
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: input.active === false ? 'catalog.style_archived' : 'catalog.style_updated',
        entityType: 'style',
        entityId: styleId,
        before: pick(current, Object.keys(input)),
        after: pick(updated, Object.keys(input)),
        meta,
      });
      await this.outbox.publish(tx, auth.tenantId, {
        topic: 'catalog.style_updated',
        aggregateType: 'style',
        aggregateId: styleId,
        payload: { styleId, changed: Object.keys(input) },
      });
      return withEtag(updated);
    });
  }

  async updateVariant(
    auth: AuthUser,
    variantId: string,
    input: UpdateVariantInput,
    ifMatch: string | undefined,
    meta: RequestMeta,
  ): Promise<Variant> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [current] = await tx
        .select()
        .from(variants)
        .where(eq(variants.id, variantId))
        .for('update');
      if (!current) throw notFound('Item');
      checkIfMatch(ifMatch, etagOf(current));
      if (input.active === true) {
        const [style] = await tx
          .select({ active: styles.active })
          .from(styles)
          .where(eq(styles.id, current.styleId));
        if (!style?.active) throw conflict('Restore the style before restoring its sizes');
      }
      const [updated] = await tx
        .update(variants)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(variants.id, variantId))
        .returning();
      if (!updated) throw notFound('Item');
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: input.active === false ? 'catalog.variant_archived' : 'catalog.variant_updated',
        entityType: 'variant',
        entityId: variantId,
        before: pick(current, Object.keys(input)),
        after: pick(updated, Object.keys(input)),
        meta,
      });
      await this.outbox.publish(tx, auth.tenantId, {
        topic: 'catalog.variant_updated',
        aggregateType: 'variant',
        aggregateId: variantId,
        payload: { variantId, styleId: updated.styleId, changed: Object.keys(input) },
      });
      return withEtag(updated);
    });
  }

  /** Adds sizes or colours to an existing style (for example a new size from a size grid). */
  async addVariants(
    auth: AuthUser,
    styleId: string,
    input: AddVariantsInput,
    meta: RequestMeta,
  ): Promise<Variant[]> {
    const skus = new Set(input.variants.map((v) => v.sku));
    if (skus.size !== input.variants.length) throw conflict('Each variant needs a different SKU');
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [style] = await tx.select().from(styles).where(eq(styles.id, styleId));
      if (!style) throw notFound('Style');
      if (!style.active) throw conflict('This style is archived');
      const created = await tx
        .insert(variants)
        .values(
          input.variants.map((v) => ({
            tenantId: auth.tenantId,
            styleId,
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
        action: 'catalog.variants_added',
        entityType: 'style',
        entityId: styleId,
        after: { variants: created.map((v) => v.sku) },
        meta,
      });
      await this.outbox.publish(tx, auth.tenantId, {
        topic: 'catalog.variants_added',
        aggregateType: 'style',
        aggregateId: styleId,
        payload: { styleId, variantIds: created.map((v) => v.id) },
      });
      return created.map(withEtag);
    });
  }

  /**
   * Gives every variant without a barcode an in-store EAN-13 (GS1 prefix 20, which is
   * reserved for in-store use). Numbers continue from the highest one the shop already has.
   */
  async assignBarcodes(
    auth: AuthUser,
    variantIds: string[] | undefined,
    meta: RequestMeta,
  ): Promise<{ assigned: { variantId: string; barcode: string }[] }> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${'barcodes:' + auth.tenantId}, 0))`,
      );
      const missing = await tx
        .select({ id: variants.id, sku: variants.sku })
        .from(variants)
        .where(
          and(isNull(variants.barcode), variantIds ? inArray(variants.id, variantIds) : undefined),
        )
        .orderBy(asc(variants.sku));
      if (missing.length === 0) return { assigned: [] };
      const [top] = await tx
        .select({
          max: sql<string | null>`max(substring(${variants.barcode} from 3 for 10))`,
        })
        .from(variants)
        .where(sql`${variants.barcode} ~ '^20[0-9]{11}$'`);
      let next = Number(top?.max ?? 0) + 1;
      const assigned: { variantId: string; barcode: string }[] = [];
      for (const v of missing) {
        const barcode = inStoreEan13(next++);
        await tx
          .update(variants)
          .set({ barcode, updatedAt: new Date() })
          .where(eq(variants.id, v.id));
        assigned.push({ variantId: v.id, barcode });
      }
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'catalog.barcodes_assigned',
        entityType: 'variant',
        entityId: null,
        after: {
          count: assigned.length,
          first: assigned[0]?.barcode,
          last: assigned.at(-1)?.barcode,
        },
        meta,
      });
      return { assigned };
    });
  }

  /** Data for printing shelf or box labels, one entry per copy, in the order requested. */
  async labels(auth: AuthUser, variantIds: string[], copies: number): Promise<LabelData[]> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const rows = await tx
        .select({
          variantId: variants.id,
          styleName: styles.name,
          brand: styles.brand,
          sku: variants.sku,
          color: variants.color,
          size: variants.size,
          width: variants.width,
          barcode: variants.barcode,
          priceMinor: styles.priceMinor,
          currency: styles.currency,
        })
        .from(variants)
        .innerJoin(styles, eq(styles.id, variants.styleId))
        .where(inArray(variants.id, [...new Set(variantIds)]));
      const byId = new Map(rows.map((r) => [r.variantId, r]));
      if (byId.size !== new Set(variantIds).size) throw notFound('Item');
      return variantIds.flatMap((id) => Array.from({ length: copies }, () => byId.get(id)!));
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
  /** Public API for other modules: the variants (sizes, colours) of one style. */
  async styleVariantsInTx(tx: Tx, styleId: string): Promise<VariantSummary[]> {
    const [style] = await tx.select({ id: styles.id }).from(styles).where(eq(styles.id, styleId));
    if (!style) throw notFound('Style');
    return this.summaries(tx, eq(variants.styleId, styleId));
  }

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

  /** Public API for imports: which styles, SKUs and barcodes already exist. */
  async importLookupInTx(
    tx: Tx,
    codes: string[],
    skus: string[],
    barcodes: string[],
  ): Promise<ImportLookup> {
    const result: ImportLookup = { styles: new Map(), variants: new Map(), barcodes: new Map() };
    for (const chunk of chunks(codes, 1000)) {
      const rows = await tx
        .select({ id: styles.id, code: styles.code, name: styles.name, active: styles.active })
        .from(styles)
        .where(inArray(styles.code, chunk));
      for (const r of rows) result.styles.set(r.code, r);
    }
    for (const chunk of chunks(skus, 1000)) {
      const rows = await tx
        .select({
          id: variants.id,
          sku: variants.sku,
          styleId: variants.styleId,
          barcode: variants.barcode,
          active: variants.active,
        })
        .from(variants)
        .where(inArray(variants.sku, chunk));
      for (const r of rows) result.variants.set(r.sku, r);
    }
    for (const chunk of chunks(barcodes, 1000)) {
      const rows = await tx
        .select({ sku: variants.sku, barcode: variants.barcode })
        .from(variants)
        .where(inArray(variants.barcode, chunk));
      for (const r of rows) if (r.barcode) result.barcodes.set(r.barcode, r.sku);
    }
    return result;
  }

  /**
   * Public API for imports: creates missing styles and sizes and (optionally) updates the
   * details of existing styles, inside the caller's transaction. Never deletes or archives.
   * Records one summary audit event and one outbox event for the whole import.
   */
  async importInTx(
    tx: Tx,
    auth: Pick<AuthUser, 'id' | 'tenantId'>,
    rows: ImportRow[],
    opts: { updateExisting: boolean; currency?: string },
    meta: RequestMeta,
  ): Promise<CatalogImportResult> {
    const lookup = await this.importLookupInTx(
      tx,
      [...new Set(rows.map((r) => r.styleCode))],
      rows.map((r) => r.sku),
      rows.flatMap((r) => (r.barcode ? [r.barcode] : [])),
    );
    const problems: { line: number; message: string }[] = [];
    for (const r of rows) {
      const style = lookup.styles.get(r.styleCode);
      if (style && !style.active) {
        problems.push({ line: r.line, message: `Style ${r.styleCode} is archived` });
      }
      const existing = lookup.variants.get(r.sku);
      if (existing && style && existing.styleId !== style.id) {
        problems.push({ line: r.line, message: `SKU ${r.sku} belongs to another style` });
      }
      if (existing && !existing.active) {
        problems.push({ line: r.line, message: `Size ${r.sku} is archived` });
      }
      const holder = r.barcode ? lookup.barcodes.get(r.barcode) : undefined;
      if (holder && holder !== r.sku) {
        problems.push({
          line: r.line,
          message: `Barcode ${r.barcode} is already used by ${holder}`,
        });
      }
    }
    if (problems.length) {
      throw conflict('Some rows clash with products that already exist', problems.slice(0, 100));
    }

    // One entry per style: the first row of each style carries its details.
    const byStyle = new Map<string, ImportRow[]>();
    for (const r of rows) byStyle.set(r.styleCode, [...(byStyle.get(r.styleCode) ?? []), r]);

    let stylesCreated = 0;
    let stylesUpdated = 0;
    const styleIdByCode = new Map<string, string>();
    const newStyles = [...byStyle].filter(([code]) => !lookup.styles.has(code));
    for (const chunk of chunks(newStyles, 500)) {
      const created = await tx
        .insert(styles)
        .values(
          chunk.map(([code, group]) => {
            const first = group[0]!;
            return {
              tenantId: auth.tenantId,
              code,
              name: first.name,
              brand: first.brand,
              category: first.category,
              priceMinor: group.find((g) => g.priceMinor !== undefined)?.priceMinor,
              ...(opts.currency ? { currency: opts.currency } : {}),
            };
          }),
        )
        .returning({ id: styles.id, code: styles.code });
      for (const c of created) styleIdByCode.set(c.code, c.id);
      stylesCreated += created.length;
    }
    for (const [code, group] of byStyle) {
      const existing = lookup.styles.get(code);
      if (!existing) continue;
      styleIdByCode.set(code, existing.id);
      if (!opts.updateExisting) continue;
      const first = group[0]!;
      const price = group.find((g) => g.priceMinor !== undefined)?.priceMinor;
      await tx
        .update(styles)
        .set({
          name: first.name,
          ...(first.brand !== undefined ? { brand: first.brand } : {}),
          ...(first.category !== undefined ? { category: first.category } : {}),
          ...(price !== undefined ? { priceMinor: price } : {}),
          updatedAt: new Date(),
        })
        .where(eq(styles.id, existing.id));
      stylesUpdated++;
    }

    const variantIdBySku = new Map<string, string>();
    let variantsExisting = 0;
    const toCreate: ImportRow[] = [];
    for (const r of rows) {
      const existing = lookup.variants.get(r.sku);
      if (existing) {
        variantIdBySku.set(r.sku, existing.id);
        variantsExisting++;
        if (r.barcode && !existing.barcode) {
          await tx
            .update(variants)
            .set({ barcode: r.barcode, updatedAt: new Date() })
            .where(eq(variants.id, existing.id));
        }
      } else toCreate.push(r);
    }
    for (const chunk of chunks(toCreate, 1000)) {
      const created = await tx
        .insert(variants)
        .values(
          chunk.map((r) => ({
            tenantId: auth.tenantId,
            styleId: styleIdByCode.get(r.styleCode)!,
            sku: r.sku,
            color: r.color,
            size: r.size,
            width: r.width,
            barcode: r.barcode,
          })),
        )
        .returning({ id: variants.id, sku: variants.sku });
      for (const c of created) variantIdBySku.set(c.sku, c.id);
    }

    const summary = {
      rows: rows.length,
      stylesCreated,
      stylesUpdated,
      variantsCreated: toCreate.length,
      variantsExisting,
    };
    await this.audit.record(tx, auth.tenantId, {
      actorId: auth.id,
      action: 'catalog.imported',
      entityType: 'import',
      entityId: null,
      after: { ...summary, styleCodes: [...byStyle.keys()].slice(0, 200) },
      meta,
    });
    await this.outbox.publish(tx, auth.tenantId, {
      topic: 'catalog.imported',
      aggregateType: 'tenant',
      aggregateId: auth.tenantId,
      payload: { ...summary, styleIds: [...styleIdByCode.values()] },
    });
    return { ...summary, variantIdBySku };
  }
}

function pick(row: object, keys: string[]): Record<string, unknown> {
  const source = row as Record<string, unknown>;
  return Object.fromEntries(keys.map((k) => [k, source[k] ?? null]));
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
