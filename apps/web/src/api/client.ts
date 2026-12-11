import type { ApiErrorBody, ErrorCode } from '@ims/shared';

/** Error thrown for any non-2xx API response, carrying the stable error code. */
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
  headers?: Record<string, string>;
  /** Set for writes that must happen once even if retried (stock movements). */
  idempotencyKey?: string;
  signal?: AbortSignal;
}

type Fetch = typeof fetch;

export interface ApiClientConfig {
  baseUrl?: string;
  fetch?: Fetch;
  /** Called when the session cannot be refreshed: the app sends the user to sign in. */
  onSessionExpired?: () => void;
}

const NO_REFRESH = [
  '/v1/auth/login',
  '/v1/auth/refresh',
  '/v1/auth/logout',
  '/v1/auth/mfa/verify',
  '/v1/onboarding/signup',
];

export function createApiClient(config: ApiClientConfig = {}) {
  const baseUrl = config.baseUrl ?? '';
  const doFetch: Fetch = config.fetch ?? ((...args) => fetch(...args));
  let refreshing: Promise<boolean> | null = null;

  async function send(path: string, opts: RequestOptions): Promise<Response> {
    const method = opts.method ?? 'GET';
    const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
    if (method !== 'GET') headers['X-Requested-With'] = 'ims';
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
    try {
      return await doFetch(`${baseUrl}${path}`, {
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

  /** One refresh at a time, shared by every request that got a 401 meanwhile. */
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
    if (res.status === 401 && !NO_REFRESH.includes(path)) {
      if (await refresh()) {
        res = await send(path, opts);
      }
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
    post: <T>(path: string, body?: unknown, extra: Omit<RequestOptions, 'method' | 'body'> = {}) =>
      request<T>(path, { ...extra, method: 'POST', body }),
    patch: <T>(path: string, body?: unknown, extra: Omit<RequestOptions, 'method' | 'body'> = {}) =>
      request<T>(path, { ...extra, method: 'PATCH', body }),
    put: <T>(path: string, body?: unknown, extra: Omit<RequestOptions, 'method' | 'body'> = {}) =>
      request<T>(path, { ...extra, method: 'PUT', body }),
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export type ApiClient = ReturnType<typeof createApiClient>;

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/** Builds a query string, skipping empty values. */
export function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}
