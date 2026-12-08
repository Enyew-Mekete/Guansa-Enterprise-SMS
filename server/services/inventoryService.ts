import type {
  AlertNotification,
  MovementType,
  Product,
} from '../../src/types/index.ts';
import {getDb, uid} from '../db/store.ts';

export function pushAlert(alert: Omit<AlertNotification, 'id' | 'isRead' | 'createdAt'>): void {
  const db = getDb();
  if (db.config?.notifications?.dashboardAlerts === false) return;
  const duplicate = db.alerts.find(
    (a) =>
      !a.isRead &&
      a.type === alert.type &&
      a.productId === alert.productId &&
      (a.branchId || '') === (alert.branchId || '') &&
      (a.batchId || '') === (alert.batchId || '') &&
      a.title === alert.title
  );
  if (duplicate) return;
  db.alerts.unshift({
    ...alert,
    id: uid('alt'),
    isRead: false,
    createdAt: new Date().toISOString(),
  });
}

export function evaluateExpiryAndOverstockAlerts(now = new Date()): boolean {
  const db = getDb();
  const notif = db.config?.notifications || ({} as any);
  if (notif.dashboardAlerts === false) return false;

  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const nearExpiryDays = Math.max(1, Number(notif.nearExpiryDays ?? 14));
  const highQtyThreshold = Math.max(1, Number(notif.highStockExpiryThreshold ?? 100));
  const intervalDays = Math.max(1, Number(notif.highStockExpiryIntervalDays ?? 2));
  const intervalMs = intervalDays * 86400000;
  let changed = false;

  // Group future-expiry batches per product+branch to monitor total high-qty pre-expiry stock
  const futureGroupMap = new Map<
    string,
    {
      product: Product;
      branchId: string;
      branchName: string;
      batchQtySum: number;
      earliestExpiryMs: number;
      earliestBatchId: string;
      earliestBatchNumber: string;
    }
  >();

  for (const batch of db.batches || []) {
    if (batch.deletedAt || batch.quantity <= 0 || !batch.expiryDate) continue;
    const product = db.products.find((p) => p.id === batch.productId && !p.deletedAt);
    if (!product) continue;

    const expiryMs = new Date(batch.expiryDate).getTime();
    if (!Number.isFinite(expiryMs) || expiryMs <= nowMs) continue;

    const branchName =
      db.branches.find((b) => b.id === batch.branchId && !b.deletedAt)?.name || batch.branchId;
    const daysLeft = Math.max(1, Math.ceil((expiryMs - nowMs) / 86400000));

    // Standard Near Expiry warning window
    if (notif.nearExpiryAlerts !== false && daysLeft <= nearExpiryDays) {
      const existingNearExpiry = db.alerts.find(
        (a) =>
          a.type === 'NEAR_EXPIRY' &&
          a.productId === product.id &&
          (a.branchId || '') === batch.branchId &&
          (a.batchId || '') === batch.id
      );
      if (!existingNearExpiry) {
        const beforeLen = db.alerts.length;
        pushAlert({
          type: 'NEAR_EXPIRY',
          severity: daysLeft <= 3 ? 'CRITICAL' : 'WARNING',
          title: `Near Expiry Batch (${branchName}): ${batch.batchNumber}`,
          message: `${batch.quantity} ${product.unit} of ${product.name} at ${branchName} expires in ${daysLeft} day(s) (${new Date(batch.expiryDate).toLocaleDateString()}).`,
          productId: product.id,
          branchId: batch.branchId,
          batchId: batch.id,
          lastNotifiedAt: nowIso,
        });
        if (db.alerts.length !== beforeLen) changed = true;
      }
    }

    const key = `${product.id}::${batch.branchId}`;
    const existingGroup = futureGroupMap.get(key);
    if (!existingGroup) {
      futureGroupMap.set(key, {
        product,
        branchId: batch.branchId,
        branchName,
        batchQtySum: batch.quantity,
        earliestExpiryMs: expiryMs,
        earliestBatchId: batch.id,
        earliestBatchNumber: batch.batchNumber,
      });
    } else {
      existingGroup.batchQtySum = Number((existingGroup.batchQtySum + batch.quantity).toFixed(4));
      if (expiryMs < existingGroup.earliestExpiryMs) {
        existingGroup.earliestExpiryMs = expiryMs;
        existingGroup.earliestBatchId = batch.id;
        existingGroup.earliestBatchNumber = batch.batchNumber;
      }
    }
  }

  if (notif.highStockExpiryAlerts !== false) {
    for (const grp of futureGroupMap.values()) {
      const branchStock = grp.product.branchStocks?.[grp.branchId];
      const monitoredQty =
        branchStock !== undefined
          ? Math.min(grp.batchQtySum, Math.max(0, branchStock))
          : grp.batchQtySum;
      if (monitoredQty <= highQtyThreshold) continue;

      const latestAlert = db.alerts.find(
        (a) =>
          a.type === 'HIGH_STOCK_EXPIRY_WARNING' &&
          a.productId === grp.product.id &&
          (a.branchId || '') === grp.branchId
      );
      const lastMs = latestAlert
        ? new Date(latestAlert.lastNotifiedAt || latestAlert.createdAt).getTime()
        : 0;
      const shouldNotify = !latestAlert || nowMs - lastMs >= intervalMs;
      if (!shouldNotify) continue;

      const daysToExpiry = Math.max(1, Math.ceil((grp.earliestExpiryMs - nowMs) / 86400000));
      db.alerts.unshift({
        id: uid('alt'),
        type: 'HIGH_STOCK_EXPIRY_WARNING',
        severity: 'WARNING',
        title: `High-Qty Pre-Expiry Alert (${grp.branchName}): ${grp.product.name}`,
        message: `${Number(monitoredQty.toFixed(3))} ${grp.product.unit} at ${grp.branchName} exceeds ${highQtyThreshold} ${grp.product.unit} before expiry (${new Date(grp.earliestExpiryMs).toLocaleDateString()}, ${daysToExpiry} day(s) left · Batch ${grp.earliestBatchNumber}).`,
        productId: grp.product.id,
        branchId: grp.branchId,
        batchId: grp.earliestBatchId,
        lastNotifiedAt: nowIso,
        isRead: false,
        createdAt: nowIso,
      });
      changed = true;
    }
  }

  return changed;
}

export function evaluateProductAlerts(product: Product, targetBranchId?: string): void {
  const db = getDb();
  if (product.deletedAt) return;
  const notif = db.config?.notifications || ({} as any);
  const branchIds = targetBranchId
    ? [targetBranchId]
    : Object.keys(product.branchStocks || {});

  for (const bid of branchIds) {
    if (
      !targetBranchId &&
      !Object.prototype.hasOwnProperty.call(product.branchStocks || {}, bid)
    ) {
      continue;
    }
    const qty = product.branchStocks?.[bid] ?? 0;
    const brName = db.branches.find((b) => b.id === bid && !b.deletedAt)?.name || bid;
    if (qty <= 0) {
      if (notif.outOfStockAlerts !== false) {
        pushAlert({
          type: 'OUT_OF_STOCK',
          severity: 'CRITICAL',
          title: `Out of Stock (${brName}): ${product.name}`,
          message: `${product.name} (${product.sku}) has reached 0 ${product.unit} at ${brName}.${notif.autoReorderTrigger !== false ? ' Auto-reorder trigger activated.' : ''}`,
          productId: product.id,
          branchId: bid,
        });
      }
    } else if (qty <= product.reorderLevel) {
      if (notif.lowStockAlerts !== false) {
        pushAlert({
          type: notif.autoReorderTrigger !== false ? 'REORDER_TRIGGER' : 'LOW_STOCK',
          severity: 'WARNING',
          title: `Low Stock Alert (${brName}): ${product.name}`,
          message: `Branch quantity at ${brName} (${Number(qty.toFixed(3))} ${product.unit}) is at or below reorder threshold (${product.reorderLevel} ${product.unit}).`,
          productId: product.id,
          branchId: bid,
        });
      }
    }
  }
}

export function adjustProductStock(params: {
  product: Product;
  branchId: string;
  delta: number;
  type: MovementType;
  reason: string;
  reference: string;
  batchNumber?: string;
  actorId: string;
  actorName: string;
}): void {
  const db = getDb();
  const {product, branchId, delta} = params;
  const currentBranchQty = product.branchStocks[branchId] ?? 0;
  product.branchStocks[branchId] = Number((currentBranchQty + delta).toFixed(4));
  const totalBranchSum = Object.values(product.branchStocks).reduce((acc, v) => acc + v, 0);
  product.currentQty = Number(totalBranchSum.toFixed(4));
  product.updatedAt = new Date().toISOString();

  db.movements.unshift({
    id: uid('mov'),
    productId: product.id,
    branchId,
    type: params.type,
    reason: params.reason,
    quantity: Number(delta.toFixed(4)),
    balanceAfter: product.currentQty,
    reference: params.reference,
    batchNumber: params.batchNumber,
    actorId: params.actorId,
    actorName: params.actorName,
    createdAt: new Date().toISOString(),
  });

  evaluateProductAlerts(product, branchId);
  evaluateExpiryAndOverstockAlerts();
}
