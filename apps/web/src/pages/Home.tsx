import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  api,
  type DraftOrdersResult,
  type OwnerDashboard,
  type Supplier,
  type VariantSummary,
} from '../api';
import { useAuth } from '../auth/AuthContext';
import { Dialog, Empty, ErrorNote, Loading } from '../components/ui';
import { formatMoney } from '../lib/money';
import { describeDraftOrders } from './reorderShared';
import { reasonLabel } from './stockShared';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { okToSignOut } from '../offline/signOutGuard';

function itemLabel(v: VariantSummary | null): string {
  if (!v) return 'Item';
  return [v.styleName, v.color, v.size, v.width].filter(Boolean).join(' · ');
}

/** The owner's home screen: one card per thing to do today, each with one button. */
export function Home() {
  const { user, can, signOut } = useAuth();
  const navigate = useNavigate();
  const [reorderOpen, setReorderOpen] = useState(false);
  const dashboard = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<OwnerDashboard>('/v1/dashboard/today'),
    enabled: can('inventory:read'),
    refetchInterval: 60_000,
  });
  const d = dashboard.data;
  const canReorder = can('replenishment:manage') && can('purchasing:manage');

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Hello, {user?.name.split(' ')[0]}</h1>
          <p className="muted">Here is what needs attention today.</p>
        </div>
        <LanguageSwitch className="mobile-only" />
        <button
          type="button"
          className="btn ghost mobile-only"
          onClick={async () => {
            if (!(await okToSignOut(user))) return;
            await signOut();
            navigate('/signin');
          }}
        >
          Sign out
        </button>
      </header>

      <ErrorNote error={dashboard.error} />
      {dashboard.isLoading && <Loading />}

      {d && (
        <>
          <div className="stats">
            {d.sales && (
              <div className="stat card">
                <span className="stat-num">{formatMoney(d.sales.totalMinor)}</span>
                <span className="stat-label">
                  Sales today · {d.sales.count} {d.sales.count === 1 ? 'sale' : 'sales'}
                </span>
              </div>
            )}
            <Link className={`stat card ${d.lowStock.count ? 'warn' : ''}`} to="/stock?filter=low">
              <span className="stat-num">{d.lowStock.count}</span>
              <span className="stat-label">Low stock</span>
            </Link>
            {d.purchaseOrdersDue && (
              <Link className="stat card" to="/purchasing">
                <span className="stat-num">{d.purchaseOrdersDue.count}</span>
                <span className="stat-label">Deliveries due</span>
              </Link>
            )}
          </div>

          <div className="card dash-card">
            <div className="dash-head">
              <h2>Low stock</h2>
              {canReorder && d.lowStock.count > 0 ? (
                <button
                  type="button"
                  className="btn primary small"
                  onClick={() => setReorderOpen(true)}
                >
                  Reorder
                </button>
              ) : (
                <Link className="btn small" to="/stock?filter=low">
                  View stock
                </Link>
              )}
            </div>
            {d.lowStock.items.length === 0 ? (
              <Empty>Nothing is running low.</Empty>
            ) : (
              <ul className="list">
                {d.lowStock.items.map((i) => (
                  <li key={`${i.variantId}:${i.locationId}`}>
                    <span>
                      {itemLabel(i.variant)}
                      {i.soldLast30Days > 0 && (
                        <small className="muted"> · {i.soldLast30Days} sold in 30 days</small>
                      )}
                    </span>
                    <span className="badge warn">
                      {i.available} left{i.onOrder ? ` · ${i.onOrder} on order` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {d.sales && (
            <div className="card dash-card">
              <div className="dash-head">
                <h2>Best sellers today</h2>
                {can('sales:create') && (
                  <Link className="btn small" to="/sell">
                    New sale
                  </Link>
                )}
              </div>
              {d.topSelling?.length ? (
                <ul className="list">
                  {d.topSelling.map((t, i) => (
                    <li key={t.variant?.id ?? i}>
                      <span>{itemLabel(t.variant)}</span>
                      <span className="qty">
                        {t.quantity} · {formatMoney(t.totalMinor)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>No sales yet today.</Empty>
              )}
            </div>
          )}

          {d.purchaseOrdersDue && (
            <div className="card dash-card">
              <div className="dash-head">
                <h2>Deliveries due</h2>
                <Link className="btn small" to="/purchasing">
                  Receive
                </Link>
              </div>
              {d.purchaseOrdersDue.items.length ? (
                <ul className="list">
                  {d.purchaseOrdersDue.items.map((o) => (
                    <li key={o.id}>
                      <span>
                        {o.number} · {o.supplierName}
                      </span>
                      <span className="muted">{o.expectedDate ?? 'No date'}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty>No deliveries due in the next 3 days.</Empty>
              )}
            </div>
          )}

          <div className="card dash-card">
            <h2>Recent stock changes</h2>
            {d.recentMovements.length ? (
              <ul className="list">
                {d.recentMovements.map((m) => (
                  <li key={m.id}>
                    <span>
                      {reasonLabel(m.reason)} · {m.variant?.sku ?? 'Item'}
                    </span>
                    <span className={m.quantity > 0 ? 'qty in' : 'qty out'}>
                      {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty>No stock changes yet. Add a product, then receive stock.</Empty>
            )}
          </div>
        </>
      )}

      <Dialog title="Reorder low stock" open={reorderOpen} onClose={() => setReorderOpen(false)}>
        <ReorderForm onDone={() => setReorderOpen(false)} />
      </Dialog>
    </section>
  );
}

function ReorderForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState('');
  const suppliers = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api.get<{ items: Supplier[] }>('/v1/purchasing/suppliers?limit=200'),
  });
  const create = useMutation({
    mutationFn: () =>
      api.post<DraftOrdersResult>(
        '/v1/replenishment/draft-orders',
        supplierId ? { fallbackSupplierId: supplierId } : {},
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
  });

  if (create.data) {
    return (
      <div className="stack">
        <p role="status">{describeDraftOrders(create.data)}</p>
        <div className="row">
          <Link className="btn primary" to="/purchasing" onClick={onDone}>
            Review orders
          </Link>
          <button type="button" className="btn ghost" onClick={onDone}>
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <p className="muted">
        Draft purchase orders are made for everything low, filling each item up to its maximum.
        Nothing is sent to suppliers until you place the order.
      </p>
      <div className="field">
        <label htmlFor="reorder-supplier">Supplier for items without a preferred one</label>
        <select
          id="reorder-supplier"
          value={supplierId}
          onChange={(e) => setSupplierId(e.target.value)}
        >
          <option value="">Skip those items</option>
          {suppliers.data?.items.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <ErrorNote error={create.error ?? suppliers.error} />
      <button type="submit" className="btn primary wide" disabled={create.isPending}>
        {create.isPending ? 'Creating…' : 'Create draft orders'}
      </button>
    </form>
  );
}
