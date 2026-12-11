import type { DraftOrdersResult, ReorderRule, VariantSummary } from '../api';

export interface RuleRow {
  variantId: string;
  label: string;
  min: string;
  max: string;
  reorderPoint: string;
}

export interface RuleValuesInput {
  min: number;
  max: number;
  reorderPoint: number;
}

/** One editable row per size of a style, filled from existing rules or the base values. */
export function buildRuleRows(
  variants: Pick<VariantSummary, 'id' | 'color' | 'size' | 'width'>[],
  rules: Pick<ReorderRule, 'variantId' | 'min' | 'max' | 'reorderPoint'>[],
  base: RuleValuesInput,
): RuleRow[] {
  const byVariant = new Map(rules.map((r) => [r.variantId, r]));
  return variants.map((v) => {
    const r = byVariant.get(v.id) ?? base;
    return {
      variantId: v.id,
      label: [v.color, v.size, v.width].filter(Boolean).join(' · '),
      min: String(r.min),
      max: String(r.max),
      reorderPoint: String(r.reorderPoint),
    };
  });
}

/** Parses one row; returns an error message instead when the numbers do not make sense. */
export function parseRule(
  row: Pick<RuleRow, 'min' | 'max' | 'reorderPoint'>,
): RuleValuesInput | string {
  const n = (s: string) => (/^\d+$/.test(s.trim()) ? Number(s) : NaN);
  const min = n(row.min);
  const max = n(row.max);
  const reorderPoint = n(row.reorderPoint);
  if ([min, max, reorderPoint].some(Number.isNaN)) return 'Use whole numbers';
  if (max < min) return 'Max must be at least min';
  if (reorderPoint > max) return 'Reorder point cannot exceed max';
  return { min, max, reorderPoint };
}

/** Rows that differ from the base rule become per-size overrides. */
export function toStyleRulesBody(
  rows: RuleRow[],
  base: RuleValuesInput,
): { rule: RuleValuesInput; overrides: { variantId: string; rule: RuleValuesInput }[] } | string {
  const overrides: { variantId: string; rule: RuleValuesInput }[] = [];
  for (const row of rows) {
    const rule = parseRule(row);
    if (typeof rule === 'string') return `${row.label}: ${rule}`;
    if (rule.min !== base.min || rule.max !== base.max || rule.reorderPoint !== base.reorderPoint) {
      overrides.push({ variantId: row.variantId, rule });
    }
  }
  return { rule: base, overrides };
}

/** One-line summary of a "Reorder" click for the dashboard. */
export function describeDraftOrders(result: DraftOrdersResult): string {
  const noSupplier = result.skipped.filter((s) => s.reason === 'no_supplier').length;
  const parts: string[] = [];
  if (result.orders.length) {
    parts.push(
      `Created ${result.orders.length === 1 ? 'draft order' : 'draft orders'} ${result.orders
        .map((o) => `${o.number} (${o.supplierName})`)
        .join(', ')}.`,
    );
  } else if (!noSupplier) {
    parts.push('No new orders needed: everything low is already on order.');
  } else {
    parts.push('No orders created.');
  }
  if (noSupplier) {
    parts.push(
      `${noSupplier} ${noSupplier === 1 ? 'item has' : 'items have'} no supplier yet: choose one, or set a preferred supplier on the Reorder page.`,
    );
  }
  return parts.join(' ');
}
