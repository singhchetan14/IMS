import type { Permission } from '@ims/shared';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth/AuthContext';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { Audit } from './pages/Audit';
import { Home } from './pages/Home';
import { Locations } from './pages/Locations';
import { Products } from './pages/Products';
import { Purchasing } from './pages/Purchasing';
import { SignIn } from './pages/SignIn';
import { SignUp } from './pages/SignUp';
import { Stock } from './pages/Stock';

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
          path="purchasing"
          element={
            <RequirePermission permission="purchasing:read">
              <Purchasing />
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
