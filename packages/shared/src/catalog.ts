import { z } from 'zod';

const code = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/, 'Use letters, digits, dot, underscore or hyphen');

export const SIZE_SYSTEMS = ['US', 'UK', 'EU', 'CM', 'NONE'] as const;

export const variantInputSchema = z.strictObject({
  sku: code,
  color: z.string().trim().min(1).max(60),
  size: z.string().trim().min(1).max(20),
  width: z.string().trim().max(10).optional(),
  barcode: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z-]{6,32}$/)
    .optional(),
});
export type VariantInput = z.infer<typeof variantInputSchema>;

export const createStyleSchema = z.strictObject({
  code,
  name: z.string().trim().min(1).max(200),
  brand: z.string().trim().max(120).optional(),
  category: z.string().trim().max(120).optional(),
  sizeSystem: z.enum(SIZE_SYSTEMS).default('US'),
  /** Price in minor units (cents) to avoid floating point errors. */
  priceMinor: z.number().int().nonnegative().max(100_000_000).optional(),
  currency: z.string().length(3).toUpperCase().default('NPR'),
  variants: z.array(variantInputSchema).min(1).max(500),
});
export type CreateStyleInput = z.infer<typeof createStyleSchema>;

export interface SizeGridInput {
  styleCode: string;
  colors: string[];
  sizes: string[];
  widths?: string[];
}

/**
 * Expands a shoe size grid (colour × size × width) into variant inputs with predictable SKUs,
 * for example `RUN100-BLK-9.5-W`.
 */
export function expandSizeGrid({
  styleCode,
  colors,
  sizes,
  widths,
}: SizeGridInput): VariantInput[] {
  const widthList = widths && widths.length > 0 ? widths : [undefined];
  const variants: VariantInput[] = [];
  for (const color of colors) {
    for (const size of sizes) {
      for (const width of widthList) {
        const parts = [styleCode, abbreviate(color), size, width].filter(Boolean);
        variants.push({ sku: parts.join('-'), color, size, ...(width ? { width } : {}) });
      }
    }
  }
  return variants;
}

function abbreviate(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3);
}
