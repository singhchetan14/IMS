import { describe, expect, it } from 'vitest';
import { buildRuleRows, describeDraftOrders, parseRule, toStyleRulesBody } from './reorderShared';

const variants = [
  { id: 'a', color: 'Black', size: '40', width: null },
  { id: 'b', color: 'Black', size: '41', width: 'W' },
];

describe('reorder rule rows', () => {
  it('fills rows from existing rules and the base values', () => {
    const rows = buildRuleRows(variants, [{ variantId: 'b', min: 2, max: 10, reorderPoint: 4 }], {
      min: 0,
      max: 6,
      reorderPoint: 2,
    });
    expect(rows).toEqual([
      { variantId: 'a', label: 'Black · 40', min: '0', max: '6', reorderPoint: '2' },
      { variantId: 'b', label: 'Black · 41 · W', min: '2', max: '10', reorderPoint: '4' },
    ]);
  });

  it('rejects impossible rules', () => {
    expect(parseRule({ min: '1', max: '3', reorderPoint: '4' })).toBe(
      'Reorder point cannot exceed max',
    );
    expect(parseRule({ min: '5', max: '3', reorderPoint: '1' })).toBe('Max must be at least min');
    expect(parseRule({ min: 'x', max: '3', reorderPoint: '1' })).toBe('Use whole numbers');
  });

  it('sends only sizes that differ from the base as overrides', () => {
    const base = { min: 0, max: 6, reorderPoint: 2 };
    const rows = buildRuleRows(
      variants,
      [{ variantId: 'b', min: 2, max: 10, reorderPoint: 4 }],
      base,
    );
    expect(toStyleRulesBody(rows, base)).toEqual({
      rule: base,
      overrides: [{ variantId: 'b', rule: { min: 2, max: 10, reorderPoint: 4 } }],
    });
  });
});

describe('describeDraftOrders', () => {
  it('names created orders and items without a supplier', () => {
    expect(
      describeDraftOrders({
        orders: [
          { id: '1', number: 'PO-000003', supplierId: 's', supplierName: 'Himal', lines: 2 },
        ],
        skipped: [{ variantId: 'x', locationId: 'l', reason: 'no_supplier' }],
      }),
    ).toBe(
      'Created draft order PO-000003 (Himal). 1 item has no supplier yet: choose one, or set a preferred supplier on the Reorder page.',
    );
  });
  it('says when nothing new is needed', () => {
    expect(describeDraftOrders({ orders: [], skipped: [] })).toMatch(/No new orders needed/);
  });
  it('does not claim everything is on order when items lack a supplier', () => {
    expect(
      describeDraftOrders({
        orders: [],
        skipped: [{ variantId: 'x', locationId: 'l', reason: 'no_supplier' }],
      }),
    ).toMatch(/^No orders created\. 1 item has no supplier yet/);
  });
});
