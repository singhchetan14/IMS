import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { asc, desc, eq, sql } from 'drizzle-orm';
import type { RequestMeta } from '../../common/auth-context';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditAnchorService } from './audit-anchor.service';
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

export interface AnchorCheck {
  /**
   * off: anchoring is not configured. none: no anchor written yet for this shop.
   * ok: every anchor matches the chain. mismatch: the chain no longer contains an anchored
   * hash (rewritten or cut short). invalid: an anchor's signature is wrong (file tampered).
   */
  status: 'off' | 'none' | 'ok' | 'mismatch' | 'invalid';
  checked: number;
  latestSeq?: number;
  latestAt?: string;
  mismatchAtSeq?: number;
  invalid?: number;
  /** Anchors set aside after a restore from backup (see docs/runbooks/restore.md). */
  superseded?: number;
}

export interface AuditVerification {
  valid: boolean;
  checked: number;
  brokenAtSeq?: number;
  anchors: AnchorCheck;
}

/**
 * Writes the tamper-evident audit log. Call `record` inside the same transaction as the change
 * it describes, so a change is never saved without its audit event (and vice versa).
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly db: DatabaseService,
    private readonly anchors: AuditAnchorService,
  ) {}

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

  /**
   * Recomputes the whole chain for a tenant. Any edited, removed or re-ordered row fails.
   * When anchoring is on, the chain must also still contain every anchored seq and hash, which
   * catches a chain rewritten consistently by someone with direct database access.
   */
  async verify(tenantId: string): Promise<AuditVerification> {
    const chain = await this.db.withTenant(
      tenantId,
      async (tx) => {
        const rows = await tx
          .select()
          .from(auditEvents)
          .where(eq(auditEvents.tenantId, tenantId))
          .orderBy(asc(auditEvents.seq));
        const hashes: string[] = [];
        let prevHash = GENESIS_HASH;
        let expectedSeq = 1;
        for (const r of rows) {
          const recomputed = hashEvent(prevHash, r);
          if (r.seq !== expectedSeq || r.prevHash !== prevHash || r.hash !== recomputed) {
            return { valid: false, checked: expectedSeq - 1, brokenAtSeq: r.seq, hashes };
          }
          hashes.push(r.hash);
          prevHash = r.hash;
          expectedSeq++;
        }
        return { valid: true, checked: rows.length, hashes };
      },
      { isolationLevel: 'repeatable read' },
    );
    const anchors = await this.checkAnchors(tenantId, chain.hashes);
    const anchorsHold = anchors.status !== 'mismatch' && anchors.status !== 'invalid';
    return {
      valid: chain.valid && anchorsHold,
      checked: chain.checked,
      ...(chain.brokenAtSeq !== undefined ? { brokenAtSeq: chain.brokenAtSeq } : {}),
      anchors,
    };
  }

  /** `hashes[i]` is the hash of seq i + 1, as far as the chain verified. */
  private async checkAnchors(tenantId: string, hashes: string[]): Promise<AnchorCheck> {
    if (!this.anchors.enabled) return { status: 'off', checked: 0 };
    const { anchors, invalid, superseded } = await this.anchors.anchorsFor(tenantId);
    const extra = superseded > 0 ? { superseded } : {};
    if (invalid > 0) return { status: 'invalid', checked: anchors.length, invalid, ...extra };
    if (anchors.length === 0) return { status: 'none', checked: 0, ...extra };
    let latest = anchors[0]!;
    for (const a of anchors) {
      if (a.seq > latest.seq) latest = a;
      if (hashes[a.seq - 1] !== a.hash) {
        return { status: 'mismatch', checked: anchors.length, mismatchAtSeq: a.seq, ...extra };
      }
    }
    return {
      status: 'ok',
      checked: anchors.length,
      latestSeq: latest.seq,
      latestAt: latest.at,
      ...extra,
    };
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
