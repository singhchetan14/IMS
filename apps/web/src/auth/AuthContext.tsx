import { hasPermission, type Permission, type SessionUser } from '@ims/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { api, ApiError } from '../api';
import { clearTenantData } from '../offline/queue';
import { rememberedUser, rememberUser } from '../offline/session';
import { clearApiCache } from '../sw/register';

interface AuthState {
  user: SessionUser | null;
  loading: boolean;
  setUser: (user: SessionUser | null) => void;
  signOut: () => Promise<void>;
  can: (permission: Permission) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);
const ME_KEY = ['auth', 'me'] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const me = useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        const res = await api.get<{ user: SessionUser }>('/v1/auth/me');
        rememberUser(res.user);
        return res.user;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          rememberUser(null);
          return null;
        }
        // No connection: keep the till open for the last signed-in user (see ADR 0006).
        if (err instanceof ApiError && err.status === 0) {
          const cached = rememberedUser();
          if (cached) return cached;
        }
        throw err;
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });

  const setUser = useCallback(
    (user: SessionUser | null) => {
      rememberUser(user);
      // A different person may have used this device: drop cached API answers.
      void clearApiCache();
      queryClient.setQueryData(ME_KEY, user);
    },
    [queryClient],
  );

  const signOut = useCallback(async () => {
    const tenantId = (queryClient.getQueryData(ME_KEY) as SessionUser | null | undefined)?.tenantId;
    try {
      await api.post('/v1/auth/logout');
    } catch {
      // Offline: the cookies expire on their own; forget the session on this device anyway.
    } finally {
      rememberUser(null);
      await clearApiCache();
      if (tenantId) await clearTenantData(tenantId).catch(() => undefined);
      queryClient.clear();
      queryClient.setQueryData(ME_KEY, null);
    }
  }, [queryClient]);

  const value = useMemo<AuthState>(() => {
    const user = me.data ?? null;
    return {
      user,
      loading: me.isPending,
      setUser,
      signOut,
      can: (permission) => (user ? hasPermission(user.roles, permission) : false),
    };
  }, [me.data, me.isPending, setUser, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
