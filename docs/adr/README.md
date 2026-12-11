# Architecture decision records

Short records of significant decisions, in a lightweight MADR format: Status, Context,
Decision, Consequences. Add a new numbered file for each new decision; supersede rather than
edit an accepted one.

| ADR                                         | Title                                         | Status   |
| ------------------------------------------- | --------------------------------------------- | -------- |
| [0001](0001-modular-monolith-core.md)       | Inventory core as one modular service         | Accepted |
| [0002](0002-append-only-stock-ledger.md)    | Append-only stock ledger                      | Accepted |
| [0003](0003-tenant-isolation-rls.md)        | Tenant isolation with row-level security      | Accepted |
| [0004](0004-auth-sessions-cookies.md)       | Sessions in HttpOnly cookies with rotation    | Accepted |
| [0005](0005-nepal-first-and-self-hosted.md) | Nepal first, self-hosted first                | Accepted |
| [0006](0006-offline-pos.md)                 | Offline POS as a PWA with a device sale queue | Accepted |

Assumptions made without the owner's input are listed in
[../decisions-log.md](../decisions-log.md) for review.
