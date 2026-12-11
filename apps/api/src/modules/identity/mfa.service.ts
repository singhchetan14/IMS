import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { MfaVerifyInput } from '@ims/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { AppError, conflict, unauthenticated } from '../../common/errors';
import { ENV, type Env } from '../../config/env';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService } from '../audit';
import { mfaRecoveryCodes, tenants, userSecurity, users } from './identity.schema';
import { IdentityService, type Session } from './identity.service';
import { SecretBox } from './secret-box';
import { SessionStateService } from './session-state.service';
import { base32Encode, matchTotp, newTotpSecret, otpauthUri } from './totp';
import { TokenService } from './token.service';

export const RECOVERY_CODE_COUNT = 10;
const RECOVERY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export interface TotpSetup {
  secret: string;
  otpauthUri: string;
}

/**
 * TOTP two-factor sign-in (RFC 6238: SHA-1, 30 s, 6 digits) with single-use recovery codes.
 * Seeds are sealed with AES-256-GCM (MFA_ENCRYPTION_KEY), bound to the tenant and user.
 * Recovery codes are stored only as salted SHA-256 hashes; used ones are marked, never deleted.
 */
@Injectable()
export class MfaService {
  private readonly box: SecretBox | null;

  constructor(
    private readonly db: DatabaseService,
    private readonly identity: IdentityService,
    private readonly sessions: SessionStateService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    @Inject(ENV) env: Env,
  ) {
    this.box = env.MFA_ENCRYPTION_KEY ? new SecretBox(env.MFA_ENCRYPTION_KEY) : null;
  }

  private requireBox(): SecretBox {
    if (!this.box) {
      throw new AppError(
        'PRECONDITION_FAILED',
        'Two-factor sign-in is not set up on this server: MFA_ENCRYPTION_KEY is missing',
        503,
      );
    }
    return this.box;
  }

  /** Starts set-up: a new secret waits until the user proves their app shows the right code. */
  async setup(auth: AuthUser, meta: RequestMeta): Promise<TotpSetup> {
    const box = this.requireBox();
    return this.db.withTenant(auth.tenantId, async (tx) => {
      const sec = await this.securityRow(tx, auth.id);
      if (sec?.totpEnabledAt) throw conflict('Two-factor sign-in is already on');
      const [user] = await tx.select().from(users).where(eq(users.id, auth.id));
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, auth.tenantId));
      if (!user || !tenant) throw unauthenticated();

      const secret = newTotpSecret();
      const sealed = box.seal(secret, aad(auth));
      await tx
        .insert(userSecurity)
        .values({ tenantId: auth.tenantId, userId: auth.id, totpPendingEnc: sealed })
        .onConflictDoUpdate({
          target: [userSecurity.tenantId, userSecurity.userId],
          set: { totpPendingEnc: sealed, updatedAt: new Date() },
        });
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'auth.mfa_setup_started',
        entityType: 'user',
        entityId: auth.id,
        meta,
      });
      const b32 = base32Encode(secret);
      return { secret: b32, otpauthUri: otpauthUri(b32, user.email, `IMS ${tenant.name}`) };
    });
  }

  /** Turns two-factor on once a code from the new secret checks out; returns recovery codes. */
  async confirm(
    auth: AuthUser,
    code: string,
    meta: RequestMeta,
  ): Promise<{ recoveryCodes: string[] }> {
    const box = this.requireBox();
    const result = await this.db.withTenant(auth.tenantId, async (tx) => {
      const sec = await this.securityRow(tx, auth.id, true);
      if (sec?.totpEnabledAt) throw conflict('Two-factor sign-in is already on');
      if (!sec?.totpPendingEnc) throw conflict('Start two-factor set-up first');
      const secret = box.open(sec.totpPendingEnc, aad(auth));
      const step = matchTotp(secret, code);
      if (step === null) {
        await this.audit.record(tx, auth.tenantId, {
          actorId: auth.id,
          action: 'auth.mfa_failed',
          entityType: 'user',
          entityId: auth.id,
          after: { stage: 'confirm' },
          meta,
        });
        return null;
      }
      await tx
        .update(userSecurity)
        .set({
          totpSecretEnc: sec.totpPendingEnc,
          totpPendingEnc: null,
          totpEnabledAt: new Date(),
          totpLastStep: step,
          updatedAt: new Date(),
        })
        .where(eq(userSecurity.userId, auth.id));
      const recoveryCodes = await this.replaceRecoveryCodes(tx, auth);
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'auth.mfa_enabled',
        entityType: 'user',
        entityId: auth.id,
        after: { method: 'totp', recoveryCodes: RECOVERY_CODE_COUNT },
        meta,
      });
      return recoveryCodes;
    });
    this.sessions.forget(auth.tenantId, auth.id);
    if (!result) throw wrongCode();
    return { recoveryCodes: result };
  }

  /** Turns two-factor off; needs a current code from the authenticator app. */
  async disable(auth: AuthUser, code: string, meta: RequestMeta): Promise<void> {
    const box = this.requireBox();
    const ok = await this.db.withTenant(auth.tenantId, async (tx) => {
      const sec = await this.securityRow(tx, auth.id, true);
      if (!sec?.totpEnabledAt || !sec.totpSecretEnc) throw conflict('Two-factor sign-in is off');
      const secret = box.open(sec.totpSecretEnc, aad(auth));
      const step = matchTotp(secret, code, { afterStep: sec.totpLastStep });
      if (step === null) {
        await this.audit.record(tx, auth.tenantId, {
          actorId: auth.id,
          action: 'auth.mfa_failed',
          entityType: 'user',
          entityId: auth.id,
          after: { stage: 'disable' },
          meta,
        });
        return false;
      }
      await tx
        .update(userSecurity)
        .set({
          totpSecretEnc: null,
          totpPendingEnc: null,
          totpEnabledAt: null,
          totpLastStep: null,
          updatedAt: new Date(),
        })
        .where(eq(userSecurity.userId, auth.id));
      await this.retireRecoveryCodes(tx, auth.id);
      await this.audit.record(tx, auth.tenantId, {
        actorId: auth.id,
        action: 'auth.mfa_disabled',
        entityType: 'user',
        entityId: auth.id,
        meta,
      });
      return true;
    });
    this.sessions.forget(auth.tenantId, auth.id);
    if (!ok) throw wrongCode();
  }

  /**
   * Second sign-in step. The challenge (from the ims_mfa cookie) says who passed the password
   * step. Wrong codes count toward the same lockout as wrong passwords; a TOTP code that was
   * already accepted is refused, and a recovery code works once.
   */
  async verify(challengeToken: string | undefined, input: MfaVerifyInput, meta: RequestMeta) {
    // verifyMfaChallenge rejects a missing, expired or forged challenge by returning null.
    const challenge = await this.tokens.verifyMfaChallenge(challengeToken ?? '');
    if (!challenge) throw unauthenticated('Sign-in timed out. Enter your password again.');
    const box = this.requireBox();

    const outcome = await this.db.withTenant(challenge.tenantId, async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, challenge.userId))
        .for('update');
      if (!user?.active) return null;
      if (await this.identity.isLocked(tx, user, meta)) return null;
      const sec = await this.securityRow(tx, user.id, true);
      if (!sec?.totpEnabledAt || !sec.totpSecretEnc) return null;

      let passed = false;
      if ('code' in input) {
        const secret = box.open(sec.totpSecretEnc, aad({ tenantId: user.tenantId, id: user.id }));
        const step = matchTotp(secret, input.code, { afterStep: sec.totpLastStep });
        if (step !== null) {
          passed = true;
          await tx
            .update(userSecurity)
            .set({ totpLastStep: step, updatedAt: new Date() })
            .where(eq(userSecurity.userId, user.id));
        }
      } else {
        passed = await this.useRecoveryCode(tx, user.id, input.recoveryCode);
        if (passed) {
          const left = await this.unusedRecoveryCodes(tx, user.id);
          await this.audit.record(tx, user.tenantId, {
            actorId: user.id,
            action: 'auth.mfa_recovery_used',
            entityType: 'user',
            entityId: user.id,
            after: { remaining: left.length },
            meta,
          });
        }
      }
      if (!passed) {
        await this.identity.registerFailure(tx, user, meta, 'auth.mfa_failed');
        return null;
      }
      return this.identity.completeLoginInTx(tx, user, challenge.tenantSlug, meta, { mfa: true });
    });
    if (!outcome) throw unauthenticated('That code is not right');
    return outcome satisfies Session;
  }

  private async securityRow(tx: Tx, userId: string, forUpdate = false) {
    const q = tx.select().from(userSecurity).where(eq(userSecurity.userId, userId));
    const [row] = forUpdate ? await q.for('update') : await q;
    return row;
  }

  private async replaceRecoveryCodes(tx: Tx, auth: AuthUser): Promise<string[]> {
    await this.retireRecoveryCodes(tx, auth.id);
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
    await tx.insert(mfaRecoveryCodes).values(
      codes.map((c) => ({
        tenantId: auth.tenantId,
        userId: auth.id,
        codeHash: hashRecoveryCode(c),
      })),
    );
    return codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`);
  }

  /** Old codes are marked used rather than deleted (the app role cannot delete). */
  private async retireRecoveryCodes(tx: Tx, userId: string): Promise<void> {
    await tx
      .update(mfaRecoveryCodes)
      .set({ usedAt: new Date() })
      .where(and(eq(mfaRecoveryCodes.userId, userId), isNull(mfaRecoveryCodes.usedAt)));
  }

  private unusedRecoveryCodes(tx: Tx, userId: string) {
    return tx
      .select()
      .from(mfaRecoveryCodes)
      .where(and(eq(mfaRecoveryCodes.userId, userId), isNull(mfaRecoveryCodes.usedAt)))
      .for('update');
  }

  private async useRecoveryCode(tx: Tx, userId: string, code: string): Promise<boolean> {
    for (const row of await this.unusedRecoveryCodes(tx, userId)) {
      if (recoveryCodeMatches(row.codeHash, code)) {
        await tx
          .update(mfaRecoveryCodes)
          .set({ usedAt: new Date() })
          .where(eq(mfaRecoveryCodes.id, row.id));
        return true;
      }
    }
    return false;
  }
}

function aad(u: { tenantId: string; id: string }): string {
  return `${u.tenantId}:${u.id}`;
}

function wrongCode(): AppError {
  return new AppError('VALIDATION_FAILED', 'That code is not right', 400, [
    { path: 'code', message: 'That code is not right' },
  ]);
}

function newRecoveryCode(): string {
  const bytes = randomBytes(10);
  return Array.from(bytes, (b) => RECOVERY_ALPHABET[b % 32]).join('');
}

/** `salt.hash`, both base64url; the salt makes equal codes hash differently. */
export function hashRecoveryCode(code: string): string {
  const salt = randomBytes(16);
  const hash = createHash('sha256').update(salt).update(code).digest();
  return `${salt.toString('base64url')}.${hash.toString('base64url')}`;
}

export function recoveryCodeMatches(stored: string, code: string): boolean {
  const [salt, hash] = stored.split('.');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = createHash('sha256').update(Buffer.from(salt, 'base64url')).update(code).digest();
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
