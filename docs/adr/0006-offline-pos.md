# 0006. Offline POS as a PWA with a device sale queue

- Status: Accepted
- Date: 2026-12-10

## Context

The plan says the till must keep selling when the internet drops ("Works offline where it
matters", at least 24 hours offline). Shops in Nepal see power and network cuts. The full design
(PowerSync syncing Postgres to on-device SQLite) is planned for a later phase. We want offline
selling now, without new infrastructure and without database changes.

The server already makes each sale atomic (order, VAT, payments and stock movements in one
transaction) and idempotent (`Idempotency-Key`), so a sale can safely be sent more than once.

## Decision

- **Service worker** (`apps/web/sw/sw.js`, emitted by a small Vite plugin with the list of
  built files): precaches the app shell; network-first with a 4 s timeout for the few API reads
  the till needs (locations, catalog, balances, lookups, customers), falling back to the last
  good answer. It never handles non-GET requests, never caches `/v1/auth/*`,
  `/v1/onboarding/*` or `/health/*`, and caches only 200 answers. The API cache is cleared on
  sign-in and sign-out. Registered in production builds only. No inline scripts (CSP intact).
- **Device copy of the catalog** (IndexedDB, `ims-offline`): the POS downloads the styles,
  variants, prices, barcodes and the location's balances, refreshed every 5 minutes while
  online. Scanning and search use it when offline.
- **Sale queue** (IndexedDB): every basket gets a UUIDv7 id made on the device, used as the
  `Idempotency-Key`. When the device is offline, or the request fails with a network or gateway
  error (0, 502, 503, 504), the sale is saved on the device and a **provisional receipt** is
  printed. Totals use the shared VAT helpers, so they match the server to the paisa. A sync loop
  (on the `online` event, at sign-in and every 30 s, plus "Sync now") sends queued sales
  oldest first with the same key. The sale's note records when it was really sold.
- **Refused sales are kept**: if the server refuses a queued sale (for example
  `INSUFFICIENT_STOCK` because another till sold the last pair), the sale moves to a
  **Needs attention** list on the Sales page for a manager, who can send it again (after fixing
  stock) or remove it after handling it another way. Nothing is dropped automatically.
- **Session**: tokens stay in HttpOnly cookies. The device remembers only the signed-in user's
  profile (name, shop, roles) in `localStorage` so the till opens offline. Queued sales sync
  only for the same shop and the same user, after the server accepts the session again. On
  sign-out the app tries to sync, warns if sales are still waiting, keeps unsynced sales on the
  device (they sync at the same person's next sign-in) and deletes the catalog copy, synced
  history and API cache.

## Alternatives

- **PowerSync or ElectricSQL** (Postgres to on-device SQLite): full two-way sync, offline
  counts and receiving. More infrastructure and a sync service to run on a self-hosted server.
  Planned for phase 2 or later; this queue is compatible with it because the server API does not
  change.
- **Background Sync API** in the service worker: not available in every browser (Safari,
  Firefox), so the app runs its own sync loop instead.
- **Block selling offline**: simplest and safest for stock accuracy, but loses sales during
  outages, which the plan rules out.

## Consequences

- The server needs no change and no migration. A replayed sale is answered from the
  idempotency record (`Idempotent-Replayed: true`) and never moves stock twice.
- The sale's server time is the sync time; the real sale time is in its note. Reports group
  by server time, so a sale made at 23:50 and synced the next morning lands on the next day.
- Two offline tills can sell the same last pair; the second sale goes to Needs attention,
  as the plan requires ("raise a task for the manager instead of hiding it").
- **At-rest risk on shared devices**: the catalog copy (product names, prices, stock) and
  queued sales (items, amounts, customer id, payment references) are stored unencrypted in the
  browser profile. No tokens, passwords or card data are stored. Shops should use a dedicated
  browser profile or device for the till, with a device lock. Encrypting the IndexedDB data is
  a possible later improvement.

## Limits

- Target: at least 24 hours offline. The queue has no size cap; IndexedDB holds far more than a
  day of sales.
- Card payments offline are **not supported**: card readers need their provider's offline mode
  (Stripe or Adyen, later). Offline, cash is recorded as normal; QR wallets (eSewa, Khalti,
  Fonepay) are recorded with their reference as **pending** confirmation and checked when synced.
- The device copy holds at most 200 styles and 500 balance rows per location (current API
  page limits); a notice shows when a shop is larger. Pagination comes with the sync service.
- Customers can be chosen offline only from answers the device saw while online; new
  customers cannot be created offline.
- Only the POS works offline. Back-office pages show the last cached data or an offline error.
