# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through
GitHub's private vulnerability reporting:
[Report a vulnerability](https://github.com/singhchetan14/IMS/security/advisories/new).

Include what you found, how to reproduce it and the impact you expect. We aim to acknowledge
reports within 3 working days and to agree a fix and disclosure timeline with you.

Please do not access other people's data, run denial-of-service tests, or test against
installations you do not own.

## Supported versions

IMS is in early development (phase 0). Only the latest commit on `main` receives security
fixes until the first release.

## Security design summary

- Target: OWASP ASVS 5.0 Level 2 for the platform, Level 3 for payments, identity, tenant
  isolation and audit; checked against the OWASP Top 10:2025 and API Security Top 10 (2023).
- Tenant isolation is enforced by PostgreSQL row-level security, with the API connecting as a
  role that cannot bypass it ([ADR 0003](docs/adr/0003-tenant-isolation-rls.md)).
- Sessions use short-lived tokens in `HttpOnly`, `SameSite=Strict` cookies with rotating
  refresh tokens and reuse detection ([ADR 0004](docs/adr/0004-auth-sessions-cookies.md)).
- Passwords are hashed with Argon2id; sign-in is rate limited and accounts lock after repeated
  failures.
- The stock ledger and audit log are append-only; the audit log is hash-chained so tampering
  is detectable.
- Card numbers will never reach IMS servers: payments will use provider-hosted fields and
  encrypting card readers.
- CI runs CodeQL, secret scanning, dependency review, `pnpm audit` and Trivy on every change.

## Reviews

- [December 2026 review](docs/security/asvs-review-2026-12.md): findings against ASVS 5.0
  and the OWASP API Security Top 10, with fixes and open issues. Invariants it established are
  enforced in CI by `apps/api/src/test/security.test.ts`.
