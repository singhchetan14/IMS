import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

/**
 * All configuration comes from environment variables, validated at start-up so a bad
 * deployment fails fast instead of running half-configured. Secrets are never defaulted.
 * Works the same on a self-hosted server (Docker Compose) and in a cloud (AWS, etc.).
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Connection string for the least-privileged application role (ims_app). */
  DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  DATABASE_SSL: bool.default(false),
  /** HMAC secret for access tokens. At least 32 random bytes; rotate by redeploying. */
  JWT_SECRET: z.string().min(32),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  /** Absolute session lifetime: after this many days from sign-in, sign in again (ASVS V7.3). */
  SESSION_MAX_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  /** Comma-separated list of browser origins allowed to call the API with cookies. */
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  COOKIE_SECURE: bool.optional(),
  /** Trust X-Forwarded-* from this many proxy hops (reverse proxy / load balancer). */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  /** Also check passwords against the Have I Been Pwned range API (needs internet). */
  PASSWORD_BREACH_API: bool.default(false),
  /** Publish outbox events to the event bus from this process. */
  OUTBOX_RELAY_ENABLED: bool.default(false),
  OUTBOX_RELAY_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(1000),
  OUTBOX_RELAY_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
  /**
   * Key for encrypting two-factor (TOTP) secrets at rest: 32 random bytes, base64
   * (openssl rand -base64 32). Required before anyone can turn on two-factor sign-in.
   */
  MFA_ENCRYPTION_KEY: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64')
      .optional(),
  ),
  /**
   * Two-factor sign-in for owners and admins: off (not asked), warn (asked on every sign-in,
   * can be skipped) or enforce (nothing else works until it is set up).
   */
  MFA_ENFORCEMENT: z.enum(['off', 'warn', 'enforce']).default('warn'),
  /**
   * How long the API may remember a user's session state (deactivated, signed out everywhere,
   * roles changed). Revocations take effect on other API processes within this window.
   */
  AUTH_REVOCATION_CACHE_MS: z.coerce.number().int().min(0).max(300_000).default(30_000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export type Env = z.infer<typeof envSchema> & { COOKIE_SECURE: boolean };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  const env = parsed.data;
  return { ...env, COOKIE_SECURE: env.COOKIE_SECURE ?? env.NODE_ENV === 'production' };
}

export const ENV = Symbol('ENV');
