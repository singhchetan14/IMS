import { expandSizeGrid, type VariantInput } from '@ims/shared';

/** Common EU shoe sizes offered as quick chips on the Add product form. */
export const DEFAULT_SHOE_SIZES = ['36', '37', '38', '39', '40', '41', '42', '43', '44', '45'];

/** Splits a comma or space separated list typed by a person, dropping blanks and duplicates. */
export function splitList(input: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input.split(/[,\n]/)) {
    const v = raw.trim();
    const key = v.toLowerCase();
    if (v && !seen.has(key)) {
      seen.add(key);
      out.push(v);
    }
  }
  return out;
}

export interface SizeGridForm {
  code: string;
  colors: string;
  sizes: string[];
  widths: string;
}

/** Turns the Add product form into the variant list the API expects. */
export function variantsFromForm(form: SizeGridForm): VariantInput[] {
  const colors = splitList(form.colors);
  const widths = splitList(form.widths);
  if (!form.code.trim() || colors.length === 0 || form.sizes.length === 0) return [];
  return expandSizeGrid({
    styleCode: form.code.trim().toUpperCase(),
    colors,
    sizes: form.sizes,
    widths,
  });
}
