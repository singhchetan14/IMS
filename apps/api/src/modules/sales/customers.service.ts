import { Injectable } from '@nestjs/common';
import type { CreateCustomerInput, UpdateCustomerInput } from '@ims/shared';
import { asc, eq, ilike, or } from 'drizzle-orm';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { notFound } from '../../common/errors';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService } from '../audit';
import { customers } from './sales.schema';

export type Customer = typeof customers.$inferSelect;

/**
 * Customer profiles. Personal data is kept to what a shop needs. The audit log records which
 * fields changed but not their values, so a customer's data can be erased later without
 * breaking the append-only audit chain.
 */
@Injectable()
export class CustomersService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
  ) {}

  async create(auth: AuthUser, input: CreateCustomerInput, meta: RequestMeta): Promise<Customer> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [created] = await tx
        .insert(customers)
        .values({ tenantId: auth.tenantId, ...input })
        .returning();
      if (!created) throw new Error('Customer insert returned no row');
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'sales.customer_created',
        entityType: 'customer',
        entityId: created.id,
        after: { fields: Object.keys(input).sort() },
        meta,
      });
      return created;
    });
  }

  async list(auth: AuthUser, opts: { q?: string; limit: number }): Promise<Customer[]> {
    return this.db.withTenant(auth.tenantId, (tx) => {
      const pattern = opts.q ? `%${opts.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : undefined;
      return tx
        .select()
        .from(customers)
        .where(
          pattern
            ? or(
                ilike(customers.name, pattern),
                ilike(customers.phone, pattern),
                ilike(customers.email, pattern),
              )
            : undefined,
        )
        .orderBy(asc(customers.name))
        .limit(opts.limit);
    });
  }

  async get(auth: AuthUser, customerId: string): Promise<Customer> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const found = await this.findInTx(tx, customerId);
      if (!found) throw notFound('Customer');
      return found;
    });
  }

  async update(
    auth: AuthUser,
    customerId: string,
    input: UpdateCustomerInput,
    meta: RequestMeta,
  ): Promise<Customer> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [updated] = await tx
        .update(customers)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(customers.id, customerId))
        .returning();
      if (!updated) throw notFound('Customer');
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'sales.customer_updated',
        entityType: 'customer',
        entityId: customerId,
        after: { fields: Object.keys(input).sort() },
        meta,
      });
      return updated;
    });
  }

  async findInTx(tx: Tx, customerId: string): Promise<Customer | null> {
    const [found] = await tx.select().from(customers).where(eq(customers.id, customerId));
    return found ?? null;
  }
}
