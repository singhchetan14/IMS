# Contributing to IMS

## Development life cycle

Every change goes through the same stages, and none is skipped:

1. **Requirement:** an issue with acceptance criteria (use the Feature template).
2. **Design:** data and API changes, and a short threat model for anything touching
   identity, money, stock or tenant data. Significant decisions get an ADR in `docs/adr`.
3. **Build:** on a branch, in small commits, pushed at least daily.
4. **Test:** unit and integration tests; the pull request must pass CI and security scans.
5. **Review:** at least one review; the repository owner approves merges to `main`.
6. **Release:** deploy to staging automatically; production only with the owner's go-ahead.
7. **Operate:** monitoring and incidents feed new issues back into step 1.

## Branches

- `main` is always releasable and protected. Nobody pushes to it directly.
- Work branches: `feat/<area>-<short-name>`, `fix/<short-name>`, `chore/...`, `docs/...`
  (agent branches use `claude/...`).
- One pull request per issue or coherent change. Keep it reviewable (aim for under ~600
  changed lines excluding generated files).

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/):

```text
feat(inventory): add stock counts with variance review
fix(identity): revoke refresh family on reuse
test(catalog): cover duplicate barcodes
docs(adr): record decision on costing method
```

Types: `feat`, `fix`, `test`, `refactor`, `perf`, `docs`, `build`, `ci`, `chore`. The scope is
the module or app.

## Pull requests

- Fill in the template, including the security checklist.
- CI (lint, format, typecheck, tests, build, Docker image) and security scans (CodeQL,
  secret scanning, dependency review, audit, Trivy) must be green.
- Database migrations must be backward-compatible (expand, then contract) and are run as a
  separate deploy step.
- Never commit secrets or real personal data: this repository is public.

## Definition of done

- [ ] Acceptance criteria met and demonstrated by tests
- [ ] New tenant-owned tables have `tenant_id`, row-level security, and a cross-tenant test
- [ ] Routes declare permissions (deny by default); input validated by a shared Zod schema
- [ ] Stock changes only through the ledger; state changes write an audit event in the same
      transaction
- [ ] Relevant ASVS 5.0 Level 2 requirements checked (Level 3 for payments, identity, tenant
      isolation and audit)
- [ ] Errors return stable codes; no stack traces or internals in responses
- [ ] Docs, `.env.example` and ADRs updated where behaviour or configuration changed
- [ ] The UI is usable on a phone for daily tasks

## Local checks before pushing

```bash
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test
```
