/* IMS service worker: offline app shell and network-first API reads for the till.
 * Plain JavaScript (no build step). The build injects the precache list and a version.
 * Rules (see docs/adr/0006-offline-pos.md):
 *  - Never touches non-GET requests: sales are queued by the app in IndexedDB instead.
 *  - Never caches auth endpoints, or any response that sets a cookie or is not 200.
 *  - API answers live in one cache ("ims-api") that the app clears on sign-in and sign-out.
 */
/// <reference lib="webworker" />
/* eslint-disable no-undef */

const VERSION = '__IMS_SW_VERSION__';
const PRECACHE = /** @type {string[]} */ (JSON.parse('__IMS_PRECACHE__'));
const SHELL_CACHE = `ims-shell-${VERSION}`;
const API_CACHE = 'ims-api';
const API_TIMEOUT_MS = 4000;

/** API reads the till needs offline. Everything else under /v1 goes straight to the network. */
const API_READS = [
  /^\/v1\/inventory\/locations$/,
  /^\/v1\/inventory\/balances$/,
  /^\/v1\/catalog\/styles$/,
  /^\/v1\/catalog\/styles\/[0-9a-f-]{36}$/,
  /^\/v1\/catalog\/lookup\/[^/]+$/,
  /^\/v1\/customers$/,
];
const NEVER = [/^\/v1\/auth\//, /^\/v1\/onboarding\//, /^\/health\//];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(['/', ...PRECACHE]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('ims-shell-') && k !== SHELL_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname;

  if (NEVER.some((re) => re.test(path))) return;

  if (path.startsWith('/v1/')) {
    if (API_READS.some((re) => re.test(path))) event.respondWith(networkFirst(request));
    return;
  }

  // Page navigations: the single-page app's index.html, fresh when online.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            void caches.open(SHELL_CACHE).then((c) => c.put('/', copy));
          }
          return res;
        })
        .catch(() => caches.match('/', { cacheName: SHELL_CACHE }).then((r) => r || offlinePage())),
    );
    return;
  }

  // Built assets have content hashes: cache first.
  event.respondWith(
    caches.match(request, { cacheName: SHELL_CACHE }).then(
      (hit) =>
        hit ||
        fetch(request).then((res) => {
          if (res.ok && path.startsWith('/assets/')) {
            const copy = res.clone();
            void caches.open(SHELL_CACHE).then((c) => c.put(request, copy));
          }
          return res;
        }),
    ),
  );
});

/** Network first with a timeout; the last good answer when offline. */
async function networkFirst(request) {
  const cache = await caches.open(API_CACHE);
  try {
    const res = await withTimeout(fetch(request), API_TIMEOUT_MS);
    if (res.status === 200 && !res.headers.has('set-cookie')) {
      await cache.put(request, res.clone());
    }
    return res;
  } catch {
    const hit = await cache.match(request);
    if (hit) return hit;
    return new Response(
      JSON.stringify({
        error: { code: 'NETWORK', message: 'Offline and not saved on this device' },
      }),
      { status: 503, headers: { 'content-type': 'application/json' } },
    );
  }
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function offlinePage() {
  return new Response(
    '<!doctype html><title>IMS</title><p>Offline. Open IMS once while online.</p>',
    {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    },
  );
}
