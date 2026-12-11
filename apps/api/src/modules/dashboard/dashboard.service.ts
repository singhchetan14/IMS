import { Injectable } from '@nestjs/common';
import { assertLocationAllowed, filterByScope } from '../../common/location-scope';
import { addDays, hasPermission, kathmanduDate, kathmanduDayRange } from '@ims/shared';
import type { AuthUser } from '../../common/auth-context';
import { DatabaseService } from '../../db/database.service';
import { CatalogService, type VariantSummary } from '../catalog';
import { InventoryService, type StockMovement } from '../inventory';
import { PurchasingService } from '../purchasing';
import { ReplenishmentService, type LowStockItem } from '../replenishment';
import { SalesService } from '../sales';

/** What the card's one button does in the app. */
export type DashboardAction = 'sell' | 'reorder' | 'receive' | 'view_stock';

export interface OwnerDashboard {
  date: string;
  locationId: string | null;
  sales: { count: number; totalMinor: number; vatMinor: number; action: DashboardAction } | null;
  topSelling: { variant: VariantSummary | null; quantity: number; totalMinor: number }[] | null;
  lowStock: {
    count: number;
    /** Low items in the best-selling sizes of the last 30 days first. */
    items: (LowStockItem & { soldLast30Days: number })[];
    action: DashboardAction;
  };
  purchaseOrdersDue: {
    count: number;
    items: {
      id: string;
      number: string;
      supplierName: string;
      expectedDate: string | null;
      status: string;
    }[];
    action: DashboardAction;
  } | null;
  recentMovements: (Omit<StockMovement, 'idempotencyKey' | 'requestHash'> & {
    variant: VariantSummary | null;
  })[];
}

const DUE_WITHIN_DAYS = 3;

/**
 * The owner's home screen: "what do I need to do today?". Read-only; it owns no tables and
 * reads other modules through their public services, in one tenant transaction.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly db: DatabaseService,
    private readonly catalog: CatalogService,
    private readonly inventory: InventoryService,
    private readonly purchasing: PurchasingService,
    private readonly replenishment: ReplenishmentService,
    private readonly sales: SalesService,
  ) {}

  async today(
    auth: AuthUser,
    opts: { date?: string; locationId?: string },
  ): Promise<OwnerDashboard> {
    const date = opts.date ?? kathmanduDate();
    const day = kathmanduDayRange(date);
    const last30 = { start: kathmanduDayRange(addDays(date, -29)).start, end: day.end };
    const canSeeSales = hasPermission(auth.roles, 'sales:read');
    const canSeePurchasing = hasPermission(auth.roles, 'purchasing:read');
    const locationId = opts.locationId;
    if (locationId) assertLocationAllowed(auth, locationId);
    // Store staff see only their outlets (#27); null = every location.
    const locationIds = auth.locationIds;

    return this.db.withTenant(
      auth.tenantId,
      async (tx) => {
        const [summary, topToday, sold30, low, due, recent] = await Promise.all([
          canSeeSales ? this.sales.salesSummaryInTx(tx, { ...day, locationId, locationIds }) : null,
          canSeeSales
            ? this.sales.topVariantsInTx(tx, { ...day, locationId, locationIds, limit: 5 })
            : null,
          this.sales.topVariantsInTx(tx, { ...last30, locationId, locationIds, limit: 1000 }),
          this.replenishment
            .lowStockInTx(tx, { locationId })
            .then((rows) => filterByScope(auth, rows, (r) => r.locationId)),
          canSeePurchasing
            ? this.purchasing.ordersDueInTx(tx, {
                until: addDays(date, DUE_WITHIN_DAYS),
                limit: 50,
                locationId,
                locationIds,
              })
            : null,
          this.inventory.recentMovementsInTx(tx, { limit: 5, locationId, locationIds }),
        ]);

        const soldBy = new Map(sold30.map((s) => [s.variantId, s.quantity]));
        const lowItems = low
          .map((l) => ({ ...l, soldLast30Days: soldBy.get(l.variantId) ?? 0 }))
          .sort((a, b) => b.soldLast30Days - a.soldLast30Days || a.available - b.available)
          .slice(0, 5);

        const ids = new Set<string>([
          ...(topToday ?? []).map((t) => t.variantId),
          ...recent.map((m) => m.variantId),
        ]);
        const summaries = await this.catalog.variantSummaries(tx, [...ids]);
        const byId = new Map(summaries.map((s) => [s.id, s]));

        return {
          date,
          locationId: locationId ?? null,
          sales: summary ? { ...summary, action: 'sell' } : null,
          topSelling: topToday
            ? topToday.map((t) => ({
                variant: byId.get(t.variantId) ?? null,
                quantity: t.quantity,
                totalMinor: t.totalMinor,
              }))
            : null,
          lowStock: { count: low.length, items: lowItems, action: 'reorder' },
          purchaseOrdersDue: due
            ? {
                count: due.length,
                items: due.slice(0, 5).map((o) => ({
                  id: o.id,
                  number: o.number,
                  supplierName: o.supplierName,
                  expectedDate: o.expectedDate,
                  status: o.status,
                })),
                action: 'receive',
              }
            : null,
          recentMovements: recent.map(({ idempotencyKey: _k, requestHash: _h, ...m }) => ({
            ...m,
            variant: byId.get(m.variantId) ?? null,
          })),
        };
      },
      { isolationLevel: 'repeatable read' },
    );
  }
}
