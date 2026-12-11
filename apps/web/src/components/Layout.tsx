import type { Permission } from '@ims/shared';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { type MessageKey, useI18n } from '../lib/i18n';
import { ConnectionStatus } from './ConnectionStatus';
import { LanguageSwitch } from './LanguageSwitch';
import { okToSignOut } from '../offline/signOutGuard';

interface NavItem {
  to: string;
  label: MessageKey;
  icon: string;
  permission?: Permission;
}

const NAV: NavItem[] = [
  { to: '/', label: 'nav.home', icon: '⌂' },
  { to: '/sell', label: 'nav.sell', icon: '₨', permission: 'sales:create' },
  { to: '/products', label: 'nav.products', icon: '▦', permission: 'catalog:read' },
  { to: '/stock', label: 'nav.stock', icon: '▤', permission: 'inventory:read' },
  { to: '/sales', label: 'nav.sales', icon: '≡', permission: 'sales:read' },
  { to: '/customers', label: 'nav.customers', icon: '☺', permission: 'customers:read' },
  { to: '/purchasing', label: 'nav.purchasing', icon: '⇩', permission: 'purchasing:read' },
  { to: '/reorder', label: 'nav.reorder', icon: '↻', permission: 'replenishment:read' },
  { to: '/counts', label: 'nav.counts', icon: '#', permission: 'counts:count' },
  { to: '/transfers', label: 'nav.transfers', icon: '⇄', permission: 'transfers:manage' },
  { to: '/reports', label: 'nav.reports', icon: '▥', permission: 'reports:read' },
  { to: '/labels', label: 'nav.labels', icon: '▮', permission: 'catalog:read' },
  { to: '/users', label: 'nav.users', icon: '☻', permission: 'users:read' },
  { to: '/locations', label: 'nav.locations', icon: '⌖', permission: 'locations:read' },
  { to: '/audit', label: 'nav.audit', icon: '✓', permission: 'audit:read' },
  { to: '/account', label: 'nav.account', icon: '⚙' },
];

export function Layout() {
  const { user, mfa, can, signOut } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const items = NAV.filter((n) => !n.permission || can(n.permission));
  const onAccount = location.pathname === '/account';
  // MFA_ENFORCEMENT=enforce: the server refuses everything else until two-factor is set up.
  if (mfa?.enforced && !onAccount) return <Navigate to="/account" replace />;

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
                  <span className="nav-label">{t(n.label)}</span>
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
          <LanguageSwitch />
          <button
            type="button"
            className="btn ghost"
            onClick={async () => {
              if (!(await okToSignOut(user))) return;
              await signOut();
              navigate('/signin');
            }}
          >
            {t('action.signOut')}
          </button>
        </div>
      </aside>
      <main id="main" className="main" tabIndex={-1}>
        <ConnectionStatus />
        {mfa?.enrolmentRequired && !onAccount && (
          <p className="notice bad mfa-banner" role="status">
            Owners and admins must use two-factor sign-in. <Link to="/account">Set it up now</Link>
          </p>
        )}
        <Outlet />
      </main>
    </div>
  );
}
