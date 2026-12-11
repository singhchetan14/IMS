# 0005. Nepal first, self-hosted first, portable to the cloud

- Status: Accepted
- Date: 2026-12-10

## Context

The owner's first market is Nepal. The core must be simple and very easy to use. Hosting is
undecided: an in-house server first, possibly AWS later. The repository is public.

## Decision

- **Currency:** NPR by default. Money is stored as integers in **paisa** (minor units, 1 NPR =
  100 paisa), never floating point. Currency is stored with prices so others can follow.
- **Tax:** assume Nepal VAT at **13%**, configurable per tenant when sales and purchasing land.
  Tax-inclusive display, and invoices that meet IRD requirements, are phase 1 work.
- **Dates:** stored in UTC; display in Nepal time (UTC+05:45). Bikram Sambat (BS) date display
  comes later in the UI layer, not in storage.
- **Hosting:** Docker Compose on a single server is the reference deployment (Postgres, API,
  migrate job, scheduled backups). Everything is configured through environment variables.
  Only portable building blocks: plain PostgreSQL, S3-compatible object storage (for example
  MinIO) when images arrive, a Redis-compatible cache (Valkey). Moving to AWS means pointing
  the same images at RDS/Aurora and S3 and running them on ECS or Kubernetes.
- **Public repository:** no secrets in code, images or history. `.env.example` files hold
  placeholders only; gitleaks runs in CI.

## Consequences

- No cloud lock-in, and the stack runs on modest hardware in a shop's back office.
- Self-hosting puts backups on the operator: the backup service and restore drill are part of
  the product, and off-site copies must be set up by whoever runs the server.
- Some managed-cloud features in the plan (multi-region, WAF, KMS) become later options.
