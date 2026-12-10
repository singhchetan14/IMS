import { describe, expect, it } from 'vitest';
import { bsDate, bsOfIsoDate, dateTimeBoth, nepalToday } from './dates';

describe('date display', () => {
  it('shows BS next to AD in Nepal time', () => {
    expect(bsDate('2024-04-13T06:00:00Z')).toBe('2081 Baisakh 1');
    expect(bsDate('2024-04-13T06:00:00Z', 'ne')).toBe('२०८१ वैशाख १');
    const both = dateTimeBoth('2024-04-13T06:00:00Z');
    expect(both).toContain('13 Apr 2024');
    expect(both).toContain('11:45');
    expect(both).toContain('(BS 2081 Baisakh 1)');
  });

  it('marks provisional years and converts filter dates', () => {
    expect(bsDate('2029-01-01T06:00:00Z')).toMatch(/\*$/);
    expect(bsOfIsoDate('2025-10-02')).toBe('2082 Asoj 16');
    expect(bsOfIsoDate('nope')).toBe('');
  });

  it("knows today's date in Nepal", () => {
    expect(nepalToday(new Date('2026-12-10T18:30:00Z'))).toBe('2026-12-11');
    expect(nepalToday(new Date('2026-12-10T18:00:00Z'))).toBe('2026-12-10');
  });
});
