import { describe, expect, it } from 'vitest';
import type { Style } from '../api';
import { newSizeVariants, styleChanges, styleToForm } from './productEditShared';

const style: Style = {
  id: 's1',
  code: 'RUN',
  name: 'Runner',
  brand: 'Himal Trek',
  category: null,
  sizeSystem: 'EU',
  priceMinor: 249_900,
  currency: 'NPR',
  active: true,
  createdAt: '2026-01-01T00:00:00Z',
  variants: [
    {
      id: 'v1',
      styleId: 's1',
      sku: 'RUN-BLA-40',
      color: 'Black',
      size: '40',
      width: null,
      barcode: null,
      active: true,
    },
    {
      id: 'v2',
      styleId: 's1',
      sku: 'RUN-WHI-40',
      color: 'White',
      size: '40',
      width: null,
      barcode: null,
      active: true,
    },
  ],
};

describe('product editing helpers', () => {
  it('sends only the fields that changed', () => {
    const form = styleToForm(style);
    expect(form.price).toBe('2499.00');
    expect(styleChanges(style, form)).toBeNull();
    expect(styleChanges(style, { ...form, name: 'Runner 2', brand: '' })).toEqual({
      name: 'Runner 2',
      brand: null,
    });
    expect(styleChanges(style, { ...form, price: '2,599' })).toEqual({ priceMinor: 259_900 });
    expect(styleChanges(style, { ...form, price: 'abc' })).toBe('invalid-price');
  });

  it('adds new sizes in every existing colour and skips sizes it already has', () => {
    const added = newSizeVariants(style, ['40', '41']);
    expect(added.map((v) => v.sku)).toEqual(['RUN-BLA-41', 'RUN-WHI-41']);
  });
});
