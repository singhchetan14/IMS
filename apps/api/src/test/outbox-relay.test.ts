import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../config/env';
import { DatabaseService } from '../db/database.service';
import { OutboxRelay, type EventPublisher, type OutboxMessage } from '../modules/platform';
import { createShoe, move, signUpShop, startApp, withAdmin, type Shop } from './harness';

class CapturingPublisher implements EventPublisher {
  readonly received: OutboxMessage[] = [];
  failOnCall: number | null = null;
  private calls = 0;

  async publish(message: OutboxMessage): Promise<void> {
    this.calls += 1;
    if (this.failOnCall === this.calls) throw new Error('bus unavailable');
    this.received.push(message);
  }
}

const env = loadEnv({
  DATABASE_URL: 'postgres://unused@localhost/unused',
  JWT_SECRET: 'x'.repeat(32),
  OUTBOX_RELAY_BATCH_SIZE: '3',
});

async function unpublished(tenantId: string): Promise<number> {
  return withAdmin(async (c) => {
    const { rows } = await c.query(
      'select count(*)::int as n from platform.outbox_events where tenant_id = $1 and published_at is null',
      [tenantId],
    );
    return rows[0].n as number;
  });
}

describe('outbox relay', () => {
  let app: INestApplication;
  let db: DatabaseService;

  async function shopWithEvents(): Promise<Shop> {
    const shop = await signUpShop(app);
    const shoe = await createShoe(shop);
    for (const v of shoe.variants) {
      await move(shop, { variantId: v.id, quantity: 2, reason: 'receipt' }).expect(201);
    }
    // 1 style_created + 3 stock_changed events.
    return shop;
  }

  beforeAll(async () => {
    app = await startApp();
    db = app.get(DatabaseService);
  });
  afterAll(async () => {
    await app.close();
  });

  it('is off unless OUTBOX_RELAY_ENABLED is set', () => {
    expect(app.get(OutboxRelay).running).toBe(false);
  });

  it('publishes every event once, in seq order, and marks them published', async () => {
    const shop = await shopWithEvents();
    const publisher = new CapturingPublisher();
    const relay = new OutboxRelay(db, publisher, env);
    relay.markDirty(shop.user.tenantId);

    const result = await relay.runOnce();
    expect(result).toEqual({ published: 4, failedTenants: [] });
    const seqs = publisher.received.map((m) => m.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(publisher.received.map((m) => m.topic)).toEqual([
      'catalog.style_created',
      'inventory.stock_changed',
      'inventory.stock_changed',
      'inventory.stock_changed',
    ]);
    expect(publisher.received.every((m) => m.tenantId === shop.user.tenantId)).toBe(true);
    expect(await unpublished(shop.user.tenantId)).toBe(0);

    expect((await relay.runOnce()).published).toBe(0);
  });

  it('keeps events unpublished when the bus fails, and delivers them on the next run', async () => {
    const shop = await shopWithEvents();
    const publisher = new CapturingPublisher();
    publisher.failOnCall = 2;
    const relay = new OutboxRelay(db, publisher, env);
    relay.markDirty(shop.user.tenantId);

    const failed = await relay.runOnce();
    expect(failed.failedTenants).toEqual([shop.user.tenantId]);
    expect(await unpublished(shop.user.tenantId)).toBe(4);

    const retried = await relay.runOnce();
    expect(retried).toEqual({ published: 4, failedTenants: [] });
    expect(await unpublished(shop.user.tenantId)).toBe(0);
    // At least once: the first event reached the bus twice; ids let consumers de-duplicate.
    const ids = publisher.received.map((m) => m.id);
    expect(ids.length).toBe(5);
    expect(new Set(ids).size).toBe(4);
  });

  it('never hands the same event to two relays running at the same time', async () => {
    const shop = await shopWithEvents();
    const publisher = new CapturingPublisher();
    const a = new OutboxRelay(db, publisher, env);
    const b = new OutboxRelay(db, publisher, env);
    a.markDirty(shop.user.tenantId);
    b.markDirty(shop.user.tenantId);

    const [ra, rb] = await Promise.all([a.runOnce(), b.runOnce()]);
    expect(ra.published + rb.published).toBe(4);
    expect(new Set(publisher.received.map((m) => m.id)).size).toBe(4);
    expect(publisher.received).toHaveLength(4);
  });

  it('is told about tenants as they write events', async () => {
    const shop = await shopWithEvents();
    const relay = app.get(OutboxRelay);
    // The app's own relay instance was marked by OutboxService while writing.
    const result = await relay.runOnce();
    expect(result.published).toBeGreaterThanOrEqual(4);
    expect(await unpublished(shop.user.tenantId)).toBe(0);
  });
});
