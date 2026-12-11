import { createApiClient } from './client';

export * from './client';
export * from './types';

/** The app's single API client. Session expiry sends the user to the sign-in page. */
export const api = createApiClient({
  baseUrl: (import.meta.env.VITE_API_URL as string | undefined) ?? '',
  onSessionExpired: () => {
    if (!['/signin', '/signup'].includes(window.location.pathname)) {
      window.location.assign('/signin');
    }
  },
});
