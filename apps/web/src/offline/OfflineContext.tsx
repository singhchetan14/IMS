import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../api';
import { useAuth } from '../auth/AuthContext';
import { queueCounts, syncQueue, type QueueCounts, type SyncResult } from './queue';

const SYNC_EVERY_MS = 30_000;

interface OfflineState {
  online: boolean;
  counts: QueueCounts;
  syncing: boolean;
  lastSync: SyncResult | null;
  /** Bumps whenever the queue changes, so lists can reload. */
  version: number;
  syncNow: () => Promise<void>;
  /** Call after adding to or changing the queue. */
  changed: () => void;
}

const OfflineContext = createContext<OfflineState | null>(null);

export function OfflineProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [online, setOnline] = useState(() => navigator.onLine);
  const [counts, setCounts] = useState<QueueCounts>({ queued: 0, needsAttention: 0 });
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<SyncResult | null>(null);
  const [version, setVersion] = useState(0);
  const running = useRef(false);

  const tenantId = user?.tenantId;
  const userId = user?.id;

  const reloadCounts = useCallback(async () => {
    if (!tenantId) return;
    try {
      setCounts(await queueCounts(tenantId));
    } catch {
      // IndexedDB unavailable: offline selling is off, online selling still works.
    }
  }, [tenantId]);

  const changed = useCallback(() => {
    setVersion((v) => v + 1);
    void reloadCounts();
  }, [reloadCounts]);

  const syncNow = useCallback(async () => {
    if (!tenantId || !userId || running.current) return;
    running.current = true;
    setSyncing(true);
    try {
      const result = await syncQueue(api, { tenantId, userId });
      setLastSync(result);
      if (result.synced > 0) {
        void queryClient.invalidateQueries({ queryKey: ['sales'] });
        void queryClient.invalidateQueries({ queryKey: ['balances'] });
      }
      if (result.stoppedBy === 'network') setOnline(false);
    } catch {
      // Storage errors: try again on the next tick.
    } finally {
      running.current = false;
      setSyncing(false);
      changed();
    }
  }, [tenantId, userId, queryClient, changed]);

  useEffect(() => {
    const up = () => {
      setOnline(true);
      void syncNow();
    };
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, [syncNow]);

  // On sign-in / app start, then every 30 seconds.
  useEffect(() => {
    if (!tenantId) return;
    const first = window.setTimeout(() => {
      void reloadCounts();
      void syncNow();
    }, 0);
    const timer = window.setInterval(() => {
      if (navigator.onLine) void syncNow();
    }, SYNC_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [tenantId, reloadCounts, syncNow]);

  const value = useMemo<OfflineState>(
    () => ({ online, counts, syncing, lastSync, version, syncNow, changed }),
    [online, counts, syncing, lastSync, version, syncNow, changed],
  );
  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

export function useOffline(): OfflineState {
  const ctx = useContext(OfflineContext);
  if (!ctx) throw new Error('useOffline must be used inside OfflineProvider');
  return ctx;
}
