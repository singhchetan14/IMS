import { createHmac, timingSafeEqual } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env';
import { DatabaseService } from '../../db/database.service';
import { auditEvents } from './audit.schema';

/** One signed checkpoint of a tenant's audit chain, written outside the database. */
export interface AuditAnchor {
  tenantId: string;
  seq: number;
  hash: string;
  /** When the anchor was written (ISO 8601). */
  at: string;
}

export interface AnchorRunResult {
  /** False when another API process held the anchoring lock, so nothing was written. */
  ran: boolean;
  written: number;
}

export interface TenantAnchors {
  anchors: AuditAnchor[];
  /** Lines for this tenant whose signature did not match: the anchor file was tampered with. */
  invalid: number;
  /** Anchors set aside by a restore from backup (`recordRestore`). */
  superseded: number;
}

/** Written after restoring the database: anchors after `from` (the backup's time) no longer apply. */
export interface RestoreMarker {
  type: 'restore';
  from: string;
  at: string;
}

interface HeadRow extends Record<string, unknown> {
  tenant_id: string;
  seq: string | number;
  hash: string;
}

const FILE_PREFIX = 'audit-anchors-';
const LINE = /^\{.*\}$/;

/**
 * Anchors each tenant's audit hash chain outside the database (ASVS V16.4, issue #29).
 *
 * The hash chain catches edits made through the application role, but someone with superuser
 * access to Postgres could rewrite a whole chain consistently. So, every
 * AUDIT_ANCHOR_INTERVAL_MS (and on demand), the latest `seq` and `hash` of every tenant are
 * appended to a daily JSON Lines file in AUDIT_ANCHOR_DIR, each line signed with an HMAC using
 * AUDIT_ANCHOR_KEY. Files are only ever appended to. Point the folder at write-once storage
 * (an S3 Object Lock bucket mounted with mountpoint-s3, a MinIO bucket with retention) or at
 * least at the backup volume, and keep the key out of the database host's reach where you can.
 *
 * `/v1/audit/verify` then checks every anchor against the chain: a rewritten chain no longer
 * has the anchored hash at the anchored seq, or is shorter than an anchor.
 *
 * Without AUDIT_ANCHOR_KEY or AUDIT_ANCHOR_DIR the feature is off and a warning is logged.
 */
@Injectable()
export class AuditAnchorService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AuditAnchorService.name);
  private timer: NodeJS.Timeout | undefined;
  private firstRun: NodeJS.Timeout | undefined;
  private inFlight: Promise<unknown> | undefined;

  constructor(
    private readonly db: DatabaseService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get enabled(): boolean {
    return Boolean(this.env.AUDIT_ANCHOR_KEY && this.env.AUDIT_ANCHOR_DIR);
  }

  get running(): boolean {
    return this.timer !== undefined;
  }

  onApplicationBootstrap(): void {
    if (!this.enabled) {
      if (this.env.NODE_ENV !== 'test' || this.env.AUDIT_ANCHOR_DIR || this.env.AUDIT_ANCHOR_KEY) {
        this.logger.warn(
          'Audit anchoring is off: set AUDIT_ANCHOR_DIR and AUDIT_ANCHOR_KEY so a rewritten ' +
            'audit log can be detected (docs/runbooks/rotate-secrets.md).',
        );
      }
      return;
    }
    this.timer = setInterval(() => this.tick(), this.env.AUDIT_ANCHOR_INTERVAL_MS);
    this.timer.unref();
    // Anchor once soon after start, so a fresh deployment does not wait a whole interval.
    this.firstRun = setTimeout(() => this.tick(), 5_000);
    this.firstRun.unref();
    this.logger.log(`Audit anchoring every ${this.env.AUDIT_ANCHOR_INTERVAL_MS} ms`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (this.firstRun) clearTimeout(this.firstRun);
    this.timer = undefined;
    this.firstRun = undefined;
    await this.inFlight;
  }

  private tick(): void {
    if (this.inFlight || !this.timer) return;
    this.inFlight = this.anchorNow()
      .catch((err: unknown) => this.logger.error({ err }, 'Audit anchoring failed'))
      .finally(() => {
        this.inFlight = undefined;
      });
  }

  /**
   * Writes an anchor for every tenant whose chain head moved since its last anchor.
   * Takes an advisory lock so only one API process anchors at a time (the file is appended
   * while it is held), then reads every tenant's head through audit.chain_heads(), a SECURITY
   * DEFINER function that returns only seq and hash (migration 0013).
   */
  async anchorNow(): Promise<AnchorRunResult> {
    const key = this.env.AUDIT_ANCHOR_KEY;
    const dir = this.env.AUDIT_ANCHOR_DIR;
    if (!key || !dir) return { ran: false, written: 0 };
    await mkdir(dir, { recursive: true, mode: 0o750 });
    return this.db.withoutTenant(async (tx) => {
      const lock = await tx.execute<{ locked: boolean }>(
        sql`select pg_try_advisory_xact_lock(hashtextextended('ims:audit-anchor', 0)) as locked`,
      );
      if (!lock.rows[0]?.locked) return { ran: false, written: 0 };
      const latest = await this.latestAnchors();
      const heads = await tx.execute<HeadRow>(sql`select * from audit.chain_heads()`);
      const at = new Date().toISOString();
      const lines: string[] = [];
      for (const h of heads.rows) {
        const seq = Number(h.seq);
        const prev = latest.get(h.tenant_id);
        if (prev && prev.seq === seq && prev.hash === h.hash) continue;
        if (prev && !(seq > prev.seq && (await this.hashAt(h.tenant_id, prev.seq)) === prev.hash)) {
          // The chain was cut short or rewritten since the last anchor. Never anchor that
          // state; /v1/audit/verify reports it against the earlier anchor.
          this.logger.error(
            `Audit chain of tenant ${h.tenant_id} no longer matches its anchor at seq ${prev.seq}`,
          );
          continue;
        }
        lines.push(this.signLine({ tenantId: h.tenant_id, seq, hash: h.hash, at }, key));
      }
      if (lines.length > 0) {
        await appendFile(join(dir, `${FILE_PREFIX}${at.slice(0, 10)}.jsonl`), lines.join(''), {
          mode: 0o640,
        });
      }
      return { ran: true, written: lines.length };
    });
  }

  private async hashAt(tenantId: string, seq: number): Promise<string | undefined> {
    const [row] = await this.db.withTenant(tenantId, (tx) =>
      tx
        .select({ hash: auditEvents.hash })
        .from(auditEvents)
        .where(and(eq(auditEvents.tenantId, tenantId), eq(auditEvents.seq, seq))),
    );
    return row?.hash;
  }

  /**
   * Records that the database was restored from a backup taken at `restoredFrom`. Anchors
   * written between that moment and now describe events the restore removed; from now on they
   * are reported as superseded instead of failing verification, and anchoring resumes.
   */
  async recordRestore(restoredFrom: Date): Promise<RestoreMarker> {
    const key = this.env.AUDIT_ANCHOR_KEY;
    const dir = this.env.AUDIT_ANCHOR_DIR;
    if (!key || !dir) throw new Error('Audit anchoring is off');
    const at = new Date().toISOString();
    const marker: RestoreMarker = { type: 'restore', from: restoredFrom.toISOString(), at };
    if (marker.from >= at) throw new Error('The backup time must be in the past');
    await mkdir(dir, { recursive: true, mode: 0o750 });
    await appendFile(
      join(dir, `${FILE_PREFIX}${at.slice(0, 10)}.jsonl`),
      `${JSON.stringify({ ...marker, mac: restoreMac(marker, key) })}\n`,
      { mode: 0o640 },
    );
    return marker;
  }

  /** Every current anchor recorded for one tenant, oldest first. */
  async anchorsFor(tenantId: string): Promise<TenantAnchors> {
    const { anchors, invalid, superseded } = await this.load();
    return {
      anchors: anchors.filter((a) => a.tenantId === tenantId),
      invalid: invalid.get(tenantId) ?? 0,
      superseded: superseded.get(tenantId) ?? 0,
    };
  }

  private async latestAnchors(): Promise<Map<string, AuditAnchor>> {
    const latest = new Map<string, AuditAnchor>();
    for (const anchor of (await this.load()).anchors) {
      const prev = latest.get(anchor.tenantId);
      if (!prev || anchor.seq >= prev.seq) latest.set(anchor.tenantId, anchor);
    }
    return latest;
  }

  /** Reads every file; drops anchors that a later restore marker superseded. */
  private async load(): Promise<{
    anchors: AuditAnchor[];
    invalid: Map<string, number>;
    superseded: Map<string, number>;
  }> {
    const all: AuditAnchor[] = [];
    const restores: RestoreMarker[] = [];
    const invalid = new Map<string, number>();
    for await (const entry of this.readAll()) {
      if (entry.kind === 'restore') restores.push(entry.marker);
      else if (entry.anchor) all.push(entry.anchor);
      else invalid.set(entry.tenantId, (invalid.get(entry.tenantId) ?? 0) + 1);
    }
    const superseded = new Map<string, number>();
    const anchors = all.filter((a) => {
      const gone = restores.some((r) => a.at > r.from && a.at <= r.at);
      if (gone) superseded.set(a.tenantId, (superseded.get(a.tenantId) ?? 0) + 1);
      return !gone;
    });
    return { anchors, invalid, superseded };
  }

  private async *readAll(): AsyncGenerator<
    | { kind: 'anchor'; tenantId: string; anchor: AuditAnchor | null }
    | { kind: 'restore'; marker: RestoreMarker }
  > {
    const key = this.env.AUDIT_ANCHOR_KEY;
    const dir = this.env.AUDIT_ANCHOR_DIR;
    if (!key || !dir) return;
    let files: string[];
    try {
      files = (await readdir(dir)).filter((f) => f.startsWith(FILE_PREFIX) && f.endsWith('.jsonl'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    files.sort();
    for (const file of files) {
      const text = await readFile(join(dir, file), 'utf8');
      for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        const parsed = this.parseLine(line, [key, ...this.env.AUDIT_ANCHOR_PREVIOUS_KEYS]);
        if (parsed) yield parsed;
      }
    }
  }

  private signLine(anchor: AuditAnchor, key: string): string {
    return `${JSON.stringify({ ...anchor, mac: mac(anchor, key) })}\n`;
  }

  /**
   * Returns null for a line that is neither an anchor nor a validly signed restore marker;
   * `anchor: null` when an anchor's signature is wrong.
   */
  private parseLine(
    line: string,
    keys: string[],
  ):
    | { kind: 'anchor'; tenantId: string; anchor: AuditAnchor | null }
    | { kind: 'restore'; marker: RestoreMarker }
    | null {
    if (!LINE.test(line)) return null;
    let value: Record<string, unknown>;
    try {
      value = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return null;
    }
    if (value.type === 'restore') {
      const { from, at, mac: given } = value;
      if (typeof from !== 'string' || typeof at !== 'string' || typeof given !== 'string') {
        return null;
      }
      const marker: RestoreMarker = { type: 'restore', from, at };
      if (!keys.some((k) => sameHex(restoreMac(marker, k), given))) {
        this.logger.warn('Ignoring an audit restore marker with a wrong signature');
        return null;
      }
      return { kind: 'restore', marker };
    }
    const tenantId = typeof value.tenantId === 'string' ? value.tenantId : null;
    if (!tenantId) return null;
    const { seq, hash, at, mac: given } = value;
    if (
      typeof seq !== 'number' ||
      typeof hash !== 'string' ||
      typeof at !== 'string' ||
      typeof given !== 'string'
    ) {
      return { kind: 'anchor', tenantId, anchor: null };
    }
    const anchor: AuditAnchor = { tenantId, seq, hash, at };
    const ok = keys.some((k) => sameHex(mac(anchor, k), given));
    return { kind: 'anchor', tenantId, anchor: ok ? anchor : null };
  }
}

function sameHex(expectedHex: string, givenHex: string): boolean {
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = Buffer.from(givenHex, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function restoreMac(m: RestoreMarker, key: string): string {
  return createHmac('sha256', key)
    .update(`ims-audit-anchor-restore-v1\n${m.from}\n${m.at}`)
    .digest('hex');
}

function mac(a: AuditAnchor, key: string): string {
  return createHmac('sha256', key)
    .update(`ims-audit-anchor-v1\n${a.tenantId}\n${a.seq}\n${a.hash}\n${a.at}`)
    .digest('hex');
}
