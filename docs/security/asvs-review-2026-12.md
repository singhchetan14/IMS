# Security review: December 2026

Scope: the whole repository at the start of this review (all core modules, migrations
0000–0010, web app, Docker Compose, CI). Baseline: OWASP ASVS 5.0 Level 2, with Level 3 for
authentication, tenant isolation and the audit log; OWASP API Security Top 10 (2023).

## Summary

The core controls hold. Every application table (28) has forced row-level security with a
`tenant_isolation` policy. The application role cannot delete anything, cannot change the
stock ledger, audit log or receipts, and cannot bypass RLS. Every non-public route declares a
permission. These invariants are now enforced by `apps/api/src/test/security.test.ts`, so a
future change that breaks one fails the build.

The review found **20 findings: 3 high, 5 medium, 8 low, 4 informational.**

- **Fixed in this review (10):** the most serious was that a cashier could sell below the
  catalog price by overriding the unit price, bypassing the discount permission (SEC-01).
  Others: no absolute session lifetime, missing rate limits on import and staff creation,
  personal data in request logs, unlogged access denials, internal fields in responses,
  vulnerable dev dependencies, unpinned third-party CI actions.
- **Open (6), tracked as issues:** no MFA, email verification or staff lifecycle (#28, high);
  the audit chain is not anchored outside the database (#29); a low-severity backlog (#30).
  Store roles are now limited to their own outlets (SEC-10, fixed after the review in #27).
- **Accepted (3):** documented below with the reason.

## Findings

| ID     | Reference            | Severity | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                 | Status               | Where                                                                            |
| ------ | -------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------- |
| SEC-01 | API5 (BFLA), V8.2    | High     | A cashier could send `unitPriceMinor` below the catalog price and sell at any price without `sales:discount`.                                                                                                                                                                                                                                                                                                                           | Fixed                | `modules/sales/sales.service.ts` (`priceLines`)                                  |
| SEC-02 | V7.3                 | Medium   | Refresh rotation gave every new token a fresh 14-day expiry, so a session never had to end. Now capped at `SESSION_MAX_DAYS` (30) from sign-in.                                                                                                                                                                                                                                                                                         | Fixed                | `identity/token.service.ts`, `identity/identity.service.ts`, `config/env.ts`     |
| SEC-03 | API3                 | Low      | Stock movement responses (record, list, dashboard) returned other users' Idempotency-Keys and request hashes.                                                                                                                                                                                                                                                                                                                           | Fixed                | `inventory/inventory.controller.ts`, `dashboard/dashboard.service.ts`            |
| SEC-04 | API4                 | Medium   | Import preview/commit (3 MB bodies, heavy work) and adding staff only had the global 300/min limit. Now 10/min per client.                                                                                                                                                                                                                                                                                                              | Fixed                | `catalog-import/catalog-import.controller.ts`, `identity/users.controller.ts`    |
| SEC-05 | V16.2, V14.2         | Medium   | Request logs included query strings, which can carry customer phone numbers (customer search). Logs now keep the path only; more redaction paths.                                                                                                                                                                                                                                                                                       | Fixed                | `app.module.ts` (pino serializers, redact)                                       |
| SEC-06 | V16.3                | Medium   | 401/403 responses were not logged, so cross-tenant id guessing or role probing left no trace. Now logged as security events.                                                                                                                                                                                                                                                                                                            | Fixed                | `common/http-exception.filter.ts`                                                |
| SEC-07 | Supply chain         | Low      | `pnpm audit` (dev only): esbuild via drizzle-kit and tsup, minimatch via @nestjs/cli. Overridden; production dependencies had none.                                                                                                                                                                                                                                                                                                     | Fixed                | `pnpm-workspace.yaml`                                                            |
| SEC-08 | Supply chain         | Low      | Third-party GitHub Actions (pnpm, gitleaks, trivy, docker) were referenced by movable tags. Pinned to commit SHAs.                                                                                                                                                                                                                                                                                                                      | Fixed                | `.github/workflows/*.yml`                                                        |
| SEC-09 | V8.1, V13            | Info     | Isolation, grants and permission rules were only checked by example tests. Added invariant tests over the whole schema and route table.                                                                                                                                                                                                                                                                                                 | Fixed                | `test/security.test.ts`                                                          |
| SEC-10 | API1 (BOLA), V8.2    | High     | Store roles (store manager, cashier) were tenant-wide. Now each is assigned outlets (`identity.users.location_ids`, token claim `loc`); every location-bearing read and write checks them and answers 404 outside. Enforced in services, not RLS (decision 44).                                                                                                                                                                         | Fixed (#27)          | `common/location-scope.ts`, stock, sales, counts, transfers, purchasing, reports |
| SEC-11 | V6.3, V6.4, V7.4, V9 | High     | No MFA/passkeys for owners, admins and finance; no email verification; staff cannot be deactivated or re-roled (with session revocation); no JWT key rotation. Now fixed: TOTP two-factor with recovery codes (owners and admins, `MFA_ENFORCEMENT`), deactivate/reactivate, role edits, sign out everywhere, own password change, and access-token revocation by session version. Still open: email verification and JWT key rotation. | Partly fixed (#28)   | `modules/identity`                                                               |
| SEC-12 | V8.2                 | Low      | `counts.stock_count_lines.movement_id` FK does not include `tenant_id`. The id is set by the server in the same tenant transaction, so not exploitable today.                                                                                                                                                                                                                                                                           | Open (#30)           | `drizzle/0007_counts_transfers_security.sql`                                     |
| SEC-13 | V7.4                 | Low      | An access token stays valid up to 10 minutes after logout. Accepted: short lifetime; refresh tokens are revoked at once. Deactivation, sign out everywhere, role and password changes now end access tokens too (within `AUTH_REVOCATION_CACHE_MS`, 30 s).                                                                                                                                                                              | Accepted             | `identity/auth.guard.ts`                                                         |
| SEC-14 | Supply chain         | Low      | Docker base images pinned by tag, not digest; no SBOM or image signing yet.                                                                                                                                                                                                                                                                                                                                                             | Open (#30)           | `apps/*/Dockerfile`, `docker-compose.yml`                                        |
| SEC-15 | V16.4                | Medium   | The audit hash chain lives only in the database; a superuser could rewrite the whole chain consistently.                                                                                                                                                                                                                                                                                                                                | Open (#29)           | `modules/audit`                                                                  |
| SEC-16 | Integrity            | Low      | Count scans in "add" mode are not idempotent; a network retry can count twice (visible in review before posting).                                                                                                                                                                                                                                                                                                                       | Open (#30)           | `modules/counts`                                                                 |
| SEC-17 | API2                 | Info     | Sign-up reveals that a shop ID is taken (409). Accepted: shop IDs are public identifiers used at sign-in.                                                                                                                                                                                                                                                                                                                               | Accepted             | `modules/onboarding`                                                             |
| SEC-18 | V6.3                 | Info     | Anyone who knows a shop ID and email can lock that account for 15 minutes. Accepted: per-IP limits slow this, and owners can still use other devices later.                                                                                                                                                                                                                                                                             | Accepted             | `identity/identity.service.ts`                                                   |
| SEC-19 | V13.4                | Info     | `/v1/openapi.json` is public in production. Accepted: it holds no secrets and helps integrators.                                                                                                                                                                                                                                                                                                                                        | Accepted (by design) | `openapi/openapi.controller.ts`                                                  |
| SEC-20 | V7.2, V12            | Low      | `COOKIE_SECURE` defaults to false in Docker Compose for LAN use over plain HTTP; an operator who sets a domain must also set it to true.                                                                                                                                                                                                                                                                                                | Open (#30)           | `docker-compose.yml`, `.env.example`                                             |

## Checked and found sound

- **Tenant isolation:** all 28 tables in the application schemas have RLS enabled and forced
  with `tenant_isolation`; the outbox also has relay-only policies for `ims_relay`.
  `ims_app` is not superuser, has no BYPASSRLS, owns no tables and has no DELETE/TRUNCATE.
  Same-tenant composite foreign keys everywhere except SEC-12. SECURITY DEFINER functions
  (`tenant_id_by_slug`, `claim_outbox_batch`, `mark_outbox_published`) pin `search_path`
  and are executable only by the roles that need them.
- **Authorisation:** deny by default; every route either is `@Public()` or carries
  `@RequirePermissions`, except `GET /v1/auth/me` (own profile), the self-service
  `POST /v1/auth/password` and `POST /v1/auth/mfa/*` routes (own account only) and
  `POST /v1/inventory/movements` (permission chosen by movement reason in the handler).
  All `:id` parameters are UUID-validated.
- **Authentication and sessions:** argon2id (OWASP parameters); 10,000-password deny list;
  JWT HS256 pinned with issuer, audience and type checks; HttpOnly SameSite=Strict cookies;
  rotating refresh tokens with reuse detection; lockout after 10 failures; same error and
  similar timing for unknown shop, unknown email and wrong password; auth and sign-up
  rate limits; anti-forgery header on cookie writes.
- **Input and output:** request bodies use `z.strictObject` (unknown fields rejected,
  including smuggled `tenantId`); list endpoints cap `limit`; JSON bodies limited to 1 MB
  (3 MB for import); regexes are anchored character classes without nested quantifiers
  (no ReDoS); errors return codes and a request id, never stack traces or SQL; CSV exports
  neutralise formulas; the web app has no `dangerouslySetInnerHTML` and keeps no tokens in
  browser storage.
- **Money and stock:** integer paisa everywhere (no floating point in money paths); every
  stock-changing endpoint takes an Idempotency-Key; guarded balance updates prevent
  overselling under concurrency; quantities are bounded and signed by reason.
- **Headers and transport:** helmet on the API; Caddy sets a strict CSP, `frame-ancestors
'none'`, nosniff, referrer policy and HSTS; CORS uses an allow-list with credentials.
- **Containers and CI:** both images run as non-root; the API container is read-only with
  all capabilities dropped; workflows default to `contents: read`; CodeQL, gitleaks,
  Trivy and `pnpm audit` run on every PR.

## How to keep it this way

- `apps/api/src/test/security.test.ts` must stay green. A new table, grant, definer
  function, foreign key or route that breaks an invariant fails CI.
- Exemptions live in that file (`PERMISSION_EXEMPT`, `FK_EXEMPT`) with a reason; keep them
  short and review them in every security review.
