import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { api, type BalanceRow, type Location, type Movement, type Style } from '../api';
import { useAuth } from '../auth/AuthContext';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { Empty, ErrorNote } from '../components/ui';
import { LOW_STOCK_THRESHOLD, reasonLabel } from './stockShared';

export function Home() {
  const { user, can, signOut } = useAuth();
  const navigate = useNavigate();
  const styles = useQuery({
    queryKey: ['styles', ''],
    queryFn: () => api.get<{ items: Style[] }>('/v1/catalog/styles?limit=200'),
    enabled: can('catalog:read'),
  });
  const locations = useQuery({
    queryKey: ['locations'],
    queryFn: () => api.get<{ items: Location[] }>('/v1/inventory/locations'),
    enabled: can('locations:read'),
  });
  const balances = useQuery({
    queryKey: ['balances'],
    queryFn: () => api.get<{ items: BalanceRow[] }>('/v1/inventory/balances?limit=500'),
    enabled: can('inventory:read'),
  });
  const movements = useQuery({
    queryKey: ['movements', 'recent'],
    queryFn: () => api.get<{ items: Movement[] }>('/v1/inventory/movements?limit=8'),
    enabled: can('inventory:read'),
  });

  const low = (balances.data?.items ?? []).filter((b) => b.available <= LOW_STOCK_THRESHOLD);
  const skuById = new Map((balances.data?.items ?? []).map((b) => [b.variantId, b.variant?.sku]));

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
            await signOut();
            navigate('/signin');
          }}
        >
          Sign out
        </button>
      </header>

      <div className="stats">
        <Link className="stat card" to="/products">
          <span className="stat-num">{styles.data?.items.length ?? '–'}</span>
          <span className="stat-label">Products</span>
        </Link>
        <Link className="stat card" to="/locations">
          <span className="stat-num">{locations.data?.items.length ?? '–'}</span>
          <span className="stat-label">Locations</span>
        </Link>
        <Link className={`stat card ${low.length ? 'warn' : ''}`} to="/stock?filter=low">
          <span className="stat-num">{balances.data ? low.length : '–'}</span>
          <span className="stat-label">Low stock</span>
        </Link>
      </div>

      <ErrorNote error={styles.error ?? balances.error ?? movements.error} />

      <div className="card">
        <h2>Low stock</h2>
        {low.length === 0 ? (
          <Empty>Nothing is running low.</Empty>
        ) : (
          <ul className="list">
            {low.slice(0, 6).map((b) => (
              <li key={`${b.variantId}:${b.locationId}`}>
                <span>
                  {b.variant?.styleName} · {b.variant?.color} · {b.variant?.size}
                </span>
                <span className="badge warn">{b.available} left</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <h2>Recent stock changes</h2>
        {movements.data?.items.length ? (
          <ul className="list">
            {movements.data.items.map((m) => (
              <li key={m.id}>
                <span>
                  {reasonLabel(m.reason)} · {skuById.get(m.variantId) ?? 'Item'}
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
    </section>
  );
}
