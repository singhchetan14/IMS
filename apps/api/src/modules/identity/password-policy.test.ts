import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env';
import { loadCommonPasswords, PasswordPolicyService } from './password-policy.service';

const ctx = { email: 'ana.shrestha@example.com', tenantSlug: 'sole-mates' };
const policy = (breach = false) =>
  new PasswordPolicyService({ PASSWORD_BREACH_API: breach } as unknown as Env);

describe('PasswordPolicyService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the bundled common-password list without the attribution header', () => {
    const list = loadCommonPasswords();
    expect(list.size).toBeGreaterThan(9_000);
    expect(list.has('password')).toBe(true);
    expect([...list].some((p) => p.startsWith('#'))).toBe(false);
  });

  it('rejects common passwords, ignoring case and surrounding spaces', async () => {
    await expect(policy().assertAcceptable('Unbelievable ', ctx)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it('rejects a password equal to the email, its name part or the shop ID', () => {
    expect(policy().localProblem('ana.shrestha@example.com', ctx)).toMatch(/email or shop ID/);
    expect(policy().localProblem('ANA.SHRESTHA', ctx)).toMatch(/email or shop ID/);
    expect(policy().localProblem('sole-mates', ctx)).toMatch(/email or shop ID/);
  });

  it('accepts a long unique passphrase without calling the network by default', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(policy().assertAcceptable('momo and chiya at dawn', ctx)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a breached password when the breach check is on, sending only a hash prefix', async () => {
    const password = 'momo and chiya at dawn';
    const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase();
    const fetchMock = vi.fn(
      async () => new Response(`0000000000000000000000000000000000A:0\r\n${sha1.slice(5)}:42\r\n`),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(policy(true).assertAcceptable(password, ctx)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`);
    expect(url).not.toContain(sha1.slice(5));
  });

  it('fails open when the breach API cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('offline'))),
    );
    await expect(
      policy(true).assertAcceptable('momo and chiya at dawn', ctx),
    ).resolves.toBeUndefined();
  });
});
