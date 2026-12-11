import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient, errorMessage, qs } from './api';

function res(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

describe('mobile API client', () => {
  it('sends cookies, the anti-forgery header on writes, and the idempotency key', async () => {
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(res(201, { ok: true })));
    const api = createApiClient({ baseUrl: 'https://ims.example.com', fetch });
    await api.post('/v1/inventory/movements', { a: 1 }, { idempotencyKey: 'k-12345678' });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://ims.example.com/v1/inventory/movements');
    expect(init.credentials).toBe('include');
    expect(init.headers['X-Requested-With']).toBe('ims');
    expect(init.headers['Idempotency-Key']).toBe('k-12345678');
    expect(init.body).toBe('{"a":1}');

    await api.get('/v1/auth/me');
    expect(fetch.mock.calls[1]![1].headers['X-Requested-With']).toBeUndefined();
  });

  it('refreshes once on 401 and retries', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(res(401))
      .mockResolvedValueOnce(res(200, { user: {} }))
      .mockResolvedValueOnce(res(200, { items: [] }));
    const api = createApiClient({ baseUrl: '', fetch });
    await expect(api.get('/v1/counts')).resolves.toEqual({ items: [] });
    expect(fetch.mock.calls.map((c) => c[0])).toEqual([
      '/v1/counts',
      '/v1/auth/refresh',
      '/v1/counts',
    ]);
  });

  it('reports an expired session when refresh fails', async () => {
    const onSessionExpired = vi.fn();
    const fetch = vi.fn().mockResolvedValueOnce(res(401)).mockResolvedValueOnce(res(401));
    const api = createApiClient({ baseUrl: '', fetch, onSessionExpired });
    await expect(api.get('/v1/counts')).rejects.toBeInstanceOf(ApiError);
    expect(onSessionExpired).toHaveBeenCalledOnce();
  });

  it('never refreshes the sign-in calls', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        res(401, { error: { code: 'UNAUTHENTICATED', message: 'Wrong email or password' } }),
      );
    const api = createApiClient({ baseUrl: '', fetch });
    await expect(api.post('/v1/auth/login', {})).rejects.toThrow('Wrong email or password');
    await expect(api.post('/v1/auth/mfa/verify', {})).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('turns network failures into a readable error', async () => {
    const api = createApiClient({
      baseUrl: '',
      fetch: vi.fn().mockRejectedValue(new TypeError('x')),
    });
    const err = await api.get('/v1/x').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('NETWORK');
    expect(errorMessage(err)).toMatch(/connection/);
    expect(errorMessage(new Error('boom'))).toMatch(/Something went wrong/);
  });

  it('builds query strings without empty values', () => {
    expect(qs({ variantId: 'a b', locationId: undefined, limit: 5, q: '' })).toBe(
      '?variantId=a%20b&limit=5',
    );
    expect(qs({})).toBe('');
  });
});
