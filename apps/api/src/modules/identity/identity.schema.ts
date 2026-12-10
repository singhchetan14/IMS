import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt, id, tenantId, updatedAt } from '../../db/columns';

export const identity = pgSchema('identity');

export const tenantStatus = identity.enum('tenant_status', ['active', 'suspended', 'closed']);
export const planTier = identity.enum('plan_tier', ['starter', 'growth', 'enterprise']);

export const tenants = identity.table(
  'tenants',
  {
    id: id(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    status: tenantStatus('status').notNull().default('active'),
    plan: planTier('plan').notNull().default('starter'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('tenants_slug_key').on(t.slug)],
);

export const users = identity.table(
  'users',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    roles: text('roles')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Outlets this user may work in; null = every location (see #27). */
    locationIds: uuid('location_ids').array(),
    active: boolean('active').notNull().default(true),
    failedLogins: integer('failed_logins').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true, mode: 'date' }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true, mode: 'date' }),
    /** Set when the user opened an email-verification link (or was added by an owner). */
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_tenant_email_key').on(t.tenantId, t.email)],
);

/**
 * Refresh tokens rotate on every use. Tokens from one sign-in share a family; presenting a
 * token that was already used revokes the whole family (refresh token reuse detection).
 */
export const refreshTokens = identity.table(
  'refresh_tokens',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    familyId: uuid('family_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true, mode: 'date' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'date' }),
    userAgent: text('user_agent'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('refresh_tokens_family_idx').on(t.tenantId, t.familyId)],
);

/**
 * Per-user security state, kept apart from `users` so sign-in details do not travel with
 * profile reads. One row per user, created on first use.
 *
 * - sessionVersion: embedded in access tokens; bumping it ends every session of the user
 *   within the guard's cache window (role change, deactivation, "sign out everywhere").
 * - totp*: the TOTP secret, encrypted with AES-256-GCM (MFA_ENCRYPTION_KEY). A pending secret
 *   is stored during enrolment until the first code confirms it.
 */
export const userSecurity = identity.table(
  'user_security',
  {
    tenantId: tenantId().references(() => tenants.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    sessionVersion: integer('session_version').notNull().default(0),
    totpSecretEnc: text('totp_secret_enc'),
    totpPendingEnc: text('totp_pending_enc'),
    totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true, mode: 'date' }),
    /** Last accepted TOTP time step: a code is never accepted twice. */
    totpLastStep: bigint('totp_last_step', { mode: 'number' }),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.userId] })],
);

/** One-time recovery codes for two-factor sign-in. Only salted hashes are stored. */
export const mfaRecoveryCodes = identity.table(
  'mfa_recovery_codes',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    codeHash: text('code_hash').notNull(),
    usedAt: timestamp('used_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
  },
  (t) => [index('mfa_recovery_codes_user_idx').on(t.tenantId, t.userId)],
);

/**
 * Single-use email-verification links (EMAIL_VERIFICATION=on). The link carries
 * `<tenantId>.<secret>`; only the SHA-256 hash of the secret is stored. Valid for 24 hours.
 */
export const emailVerificationTokens = identity.table(
  'email_verification_tokens',
  {
    id: id(),
    tenantId: tenantId().references(() => tenants.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true, mode: 'date' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('email_verification_tokens_hash_key').on(t.tenantId, t.tokenHash),
    index('email_verification_tokens_user_idx').on(t.tenantId, t.userId),
  ],
);
