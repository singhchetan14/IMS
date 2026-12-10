import type { INestApplication } from '@nestjs/common';
import { ModulesContainer, Reflector } from '@nestjs/core';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IS_PUBLIC, REQUIRED_PERMISSIONS } from '../common/auth-context';
import { createShoe, move, post, signUpShop, startApp, withAdmin, type Shop } from './harness';

/** Schemas that hold application data. Every table in them must be tenant-isolated. */
const APP_SCHEMAS = [
  'identity',
  'catalog',
  'inventory',
  'audit',
  'platform',
  'purchasing',
  'sales',
  'counts',
  'transfers',
  'replenishment',
];

/**
 * Routes that need a session but deliberately carry no @RequirePermissions:
 * - /v1/auth/me: any signed-in user may read their own profile.
 * - POST /v1/inventory/movements: the permission depends on the movement reason and is
 *   checked in the handler (REASON_PERMISSION).
 */
// Self-service routes: every signed-in user may manage their own password and two-factor.
const PERMISSION_EXEMPT = new Set([
  'GET /v1/auth/me',
  'POST /v1/auth/password',
  'POST /v1/auth/mfa/totp/setup',
  'POST /v1/auth/mfa/totp/confirm',
  'POST /v1/auth/mfa/disable',
  'POST /v1/inventory/movements',
]);

/**
 * Known single-column foreign keys between tenant tables, accepted until the next migration
 * (finding SEC-12 in docs/security/asvs-review-2026-12.md). The referencing id is set by the
 * server inside the same tenant transaction, never taken from the client.
 */
const FK_EXEMPT = new Set(['stock_count_lines_movement_fk']);

describe('security invariants (database)', () => {
  it('forces row-level security with a tenant_isolation policy on every application table', async () => {
    const { rows } = await withAdmin((c) =>
      c.query<{ table: string; rls: boolean; forced: boolean; policy: boolean }>(
        `select n.nspname || '.' || c.relname as table, c.relrowsecurity as rls,
                c.relforcerowsecurity as forced,
                exists (select 1 from pg_policy p where p.polrelid = c.oid and p.polname = 'tenant_isolation') as policy
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where c.relkind in ('r', 'p') and n.nspname = any($1)
          order by 1`,
        [APP_SCHEMAS],
      ),
    );
    expect(rows.length).toBeGreaterThan(20);
    const unsafe = rows.filter((r) => !r.rls || !r.forced || !r.policy).map((r) => r.table);
    expect(unsafe, 'tables without forced RLS + tenant_isolation').toEqual([]);
  });

  it('gives the application role no DELETE or TRUNCATE on any table', async () => {
    const { rows } = await withAdmin((c) =>
      c.query<{ t: string; p: string }>(
        `select table_schema || '.' || table_name as t, privilege_type as p
           from information_schema.role_table_grants
          where grantee = 'ims_app' and privilege_type in ('DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')`,
      ),
    );
    expect(rows).toEqual([]);
  });

  it('keeps the ledger, audit log and receipts insert-only for the application role', async () => {
    const { rows } = await withAdmin((c) =>
      c.query<{ t: string; col: string }>(
        `select table_schema || '.' || table_name as t, column_name as col
           from information_schema.column_privileges
          where grantee = 'ims_app' and privilege_type = 'UPDATE'
            and table_schema || '.' || table_name in (
              'inventory.stock_movements', 'audit.events', 'platform.outbox_events',
              'purchasing.receipts', 'purchasing.receipt_lines', 'sales.order_lines',
              'sales.payments', 'sales.returns', 'sales.return_lines')`,
      ),
    );
    // The relay may only mark outbox rows published (through its own role, not ims_app).
    expect(
      rows.filter((r) => !(r.t === 'platform.outbox_events' && r.col === 'published_at')),
    ).toEqual([]);
  });

  it('pins search_path on every SECURITY DEFINER function', async () => {
    const { rows } = await withAdmin((c) =>
      c.query<{ fn: string; config: string[] | null }>(
        `select n.nspname || '.' || p.proname as fn, p.proconfig as config
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where p.prosecdef and n.nspname = any($1)`,
        [APP_SCHEMAS],
      ),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.config ?? [], r.fn).toContain('search_path=""');
    }
  });

  it('never lets the application role bypass RLS or own tables', async () => {
    const role = await withAdmin((c) =>
      c.query(`select rolsuper, rolbypassrls from pg_roles where rolname = 'ims_app'`),
    );
    expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    const owned = await withAdmin((c) =>
      c.query(
        `select c.relname from pg_class c where pg_get_userbyid(c.relowner) = 'ims_app' and c.relkind in ('r','p')`,
      ),
    );
    expect(owned.rows).toEqual([]);
  });

  it('references rows only within the same tenant (composite foreign keys)', async () => {
    // Every foreign key between two tenant-owned tables must include tenant_id, or be
    // shadowed by another key on the same columns that does.
    const { rows } = await withAdmin((c) =>
      c.query<{ name: string; from: string; to: string; cols: string[]; covered: boolean }>(
        `with fk as (
           select con.conname, con.conrelid, con.confrelid,
                  array(select a.attname::text from unnest(con.conkey) k
                        join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k) as cols
             from pg_constraint con
             join pg_namespace n on n.oid = (select relnamespace from pg_class where oid = con.conrelid)
            where con.contype = 'f' and n.nspname = any($1)
         ), tenant_tables as (
           select attrelid from pg_attribute where attname = 'tenant_id' and not attisdropped
         )
         select fk.conname as name, fk.conrelid::regclass::text as from, fk.confrelid::regclass::text as to,
                fk.cols,
                ('tenant_id' = any(fk.cols)) or exists (
                  select 1 from fk f2
                   where f2.conrelid = fk.conrelid and f2.confrelid = fk.confrelid
                     and 'tenant_id' = any(f2.cols) and f2.cols @> fk.cols
                ) as covered
           from fk
          where fk.conrelid in (select attrelid from tenant_tables)
            and fk.confrelid in (select attrelid from tenant_tables)`,
        [APP_SCHEMAS],
      ),
    );
    expect(rows.length).toBeGreaterThan(10);
    expect(
      rows
        .filter((r) => !r.covered && !FK_EXEMPT.has(r.name))
        .map((r) => `${r.name}: ${r.from}(${r.cols}) → ${r.to}`),
    ).toEqual([]);
  });
});

describe('security invariants (HTTP)', () => {
  let app: INestApplication;
  let shop: Shop;

  beforeAll(async () => {
    app = await startApp();
    shop = await signUpShop(app);
  });
  afterAll(async () => {
    await app.close();
  });

  it('requires an explicit permission on every route that is not public (deny by default)', () => {
    const reflector = app.get(Reflector);
    const missing: string[] = [];
    let checked = 0;
    for (const mod of app.get(ModulesContainer).values()) {
      for (const wrapper of mod.controllers.values()) {
        const ctrl = wrapper.metatype as (new (...args: never[]) => object) | null;
        if (!ctrl) continue;
        const base = String(Reflect.getMetadata(PATH_METADATA, ctrl) ?? '');
        for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
          const handler = (ctrl.prototype as Record<string, unknown>)[name];
          if (name === 'constructor' || typeof handler !== 'function') continue;
          const sub = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
          if (sub === undefined) continue;
          checked++;
          const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number];
          const path = `/${[base, sub].filter((p) => p && p !== '/').join('/')}`.replace(
            /\/+/g,
            '/',
          );
          const key = `${method} ${path}`;
          const targets = [handler as () => void, ctrl];
          const isPublic = reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets);
          const perms = reflector.getAllAndOverride<string[]>(REQUIRED_PERMISSIONS, targets) ?? [];
          if (!isPublic && perms.length === 0 && !PERMISSION_EXEMPT.has(key)) missing.push(key);
        }
      }
    }
    expect(checked).toBeGreaterThan(40);
    expect(missing, 'routes without @RequirePermissions').toEqual([]);
  });

  it('does not return internal replay-protection fields for stock movements', async () => {
    const shoe = await createShoe(shop, 'SEC1');
    const res = await move(shop, {
      variantId: shoe.variants[0]!.id,
      quantity: 2,
      reason: 'receipt',
    }).expect(201);
    expect(res.body.movement.idempotencyKey).toBeUndefined();
    expect(res.body.movement.requestHash).toBeUndefined();
    const list = await shop.agent.get('/v1/inventory/movements').expect(200);
    for (const m of list.body.items) {
      expect(m.idempotencyKey).toBeUndefined();
      expect(m.requestHash).toBeUndefined();
    }
    const dash = await shop.agent.get('/v1/dashboard/today').expect(200);
    for (const m of dash.body.recentMovements ?? []) expect(m.idempotencyKey).toBeUndefined();
  });

  it('does not let a cashier undercut the catalog price without the discount permission', async () => {
    const shoe = await createShoe(shop, 'SEC2'); // catalog price Rs 7,999.00
    const variantId = shoe.variants[0]!.id;
    await move(shop, { variantId, quantity: 3, reason: 'receipt' }).expect(201);
    const email = `cashier-${Date.now()}@example.com`;
    const password = 'cashier password long enough';
    await post(shop, '/v1/users')
      .send({ name: 'C', email, password, roles: ['cashier'], locationIds: [shop.locationId] })
      .expect(201);
    const cashier = request.agent(app.getHttpServer());
    await cashier
      .post('/v1/auth/login')
      .send({ tenantSlug: shop.slug, email, password })
      .expect(200);
    const sell = (unitPriceMinor: number, key: string) =>
      cashier
        .post('/v1/sales')
        .set('X-Requested-With', 'ims')
        .set('Idempotency-Key', key)
        .send({
          locationId: shop.locationId,
          lines: [{ variantId, quantity: 1, unitPriceMinor }],
          payments: [{ method: 'cash', amountMinor: 799_900 }],
        });
    const cheap = await sell(100, `sec-cheap-${Date.now()}`);
    expect(cheap.status).toBe(403);
    await sell(799_900, `sec-list-${Date.now()}`).expect(201);
  });

  it('ends a session after the absolute lifetime, however often it is refreshed', async () => {
    const victim = await signUpShop(app, 'Old Session Shoes');
    await post(victim, '/v1/auth/refresh').expect(200);
    // Pretend this sign-in happened 31 days ago (family ids are UUIDv7: time in the first 48 bits).
    const hex = (Date.now() - 31 * 86_400_000).toString(16).padStart(12, '0');
    const oldFamily = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-000000000001`;
    await withAdmin((c) =>
      c.query(`update identity.refresh_tokens set family_id = $1 where tenant_id = $2`, [
        oldFamily,
        victim.user.tenantId,
      ]),
    );
    await post(victim, '/v1/auth/refresh').expect(401);
  });

  it('never leaks stack traces or SQL in errors', async () => {
    const res = await shop.agent
      .get('/v1/catalog/styles/not-a-uuid')
      .expect((r) => expect(r.status).toBeLessThan(500));
    expect(JSON.stringify(res.body)).not.toMatch(/at \w+ \(|select |node_modules/i);
  });
});
