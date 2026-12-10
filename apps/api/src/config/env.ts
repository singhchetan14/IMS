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
  /**
   * HMAC secret that signs access tokens: at least 32 random bytes. Rotate it without signing
   * anyone out by moving the old value to JWT_PREVIOUS_SECRETS (docs/runbooks/rotate-secrets.md).
   */
  JWT_SECRET: z.string().min(32),
  /**
   * Older signing secrets, comma-separated, still accepted for tokens they signed. Remove them
   * once ACCESS_TOKEN_TTL_SECONDS has passed after a rotation.
   */
  JWT_PREVIOUS_SECRETS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().min(32, 'each previous secret needs at least 32 characters'))),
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
  /** Unset = derived: on for a SITE_ADDRESS domain (HTTPS), otherwise on in production. */
  COOKIE_SECURE: z.preprocess((v) => (v === '' ? undefined : v), bool.optional()),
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
  /**
   * Audit-log anchoring (ASVS V16.4): a folder outside the database, ideally write-once storage
   * or the backup volume, where each shop's latest audit hash is written and signed.
   */
  AUDIT_ANCHOR_DIR: z.preprocess((v) => (v === '' ? undefined : v), z.string().optional()),
  /** HMAC key that signs the anchors: at least 32 random characters. Unset = anchoring off. */
  AUDIT_ANCHOR_KEY: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(32, 'must be at least 32 characters').optional(),
  ),
  /** Older anchor keys, comma-separated: anchors they signed still verify after a rotation. */
  AUDIT_ANCHOR_PREVIOUS_KEYS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  AUDIT_ANCHOR_INTERVAL_MS: z.coerce.number().int().min(1000).max(86_400_000).default(3_600_000),
  /**
   * Email verification for new shop owners: off (default) or on. When on, a new owner must
   * open the link sent to their email before they can sign in.
   */
  EMAIL_VERIFICATION: z.enum(['off', 'on']).default('off'),
  /** console (writes emails to the log; development) or smtp (SMTP_URL). */
  MAIL_TRANSPORT: z.enum(['console', 'smtp']).default('console'),
  /** e.g. smtps://user:password@smtp.example.com:465 */
  SMTP_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  MAIL_FROM: z.string().default('IMS <no-reply@localhost>'),
  /** Public address of the web app, used in links sent by email. */
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
  /** Set to the public domain (as in docker-compose) so the API can warn about insecure cookies. */
  SITE_ADDRESS: z.string().optional(),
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
  if (env.MAIL_TRANSPORT === 'smtp' && !env.SMTP_URL) {
    throw new Error(
      'Invalid environment configuration:\n  SMTP_URL: required when MAIL_TRANSPORT=smtp',
    );
  }
  const httpsSite = env.SITE_ADDRESS ? isHttpsSiteAddress(env.SITE_ADDRESS) : undefined;
  if (env.NODE_ENV === 'production' && httpsSite && env.COOKIE_SECURE === false) {
    throw new Error(
      'Invalid environment configuration:\n  COOKIE_SECURE: must not be false when SITE_ADDRESS is a domain served over HTTPS',
    );
  }
  return {
    ...env,
    COOKIE_SECURE: env.COOKIE_SECURE ?? httpsSite ?? env.NODE_ENV === 'production',
  };
}

/**
 * True when the web server's site address is a domain name, which Caddy serves over HTTPS with
 * an automatic certificate. `:8080`, `localhost`, IP addresses and `http://…` are plain HTTP.
 */
export function isHttpsSiteAddress(address: string): boolean {
  const a = address.trim().toLowerCase();
  if (a.startsWith('https://')) return true;
  if (a.startsWith('http://') || a.startsWith(':') || a === '') return false;
  const host = a.split(',')[0]!.trim().replace(/:\d+$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')) return false;
  return host.includes('.');
}

export const ENV = Symbol('ENV');
