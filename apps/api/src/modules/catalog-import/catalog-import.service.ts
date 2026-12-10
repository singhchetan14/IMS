import { isLocationAllowed } from '../../common/location-scope';
import { Injectable } from '@nestjs/common';
import {
  hasPermission,
  type ImportCommitInput,
  type ImportIssue,
  type ImportMapping,
  type ImportPreviewInput,
  type ImportRow,
  type ImportSummary,
  IMPORT_FIELD_LABELS,
  IMPORT_FIELDS,
  parseImport,
} from '@ims/shared';
import type { AuthUser, RequestMeta } from '../../common/auth-context';
import { AppError, forbidden, notFound } from '../../common/errors';
import { DatabaseService } from '../../db/database.service';
import { CatalogService, type ImportLookup } from '../catalog';
import { InventoryService } from '../inventory';

const PREVIEW_ROWS = 200;
const MAX_ERRORS = 500;

export type RowStatus = 'new_style' | 'new_size' | 'existing';

export interface ImportPreview {
  headers: string[];
  mapping: ImportMapping;
  fields: { field: string; label: string }[];
  totalRows: number;
  validRows: number;
  errors: ImportIssue[];
  /** The first rows as they will be imported. */
  rows: (ImportRow & { status: RowStatus })[];
  summary: ImportSummary;
}

export interface ImportCommitResult {
  summary: ImportSummary;
  replayed: boolean;
}

/**
 * Spreadsheet import (issue #15). Stateless: the browser sends the CSV text for the preview
 * and again, with the chosen mapping, for the commit. The commit runs in one transaction, so
 * an import is applied completely or not at all.
 */
@Injectable()
export class CatalogImportService {
  constructor(
    private readonly db: DatabaseService,
    private readonly catalog: CatalogService,
    private readonly inventory: InventoryService,
  ) {}

  async preview(auth: AuthUser, input: ImportPreviewInput): Promise<ImportPreview> {
    const parsed = parseImport(input.csv, input.mapping);
    const lookup = await this.db.withTenant(auth.tenantId, (tx) =>
      this.catalog.importLookupInTx(
        tx,
        [...new Set(parsed.rows.map((r) => r.styleCode))],
        parsed.rows.map((r) => r.sku),
        parsed.rows.flatMap((r) => (r.barcode ? [r.barcode] : [])),
      ),
    );
    const errors = [...parsed.errors, ...clashes(parsed.rows, lookup)].sort(
      (a, b) => a.line - b.line,
    );
    const badLines = new Set(errors.map((e) => e.line));
    const valid = parsed.rows.filter((r) => !badLines.has(r.line));
    const withStatus = valid.map((r) => ({ ...r, status: statusOf(r, lookup) }));
    return {
      headers: parsed.headers,
      mapping: parsed.mapping,
      fields: IMPORT_FIELDS.map((f) => ({ field: f, label: IMPORT_FIELD_LABELS[f] })),
      totalRows: parsed.totalRows,
      validRows: valid.length,
      errors: errors.slice(0, MAX_ERRORS),
      rows: withStatus.slice(0, PREVIEW_ROWS),
      summary: summarise(valid, lookup),
    };
  }

  async commit(
    auth: AuthUser,
    input: ImportCommitInput,
    idempotencyKey: string,
    meta: RequestMeta,
  ): Promise<ImportCommitResult> {
    const parsed = parseImport(input.csv, input.mapping);
    if (parsed.errors.length) {
      throw new AppError(
        'VALIDATION_FAILED',
        `Fix ${parsed.errors.length} problem(s) in the file before importing`,
        400,
        parsed.errors.slice(0, MAX_ERRORS),
      );
    }
    if (parsed.rows.length === 0) {
      throw new AppError('VALIDATION_FAILED', 'The file has no product rows', 400);
    }
    const stockRows = parsed.rows.filter((r) => (r.quantity ?? 0) > 0);
    if (stockRows.length) {
      if (!hasPermission(auth.roles, 'inventory:receive')) {
        throw forbidden('Only staff who can receive stock may import opening stock');
      }
      if (!input.locationId) {
        throw new AppError('VALIDATION_FAILED', 'Choose the location for the opening stock', 400, [
          { path: 'locationId', message: 'Required when the file has opening stock' },
        ]);
      }
    }

    return this.db.withTenant(auth.tenantId, async (tx) => {
      if (stockRows.length && input.locationId) {
        const loc = await this.inventory.findLocationInTx(tx, input.locationId);
        if (!loc || !isLocationAllowed(auth, loc.id)) throw notFound('Location');
      }
      const result = await this.catalog.importInTx(
        tx,
        auth,
        parsed.rows,
        { updateExisting: input.updateExisting },
        meta,
      );
      let stockUnits = 0;
      let replayedMovements = 0;
      for (const r of stockRows) {
        const moved = await this.inventory.recordMovementInTx(
          tx,
          auth,
          {
            variantId: result.variantIdBySku.get(r.sku)!,
            locationId: input.locationId!,
            quantity: r.quantity!,
            reason: 'receipt',
            note: 'Opening stock (import)',
            referenceType: 'import',
            referenceId: idempotencyKey.slice(0, 80),
          },
          `${idempotencyKey}:${r.sku}`,
          meta,
        );
        stockUnits += r.quantity!;
        if (moved.replayed) replayedMovements++;
      }
      return {
        summary: {
          stylesCreated: result.stylesCreated,
          stylesUpdated: result.stylesUpdated,
          variantsCreated: result.variantsCreated,
          variantsExisting: result.variantsExisting,
          stockLines: stockRows.length,
          stockUnits,
        },
        replayed:
          result.stylesCreated === 0 &&
          result.variantsCreated === 0 &&
          stockRows.length > 0 &&
          replayedMovements === stockRows.length,
      };
    });
  }
}

function statusOf(r: ImportRow, lookup: ImportLookup): RowStatus {
  if (!lookup.styles.has(r.styleCode)) return 'new_style';
  return lookup.variants.has(r.sku) ? 'existing' : 'new_size';
}

function clashes(rows: ImportRow[], lookup: ImportLookup): ImportIssue[] {
  const out: ImportIssue[] = [];
  for (const r of rows) {
    const style = lookup.styles.get(r.styleCode);
    if (style && !style.active) {
      out.push({ line: r.line, field: 'styleCode', message: `Style ${r.styleCode} is archived` });
    }
    const existing = lookup.variants.get(r.sku);
    if (existing && !existing.active) {
      out.push({ line: r.line, field: 'size', message: `Size ${r.sku} is archived` });
    }
    if (existing && style && existing.styleId !== style.id) {
      out.push({
        line: r.line,
        field: 'styleCode',
        message: `SKU ${r.sku} belongs to another style`,
      });
    }
    const holder = r.barcode ? lookup.barcodes.get(r.barcode) : undefined;
    if (holder && holder !== r.sku) {
      out.push({ line: r.line, field: 'barcode', message: `Barcode already used by ${holder}` });
    }
  }
  return out;
}

function summarise(rows: ImportRow[], lookup: ImportLookup): ImportSummary {
  const codes = new Set(rows.map((r) => r.styleCode));
  const existingStyles = [...codes].filter((c) => lookup.styles.has(c)).length;
  const stock = rows.filter((r) => (r.quantity ?? 0) > 0);
  return {
    stylesCreated: codes.size - existingStyles,
    stylesUpdated: existingStyles,
    variantsCreated: rows.filter((r) => !lookup.variants.has(r.sku)).length,
    variantsExisting: rows.filter((r) => lookup.variants.has(r.sku)).length,
    stockLines: stock.length,
    stockUnits: stock.reduce((sum, r) => sum + (r.quantity ?? 0), 0),
  };
}
