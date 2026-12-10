import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { and, asc, inArray, isNull } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env';
import { DatabaseService } from '../../db/database.service';
import { EVENT_PUBLISHER, type EventPublisher, type OutboxMessage } from './event-publisher';
import { outboxEvents } from './platform.schema';

/** A tenant stays on the relay's list this long after its last event was written. */
const DIRTY_GRACE_MS = 30_000;

export interface RelayRunResult {
  published: number;
  failedTenants: string[];
}

/**
 * Publishes outbox events to the event bus, at least once and in order per tenant.
 *
 * Each batch is claimed with FOR UPDATE SKIP LOCKED, published in seq order, then marked
 * published in the same transaction. If publishing fails the transaction rolls back, so the
 * whole batch is retried on the next run; events already handed to the bus may then be
 * delivered twice, which consumers handle by de-duplicating on the event id.
 *
 * Row-level security means the app role only sees one tenant's outbox at a time, so for
 * now the relay works through the tenants this process has written events for. A
 * cross-tenant relay role is proposed in docs/proposals/outbox-relay.sql.
 */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelay.name);
  private readonly dirty = new Map<string, number>();
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<unknown> | undefined;

  constructor(
    private readonly db: DatabaseService,
    @Inject(EVENT_PUBLISHER) private readonly publisher: EventPublisher,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get running(): boolean {
    return this.timer !== undefined;
  }

  onApplicationBootstrap(): void {
    if (!this.env.OUTBOX_RELAY_ENABLED) return;
    this.timer = setInterval(() => {
      if (this.inFlight) return;
      this.inFlight = this.runOnce()
        .catch((err: unknown) => this.logger.error({ err }, 'Outbox relay run failed'))
        .finally(() => {
          this.inFlight = undefined;
        });
    }, this.env.OUTBOX_RELAY_INTERVAL_MS);
    this.timer.unref();
    this.logger.log(`Outbox relay started (every ${this.env.OUTBOX_RELAY_INTERVAL_MS} ms)`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.inFlight;
  }

  /** Called by OutboxService whenever a tenant writes an event. */
  markDirty(tenantId: string): void {
    this.dirty.set(tenantId, Date.now());
  }

  /** One pass over every tenant with recent events. */
  async runOnce(): Promise<RelayRunResult> {
    const started = Date.now();
    let published = 0;
    const failedTenants: string[] = [];
    for (const [tenantId, markedAt] of [...this.dirty]) {
      try {
        let batch: number;
        do {
          batch = await this.relayTenant(tenantId);
          published += batch;
        } while (batch === this.env.OUTBOX_RELAY_BATCH_SIZE);
        if (markedAt < started - DIRTY_GRACE_MS && this.dirty.get(tenantId) === markedAt) {
          this.dirty.delete(tenantId);
        }
      } catch (err) {
        failedTenants.push(tenantId);
        this.logger.warn({ err, tenantId }, 'Outbox relay failed for tenant; will retry');
      }
    }
    return { published, failedTenants };
  }

  /** Publishes one batch of a tenant's unpublished events. Returns how many were published. */
  async relayTenant(
    tenantId: string,
    batchSize = this.env.OUTBOX_RELAY_BATCH_SIZE,
  ): Promise<number> {
    return this.db.withTenant(tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(outboxEvents)
        .where(isNull(outboxEvents.publishedAt))
        .orderBy(asc(outboxEvents.seq))
        .limit(batchSize)
        .for('update', { skipLocked: true });
      if (rows.length === 0) return 0;

      for (const row of rows) {
        const message: OutboxMessage = {
          id: row.id,
          tenantId: row.tenantId,
          seq: row.seq,
          topic: row.topic,
          aggregateType: row.aggregateType,
          aggregateId: row.aggregateId,
          payload: row.payload,
          createdAt: row.createdAt,
        };
        await this.publisher.publish(message);
      }
      await tx
        .update(outboxEvents)
        .set({ publishedAt: new Date() })
        .where(
          and(
            inArray(
              outboxEvents.id,
              rows.map((r) => r.id),
            ),
            isNull(outboxEvents.publishedAt),
          ),
        );
      return rows.length;
    });
  }
}
