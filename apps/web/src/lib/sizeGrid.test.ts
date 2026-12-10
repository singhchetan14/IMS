import { describe, expect, it } from 'vitest';
import { splitList, variantsFromForm } from './sizeGrid';

describe('splitList', () => {
  it('splits on commas and drops blanks and duplicates', () => {
    expect(splitList('Black, white, ,Black ,Red')).toEqual(['Black', 'white', 'Red']);
  });
});

describe('variantsFromForm', () => {
  it('builds colour × size × width variants with SKUs', () => {
    const v = variantsFromForm({
      code: 'run100',
      colors: 'Black, White',
      sizes: ['40', '41'],
      widths: '',
    });
    expect(v).toHaveLength(4);
    expect(v[0]).toEqual({ sku: 'RUN100-BLA-40', color: 'Black', size: '40' });
  });

  it('includes widths when given', () => {
    const v = variantsFromForm({ code: 'X1', colors: 'Red', sizes: ['42'], widths: 'M, W' });
    expect(v.map((x) => x.sku)).toEqual(['X1-RED-42-M', 'X1-RED-42-W']);
  });

  it('returns nothing until code, a colour and a size are given', () => {
    expect(variantsFromForm({ code: '', colors: 'Red', sizes: ['42'], widths: '' })).toEqual([]);
    expect(variantsFromForm({ code: 'X', colors: '', sizes: ['42'], widths: '' })).toEqual([]);
    expect(variantsFromForm({ code: 'X', colors: 'Red', sizes: [], widths: '' })).toEqual([]);
  });
});
