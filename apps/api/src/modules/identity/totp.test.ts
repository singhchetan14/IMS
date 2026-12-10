import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, matchTotp, otpauthUri, timeStep } from './totp';

// RFC 6238 Appendix B (SHA-1 rows): secret "12345678901234567890", 8 digits.
const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');
const VECTORS: [number, string][] = [
  [59, '94287082'],
  [1111111109, '07081804'],
  [1111111111, '14050471'],
  [1234567890, '89005924'],
  [2000000000, '69279037'],
  [20000000000, '65353130'],
];

describe('TOTP (RFC 6238)', () => {
  it.each(VECTORS)('matches the RFC test vector at T=%i', (seconds, expected) => {
    expect(hotp(RFC_SECRET, Math.floor(seconds / 30), 8)).toBe(expected);
  });

  it('matches RFC 4226 HOTP vectors', () => {
    expect([0, 1, 2, 9].map((c) => hotp(RFC_SECRET, c))).toEqual([
      '755224',
      '287082',
      '359152',
      '520489',
    ]);
  });

  it('round-trips base32', () => {
    expect(base32Encode(RFC_SECRET)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq')).toEqual(RFC_SECRET);
  });

  it('accepts one step of drift and never a step at or before the last used one', () => {
    const at = 1_800_000_000_000;
    const step = timeStep(at);
    const code = hotp(RFC_SECRET, step);
    expect(matchTotp(RFC_SECRET, code, { atMs: at })).toBe(step);
    expect(matchTotp(RFC_SECRET, hotp(RFC_SECRET, step - 1), { atMs: at })).toBe(step - 1);
    expect(matchTotp(RFC_SECRET, hotp(RFC_SECRET, step - 2), { atMs: at })).toBeNull();
    expect(matchTotp(RFC_SECRET, code, { atMs: at, afterStep: step })).toBeNull();
  });

  it('builds an otpauth URI authenticator apps understand', () => {
    const uri = otpauthUri('ABC', 'asha@example.com', 'IMS sole-mates');
    expect(uri).toMatch(
      /^otpauth:\/\/totp\/IMS%20sole-mates%3Aasha%40example\.com\?secret=ABC&issuer=IMS/,
    );
  });
});
