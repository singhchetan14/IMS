/**
 * Registers the service worker (production builds only), which keeps the app shell and the
 * till's last API answers on the device so the POS opens without internet.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err: unknown) => {
      console.warn('Service worker registration failed', err);
    });
  });
}

/** Asks the service worker to forget cached API answers (sign-in, sign-out). */
export async function clearApiCache(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') await caches.delete('ims-api');
  } catch {
    // Cache storage unavailable: nothing to clear.
  }
}
