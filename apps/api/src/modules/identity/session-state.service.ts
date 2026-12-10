import { Inject, Injectable } from '@nestjs/common';
import { MFA_REQUIRED_ROLES, type Role } from '@ims/shared';
import { eq, sql } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env';
import { DatabaseService, type Tx } from '../../db/database.service';
import { userSecurity, users } from './identity.schema';

export interface SessionState {
  active: boolean;
  sessionVersion: number;
  mfaEnabled: boolean;
}

/**
 * What the auth guard needs to know about a user beyond the access token: is the account
 * still active, has every session been revoked (session version), is two-factor set up.
 *
 * Remembered per process for AUTH_REVOCATION_CACHE_MS (30 s by default), so a busy till does
 * not hit the database on every request. Changes made through this process clear the entry at
 * once; other API processes notice within the cache window.
 */
@Injectable()
export class SessionStateService {
  private readonly cache = new Map<string, { state: SessionState; until: number }>();

  constructor(
    private readonly db: DatabaseService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async get(tenantId: string, userId: string): Promise<SessionState> {
    const key = `${tenantId}:${userId}`;
    const hit = this.cache.get(key);
    if (hit && hit.until > Date.now()) return hit.state;
    const state = await this.db.withTenant(tenantId, (tx) => this.loadInTx(tx, userId));
    if (this.env.AUTH_REVOCATION_CACHE_MS > 0) {
      if (this.cache.size > 10_000) this.cache.clear();
      this.cache.set(key, { state, until: Date.now() + this.env.AUTH_REVOCATION_CACHE_MS });
    }
    return state;
  }

  async loadInTx(tx: Tx, userId: string): Promise<SessionState> {
    const [row] = await tx
      .select({
        active: users.active,
        sessionVersion: sql<number>`coalesce(${userSecurity.sessionVersion}, 0)`,
        mfaEnabled: sql<boolean>`${userSecurity.totpEnabledAt} is not null`,
      })
      .from(users)
      .leftJoin(userSecurity, eq(userSecurity.userId, users.id))
      .where(eq(users.id, userId));
    return row
      ? {
          active: row.active,
          sessionVersion: Number(row.sessionVersion),
          mfaEnabled: !!row.mfaEnabled,
        }
      : { active: false, sessionVersion: Number.MAX_SAFE_INTEGER, mfaEnabled: false };
  }

  /**
   * Ends every session of a user: access tokens carrying an older version are refused.
   * Call inside the transaction that makes the change; returns the new version.
   */
  async bumpVersionInTx(tx: Tx, tenantId: string, userId: string): Promise<number> {
    const [row] = await tx
      .insert(userSecurity)
      .values({ tenantId, userId, sessionVersion: 1 })
      .onConflictDoUpdate({
        target: [userSecurity.tenantId, userSecurity.userId],
        set: { sessionVersion: sql`${userSecurity.sessionVersion} + 1`, updatedAt: new Date() },
      })
      .returning({ v: userSecurity.sessionVersion });
    this.forget(tenantId, userId);
    return row?.v ?? 1;
  }

  forget(tenantId: string, userId: string): void {
    this.cache.delete(`${tenantId}:${userId}`);
  }

  /** Must this user set up two-factor sign-in before using the app? */
  enrolmentRequired(roles: readonly Role[], mfaEnabled: boolean): boolean {
    if (this.env.MFA_ENFORCEMENT === 'off' || mfaEnabled) return false;
    return roles.some((r) => (MFA_REQUIRED_ROLES as readonly Role[]).includes(r));
  }

  get enforced(): boolean {
    return this.env.MFA_ENFORCEMENT === 'enforce';
  }
}
