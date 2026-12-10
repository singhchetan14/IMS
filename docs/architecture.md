# Architecture

## Shape

```mermaid
flowchart TB
  subgraph clients[Apps]
    web[Back office web<br/>React + Vite]
    pos[POS<br/>PWA, later offline]
    mobile[Mobile app<br/>React Native, later]
    store[Storefront<br/>later]
  end

  subgraph core[Inventory core - NestJS, one service]
    direction TB
    http[HTTP API /v1<br/>auth guard, validation, rate limits]
    identity[identity<br/>tenants, users, sessions]
    catalog[catalog<br/>styles, variants, barcodes]
    inventory[inventory<br/>locations, ledger, balances]
    audit[audit<br/>hash-chained log]
    platform[platform<br/>outbox]
    onboarding[onboarding<br/>sign-up]
    http --> identity & catalog & inventory & audit & onboarding
    inventory --> catalog
    inventory --> platform
    catalog --> platform
  end

  subgraph data[Data]
    pg[(PostgreSQL 18<br/>schema per module, RLS)]
    backups[(Scheduled dumps)]
  end

  subgraph attached[Attached services - later]
    relay[Outbox relay -> event bus]
    notify[Notifications]
    reports[Reporting]
    integrations[Integrations]
  end

  clients --> http
  core --> pg
  pg --> backups
  pg -. outbox rows .-> relay --> notify & reports & integrations
  attached -. API calls only .-> http
```

## Request flow

1. The global `AuthGuard` checks the access token (cookie or bearer) and the route's
   `@RequirePermissions`; routes are private unless marked `@Public()`.
2. The body is validated with a shared Zod schema from `@ims/shared` (unknown fields rejected).
3. The service calls `DatabaseService.withTenant(tenantId, tx => ...)`, which opens a
   transaction and sets `app.tenant_id`. Row-level security filters every query.
4. The change, its audit event and its outbox event commit together.
5. Errors become `{ error: { code, message, requestId } }` with stable codes.

## Data model (phase 0)

| Schema      | Tables                                           | Notes                                                             |
| ----------- | ------------------------------------------------ | ----------------------------------------------------------------- |
| `identity`  | `tenants`, `users`, `refresh_tokens`             | Users unique per tenant by email; refresh tokens stored hashed    |
| `catalog`   | `styles`, `variants`                             | Style × colour × size × width; SKU and barcode unique per tenant  |
| `inventory` | `locations`, `stock_movements`, `stock_balances` | Ledger is append-only; balances guarded (≥ 0, reserved ≤ on hand) |
| `audit`     | `events`                                         | Per-tenant sequence and SHA-256 hash chain; append-only           |
| `platform`  | `outbox_events`                                  | Unpublished events relayed to the event bus                       |

All ids are time-ordered UUIDv7. Every tenant-owned row carries `tenant_id`; references
between tables use `(tenant_id, id)` composite foreign keys.

**Available to sell** = on hand − reserved (later also − committed − channel safety buffer).

## Roles

`owner`, `admin`, `buyer`, `warehouse`, `store_manager`, `cashier`, `accountant`, `auditor`.
The permission matrix lives in `packages/shared/src/permissions.ts`. Which permission a stock
movement needs depends on its reason (receiving, selling or adjusting).

## Deployment

The reference deployment is Docker Compose on one server (see the README). The API image is
stateless and runs with a read-only filesystem, so it can run several copies behind a load
balancer, or on ECS or Kubernetes, unchanged.
