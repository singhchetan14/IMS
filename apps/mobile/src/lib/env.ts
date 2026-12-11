import { getRandomBytes } from 'expo-crypto';
import { ApiUrlError, resolveApiUrl } from './config';
import { uuidv7 } from './uuidv7';

/** The validated API address, or the reason it is unusable (shown on the sign-in screen). */
export const apiConfig: { url: string; error: null } | { url: null; error: string } = (() => {
  try {
    return { url: resolveApiUrl(process.env.EXPO_PUBLIC_API_URL, { dev: __DEV__ }), error: null };
  } catch (err) {
    return { url: null, error: err instanceof ApiUrlError ? err.message : String(err) };
  }
})();

/** A fresh Idempotency-Key from the platform's secure random source. */
export function newIdempotencyKey(): string {
  return uuidv7(getRandomBytes);
}
