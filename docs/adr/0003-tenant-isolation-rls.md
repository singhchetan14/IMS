# 0003. Tenant isolation with row-level security

- Status: Accepted
- Date: 2026-12-10

## Context

Many shops share one database. A single missing `WHERE tenant_id = ...` must not expose one
shop's data to another (OWASP API1, broken object-level authorization).

## Decision

- Every tenant-owned table has a `tenant_id` column with **PostgreSQL row-level security
  enabled and forced**, using the policy `tenant_id = identity.current_tenant_id()`, which reads
  the transaction-local setting `app.tenant_id`.
- The API connects as `ims_app`: not the table owner, `NOBYPASSRLS`, least-privilege grants.
  Migrations and backups use the owner/superuser account, never the API.
- All tenant data access goes through `DatabaseService.withTenant(tenantId, fn)`, which opens a
  transaction and sets `app.tenant_id` with `set_config(..., true)`, so it cannot leak to the
  next request on a pooled connection.
- Composite foreign keys `(tenant_id, id)` make cross-tenant references impossible even
  though foreign-key checks bypass RLS.
- Sign-in, before a tenant is known, uses the `SECURITY DEFINER` function
  `identity.tenant_id_by_slug`, which reveals only an active tenant's id.
- Cross-tenant tests run on every build.

## Consequences

- Isolation holds even if application code has a bug in a query.
- Every query runs in a short transaction; long reports belong in the reporting service.
- Enterprise tenants can later get their own database with the same code.
