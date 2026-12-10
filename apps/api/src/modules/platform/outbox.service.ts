import { Injectable } from '@nestjs/common';
import type { Tx } from '../../db/database.service';
import { outboxEvents } from './platform.schema';

export interface DomainEvent {
  topic: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

/**
 * Transactional outbox writer. Events are stored in the caller's transaction; a relay
 * (attached service) publishes them to the event bus and marks them published.
 */
@Injectable()
export class OutboxService {
  async publish(tx: Tx, tenantId: string, event: DomainEvent): Promise<void> {
    await tx.insert(outboxEvents).values({ tenantId, ...event });
  }
}
