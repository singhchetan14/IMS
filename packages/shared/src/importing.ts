import { z } from 'zod';

/**
 * Product import from a spreadsheet (CSV). The browser sends the file text; the server parses
 * it, suggests a column mapping, validates every row, and on commit creates or updates
 * styles and sizes (never deletes) with optional opening stock.
 */

export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 5_000;

export const IMPORT_FIELDS = [
  'styleCode',
  'name',
  'brand',
  'category',
  'color',
  'size',
  'width',
  'barcode',
  'price',
  'quantity',
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];

export const IMPORT_FIELD_LABELS: Record<ImportField, string> = {
  styleCode: 'Style code',
  name: 'Product name',
  brand: 'Brand',
  category: 'Category',
  color: 'Colour',
  size: 'Size',
  width: 'Width',
  barcode: 'Barcode',
  price: 'Price (Rs)',
  quantity: 'Opening stock',
};

/** Header names (English and common Nepali) recognised for each field, compared loosely. */
const ALIASES: Record<ImportField, string[]> = {
  styleCode: [
    'style code',
    'style',
    'code',
    'style no',
    'article',
    'article no',
    'model',
    'item code',
    'कोड',
  ],
  name: [
    'name',
    'product',
    'product name',
    'item',
    'item name',
    'description',
    'title',
    'नाम',
    'सामान',
  ],
  brand: ['brand', 'make', 'ब्रान्ड', 'ब्राण्ड'],
  category: ['category', 'type', 'group', 'department', 'वर्ग', 'किसिम'],
  color: ['colour', 'color', 'col', 'shade', 'रङ', 'रंग'],
  size: ['size', 'shoe size', 'eu size', 'us size', 'uk size', 'साइज', 'नाप'],
  width: ['width', 'fit', 'चौडाइ'],
  barcode: ['barcode', 'ean', 'upc', 'gtin', 'bar code', 'बारकोड'],
  price: [
    'price',
    'mrp',
    'selling price',
    'sale price',
    'rate',
    'retail price',
    'मूल्य',
    'दर',
    'मोल',
  ],
  quantity: [
    'qty',
    'quantity',
    'stock',
    'opening stock',
    'on hand',
    'count',
    'परिमाण',
    'संख्या',
    'मौज्दात',
  ],
};

export type ImportMapping = Partial<Record<ImportField, number | null>>;

export const importMappingSchema = z.partialRecord(
  z.enum(IMPORT_FIELDS),
  z.number().int().min(0).max(200).nullable(),
);

export const importPreviewSchema = z.strictObject({
  csv: z.string().min(1).max(IMPORT_MAX_BYTES),
  /** Omit to use the suggested mapping. */
  mapping: importMappingSchema.optional(),
});
export type ImportPreviewInput = z.infer<typeof importPreviewSchema>;

export const importCommitSchema = z.strictObject({
  csv: z.string().min(1).max(IMPORT_MAX_BYTES),
  mapping: importMappingSchema,
  /** Where opening stock goes. Required when the quantity column is mapped. */
  locationId: z.uuid().optional(),
  /** Update name, brand, category and price of styles that already exist. Default true. */
  updateExisting: z.boolean().default(true),
});
export type ImportCommitInput = z.infer<typeof importCommitSchema>;

export interface ImportRow {
  /** 1-based line number in the file, counting the header as line 1. */
  line: number;
  styleCode: string;
  name: string;
  brand?: string;
  category?: string;
  color: string;
  size: string;
  width?: string;
  barcode?: string;
  priceMinor?: number;
  quantity?: number;
  sku: string;
}

export interface ImportIssue {
  line: number;
  field?: ImportField;
  message: string;
}

export interface ImportParseResult {
  headers: string[];
  mapping: ImportMapping;
  rows: ImportRow[];
  errors: ImportIssue[];
  totalRows: number;
}

/** RFC 4180 CSV parser: quoted fields, doubled quotes, CR/LF/CRLF line ends, UTF-8 BOM. */
export function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;
  const endRow = () => {
    row.push(field);
    field = '';
    if (!(row.length === 1 && row[0] === '')) out.push(row);
    row = [];
  };
  for (; i < n; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r') {
      if (text[i + 1] === '\n') i++;
      endRow();
    } else if (c === '\n') endRow();
    else field += c;
  }
  if (field !== '' || row.length > 0) endRow();
  return out;
}

const normaliseHeader = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[_\-./()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Picks a column for each field by header name; each column is used at most once. */
export function suggestMapping(headers: readonly string[]): ImportMapping {
  const norm = headers.map(normaliseHeader);
  const used = new Set<number>();
  const mapping: ImportMapping = {};
  // Exact matches first, then "header contains alias" matches.
  for (const pass of ['exact', 'contains'] as const) {
    for (const field of IMPORT_FIELDS) {
      if (mapping[field] !== undefined && mapping[field] !== null) continue;
      const idx = norm.findIndex(
        (h, i) =>
          !used.has(i) &&
          ALIASES[field].some((a) => (pass === 'exact' ? h === a : h.includes(a) && a.length >= 3)),
      );
      if (idx >= 0) {
        mapping[field] = idx;
        used.add(idx);
      }
    }
  }
  for (const field of IMPORT_FIELDS) if (mapping[field] === undefined) mapping[field] = null;
  return mapping;
}

const DEVANAGARI_ZERO = 0x0966;

/** Converts Devanagari digits (०-९) to ASCII digits. */
export function devanagariToAscii(value: string): string {
  return value.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - DEVANAGARI_ZERO));
}

/**
 * Parses a price in rupees to paisa: 'Rs 2,499', '2499.00', 'NPR 2,499.5', 'रु २४९९'.
 * Returns undefined for an empty cell and null when the text is not a valid price.
 */
export function parsePriceMinor(raw: string): number | null | undefined {
  const text = devanagariToAscii(raw)
    .replace(/(npr|rs\.?|रु\.?|रू\.?)/gi, '')
    .replace(/[,\s]/g, '');
  if (text === '') return undefined;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ''] = text.split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return Number.isSafeInteger(minor) && minor <= 100_000_000 ? minor : null;
}

/** Parses a whole, non-negative quantity (Devanagari digits allowed). */
export function parseQuantity(raw: string): number | null | undefined {
  const text = devanagariToAscii(raw).replace(/[,\s]/g, '');
  if (text === '') return undefined;
  if (!/^\d+$/.test(text)) return null;
  const q = Number(text);
  return q <= 1_000_000 ? q : null;
}

const CODE_RE = /^[A-Za-z0-9._-]+$/;

/** A style code from a product name when the file has no code column, e.g. "Himal Trek 2" → HIMAL-TREK-2. */
export function codeFromName(name: string): string {
  const dashed = name
    .slice(0, 200)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-');
  // Trim leading and trailing dashes without a backtracking regex (CodeQL js/polynomial-redos).
  let start = 0;
  let end = dashed.length;
  while (start < end && dashed[start] === '-') start++;
  while (end > start && dashed[end - 1] === '-') end--;
  return dashed.slice(start, end).slice(0, 40);
}

function skuPart(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9.]/g, '');
}

/** SKU for an imported row, following the size-grid convention (STYLE-COL-SIZE[-WIDTH]). */
export function importSku(
  styleCode: string,
  color: string,
  colorIndex: number,
  size: string,
  width?: string,
): string {
  const col = skuPart(color).slice(0, 3) || `C${colorIndex + 1}`;
  const sz = skuPart(size) || 'NA';
  return [styleCode, col, sz, width ? skuPart(width) : ''].filter(Boolean).join('-').slice(0, 64);
}

/**
 * Validates every data row against the mapping. Rows with errors are reported and left out
 * of `rows`; a commit is refused while any error remains.
 */
export function parseImport(csv: string, mappingIn?: ImportMapping): ImportParseResult {
  const table = parseCsv(csv);
  const headers = (table[0] ?? []).map((h) => h.trim());
  const mapping = mappingIn ?? suggestMapping(headers);
  const body = table.slice(1);
  const errors: ImportIssue[] = [];
  const rows: ImportRow[] = [];

  if (headers.length === 0) {
    return {
      headers,
      mapping,
      rows,
      errors: [{ line: 1, message: 'The file is empty' }],
      totalRows: 0,
    };
  }
  if (body.length > IMPORT_MAX_ROWS) {
    errors.push({ line: 1, message: `Import at most ${IMPORT_MAX_ROWS} rows at a time` });
    return { headers, mapping, rows, errors, totalRows: body.length };
  }
  for (const f of ['name', 'color', 'size'] as const) {
    if (mapping[f] === null || mapping[f] === undefined) {
      errors.push({ line: 1, field: f, message: `Choose a column for ${IMPORT_FIELD_LABELS[f]}` });
    }
  }
  if (errors.length) return { headers, mapping, rows, errors, totalRows: body.length };

  const cell = (r: string[], f: ImportField) => {
    const idx = mapping[f];
    return idx === null || idx === undefined ? '' : (r[idx] ?? '').trim();
  };
  const skus = new Map<string, number>();
  const barcodes = new Map<string, number>();
  const colorsByStyle = new Map<string, string[]>();
  const nameByStyle = new Map<string, string>();

  body.forEach((r, i) => {
    const line = i + 2;
    if (r.every((c) => c.trim() === '')) return;
    const rowErrors: ImportIssue[] = [];
    const name = cell(r, 'name');
    const color = cell(r, 'color');
    const size = cell(r, 'size');
    const styleCode = cell(r, 'styleCode') || codeFromName(name);
    if (!name) rowErrors.push({ line, field: 'name', message: 'Product name is missing' });
    if (name.length > 200)
      rowErrors.push({ line, field: 'name', message: 'Name is longer than 200 characters' });
    if (!color) rowErrors.push({ line, field: 'color', message: 'Colour is missing' });
    if (color.length > 60) rowErrors.push({ line, field: 'color', message: 'Colour is too long' });
    if (!size) rowErrors.push({ line, field: 'size', message: 'Size is missing' });
    if (size.length > 20) rowErrors.push({ line, field: 'size', message: 'Size is too long' });
    if (!styleCode || !CODE_RE.test(styleCode) || styleCode.length > 64) {
      rowErrors.push({
        line,
        field: 'styleCode',
        message: 'Style code may use only letters, digits, dot, underscore or hyphen',
      });
    }
    const width = cell(r, 'width') || undefined;
    const barcode = cell(r, 'barcode') || undefined;
    if (barcode && !/^[0-9A-Za-z-]{6,32}$/.test(barcode)) {
      rowErrors.push({ line, field: 'barcode', message: 'Barcode must be 6–32 letters or digits' });
    }
    const price = parsePriceMinor(cell(r, 'price'));
    if (price === null)
      rowErrors.push({ line, field: 'price', message: 'Price is not a number of rupees' });
    const quantity = parseQuantity(cell(r, 'quantity'));
    if (quantity === null) {
      rowErrors.push({ line, field: 'quantity', message: 'Opening stock must be a whole number' });
    }
    const first = nameByStyle.get(styleCode);
    if (first !== undefined && name && first !== name) {
      rowErrors.push({
        line,
        field: 'name',
        message: `Style ${styleCode} is named "${first}" on an earlier row`,
      });
    }
    if (rowErrors.length) {
      errors.push(...rowErrors);
      return;
    }
    nameByStyle.set(styleCode, name);
    const colors = colorsByStyle.get(styleCode) ?? [];
    if (!colors.includes(color)) colors.push(color);
    colorsByStyle.set(styleCode, colors);
    const sku = importSku(styleCode, color, colors.indexOf(color), size, width);
    const dupLine = skus.get(sku);
    if (dupLine) {
      errors.push({
        line,
        field: 'size',
        message: `Same style, colour and size as line ${dupLine}`,
      });
      return;
    }
    if (barcode) {
      const dupBarcode = barcodes.get(barcode);
      if (dupBarcode) {
        errors.push({
          line,
          field: 'barcode',
          message: `Barcode already used on line ${dupBarcode}`,
        });
        return;
      }
      barcodes.set(barcode, line);
    }
    skus.set(sku, line);
    rows.push({
      line,
      styleCode,
      name,
      color,
      size,
      sku,
      ...(cell(r, 'brand') ? { brand: cell(r, 'brand').slice(0, 120) } : {}),
      ...(cell(r, 'category') ? { category: cell(r, 'category').slice(0, 120) } : {}),
      ...(width ? { width: width.slice(0, 10) } : {}),
      ...(barcode ? { barcode } : {}),
      ...(typeof price === 'number' ? { priceMinor: price } : {}),
      ...(typeof quantity === 'number' ? { quantity } : {}),
    });
  });
  return { headers, mapping, rows, errors, totalRows: body.length };
}

/** What a preview or commit reports back. */
export interface ImportSummary {
  stylesCreated: number;
  stylesUpdated: number;
  variantsCreated: number;
  variantsExisting: number;
  stockLines: number;
  stockUnits: number;
}
