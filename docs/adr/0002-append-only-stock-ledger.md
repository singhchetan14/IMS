# 0002. Append-only stock ledger

- Status: Accepted
- Date: 2026-12-10

## Context

Stock figures must be exact and explainable. Overwriting quantities loses history, makes
offline merges unsafe and hides errors. Retries (network timeouts, a POS reconnecting) must
never count a sale twice, and concurrent sales must never sell the last pair twice.

## Decision

- Every stock change is a row in `inventory.stock_movements` with a signed quantity and a
  reason (`receipt`, `sale`, `return`, `transfer_in/out`, `damage`, `shrinkage`,
  `adjustment`, `count_correction`). The reason fixes the sign.
- The table is **append-only**: the application role has only `SELECT, INSERT`, and a trigger
  rejects `UPDATE`, `DELETE` and `TRUNCATE` for everyone. Corrections are new movements.
- `inventory.stock_balances` holds on-hand and reserved per variant per location, changed
  **only in the same transaction** as a movement, with a guarded update
  (`on_hand - reserved + qty >= 0`) and check constraints as a second line of defence.
- Every write requires an **Idempotency-Key**. The key and a hash of the request are stored on
  the movement; a repeat returns the original result, and a reused key with a different body
  is rejected (422).
- A reconciliation query (`GET /v1/inventory/reconcile`, and the restore drill) proves every
  balance equals the sum of its movements.

## Consequences

- Any number on any screen can be traced to the movements that produced it.
- Offline devices can later sync additive changes that merge cleanly.
- The ledger grows without bound; monthly partitioning is planned once volumes justify it
  (see the decisions log).
