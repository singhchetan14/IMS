## Summary

<!-- What does this change and why? One short paragraph. -->

## Linked issue

Closes #

## Type of change

- [ ] Feature (`feat:`)
- [ ] Bug fix (`fix:`)
- [ ] Refactor / chore (`refactor:` / `chore:`)
- [ ] Docs (`docs:`)
- [ ] CI / infrastructure (`ci:` / `build:`)

## How was it tested?

<!-- Unit / integration / end-to-end tests added or changed, and manual checks. -->

## Security checklist

- [ ] Every new table has `tenant_id`, row-level security and a cross-tenant test
- [ ] Input is validated with a shared Zod schema (unknown fields rejected)
- [ ] New routes declare `@RequirePermissions(...)` or are intentionally `@Public()`
- [ ] Stock changes go through the ledger (no direct balance writes)
- [ ] State changes write an audit event in the same transaction
- [ ] No secrets, tokens or personal data in code, logs or fixtures
- [ ] ASVS 5.0 requirements touched: <!-- e.g. V6.2 passwords, V8 authorization -->

## Database changes

- [ ] None
- [ ] Migration is backward-compatible (expand, then contract)

## Screenshots

<!-- For UI changes. -->
