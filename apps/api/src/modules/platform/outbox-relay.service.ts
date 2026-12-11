import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env';
import { DatabaseService } from '../../db/database.service';
import { EVENT_PUBLISHER, type EventPublisher, type OutboxMessage } from './event-publisher';

export interface RelayRunResult {
  published: number;
  /** True when a batch failed to publish; it stays unpublished and is retried next run. */
  failed: boolean;
}

interface ClaimedRow extends Record<string, unknown> {
  id: string;
  tenant_id: string;
  seq: string | number;
  topic: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: unknown;
  created_at: Date | string;
}

/**
 * Publishes outbox events of every tenant to the event bus, at least once and in seq order.
 *
 * Each batch is claimed through platform.claim_outbox_batch (a SECURITY DEFINER function owned
 * by the NOLOGIN ims_relay role, see migration 0010), published in seq order, then marked with
 * platform.mark_outbox_published, all in one transaction. The claim takes an advisory lock, so
 * only one relay publishes at a time and order per aggregate is kept. If publishing fails the
 * transaction rolls back and the batch is retried next run; events already handed to the bus
 * may then be delivered twice, which consumers handle by de-duplicating on the event id.
 */
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelay.name);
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

  /** Publishes batches until the outbox is empty, another relay holds the lock, or a batch fails. */
  async runOnce(maxBatches = 50): Promise<RelayRunResult> {
    let published = 0;
    for (let i = 0; i < maxBatches; i++) {
      let batch: number;
      try {
        batch = await this.relayBatch();
      } catch (err) {
        this.logger.warn({ err }, 'Outbox relay batch failed; will retry');
        return { published, failed: true };
      }
      published += batch;
      if (batch < this.env.OUTBOX_RELAY_BATCH_SIZE) break;
    }
    return { published, failed: false };
  }

  /** Claims, publishes and marks one batch in one transaction. Returns how many were published. */
  async relayBatch(batchSize = this.env.OUTBOX_RELAY_BATCH_SIZE): Promise<number> {
    return this.db.withoutTenant(async (tx) => {
      const claimed = await tx.execute<ClaimedRow>(
        sql`select * from platform.claim_outbox_batch(${batchSize})`,
      );
      const rows = claimed.rows;
      if (rows.length === 0) return 0;
      for (const row of rows) {
        const message: OutboxMessage = {
          id: row.id,
          tenantId: row.tenant_id,
          seq: Number(row.seq),
          topic: row.topic,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          payload: row.payload,
          createdAt: new Date(row.created_at),
        };
        await this.publisher.publish(message);
      }
      // UUIDs come from the database, so a Postgres array literal is safe here.
      const ids = `{${rows.map((r) => r.id).join(',')}}`;
      await tx.execute(sql`select platform.mark_outbox_published(${ids}::uuid[])`);
      return rows.length;
    });
  }
}
