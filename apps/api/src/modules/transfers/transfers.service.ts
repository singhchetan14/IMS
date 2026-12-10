import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  CreateTransferInput,
  ReceiveTransferInput,
  ShipTransferInput,
  TransferStatus,
} from '@ims/shared';
import { and, asc, desc, eq, or, sql, type SQL } from 'drizzle-orm';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { isLocationAllowed, scopeCondition } from '../../common/location-scope';
import { AppError, conflict, forbidden, notFound } from '../../common/errors';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService, canonicalJson } from '../audit';
import { CatalogService, type VariantSummary } from '../catalog';
import { InventoryService } from '../inventory';
import { OutboxService } from '../platform';
import { stockTransferLines, stockTransfers } from './transfers.schema';

export type StockTransfer = typeof stockTransfers.$inferSelect;
type TransferLine = typeof stockTransferLines.$inferSelect;

type PublicTransfer = Omit<
  StockTransfer,
  'shipIdempotencyKey' | 'shipRequestHash' | 'receiveIdempotencyKey' | 'receiveRequestHash'
>;

export interface TransferView extends PublicTransfer {
  fromLocationName: string | null;
  toLocationName: string | null;
  lines: (TransferLine & { variant: VariantSummary | null })[];
}

export interface TransferStepResult {
  transfer: TransferView;
  /** True when this request repeated an earlier one with the same Idempotency-Key. */
  replayed: boolean;
}

/**
 * Transfers move stock between locations through the tenant's in-transit location:
 * ship = out of the source, into transit; receive = out of transit, into the destination.
 * The total across all locations never changes, except for shortages written off on receipt.
 */
@Injectable()
export class TransfersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly catalog: CatalogService,
    private readonly inventory: InventoryService,
  ) {}

  async create(
    auth: AuthUser,
    input: CreateTransferInput,
    meta: RequestMeta,
  ): Promise<TransferView> {
    if (!transferVisible(auth, input)) throw notFound('Location');
    return this.db.withTenant(auth.tenantId, async (tx) => {
      for (const id of [input.fromLocationId, input.toLocationId]) {
        const loc = await this.inventory.findLocationInTx(tx, id);
        if (!loc) throw notFound('Location');
        if (loc.type === 'in_transit') throw conflict('Choose a store or warehouse, not transit');
      }
      const ids = input.lines.map((l) => l.variantId);
      const found = await this.catalog.variantSummaries(tx, ids);
      if (found.length !== ids.length) throw notFound('Item');

      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`transfer-seq:${auth.tenantId}`}, 0))`,
      );
      const [last] = await tx
        .select({ seq: stockTransfers.seq })
        .from(stockTransfers)
        .orderBy(desc(stockTransfers.seq))
        .limit(1);
      const seq = (last?.seq ?? 0) + 1;
      const [transfer] = await tx
        .insert(stockTransfers)
        .values({
          tenantId: auth.tenantId,
          seq,
          number: `TRF-${String(seq).padStart(6, '0')}`,
          fromLocationId: input.fromLocationId,
          toLocationId: input.toLocationId,
          note: input.note,
          requestedBy: auth.id,
        })
        .returning();
      if (!transfer) throw new Error('Transfer insert returned no row');
      await tx.insert(stockTransferLines).values(
        input.lines.map((l) => ({
          tenantId: auth.tenantId,
          transferId: transfer.id,
          variantId: l.variantId,
          quantityRequested: l.quantity,
        })),
      );
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'transfers.transfer_requested',
        entityType: 'stock_transfer',
        entityId: transfer.id,
        after: {
          number: transfer.number,
          from: input.fromLocationId,
          to: input.toLocationId,
          lines: input.lines,
        },
        meta,
      });
      return this.view(tx, transfer.id);
    });
  }

  async approve(auth: AuthUser, transferId: string, meta: RequestMeta): Promise<TransferView> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const transfer = await this.lock(tx, auth, transferId);
      if (transfer.status !== 'requested') {
        throw conflict(`A ${transfer.status.replace('_', ' ')} transfer cannot be approved`);
      }
      await this.setStatus(
        tx,
        auth,
        transfer,
        'approved',
        { approvedBy: auth.id, approvedAt: new Date() },
        meta,
      );
      return this.view(tx, transferId);
    });
  }

  async cancel(auth: AuthUser, transferId: string, meta: RequestMeta): Promise<TransferView> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const transfer = await this.lock(tx, auth, transferId);
      if (transfer.status !== 'requested' && transfer.status !== 'approved') {
        throw conflict('Only a transfer that has not shipped can be cancelled');
      }
      await this.setStatus(tx, auth, transfer, 'cancelled', { cancelledAt: new Date() }, meta);
      return this.view(tx, transferId);
    });
  }

  /** Ships an approved transfer: stock leaves the source and waits in transit. */
  async ship(
    auth: AuthUser,
    transferId: string,
    input: ShipTransferInput,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<TransferStepResult> {
    const requestHash = hash({ transferId, step: 'ship', ...input });
    return this.db.withTenant(auth.tenantId, async (tx) => {
      await this.lockKey(tx, auth, idempotencyKey);
      const transfer = await this.lock(tx, auth, transferId);
      if (!isLocationAllowed(auth, transfer.fromLocationId)) {
        throw forbidden('You can only ship transfers from your own outlets');
      }
      const replay = await this.replay(tx, transfer, 'ship', idempotencyKey, requestHash);
      if (replay) return replay;
      if (transfer.status !== 'approved') {
        throw conflict(
          transfer.status === 'requested'
            ? 'Approve the transfer before shipping it'
            : `A ${transfer.status.replace('_', ' ')} transfer cannot be shipped`,
        );
      }

      const lines = await this.lockLines(tx, transferId);
      const quantities = pickQuantities(lines, input.lines, (l) => l.quantityRequested);
      if ([...quantities.values()].every((q) => q === 0)) throw conflict('Nothing to ship');

      const transit = await this.inventory.transitLocationInTx(tx, auth, meta);
      for (const line of lines) {
        const q = quantities.get(line.id) ?? 0;
        if (q > line.quantityRequested) {
          throw conflict('Cannot ship more than was requested', {
            lineId: line.id,
            requested: line.quantityRequested,
          });
        }
        if (q > 0) {
          await this.move(
            tx,
            auth,
            meta,
            transfer,
            line,
            transfer.fromLocationId,
            -q,
            'transfer_out',
            `${idempotencyKey}:out:${line.id}`,
          );
          await this.move(
            tx,
            auth,
            meta,
            transfer,
            line,
            transit.id,
            q,
            'transfer_in',
            `${idempotencyKey}:in:${line.id}`,
          );
        }
        await tx
          .update(stockTransferLines)
          .set({ quantityShipped: q, updatedAt: new Date() })
          .where(eq(stockTransferLines.id, line.id));
      }

      await tx
        .update(stockTransfers)
        .set({
          transitLocationId: transit.id,
          shipIdempotencyKey: idempotencyKey,
          shipRequestHash: requestHash,
        })
        .where(eq(stockTransfers.id, transferId));
      await this.setStatus(
        tx,
        auth,
        transfer,
        'in_transit',
        { shippedBy: auth.id, shippedAt: new Date() },
        meta,
        { shipped: Object.fromEntries(quantities), note: input.note },
      );
      return { transfer: await this.view(tx, transferId), replayed: false };
    });
  }

  /**
   * Receives a shipped transfer. Arrived stock moves from transit into the destination;
   * anything shipped but not received is written off as shrinkage, with the note recorded.
   */
  async receive(
    auth: AuthUser,
    transferId: string,
    input: ReceiveTransferInput,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<TransferStepResult> {
    const requestHash = hash({ transferId, step: 'receive', ...input });
    return this.db.withTenant(auth.tenantId, async (tx) => {
      await this.lockKey(tx, auth, idempotencyKey);
      const transfer = await this.lock(tx, auth, transferId);
      if (!isLocationAllowed(auth, transfer.toLocationId)) {
        throw forbidden('You can only receive transfers into your own outlets');
      }
      const replay = await this.replay(tx, transfer, 'receive', idempotencyKey, requestHash);
      if (replay) return replay;
      if (transfer.status !== 'in_transit' || !transfer.transitLocationId) {
        throw conflict(`A ${transfer.status.replace('_', ' ')} transfer cannot be received`);
      }

      const lines = await this.lockLines(tx, transferId);
      const quantities = pickQuantities(lines, input.lines, (l) => l.quantityShipped);
      let shortTotal = 0;
      for (const line of lines) {
        const received = quantities.get(line.id) ?? 0;
        if (received > line.quantityShipped) {
          throw conflict('Cannot receive more than was shipped', {
            lineId: line.id,
            shipped: line.quantityShipped,
          });
        }
        const short = line.quantityShipped - received;
        if (received > 0) {
          await this.move(
            tx,
            auth,
            meta,
            transfer,
            line,
            transfer.transitLocationId,
            -received,
            'transfer_out',
            `${idempotencyKey}:out:${line.id}`,
          );
          await this.move(
            tx,
            auth,
            meta,
            transfer,
            line,
            transfer.toLocationId,
            received,
            'transfer_in',
            `${idempotencyKey}:in:${line.id}`,
          );
        }
        if (short > 0) {
          await this.move(
            tx,
            auth,
            meta,
            transfer,
            line,
            transfer.transitLocationId,
            -short,
            'shrinkage',
            `${idempotencyKey}:short:${line.id}`,
            `Short on transfer ${transfer.number}${input.note ? `: ${input.note}` : ''}`,
          );
          shortTotal += short;
        }
        await tx
          .update(stockTransferLines)
          .set({ quantityReceived: received, quantityShort: short, updatedAt: new Date() })
          .where(eq(stockTransferLines.id, line.id));
      }

      await tx
        .update(stockTransfers)
        .set({
          receiveIdempotencyKey: idempotencyKey,
          receiveRequestHash: requestHash,
          receiveNote: input.note,
        })
        .where(eq(stockTransfers.id, transferId));
      await this.setStatus(
        tx,
        auth,
        transfer,
        'received',
        { receivedBy: auth.id, receivedAt: new Date() },
        meta,
        { received: Object.fromEntries(quantities), shortTotal, note: input.note },
      );
      return { transfer: await this.view(tx, transferId), replayed: false };
    });
  }

  async get(auth: AuthUser, transferId: string): Promise<TransferView> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [row] = await tx
        .select({ from: stockTransfers.fromLocationId, to: stockTransfers.toLocationId })
        .from(stockTransfers)
        .where(eq(stockTransfers.id, transferId));
      if (!row || !transferVisible(auth, { fromLocationId: row.from, toLocationId: row.to })) {
        throw notFound('Transfer');
      }
      return this.view(tx, transferId);
    });
  }

  async list(
    auth: AuthUser,
    filter: { status?: TransferStatus; locationId?: string; limit: number },
  ): Promise<PublicTransfer[]> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const conditions: SQL[] = [];
      if (auth.locationIds) {
        const visible = or(
          scopeCondition(auth, stockTransfers.fromLocationId),
          scopeCondition(auth, stockTransfers.toLocationId),
        );
        if (visible) conditions.push(visible);
      }
      if (filter.status) conditions.push(eq(stockTransfers.status, filter.status));
      if (filter.locationId) {
        const either = or(
          eq(stockTransfers.fromLocationId, filter.locationId),
          eq(stockTransfers.toLocationId, filter.locationId),
        );
        if (either) conditions.push(either);
      }
      const rows = await tx
        .select()
        .from(stockTransfers)
        .where(conditions.length ? and(...conditions) : undefined)
        .orderBy(desc(stockTransfers.seq))
        .limit(filter.limit);
      return rows.map(publicTransfer);
    });
  }

  private async move(
    tx: Tx,
    auth: AuthUser,
    meta: RequestMeta,
    transfer: StockTransfer,
    line: TransferLine,
    locationId: string,
    quantity: number,
    reason: 'transfer_out' | 'transfer_in' | 'shrinkage',
    key: string,
    note?: string,
  ): Promise<void> {
    await this.inventory.recordMovementInTx(
      tx,
      auth,
      {
        variantId: line.variantId,
        locationId,
        quantity,
        reason,
        note,
        referenceType: 'stock_transfer',
        referenceId: transfer.number,
      },
      key,
      meta,
    );
  }

  private async replay(
    tx: Tx,
    transfer: StockTransfer,
    step: 'ship' | 'receive',
    key: string,
    requestHash: string,
  ): Promise<TransferStepResult | null> {
    const storedKey =
      step === 'ship' ? transfer.shipIdempotencyKey : transfer.receiveIdempotencyKey;
    const storedHash = step === 'ship' ? transfer.shipRequestHash : transfer.receiveRequestHash;
    if (storedKey !== key) return null;
    if (storedHash !== requestHash) {
      throw new AppError(
        'IDEMPOTENCY_KEY_REUSED',
        'This Idempotency-Key was already used for a different request',
        422,
      );
    }
    return { transfer: await this.view(tx, transfer.id), replayed: true };
  }

  private async lockKey(tx: Tx, auth: AuthUser, key: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`transfer-step:${auth.tenantId}:${key}`}, 0))`,
    );
  }

  private async lock(tx: Tx, auth: AuthUser, transferId: string): Promise<StockTransfer> {
    const [transfer] = await tx
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.id, transferId))
      .for('update');
    if (!transfer || !transferVisible(auth, transfer)) throw notFound('Transfer');
    return transfer;
  }

  private lockLines(tx: Tx, transferId: string): Promise<TransferLine[]> {
    return tx
      .select()
      .from(stockTransferLines)
      .where(eq(stockTransferLines.transferId, transferId))
      .orderBy(asc(stockTransferLines.createdAt), asc(stockTransferLines.id))
      .for('update');
  }

  private async setStatus(
    tx: Tx,
    auth: AuthUser,
    transfer: StockTransfer,
    status: TransferStatus,
    extra: Partial<StockTransfer>,
    meta: RequestMeta,
    detail?: Record<string, unknown>,
  ): Promise<void> {
    await tx
      .update(stockTransfers)
      .set({ ...extra, status, updatedAt: new Date() })
      .where(eq(stockTransfers.id, transfer.id));
    await this.audit.record(tx, auth.tenantId, {
      actorId: auth.id,
      action: `transfers.transfer_${status}`,
      entityType: 'stock_transfer',
      entityId: transfer.id,
      before: { status: transfer.status },
      after: { status, ...detail },
      meta,
    });
    await this.outbox.publish(tx, auth.tenantId, {
      topic: `transfers.transfer_${status}`,
      aggregateType: 'stock_transfer',
      aggregateId: transfer.id,
      payload: { transferId: transfer.id, number: transfer.number, status, ...detail },
    });
  }

  private async view(tx: Tx, transferId: string): Promise<TransferView> {
    const [transfer] = await tx
      .select()
      .from(stockTransfers)
      .where(eq(stockTransfers.id, transferId));
    if (!transfer) throw notFound('Transfer');
    const lines = await tx
      .select()
      .from(stockTransferLines)
      .where(eq(stockTransferLines.transferId, transferId))
      .orderBy(asc(stockTransferLines.createdAt), asc(stockTransferLines.id));
    const variants = await this.catalog.variantSummaries(
      tx,
      lines.map((l) => l.variantId),
    );
    const byId = new Map(variants.map((v) => [v.id, v]));
    const [from, to] = await Promise.all([
      this.inventory.findLocationInTx(tx, transfer.fromLocationId),
      this.inventory.findLocationInTx(tx, transfer.toLocationId),
    ]);
    return {
      ...publicTransfer(transfer),
      fromLocationName: from?.name ?? null,
      toLocationName: to?.name ?? null,
      lines: lines.map((l) => ({ ...l, variant: byId.get(l.variantId) ?? null })),
    };
  }
}

function publicTransfer(t: StockTransfer): PublicTransfer {
  const {
    shipIdempotencyKey: _a,
    shipRequestHash: _b,
    receiveIdempotencyKey: _c,
    receiveRequestHash: _d,
    ...rest
  } = t;
  return rest;
}

/** Quantities per line: given ones override; lines left out default to `fallback`. */
function pickQuantities(
  lines: TransferLine[],
  given: { lineId: string; quantity: number }[] | undefined,
  fallback: (l: TransferLine) => number,
): Map<string, number> {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const result = new Map(lines.map((l) => [l.id, fallback(l)]));
  for (const g of given ?? []) {
    if (!byId.has(g.lineId)) throw notFound('Transfer line');
    result.set(g.lineId, g.quantity);
  }
  return result;
}

function hash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/** A transfer is visible to a user scoped to its source or its destination outlet. */
function transferVisible(
  auth: Pick<AuthUser, 'locationIds'>,
  t: { fromLocationId: string; toLocationId: string },
): boolean {
  return isLocationAllowed(auth, t.fromLocationId) || isLocationAllowed(auth, t.toLocationId);
}
