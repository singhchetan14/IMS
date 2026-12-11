import { hasPermission, type MfaStatus, type Permission, type SessionUser } from '@ims/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { api, ApiError } from '../api';
import { clearTenantData } from '../offline/queue';
import { rememberedUser, rememberUser } from '../offline/session';
import { clearApiCache } from '../sw/register';

interface AuthState {
  user: SessionUser | null;
  /** Two-factor state of the signed-in user; null while offline or unknown. */
  mfa: MfaStatus | null;
  loading: boolean;
  setUser: (user: SessionUser | null) => void;
  signOut: () => Promise<void>;
  can: (permission: Permission) => boolean;
  /** Reloads the signed-in user and their two-factor state from the server. */
  reload: () => Promise<void>;
}

interface Me {
  user: SessionUser | null;
  mfa: MfaStatus | null;
}

const AuthContext = createContext<AuthState | null>(null);
const ME_KEY = ['auth', 'me'] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const me = useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<Me> => {
      try {
        const res = await api.get<{ user: SessionUser; mfa: MfaStatus }>('/v1/auth/me');
        rememberUser(res.user);
        return { user: res.user, mfa: res.mfa ?? null };
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          rememberUser(null);
          return { user: null, mfa: null };
        }
        // No connection: keep the till open for the last signed-in user (see ADR 0006).
        if (err instanceof ApiError && err.status === 0) {
          const cached = rememberedUser();
          if (cached) return { user: cached, mfa: null };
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
      queryClient.setQueryData<Me>(ME_KEY, { user, mfa: null });
      // Fetch the two-factor state in the background (enrolment reminder).
      if (user) void queryClient.invalidateQueries({ queryKey: ME_KEY });
    },
    [queryClient],
  );

  const signOut = useCallback(async () => {
    const tenantId = queryClient.getQueryData<Me>(ME_KEY)?.user?.tenantId;
    try {
      await api.post('/v1/auth/logout');
    } catch {
      // Offline: the cookies expire on their own; forget the session on this device anyway.
    } finally {
      rememberUser(null);
      await clearApiCache();
      if (tenantId) await clearTenantData(tenantId).catch(() => undefined);
      queryClient.clear();
      queryClient.setQueryData<Me>(ME_KEY, { user: null, mfa: null });
    }
  }, [queryClient]);

  const reload = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ME_KEY });
  }, [queryClient]);

  const value = useMemo<AuthState>(() => {
    const user = me.data?.user ?? null;
    return {
      user,
      mfa: me.data?.mfa ?? null,
      loading: me.isPending,
      setUser,
      signOut,
      reload,
      can: (permission) => (user ? hasPermission(user.roles, permission) : false),
    };
  }, [me.data, me.isPending, setUser, signOut, reload]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
