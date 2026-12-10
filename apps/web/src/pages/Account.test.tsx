import { describe, expect, it } from 'vitest';
import { qrPath } from '../components/QrCode';
import { groupSecret } from './Account';

describe('two-factor helpers', () => {
  it('groups the secret in fours for typing', () => {
    expect(groupSecret('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP')).toBe(
      'JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP',
    );
  });

  it('draws an otpauth URI as a square QR code', () => {
    const { size, d } = qrPath('otpauth://totp/IMS%20Shop:owner%40example.com?secret=JBSWY3DP');
    expect(size).toBeGreaterThanOrEqual(21);
    expect((size - 17) % 4).toBe(0);
    expect(d.startsWith('M0 0h1v1h-1z')).toBe(true); // finder pattern corner
  });
});
