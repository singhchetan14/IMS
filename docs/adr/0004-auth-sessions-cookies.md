# 0004. Sessions in HttpOnly cookies with rotating refresh tokens

- Status: Accepted
- Date: 2026-12-10

## Context

Staff sign in from the back office, POS and phones. Tokens in browser storage can be stolen
by any injected script. Long-lived tokens extend the damage of a theft.

## Decision

- Passwords: Argon2id (19 MiB, t=2, p=1), 12–128 characters, no composition rules; account
  lock for 15 minutes after 10 failures; identical errors for unknown email and wrong
  password, with a dummy hash to equalise timing.
- Access token: HS256 JWT, 10 minutes, in an `HttpOnly`, `SameSite=Strict` cookie
  (`Secure` in production). `Authorization: Bearer` is also accepted for non-browser clients.
- Refresh token: opaque random value, stored only as a SHA-256 hash, 14 days, cookie scoped to
  `/v1/auth`. Every refresh **rotates** it; presenting a used token revokes the whole family
  (every token from that sign-in).
- CSRF: in addition to `SameSite=Strict`, every state-changing request carrying a session
  cookie must send `X-Requested-With: ims`, which forces a CORS preflight that only
  allow-listed origins pass.
- Roles are embedded in the access token; role changes apply within its 10-minute lifetime.

## Consequences

- No tokens are readable by JavaScript.
- Two browser tabs refreshing at the same moment can sign the user out (reuse detection);
  acceptable for now, revisit with a short grace window if it bites.
- Planned next: passkeys and MFA for owners and admins, breached-password checks, OIDC.
