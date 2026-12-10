import { describe, expect, it } from 'vitest';
import { errorReportCsv, fileProblem, remap } from './importShared';

describe('import helpers', () => {
  it('writes a formula-safe error report', () => {
    const csv = errorReportCsv([{ line: 3, field: 'name', message: '=HYPERLINK("x")' }]);
    expect(csv).toBe('Line,Column,Problem\r\n3,name,"\'=HYPERLINK(""x"")"\r\n');
  });

  it('accepts CSV files up to 2 MB only', () => {
    expect(fileProblem({ name: 'stock.csv', size: 1000 })).toBeNull();
    expect(fileProblem({ name: 'stock.xlsx', size: 1000 })).toMatch(/CSV/);
    expect(fileProblem({ name: 'stock.csv', size: 3 * 1024 * 1024 })).toMatch(/2 MB/);
  });

  it('uses each column for one field only', () => {
    expect(remap({ name: 0, color: 1 }, 'color', 0)).toEqual({ name: null, color: 0 });
    expect(remap({ name: 0, color: 1 }, 'color', null)).toEqual({ name: 0, color: null });
  });
});
