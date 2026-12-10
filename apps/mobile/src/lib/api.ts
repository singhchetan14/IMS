import type { ApiErrorBody, ErrorCode } from '@ims/shared';

/**
 * The phone's API client. It mirrors the web client (apps/web/src/api/client.ts):
 * - Sessions are the same HttpOnly cookies the web app uses. React Native's fetch keeps them in
 *   the platform cookie store (NSHTTPCookieStorage on iOS, the OkHttp cookie jar on Android), so
 *   no token ever touches JavaScript storage.
 * - Every state-changing request sends `X-Requested-With: ims` (the API's anti-forgery header).
 * - A 401 triggers one shared refresh, then one retry.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK',
    message: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Set for writes that must happen once even if retried (stock movements, count postings). */
  idempotencyKey?: string;
  signal?: AbortSignal;
}

type Fetch = typeof fetch;

export interface ApiClientConfig {
  baseUrl: string;
  fetch?: Fetch;
  /** Called when the session cannot be refreshed: the app goes back to sign in. */
  onSessionExpired?: () => void;
}

/** Calls that must never trigger a refresh (they are how a session starts or ends). */
const NO_REFRESH = new Set([
  '/v1/auth/login',
  '/v1/auth/refresh',
  '/v1/auth/logout',
  '/v1/auth/mfa/verify',
]);

export const CSRF_HEADER = 'X-Requested-With';
export const CSRF_VALUE = 'ims';

export function createApiClient(config: ApiClientConfig) {
  const doFetch: Fetch = config.fetch ?? ((...args) => fetch(...args));
  let refreshing: Promise<boolean> | null = null;

  async function send(path: string, opts: RequestOptions): Promise<Response> {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (method !== 'GET') headers[CSRF_HEADER] = CSRF_VALUE;
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
    try {
      return await doFetch(`${config.baseUrl}${path}`, {
        method,
        headers,
        credentials: 'include',
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: opts.signal,
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check your connection.');
    }
  }

  function refresh(): Promise<boolean> {
    refreshing ??= send('/v1/auth/refresh', { method: 'POST' })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    let res = await send(path, opts);
    if (res.status === 401 && !NO_REFRESH.has(path)) {
      if (await refresh()) res = await send(path, opts);
      if (res.status === 401) config.onSessionExpired?.();
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const data: unknown = text ? safeJson(text) : undefined;
    if (!res.ok) {
      const err = (data as ApiErrorBody | undefined)?.error;
      throw new ApiError(
        res.status,
        err?.code ?? 'INTERNAL',
        err?.message ?? `Request failed (${res.status})`,
        err?.details,
        err?.requestId,
      );
    }
    return data as T;
  }

  return {
    request,
    get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
    post: <T>(path: string, body?: unknown, extra: Pick<RequestOptions, 'idempotencyKey'> = {}) =>
      request<T>(path, { ...extra, method: 'POST', body }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Builds a query string, skipping empty values. */
export function qs(params: Record<string, string | number | undefined | null>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

/** A message a person can act on, for any error thrown by the client. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return 'Something went wrong. Please try again.';
}
