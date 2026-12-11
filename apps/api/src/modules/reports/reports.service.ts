import { Injectable } from '@nestjs/common';
import {
  agingBucket,
  AGING_BUCKETS,
  type AgingBucket,
  type BrokenSizeRunsQuery,
  sellThroughPercent,
  type SellThroughQuery,
  type StockAgingQuery,
} from '@ims/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { AuthUser } from '../../common/auth-context';
import { assertLocationAllowed } from '../../common/location-scope';
import { DatabaseService, type Tx } from '../../db/database.service';

/** Dates in reports are Nepali calendar days (NPT, UTC+05:45). */
const NEPAL_TZ = 'Asia/Kathmandu';

export interface SellThroughRow {
  key: string;
  styleCode: string | null;
  styleName: string | null;
  sku: string | null;
  color: string | null;
  size: string | null;
  opening: number;
  received: number;
  sold: number;
  closing: number;
  sellThroughPercent: number | null;
}

export interface AgingRow {
  variantId: string;
  locationId: string;
  locationCode: string;
  sku: string;
  styleName: string;
  color: string;
  size: string;
  onHand: number;
  lastReceivedAt: string | null;
  ageDays: number;
  bucket: AgingBucket;
}

export interface BrokenRunRow {
  styleId: string;
  styleCode: string;
  styleName: string;
  color: string;
  coreSizes: string[];
  inStock: string[];
  missing: string[];
}

/**
 * Read-only reports over the stock ledger, catalog and sales. This module owns no tables:
 * it reads other modules' schemas directly (an accepted exception to the module rule, see
 * docs/decisions-log.md), always inside one tenant's repeatable-read transaction so every
 * figure in a report comes from the same snapshot and row-level security still applies.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly db: DatabaseService) {}

  private snapshot<T>(auth: AuthUser, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.withTenant(auth.tenantId, fn, { isolationLevel: 'repeatable read' });
  }

  async sellThrough(auth: AuthUser, q: SellThroughQuery): Promise<SellThroughRow[]> {
    const from = sql`(${q.from}::date::timestamp at time zone ${NEPAL_TZ})`;
    // `to` is inclusive: the period ends at the start of the next Nepali day.
    const to = sql`((${q.to}::date + 1)::timestamp at time zone ${NEPAL_TZ})`;
    const location = locationFilter(auth, q.locationId, sql`m.location_id`);
    const group = GROUPS[q.groupBy];

    return this.snapshot(auth, async (tx) => {
      const result = await tx.execute<{
        key: string;
        style_code: string | null;
        style_name: string | null;
        sku: string | null;
        color: string | null;
        size: string | null;
        opening: string;
        received: string;
        sold: string;
        moved: string;
      }>(sql`
        select ${group.key} as key,
               ${group.columns},
               coalesce(sum(m.quantity) filter (where m.created_at < ${from}), 0) as opening,
               coalesce(sum(m.quantity) filter (
                 where m.created_at >= ${from} and m.created_at < ${to}
                   and m.reason in ('receipt', 'transfer_in')), 0) as received,
               coalesce(-sum(m.quantity) filter (
                 where m.created_at >= ${from} and m.created_at < ${to}
                   and m.reason in ('sale', 'return')), 0) as sold,
               coalesce(sum(m.quantity) filter (
                 where m.created_at >= ${from} and m.created_at < ${to}), 0) as moved
        from inventory.stock_movements m
        join catalog.variants v on v.id = m.variant_id
        join catalog.styles s on s.id = v.style_id
        where m.created_at < ${to} ${location}
        group by ${group.groupBy}
        order by ${group.orderBy}`);
      return result.rows.map((r) => {
        const opening = Number(r.opening);
        const received = Number(r.received);
        const sold = Number(r.sold);
        return {
          key: r.key,
          styleCode: r.style_code,
          styleName: r.style_name,
          sku: r.sku,
          color: r.color,
          size: r.size,
          opening,
          received,
          sold,
          closing: opening + Number(r.moved),
          sellThroughPercent: sellThroughPercent(sold, opening, received),
        };
      });
    });
  }

  async stockAging(
    auth: AuthUser,
    q: StockAgingQuery,
  ): Promise<{ asOf: string; rows: AgingRow[]; totals: Record<AgingBucket, number> }> {
    const asOf = q.asOf ?? nepalToday();
    const end = sql`((${asOf}::date + 1)::timestamp at time zone ${NEPAL_TZ})`;
    const location = locationFilter(auth, q.locationId, sql`b.location_id`);
    return this.snapshot(auth, async (tx) => {
      const result = await tx.execute<{
        variant_id: string;
        location_id: string;
        location_code: string;
        sku: string;
        style_name: string;
        color: string;
        size: string;
        on_hand: number;
        last_received_at: string | null;
        age_days: number;
      }>(sql`
        select b.variant_id, b.location_id, l.code as location_code, v.sku, s.name as style_name,
               v.color, v.size, b.on_hand,
               r.last_received_at,
               greatest(0, (${asOf}::date - (coalesce(r.last_received_at, r.first_moved_at)
                 at time zone ${NEPAL_TZ})::date))::int as age_days
        from inventory.stock_balances b
        join inventory.locations l on l.id = b.location_id
        join catalog.variants v on v.id = b.variant_id
        join catalog.styles s on s.id = v.style_id
        join lateral (
          select max(m.created_at) filter (where m.reason in ('receipt', 'transfer_in'))
                   as last_received_at,
                 min(m.created_at) as first_moved_at
          from inventory.stock_movements m
          where m.variant_id = b.variant_id and m.location_id = b.location_id
            and m.created_at < ${end}
        ) r on true
        where b.on_hand > 0 ${location}
        order by age_days desc, v.sku`);
      const totals = Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) as Record<
        AgingBucket,
        number
      >;
      const rows = result.rows.map((r) => {
        const ageDays = Number(r.age_days);
        const bucket = agingBucket(ageDays);
        totals[bucket] += Number(r.on_hand);
        return {
          variantId: r.variant_id,
          locationId: r.location_id,
          locationCode: r.location_code,
          sku: r.sku,
          styleName: r.style_name,
          color: r.color,
          size: r.size,
          onHand: Number(r.on_hand),
          lastReceivedAt: r.last_received_at ? new Date(r.last_received_at).toISOString() : null,
          ageDays,
          bucket,
        };
      });
      return { asOf, rows, totals };
    });
  }

  /**
   * Styles (per colour) where some core sizes have sold out while others are still in stock:
   * the classic shoe-shop problem, since a customer who needs a 42 will not buy a 45.
   */
  async brokenSizeRuns(auth: AuthUser, q: BrokenSizeRunsQuery): Promise<BrokenRunRow[]> {
    const location = locationFilter(auth, q.locationId, sql`b.location_id`);
    return this.snapshot(auth, async (tx) => {
      const result = await tx.execute<{
        style_id: string;
        style_code: string;
        style_name: string;
        color: string;
        size: string;
        available: string;
      }>(sql`
        select s.id as style_id, s.code as style_code, s.name as style_name, v.color, v.size,
               coalesce(sum(b.on_hand - b.reserved), 0) as available
        from catalog.variants v
        join catalog.styles s on s.id = v.style_id
        left join inventory.stock_balances b on b.variant_id = v.id ${location}
        where v.active and s.active
        group by s.id, s.code, s.name, v.color, v.size`);

      const runs = new Map<
        string,
        { row: Omit<BrokenRunRow, 'coreSizes' | 'inStock' | 'missing'>; sizes: Map<string, number> }
      >();
      for (const r of result.rows) {
        const key = `${r.style_id}|${r.color}`;
        let run = runs.get(key);
        if (!run) {
          run = {
            row: {
              styleId: r.style_id,
              styleCode: r.style_code,
              styleName: r.style_name,
              color: r.color,
            },
            sizes: new Map(),
          };
          runs.set(key, run);
        }
        run.sizes.set(r.size, (run.sizes.get(r.size) ?? 0) + Number(r.available));
      }

      const out: BrokenRunRow[] = [];
      for (const { row, sizes } of runs.values()) {
        const all = [...sizes.keys()].sort(compareSizes);
        const core = q.coreSizes?.length
          ? all.filter((s) => q.coreSizes!.includes(s))
          : all.length > 2
            ? all.slice(1, -1)
            : all;
        const inStock = core.filter((s) => (sizes.get(s) ?? 0) > 0);
        const missing = core.filter((s) => (sizes.get(s) ?? 0) <= 0);
        if (inStock.length > 0 && missing.length > 0) {
          out.push({ ...row, coreSizes: core, inStock, missing });
        }
      }
      return out.sort(
        (a, b) => b.missing.length - a.missing.length || a.styleName.localeCompare(b.styleName),
      );
    });
  }
}

/**
 * The `and ...` clause that limits a report to one location, or to the outlets a store-scoped
 * user may see (#27). An explicit location outside the scope answers 404.
 */
function locationFilter(auth: AuthUser, locationId: string | undefined, column: SQL): SQL {
  if (locationId) {
    assertLocationAllowed(auth, locationId);
    return sql`and ${column} = ${locationId}`;
  }
  if (!auth.locationIds) return sql``;
  if (auth.locationIds.length === 0) return sql`and false`;
  return sql`and ${column} in (${sql.join(
    auth.locationIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`;
}

const GROUPS: Record<
  SellThroughQuery['groupBy'],
  { key: SQL; columns: SQL; groupBy: SQL; orderBy: SQL }
> = {
  variant: {
    key: sql`v.id::text`,
    columns: sql`s.code as style_code, s.name as style_name, v.sku, v.color, v.size`,
    groupBy: sql`v.id, s.code, s.name, v.sku, v.color, v.size`,
    orderBy: sql`s.name, v.sku`,
  },
  style: {
    key: sql`s.id::text`,
    columns: sql`s.code as style_code, s.name as style_name, null::text as sku, null::text as color, null::text as size`,
    groupBy: sql`s.id, s.code, s.name`,
    orderBy: sql`s.name`,
  },
  color: {
    key: sql`s.id::text || '|' || v.color`,
    columns: sql`s.code as style_code, s.name as style_name, null::text as sku, v.color, null::text as size`,
    groupBy: sql`s.id, s.code, s.name, v.color`,
    orderBy: sql`s.name, v.color`,
  },
  size: {
    key: sql`v.size`,
    columns: sql`null::text as style_code, null::text as style_name, null::text as sku, null::text as color, v.size`,
    groupBy: sql`v.size`,
    orderBy: sql`v.size`,
  },
};

/** Numeric sizes in numeric order (38, 39, 40.5), others alphabetically after them. */
export function compareSizes(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  if (!Number.isNaN(na)) return -1;
  if (!Number.isNaN(nb)) return 1;
  return a.localeCompare(b);
}

/** Today's date in Nepal, YYYY-MM-DD. */
export function nepalToday(now = new Date()): string {
  return new Date(now.getTime() + (5 * 60 + 45) * 60_000).toISOString().slice(0, 10);
}
