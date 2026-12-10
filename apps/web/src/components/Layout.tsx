import type { Permission } from '@ims/shared';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  permission?: Permission;
}

const NAV: NavItem[] = [
  { to: '/', label: 'Home', icon: '⌂' },
  { to: '/sell', label: 'Sell', icon: '₨', permission: 'sales:create' },
  { to: '/products', label: 'Products', icon: '▦', permission: 'catalog:read' },
  { to: '/stock', label: 'Stock', icon: '▤', permission: 'inventory:read' },
  { to: '/sales', label: 'Sales', icon: '≡', permission: 'sales:read' },
  { to: '/customers', label: 'Customers', icon: '☺', permission: 'customers:read' },
  { to: '/purchasing', label: 'Buying', icon: '⇩', permission: 'purchasing:read' },
  { to: '/counts', label: 'Counts', icon: '#', permission: 'counts:count' },
  { to: '/transfers', label: 'Transfers', icon: '⇄', permission: 'transfers:manage' },
  { to: '/locations', label: 'Locations', icon: '⌖', permission: 'locations:read' },
  { to: '/audit', label: 'Audit', icon: '✓', permission: 'audit:read' },
];

export function Layout() {
  const { user, can, signOut } = useAuth();
  const navigate = useNavigate();
  const items = NAV.filter((n) => !n.permission || can(n.permission));

  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <aside className="sidebar">
        <div className="brand">
          <img src="/icon.svg" alt="" width={28} height={28} />
          <span>IMS</span>
        </div>
        <nav aria-label="Main">
          <ul>
            {items.map((n) => (
              <li key={n.to}>
                <NavLink to={n.to} end={n.to === '/'}>
                  <span aria-hidden="true" className="nav-icon">
                    {n.icon}
                  </span>
                  <span className="nav-label">{n.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="sidebar-foot">
          <div className="who">
            <strong>{user?.name}</strong>
            <span className="muted">{user?.tenantSlug}</span>
          </div>
          <button
            type="button"
            className="btn ghost"
            onClick={async () => {
              await signOut();
              navigate('/signin');
            }}
          >
            Sign out
          </button>
        </div>
      </aside>
      <main id="main" className="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
