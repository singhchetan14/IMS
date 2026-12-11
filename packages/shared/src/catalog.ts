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

const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

/** Fields a buyer may change on a style. Omitted fields stay as they are. */
export const updateStyleSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(200).optional(),
    brand: optionalText(120),
    category: optionalText(120),
    priceMinor: z.number().int().nonnegative().max(100_000_000).nullable().optional(),
    active: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Change at least one field');
export type UpdateStyleInput = z.infer<typeof updateStyleSchema>;

export const updateVariantSchema = z
  .strictObject({
    color: z.string().trim().min(1).max(60).optional(),
    size: z.string().trim().min(1).max(20).optional(),
    width: optionalText(10),
    barcode: z
      .string()
      .trim()
      .regex(/^[0-9A-Za-z-]{6,32}$/)
      .nullable()
      .optional(),
    active: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Change at least one field');
export type UpdateVariantInput = z.infer<typeof updateVariantSchema>;

/** Adds sizes or colours to an existing style, for example from a size grid. */
export const addVariantsSchema = z.strictObject({
  variants: z.array(variantInputSchema).min(1).max(500),
});
export type AddVariantsInput = z.infer<typeof addVariantsSchema>;

export const assignBarcodesSchema = z.strictObject({
  /** Only these variants; omit for every variant of the shop that has no barcode. */
  variantIds: z.array(z.uuid()).min(1).max(1000).optional(),
});
export type AssignBarcodesInput = z.infer<typeof assignBarcodesSchema>;

const uuidList = z
  .string()
  .max(200 * 37)
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.uuid()).min(1).max(200));

export const labelsQuerySchema = z.object({
  variantIds: uuidList,
  copies: z.coerce.number().int().min(1).max(50).default(1),
});
export type LabelsQuery = z.infer<typeof labelsQuerySchema>;
