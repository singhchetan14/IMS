import { describe, expect, it } from 'vitest';
import { createScanGate, normalizeCode } from './scan';

describe('normalizeCode', () => {
  it('trims spaces and control characters', () => {
    expect(normalizeCode(' 4006381333931\n')).toBe('4006381333931');
    expect(normalizeCode('SKU 42\t')).toBe('SKU42');
    expect(normalizeCode('   ')).toBeNull();
    expect(normalizeCode('x'.repeat(65))).toBeNull();
  });
});

describe('createScanGate', () => {
  it('drops repeats of the same code within the window, keeps new codes', () => {
    const gate = createScanGate(1000);
    expect(gate('A', 0)).toBe(true);
    expect(gate('A', 200)).toBe(false);
    expect(gate('A', 900)).toBe(false); // still in view: window slides
    expect(gate('B', 950)).toBe(true);
    expect(gate('B', 2500)).toBe(true); // after a pause the same code counts again
  });
});
