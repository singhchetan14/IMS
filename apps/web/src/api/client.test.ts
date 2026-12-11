import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient, qs } from './client';

function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

type Call = [string, RequestInit];

describe('api client', () => {
  it('sends cookies and the anti-forgery header on writes only', async () => {
    const fetch = vi.fn(async () => json(200, { ok: true }));
    const api = createApiClient({ fetch });
    await api.get('/v1/catalog/styles');
    await api.post('/v1/inventory/locations', { code: 'A' });
    const [getUrl, getInit] = fetch.mock.calls[0] as unknown as Call;
    const [, postInit] = fetch.mock.calls[1] as unknown as Call;
    expect(getUrl).toBe('/v1/catalog/styles');
    expect(getInit.credentials).toBe('include');
    expect((getInit.headers as Record<string, string>)['X-Requested-With']).toBeUndefined();
    expect((postInit.headers as Record<string, string>)['X-Requested-With']).toBe('ims');
    expect(postInit.body).toBe('{"code":"A"}');
  });

  it('adds the Idempotency-Key header when given', async () => {
    const fetch = vi.fn(async () => json(201, {}));
    const api = createApiClient({ fetch });
    await api.post('/v1/inventory/movements', {}, { idempotencyKey: 'key-12345678' }); // gitleaks:allow (test value)
    const [, init] = fetch.mock.calls[0] as unknown as Call;
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('key-12345678');
  });

  it('refreshes the session once on 401 and retries the request', async () => {
    const responses = [json(401), json(200), json(200, { items: [1] })];
    const fetch = vi.fn(async () => responses.shift()!);
    const api = createApiClient({ fetch });
    const res = await api.get<{ items: number[] }>('/v1/catalog/styles');
    expect(res.items).toEqual([1]);
    const urls = fetch.mock.calls.map((c) => (c as unknown as Call)[0]);
    expect(urls).toEqual(['/v1/catalog/styles', '/v1/auth/refresh', '/v1/catalog/styles']);
    const [, refreshInit] = fetch.mock.calls[1] as unknown as Call;
    expect(refreshInit.method).toBe('POST');
    expect((refreshInit.headers as Record<string, string>)['X-Requested-With']).toBe('ims');
  });

  it('shares one refresh between parallel requests', async () => {
    let refreshes = 0;
    let authed = false;
    const fetch = vi.fn(async (url: string) => {
      if (url === '/v1/auth/refresh') {
        refreshes++;
        await new Promise((r) => setTimeout(r, 5));
        authed = true;
        return json(200);
      }
      return authed ? json(200, {}) : json(401);
    });
    const api = createApiClient({ fetch: fetch as unknown as typeof globalThis.fetch });
    await Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);
    expect(refreshes).toBe(1);
  });

  it('reports session expiry when refresh fails, and does not loop', async () => {
    const onSessionExpired = vi.fn();
    const fetch = vi.fn(async () =>
      json(401, { error: { code: 'UNAUTHENTICATED', message: 'Sign in required' } }),
    );
    const api = createApiClient({ fetch, onSessionExpired });
    await expect(api.get('/v1/auth/me')).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHENTICATED',
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onSessionExpired).toHaveBeenCalledOnce();
  });

  it('never tries to refresh for the login call itself', async () => {
    const fetch = vi.fn(async () =>
      json(401, { error: { code: 'UNAUTHENTICATED', message: 'Wrong' } }),
    );
    const api = createApiClient({ fetch });
    await expect(api.post('/v1/auth/login', {})).rejects.toBeInstanceOf(ApiError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('turns API errors into ApiError with code and details', async () => {
    const fetch = vi.fn(async () =>
      json(409, {
        error: {
          code: 'INSUFFICIENT_STOCK',
          message: 'Not enough',
          details: { available: 2 },
          requestId: 'r1',
        },
      }),
    );
    const api = createApiClient({ fetch });
    const err = await api.post('/v1/inventory/movements', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 409,
      code: 'INSUFFICIENT_STOCK',
      details: { available: 2 },
      requestId: 'r1',
    });
  });

  it('reports network failures clearly', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const api = createApiClient({ fetch });
    await expect(api.get('/x')).rejects.toMatchObject({ code: 'NETWORK', status: 0 });
  });

  it('builds query strings without empty values', () => {
    expect(qs({ q: 'run', limit: 10, locationId: '', x: undefined })).toBe('?q=run&limit=10');
    expect(qs({})).toBe('');
  });
});
