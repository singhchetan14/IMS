/**
 * Where the app finds the IMS API. Set EXPO_PUBLIC_API_URL at build time (Expo inlines
 * EXPO_PUBLIC_* variables into the bundle, so never put a secret in one).
 *
 * Release builds must use HTTPS: session cookies are Secure and travel with every request.
 * Plain HTTP is allowed only in development and only to a local-network address, so a phone
 * can reach `pnpm dev` running on a laptop on the same Wi-Fi.
 */
export class ApiUrlError extends Error {
  override name = 'ApiUrlError';
}

const PRIVATE_IPV4 = [
  /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/,
  /^192\.168\.\d{1,3}\.\d{1,3}$/,
  /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/,
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/,
];

/** True for localhost, the Android emulator's host alias, *.local and private IPv4 addresses. */
export function isLocalNetworkHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '10.0.2.2' || h.endsWith('.local')) return true;
  return PRIVATE_IPV4.some((re) => re.test(h));
}

/** Validates the configured API address and returns it without a trailing slash. */
export function resolveApiUrl(raw: string | undefined, opts: { dev: boolean }): string {
  const value = raw?.trim();
  if (!value) {
    throw new ApiUrlError('EXPO_PUBLIC_API_URL is not set. See apps/mobile/README.md.');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ApiUrlError(`EXPO_PUBLIC_API_URL is not a valid address: ${value}`);
  }
  if (url.username || url.password) {
    throw new ApiUrlError('EXPO_PUBLIC_API_URL must not contain a user name or password.');
  }
  if (url.search || url.hash) {
    throw new ApiUrlError('EXPO_PUBLIC_API_URL must not contain a query or fragment.');
  }
  if (url.protocol === 'http:') {
    if (!opts.dev || !isLocalNetworkHost(url.hostname)) {
      throw new ApiUrlError(
        'EXPO_PUBLIC_API_URL must use https:// (plain http is allowed only in development, to a local-network address).',
      );
    }
  } else if (url.protocol !== 'https:') {
    throw new ApiUrlError('EXPO_PUBLIC_API_URL must start with https://');
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}
