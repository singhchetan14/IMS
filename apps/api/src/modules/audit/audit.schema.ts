import { bigint, index, jsonb, pgSchema, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, tenantId } from '../../db/columns';

export const audit = pgSchema('audit');

/**
 * Tamper-evident audit log. Each tenant's events form a hash chain: every row stores the
 * hash of the previous row, so editing or deleting any row breaks verification.
 * A trigger rejects UPDATE and DELETE.
 */
export const auditEvents = audit.table(
  'events',
  {
    id: id(),
    tenantId: tenantId(),
    seq: bigint('seq', { mode: 'number' }).notNull(),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    requestId: text('request_id'),
    prevHash: text('prev_hash').notNull(),
    hash: text('hash').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('events_tenant_seq_key').on(t.tenantId, t.seq),
    index('events_entity_idx').on(t.tenantId, t.entityType, t.entityId),
  ],
);
