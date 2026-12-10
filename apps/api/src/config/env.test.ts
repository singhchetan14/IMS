import { describe, expect, it } from 'vitest';
import { isHttpsSiteAddress, loadEnv } from './env';

describe('loadEnv', () => {
  const base = { DATABASE_URL: 'postgres://u:p@localhost/db', JWT_SECRET: 'x'.repeat(32) };

  it('fails fast on a short JWT secret', () => {
    expect(() => loadEnv({ ...base, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('defaults to secure cookies in production only', () => {
    expect(loadEnv({ ...base, NODE_ENV: 'production' }).COOKIE_SECURE).toBe(true);
    expect(loadEnv({ ...base, NODE_ENV: 'development' }).COOKIE_SECURE).toBe(false);
  });

  it('splits CORS origins', () => {
    expect(
      loadEnv({ ...base, CORS_ORIGINS: 'https://a.example, https://b.example' }).CORS_ORIGINS,
    ).toEqual(['https://a.example', 'https://b.example']);
  });

  it('derives secure cookies from the site address (SEC-20)', () => {
    const prod = { ...base, NODE_ENV: 'production' };
    expect(loadEnv({ ...prod, SITE_ADDRESS: ':8080', COOKIE_SECURE: '' }).COOKIE_SECURE).toBe(
      false,
    );
    expect(loadEnv({ ...prod, SITE_ADDRESS: 'shop.example.com.np' }).COOKIE_SECURE).toBe(true);
    expect(loadEnv({ ...prod, SITE_ADDRESS: ':8080', COOKIE_SECURE: 'true' }).COOKIE_SECURE).toBe(
      true,
    );
    expect(() =>
      loadEnv({ ...prod, SITE_ADDRESS: 'shop.example.com.np', COOKIE_SECURE: 'false' }),
    ).toThrow(/COOKIE_SECURE/);
  });

  it('tells HTTPS site addresses from plain HTTP ones', () => {
    for (const a of ['shop.example.com', 'https://ims.example.np', 'ims.example.np:443']) {
      expect(isHttpsSiteAddress(a), a).toBe(true);
    }
    for (const a of [':8080', 'localhost', 'http://shop.example.com', '192.168.1.20', '[::1]:80']) {
      expect(isHttpsSiteAddress(a), a).toBe(false);
    }
  });

  it('accepts previous JWT secrets for rotation, each at least 32 characters', () => {
    const env = loadEnv({ ...base, JWT_PREVIOUS_SECRETS: `${'a'.repeat(32)}, ${'b'.repeat(40)}` });
    expect(env.JWT_PREVIOUS_SECRETS).toEqual(['a'.repeat(32), 'b'.repeat(40)]);
    expect(() => loadEnv({ ...base, JWT_PREVIOUS_SECRETS: 'short' })).toThrow(
      /JWT_PREVIOUS_SECRETS/,
    );
  });

  it('needs SMTP_URL for the smtp mail transport', () => {
    expect(() => loadEnv({ ...base, MAIL_TRANSPORT: 'smtp' })).toThrow(/SMTP_URL/);
  });

  it('treats an empty audit anchor key as unset and refuses a short one', () => {
    expect(loadEnv({ ...base, AUDIT_ANCHOR_KEY: '' }).AUDIT_ANCHOR_KEY).toBeUndefined();
    expect(() => loadEnv({ ...base, AUDIT_ANCHOR_KEY: 'short' })).toThrow(/AUDIT_ANCHOR_KEY/);
  });
});
