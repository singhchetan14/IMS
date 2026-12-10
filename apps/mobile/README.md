# IMS staff app (`@ims/mobile`)

A phone app for shop and stockroom staff, built with Expo (SDK 58, React Native 0.88,
expo-router). It talks to the same API as the web app and uses the same sign-in.

| Screen      | What it does                                                    | API                                                                             |
| ----------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Sign in     | Shop ID, email, password, then the 2-step code if it is on      | `POST /v1/auth/login`, `POST /v1/auth/mfa/verify`, `GET /v1/auth/me`            |
| Home        | Today's sales, low-stock count and items, deliveries due        | `GET /v1/dashboard/today`                                                       |
| Scan        | Scan a box (or type a code) to see the item and stock per place | `GET /v1/catalog/lookup/:code`, `GET /v1/inventory/balances`                    |
| Receive     | Pick where a delivery goes, scan each box, save                 | `POST /v1/inventory/movements` (reason `receipt`, one Idempotency-Key per line) |
| Counts      | Open a count that is being counted, scan pairs, finish counting | `GET /v1/counts`, `GET /v1/counts/:id`, `POST …/lines`, `POST …/submit`         |
| Low stock   | Items at or below their reorder point                           | `GET /v1/replenishment/low-stock`                                               |
| Snap to add | Scaffold: takes a photo of a new box; nothing is uploaded yet   | (none yet)                                                                      |

Creating, reviewing and posting counts, ordering, selling and setting up products stay in
the web app for now.

## Run it

```bash
pnpm install
pnpm --filter @ims/shared build
cp apps/mobile/.env.example apps/mobile/.env     # set EXPO_PUBLIC_API_URL
pnpm dev:mobile                                  # then open in Expo Go or a dev build
```

- `EXPO_PUBLIC_API_URL` must be `https://` in release builds. In development only, plain
  `http://` is allowed to a local-network address (for example your laptop's
  `http://192.168.1.20:3000` while `pnpm dev` runs, or `http://10.0.2.2:3000` from the Android
  emulator). The app refuses anything else and says why on the sign-in screen.
- The API's `COOKIE_SECURE` must be `false` for plain-http development, as for the web app.
- Barcode scanning needs a real camera; on an emulator type the code instead.

## Security

- **Sessions are cookies, not tokens in JavaScript.** The API sets HttpOnly cookies; React
  Native's `fetch` keeps them in the platform cookie store (iOS `NSHTTPCookieStorage`, Android's
  OkHttp cookie jar). The app never reads or stores them.
- Every write sends `X-Requested-With: ims`, the API's anti-forgery header.
- **The only data the app stores** is the last shop ID and email, in `expo-secure-store`
  (Keychain / Keystore, this device only), so staff do not retype them. No passwords, codes or
  stock data are kept on the phone. AsyncStorage is not used.
- Stock receipts carry a UUIDv7 Idempotency-Key per line, made from the platform's secure
  random source, so a retry after a dropped connection never records boxes twice.
- `EXPO_PUBLIC_*` values are compiled into the app. Never put a secret in one.
- The camera is the only permission requested; microphone and photo-library access are
  switched off in `app.json`.

## Checks

```bash
pnpm --filter @ims/mobile typecheck
pnpm --filter @ims/mobile test          # Vitest, plain-TypeScript logic in src/lib
pnpm --filter @ims/mobile export:smoke  # bundles the Android app with Metro (~15 s)
```

CI runs all three in the `mobile` job. The unit tests cover the API client, address checks,
UUIDv7 keys, receiving lines, scanning, counts helpers, money and that every web string is
here with the same English and Nepali text. Screens are not tested automatically yet.

## Layout

```text
src/app/            expo-router screens: sign-in, and (app)/ tabs behind sign-in
src/components/     UI kit (48 dp touch targets, accessibility labels), barcode scanner
src/lib/            API client, session, i18n, config, pure helpers (unit tested)
metro.config.js     Metro for the pnpm workspace (resolves @ims/shared)
```

## Not done yet

- Store builds (EAS), app icons and splash screen, push notifications.
- Snap to add: reading the box label and prefilling a product.
- Offline receiving and counting (the web till's offline queue is the model to follow).
- Component tests for screens (jest-expo) and device end-to-end tests (Maestro or Detox).
