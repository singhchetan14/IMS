import { expandSizeGrid, type UpdateStyleInput, type VariantInput } from '@ims/shared';
import type { Style } from '../api';
import { parseMoney } from '../lib/money';

export interface StyleForm {
  name: string;
  brand: string;
  category: string;
  price: string;
}

export function styleToForm(style: Style): StyleForm {
  return {
    name: style.name,
    brand: style.brand ?? '',
    category: style.category ?? '',
    price: style.priceMinor === null ? '' : (style.priceMinor / 100).toFixed(2),
  };
}

/** Only the fields that changed, so the audit log shows exactly what was edited. */
export function styleChanges(
  style: Style,
  form: StyleForm,
): UpdateStyleInput | 'invalid-price' | null {
  const out: Record<string, unknown> = {};
  const name = form.name.trim();
  if (name && name !== style.name) out.name = name;
  const brand = form.brand.trim() || null;
  if (brand !== style.brand) out.brand = brand;
  const category = form.category.trim() || null;
  if (category !== style.category) out.category = category;
  const price = form.price.trim() === '' ? null : parseMoney(form.price);
  if (form.price.trim() !== '' && price === null) return 'invalid-price';
  if (price !== style.priceMinor) out.priceMinor = price;
  return Object.keys(out).length ? (out as UpdateStyleInput) : null;
}

/**
 * Variants for sizes being added to a style, in every colour and width the style already
 * has. Sizes the style already has (in that colour/width) are skipped.
 */
export function newSizeVariants(style: Style, sizes: string[]): VariantInput[] {
  const colors = [...new Set(style.variants.map((v) => v.color))];
  const widths = [...new Set(style.variants.map((v) => v.width).filter((w): w is string => !!w))];
  const existing = new Set(style.variants.map((v) => `${v.color}|${v.size}|${v.width ?? ''}`));
  const skus = new Set(style.variants.map((v) => v.sku));
  return expandSizeGrid({ styleCode: style.code, colors, sizes, widths }).filter(
    (v) => !existing.has(`${v.color}|${v.size}|${v.width ?? ''}`) && !skus.has(v.sku),
  );
}
