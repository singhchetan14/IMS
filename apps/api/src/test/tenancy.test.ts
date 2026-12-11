import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createShoe, move, signUpShop, startApp, withAppRole, type Shop } from './harness';

/**
 * Cross-tenant tests (OWASP API1 / BOLA). Required to pass on every build: one shop must never
 * read or change another shop's data, through the API or directly in the database.
 */
describe('tenant isolation', () => {
  let app: INestApplication;
  let a: Shop;
  let b: Shop;
  let shoeA: Awaited<ReturnType<typeof createShoe>>;

  beforeAll(async () => {
    app = await startApp();
    a = await signUpShop(app, 'Shop A');
    b = await signUpShop(app, 'Shop B');
    shoeA = await createShoe(a);
    await move(a, { variantId: shoeA.variants[0]!.id, quantity: 5, reason: 'receipt' }).expect(201);
  });
  afterAll(async () => {
    await app.close();
  });

  it("does not list another shop's products, locations, stock or audit events", async () => {
    expect((await b.agent.get('/v1/catalog/styles').expect(200)).body.items).toHaveLength(0);
    const locs = (await b.agent.get('/v1/inventory/locations').expect(200)).body.items;
    expect(locs.map((l: { id: string }) => l.id)).toEqual([b.locationId]);
    expect((await b.agent.get('/v1/inventory/balances').expect(200)).body.items).toHaveLength(0);
    expect((await b.agent.get('/v1/inventory/movements').expect(200)).body.items).toHaveLength(0);
    const audit = (await b.agent.get('/v1/audit/events').expect(200)).body.items;
    expect(audit.every((e: { tenantId: string }) => e.tenantId === b.user.tenantId)).toBe(true);
  });

  it("returns 404 for another shop's style by id", async () => {
    await b.agent.get(`/v1/catalog/styles/${shoeA.id}`).expect(404);
  });

  it("cannot move stock of another shop's item or into another shop's location", async () => {
    const variantId = shoeA.variants[0]!.id;
    await move(b, { variantId, quantity: 1, reason: 'receipt' }).expect(404);
    await move(b, { variantId, locationId: a.locationId, quantity: 1, reason: 'receipt' }).expect(
      404,
    );
    await move(b, { variantId, locationId: a.locationId, quantity: -1, reason: 'sale' }).expect(
      404,
    );
  });

  it('ignores a tenantId smuggled into the request body', async () => {
    const res = await move(b, {
      variantId: shoeA.variants[0]!.id,
      quantity: 1,
      reason: 'receipt',
      ...({ tenantId: a.user.tenantId } as object),
    } as never);
    expect(res.status).toBe(400);
  });

  it('shows nothing to the app database role without a tenant context', async () => {
    await withAppRole(async (c) => {
      for (const table of [
        'catalog.styles',
        'catalog.variants',
        'inventory.stock_movements',
        'identity.users',
        'audit.events',
      ]) {
        const { rows } = await c.query(`select count(*)::int as n from ${table}`);
        expect(rows[0].n, table).toBe(0);
      }
    });
  });

  it('blocks the app database role from writing rows for another tenant', async () => {
    await withAppRole(async (c) => {
      await c.query('begin');
      await c.query(`select set_config('app.tenant_id', $1, true)`, [b.user.tenantId]);
      await expect(
        c.query(
          `insert into inventory.locations (id, tenant_id, code, name, type) values (gen_random_uuid(), $1, 'X', 'X', 'store')`,
          [a.user.tenantId],
        ),
      ).rejects.toThrow(/row-level security/);
      await c.query('rollback');
    });
  });
});
