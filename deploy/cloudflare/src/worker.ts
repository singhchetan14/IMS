/**
 * Front door for the Cloudflare test deployment. Serves the web app from static assets and
 * forwards /v1 and /health to the API container, so the browser sees one origin (cookies
 * stay SameSite=Strict, no CORS), the same shape as the Caddy setup in deploy/caddy.
 */
import { Container, getContainer } from '@cloudflare/containers';

interface Env {
  API: DurableObjectNamespace<ImsApi>;
  ASSETS: Fetcher;
  DATABASE_URL: string;
  MIGRATION_DATABASE_URL: string;
  APP_DATABASE_PASSWORD: string;
  JWT_SECRET: string;
  MFA_ENCRYPTION_KEY: string;
  SEED_OWNER_PASSWORD: string;
}

export class ImsApi extends Container<Env> {
  defaultPort = 3000;
  sleepAfter = '30m';
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.envVars = {
      NODE_ENV: 'production',
      PORT: '3000',
      DATABASE_URL: env.DATABASE_URL,
      MIGRATION_DATABASE_URL: env.MIGRATION_DATABASE_URL,
      APP_DATABASE_PASSWORD: env.APP_DATABASE_PASSWORD,
      JWT_SECRET: env.JWT_SECRET,
      MFA_ENCRYPTION_KEY: env.MFA_ENCRYPTION_KEY,
      MFA_ENFORCEMENT: 'warn',
      SEED_OWNER_PASSWORD: env.SEED_OWNER_PASSWORD,
      COOKIE_SECURE: 'true',
      TRUST_PROXY_HOPS: '1',
      LOG_LEVEL: 'info',
      MAIL_TRANSPORT: 'console',
      EMAIL_VERIFICATION: 'off',
    };
  }
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000',
};

function withHeaders(res: Response, path: string): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  if (path.startsWith('/assets/')) {
    out.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (['/', '/index.html', '/sw.js', '/manifest.webmanifest'].includes(path)) {
    out.headers.set('Cache-Control', 'no-cache');
  }
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/v1/') || pathname.startsWith('/health/')) {
      // One API instance is plenty for a test shop.
      return withHeaders(await getContainer(env.API, 'main').fetch(request), pathname);
    }
    return withHeaders(await env.ASSETS.fetch(request), pathname);
  },
} satisfies ExportedHandler<Env>;
