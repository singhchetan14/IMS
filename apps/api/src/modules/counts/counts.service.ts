import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type CountLineInput,
  type CountStatus,
  countVariance,
  type CreateCountInput,
  hasPermission,
  type PostCountInput,
} from '@ims/shared';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import {
  assertLocationAllowed,
  isLocationAllowed,
  scopeCondition,
} from '../../common/location-scope';
import { AppError, conflict, notFound } from '../../common/errors';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService, canonicalJson } from '../audit';
import { CatalogService, type VariantSummary } from '../catalog';
import { InventoryService } from '../inventory';
import { OutboxService } from '../platform';
import { countScans, stockCountLines, stockCounts } from './counts.schema';

export type StockCount = typeof stockCounts.$inferSelect;
type CountLine = typeof stockCountLines.$inferSelect;

export interface CountLineView {
  id: string;
  variantId: string;
  variant: VariantSummary | null;
  inScope: boolean;
  countedQuantity: number | null;
  countedAt: Date | null;
  /** Book quantity when the item was counted. Hidden during a blind count. */
  expectedQuantity: number | null;
  variance: number | null;
  postedVariance: number | null;
}

export interface CountView extends Omit<StockCount, 'postIdempotencyKey' | 'postRequestHash'> {
  /** False while expected quantities are hidden from this user (blind count). */
  showsExpected: boolean;
  summary: {
    lines: number;
    counted: number;
    uncounted: number;
    /** Sum of variances of counted lines; null when expected quantities are hidden. */
    netVariance: number | null;
  };
  lines: CountLineView[];
}

export interface PostCountResult {
  count: CountView;
  /** True when this request repeated an earlier one with the same Idempotency-Key. */
  replayed: boolean;
}

const OPEN: CountStatus[] = ['draft', 'counting', 'review'];
const INSERT_CHUNK = 500;

/**
 * Stock counts. People scan what is on the shelf; posting turns each difference between the
 * count and the books into a `count_correction` movement in the stock ledger.
 *
 * Counting does not freeze selling. Each line remembers the book quantity at the moment it was
 * counted, and posting applies only (counted − book-at-count), so a sale between counting a
 * shelf and posting the count is neither lost nor double counted.
 */
@Injectable()
export class CountsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly catalog: CatalogService,
    private readonly inventory: InventoryService,
  ) {}

  async create(auth: AuthUser, input: CreateCountInput, meta: RequestMeta): Promise<CountView> {
    assertLocationAllowed(auth, input.locationId);
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const location = await this.inventory.findLocationInTx(tx, input.locationId);
      if (!location) throw notFound('Location');
      if (location.type === 'in_transit') throw conflict('Stock in transit cannot be counted');

      let variantIds: string[] = [];
      if (input.scope === 'variants') {
        variantIds = [...new Set(input.variantIds ?? [])];
        const found = await this.catalog.variantSummaries(tx, variantIds);
        if (found.length !== variantIds.length) throw notFound('Item');
      }

      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`count-seq:${auth.tenantId}`}, 0))`,
      );
      const [last] = await tx
        .select({ seq: stockCounts.seq })
        .from(stockCounts)
        .orderBy(desc(stockCounts.seq))
        .limit(1);
      const seq = (last?.seq ?? 0) + 1;
      const [count] = await tx
        .insert(stockCounts)
        .values({
          tenantId: auth.tenantId,
          seq,
          number: `CNT-${String(seq).padStart(6, '0')}`,
          locationId: input.locationId,
          scope: input.scope,
          category: input.scope === 'category' ? input.category : null,
          blind: input.blind,
          note: input.note,
          createdBy: auth.id,
        })
        .returning();
      if (!count) throw new Error('Count insert returned no row');
      await this.insertLines(tx, auth.tenantId, count.id, variantIds);

      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'counts.count_created',
        entityType: 'stock_count',
        entityId: count.id,
        after: {
          number: count.number,
          locationId: count.locationId,
          scope: count.scope,
          category: count.category,
          blind: count.blind,
          items: variantIds.length || undefined,
        },
        meta,
      });
      return this.view(tx, auth, count.id);
    });
  }

  /** Opens the count for scanning and fixes which items are expected to be counted. */
  async start(auth: AuthUser, countId: string, meta: RequestMeta): Promise<CountView> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const count = await this.lockCount(tx, auth, countId);
      if (count.status !== 'draft') throw conflict(`A ${count.status} count cannot be started`);
      if (count.scope !== 'variants') {
        const ids = await this.catalog.activeVariantIdsInTx(tx, {
          category: count.scope === 'category' ? (count.category ?? undefined) : undefined,
        });
        await this.insertLines(tx, auth.tenantId, count.id, ids);
      }
      await this.setStatus(tx, auth, count, 'counting', { startedAt: new Date() }, meta);
      return this.view(tx, auth, countId);
    });
  }

  /** Records one scan or typed quantity while the count is open. */
  /**
   * Records one scan. With an Idempotency-Key, a retried scan (same key, same body) changes
   * nothing and answers with the line as it is now, so an "add" scan is never counted twice.
   */
  async recordLine(
    auth: AuthUser,
    countId: string,
    input: CountLineInput,
    idempotencyKey?: string,
  ): Promise<{ line: CountLineView; replayed: boolean }> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [count] = await tx
        .select()
        .from(stockCounts)
        .where(eq(stockCounts.id, countId))
        .for('share');
      if (!count || !isLocationAllowed(auth, count.locationId)) throw notFound('Count');
      if (count.status !== 'counting') {
        throw conflict(
          count.status === 'draft' ? 'Start the count before scanning' : 'This count is closed',
        );
      }

      const variant = input.variantId
        ? ((await this.catalog.variantSummaries(tx, [input.variantId]))[0] ?? null)
        : await this.catalog.variantByCodeInTx(tx, input.code ?? '');
      if (!variant) throw notFound('Item');

      if (idempotencyKey) {
        const requestHash = createHash('sha256').update(canonicalJson(input)).digest('hex');
        // The unique key makes a concurrent retry wait here until the first one commits.
        const [claimed] = await tx
          .insert(countScans)
          .values({
            tenantId: auth.tenantId,
            countId,
            idempotencyKey,
            requestHash,
            variantId: variant.id,
          })
          .onConflictDoNothing()
          .returning({ id: countScans.id });
        if (!claimed) {
          const [previous] = await tx
            .select()
            .from(countScans)
            .where(
              and(eq(countScans.countId, countId), eq(countScans.idempotencyKey, idempotencyKey)),
            );
          if (!previous || previous.requestHash !== requestHash) {
            throw new AppError(
              'IDEMPOTENCY_KEY_REUSED',
              'This Idempotency-Key was already used for a different scan',
              422,
            );
          }
          const [current] = await tx
            .select()
            .from(stockCountLines)
            .where(
              and(eq(stockCountLines.countId, countId), eq(stockCountLines.variantId, variant.id)),
            );
          if (!current) throw new Error('Replayed scan has no count line');
          return { line: toLineView(current, variant, showsExpected(auth, count)), replayed: true };
        }
      }

      const [existing] = await tx
        .select()
        .from(stockCountLines)
        .where(and(eq(stockCountLines.countId, countId), eq(stockCountLines.variantId, variant.id)))
        .for('update');
      const counted =
        input.mode === 'add' ? (existing?.countedQuantity ?? 0) + input.quantity : input.quantity;
      if (counted > 1_000_000) throw conflict('Counted quantity is too large');
      const balance = (await this.inventory.balancesInTx(tx, count.locationId, [variant.id])).get(
        variant.id,
      );
      const values = {
        countedQuantity: counted,
        expectedAtCount: balance?.onHand ?? 0,
        countedBy: auth.id,
        countedAt: new Date(),
        updatedAt: new Date(),
      };

      let line: CountLine | undefined;
      if (existing) {
        [line] = await tx
          .update(stockCountLines)
          .set(values)
          .where(eq(stockCountLines.id, existing.id))
          .returning();
      } else {
        [line] = await tx
          .insert(stockCountLines)
          .values({
            tenantId: auth.tenantId,
            countId,
            variantId: variant.id,
            // Found on the shelf but outside the planned scope: still counted and posted.
            inScope: count.scope === 'all',
            ...values,
          })
          .returning();
      }
      if (!line) throw new Error('Count line write returned no row');
      return { line: toLineView(line, variant, showsExpected(auth, count)), replayed: false };
    });
  }

  /** Closes scanning; managers review variances before posting. */
  async submit(auth: AuthUser, countId: string, meta: RequestMeta): Promise<CountView> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const count = await this.lockCount(tx, auth, countId);
      if (count.status !== 'counting')
        throw conflict(`A ${count.status} count cannot be submitted`);
      await this.setStatus(tx, auth, count, 'review', { submittedAt: new Date() }, meta);
      return this.view(tx, auth, countId);
    });
  }

  /** Sends a count under review back for more scanning. */
  async reopen(auth: AuthUser, countId: string, meta: RequestMeta): Promise<CountView> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const count = await this.lockCount(tx, auth, countId);
      if (count.status !== 'review') throw conflict(`A ${count.status} count cannot be reopened`);
      await this.setStatus(tx, auth, count, 'counting', {}, meta);
      return this.view(tx, auth, countId);
    });
  }

  async cancel(auth: AuthUser, countId: string, meta: RequestMeta): Promise<CountView> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const count = await this.lockCount(tx, auth, countId);
      if (!OPEN.includes(count.status))
        throw conflict(`A ${count.status} count cannot be cancelled`);
      await this.setStatus(tx, auth, count, 'cancelled', { cancelledAt: new Date() }, meta);
      return this.view(tx, auth, countId);
    });
  }

  /**
   * Posts the count: one `count_correction` movement per item whose count differs from the
   * books, all in one transaction. Requires an Idempotency-Key; a retry returns the first result.
   */
  async post(
    auth: AuthUser,
    countId: string,
    input: PostCountInput,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<PostCountResult> {
    const requestHash = createHash('sha256')
      .update(canonicalJson({ countId, ...input }))
      .digest('hex');
    return this.db.withTenant(auth.tenantId, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`count-post:${auth.tenantId}:${idempotencyKey}`}, 0))`,
      );
      const count = await this.lockCount(tx, auth, countId);
      if (count.status === 'posted') {
        if (count.postIdempotencyKey === idempotencyKey) {
          if (count.postRequestHash !== requestHash) {
            throw new AppError(
              'IDEMPOTENCY_KEY_REUSED',
              'This Idempotency-Key was already used for a different request',
              422,
            );
          }
          return { count: await this.view(tx, auth, countId), replayed: true };
        }
        throw conflict('This count has already been posted');
      }
      if (count.status !== 'review') {
        throw conflict('Submit the count for review before posting it');
      }

      const lines = await tx
        .select()
        .from(stockCountLines)
        .where(eq(stockCountLines.countId, countId))
        .orderBy(asc(stockCountLines.createdAt))
        .for('update');
      const uncountedIds = lines
        .filter((l) => l.countedQuantity === null && l.inScope)
        .map((l) => l.variantId);
      const current = input.zeroUncounted
        ? await this.inventory.balancesInTx(tx, count.locationId, uncountedIds)
        : new Map<string, { onHand: number }>();

      let corrected = 0;
      let netVariance = 0;
      for (const line of lines) {
        let counted = line.countedQuantity;
        let expected = line.expectedAtCount;
        if (counted === null) {
          if (!input.zeroUncounted || !line.inScope) continue;
          counted = 0;
          expected = current.get(line.variantId)?.onHand ?? 0;
        }
        const variance = counted - (expected ?? 0);
        let movementId: string | null = null;
        if (variance !== 0) {
          const { movement } = await this.inventory.recordMovementInTx(
            tx,
            auth,
            {
              variantId: line.variantId,
              locationId: count.locationId,
              quantity: variance,
              reason: 'count_correction',
              referenceType: 'stock_count',
              referenceId: count.number,
            },
            `${idempotencyKey}:${line.id}`,
            meta,
          );
          movementId = movement.id;
          corrected++;
          netVariance += variance;
        }
        await tx
          .update(stockCountLines)
          .set({
            countedQuantity: counted,
            expectedAtCount: expected,
            postedVariance: variance,
            movementId,
            updatedAt: new Date(),
          })
          .where(eq(stockCountLines.id, line.id));
      }

      await tx
        .update(stockCounts)
        .set({
          status: 'posted',
          postedAt: new Date(),
          postedBy: auth.id,
          postIdempotencyKey: idempotencyKey,
          postRequestHash: requestHash,
          updatedAt: new Date(),
        })
        .where(eq(stockCounts.id, countId));
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'counts.count_posted',
        entityType: 'stock_count',
        entityId: countId,
        before: { status: count.status },
        after: { status: 'posted', corrected, netVariance, zeroUncounted: input.zeroUncounted },
        meta,
      });
      await this.outbox.publish(tx, auth.tenantId, {
        topic: 'counts.count_posted',
        aggregateType: 'stock_count',
        aggregateId: countId,
        payload: { countId, locationId: count.locationId, corrected, netVariance },
      });
      return { count: await this.view(tx, auth, countId), replayed: false };
    });
  }

  async get(auth: AuthUser, countId: string): Promise<CountView> {
    return this.db.withTenant(auth.tenantId, (tx) => this.view(tx, auth, countId));
  }

  async list(
    auth: AuthUser,
    filter: { status?: CountStatus; locationId?: string; limit: number },
  ): Promise<StockCount[]> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const conditions: SQL[] = [];
      const scope = scopeCondition(auth, stockCounts.locationId);
      if (scope) conditions.push(scope);
      if (filter.status) conditions.push(eq(stockCounts.status, filter.status));
      if (filter.locationId) conditions.push(eq(stockCounts.locationId, filter.locationId));
      const rows = await tx
        .select()
        .from(stockCounts)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(stockCounts.seq))
        .limit(filter.limit);
      return rows.map(
        ({ postIdempotencyKey: _k, postRequestHash: _h, ...rest }) => rest as StockCount,
      );
    });
  }

  private async insertLines(tx: Tx, tenantId: string, countId: string, ids: string[]) {
    for (let i = 0; i < ids.length; i += INSERT_CHUNK) {
      const chunk = ids.slice(i, i + INSERT_CHUNK);
      await tx
        .insert(stockCountLines)
        .values(chunk.map((variantId) => ({ tenantId, countId, variantId, inScope: true })))
        .onConflictDoNothing();
    }
  }

  private async lockCount(tx: Tx, auth: AuthUser, countId: string): Promise<StockCount> {
    const [count] = await tx
      .select()
      .from(stockCounts)
      .where(eq(stockCounts.id, countId))
      .for('update');
    if (!count || !isLocationAllowed(auth, count.locationId)) throw notFound('Count');
    return count;
  }

  private async setStatus(
    tx: Tx,
    auth: AuthUser,
    count: StockCount,
    status: CountStatus,
    extra: Partial<StockCount>,
    meta: RequestMeta,
  ): Promise<void> {
    await tx
      .update(stockCounts)
      .set({ ...extra, status, updatedAt: new Date() })
      .where(eq(stockCounts.id, count.id));
    await this.audit.record(tx, auth.tenantId, {
      actorId: auth.id,
      action: `counts.count_${status}`,
      entityType: 'stock_count',
      entityId: count.id,
      before: { status: count.status },
      after: { status },
      meta,
    });
  }

  private async view(tx: Tx, auth: AuthUser, countId: string): Promise<CountView> {
    const [count] = await tx.select().from(stockCounts).where(eq(stockCounts.id, countId));
    if (!count || !isLocationAllowed(auth, count.locationId)) throw notFound('Count');
    const lines = await tx
      .select()
      .from(stockCountLines)
      .where(eq(stockCountLines.countId, countId))
      .orderBy(asc(stockCountLines.createdAt), asc(stockCountLines.id));
    const variants = await this.catalog.variantSummaries(
      tx,
      lines.map((l) => l.variantId),
    );
    const byId = new Map(variants.map((v) => [v.id, v]));
    const visible = showsExpected(auth, count);
    const views = lines
      .map((l) => toLineView(l, byId.get(l.variantId) ?? null, visible))
      .sort((a, b) => (a.variant?.sku ?? '').localeCompare(b.variant?.sku ?? ''));
    const counted = views.filter((l) => l.countedQuantity !== null);
    const { postIdempotencyKey: _k, postRequestHash: _h, ...rest } = count;
    return {
      ...rest,
      showsExpected: visible,
      summary: {
        lines: views.length,
        counted: counted.length,
        uncounted: views.length - counted.length,
        netVariance: visible ? counted.reduce((sum, l) => sum + (l.variance ?? 0), 0) : null,
      },
      lines: views,
    };
  }
}

/**
 * Expected quantities are shown only to people who may adjust stock, and never while a blind
 * count is being counted, so counters count what they see rather than confirm the books.
 */
function showsExpected(auth: AuthUser, count: StockCount): boolean {
  if (!hasPermission(auth.roles, 'inventory:adjust')) return false;
  return !(count.blind && count.status === 'counting');
}

function toLineView(
  line: CountLine,
  variant: VariantSummary | null,
  visible: boolean,
): CountLineView {
  const expected = visible ? line.expectedAtCount : null;
  return {
    id: line.id,
    variantId: line.variantId,
    variant,
    inScope: line.inScope,
    countedQuantity: line.countedQuantity,
    countedAt: line.countedAt,
    expectedQuantity: expected,
    variance:
      visible && line.expectedAtCount !== null
        ? countVariance(line.countedQuantity, line.expectedAtCount)
        : null,
    postedVariance: visible ? line.postedVariance : null,
  };
}
