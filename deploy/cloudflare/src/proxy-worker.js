/**
 * Free-tier front door at inventory-management-test.<account>.workers.dev. Sends /v1 and
 * /health to the API on Render and everything else to the web app on Render, so the
 * browser sees one origin (SameSite=Strict cookies, no CORS). Set API_ORIGIN and
 * WEB_ORIGIN as plain-text variables on the Worker.
 */
const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000',
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith('/v1/') || url.pathname.startsWith('/health/');
    const target = new URL(url.pathname + url.search, isApi ? env.API_ORIGIN : env.WEB_ORIGIN);
    let res;
    try {
      res = await fetch(new Request(target, request), { redirect: 'manual' });
    } catch {
      res = new Response('The test server is waking up. Try again in a minute.', { status: 503 });
    }
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
    if (['/', '/index.html', '/sw.js', '/manifest.webmanifest'].includes(url.pathname)) {
      out.headers.set('Cache-Control', 'no-cache');
    }
    return out;
  },
};
