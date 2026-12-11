import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type CreatePurchaseOrderInput,
  type CreateSupplierInput,
  lineVat,
  purchaseTotals,
  type PurchaseOrderStatus,
  type ReceivePurchaseOrderInput,
  type UpdateSupplierInput,
} from '@ims/shared';
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import {
  assertLocationAllowed,
  isLocationAllowed,
  scopeCondition,
} from '../../common/location-scope';
import { AppError, conflict, forbidden, notFound } from '../../common/errors';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService, canonicalJson } from '../audit';
import { CatalogService, type VariantSummary } from '../catalog';
import { IdentityService } from '../identity';
import { InventoryService } from '../inventory';
import { OutboxService } from '../platform';
import {
  purchaseOrderLines,
  purchaseOrders,
  purchaseReceiptLines,
  purchaseReceipts,
  suppliers,
} from './purchasing.schema';

export type Supplier = typeof suppliers.$inferSelect;
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;
export type PurchaseOrderLine = typeof purchaseOrderLines.$inferSelect;
export type PurchaseReceipt = typeof purchaseReceipts.$inferSelect;

export interface PurchaseOrderLineView extends PurchaseOrderLine {
  variant: VariantSummary | null;
  quantityOutstanding: number;
}

export interface PurchaseOrderView extends PurchaseOrder {
  supplierName: string;
  lines: PurchaseOrderLineView[];
  receipts: (PurchaseReceipt & { lines: { orderLineId: string; quantity: number }[] })[];
}

export interface ReceiveResult {
  order: PurchaseOrderView;
  receiptId: string;
  /** True when this request repeated an earlier one with the same Idempotency-Key. */
  replayed: boolean;
}

const RECEIVABLE: PurchaseOrderStatus[] = ['ordered', 'partially_received'];

/**
 * Suppliers, purchase orders and receiving. Receiving posts `receipt` movements to the stock
 * ledger in the same transaction as the receipt, so stock and the purchase order never disagree.
 */
@Injectable()
export class PurchasingService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly catalog: CatalogService,
    private readonly inventory: InventoryService,
    private readonly identity: IdentityService,
  ) {}

  // ---------------------------------------------------------------- suppliers

  async createSupplier(
    auth: AuthUser,
    input: CreateSupplierInput,
    meta: RequestMeta,
  ): Promise<Supplier> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [existing] = await tx
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(eq(suppliers.code, input.code));
      if (existing) throw conflict('A supplier with this code already exists');
      const [created] = await tx
        .insert(suppliers)
        .values({ tenantId: auth.tenantId, ...input })
        .returning();
      if (!created) throw new Error('Supplier insert returned no row');
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'purchasing.supplier_created',
        entityType: 'supplier',
        entityId: created.id,
        after: supplierAuditView(created),
        meta,
      });
      return created;
    });
  }

  async listSuppliers(
    auth: AuthUser,
    opts: { q?: string; includeInactive: boolean; limit: number },
  ): Promise<Supplier[]> {
    return this.db.withTenant(auth.tenantId, (tx) => {
      const conditions: SQL[] = [];
      if (!opts.includeInactive) conditions.push(eq(suppliers.active, true));
      if (opts.q) {
        const pattern = `%${opts.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const match = or(ilike(suppliers.name, pattern), ilike(suppliers.code, pattern));
        if (match) conditions.push(match);
      }
      return tx
        .select()
        .from(suppliers)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(asc(suppliers.name))
        .limit(opts.limit);
    });
  }

  async getSupplier(auth: AuthUser, supplierId: string): Promise<Supplier> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [found] = await tx.select().from(suppliers).where(eq(suppliers.id, supplierId));
      if (!found) throw notFound('Supplier');
      return found;
    });
  }

  async updateSupplier(
    auth: AuthUser,
    supplierId: string,
    input: UpdateSupplierInput,
    meta: RequestMeta,
  ): Promise<Supplier> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [before] = await tx
        .select()
        .from(suppliers)
        .where(eq(suppliers.id, supplierId))
        .for('update');
      if (!before) throw notFound('Supplier');
      const [after] = await tx
        .update(suppliers)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(suppliers.id, supplierId))
        .returning();
      if (!after) throw notFound('Supplier');
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action:
          input.active === false && before.active
            ? 'purchasing.supplier_deactivated'
            : 'purchasing.supplier_updated',
        entityType: 'supplier',
        entityId: supplierId,
        before: supplierAuditView(before),
        after: supplierAuditView(after),
        meta,
      });
      return after;
    });
  }

  // ---------------------------------------------------------------- purchase orders

  async createOrder(
    auth: AuthUser,
    input: CreatePurchaseOrderInput,
    meta: RequestMeta,
  ): Promise<PurchaseOrderView> {
    assertLocationAllowed(auth, input.locationId);
    return this.db.withTenant(auth.tenantId, (tx) => this.createOrderInTx(tx, auth, input, meta));
  }

  /**
   * Public API for other modules (replenishment): creates a draft purchase order inside the
   * caller's tenant transaction.
   */
  async createOrderInTx(
    tx: Tx,
    auth: Pick<AuthUser, 'id' | 'tenantId'>,
    input: CreatePurchaseOrderInput,
    meta: RequestMeta,
  ): Promise<PurchaseOrderView> {
    {
      const [supplier] = await tx
        .select()
        .from(suppliers)
        .where(eq(suppliers.id, input.supplierId));
      if (!supplier) throw notFound('Supplier');
      if (!supplier.active) throw conflict('This supplier is inactive');
      await this.inventory.assertLocation(tx, input.locationId);
      for (const line of input.lines) await this.catalog.assertActiveVariant(tx, line.variantId);

      // Number orders per tenant without gaps from concurrent requests.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`po-seq:${auth.tenantId}`}, 0))`,
      );
      const [last] = await tx
        .select({ seq: purchaseOrders.seq })
        .from(purchaseOrders)
        .orderBy(desc(purchaseOrders.seq))
        .limit(1);
      const seq = (last?.seq ?? 0) + 1;
      const totals = purchaseTotals(input.lines);

      const [order] = await tx
        .insert(purchaseOrders)
        .values({
          tenantId: auth.tenantId,
          seq,
          number: `PO-${String(seq).padStart(6, '0')}`,
          supplierId: input.supplierId,
          locationId: input.locationId,
          expectedDate: input.expectedDate,
          notes: input.notes,
          subtotalMinor: totals.subtotalMinor,
          vatMinor: totals.vatMinor,
          totalMinor: totals.totalMinor,
          createdBy: auth.id,
        })
        .returning();
      if (!order) throw new Error('Purchase order insert returned no row');
      await tx.insert(purchaseOrderLines).values(
        input.lines.map((l, i) => ({
          tenantId: auth.tenantId,
          orderId: order.id,
          lineNo: i + 1,
          variantId: l.variantId,
          quantityOrdered: l.quantity,
          unitCostMinor: l.unitCostMinor,
          vatMinor: lineVat(l.quantity, l.unitCostMinor),
        })),
      );
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'purchasing.order_created',
        entityType: 'purchase_order',
        entityId: order.id,
        after: {
          number: order.number,
          supplierId: order.supplierId,
          lines: input.lines,
          ...totals,
        },
        meta,
      });
      return this.view(tx, order.id);
    }
  }

  // ---------------------------------------------------------------- read API for other modules

  /**
   * Quantities still to arrive per item and location, from purchase orders that are draft,
   * ordered or partially received. Drafts count, so creating suggested orders twice does not
   * order the same pairs twice. Key: `${variantId}:${locationId}`.
   */
  async onOrderInTx(tx: Tx, filter: { locationId?: string } = {}): Promise<Map<string, number>> {
    const conditions: SQL[] = [
      inArray(purchaseOrders.status, ['draft', 'ordered', 'partially_received']),
    ];
    if (filter.locationId) conditions.push(eq(purchaseOrders.locationId, filter.locationId));
    const rows = await tx
      .select({
        variantId: purchaseOrderLines.variantId,
        locationId: purchaseOrders.locationId,
        outstanding: sql<number>`sum(${purchaseOrderLines.quantityOrdered} - ${purchaseOrderLines.quantityReceived})::int`,
      })
      .from(purchaseOrderLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.orderId))
      .where(and(...conditions))
      .groupBy(purchaseOrderLines.variantId, purchaseOrders.locationId);
    return new Map(rows.map((r) => [`${r.variantId}:${r.locationId}`, Number(r.outstanding)]));
  }

  /** The unit cost each item was last ordered at (paisa, excluding VAT). */
  async lastUnitCostsInTx(tx: Tx, variantIds: string[]): Promise<Map<string, number>> {
    if (variantIds.length === 0) return new Map();
    const rows = await tx
      .selectDistinctOn([purchaseOrderLines.variantId], {
        variantId: purchaseOrderLines.variantId,
        unitCostMinor: purchaseOrderLines.unitCostMinor,
      })
      .from(purchaseOrderLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.orderId))
      .where(inArray(purchaseOrderLines.variantId, variantIds))
      .orderBy(purchaseOrderLines.variantId, desc(purchaseOrders.seq));
    return new Map(rows.map((r) => [r.variantId, r.unitCostMinor]));
  }

  /** Active suppliers by id (inactive or unknown ids are left out). */
  async activeSuppliersInTx(tx: Tx, ids: string[]): Promise<Supplier[]> {
    if (ids.length === 0) return [];
    return tx
      .select()
      .from(suppliers)
      .where(and(inArray(suppliers.id, ids), eq(suppliers.active, true)));
  }

  /** Open purchase orders expected on or before a date (YYYY-MM-DD), earliest first. */
  async ordersDueInTx(
    tx: Tx,
    opts: { until: string; limit: number; locationId?: string; locationIds?: string[] | null },
  ): Promise<(PurchaseOrder & { supplierName: string })[]> {
    const conditions: SQL[] = [
      inArray(purchaseOrders.status, ['ordered', 'partially_received']),
      sql`${purchaseOrders.expectedDate} <= ${opts.until}`,
    ];
    if (opts.locationId) conditions.push(eq(purchaseOrders.locationId, opts.locationId));
    const scope = scopeCondition(
      { locationIds: opts.locationIds ?? null },
      purchaseOrders.locationId,
    );
    if (scope) conditions.push(scope);
    const rows = await tx
      .select({ order: purchaseOrders, supplierName: suppliers.name })
      .from(purchaseOrders)
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .where(and(...conditions))
      .orderBy(asc(purchaseOrders.expectedDate), asc(purchaseOrders.seq))
      .limit(opts.limit);
    return rows.map((r) => ({ ...r.order, supplierName: r.supplierName }));
  }

  async markOrdered(auth: AuthUser, orderId: string, meta: RequestMeta) {
    return this.transition(auth, orderId, meta, ['draft'], 'ordered', 'purchasing.order_placed');
  }

  async cancel(auth: AuthUser, orderId: string, meta: RequestMeta) {
    return this.transition(
      auth,
      orderId,
      meta,
      ['draft', 'ordered'],
      'cancelled',
      'purchasing.order_cancelled',
    );
  }

  async listOrders(
    auth: AuthUser,
    opts: { status?: PurchaseOrderStatus; supplierId?: string; limit: number },
  ) {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const conditions: SQL[] = [];
      const scope = scopeCondition(auth, purchaseOrders.locationId);
      if (scope) conditions.push(scope);
      if (opts.status) conditions.push(eq(purchaseOrders.status, opts.status));
      if (opts.supplierId) conditions.push(eq(purchaseOrders.supplierId, opts.supplierId));
      const rows = await tx
        .select({ order: purchaseOrders, supplierName: suppliers.name })
        .from(purchaseOrders)
        .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(purchaseOrders.seq))
        .limit(opts.limit);
      return rows.map((r) => ({ ...r.order, supplierName: r.supplierName }));
    });
  }

  async getOrder(auth: AuthUser, orderId: string): Promise<PurchaseOrderView> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const order = await this.view(tx, orderId);
      assertLocationAllowed(auth, order.locationId, 'Purchase order');
      return order;
    });
  }

  /**
   * Receives a delivery. Partial deliveries are allowed; receiving more than is outstanding is
   * refused. A retry with the same Idempotency-Key returns the first result and moves no stock.
   */
  async receive(
    auth: AuthUser,
    orderId: string,
    input: ReceivePurchaseOrderInput,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<ReceiveResult> {
    const requestHash = createHash('sha256')
      .update(canonicalJson({ orderId, ...input }))
      .digest('hex');

    return this.db.withTenant(auth.tenantId, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`po-receipt:${auth.tenantId}:${idempotencyKey}`}, 0))`,
      );
      const [previous] = await tx
        .select()
        .from(purchaseReceipts)
        .where(eq(purchaseReceipts.idempotencyKey, idempotencyKey));
      if (previous) {
        if (previous.requestHash !== requestHash) {
          throw new AppError(
            'IDEMPOTENCY_KEY_REUSED',
            'This Idempotency-Key was already used for a different request',
            422,
          );
        }
        const previousOrder = await this.view(tx, previous.orderId);
        assertLocationAllowed(auth, previousOrder.locationId, 'Purchase order');
        return {
          order: previousOrder,
          receiptId: previous.id,
          replayed: true,
        };
      }

      const [order] = await tx
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, orderId))
        .for('update');
      if (!order || !isLocationAllowed(auth, order.locationId)) throw notFound('Purchase order');
      if (!RECEIVABLE.includes(order.status)) {
        throw conflict(
          order.status === 'draft'
            ? 'Mark the purchase order as ordered before receiving it'
            : `A ${order.status.replace('_', ' ')} purchase order cannot be received`,
        );
      }
      // Segregation of duties: whoever raised the order does not also receive it, unless the
      // shop has only one person who can receive stock.
      if (order.createdBy === auth.id) {
        const receivers = await this.identity.countActiveUsersWithPermission(
          tx,
          'inventory:receive',
        );
        if (receivers > 1) {
          throw forbidden('The person who created this order cannot also receive it');
        }
      }

      const lines = await tx
        .select()
        .from(purchaseOrderLines)
        .where(eq(purchaseOrderLines.orderId, orderId))
        .for('update');
      const byId = new Map(lines.map((l) => [l.id, l]));
      for (const r of input.lines) {
        const line = byId.get(r.lineId);
        if (!line) throw notFound('Purchase order line');
        const outstanding = line.quantityOrdered - line.quantityReceived;
        if (r.quantity > outstanding) {
          throw conflict('Cannot receive more than is outstanding on the order', {
            lineId: line.id,
            outstanding,
            requested: r.quantity,
          });
        }
      }

      const [receipt] = await tx
        .insert(purchaseReceipts)
        .values({
          tenantId: auth.tenantId,
          orderId,
          idempotencyKey,
          requestHash,
          note: input.note,
          receivedBy: auth.id,
        })
        .returning();
      if (!receipt) throw new Error('Receipt insert returned no row');

      for (const r of input.lines) {
        const line = byId.get(r.lineId)!;
        const { movement } = await this.inventory.recordMovementInTx(
          tx,
          auth,
          {
            variantId: line.variantId,
            locationId: order.locationId,
            quantity: r.quantity,
            reason: 'receipt',
            referenceType: 'purchase_order',
            referenceId: order.number,
          },
          `${idempotencyKey}:${line.id}`,
          meta,
        );
        await tx
          .update(purchaseOrderLines)
          .set({ quantityReceived: sql`${purchaseOrderLines.quantityReceived} + ${r.quantity}` })
          .where(eq(purchaseOrderLines.id, line.id));
        await tx.insert(purchaseReceiptLines).values({
          tenantId: auth.tenantId,
          receiptId: receipt.id,
          orderLineId: line.id,
          quantity: r.quantity,
          movementId: movement.id,
        });
        line.quantityReceived += r.quantity;
      }

      const complete = lines.every((l) => l.quantityReceived >= l.quantityOrdered);
      const status: PurchaseOrderStatus = complete ? 'received' : 'partially_received';
      await tx
        .update(purchaseOrders)
        .set({ status, receivedAt: complete ? new Date() : null, updatedAt: new Date() })
        .where(eq(purchaseOrders.id, orderId));

      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'purchasing.order_received',
        entityType: 'purchase_order',
        entityId: orderId,
        before: { status: order.status },
        after: { status, receiptId: receipt.id, lines: input.lines },
        meta,
      });
      await this.outbox.publish(tx, auth.tenantId, {
        topic: 'purchasing.order_received',
        aggregateType: 'purchase_order',
        aggregateId: orderId,
        payload: { orderId, receiptId: receipt.id, status, lines: input.lines },
      });
      return { order: await this.view(tx, orderId), receiptId: receipt.id, replayed: false };
    });
  }

  // ---------------------------------------------------------------- helpers

  private async transition(
    auth: AuthUser,
    orderId: string,
    meta: RequestMeta,
    from: PurchaseOrderStatus[],
    to: PurchaseOrderStatus,
    action: string,
  ): Promise<PurchaseOrderView> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [order] = await tx
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, orderId))
        .for('update');
      if (!order || !isLocationAllowed(auth, order.locationId)) throw notFound('Purchase order');
      if (!from.includes(order.status)) {
        throw conflict(`A ${order.status.replace('_', ' ')} purchase order cannot become ${to}`);
      }
      const now = new Date();
      await tx
        .update(purchaseOrders)
        .set({
          status: to,
          updatedAt: now,
          ...(to === 'ordered' ? { orderedAt: now } : {}),
          ...(to === 'cancelled' ? { cancelledAt: now } : {}),
        })
        .where(eq(purchaseOrders.id, orderId));
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action,
        entityType: 'purchase_order',
        entityId: orderId,
        before: { status: order.status },
        after: { status: to },
        meta,
      });
      await this.outbox.publish(tx, auth.tenantId, {
        topic: action,
        aggregateType: 'purchase_order',
        aggregateId: orderId,
        payload: { orderId, number: order.number, status: to },
      });
      return this.view(tx, orderId);
    });
  }

  private async view(tx: Tx, orderId: string): Promise<PurchaseOrderView> {
    const [row] = await tx
      .select({ order: purchaseOrders, supplierName: suppliers.name })
      .from(purchaseOrders)
      .innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
      .where(eq(purchaseOrders.id, orderId));
    if (!row) throw notFound('Purchase order');
    const lines = await tx
      .select()
      .from(purchaseOrderLines)
      .where(eq(purchaseOrderLines.orderId, orderId))
      .orderBy(asc(purchaseOrderLines.lineNo));
    const summaries = await this.catalog.variantSummaries(
      tx,
      lines.map((l) => l.variantId),
    );
    const byId = new Map(summaries.map((s) => [s.id, s]));
    const receipts = await tx
      .select()
      .from(purchaseReceipts)
      .where(eq(purchaseReceipts.orderId, orderId))
      .orderBy(asc(purchaseReceipts.createdAt));
    const receiptLines = receipts.length
      ? await tx
          .select()
          .from(purchaseReceiptLines)
          .where(
            inArray(
              purchaseReceiptLines.receiptId,
              receipts.map((r) => r.id),
            ),
          )
      : [];
    return {
      ...row.order,
      supplierName: row.supplierName,
      lines: lines.map((l) => ({
        ...l,
        variant: byId.get(l.variantId) ?? null,
        quantityOutstanding: l.quantityOrdered - l.quantityReceived,
      })),
      receipts: receipts.map((r) => ({
        ...r,
        lines: receiptLines
          .filter((l) => l.receiptId === r.id)
          .map((l) => ({ orderLineId: l.orderLineId, quantity: l.quantity })),
      })),
    };
  }
}

/** Supplier fields recorded in the audit log (contact details included, as business data). */
function supplierAuditView(s: Supplier) {
  return {
    code: s.code,
    name: s.name,
    contactName: s.contactName,
    phone: s.phone,
    email: s.email,
    address: s.address,
    panNumber: s.panNumber,
    leadTimeDays: s.leadTimeDays,
    notes: s.notes,
    active: s.active,
  };
}
