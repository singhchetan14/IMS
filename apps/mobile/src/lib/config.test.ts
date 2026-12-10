import { describe, expect, it } from 'vitest';
import { ApiUrlError, isLocalNetworkHost, resolveApiUrl } from './config';

describe('resolveApiUrl', () => {
  it('accepts https and strips trailing slashes', () => {
    expect(resolveApiUrl('https://ims.example.com/', { dev: false })).toBe(
      'https://ims.example.com',
    );
    expect(resolveApiUrl(' https://shop.example.np/api// ', { dev: false })).toBe(
      'https://shop.example.np/api',
    );
  });

  it('requires a value', () => {
    expect(() => resolveApiUrl(undefined, { dev: true })).toThrow(ApiUrlError);
    expect(() => resolveApiUrl('  ', { dev: true })).toThrow(/not set/);
  });

  it('rejects plain http in release builds, even on a LAN', () => {
    expect(() => resolveApiUrl('http://192.168.1.20:3000', { dev: false })).toThrow(/https/);
  });

  it('allows plain http in development only to local-network hosts', () => {
    expect(resolveApiUrl('http://192.168.1.20:3000', { dev: true })).toBe(
      'http://192.168.1.20:3000',
    );
    expect(resolveApiUrl('http://10.0.2.2:3000', { dev: true })).toBe('http://10.0.2.2:3000');
    expect(resolveApiUrl('http://laptop.local:3000', { dev: true })).toBe(
      'http://laptop.local:3000',
    );
    expect(() => resolveApiUrl('http://ims.example.com', { dev: true })).toThrow(/https/);
    expect(() => resolveApiUrl('http://8.8.8.8', { dev: true })).toThrow(/https/);
  });

  it('rejects other schemes, credentials, queries and garbage', () => {
    expect(() => resolveApiUrl('ftp://ims.example.com', { dev: true })).toThrow(ApiUrlError);
    expect(() => resolveApiUrl('https://user:pw@ims.example.com', { dev: false })).toThrow(
      /user name/,
    );
    expect(() => resolveApiUrl('https://ims.example.com/?x=1', { dev: false })).toThrow(/query/);
    expect(() => resolveApiUrl('not a url', { dev: false })).toThrow(/valid/);
  });
});

describe('isLocalNetworkHost', () => {
  it('knows the private ranges', () => {
    for (const h of [
      'localhost',
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.1',
      '192.168.0.5',
    ]) {
      expect(isLocalNetworkHost(h)).toBe(true);
    }
    for (const h of ['172.32.0.1', '172.15.0.1', '11.0.0.1', 'example.com', '192.169.0.1']) {
      expect(isLocalNetworkHost(h)).toBe(false);
    }
  });
});
