import { Injectable } from '@nestjs/common';
import {
  type CreateUserInput,
  type Permission,
  type Role,
  ROLE_PERMISSIONS,
  ROLES,
  type SessionUser,
} from '@ims/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { AppError, conflict, forbidden, unauthenticated } from '../../common/errors';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService } from '../audit';
import { refreshTokens, tenants, users } from './identity.schema';
import { PasswordPolicyService } from './password-policy.service';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

const MAX_FAILED_LOGINS = 10;
const LOCK_MINUTES = 15;

export interface Session {
  user: SessionUser;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface NewTenant {
  tenantId: string;
  businessName: string;
  tenantSlug: string;
  ownerName: string;
  email: string;
  password: string;
}

@Injectable()
export class IdentityService {
  constructor(
    private readonly db: DatabaseService,
    private readonly passwords: PasswordService,
    private readonly passwordPolicy: PasswordPolicyService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  /** Creates a tenant and its owner inside the caller's tenant-scoped transaction. */
  async createTenantWithOwner(tx: Tx, input: NewTenant, meta: RequestMeta): Promise<SessionUser> {
    await this.passwordPolicy.assertAcceptable(input.password, {
      email: input.email,
      tenantSlug: input.tenantSlug,
    });
    const passwordHash = await this.passwords.hash(input.password);
    await tx
      .insert(tenants)
      .values({ id: input.tenantId, slug: input.tenantSlug, name: input.businessName });
    const [owner] = await tx
      .insert(users)
      .values({
        tenantId: input.tenantId,
        email: input.email,
        name: input.ownerName,
        passwordHash,
        roles: ['owner'],
      })
      .returning();
    if (!owner) throw new Error('Owner insert returned no row');
    await this.audit.record(tx, input.tenantId, {
      actorId: owner.id,
      action: 'tenant.created',
      entityType: 'tenant',
      entityId: input.tenantId,
      after: { slug: input.tenantSlug, name: input.businessName, owner: owner.id },
      meta,
    });
    return toSessionUser(owner, input.tenantSlug);
  }

  async login(
    tenantSlug: string,
    email: string,
    password: string,
    meta: RequestMeta,
  ): Promise<Session> {
    const tenantId = await this.db.tenantIdBySlug(tenantSlug);
    if (!tenantId) {
      await this.passwords.verify(null, password);
      throw unauthenticated('Email or password is incorrect');
    }

    const outcome = await this.db.withTenant(tenantId, async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.email, email)).for('update');
      const ok = await this.passwords.verify(user?.active ? user.passwordHash : null, password);
      if (!user) return { ok: false as const };

      if (user.lockedUntil && user.lockedUntil > new Date()) {
        await this.audit.record(tx, tenantId, {
          actorId: user.id,
          action: 'auth.login_locked',
          entityType: 'user',
          entityId: user.id,
          meta,
        });
        return { ok: false as const };
      }
      if (!ok) {
        const failed = user.failedLogins + 1;
        const lock = failed >= MAX_FAILED_LOGINS;
        await tx
          .update(users)
          .set({
            failedLogins: lock ? 0 : failed,
            lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : user.lockedUntil,
          })
          .where(eq(users.id, user.id));
        await this.audit.record(tx, tenantId, {
          actorId: user.id,
          action: lock ? 'auth.account_locked' : 'auth.login_failed',
          entityType: 'user',
          entityId: user.id,
          meta,
        });
        return { ok: false as const };
      }

      await tx
        .update(users)
        .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
        .where(eq(users.id, user.id));
      await this.audit.record(tx, tenantId, {
        actorId: user.id,
        action: 'auth.login',
        entityType: 'user',
        entityId: user.id,
        meta,
      });
      const sessionUser = toSessionUser(user, tenantSlug);
      const refresh = await this.storeRefresh(tx, sessionUser, uuidv7(), meta);
      return { ok: true as const, sessionUser, refresh };
    });

    if (!outcome.ok) throw unauthenticated('Email or password is incorrect');
    return {
      user: outcome.sessionUser,
      accessToken: await this.tokens.signAccess(toAuthUser(outcome.sessionUser)),
      refreshToken: outcome.refresh.token,
      refreshExpiresAt: outcome.refresh.expiresAt,
    };
  }

  /** Starts a session for a user that was just created (sign-up). */
  async startSession(tx: Tx, user: SessionUser, meta: RequestMeta): Promise<Session> {
    const refresh = await this.storeRefresh(tx, user, uuidv7(), meta);
    return {
      user,
      accessToken: await this.tokens.signAccess(toAuthUser(user)),
      refreshToken: refresh.token,
      refreshExpiresAt: refresh.expiresAt,
    };
  }

  /**
   * Rotates a refresh token. A token can be used once; using it again means it was stolen
   * or replayed, so the whole family (every token from that sign-in) is revoked.
   */
  async refresh(token: string, meta: RequestMeta): Promise<Session> {
    const parsed = this.tokens.parseRefresh(token);
    if (!parsed) throw unauthenticated('Session expired');

    const result = await this.db.withTenant(parsed.tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.id, parsed.tokenId))
        .for('update');
      if (!row || !this.tokens.matches(parsed.secret, row.tokenHash))
        return { error: 'invalid' as const };

      if (row.usedAt || row.revokedAt) {
        await tx
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
        await this.audit.record(tx, parsed.tenantId, {
          actorId: row.userId,
          action: row.revokedAt ? 'auth.refresh_revoked' : 'auth.refresh_reuse_detected',
          entityType: 'session',
          entityId: row.familyId,
          meta,
        });
        return { error: 'reused' as const };
      }
      if (row.expiresAt <= new Date() || this.tokens.sessionDeadline(row.familyId) <= new Date()) {
        return { error: 'expired' as const };
      }

      const [user] = await tx.select().from(users).where(eq(users.id, row.userId));
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, parsed.tenantId));
      if (!user?.active || tenant?.status !== 'active') return { error: 'inactive' as const };

      await tx
        .update(refreshTokens)
        .set({ usedAt: new Date() })
        .where(eq(refreshTokens.id, row.id));
      const sessionUser = toSessionUser(user, tenant.slug);
      const refresh = await this.storeRefresh(tx, sessionUser, row.familyId, meta);
      return { sessionUser, refresh };
    });

    // Commit the revocation before reporting failure.
    if ('error' in result) throw unauthenticated('Session expired');
    return {
      user: result.sessionUser,
      accessToken: await this.tokens.signAccess(toAuthUser(result.sessionUser)),
      refreshToken: result.refresh.token,
      refreshExpiresAt: result.refresh.expiresAt,
    };
  }

  async logout(token: string | undefined, meta: RequestMeta): Promise<void> {
    const parsed = token ? this.tokens.parseRefresh(token) : null;
    if (!parsed) return;
    await this.db.withTenant(parsed.tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.id, parsed.tokenId));
      if (!row || !this.tokens.matches(parsed.secret, row.tokenHash)) return;
      await tx
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.familyId, row.familyId), isNull(refreshTokens.revokedAt)));
      await this.audit.record(tx, parsed.tenantId, {
        actorId: row.userId,
        action: 'auth.logout',
        entityType: 'session',
        entityId: row.familyId,
        meta,
      });
    });
  }

  async me(auth: AuthUser): Promise<SessionUser> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, auth.id));
      if (!user?.active) throw unauthenticated();
      return toSessionUser(user, auth.tenantSlug);
    });
  }

  /** Public API for other modules: the current tenant's display details. */
  async tenantProfileInTx(tx: Tx, tenantId: string): Promise<{ name: string; slug: string }> {
    const [t] = await tx
      .select({ name: tenants.name, slug: tenants.slug })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    if (!t) throw unauthenticated();
    return t;
  }

  async listUsers(auth: AuthUser): Promise<SessionUser[]> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const rows = await tx.select().from(users).orderBy(asc(users.createdAt));
      return rows.map((u) => toSessionUser(u, auth.tenantSlug));
    });
  }

  async createUser(
    auth: AuthUser,
    input: CreateUserInput,
    meta: RequestMeta,
  ): Promise<SessionUser> {
    if (input.roles.includes('owner') && !auth.roles.includes('owner')) {
      throw forbidden('Only an owner can add another owner');
    }
    await this.passwordPolicy.assertAcceptable(input.password, {
      email: input.email,
      tenantSlug: auth.tenantSlug,
    });
    const passwordHash = await this.passwords.hash(input.password);
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(sql`${users.email} = ${input.email}`);
      if (existing) throw conflict('A user with this email already exists');
      const [created] = await tx
        .insert(users)
        .values({
          tenantId: auth.tenantId,
          email: input.email,
          name: input.name,
          passwordHash,
          roles: input.roles,
          locationIds: input.locationIds ?? null,
        })
        .returning();
      if (!created) throw new AppError('INTERNAL', 'User was not created', 500);
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'user.created',
        entityType: 'user',
        entityId: created.id,
        after: {
          email: created.email,
          name: created.name,
          roles: created.roles,
          locationIds: created.locationIds,
        },
        meta,
      });
      return toSessionUser(created, auth.tenantSlug);
    });
  }

  /**
   * Public API for other modules: how many active users of this tenant hold a permission.
   * Used for segregation-of-duties rules that only apply when a shop has several staff.
   */
  async countActiveUsersWithPermission(tx: Tx, permission: Permission): Promise<number> {
    const roles = ROLES.filter((r) => ROLE_PERMISSIONS[r].includes(permission));
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.active, true), sql`${users.roles} && ${sql.param(roles)}::text[]`));
    return row?.n ?? 0;
  }

  private async storeRefresh(tx: Tx, user: SessionUser, familyId: string, meta: RequestMeta) {
    const issued = this.tokens.issueRefresh(
      user.tenantId,
      uuidv7(),
      this.tokens.sessionDeadline(familyId),
    );
    await tx.insert(refreshTokens).values({
      id: issued.tokenId,
      tenantId: user.tenantId,
      userId: user.id,
      familyId,
      tokenHash: issued.hash,
      expiresAt: issued.expiresAt,
      userAgent: meta.userAgent,
      ip: meta.ip,
    });
    return issued;
  }
}

function toSessionUser(
  u: {
    id: string;
    tenantId: string;
    name: string;
    email: string;
    roles: string[];
    locationIds?: string[] | null;
  },
  tenantSlug: string,
): SessionUser {
  return {
    id: u.id,
    tenantId: u.tenantId,
    tenantSlug,
    name: u.name,
    email: u.email,
    roles: u.roles as Role[],
    locationIds: u.locationIds ?? null,
  };
}

export function toAuthUser(u: SessionUser): AuthUser {
  return {
    id: u.id,
    tenantId: u.tenantId,
    tenantSlug: u.tenantSlug,
    roles: u.roles,
    locationIds: u.locationIds,
  };
}
