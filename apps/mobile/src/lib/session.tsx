import { hasPermission, type Permission } from '@ims/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { ApiError, createApiClient, type ApiClient } from './api';
import { apiConfig } from './env';
import { saveRemembered } from './remembered';
import type { LoginResult, SessionUser } from './types';

type Status = 'loading' | 'signedOut' | 'mfa' | 'signedIn';

interface Session {
  status: Status;
  user: SessionUser | null;
  api: ApiClient | null;
  signIn: (input: { tenantSlug: string; email: string; password: string }) => Promise<void>;
  verifyMfa: (input: { code: string } | { recoveryCode: string }) => Promise<void>;
  signOut: () => Promise<void>;
  can: (permission: Permission) => boolean;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>(apiConfig.url ? 'loading' : 'signedOut');
  const [user, setUser] = useState<SessionUser | null>(null);

  const api = useMemo(
    () =>
      apiConfig.url
        ? createApiClient({
            baseUrl: apiConfig.url,
            onSessionExpired: () => {
              setUser(null);
              setStatus('signedOut');
            },
          })
        : null,
    [],
  );

  // A session cookie from an earlier launch may still be valid.
  useEffect(() => {
    if (!api) return;
    let cancelled = false;
    api
      .get<{ user: SessionUser }>('/v1/auth/me')
      .then((r) => {
        if (cancelled) return;
        setUser(r.user);
        setStatus('signedIn');
      })
      .catch(() => {
        if (!cancelled) setStatus('signedOut');
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const signIn = useCallback<Session['signIn']>(
    async (input) => {
      if (!api) throw new ApiError(0, 'NETWORK', apiConfig.error ?? 'The app is not configured.');
      const r = await api.post<LoginResult>('/v1/auth/login', input);
      await saveRemembered({ tenantSlug: input.tenantSlug, email: input.email });
      if ('mfaRequired' in r) {
        setStatus('mfa');
        return;
      }
      setUser(r.user);
      setStatus('signedIn');
    },
    [api],
  );

  const verifyMfa = useCallback<Session['verifyMfa']>(
    async (input) => {
      if (!api) return;
      const r = await api.post<{ user: SessionUser }>('/v1/auth/mfa/verify', input);
      setUser(r.user);
      setStatus('signedIn');
    },
    [api],
  );

  const signOut = useCallback(async () => {
    try {
      await api?.post('/v1/auth/logout');
    } finally {
      setUser(null);
      setStatus('signedOut');
    }
  }, [api]);

  const can = useCallback((p: Permission) => (user ? hasPermission(user.roles, p) : false), [user]);

  const value = useMemo<Session>(
    () => ({ status, user, api, signIn, verifyMfa, signOut, can }),
    [status, user, api, signIn, verifyMfa, signOut, can],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}

/** The API client for screens behind sign-in (the tab layout guarantees there is one). */
export function useApi(): ApiClient {
  const { api } = useSession();
  if (!api) throw new Error('API is not configured');
  return api;
}
