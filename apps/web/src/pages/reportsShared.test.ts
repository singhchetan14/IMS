import { describe, expect, it } from 'vitest';
import { csvHref, monthStart, percent, rowLabel } from './reportsShared';

describe('reports helpers', () => {
  it('builds labels, percentages and CSV links', () => {
    expect(monthStart('2026-12-10')).toBe('2026-12-01');
    expect(percent(33.33)).toBe('33.3%');
    expect(percent(null)).toBe('—');
    const base = {
      key: 'k',
      styleCode: 'R',
      styleName: 'Runner',
      sku: null,
      color: null,
      size: null,
      opening: 0,
      received: 0,
      sold: 0,
      closing: 0,
      sellThroughPercent: null,
    };
    expect(rowLabel(base)).toBe('Runner');
    expect(rowLabel({ ...base, color: 'Black' })).toBe('Runner · Black');
    expect(rowLabel({ ...base, styleName: null, size: '42' })).toBe('Size 42');
    expect(
      csvHref('', '/v1/reports/sell-through', { from: '2026-12-01', locationId: undefined }),
    ).toBe('/v1/reports/sell-through?from=2026-12-01&format=csv');
  });
});
