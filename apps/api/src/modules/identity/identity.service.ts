import { Injectable } from '@nestjs/common';
import {
  type ChangePasswordInput,
  type CreateUserInput,
  type MfaStatus,
  type Permission,
  type Role,
  ROLE_PERMISSIONS,
  requiresLocationScope,
  ROLES,
  type SessionUser,
  type UpdateUserInput,
} from '@ims/shared';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { AppError, conflict, forbidden, notFound, unauthenticated } from '../../common/errors';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService } from '../audit';
import { EmailVerificationService } from './email-verification.service';
import { refreshTokens, tenants, userSecurity, users } from './identity.schema';
import { PasswordPolicyService } from './password-policy.service';
import { PasswordService } from './password.service';
import { SessionStateService } from './session-state.service';
import { TokenService } from './token.service';

const MAX_FAILED_LOGINS = 10;
const LOCK_MINUTES = 15;

export interface Session {
  user: SessionUser;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

/** The password step either signs the user in or asks for the second factor. */
export type LoginResult =
  { kind: 'session'; session: Session } | { kind: 'mfa'; challenge: string };

export type UserRow = typeof users.$inferSelect;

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
    private readonly sessions: SessionStateService,
    private readonly emailVerification: EmailVerificationService,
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
  ): Promise<LoginResult> {
    const tenantId = await this.db.tenantIdBySlug(tenantSlug);
    if (!tenantId) {
      await this.passwords.verify(null, password);
      throw unauthenticated('Email or password is incorrect');
    }

    const outcome = await this.db.withTenant(tenantId, async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.email, email)).for('update');
      const ok = await this.passwords.verify(user?.active ? user.passwordHash : null, password);
      if (!user) return { ok: false as const };

      if (await this.isLocked(tx, user, meta)) return { ok: false as const };
      if (!ok) {
        await this.registerFailure(tx, user, meta, 'auth.login_failed');
        return { ok: false as const };
      }
      // Told only after the right password, so it reveals nothing about who has an account.
      if (this.emailVerification.required && !user.emailVerifiedAt) {
        return { ok: false as const, unverified: true as const };
      }

      const state = await this.sessions.loadInTx(tx, user.id);
      if (state.mfaEnabled) {
        // Password is right; the attempt only counts once the second factor is checked.
        await this.audit.record(tx, tenantId, {
          actorId: user.id,
          action: 'auth.mfa_challenge',
          entityType: 'user',
          entityId: user.id,
          meta,
        });
        return { ok: true as const, mfa: true as const, userId: user.id };
      }
      const session = await this.completeLoginInTx(tx, user, tenantSlug, meta, { mfa: false });
      return { ok: true as const, mfa: false as const, session };
    });

    if (!outcome.ok) {
      if ('unverified' in outcome) {
        throw new AppError(
          'EMAIL_NOT_VERIFIED',
          'Confirm your email address first: open the link we emailed you, or ask for a new one.',
          403,
        );
      }
      throw unauthenticated('Email or password is incorrect');
    }
    if (outcome.mfa) {
      return {
        kind: 'mfa',
        challenge: await this.tokens.signMfaChallenge({
          userId: outcome.userId,
          tenantId,
          tenantSlug,
        }),
      };
    }
    return { kind: 'session', session: outcome.session };
  }

  /**
   * Public within identity (two-factor step): the user passed every check. Resets the failure
   * counter, records the sign-in and starts a session.
   */
  async completeLoginInTx(
    tx: Tx,
    user: UserRow,
    tenantSlug: string,
    meta: RequestMeta,
    opts: { mfa: boolean },
  ): Promise<Session> {
    await tx
      .update(users)
      .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(eq(users.id, user.id));
    await this.audit.record(tx, user.tenantId, {
      actorId: user.id,
      action: 'auth.login',
      entityType: 'user',
      entityId: user.id,
      after: opts.mfa ? { mfa: true } : undefined,
      meta,
    });
    return this.startSession(tx, toSessionUser(user, tenantSlug), meta);
  }

  /** True (and audited) when the account is locked after too many wrong attempts. */
  async isLocked(tx: Tx, user: UserRow, meta: RequestMeta): Promise<boolean> {
    if (!user.lockedUntil || user.lockedUntil <= new Date()) return false;
    await this.audit.record(tx, user.tenantId, {
      actorId: user.id,
      action: 'auth.login_locked',
      entityType: 'user',
      entityId: user.id,
      meta,
    });
    return true;
  }

  /** Counts a wrong password or code; locks the account after MAX_FAILED_LOGINS. */
  async registerFailure(tx: Tx, user: UserRow, meta: RequestMeta, action: string): Promise<void> {
    const failed = user.failedLogins + 1;
    const lock = failed >= MAX_FAILED_LOGINS;
    await tx
      .update(users)
      .set({
        failedLogins: lock ? 0 : failed,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : user.lockedUntil,
      })
      .where(eq(users.id, user.id));
    await this.audit.record(tx, user.tenantId, {
      actorId: user.id,
      action: lock ? 'auth.account_locked' : action,
      entityType: 'user',
      entityId: user.id,
      meta,
    });
  }

  /** Starts a session for a user that was just created (sign-up). */
  async startSession(tx: Tx, user: SessionUser, meta: RequestMeta): Promise<Session> {
    const refresh = await this.storeRefresh(tx, user, uuidv7(), meta);
    const { sessionVersion } = await this.sessions.loadInTx(tx, user.id);
    return {
      user,
      accessToken: await this.tokens.signAccess({ ...toAuthUser(user), sessionVersion }),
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
      const { sessionVersion } = await this.sessions.loadInTx(tx, user.id);
      return { sessionUser, refresh, sessionVersion };
    });

    // Commit the revocation before reporting failure.
    if ('error' in result) throw unauthenticated('Session expired');
    return {
      user: result.sessionUser,
      accessToken: await this.tokens.signAccess({
        ...toAuthUser(result.sessionUser),
        sessionVersion: result.sessionVersion,
      }),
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

  async me(auth: AuthUser): Promise<{ user: SessionUser; mfa: MfaStatus }> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, auth.id));
      if (!user?.active) throw unauthenticated();
      const sessionUser = toSessionUser(user, auth.tenantSlug);
      const state = await this.sessions.loadInTx(tx, user.id);
      const enrolmentRequired = this.sessions.enrolmentRequired(
        sessionUser.roles,
        state.mfaEnabled,
      );
      return {
        user: sessionUser,
        mfa: {
          enabled: state.mfaEnabled,
          enrolmentRequired,
          enforced: enrolmentRequired && this.sessions.enforced,
        },
      };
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

  async listUsers(auth: AuthUser): Promise<StaffMember[]> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const rows = await tx
        .select({ user: users, mfaEnabledAt: userSecurity.totpEnabledAt })
        .from(users)
        .leftJoin(userSecurity, eq(userSecurity.userId, users.id))
        .orderBy(asc(users.createdAt));
      return rows.map((r) => toStaffMember(r.user, auth.tenantSlug, r.mfaEnabledAt));
    });
  }

  /**
   * Edits a staff member's name or roles. Rules: you cannot change your own roles, only an
   * owner can grant or remove the owner role, and a shop always keeps one active owner.
   * A role change ends the user's current sessions so the new roles apply at once.
   */
  async updateUser(
    auth: AuthUser,
    userId: string,
    input: UpdateUserInput,
    meta: RequestMeta,
  ): Promise<StaffMember> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      await this.lockActiveOwners(tx);
      const target = await this.lockUser(tx, userId);
      const before = { name: target.name, roles: target.roles, locationIds: target.locationIds };
      let roles = target.roles as Role[];
      if (input.roles) {
        const next = [...new Set(input.roles)].sort() as Role[];
        const changed = next.join() !== [...roles].sort().join();
        if (changed) {
          if (target.id === auth.id) throw forbidden('You cannot change your own roles');
          const touchesOwner = roles.includes('owner') !== next.includes('owner');
          if (touchesOwner && !auth.roles.includes('owner')) {
            throw forbidden('Only an owner can grant or remove the owner role');
          }
          if (roles.includes('owner') && !next.includes('owner')) {
            await this.assertAnotherActiveOwner(tx, target.id);
          }
          roles = next;
        }
      }
      const name = input.name ?? target.name;
      const rolesChanged = roles.join() !== (target.roles as Role[]).join();
      const locationIds =
        input.locationIds !== undefined ? input.locationIds : (target.locationIds ?? null);
      // Store-only staff must stay tied to at least one outlet (#27).
      if (requiresLocationScope(roles) && !locationIds?.length) {
        throw new AppError('VALIDATION_FAILED', 'Choose at least one outlet for store staff', 400, [
          { path: 'locationIds', message: 'Choose at least one outlet for store staff' },
        ]);
      }
      const scopeChanged =
        JSON.stringify(locationIds ?? null) !== JSON.stringify(target.locationIds ?? null);
      if (scopeChanged && target.id === auth.id) {
        throw forbidden('You cannot change your own outlets');
      }
      const [updated] = await tx
        .update(users)
        .set({ name, roles, locationIds, updatedAt: new Date() })
        .where(eq(users.id, target.id))
        .returning();
      if (!updated) throw notFound('User');
      if (rolesChanged || scopeChanged) {
        await this.sessions.bumpVersionInTx(tx, auth.tenantId, target.id);
      }
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'user.updated',
        entityType: 'user',
        entityId: target.id,
        before,
        after: { name: updated.name, roles: updated.roles, locationIds: updated.locationIds },
        meta,
      });
      return this.staffMemberInTx(tx, updated, auth.tenantSlug);
    });
  }

  /** Deactivates a staff member: they cannot sign in and every session ends. */
  async setActive(
    auth: AuthUser,
    userId: string,
    active: boolean,
    meta: RequestMeta,
  ): Promise<StaffMember> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      await this.lockActiveOwners(tx);
      const target = await this.lockUser(tx, userId);
      const isOwner = (target.roles as Role[]).includes('owner');
      if (isOwner && !auth.roles.includes('owner')) {
        throw forbidden('Only an owner can deactivate or reactivate an owner');
      }
      if (!active) {
        if (target.id === auth.id) throw forbidden('You cannot deactivate yourself');
        if (isOwner) await this.assertAnotherActiveOwner(tx, target.id);
      }
      if (target.active === active) return this.staffMemberInTx(tx, target, auth.tenantSlug);
      const [updated] = await tx
        .update(users)
        .set({ active, failedLogins: 0, lockedUntil: null, updatedAt: new Date() })
        .where(eq(users.id, target.id))
        .returning();
      if (!updated) throw notFound('User');
      if (!active) await this.endAllSessionsInTx(tx, auth.tenantId, target.id);
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: active ? 'user.reactivated' : 'user.deactivated',
        entityType: 'user',
        entityId: target.id,
        before: { active: target.active },
        after: { active },
        meta,
      });
      return this.staffMemberInTx(tx, updated, auth.tenantSlug);
    });
  }

  /** "Sign out everywhere" for a staff member (or yourself). */
  async revokeSessions(auth: AuthUser, userId: string, meta: RequestMeta): Promise<void> {
    await this.db.withTenant(auth.tenantId, async (tx) => {
      const target = await this.lockUser(tx, userId);
      if (
        target.id !== auth.id &&
        (target.roles as Role[]).includes('owner') &&
        !auth.roles.includes('owner')
      ) {
        throw forbidden("Only an owner can end another owner's sessions");
      }
      await this.endAllSessionsInTx(tx, auth.tenantId, target.id);
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'user.sessions_revoked',
        entityType: 'user',
        entityId: target.id,
        meta,
      });
    });
  }

  /**
   * Changes your own password. Every session ends (other devices included) and a fresh one
   * is returned for this device.
   */
  async changePassword(
    auth: AuthUser,
    input: ChangePasswordInput,
    meta: RequestMeta,
  ): Promise<void> {
    const user = await this.db.withTenant(auth.tenantId, async (tx) => this.lockUser(tx, auth.id));
    if (!(await this.passwords.verify(user.passwordHash, input.currentPassword))) {
      throw new AppError('VALIDATION_FAILED', 'Your current password is not correct', 400, [
        { path: 'currentPassword', message: 'Not correct' },
      ]);
    }
    await this.passwordPolicy.assertAcceptable(input.newPassword, {
      email: user.email,
      tenantSlug: auth.tenantSlug,
    });
    const passwordHash = await this.passwords.hash(input.newPassword);
    await this.db.withTenant(auth.tenantId, async (tx) => {
      const current = await this.lockUser(tx, auth.id);
      await tx
        .update(users)
        .set({ passwordHash, updatedAt: new Date() })
        .where(eq(users.id, current.id));
      await this.endAllSessionsInTx(tx, auth.tenantId, current.id);
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'auth.password_changed',
        entityType: 'user',
        entityId: current.id,
        meta,
      });
    });
  }

  /**
   * A new session for the signed-in user, after every earlier session was ended (for example
   * by a password change), so this device stays signed in.
   */
  async renewSession(auth: AuthUser, meta: RequestMeta): Promise<Session> {
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const current = await this.lockUser(tx, auth.id);
      if (!current.active) throw unauthenticated();
      return this.startSession(tx, toSessionUser(current, auth.tenantSlug), meta);
    });
  }

  /** Revokes every refresh-token family and invalidates every access token of a user. */
  async endAllSessionsInTx(tx: Tx, tenantId: string, userId: string): Promise<void> {
    await tx
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
    await this.sessions.bumpVersionInTx(tx, tenantId, userId);
  }

  /** Loads a user of the current tenant for update, or 404. */
  async lockUser(tx: Tx, userId: string): Promise<UserRow> {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw notFound('User');
    return user;
  }

  /**
   * Locks every active owner, always in the same order, before any change that could remove
   * one: two owners removing each other at once queue up instead of deadlocking, and the
   * second sees the first change.
   */
  private async lockActiveOwners(tx: Tx): Promise<string[]> {
    const owners = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.active, true), sql`'owner' = any(${users.roles})`))
      .orderBy(asc(users.id))
      .for('update');
    return owners.map((o) => o.id);
  }

  private async assertAnotherActiveOwner(tx: Tx, exceptUserId: string): Promise<void> {
    const owners = await this.lockActiveOwners(tx);
    if (!owners.some((id) => id !== exceptUserId)) {
      throw conflict('A shop needs at least one active owner');
    }
  }

  private async staffMemberInTx(tx: Tx, user: UserRow, tenantSlug: string): Promise<StaffMember> {
    const state = await this.sessions.loadInTx(tx, user.id);
    return toStaffMember(user, tenantSlug, state.mfaEnabled ? new Date() : null);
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
          // The owner who adds a colleague vouches for the address.
          emailVerifiedAt: new Date(),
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

export interface StaffMember extends SessionUser {
  active: boolean;
  mfaEnabled: boolean;
  lastLoginAt: string | null;
}

function toStaffMember(u: UserRow, tenantSlug: string, mfaEnabledAt: Date | null): StaffMember {
  return {
    ...toSessionUser(u, tenantSlug),
    active: u.active,
    mfaEnabled: mfaEnabledAt !== null,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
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
