import type { Permission } from '@ims/shared';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth/AuthContext';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { Account } from './pages/Account';
import { Audit } from './pages/Audit';
import { Customers } from './pages/Customers';
import { Home } from './pages/Home';
import { Labels } from './pages/Labels';
import { Reports } from './pages/Reports';
import { Locations } from './pages/Locations';
import { Users } from './pages/Users';
import { Pos } from './pages/Pos';
import { Import } from './pages/Import';
import { Products } from './pages/Products';
import { Sales } from './pages/Sales';
import { Purchasing } from './pages/Purchasing';
import { Reorder } from './pages/Reorder';
import { Counts } from './pages/Counts';
import { Transfers } from './pages/Transfers';
import { SignIn } from './pages/SignIn';
import { SignUp } from './pages/SignUp';
import { Stock } from './pages/Stock';
import { VerifyEmail } from './pages/VerifyEmail';

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/signin" replace />;
  return children;
}

function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  const { can } = useAuth();
  return can(permission) ? children : <Navigate to="/" replace />;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  return user ? <Navigate to="/" replace /> : children;
}

export function App() {
  return (
    <Routes>
      <Route
        path="/signin"
        element={
          <GuestOnly>
            <SignIn />
          </GuestOnly>
        }
      />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route
        path="/signup"
        element={
          <GuestOnly>
            <SignUp />
          </GuestOnly>
        }
      />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<Home />} />
        <Route
          path="products/import"
          element={
            <RequirePermission permission="catalog:write">
              <Import />
            </RequirePermission>
          }
        />
        <Route
          path="products"
          element={
            <RequirePermission permission="catalog:read">
              <Products />
            </RequirePermission>
          }
        />
        <Route
          path="stock"
          element={
            <RequirePermission permission="inventory:read">
              <Stock />
            </RequirePermission>
          }
        />
        <Route
          path="sell"
          element={
            <RequirePermission permission="sales:create">
              <Pos />
            </RequirePermission>
          }
        />
        <Route
          path="sales"
          element={
            <RequirePermission permission="sales:read">
              <Sales />
            </RequirePermission>
          }
        />
        <Route
          path="customers"
          element={
            <RequirePermission permission="customers:read">
              <Customers />
            </RequirePermission>
          }
        />
        <Route
          path="purchasing"
          element={
            <RequirePermission permission="purchasing:read">
              <Purchasing />
            </RequirePermission>
          }
        />
        <Route
          path="reorder"
          element={
            <RequirePermission permission="replenishment:read">
              <Reorder />
            </RequirePermission>
          }
        />
        <Route
          path="counts"
          element={
            <RequirePermission permission="counts:count">
              <Counts />
            </RequirePermission>
          }
        />
        <Route
          path="reports"
          element={
            <RequirePermission permission="reports:read">
              <Reports />
            </RequirePermission>
          }
        />
        <Route
          path="transfers"
          element={
            <RequirePermission permission="inventory:read">
              <Transfers />
            </RequirePermission>
          }
        />
        <Route
          path="labels"
          element={
            <RequirePermission permission="catalog:read">
              <Labels />
            </RequirePermission>
          }
        />
        <Route
          path="users"
          element={
            <RequirePermission permission="users:read">
              <Users />
            </RequirePermission>
          }
        />
        <Route
          path="locations"
          element={
            <RequirePermission permission="locations:read">
              <Locations />
            </RequirePermission>
          }
        />
        <Route path="account" element={<Account />} />
        <Route
          path="audit"
          element={
            <RequirePermission permission="audit:read">
              <Audit />
            </RequirePermission>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
