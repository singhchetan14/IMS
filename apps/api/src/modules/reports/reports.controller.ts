import { Controller, Get, Query, Res } from '@nestjs/common';
import {
  brokenSizeRunsQuerySchema,
  type BrokenSizeRunsQuery,
  sellThroughQuerySchema,
  type SellThroughQuery,
  stockAgingQuerySchema,
  type StockAgingQuery,
  toCsv,
} from '@ims/shared';
import type { Response } from 'express';
import { type AuthUser, CurrentUser, RequirePermissions } from '../../common/auth-context';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ReportsService } from './reports.service';

/** UTF-8 byte order mark so Excel shows Nepali text correctly. */
const BOM = String.fromCharCode(0xfeff);

/** Sends CSV as a download, or returns JSON. */
function respond<T>(
  res: Response,
  format: 'json' | 'csv',
  filename: string,
  json: T,
  csv: () => string,
): T | string {
  if (format !== 'csv') return json;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  // UTF-8 byte order mark so Excel shows Nepali text correctly.
  return `${BOM}${csv()}`;
}

@Controller('v1/reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('sell-through')
  @RequirePermissions('reports:read')
  async sellThrough(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(sellThroughQuerySchema)) q: SellThroughQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const items = await this.reports.sellThrough(user, q);
    return respond(res, q.format, `sell-through-${q.from}-to-${q.to}.csv`, { items }, () =>
      toCsv(
        [
          'Style code',
          'Style',
          'SKU',
          'Colour',
          'Size',
          'Opening',
          'Received',
          'Sold',
          'Closing',
          'Sell-through %',
        ],
        items.map((r) => [
          r.styleCode,
          r.styleName,
          r.sku,
          r.color,
          r.size,
          r.opening,
          r.received,
          r.sold,
          r.closing,
          r.sellThroughPercent,
        ]),
      ),
    );
  }

  @Get('stock-aging')
  @RequirePermissions('reports:read')
  async stockAging(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(stockAgingQuerySchema)) q: StockAgingQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const report = await this.reports.stockAging(user, q);
    return respond(res, q.format, `stock-aging-${report.asOf}.csv`, report, () =>
      toCsv(
        [
          'Location',
          'SKU',
          'Style',
          'Colour',
          'Size',
          'On hand',
          'Last received',
          'Age (days)',
          'Bucket',
        ],
        report.rows.map((r) => [
          r.locationCode,
          r.sku,
          r.styleName,
          r.color,
          r.size,
          r.onHand,
          r.lastReceivedAt,
          r.ageDays,
          r.bucket,
        ]),
      ),
    );
  }

  @Get('broken-size-runs')
  @RequirePermissions('reports:read')
  async brokenSizeRuns(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(brokenSizeRunsQuerySchema)) q: BrokenSizeRunsQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    const items = await this.reports.brokenSizeRuns(user, q);
    return respond(res, q.format, 'broken-size-runs.csv', { items }, () =>
      toCsv(
        ['Style code', 'Style', 'Colour', 'Core sizes', 'In stock', 'Missing'],
        items.map((r) => [
          r.styleCode,
          r.styleName,
          r.color,
          r.coreSizes.join(' '),
          r.inStock.join(' '),
          r.missing.join(' '),
        ]),
      ),
    );
  }
}
