import {useQuery, useQueryClient} from '@tanstack/react-query';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type {Branch, ModuleKey, OfflineMutation, PublicUser, RolePermissions} from '../types/index.ts';
import {
  api,
  getErrorMessage,
  TOKEN_STORAGE_KEY,
  USER_STORAGE_KEY,
} from '../lib/api.ts';
import {
  type BootstrapSnapshot,
  clearCachedSnapshot,
  enqueueOfflineMutation,
  flushOfflineQueue,
  getOfflineQueue,
  loadCachedSnapshot,
  saveCachedSnapshot,
} from '../lib/offlineSync.ts';
import {useTheme} from './ThemeContext.tsx';
import {useToast} from './ToastContext.tsx';

interface AuthContextValue {
  user: PublicUser | null;
  token: string | null;
  data: BootstrapSnapshot | null;
  isLoading: boolean;
  isOnline: boolean;
  pendingSyncCount: number;
  allowedBranches: Branch[];
  hasAllBranches: boolean;
  canAccessBranch: (branchId: string) => boolean;
  loginSuccess: (token: string, user: PublicUser) => void;
  logout: () => Promise<void>;
  refreshData: () => Promise<void>;
  syncNow: () => Promise<void>;
  can: (
    module: ModuleKey,
    action: 'view' | 'create' | 'update' | 'delete' | 'export'
  ) => boolean;
  canSpecial: (key: keyof RolePermissions['special']) => boolean;
  queueOfflineAction: (
    type: OfflineMutation['type'],
    payload: Record<string, unknown>,
    optimisticUpdater: (prev: BootstrapSnapshot) => BootstrapSnapshot
  ) => void;
  updateLocalSnapshot: (
    updater: (prev: BootstrapSnapshot) => BootstrapSnapshot
  ) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{children: React.ReactNode}> = ({
  children,
}) => {
  const {toast} = useToast();
  const {applyServerTheme} = useTheme();
  const queryClient = useQueryClient();

  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_STORAGE_KEY)
  );
  const [cachedUser, setCachedUser] = useState<PublicUser | null>(() => {
    try {
      const raw = localStorage.getItem(USER_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as PublicUser) : null;
    } catch {
      return null;
    }
  });

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(
    () => getOfflineQueue().length
  );

  const bootstrapQuery = useQuery<BootstrapSnapshot | null>({
    queryKey: ['bootstrap', token],
    enabled: Boolean(token),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    refetchInterval: () =>
      typeof navigator !== 'undefined' && navigator.onLine ? 8_000 : false,
    refetchIntervalInBackground: false,
    retry: false,
    queryFn: async () => {
      try {
        const res = await api.get<BootstrapSnapshot>('/bootstrap', {
          headers: {'Cache-Control': 'no-cache', Pragma: 'no-cache'},
        });
        saveCachedSnapshot(res.data);
        if (res.data.user) {
          setCachedUser(res.data.user);
          localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(res.data.user));
        }
        applyServerTheme(res.data.config?.theme);
        return res.data;
      } catch (err: any) {
        if (err?.response?.status === 401) {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
          localStorage.removeItem(USER_STORAGE_KEY);
          clearCachedSnapshot();
          setToken(null);
          setCachedUser(null);
          return null;
        }
        // Only fall back to localStorage snapshot when genuinely offline / network unreachable.
        const offlineOrNetworkErr =
          (typeof navigator !== 'undefined' && !navigator.onLine) || !err?.response;
        if (offlineOrNetworkErr) {
          const cached = loadCachedSnapshot();
          if (cached) return cached;
        }
        throw err;
      }
    },
  });

  const refreshData = useCallback(async () => {
    await queryClient.refetchQueries({queryKey: ['bootstrap']});
  }, [queryClient]);

  const syncNow = useCallback(async () => {
    const queue = getOfflineQueue();
    if (queue.length === 0) return;
    const {synced, failed} = await flushOfflineQueue();
    setPendingSyncCount(getOfflineQueue().length);
    if (synced > 0) {
      toast(
        'Offline Data Synchronized',
        `Synced ${synced} queued transaction(s) to the server${failed ? ` (${failed} pending)` : ''}.`,
        'success'
      );
      await refreshData();
    }
  }, [refreshData, toast]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      toast('Connection Restored', 'Checking offline queue for synchronization...', 'info');
      void syncNow();
    };
    const onOffline = () => {
      setIsOnline(false);
      toast(
        'Offline Mode Active',
        'Operations continue seamlessly using cached data and will sync on reconnect.',
        'warning'
      );
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [syncNow, toast]);

  const loginSuccess = useCallback(
    (newToken: string, newUser: PublicUser) => {
      clearCachedSnapshot();
      localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(newUser));
      setToken(newToken);
      setCachedUser(newUser);
      void queryClient.invalidateQueries({queryKey: ['bootstrap']});
    },
    [queryClient]
  );

  const logout = useCallback(async () => {
    try {
      if (navigator.onLine && token) {
        await api.post('/auth/logout');
      }
    } catch {
      // ignore network errors on logout
    }
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    clearCachedSnapshot();
    setToken(null);
    setCachedUser(null);
    queryClient.clear();
  }, [queryClient, token]);

  // Idle session timeout enforcement
  const lastActivityRef = useRef<number>(Date.now());
  useEffect(() => {
    if (!token) return;
    const touch = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('mousemove', touch);
    window.addEventListener('keydown', touch);
    window.addEventListener('click', touch);

    const timer = window.setInterval(() => {
      const timeoutMin =
        bootstrapQuery.data?.config?.security?.sessionTimeoutMinutes || 60;
      const elapsedMin = (Date.now() - lastActivityRef.current) / 60000;
      if (elapsedMin >= timeoutMin) {
        toast(
          'Session Timed Out',
          `Signed out automatically after ${timeoutMin} minutes of inactivity.`,
          'warning'
        );
        void logout();
      }
    }, 30_000);

    return () => {
      window.removeEventListener('mousemove', touch);
      window.removeEventListener('keydown', touch);
      window.removeEventListener('click', touch);
      window.clearInterval(timer);
    };
  }, [bootstrapQuery.data?.config?.security?.sessionTimeoutMinutes, logout, toast, token]);

  const activeUser = bootstrapQuery.data?.user || cachedUser;
  const snapshotData = bootstrapQuery.data ?? (!isOnline ? loadCachedSnapshot() : null);

  const hasAllBranches = React.useMemo(() => {
    if (!activeUser) return false;
    if (
      activeUser.roleId === 'role-super-admin' ||
      (activeUser.roleName || '').trim().toLowerCase() === 'super admin'
    ) {
      return true;
    }
    return activeUser.branchAccessMode === 'ALL';
  }, [activeUser]);

  const allowedBranchIdSet = React.useMemo(() => {
    if (!activeUser || hasAllBranches) return null;
    if (activeUser.branchAccessMode === 'SELECTED') {
      return new Set(
        Array.from(
          new Set([
            activeUser.branchId,
            ...(Array.isArray(activeUser.allowedBranchIds) ? activeUser.allowedBranchIds : []),
          ].filter(Boolean))
        )
      );
    }
    return new Set([activeUser.branchId].filter(Boolean));
  }, [activeUser, hasAllBranches]);

  const allowedBranches = React.useMemo(() => {
    const all = (snapshotData?.branches || []).filter((b) => !b.deletedAt && b.status === 'ACTIVE');
    if (!allowedBranchIdSet) return all;
    const matched = all.filter((b) => allowedBranchIdSet.has(b.id));
    return matched.length > 0 ? matched : all.filter((b) => b.id === activeUser?.branchId);
  }, [snapshotData?.branches, allowedBranchIdSet, activeUser?.branchId]);

  const canAccessBranch = useCallback(
    (targetBranchId: string) => {
      if (!targetBranchId) return false;
      if (hasAllBranches || !allowedBranchIdSet) return true;
      return allowedBranchIdSet.has(targetBranchId);
    },
    [hasAllBranches, allowedBranchIdSet]
  );

  const can = useCallback(
    (
      module: ModuleKey,
      action: 'view' | 'create' | 'update' | 'delete' | 'export'
    ) => {
      return Boolean(activeUser?.permissions?.modules?.[module]?.[action]);
    },
    [activeUser]
  );

  const canSpecial = useCallback(
    (key: keyof RolePermissions['special']) => {
      return Boolean(activeUser?.permissions?.special?.[key]);
    },
    [activeUser]
  );

  const updateLocalSnapshot = useCallback(
    (updater: (prev: BootstrapSnapshot) => BootstrapSnapshot) => {
      queryClient.setQueryData<BootstrapSnapshot | null>(
        ['bootstrap', token],
        (prev) => {
          if (!prev) return prev;
          const next = updater(prev);
          saveCachedSnapshot(next);
          return next;
        }
      );
    },
    [queryClient, token]
  );

  const queueOfflineAction = useCallback(
    (
      type: OfflineMutation['type'],
      payload: Record<string, unknown>,
      optimisticUpdater: (prev: BootstrapSnapshot) => BootstrapSnapshot
    ) => {
      enqueueOfflineMutation(type, payload);
      setPendingSyncCount(getOfflineQueue().length);
      updateLocalSnapshot(optimisticUpdater);
    },
    [updateLocalSnapshot]
  );

  useEffect(() => {
    if (bootstrapQuery.isError && !snapshotData) {
      toast('Connection Error', getErrorMessage(bootstrapQuery.error), 'error');
    }
  }, [bootstrapQuery.isError, bootstrapQuery.error, snapshotData, toast]);

  return (
    <AuthContext.Provider
      value={{
        user: activeUser,
        token,
        data: snapshotData,
        isLoading: Boolean(token) && bootstrapQuery.isLoading && !snapshotData,
        isOnline,
        pendingSyncCount,
        allowedBranches,
        hasAllBranches,
        canAccessBranch,
        loginSuccess,
        logout,
        refreshData,
        syncNow,
        can,
        canSpecial,
        queueOfflineAction,
        updateLocalSnapshot,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
