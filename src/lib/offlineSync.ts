import type {
  AlertNotification,
  AuditLog,
  Branch,
  Category,
  DeviceSession,
  OfflineMutation,
  Product,
  ProductBatch,
  PublicUser,
  Purchase,
  PurchaseRequest,
  Recipe,
  RecipeProductionRecord,
  Role,
  Sale,
  SalesAllocation,
  StockMovement,
  StockRequisition,
  StockTransfer,
  SystemConfig,
} from '../types/index.ts';
import {api} from './api.ts';

export interface BootstrapSnapshot {
  user: PublicUser;
  branches: Branch[];
  roles: Role[];
  users: PublicUser[];
  deviceSessions: DeviceSession[];
  categories: Category[];
  products: Product[];
  batches: ProductBatch[];
  movements: StockMovement[];
  recipes: Recipe[];
  purchases: Purchase[];
  sales: Sale[];
  transfers: StockTransfer[];
  requisitions: StockRequisition[];
  allocations: SalesAllocation[];
  purchaseRequests: PurchaseRequest[];
  recipeProductions: RecipeProductionRecord[];
  auditLogs: AuditLog[];
  alerts: AlertNotification[];
  config: SystemConfig;
  cachedAt?: string;
}

const SNAPSHOT_KEY = 'guansa_maed_offline_snapshot';
const QUEUE_KEY = 'guansa_maed_offline_queue';

export function loadCachedSnapshot(): BootstrapSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    return raw ? (JSON.parse(raw) as BootstrapSnapshot) : null;
  } catch {
    return null;
  }
}

export function saveCachedSnapshot(data: BootstrapSnapshot): void {
  try {
    localStorage.setItem(
      SNAPSHOT_KEY,
      JSON.stringify({...data, cachedAt: new Date().toISOString()})
    );
  } catch {
    // ignore quota issues
  }
}

export function clearCachedSnapshot(): void {
  try {
    localStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getOfflineQueue(): OfflineMutation[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as OfflineMutation[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineMutation(
  type: OfflineMutation['type'],
  payload: Record<string, unknown>
): OfflineMutation {
  const item: OfflineMutation = {
    id: `off-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type,
    payload,
    createdAt: new Date().toISOString(),
  };
  const next = [...getOfflineQueue(), item];
  localStorage.setItem(QUEUE_KEY, JSON.stringify(next));
  return item;
}

export function clearSyncedMutations(ids: string[]): void {
  const idSet = new Set(ids);
  const remaining = getOfflineQueue().filter((m) => !idSet.has(m.id));
  localStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
}

export async function flushOfflineQueue(): Promise<{
  synced: number;
  failed: number;
}> {
  const queue = getOfflineQueue();
  if (queue.length === 0 || !navigator.onLine) {
    return {synced: 0, failed: 0};
  }
  try {
    const res = await api.post<{
      results: Array<{id: string; status: 'ok' | 'error'}>;
    }>('/sync', {mutations: queue});
    const okIds = res.data.results
      .filter((r) => r.status === 'ok')
      .map((r) => r.id);
    clearSyncedMutations(okIds);
    return {
      synced: okIds.length,
      failed: queue.length - okIds.length,
    };
  } catch {
    return {synced: 0, failed: queue.length};
  }
}
