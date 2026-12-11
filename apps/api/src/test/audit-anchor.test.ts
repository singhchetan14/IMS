import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditAnchorService } from '../modules/audit';
import { hashEvent, GENESIS_HASH } from '../modules/audit/audit.service';
import { createShoe, move, signUpShop, startApp, withAdmin, type Shop } from './harness';

/**
 * Rewrites a tenant's whole chain the way an attacker with superuser access could: change one
 * event, then recompute every hash after it, so the chain on its own still verifies.
 */
async function rewriteChain(tenantId: string, seq: number, after: unknown): Promise<void> {
  await withAdmin(async (c) => {
    await c.query('alter table audit.events disable trigger audit_events_append_only');
    try {
      await c.query('update audit.events set after = $3 where tenant_id = $1 and seq = $2', [
        tenantId,
        seq,
        JSON.stringify(after),
      ]);
      const { rows } = await c.query(
        'select * from audit.events where tenant_id = $1 order by seq',
        [tenantId],
      );
      let prev = GENESIS_HASH;
      for (const r of rows) {
        const hash = hashEvent(prev, {
          tenantId: r.tenant_id,
          seq: Number(r.seq),
          actorId: r.actor_id,
          action: r.action,
          entityType: r.entity_type,
          entityId: r.entity_id,
          before: r.before,
          after: r.after,
          createdAt: r.created_at,
        });
        await c.query('update audit.events set prev_hash = $2, hash = $3 where id = $1', [
          r.id,
          prev,
          hash,
        ]);
        prev = hash;
      }
    } finally {
      await c.query('alter table audit.events enable trigger audit_events_append_only');
    }
  });
}

/** Signs an existing shop's owner in again on another app instance (after a restart). */
async function signInAgain(app: INestApplication, shop: Shop): Promise<Shop> {
  const agent = request.agent(app.getHttpServer());
  await agent
    .post('/v1/auth/login')
    .set('X-Requested-With', 'ims')
    .send({ tenantSlug: shop.slug, email: 'owner@example.com', password: shop.password })
    .expect(200);
  return { ...shop, agent };
}

describe('audit anchoring (SEC-15)', () => {
  let dir: string;
  const key = randomBytes(32).toString('hex');
  // One signing secret for both app instances, so sessions survive the simulated restart.
  const env = { AUDIT_ANCHOR_KEY: key, JWT_SECRET: randomBytes(32).toString('hex') };
  let app: INestApplication;
  let shop: Shop;
  let other: Shop;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ims-anchors-'));
    app = await startApp({ ...env, AUDIT_ANCHOR_DIR: dir });
    shop = await signUpShop(app);
    other = await signUpShop(app, 'Other Shop');
    const shoe = await createShoe(shop);
    await move(shop, { variantId: shoe.variants[0]!.id, quantity: 3, reason: 'receipt' }).expect(
      201,
    );
  });
  afterAll(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('reports "none" before the first anchor and "ok" after it', async () => {
    const before = await shop.agent.get('/v1/audit/verify').expect(200);
    expect(before.body).toMatchObject({ valid: true, anchors: { status: 'none' } });

    const run = await app.get(AuditAnchorService).anchorNow();
    expect(run.ran).toBe(true);
    expect(run.written).toBeGreaterThanOrEqual(2);
    const after = await shop.agent.get('/v1/audit/verify').expect(200);
    expect(after.body).toMatchObject({
      valid: true,
      checked: 4,
      anchors: { status: 'ok', checked: 1, latestSeq: 4 },
    });
  });

  it('writes signed JSON lines and only for chains that moved', async () => {
    const again = await app.get(AuditAnchorService).anchorNow();
    expect(again).toEqual({ ran: true, written: 0 });
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^audit-anchors-\d{4}-\d{2}-\d{2}\.jsonl$/);
    const lines = (await readFile(join(dir, files[0]!), 'utf8')).trim().split('\n');
    const mine = lines.map((l) => JSON.parse(l)).find((a) => a.tenantId === shop.user.tenantId);
    expect(mine).toMatchObject({ seq: 4, hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(mine.mac).toMatch(/^[0-9a-f]{64}$/);
  });

  it('only one process anchors at a time', async () => {
    const svc = app.get(AuditAnchorService);
    const results = await Promise.all([svc.anchorNow(), svc.anchorNow(), svc.anchorNow()]);
    // Each run either got the lock or stepped aside; none failed.
    expect(results.every((r) => r.written === 0)).toBe(true);
  });

  it('detects a chain rewritten consistently by a database superuser', async () => {
    await rewriteChain(shop.user.tenantId, 4, { onHand: 999 });
    const res = await shop.agent.get('/v1/audit/verify').expect(200);
    // The chain on its own still checks out; only the anchor catches the rewrite.
    expect(res.body).toMatchObject({
      valid: false,
      checked: 4,
      anchors: { status: 'mismatch', mismatchAtSeq: 4 },
    });
    expect(res.body.brokenAtSeq).toBeUndefined();
    // Other shops are unaffected.
    const theirs = await other.agent.get('/v1/audit/verify').expect(200);
    expect(theirs.body).toMatchObject({ valid: true, anchors: { status: 'ok' } });
  });

  it('keeps anchors across a restart', async () => {
    await app.close();
    app = await startApp({ ...env, AUDIT_ANCHOR_DIR: dir });
    shop = await signInAgain(app, shop);
    other = await signInAgain(app, other);
    const svc = app.get(AuditAnchorService);
    const anchors = await svc.anchorsFor(shop.user.tenantId);
    expect(anchors.anchors.map((a) => a.seq)).toEqual([4]);
    // Re-sign in through the new app instance and verify again.
    const fresh = await signUpShop(app, 'After Restart');
    await svc.anchorNow();
    const res = await fresh.agent.get('/v1/audit/verify').expect(200);
    expect(res.body).toMatchObject({ valid: true, anchors: { status: 'ok' } });
    // The rewritten chain is never anchored, so it cannot be laundered by a later run.
    expect((await svc.anchorsFor(shop.user.tenantId)).anchors).toHaveLength(1);
    const still = await shop.agent.get('/v1/audit/verify').expect(200);
    expect(still.body).toMatchObject({ valid: false, anchors: { status: 'mismatch' } });
  });

  it('rejects anchors whose signature does not match (anchor file tampered with)', async () => {
    const svc = app.get(AuditAnchorService);
    const forged = {
      tenantId: other.user.tenantId,
      seq: 1,
      hash: 'f'.repeat(64),
      at: new Date().toISOString(),
      mac: '0'.repeat(64),
    };
    await writeFile(join(dir, 'audit-anchors-2000-01-01.jsonl'), `${JSON.stringify(forged)}\n`);
    const anchors = await svc.anchorsFor(other.user.tenantId);
    expect(anchors.invalid).toBe(1);
    const res = await other.agent.get('/v1/audit/verify');
    expect(res.body).toMatchObject({ valid: false, anchors: { status: 'invalid', invalid: 1 } });
  });

  it('is off, with a warning, when the key is missing', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    const offApp = await startApp({ AUDIT_ANCHOR_DIR: dir });
    try {
      const svc = offApp.get(AuditAnchorService);
      expect(svc.enabled).toBe(false);
      expect(svc.running).toBe(false);
      expect(warn.mock.calls.some(([m]) => String(m).includes('Audit anchoring is off'))).toBe(
        true,
      );
      expect(await svc.anchorNow()).toEqual({ ran: false, written: 0 });
      const s = await signUpShop(offApp, 'No Anchors');
      const res = await s.agent.get('/v1/audit/verify').expect(200);
      expect(res.body).toMatchObject({ valid: true, anchors: { status: 'off' } });
    } finally {
      warn.mockRestore();
      await offApp.close();
    }
  });

  it('sets aside anchors newer than a restored backup, then resumes anchoring', async () => {
    const svc = app.get(AuditAnchorService);
    const r = await signUpShop(app, 'Restored Shop');
    await svc.anchorNow();
    const backupTime = new Date();
    await new Promise((done) => setTimeout(done, 20));
    const shoe = await createShoe(r, 'RST1');
    await svc.anchorNow();
    const before = (await svc.anchorsFor(r.user.tenantId)).anchors;
    expect(before).toHaveLength(2);

    // "Restore" the backup: the events after it are gone.
    const keep = before[0]!.seq;
    await withAdmin(async (c) => {
      await c.query('alter table audit.events disable trigger audit_events_append_only');
      await c.query('delete from audit.events where tenant_id = $1 and seq > $2', [
        r.user.tenantId,
        keep,
      ]);
      await c.query('alter table audit.events enable trigger audit_events_append_only');
    });
    expect(shoe.id).toBeTruthy();
    const lost = await r.agent.get('/v1/audit/verify').expect(200);
    expect(lost.body).toMatchObject({ valid: false, anchors: { status: 'mismatch' } });

    await svc.recordRestore(backupTime);
    const res = await r.agent.get('/v1/audit/verify').expect(200);
    expect(res.body).toMatchObject({
      valid: true,
      anchors: { status: 'ok', latestSeq: keep },
    });
    expect(res.body.anchors.superseded).toBeGreaterThanOrEqual(1);

    // New activity is anchored again.
    await createShoe(r, 'RST2');
    expect((await svc.anchorNow()).written).toBeGreaterThanOrEqual(1);
    const after = await r.agent.get('/v1/audit/verify').expect(200);
    expect(after.body).toMatchObject({ valid: true, anchors: { status: 'ok' } });
    expect(after.body.anchors.latestSeq).toBeGreaterThan(keep);
  });

  it('keeps verifying old anchors after the anchor key is rotated', async () => {
    const newKey = randomBytes(32).toString('hex');
    const rotated = await startApp({
      ...env,
      AUDIT_ANCHOR_DIR: dir,
      AUDIT_ANCHOR_KEY: newKey,
      AUDIT_ANCHOR_PREVIOUS_KEYS: key,
    });
    try {
      const o = await signInAgain(rotated, other);
      const before = (await rotated.get(AuditAnchorService).anchorsFor(o.user.tenantId)).anchors;
      expect(before.length).toBeGreaterThanOrEqual(1);
      // Without the previous key, the same anchors would count as tampered.
      const forgot = await startApp({ ...env, AUDIT_ANCHOR_DIR: dir, AUDIT_ANCHOR_KEY: newKey });
      try {
        const res = await forgot.get(AuditAnchorService).anchorsFor(o.user.tenantId);
        expect(res.invalid).toBeGreaterThanOrEqual(before.length);
      } finally {
        await forgot.close();
      }
    } finally {
      await rotated.close();
    }
  });
});
