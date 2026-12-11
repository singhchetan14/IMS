import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type CreateReturnInput,
  type CreateSaleInput,
  hasPermission,
  isoBs,
  lineAmounts,
  type PaymentInput,
  type PaymentMethod,
  proportionalShare,
  saleLineInputSchema,
  saleTotals,
  VAT_RATE_PERCENT,
} from '@ims/shared';
import { and, asc, desc, eq, inArray, lt, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { AppError, forbidden, notFound } from '../../common/errors';
import {
  assertLocationAllowed,
  isLocationAllowed,
  scopeCondition,
} from '../../common/location-scope';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService, canonicalJson } from '../audit';
import { CatalogService } from '../catalog';
import { IdentityService } from '../identity';
import { InventoryService } from '../inventory';
import { OutboxService } from '../platform';
import { CustomersService } from './customers.service';
import { exchangeLines, orderLines, orders, payments, returnLines, returns } from './sales.schema';

type SaleLineInput = z.input<typeof saleLineInputSchema>;
type Order = typeof orders.$inferSelect;
type OrderLine = typeof orderLines.$inferSelect;
type Payment = typeof payments.$inferSelect;
type Return = typeof returns.$inferSelect;

export interface SaleLineView extends OrderLine {
  returnedQuantity: number;
}

export interface SaleView extends Order {
  lines: SaleLineView[];
  payments: Payment[];
  returns: Return[];
}

export interface SaleResult {
  sale: SaleView;
  replayed: boolean;
}

export interface ReturnView extends Return {
  lines: (typeof returnLines.$inferSelect)[];
  exchangeLines: (typeof exchangeLines.$inferSelect)[];
  payments: Payment[];
  changeMinor: number;
}

export interface ReturnResult {
  return: ReturnView;
  sale: SaleView;
  replayed: boolean;
}

interface PricedLine {
  variantId: string;
  sku: string;
  description: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  lineTotalMinor: number;
  vatMinor: number;
}

/**
 * Point-of-sale orders, returns and size exchanges. A sale and its stock movements are written
 * in one transaction: either the whole sale is recorded and stock goes down, or nothing happens.
 * Prices are VAT-inclusive (13%, Nepal); VAT is computed per line with half-up rounding.
 */
@Injectable()
export class SalesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly inventory: InventoryService,
    private readonly catalog: CatalogService,
    private readonly identity: IdentityService,
    private readonly customers: CustomersService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async createSale(
    auth: AuthUser,
    input: CreateSaleInput,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<SaleResult> {
    const requestHash = hashRequest(input);
    assertLocationAllowed(auth, input.locationId);
    return this.db.withTenant(auth.tenantId, async (tx) => {
      await lock(tx, `sale:${auth.tenantId}:${idempotencyKey}`);
      const [previous] = await tx
        .select()
        .from(orders)
        .where(eq(orders.idempotencyKey, idempotencyKey));
      if (previous) {
        assertSameRequest(previous.requestHash, requestHash);
        return { sale: await this.saleView(tx, previous), replayed: true };
      }

      const location = await this.inventory.findLocationInTx(tx, input.locationId);
      if (!location) throw notFound('Location');
      if (input.customerId && !(await this.customers.findInTx(tx, input.customerId))) {
        throw notFound('Customer');
      }

      const lines = await this.priceLines(tx, auth, input.lines);
      const totals = saleTotals(lines);
      const settlement = settle(totals.totalMinor, input.payments);

      const seq = await nextSeq(tx, auth.tenantId, 'sales.orders');
      const [order] = await tx
        .insert(orders)
        .values({
          tenantId: auth.tenantId,
          seq,
          number: `S-${String(seq).padStart(6, '0')}`,
          channel: 'pos',
          locationId: input.locationId,
          customerId: input.customerId ?? null,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          totalMinor: totals.totalMinor,
          vatMinor: totals.vatMinor,
          paidMinor: settlement.paidMinor,
          changeMinor: settlement.changeMinor,
          note: input.note,
          idempotencyKey,
          requestHash,
          createdBy: auth.id,
        })
        .returning();
      if (!order) throw new Error('Order insert returned no row');

      await tx.insert(orderLines).values(
        lines.map((l, i) => ({
          tenantId: auth.tenantId,
          orderId: order.id,
          lineNo: i + 1,
          ...l,
        })),
      );
      await tx.insert(payments).values(
        input.payments.map((p) => ({
          tenantId: auth.tenantId,
          orderId: order.id,
          method: p.method,
          amountMinor: p.amountMinor,
          reference: p.reference,
        })),
      );

      for (const [i, l] of lines.entries()) {
        await this.moveStock(tx, auth, meta, {
          variantId: l.variantId,
          locationId: input.locationId,
          quantity: -l.quantity,
          reason: 'sale',
          orderId: order.id,
          key: `${idempotencyKey}:${i}`,
          sku: l.sku,
        });
      }

      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'sales.order_completed',
        entityType: 'sales_order',
        entityId: order.id,
        after: {
          number: order.number,
          totalMinor: order.totalMinor,
          vatMinor: order.vatMinor,
          lines: lines.map((l) => ({
            sku: l.sku,
            quantity: l.quantity,
            lineTotalMinor: l.lineTotalMinor,
          })),
          payments: input.payments.map((p) => ({ method: p.method, amountMinor: p.amountMinor })),
        },
        meta,
      });
      await this.outbox.publish(tx, auth.tenantId, {
        topic: 'sales.order_completed',
        aggregateType: 'sales_order',
        aggregateId: order.id,
        payload: { orderId: order.id, number: order.number, totalMinor: order.totalMinor },
      });

      return { sale: await this.saleView(tx, order), replayed: false };
    });
  }

  async createReturn(
    auth: AuthUser,
    orderId: string,
    input: CreateReturnInput,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<ReturnResult> {
    const requestHash = hashRequest({ orderId, ...input });
    if (input.exchangeLines.length > 0 && !hasPermission(auth.roles, 'sales:create')) {
      throw forbidden();
    }
    return this.db.withTenant(auth.tenantId, async (tx) => {
      await lock(tx, `return:${auth.tenantId}:${idempotencyKey}`);
      const [previous] = await tx
        .select()
        .from(returns)
        .where(eq(returns.idempotencyKey, idempotencyKey));
      if (previous) {
        assertSameRequest(previous.requestHash, requestHash);
        const [order] = await tx.select().from(orders).where(eq(orders.id, previous.orderId));
        assertLocationAllowed(auth, order!.locationId, 'Sale');
        return {
          return: await this.returnView(tx, previous, 0),
          sale: await this.saleView(tx, order!),
          replayed: true,
        };
      }

      // Lock the order so two returns of the same sale cannot both pass the quantity check.
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
      if (!order) throw notFound('Sale');
      assertLocationAllowed(auth, order.locationId, 'Sale');

      const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, order.id));
      const byId = new Map(lines.map((l) => [l.id, l]));
      const returned = await this.returnedQuantities(
        tx,
        lines.map((l) => l.id),
      );

      const toReturn: {
        line: OrderLine;
        quantity: number;
        restock: boolean;
        amountMinor: number;
        vatMinor: number;
      }[] = [];
      for (const r of input.lines) {
        const line = byId.get(r.orderLineId);
        if (!line) throw notFound('Sale line');
        const before = returned.get(line.id) ?? 0;
        if (before + r.quantity > line.quantity) {
          throw new AppError('CONFLICT', 'Cannot return more than was sold', 409, {
            orderLineId: line.id,
            sold: line.quantity,
            alreadyReturned: before,
            requested: r.quantity,
          });
        }
        returned.set(line.id, before + r.quantity);
        toReturn.push({
          line,
          quantity: r.quantity,
          restock: r.restock,
          amountMinor: proportionalShare(line.lineTotalMinor, line.quantity, before, r.quantity),
          vatMinor: proportionalShare(line.vatMinor, line.quantity, before, r.quantity),
        });
      }

      const exchange = await this.priceLines(tx, auth, input.exchangeLines);
      const exchangeTotals = saleTotals(exchange);
      const returnedMinor = toReturn.reduce((sum, r) => sum + r.amountMinor, 0);
      const returnedVatMinor = toReturn.reduce((sum, r) => sum + r.vatMinor, 0);
      const refundMinor = returnedMinor - exchangeTotals.totalMinor;

      let paymentRows: PaymentInput[] = [];
      let changeMinor = 0;
      if (refundMinor < 0) {
        const settlement = settle(-refundMinor, input.payments);
        paymentRows = input.payments;
        changeMinor = settlement.changeMinor;
      } else if (input.payments.length > 0) {
        throw new AppError('VALIDATION_FAILED', 'Nothing to pay: the customer gets a refund', 400);
      }

      const seq = await nextSeq(tx, auth.tenantId, 'sales.returns');
      const [ret] = await tx
        .insert(returns)
        .values({
          tenantId: auth.tenantId,
          orderId: order.id,
          seq,
          number: `R-${String(seq).padStart(6, '0')}`,
          returnedMinor,
          returnedVatMinor,
          exchangeMinor: exchangeTotals.totalMinor,
          exchangeVatMinor: exchangeTotals.vatMinor,
          refundMinor,
          reason: input.reason,
          idempotencyKey,
          requestHash,
          createdBy: auth.id,
        })
        .returning();
      if (!ret) throw new Error('Return insert returned no row');

      await tx.insert(returnLines).values(
        toReturn.map((r) => ({
          tenantId: auth.tenantId,
          returnId: ret.id,
          orderLineId: r.line.id,
          quantity: r.quantity,
          restock: r.restock,
          amountMinor: r.amountMinor,
          vatMinor: r.vatMinor,
        })),
      );
      if (exchange.length > 0) {
        await tx.insert(exchangeLines).values(
          exchange.map((l, i) => ({
            tenantId: auth.tenantId,
            returnId: ret.id,
            lineNo: i + 1,
            ...l,
          })),
        );
      }
      const moneyRows =
        refundMinor > 0
          ? [{ method: input.refundMethod, amountMinor: -refundMinor, reference: undefined }]
          : paymentRows;
      if (moneyRows.length > 0) {
        await tx.insert(payments).values(
          moneyRows.map((p) => ({
            tenantId: auth.tenantId,
            orderId: order.id,
            returnId: ret.id,
            method: p.method,
            amountMinor: p.amountMinor,
            reference: p.reference,
          })),
        );
      }

      // Restocked items go back on the shelf; damaged ones are recorded but add no stock.
      for (const [i, r] of toReturn.entries()) {
        if (!r.restock) continue;
        await this.moveStock(tx, auth, meta, {
          variantId: r.line.variantId,
          locationId: order.locationId,
          quantity: r.quantity,
          reason: 'return',
          orderId: order.id,
          key: `${idempotencyKey}:r${i}`,
          sku: r.line.sku,
        });
      }
      for (const [i, l] of exchange.entries()) {
        await this.moveStock(tx, auth, meta, {
          variantId: l.variantId,
          locationId: order.locationId,
          quantity: -l.quantity,
          reason: 'sale',
          orderId: order.id,
          key: `${idempotencyKey}:x${i}`,
          sku: l.sku,
        });
      }

      const soldUnits = lines.reduce((sum, l) => sum + l.quantity, 0);
      const returnedUnits = [...returned.values()].reduce((sum, q) => sum + q, 0);
      const status = returnedUnits >= soldUnits ? 'returned' : 'partially_returned';
      await tx.update(orders).set({ status }).where(eq(orders.id, order.id));

      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: exchange.length > 0 ? 'sales.exchange_completed' : 'sales.return_completed',
        entityType: 'sales_return',
        entityId: ret.id,
        before: { orderStatus: order.status },
        after: {
          number: ret.number,
          order: order.number,
          orderStatus: status,
          returned: toReturn.map((r) => ({
            sku: r.line.sku,
            quantity: r.quantity,
            restock: r.restock,
          })),
          exchanged: exchange.map((l) => ({ sku: l.sku, quantity: l.quantity })),
          refundMinor,
        },
        meta,
      });
      await this.outbox.publish(tx, auth.tenantId, {
        topic: 'sales.return_completed',
        aggregateType: 'sales_order',
        aggregateId: order.id,
        payload: { orderId: order.id, returnId: ret.id, refundMinor },
      });

      const [fresh] = await tx.select().from(orders).where(eq(orders.id, order.id));
      return {
        return: await this.returnView(tx, ret, changeMinor),
        sale: await this.saleView(tx, fresh!),
        replayed: false,
      };
    });
  }

  async listSales(
    auth: AuthUser,
    filter: { limit: number; beforeSeq?: number; customerId?: string },
  ): Promise<Order[]> {
    return this.db.withTenant(auth.tenantId, (tx) => {
      const conditions: SQL[] = [];
      const scope = scopeCondition(auth, orders.locationId);
      if (scope) conditions.push(scope);
      if (filter.beforeSeq) conditions.push(lt(orders.seq, filter.beforeSeq));
      if (filter.customerId) conditions.push(eq(orders.customerId, filter.customerId));
      return tx
        .select()
        .from(orders)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(orders.seq))
        .limit(filter.limit);
    });
  }

  // ---------------------------------------------------------------- read API for other modules

  /** Number and value (VAT-inclusive, before returns) of sales in [start, end). */
  async salesSummaryInTx(
    tx: Tx,
    range: SalesRange,
  ): Promise<{ count: number; totalMinor: number; vatMinor: number }> {
    const [row] = await tx
      .select({
        count: sql<number>`count(*)::int`,
        totalMinor: sql<number>`coalesce(sum(${orders.totalMinor}), 0)::bigint`,
        vatMinor: sql<number>`coalesce(sum(${orders.vatMinor}), 0)::bigint`,
      })
      .from(orders)
      .where(salesRange(range));
    return {
      count: Number(row?.count ?? 0),
      totalMinor: Number(row?.totalMinor ?? 0),
      vatMinor: Number(row?.vatMinor ?? 0),
    };
  }

  /** Items by quantity sold in [start, end), best first. */
  async topVariantsInTx(
    tx: Tx,
    range: SalesRange & { limit: number },
  ): Promise<{ variantId: string; quantity: number; totalMinor: number }[]> {
    const rows = await tx
      .select({
        variantId: orderLines.variantId,
        quantity: sql<number>`sum(${orderLines.quantity})::int`,
        totalMinor: sql<number>`sum(${orderLines.lineTotalMinor})::bigint`,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orders.id, orderLines.orderId))
      .where(salesRange(range))
      .groupBy(orderLines.variantId)
      .orderBy(desc(sql`sum(${orderLines.quantity})`), orderLines.variantId)
      .limit(range.limit);
    return rows.map((r) => ({
      variantId: r.variantId,
      quantity: Number(r.quantity),
      totalMinor: Number(r.totalMinor),
    }));
  }

  async getSale(auth: AuthUser, orderId: string): Promise<SaleView> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
      if (!order || !isLocationAllowed(auth, order.locationId)) throw notFound('Sale');
      return this.saleView(tx, order);
    });
  }

  /** Everything needed to print a receipt or tax invoice. */
  async receipt(auth: AuthUser, orderId: string) {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
      if (!order || !isLocationAllowed(auth, order.locationId)) throw notFound('Sale');
      const [shop, location, sale] = await Promise.all([
        this.identity.tenantProfileInTx(tx, auth.tenantId),
        this.inventory.findLocationInTx(tx, order.locationId),
        this.saleView(tx, order),
      ]);
      const customer = order.customerId
        ? await this.customers.findInTx(tx, order.customerId)
        : null;
      return {
        shop: {
          name: shop.name,
          // Placeholder until tenant settings hold the PAN/VAT registration number.
          panNumber: null as string | null,
          location: location?.name ?? null,
        },
        number: sale.number,
        issuedAt: sale.createdAt,
        // Bikram Sambat date (YYYY-MM-DD) in Nepal time, as printed on Nepali tax invoices.
        issuedAtBs: isoBs(sale.createdAt),
        customer: customer ? { name: customer.name } : null,
        currency: sale.currency,
        lines: sale.lines.map((l) => ({
          lineNo: l.lineNo,
          sku: l.sku,
          description: l.description,
          quantity: l.quantity,
          unitPriceMinor: l.unitPriceMinor,
          discountMinor: l.discountMinor,
          lineTotalMinor: l.lineTotalMinor,
          vatMinor: l.vatMinor,
          returnedQuantity: l.returnedQuantity,
        })),
        totals: {
          subtotalMinor: sale.subtotalMinor,
          discountMinor: sale.discountMinor,
          taxableMinor: sale.totalMinor - sale.vatMinor,
          vatMinor: sale.vatMinor,
          vatRatePercent: VAT_RATE_PERCENT,
          totalMinor: sale.totalMinor,
          paidMinor: sale.paidMinor,
          changeMinor: sale.changeMinor,
        },
        vatInclusive: true,
        payments: sale.payments
          .filter((p) => p.returnId === null)
          .map((p) => ({ method: p.method, amountMinor: p.amountMinor, reference: p.reference })),
        status: sale.status,
      };
    });
  }

  private async priceLines(tx: Tx, auth: AuthUser, input: SaleLineInput[]): Promise<PricedLine[]> {
    if (input.length === 0) return [];
    const pricing = await this.catalog.variantPricing(tx, [
      ...new Set(input.map((l) => l.variantId)),
    ]);
    const byId = new Map(pricing.map((p) => [p.id, p]));
    return input.map((l) => {
      const v = byId.get(l.variantId);
      if (!v || !v.active) throw notFound('Item');
      const unitPriceMinor = l.unitPriceMinor ?? v.priceMinor;
      if (unitPriceMinor === null || unitPriceMinor === undefined) {
        throw new AppError('VALIDATION_FAILED', `No price is set for ${v.sku}`, 400, {
          sku: v.sku,
        });
      }
      // Charging less than the catalog price is a discount by another name (OWASP API5):
      // only roles that may discount may override a set price.
      if (
        l.unitPriceMinor !== undefined &&
        v.priceMinor !== null &&
        v.priceMinor !== undefined &&
        l.unitPriceMinor !== v.priceMinor &&
        !hasPermission(auth.roles, 'sales:discount')
      ) {
        throw forbidden('Your role cannot change the price');
      }
      const discountMinor = l.discountMinor ?? 0;
      if (discountMinor > 0 && !hasPermission(auth.roles, 'sales:discount')) {
        throw forbidden('Your role cannot give discounts');
      }
      const amounts = lineAmounts({ quantity: l.quantity, unitPriceMinor, discountMinor });
      if (amounts.lineTotalMinor < 0) {
        throw new AppError(
          'VALIDATION_FAILED',
          'A discount cannot be more than the line price',
          400,
          {
            sku: v.sku,
          },
        );
      }
      return {
        variantId: v.id,
        sku: v.sku,
        description: [v.styleName, v.color, v.size, v.width].filter(Boolean).join(' '),
        quantity: l.quantity,
        unitPriceMinor,
        discountMinor,
        lineTotalMinor: amounts.lineTotalMinor,
        vatMinor: amounts.vatMinor,
      };
    });
  }

  private async moveStock(
    tx: Tx,
    auth: AuthUser,
    meta: RequestMeta,
    m: {
      variantId: string;
      locationId: string;
      quantity: number;
      reason: 'sale' | 'return';
      orderId: string;
      key: string;
      sku: string;
    },
  ): Promise<void> {
    try {
      await this.inventory.recordMovementInTx(
        tx,
        auth,
        {
          variantId: m.variantId,
          locationId: m.locationId,
          quantity: m.quantity,
          reason: m.reason,
          referenceType: 'sales_order',
          referenceId: m.orderId,
        },
        m.key,
        meta,
      );
    } catch (err) {
      if (err instanceof AppError && err.code === 'INSUFFICIENT_STOCK') {
        // The whole sale rolls back; tell the till which item is short.
        throw new AppError('INSUFFICIENT_STOCK', `Not enough stock of ${m.sku}`, 409, {
          ...(err.details as object),
          sku: m.sku,
          variantId: m.variantId,
        });
      }
      throw err;
    }
  }

  private async returnedQuantities(tx: Tx, orderLineIds: string[]): Promise<Map<string, number>> {
    if (orderLineIds.length === 0) return new Map();
    const rows = await tx
      .select({
        orderLineId: returnLines.orderLineId,
        quantity: sql<number>`sum(${returnLines.quantity})::int`,
      })
      .from(returnLines)
      .where(inArray(returnLines.orderLineId, orderLineIds))
      .groupBy(returnLines.orderLineId);
    return new Map(rows.map((r) => [r.orderLineId, Number(r.quantity)]));
  }

  private async saleView(tx: Tx, order: Order): Promise<SaleView> {
    const [lines, pays, rets] = await Promise.all([
      tx
        .select()
        .from(orderLines)
        .where(eq(orderLines.orderId, order.id))
        .orderBy(asc(orderLines.lineNo)),
      tx
        .select()
        .from(payments)
        .where(eq(payments.orderId, order.id))
        .orderBy(asc(payments.createdAt)),
      tx.select().from(returns).where(eq(returns.orderId, order.id)).orderBy(asc(returns.seq)),
    ]);
    const returned = await this.returnedQuantities(
      tx,
      lines.map((l) => l.id),
    );
    return {
      ...order,
      lines: lines.map((l) => ({ ...l, returnedQuantity: returned.get(l.id) ?? 0 })),
      payments: pays,
      returns: rets,
    };
  }

  private async returnView(tx: Tx, ret: Return, changeMinor: number): Promise<ReturnView> {
    const [lines, exch, pays] = await Promise.all([
      tx.select().from(returnLines).where(eq(returnLines.returnId, ret.id)),
      tx
        .select()
        .from(exchangeLines)
        .where(eq(exchangeLines.returnId, ret.id))
        .orderBy(asc(exchangeLines.lineNo)),
      tx.select().from(payments).where(eq(payments.returnId, ret.id)),
    ]);
    return { ...ret, lines, exchangeLines: exch, payments: pays, changeMinor };
  }
}

function hashRequest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function assertSameRequest(storedHash: string, requestHash: string): void {
  if (storedHash !== requestHash) {
    throw new AppError(
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used for a different request',
      422,
    );
  }
}

/** A sales period; locationIds limits it to an outlet scope (null or absent = all). */
export interface SalesRange {
  start: Date;
  end: Date;
  locationId?: string;
  locationIds?: string[] | null;
}

function salesRange(range: SalesRange): SQL | undefined {
  return and(
    sql`${orders.createdAt} >= ${range.start.toISOString()}`,
    sql`${orders.createdAt} < ${range.end.toISOString()}`,
    range.locationId ? eq(orders.locationId, range.locationId) : undefined,
    range.locationIds
      ? scopeCondition({ locationIds: range.locationIds }, orders.locationId)
      : undefined,
  );
}

async function lock(tx: Tx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

/** Next per-tenant document number. Serialised per tenant and table by an advisory lock. */
async function nextSeq(
  tx: Tx,
  tenantId: string,
  table: 'sales.orders' | 'sales.returns',
): Promise<number> {
  await lock(tx, `seq:${table}:${tenantId}`);
  const target = table === 'sales.orders' ? orders : returns;
  const [row] = await tx.select({ max: sql<number | null>`max(${target.seq})` }).from(target);
  return Number(row?.max ?? 0) + 1;
}

/**
 * Checks that payments cover the amount due. Only cash can be over-tendered (giving change);
 * a wallet or card payment must not exceed what is due.
 */
function settle(
  dueMinor: number,
  pays: PaymentInput[],
): { paidMinor: number; changeMinor: number } {
  const paidMinor = pays.reduce((sum, p) => sum + p.amountMinor, 0);
  if (paidMinor < dueMinor) {
    throw new AppError('VALIDATION_FAILED', 'Payment does not cover the total', 400, {
      dueMinor,
      paidMinor,
    });
  }
  const changeMinor = paidMinor - dueMinor;
  const cashMinor = pays
    .filter((p) => p.method === ('cash' satisfies PaymentMethod))
    .reduce((s, p) => s + p.amountMinor, 0);
  if (changeMinor > cashMinor) {
    throw new AppError('VALIDATION_FAILED', 'Only cash payments can give change', 400, {
      dueMinor,
      paidMinor,
    });
  }
  return { paidMinor, changeMinor };
}
