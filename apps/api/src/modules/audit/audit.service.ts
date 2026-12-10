import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { asc, desc, eq, sql } from 'drizzle-orm';
import type { RequestMeta } from '../../common/auth-context';
import { DatabaseService, type Tx } from '../../db/database.service';
import { auditEvents } from './audit.schema';

export const GENESIS_HASH = '0'.repeat(64);

export interface AuditEntry {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  meta?: RequestMeta;
}

export interface AuditVerification {
  valid: boolean;
  checked: number;
  brokenAtSeq?: number;
}

/**
 * Writes the tamper-evident audit log. Call `record` inside the same transaction as the change
 * it describes, so a change is never saved without its audit event (and vice versa).
 */
@Injectable()
export class AuditService {
  constructor(private readonly db: DatabaseService) {}

  async record(tx: Tx, tenantId: string, entry: AuditEntry): Promise<void> {
    // One writer per tenant chain at a time; the lock is released at commit.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${'audit:' + tenantId}, 0))`,
    );
    const [last] = await tx
      .select({ seq: auditEvents.seq, hash: auditEvents.hash })
      .from(auditEvents)
      .orderBy(desc(auditEvents.seq))
      .limit(1);

    const seq = (last?.seq ?? 0) + 1;
    const prevHash = last?.hash ?? GENESIS_HASH;
    const createdAt = new Date();
    const row = {
      tenantId,
      seq,
      actorId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      before: (entry.before ?? null) as unknown,
      after: (entry.after ?? null) as unknown,
      ip: entry.meta?.ip ?? null,
      userAgent: entry.meta?.userAgent ?? null,
      requestId: entry.meta?.requestId ?? null,
      createdAt,
    };
    await tx.insert(auditEvents).values({ ...row, prevHash, hash: hashEvent(prevHash, row) });
  }

  async list(tenantId: string, opts: { limit: number; afterSeq?: number }) {
    return this.db.withTenant(tenantId, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(opts.afterSeq ? sql`${auditEvents.seq} > ${opts.afterSeq}` : undefined)
        .orderBy(asc(auditEvents.seq))
        .limit(opts.limit),
    );
  }

  /** Recomputes the whole chain for a tenant. Any edited, removed or re-ordered row fails. */
  async verify(tenantId: string): Promise<AuditVerification> {
    return this.db.withTenant(
      tenantId,
      async (tx) => {
        const rows = await tx
          .select()
          .from(auditEvents)
          .where(eq(auditEvents.tenantId, tenantId))
          .orderBy(asc(auditEvents.seq));
        let prevHash = GENESIS_HASH;
        let expectedSeq = 1;
        for (const r of rows) {
          const recomputed = hashEvent(prevHash, r);
          if (r.seq !== expectedSeq || r.prevHash !== prevHash || r.hash !== recomputed) {
            return { valid: false, checked: expectedSeq - 1, brokenAtSeq: r.seq };
          }
          prevHash = r.hash;
          expectedSeq++;
        }
        return { valid: true, checked: rows.length };
      },
      { isolationLevel: 'repeatable read' },
    );
  }
}

interface HashableEvent {
  tenantId: string;
  seq: number;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  createdAt: Date;
}

export function hashEvent(prevHash: string, e: HashableEvent): string {
  const canonical = canonicalJson({
    tenantId: e.tenantId,
    seq: e.seq,
    actorId: e.actorId,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId,
    before: e.before ?? null,
    after: e.after ?? null,
    createdAt: e.createdAt.toISOString(),
  });
  return createHash('sha256').update(prevHash).update('\n').update(canonical).digest('hex');
}

/** JSON with sorted keys, so the same data always hashes the same after a jsonb round trip. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}
