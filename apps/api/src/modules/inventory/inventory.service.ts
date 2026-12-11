import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { CreateLocationInput, RecordMovementInput, StockBalance } from '@ims/shared';
import { and, asc, desc, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { AppError, notFound } from '../../common/errors';
import { assertLocationAllowed, scopeCondition } from '../../common/location-scope';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService, canonicalJson } from '../audit';
import { CatalogService, type VariantSummary } from '../catalog';
import { OutboxService } from '../platform';
import { locations, stockBalances, stockMovements } from './inventory.schema';

export type Location = typeof locations.$inferSelect;

/** Code of the per-tenant location that holds stock between locations during a transfer. */
export const TRANSIT_CODE = 'TRANSIT';
export type StockMovement = typeof stockMovements.$inferSelect;

export interface MovementResult {
  movement: StockMovement;
  balance: StockBalance;
  /** True when this request repeated an earlier one with the same Idempotency-Key. */
  replayed: boolean;
}

export interface BalanceRow extends StockBalance {
  variant: VariantSummary | null;
}

/**
 * Called inside the transaction of every new (not replayed) stock movement. Lets other modules
 * react to stock changes (for example low-stock alerts) without the inventory module depending
 * on them. A listener that throws rolls back the movement, so listeners must only fail for
 * real errors.
 */
export type StockChangeListener = (
  tx: Tx,
  auth: Pick<AuthUser, 'id' | 'tenantId'>,
  change: { movement: StockMovement; balance: StockBalance },
) => Promise<void>;

export interface LedgerMismatch {
  variantId: string;
  locationId: string;
  balance: number;
  ledger: number;
}

/**
 * The stock ledger. Every change to stock is a row in stock_movements; the balance row is
 * updated in the same transaction with a guarded update, so on-hand can never go below what
 * is reserved, and a repeated request (same Idempotency-Key) is applied only once.
 */
@Injectable()
export class InventoryService {
  private readonly listeners: StockChangeListener[] = [];

  constructor(
    private readonly db: DatabaseService,
    private readonly catalog: CatalogService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async createLocation(
    auth: AuthUser,
    input: CreateLocationInput,
    meta: RequestMeta,
  ): Promise<Location> {
    return this.db.withTenant(auth.tenantId, (tx) =>
      this.createLocationInTx(tx, auth, input, meta),
    );
  }

  /** Public API for onboarding: create a location inside an existing tenant transaction. */
  async createLocationInTx(
    tx: Tx,
    auth: Pick<AuthUser, 'id' | 'tenantId'>,
    input: CreateLocationInput,
    meta: RequestMeta,
  ): Promise<Location> {
    const [loc] = await tx
      .insert(locations)
      .values({ tenantId: auth.tenantId, code: input.code, name: input.name, type: input.type })
      .returning();
    if (!loc) throw new Error('Location insert returned no row');
    await this.audit.record(tx, auth.tenantId, {
      actorId: auth.id,
      action: 'inventory.location_created',
      entityType: 'location',
      entityId: loc.id,
      after: input,
      meta,
    });
    return loc;
  }

  /** Public API for other modules: does this location exist in the caller's tenant? */
  async assertLocation(tx: Tx, locationId: string): Promise<void> {
    const [loc] = await tx
      .select({ id: locations.id })
      .from(locations)
      .where(eq(locations.id, locationId));
    if (!loc) throw notFound('Location');
  }

  async listLocations(auth: AuthUser): Promise<Location[]> {
    return this.db.withTenant(auth.tenantId, (tx) =>
      tx
        .select()
        .from(locations)
        .where(scopeCondition(auth, locations.id))
        .orderBy(asc(locations.code)),
    );
  }

  async recordMovement(
    auth: AuthUser,
    input: RecordMovementInput,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<MovementResult> {
    // Direct stock changes are limited to the user's outlets. Other modules that call
    // recordMovementInTx check scope on their own documents (sale, receipt, count, transfer).
    assertLocationAllowed(auth, input.locationId);
    return this.db.withTenant(auth.tenantId, (tx) =>
      this.recordMovementInTx(tx, auth, input, idempotencyKey, meta),
    );
  }

  /**
   * Public API for other modules (sales, purchasing): records one stock change inside the
   * caller's tenant transaction, so the business document and its stock movements commit or
   * roll back together.
   */
  async recordMovementInTx(
    tx: Tx,
    auth: Pick<AuthUser, 'id' | 'tenantId'>,
    input: RecordMovementInput,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<MovementResult> {
    const requestHash = createHash('sha256').update(canonicalJson(input)).digest('hex');

    // Serialise requests that share a key, so a retry racing the original waits for it.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`idem:${auth.tenantId}:${idempotencyKey}`}, 0))`,
    );
    const [previous] = await tx
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.idempotencyKey, idempotencyKey));
    if (previous) {
      if (previous.requestHash !== requestHash) {
        throw new AppError(
          'IDEMPOTENCY_KEY_REUSED',
          'This Idempotency-Key was already used for a different request',
          422,
        );
      }
      const balance = await this.balanceOf(tx, previous.variantId, previous.locationId);
      return { movement: previous, balance, replayed: true };
    }

    const [loc] = await tx
      .select({ id: locations.id })
      .from(locations)
      .where(eq(locations.id, input.locationId));
    if (!loc) throw notFound('Location');
    await this.catalog.assertActiveVariant(tx, input.variantId);

    await tx
      .insert(stockBalances)
      .values({
        tenantId: auth.tenantId,
        variantId: input.variantId,
        locationId: input.locationId,
      })
      .onConflictDoNothing();

    const [updated] = await tx
      .update(stockBalances)
      .set({
        onHand: sql`${stockBalances.onHand} + ${input.quantity}`,
        version: sql`${stockBalances.version} + 1`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(stockBalances.variantId, input.variantId),
          eq(stockBalances.locationId, input.locationId),
          // The guard: never take more than is available (on hand minus reserved).
          sql`${stockBalances.onHand} - ${stockBalances.reserved} + ${input.quantity} >= 0`,
        ),
      )
      .returning();

    if (!updated) {
      const current = await this.balanceOf(tx, input.variantId, input.locationId);
      throw new AppError('INSUFFICIENT_STOCK', 'Not enough stock available for this change', 409, {
        available: current.available,
        requested: -input.quantity,
      });
    }

    const [movement] = await tx
      .insert(stockMovements)
      .values({
        tenantId: auth.tenantId,
        variantId: input.variantId,
        locationId: input.locationId,
        quantity: input.quantity,
        reason: input.reason,
        note: input.note,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        idempotencyKey,
        requestHash,
        balanceAfter: updated.onHand,
        createdBy: auth.id,
      })
      .returning();
    if (!movement) throw new Error('Movement insert returned no row');

    const balance = toBalance(updated);
    await this.outbox.publish(tx, auth.tenantId, {
      topic: 'inventory.stock_changed',
      aggregateType: 'stock_balance',
      aggregateId: `${input.variantId}:${input.locationId}`,
      payload: {
        movementId: movement.id,
        ...balance,
        quantity: input.quantity,
        reason: input.reason,
      },
    });
    await this.audit.record(tx, auth.tenantId, {
      actorId: auth.id,
      action: 'inventory.stock_moved',
      entityType: 'stock_movement',
      entityId: movement.id,
      before: { onHand: updated.onHand - input.quantity },
      after: { onHand: updated.onHand, quantity: input.quantity, reason: input.reason },
      meta,
    });
    for (const listener of this.listeners) await listener(tx, auth, { movement, balance });
    return { movement, balance, replayed: false };
  }

  /** Public API for other modules: be told about each new stock movement (see StockChangeListener). */
  onStockChange(listener: StockChangeListener): void {
    this.listeners.push(listener);
  }

  /** Public API for other modules: balances of the current tenant, optionally filtered. */
  async balancesFilteredInTx(
    tx: Tx,
    filter: { locationId?: string; variantIds?: string[] } = {},
  ): Promise<StockBalance[]> {
    const conditions: SQL[] = [];
    if (filter.locationId) conditions.push(eq(stockBalances.locationId, filter.locationId));
    if (filter.variantIds) {
      if (filter.variantIds.length === 0) return [];
      conditions.push(inArray(stockBalances.variantId, filter.variantIds));
    }
    const rows = await tx
      .select()
      .from(stockBalances)
      .where(conditions.length ? and(...conditions) : undefined);
    return rows.map(toBalance);
  }

  /** Public API for other modules: the latest stock movements. */
  async recentMovementsInTx(
    tx: Tx,
    opts: { limit: number; locationId?: string; locationIds?: string[] | null },
  ): Promise<StockMovement[]> {
    return tx
      .select()
      .from(stockMovements)
      .where(
        and(
          opts.locationId ? eq(stockMovements.locationId, opts.locationId) : undefined,
          scopeCondition({ locationIds: opts.locationIds ?? null }, stockMovements.locationId),
        ),
      )
      .orderBy(desc(stockMovements.seq))
      .limit(opts.limit);
  }

  /** Public API for other modules: current balances of several items at one location. */
  async balancesInTx(
    tx: Tx,
    locationId: string,
    variantIds: string[],
  ): Promise<Map<string, StockBalance>> {
    const result = new Map<string, StockBalance>();
    if (variantIds.length === 0) return result;
    const rows = await tx
      .select()
      .from(stockBalances)
      .where(
        and(eq(stockBalances.locationId, locationId), inArray(stockBalances.variantId, variantIds)),
      );
    for (const r of rows) result.set(r.variantId, toBalance(r));
    for (const id of variantIds) {
      if (!result.has(id)) {
        result.set(id, { variantId: id, locationId, onHand: 0, reserved: 0, available: 0 });
      }
    }
    return result;
  }

  /**
   * Public API for transfers: the tenant's in-transit location (code TRANSIT), created on first
   * use. Stock on its way between locations sits here, so totals stay exact during a transfer.
   */
  async transitLocationInTx(
    tx: Tx,
    auth: Pick<AuthUser, 'id' | 'tenantId'>,
    meta: RequestMeta,
  ): Promise<Location> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`transit-loc:${auth.tenantId}`}, 0))`,
    );
    const [existing] = await tx
      .select()
      .from(locations)
      .where(and(eq(locations.type, 'in_transit'), eq(locations.code, TRANSIT_CODE)));
    if (existing) return existing;
    return this.createLocationInTx(
      tx,
      auth,
      { code: TRANSIT_CODE, name: 'In transit', type: 'in_transit' },
      meta,
    );
  }

  /** Public API for other modules: a location of the current tenant, or null. */
  async findLocationInTx(tx: Tx, locationId: string): Promise<Location | null> {
    const [loc] = await tx.select().from(locations).where(eq(locations.id, locationId));
    return loc ?? null;
  }

  /**
   * Of the given location ids, those that exist in the caller's tenant and lie inside the
   * caller's own outlet scope. Used to validate a user's assigned outlets (#27).
   */
  async knownLocationIds(auth: AuthUser, ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const rows = await tx
        .select({ id: locations.id })
        .from(locations)
        .where(and(inArray(locations.id, [...ids]), scopeCondition(auth, locations.id)));
      return rows.map((r) => r.id);
    });
  }

  async listBalances(
    auth: AuthUser,
    filter: { locationId?: string; variantId?: string; limit: number },
  ): Promise<BalanceRow[]> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      if (filter.locationId) assertLocationAllowed(auth, filter.locationId);
      const conditions: SQL[] = [];
      const scope = scopeCondition(auth, stockBalances.locationId);
      if (scope) conditions.push(scope);
      if (filter.locationId) conditions.push(eq(stockBalances.locationId, filter.locationId));
      if (filter.variantId) conditions.push(eq(stockBalances.variantId, filter.variantId));
      const rows = await tx
        .select()
        .from(stockBalances)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(stockBalances.updatedAt))
        .limit(filter.limit);
      const summaries = await this.catalog.variantSummaries(tx, [
        ...new Set(rows.map((r) => r.variantId)),
      ]);
      const byId = new Map(summaries.map((s) => [s.id, s]));
      return rows.map((r) => ({ ...toBalance(r), variant: byId.get(r.variantId) ?? null }));
    });
  }

  async listMovements(
    auth: AuthUser,
    filter: { locationId?: string; variantId?: string; beforeSeq?: number; limit: number },
  ): Promise<StockMovement[]> {
    return this.db.withTenant(auth.tenantId, (tx) => {
      if (filter.locationId) assertLocationAllowed(auth, filter.locationId);
      const conditions: SQL[] = [];
      const scope = scopeCondition(auth, stockMovements.locationId);
      if (scope) conditions.push(scope);
      if (filter.locationId) conditions.push(eq(stockMovements.locationId, filter.locationId));
      if (filter.variantId) conditions.push(eq(stockMovements.variantId, filter.variantId));
      if (filter.beforeSeq) conditions.push(lt(stockMovements.seq, filter.beforeSeq));
      return tx
        .select()
        .from(stockMovements)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(stockMovements.seq))
        .limit(filter.limit);
    });
  }

  /**
   * Compares every balance with the sum of its ledger movements. An empty result means
   * stock is exactly what the ledger says. Used by tests, health checks and restore drills.
   */
  async reconcile(auth: Pick<AuthUser, 'tenantId'>): Promise<LedgerMismatch[]> {
    return this.db.withTenant(
      auth.tenantId,
      async (tx) => {
        const result = await tx.execute<{
          variant_id: string;
          location_id: string;
          balance: number;
          ledger: number;
        }>(sql`
          select coalesce(b.variant_id, m.variant_id) as variant_id,
                 coalesce(b.location_id, m.location_id) as location_id,
                 coalesce(b.on_hand, 0)::int as balance,
                 coalesce(m.total, 0)::int as ledger
          from inventory.stock_balances b
          full join (
            select variant_id, location_id, sum(quantity) as total
            from inventory.stock_movements group by variant_id, location_id
          ) m on m.variant_id = b.variant_id and m.location_id = b.location_id
          where coalesce(b.on_hand, 0) <> coalesce(m.total, 0)`);
        return result.rows.map((r) => ({
          variantId: r.variant_id,
          locationId: r.location_id,
          balance: Number(r.balance),
          ledger: Number(r.ledger),
        }));
      },
      { isolationLevel: 'repeatable read' },
    );
  }

  private async balanceOf(tx: Tx, variantId: string, locationId: string): Promise<StockBalance> {
    const [row] = await tx
      .select()
      .from(stockBalances)
      .where(and(eq(stockBalances.variantId, variantId), eq(stockBalances.locationId, locationId)));
    return row ? toBalance(row) : { variantId, locationId, onHand: 0, reserved: 0, available: 0 };
  }
}

function toBalance(row: typeof stockBalances.$inferSelect): StockBalance {
  return {
    variantId: row.variantId,
    locationId: row.locationId,
    onHand: row.onHand,
    reserved: row.reserved,
    available: row.onHand - row.reserved,
  };
}
