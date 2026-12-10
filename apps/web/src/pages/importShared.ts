import { IMPORT_MAX_BYTES, toCsv, type ImportIssue, type ImportMapping } from '@ims/shared';

export type RowStatus = 'new_style' | 'new_size' | 'existing';

export const STATUS_LABEL: Record<RowStatus, string> = {
  new_style: 'New product',
  new_size: 'New size',
  existing: 'Already there',
};

/** CSV of the problems found, safe to open in a spreadsheet (no formula injection). */
export function errorReportCsv(errors: readonly ImportIssue[]): string {
  return toCsv(
    ['Line', 'Column', 'Problem'],
    errors.map((e) => [e.line, e.field ?? '', e.message]),
  );
}

/** A data: URL for downloading text without a server round trip. */
export function csvDataUrl(csv: string): string {
  return `data:text/csv;charset=utf-8,${encodeURIComponent('﻿' + csv)}`;
}

/** Checks a chosen file before reading it. Returns a problem or null. */
export function fileProblem(file: { name: string; size: number }): string | null {
  if (!/\.(csv|txt)$/i.test(file.name)) {
    return 'Save the spreadsheet as CSV (File → Save as → CSV) and choose that file.';
  }
  if (file.size > IMPORT_MAX_BYTES) return 'The file is larger than 2 MB. Split it into parts.';
  return null;
}

/** The mapping with one column changed; a column is used by at most one field. */
export function remap(mapping: ImportMapping, field: string, column: number | null): ImportMapping {
  const next: ImportMapping = { ...mapping };
  if (column !== null) {
    for (const [f, c] of Object.entries(next))
      if (c === column) next[f as keyof ImportMapping] = null;
  }
  next[field as keyof ImportMapping] = column;
  return next;
}
