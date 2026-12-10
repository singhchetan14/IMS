import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { RequestMeta } from '../../common/auth-context';
import { AppError } from '../../common/errors';
import { ENV, type Env } from '../../config/env';
import { DatabaseService, type Tx } from '../../db/database.service';
import { AuditService } from '../audit';
import { type MailMessage, MailService } from '../mail';
import { emailVerificationTokens, tenants, users } from './identity.schema';

export const VERIFICATION_TTL_HOURS = 24;
/** At most one new link per user per this many seconds (resend button, repeated sign-ins). */
const RESEND_INTERVAL_SECONDS = 60;

const invalidToken = () =>
  new AppError('INVALID_TOKEN', 'This link is invalid or has expired. Ask for a new one.', 400);

/**
 * Email verification for owners who sign up (EMAIL_VERIFICATION=on; off by default).
 *
 * The link carries `<tenantId>.<secret>`: the tenant id selects the row-level-security
 * context and only the SHA-256 hash of the secret is stored. A link works once and for
 * 24 hours. Staff added by an owner are treated as verified, because the owner vouches for
 * the address; so are users who existed before migration 0013.
 */
@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  get required(): boolean {
    return this.env.EMAIL_VERIFICATION === 'on';
  }

  /**
   * Creates a link inside the user's tenant transaction and returns the email to send once
   * that transaction commits (see `deliver`); null when a link was sent less than a minute ago.
   */
  async issueInTx(
    tx: Tx,
    user: { id: string; tenantId: string; email: string; name: string },
    meta: RequestMeta,
  ): Promise<MailMessage | null> {
    const [recent] = await tx
      .select({ id: emailVerificationTokens.id })
      .from(emailVerificationTokens)
      .where(
        and(
          eq(emailVerificationTokens.userId, user.id),
          gt(
            emailVerificationTokens.createdAt,
            new Date(Date.now() - RESEND_INTERVAL_SECONDS * 1000),
          ),
        ),
      )
      .limit(1);
    if (recent) return null;

    const secret = randomBytes(32).toString('base64url');
    await tx.insert(emailVerificationTokens).values({
      tenantId: user.tenantId,
      userId: user.id,
      tokenHash: sha256(secret),
      expiresAt: new Date(Date.now() + VERIFICATION_TTL_HOURS * 3_600_000),
    });
    await this.audit.record(tx, user.tenantId, {
      actorId: user.id,
      action: 'auth.email_verification_sent',
      entityType: 'user',
      entityId: user.id,
      meta,
    });
    const link = new URL('/verify-email', this.env.APP_BASE_URL);
    link.searchParams.set('token', `${user.tenantId}.${secret}`);
    return {
      to: user.email,
      subject: 'Confirm your email address',
      text:
        `Namaste ${user.name},\n\n` +
        `Open this link to confirm your email address and finish setting up your shop:\n\n` +
        `${link.toString()}\n\n` +
        `The link works once and expires in ${VERIFICATION_TTL_HOURS} hours. ` +
        `If you did not sign up, ignore this email.\n`,
    };
  }

  /** Sends a verification email. Failures are logged, not thrown: the user can ask again. */
  async deliver(message: MailMessage | null): Promise<void> {
    if (!message) return;
    try {
      await this.mail.send(message);
    } catch (err) {
      this.logger.error({ err }, 'Could not send a verification email');
    }
  }

  /** Marks the address verified. Returns the shop's slug so the sign-in form can be filled. */
  async verify(token: string, meta: RequestMeta): Promise<{ tenantSlug: string }> {
    const dot = token.indexOf('.');
    const tenantId = token.slice(0, dot);
    const secret = token.slice(dot + 1);
    if (dot < 0 || !z.uuid().safeParse(tenantId).success || secret.length < 32) {
      throw invalidToken();
    }
    return this.db.withTenant(tenantId, async (tx) => {
      const [row] = await tx
        .select()
        .from(emailVerificationTokens)
        .where(eq(emailVerificationTokens.tokenHash, sha256(secret)))
        .for('update');
      if (!row || row.usedAt || row.expiresAt <= new Date()) throw invalidToken();
      const now = new Date();
      await tx
        .update(emailVerificationTokens)
        .set({ usedAt: now })
        .where(eq(emailVerificationTokens.id, row.id));
      await tx
        .update(users)
        .set({ emailVerifiedAt: now, updatedAt: now })
        .where(and(eq(users.id, row.userId), isNull(users.emailVerifiedAt)));
      await this.audit.record(tx, tenantId, {
        actorId: row.userId,
        action: 'auth.email_verified',
        entityType: 'user',
        entityId: row.userId,
        meta,
      });
      const [tenant] = await tx
        .select({ slug: tenants.slug })
        .from(tenants)
        .where(eq(tenants.id, tenantId));
      return { tenantSlug: tenant?.slug ?? '' };
    });
  }

  /** Sends a new link if the account exists and is unverified. Reveals nothing either way. */
  async resend(tenantSlug: string, email: string, meta: RequestMeta): Promise<void> {
    if (!this.required) return;
    const tenantId = await this.db.tenantIdBySlug(tenantSlug);
    if (!tenantId) return;
    const message = await this.db.withTenant(tenantId, async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.email, email));
      if (!user || !user.active || user.emailVerifiedAt) return null;
      return this.issueInTx(tx, user, meta);
    });
    await this.deliver(message);
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
