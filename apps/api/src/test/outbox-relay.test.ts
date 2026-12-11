import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../config/env';
import { DatabaseService } from '../db/database.service';
import { OutboxRelay, type EventPublisher, type OutboxMessage } from '../modules/platform';
import {
  createShoe,
  move,
  signUpShop,
  startApp,
  withAdmin,
  withAppRole,
  type Shop,
} from './harness';

class CapturingPublisher implements EventPublisher {
  readonly received: OutboxMessage[] = [];
  failOnCall: number | null = null;
  delayMs = 0;
  private calls = 0;

  async publish(message: OutboxMessage): Promise<void> {
    this.calls += 1;
    if (this.failOnCall === this.calls) throw new Error('bus unavailable');
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    this.received.push(message);
  }

  forTenant(tenantId: string): OutboxMessage[] {
    return this.received.filter((m) => m.tenantId === tenantId);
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
  beforeEach(async () => {
    // Other test files leave events behind; drain them so each test starts empty.
    await new OutboxRelay(db, new CapturingPublisher(), env).runOnce(10_000);
  });
  afterAll(async () => {
    await app.close();
  });

  it('is off unless OUTBOX_RELAY_ENABLED is set', () => {
    expect(app.get(OutboxRelay).running).toBe(false);
  });

  it("publishes every tenant's events once, in seq order, and marks them published", async () => {
    const a = await shopWithEvents();
    const b = await shopWithEvents();
    const publisher = new CapturingPublisher();
    const relay = new OutboxRelay(db, publisher, env);

    const result = await relay.runOnce();
    expect(result).toEqual({ published: 8, failed: false });
    const seqs = publisher.received.map((m) => m.seq);
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
    for (const shop of [a, b]) {
      expect(publisher.forTenant(shop.user.tenantId).map((m) => m.topic)).toEqual([
        'catalog.style_created',
        'inventory.stock_changed',
        'inventory.stock_changed',
        'inventory.stock_changed',
      ]);
      expect(await unpublished(shop.user.tenantId)).toBe(0);
    }
    expect((await relay.runOnce()).published).toBe(0);
  });

  it('relays events written before a restart, with no memory of which tenants wrote them', async () => {
    const shop = await signUpShop(app);
    await withAdmin((c) =>
      c.query(
        `insert into platform.outbox_events (id, tenant_id, topic, aggregate_type, aggregate_id, payload)
         values (gen_random_uuid(), $1, 'test.before_restart', 'test', 'agg-1', '{"n": 1}'),
                (gen_random_uuid(), $1, 'test.before_restart', 'test', 'agg-1', '{"n": 2}')`,
        [shop.user.tenantId],
      ),
    );
    const publisher = new CapturingPublisher();
    // A brand-new relay instance, as after a process restart.
    await new OutboxRelay(db, publisher, env).runOnce();
    const mine = publisher
      .forTenant(shop.user.tenantId)
      .filter((m) => m.topic === 'test.before_restart');
    expect(mine.map((m) => (m.payload as { n: number }).n)).toEqual([1, 2]);
    expect(await unpublished(shop.user.tenantId)).toBe(0);
  });

  it('keeps events unpublished when the bus fails, and delivers them on the next run', async () => {
    const shop = await shopWithEvents();
    const publisher = new CapturingPublisher();
    publisher.failOnCall = 2;
    const relay = new OutboxRelay(db, publisher, env);

    const failed = await relay.runOnce();
    expect(failed).toEqual({ published: 0, failed: true });
    expect(await unpublished(shop.user.tenantId)).toBe(4);

    const retried = await relay.runOnce();
    expect(retried).toEqual({ published: 4, failed: false });
    expect(await unpublished(shop.user.tenantId)).toBe(0);
    // At least once: the first event reached the bus twice; ids let consumers de-duplicate.
    const ids = publisher.forTenant(shop.user.tenantId).map((m) => m.id);
    expect(ids.length).toBe(5);
    expect(new Set(ids).size).toBe(4);
  });

  it('lets only one relay publish at a time, so nothing is published twice or out of order', async () => {
    const shop = await shopWithEvents();
    const publisher = new CapturingPublisher();
    publisher.delayMs = 20;
    const a = new OutboxRelay(db, publisher, env);
    const b = new OutboxRelay(db, publisher, env);

    const [ra, rb] = await Promise.all([a.runOnce(), b.runOnce()]);
    expect(ra.published + rb.published).toBe(4);
    const mine = publisher.forTenant(shop.user.tenantId);
    expect(mine).toHaveLength(4);
    expect(new Set(mine.map((m) => m.id)).size).toBe(4);
    const seqs = mine.map((m) => m.seq);
    expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
  });

  it("gives the app role no direct access to other tenants' outbox rows", async () => {
    await shopWithEvents();
    await withAppRole(async (c) => {
      const { rows } = await c.query('select count(*)::int as n from platform.outbox_events');
      expect(rows[0].n).toBe(0);
      await expect(c.query('update platform.outbox_events set topic = topic')).rejects.toThrow(
        /permission denied/,
      );
    });
  });
});
