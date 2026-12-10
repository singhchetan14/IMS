import { describe, expect, it } from 'vitest';
import { verificationMessage } from './Audit';

describe('verificationMessage', () => {
  it('explains each outcome in plain words', () => {
    expect(verificationMessage({ valid: true, checked: 4 })).toBe(
      'All 4 events check out. Nothing has been changed.',
    );
    expect(
      verificationMessage({ valid: true, checked: 4, anchors: { status: 'ok', checked: 2 } }),
    ).toMatch(/Confirmed against 2 saved checkpoints\.$/);
    expect(verificationMessage({ valid: false, checked: 3, brokenAtSeq: 4 })).toMatch(
      /altered at event #4/,
    );
    expect(
      verificationMessage({
        valid: false,
        checked: 9,
        anchors: { status: 'mismatch', checked: 3, mismatchAtSeq: 7 },
      }),
    ).toMatch(/checkpoint at event #7/);
    expect(
      verificationMessage({ valid: false, checked: 9, anchors: { status: 'invalid', checked: 0 } }),
    ).toMatch(/checkpoints were edited/);
  });
});
