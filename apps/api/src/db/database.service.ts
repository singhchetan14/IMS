import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { ENV, type Env } from '../config/env';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  readonly pool: Pool;
  private readonly db: Db;

  constructor(@Inject(ENV) env: Env) {
    this.pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: env.DATABASE_POOL_MAX,
      ssl: env.DATABASE_SSL ? { rejectUnauthorized: true } : undefined,
      statement_timeout: 15_000,
      idle_in_transaction_session_timeout: 30_000,
      application_name: 'ims-api',
    });
    this.db = drizzle(this.pool, { schema, casing: 'snake_case' });
  }

  /**
   * Runs `fn` in a transaction scoped to one tenant. Row-level security in Postgres uses
   * app.tenant_id, so queries inside can only see and write that tenant's rows, even if a
   * WHERE clause is forgotten. The setting is transaction-local and cannot leak to the
   * next request that reuses the pooled connection.
   */
  async withTenant<T>(
    tenantId: string,
    fn: (tx: Tx) => Promise<T>,
    options: { isolationLevel?: 'read committed' | 'repeatable read' | 'serializable' } = {},
  ): Promise<T> {
    return this.db.transaction(
      async (tx) => {
        await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
        return fn(tx);
      },
      { isolationLevel: options.isolationLevel ?? 'read committed' },
    );
  }

  /**
   * Runs `fn` in a transaction with NO tenant context: row-level security then hides every
   * tenant's rows. Only for calling vetted SECURITY DEFINER functions such as the outbox
   * relay's platform.claim_outbox_batch.
   */
  async withoutTenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(fn, { isolationLevel: 'read committed' });
  }

  /** Resolves an active tenant's id from its slug, before any tenant context exists. */
  async tenantIdBySlug(slug: string): Promise<string | null> {
    const result = await this.pool.query<{ id: string | null }>(
      'select identity.tenant_id_by_slug($1) as id',
      [slug],
    );
    return result.rows[0]?.id ?? null;
  }

  async ping(): Promise<boolean> {
    await this.pool.query('select 1');
    return true;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
