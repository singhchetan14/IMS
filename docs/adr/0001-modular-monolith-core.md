# 0001. Inventory core as one modular service

- Status: Accepted
- Date: 2026-12-10

## Context

The platform needs an inventory core plus many surrounding capabilities (POS, storefront,
notifications, reporting, integrations, photo processing). Splitting stock-related logic into
many small services early is a common cause of stock errors (distributed transactions,
drifting copies) and slow delivery for a small team.

## Decision

- The inventory core is **one NestJS service** with strict internal modules: `identity`,
  `catalog`, `inventory`, `audit`, `platform` (outbox) and `onboarding`, with purchasing,
  orders, customers and pricing to follow.
- Each module owns its own **PostgreSQL schema**. A module never reads another module's
  tables; it calls that module's exported service. An ESLint rule blocks imports of another
  module's `*.schema` files or internals.
- Capabilities with different scaling or failure profiles are **attached services** that use
  only the core's API and its events (transactional outbox), never its database.

## Consequences

- Stock changes, audit events and outbox events commit in one local transaction: no
  distributed transactions.
- A module can later be lifted out into its own service without a rewrite, because its data
  and API are already separate.
- One deployable to run and monitor at first; the core scales horizontally behind a load
  balancer.
