import { Injectable, OnModuleInit } from '@nestjs/common';
import { assertLocationAllowed, filterByScope, scopeCondition } from '../../common/location-scope';
import {
  type CreateDraftOrdersInput,
  DEFAULT_MAX,
  DEFAULT_REORDER_POINT,
  type DefaultRuleInput,
  type RuleValues,
  type SetRuleInput,
  type SetStyleRulesInput,
  suggestedQuantity,
} from '@ims/shared';
import { and, eq, inArray, type SQL } from 'drizzle-orm';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { AppError, notFound } from '../../common/errors';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService } from '../audit';
import { CatalogService, type VariantSummary } from '../catalog';
import { InventoryService } from '../inventory';
import { OutboxService } from '../platform';
import { PurchasingService } from '../purchasing';
import { reorderRules, replenishmentSettings } from './replenishment.schema';

export type ReorderRule = typeof reorderRules.$inferSelect;

export interface DefaultRule {
  reorderPoint: number;
  max: number;
}

export interface EffectiveRule {
  min: number;
  max: number;
  reorderPoint: number;
  preferredSupplierId: string | null;
  source: 'rule' | 'default';
}

export interface LowStockItem {
  variantId: string;
  locationId: string;
  variant: VariantSummary | null;
  onHand: number;
  available: number;
  onOrder: number;
  rule: EffectiveRule;
  suggestedQuantity: number;
}

export interface DraftOrdersResult {
  orders: { id: string; number: string; supplierId: string; supplierName: string; lines: number }[];
  skipped: { variantId: string; locationId: string; reason: 'no_supplier' | 'nothing_to_order' }[];
}

const key = (variantId: string, locationId: string) => `${variantId}:${locationId}`;

/**
 * Reorder points, low-stock alerts and suggested purchase orders.
 *
 * Low-stock alerts: this module registers a stock-change listener with InventoryService. When a
 * movement takes an item's available stock from above its reorder point to at or below it, an
 * `inventory.low_stock` event is written to the outbox in the same transaction. The inventory
 * module does not know about reorder rules, so module boundaries stay one-way.
 */
@Injectable()
export class ReplenishmentService implements OnModuleInit {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly catalog: CatalogService,
    private readonly inventory: InventoryService,
    private readonly purchasing: PurchasingService,
  ) {}

  onModuleInit(): void {
    this.inventory.onStockChange(async (tx, auth, { movement, balance }) => {
      const rule = await this.effectiveRuleInTx(tx, movement.variantId, movement.locationId);
      const before = balance.available - movement.quantity;
      if (balance.available <= rule.reorderPoint && before > rule.reorderPoint) {
        await this.outbox.publish(tx, auth.tenantId, {
          topic: 'inventory.low_stock',
          aggregateType: 'stock_balance',
          aggregateId: key(movement.variantId, movement.locationId),
          payload: {
            variantId: movement.variantId,
            locationId: movement.locationId,
            available: balance.available,
            reorderPoint: rule.reorderPoint,
            max: rule.max,
            movementId: movement.id,
          },
        });
      }
    });
  }

  // ---------------------------------------------------------------- default rule

  async getDefault(auth: AuthUser): Promise<DefaultRule> {
    return this.db.withTenant(auth.tenantId, (tx) => this.defaultInTx(tx));
  }

  async setDefault(
    auth: AuthUser,
    input: DefaultRuleInput,
    meta: RequestMeta,
  ): Promise<DefaultRule> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const before = await this.defaultInTx(tx);
      await tx
        .insert(replenishmentSettings)
        .values({
          tenantId: auth.tenantId,
          defaultReorderPoint: input.reorderPoint,
          defaultMax: input.max,
          updatedBy: auth.id,
        })
        .onConflictDoUpdate({
          target: replenishmentSettings.tenantId,
          set: {
            defaultReorderPoint: input.reorderPoint,
            defaultMax: input.max,
            updatedBy: auth.id,
            updatedAt: new Date(),
          },
        });
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'replenishment.default_rule_set',
        entityType: 'replenishment_settings',
        entityId: auth.tenantId,
        before,
        after: input,
        meta,
      });
      return { reorderPoint: input.reorderPoint, max: input.max };
    });
  }

  // ---------------------------------------------------------------- rules

  async listRules(
    auth: AuthUser,
    filter: { locationId?: string; styleId?: string; limit: number },
  ): Promise<(ReorderRule & { variant: VariantSummary | null })[]> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      if (filter.locationId) assertLocationAllowed(auth, filter.locationId);
      const conditions: SQL[] = [eq(reorderRules.active, true)];
      const scope = scopeCondition(auth, reorderRules.locationId);
      if (scope) conditions.push(scope);
      if (filter.locationId) conditions.push(eq(reorderRules.locationId, filter.locationId));
      if (filter.styleId) {
        const vs = await this.catalog.styleVariantsInTx(tx, filter.styleId);
        if (vs.length === 0) return [];
        conditions.push(
          inArray(
            reorderRules.variantId,
            vs.map((v) => v.id),
          ),
        );
      }
      const rows = await tx
        .select()
        .from(reorderRules)
        .where(and(...conditions))
        .limit(filter.limit);
      const summaries = await this.catalog.variantSummaries(tx, [
        ...new Set(rows.map((r) => r.variantId)),
      ]);
      const byId = new Map(summaries.map((s) => [s.id, s]));
      return rows
        .map((r) => ({ ...r, variant: byId.get(r.variantId) ?? null }))
        .sort((a, b) => (a.variant?.sku ?? '').localeCompare(b.variant?.sku ?? ''));
    });
  }

  async setRule(auth: AuthUser, input: SetRuleInput, meta: RequestMeta): Promise<ReorderRule> {
    assertLocationAllowed(auth, input.locationId);
    return this.db.withTenant(auth.tenantId, async (tx) => {
      await this.catalog.assertActiveVariant(tx, input.variantId);
      await this.inventory.assertLocation(tx, input.locationId);
      await this.assertSupplier(tx, input.rule.preferredSupplierId);
      const [rule] = await this.upsertRules(
        tx,
        auth,
        input.locationId,
        [{ variantId: input.variantId, rule: input.rule }],
        meta,
      );
      if (!rule) throw new Error('Rule upsert returned no row');
      return rule;
    });
  }

  /** Sets a rule for every size and colour of a style at one location, with optional overrides. */
  async setStyleRules(
    auth: AuthUser,
    input: SetStyleRulesInput,
    meta: RequestMeta,
  ): Promise<ReorderRule[]> {
    assertLocationAllowed(auth, input.locationId);
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const vs = (await this.catalog.styleVariantsInTx(tx, input.styleId)).filter((v) => v.active);
      await this.inventory.assertLocation(tx, input.locationId);
      const overrides = new Map((input.overrides ?? []).map((o) => [o.variantId, o.rule]));
      for (const id of overrides.keys()) {
        if (!vs.some((v) => v.id === id)) throw notFound('Item of this style');
      }
      const all = [input.rule, ...overrides.values()];
      for (const r of all) await this.assertSupplier(tx, r.preferredSupplierId);
      const rules = await this.upsertRules(
        tx,
        auth,
        input.locationId,
        vs.map((v) => ({ variantId: v.id, rule: overrides.get(v.id) ?? input.rule })),
        meta,
      );
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'replenishment.style_rules_set',
        entityType: 'style',
        entityId: input.styleId,
        after: { locationId: input.locationId, rule: input.rule, overrides: input.overrides ?? [] },
        meta,
      });
      return rules;
    });
  }

  async deactivateRule(
    auth: AuthUser,
    variantId: string,
    locationId: string,
    meta: RequestMeta,
  ): Promise<void> {
    assertLocationAllowed(auth, locationId, 'Reorder rule');
    await this.db.withTenant(auth.tenantId, async (tx) => {
      const [before] = await tx
        .update(reorderRules)
        .set({ active: false, updatedBy: auth.id, updatedAt: new Date() })
        .where(
          and(
            eq(reorderRules.variantId, variantId),
            eq(reorderRules.locationId, locationId),
            eq(reorderRules.active, true),
          ),
        )
        .returning();
      if (!before) throw notFound('Reorder rule');
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'replenishment.rule_removed',
        entityType: 'reorder_rule',
        entityId: key(variantId, locationId),
        before: ruleAuditView(before),
        meta,
      });
    });
  }

  // ---------------------------------------------------------------- low stock

  async lowStock(
    auth: AuthUser,
    filter: { locationId?: string; limit: number },
  ): Promise<{ items: LowStockItem[]; defaultRule: DefaultRule }> {
    if (filter.locationId) assertLocationAllowed(auth, filter.locationId);
    return this.db.withTenant(auth.tenantId, async (tx) => ({
      items: filterByScope(auth, await this.lowStockInTx(tx, filter), (i) => i.locationId).slice(
        0,
        filter.limit,
      ),
      defaultRule: await this.defaultInTx(tx),
    }));
  }

  /**
   * Public API for other modules (dashboard): every item at or below its reorder point. Items
   * with a balance row or an active rule are considered; never-stocked items without a rule are
   * not, so a new catalogue does not show as all "low".
   */
  async lowStockInTx(tx: Tx, filter: { locationId?: string } = {}): Promise<LowStockItem[]> {
    const [balances, rules, fallback, onOrder] = await Promise.all([
      this.inventory.balancesFilteredInTx(tx, { locationId: filter.locationId }),
      tx
        .select()
        .from(reorderRules)
        .where(
          and(
            eq(reorderRules.active, true),
            filter.locationId ? eq(reorderRules.locationId, filter.locationId) : undefined,
          ),
        ),
      this.defaultInTx(tx),
      this.purchasing.onOrderInTx(tx, { locationId: filter.locationId }),
    ]);
    const ruleByKey = new Map(rules.map((r) => [key(r.variantId, r.locationId), r]));
    const items = new Map<
      string,
      { variantId: string; locationId: string; onHand: number; available: number }
    >();
    for (const b of balances) items.set(key(b.variantId, b.locationId), b);
    for (const r of rules) {
      const k = key(r.variantId, r.locationId);
      if (!items.has(k))
        items.set(k, { variantId: r.variantId, locationId: r.locationId, onHand: 0, available: 0 });
    }

    const low: Omit<LowStockItem, 'variant'>[] = [];
    for (const [k, item] of items) {
      const rule = toEffective(ruleByKey.get(k), fallback);
      if (item.available > rule.reorderPoint) continue;
      const ordered = onOrder.get(k) ?? 0;
      low.push({
        variantId: item.variantId,
        locationId: item.locationId,
        onHand: item.onHand,
        available: item.available,
        onOrder: ordered,
        rule,
        suggestedQuantity: suggestedQuantity({
          max: rule.max,
          available: item.available,
          onOrder: ordered,
        }),
      });
    }
    const summaries = await this.catalog.variantSummaries(tx, [
      ...new Set(low.map((l) => l.variantId)),
    ]);
    const byId = new Map(summaries.map((s) => [s.id, s]));
    return low
      .map((l) => ({ ...l, variant: byId.get(l.variantId) ?? null }))
      .filter((l) => l.variant?.active !== false)
      .sort(
        (a, b) =>
          a.available - b.available ||
          b.suggestedQuantity - a.suggestedQuantity ||
          (a.variant?.sku ?? '').localeCompare(b.variant?.sku ?? ''),
      );
  }

  /**
   * Turns low-stock suggestions into draft purchase orders, one per supplier and location, in
   * one transaction. Unit costs default to the last price paid for each item (0 when unknown,
   * for the buyer to fill in before ordering).
   */
  async createDraftOrders(
    auth: AuthUser,
    input: CreateDraftOrdersInput,
    meta: RequestMeta,
  ): Promise<DraftOrdersResult> {
    if (input.locationId) assertLocationAllowed(auth, input.locationId);
    return this.db.withTenant(auth.tenantId, async (tx) => {
      let items = filterByScope(
        auth,
        await this.lowStockInTx(tx, { locationId: input.locationId }),
        (i) => i.locationId,
      );
      if (input.variantIds) {
        const wanted = new Set(input.variantIds);
        items = items.filter((i) => wanted.has(i.variantId));
      }
      const skipped: DraftOrdersResult['skipped'] = [];
      const supplierIds = new Set<string>();
      for (const i of items) {
        if (i.rule.preferredSupplierId) supplierIds.add(i.rule.preferredSupplierId);
      }
      if (input.fallbackSupplierId) supplierIds.add(input.fallbackSupplierId);
      const active = new Map(
        (await this.purchasing.activeSuppliersInTx(tx, [...supplierIds])).map((s) => [s.id, s]),
      );
      if (input.fallbackSupplierId && !active.has(input.fallbackSupplierId)) {
        throw notFound('Supplier');
      }

      const groups = new Map<
        string,
        { supplierId: string; locationId: string; items: LowStockItem[] }
      >();
      for (const item of items) {
        if (item.suggestedQuantity <= 0) {
          skipped.push({
            variantId: item.variantId,
            locationId: item.locationId,
            reason: 'nothing_to_order',
          });
          continue;
        }
        const preferred = item.rule.preferredSupplierId;
        const supplierId =
          preferred && active.has(preferred) ? preferred : input.fallbackSupplierId;
        if (!supplierId) {
          skipped.push({
            variantId: item.variantId,
            locationId: item.locationId,
            reason: 'no_supplier',
          });
          continue;
        }
        const g = `${supplierId}:${item.locationId}`;
        const group = groups.get(g) ?? { supplierId, locationId: item.locationId, items: [] };
        group.items.push(item);
        groups.set(g, group);
      }

      const costs = await this.purchasing.lastUnitCostsInTx(tx, [
        ...new Set([...groups.values()].flatMap((g) => g.items.map((i) => i.variantId))),
      ]);
      const orders: DraftOrdersResult['orders'] = [];
      for (const group of groups.values()) {
        const order = await this.purchasing.createOrderInTx(
          tx,
          auth,
          {
            supplierId: group.supplierId,
            locationId: group.locationId,
            notes: 'Created from low-stock suggestions',
            lines: group.items.map((i) => ({
              variantId: i.variantId,
              quantity: i.suggestedQuantity,
              unitCostMinor: costs.get(i.variantId) ?? 0,
            })),
          },
          meta,
        );
        orders.push({
          id: order.id,
          number: order.number,
          supplierId: order.supplierId,
          supplierName: order.supplierName,
          lines: order.lines.length,
        });
      }
      if (orders.length === 0 && skipped.length === 0) {
        throw new AppError('CONFLICT', 'Nothing is low on stock right now', 409);
      }
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'replenishment.draft_orders_created',
        entityType: 'purchase_order',
        entityId: null,
        after: { orders: orders.map((o) => o.number), skipped: skipped.length },
        meta,
      });
      return { orders, skipped };
    });
  }

  // ---------------------------------------------------------------- helpers

  /** The rule that applies to one item at one location (its own rule, else the shop default). */
  async effectiveRuleInTx(tx: Tx, variantId: string, locationId: string): Promise<EffectiveRule> {
    const [rule] = await tx
      .select()
      .from(reorderRules)
      .where(
        and(
          eq(reorderRules.variantId, variantId),
          eq(reorderRules.locationId, locationId),
          eq(reorderRules.active, true),
        ),
      );
    return toEffective(rule, rule ? undefined : await this.defaultInTx(tx));
  }

  private async defaultInTx(tx: Tx): Promise<DefaultRule> {
    const [row] = await tx.select().from(replenishmentSettings);
    return row
      ? { reorderPoint: row.defaultReorderPoint, max: row.defaultMax }
      : { reorderPoint: DEFAULT_REORDER_POINT, max: DEFAULT_MAX };
  }

  private async assertSupplier(tx: Tx, supplierId: string | null | undefined): Promise<void> {
    if (!supplierId) return;
    const [found] = await this.purchasing.activeSuppliersInTx(tx, [supplierId]);
    if (!found) throw notFound('Supplier');
  }

  private async upsertRules(
    tx: Tx,
    auth: Pick<AuthUser, 'id' | 'tenantId'>,
    locationId: string,
    entries: { variantId: string; rule: RuleValues }[],
    meta: RequestMeta,
  ): Promise<ReorderRule[]> {
    if (entries.length === 0) return [];
    const before = await tx
      .select()
      .from(reorderRules)
      .where(
        and(
          eq(reorderRules.locationId, locationId),
          inArray(
            reorderRules.variantId,
            entries.map((e) => e.variantId),
          ),
        ),
      );
    const beforeByVariant = new Map(before.map((b) => [b.variantId, b]));
    const saved: ReorderRule[] = [];
    for (const e of entries) {
      const values = {
        min: e.rule.min,
        max: e.rule.max,
        reorderPoint: e.rule.reorderPoint,
        preferredSupplierId: e.rule.preferredSupplierId ?? null,
        active: true,
        updatedBy: auth.id,
      };
      const [row] = await tx
        .insert(reorderRules)
        .values({ tenantId: auth.tenantId, variantId: e.variantId, locationId, ...values })
        .onConflictDoUpdate({
          target: [reorderRules.tenantId, reorderRules.variantId, reorderRules.locationId],
          set: { ...values, updatedAt: new Date() },
        })
        .returning();
      if (!row) throw new Error('Rule upsert returned no row');
      saved.push(row);
      if (entries.length === 1) {
        const prev = beforeByVariant.get(e.variantId);
        await this.audit.record(tx, auth.tenantId, {
          actorId: auth.id,
          action: 'replenishment.rule_set',
          entityType: 'reorder_rule',
          entityId: key(e.variantId, locationId),
          before: prev ? ruleAuditView(prev) : null,
          after: ruleAuditView(row),
          meta,
        });
      }
    }
    return saved;
  }
}

function toEffective(
  rule: ReorderRule | undefined,
  fallback: DefaultRule | undefined,
): EffectiveRule {
  if (rule) {
    return {
      min: rule.min,
      max: rule.max,
      reorderPoint: rule.reorderPoint,
      preferredSupplierId: rule.preferredSupplierId,
      source: 'rule',
    };
  }
  const d = fallback ?? { reorderPoint: DEFAULT_REORDER_POINT, max: DEFAULT_MAX };
  return {
    min: 0,
    max: d.max,
    reorderPoint: d.reorderPoint,
    preferredSupplierId: null,
    source: 'default',
  };
}

function ruleAuditView(r: ReorderRule) {
  return {
    min: r.min,
    max: r.max,
    reorderPoint: r.reorderPoint,
    preferredSupplierId: r.preferredSupplierId,
    active: r.active,
  };
}
