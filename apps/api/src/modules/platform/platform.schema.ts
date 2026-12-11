import { bigint, index, jsonb, pgSchema, text, timestamp } from 'drizzle-orm/pg-core';
import { createdAt, id, tenantId } from '../../db/columns';

export const platform = pgSchema('platform');

/**
 * Transactional outbox. Domain events are written in the same transaction as the change,
 * then a relay publishes them to the event bus, so no event is lost when a step fails.
 */
export const outboxEvents = platform.table(
  'outbox_events',
  {
    id: id(),
    tenantId: tenantId(),
    seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
    topic: text('topic').notNull(),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: text('aggregate_id').notNull(),
    payload: jsonb('payload').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
  },
  (t) => [index('outbox_unpublished_idx').on(t.seq)],
);
