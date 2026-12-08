import {Router} from 'express';
import type {
  AlertNotification,
  AuditLog,
  Branch,
  OfflineMutation,
  Product,
  User,
} from '../../src/types/index.ts';
import {isAlertVisibleForPermissions} from '../../src/lib/alertAccess.ts';
import {
  findDuplicateProductByBarcode,
  findDuplicateProductBySku,
  normalizeBarcode,
  normalizeSku,
  suggestNextUniqueBarcode,
} from '../../src/lib/productCodeUtils.ts';
import {
  addAuditLog,
  getDb,
  getStorageStatus,
  persist,
  uid,
} from '../db/store.ts';
import {
  type AuthedRequest,
  getUserAllowedBranchIds,
  hasAllBranchAccess,
  hasBranchAccess,
  parseClientMeta,
  requireAuth,
} from '../middleware/auth.ts';
import {
  adjustProductStock,
  evaluateExpiryAndOverstockAlerts,
  evaluateProductAlerts,
} from '../services/inventoryService.ts';
import {
  createPurchaseRecord,
  processSaleTransaction,
} from '../services/transactionService.ts';
import {sanitizeUser} from './shared.ts';

function extractMentionedBranchIds(text: string, branches: Branch[]): string[] {
  const hay = text.toLowerCase();
  return branches
    .filter(
      (b) =>
        hay.includes(b.name.toLowerCase()) ||
        (b.code.length >= 2 &&
          new RegExp(
            `\\b${b.code.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`
          ).test(hay)) ||
        hay.includes(b.id.toLowerCase())
    )
    .map((b) => b.id);
}

function isAuditLogInBranchScope(
  log: AuditLog,
  branches: Branch[],
  usersById: Map<string, User>,
  allowedSet: Set<string>
): boolean {
  const mentioned = extractMentionedBranchIds(
    `${log.description} ${log.impactedEntity} ${log.eventName}`,
    branches
  );
  if (mentioned.length > 0) {
    return mentioned.some((id) => allowedSet.has(id));
  }
  const actor = usersById.get(log.actorId);
  if (!actor) return false;
  return (
    allowedSet.has(actor.branchId) ||
    (actor.branchAccessMode === 'SELECTED' &&
      Array.isArray(actor.allowedBranchIds) &&
      actor.allowedBranchIds.some((id) => allowedSet.has(id)))
  );
}

export function isAlertInBranchScope(
  alert: AlertNotification,
  branches: Branch[],
  productsById: Map<string, Product>,
  users: User[],
  allowedSet: Set<string>
): boolean {
  if (alert.branchId) {
    return allowedSet.has(alert.branchId);
  }
  const mentioned = extractMentionedBranchIds(
    `${alert.title} ${alert.message}`,
    branches
  );
  if (mentioned.length > 0) {
    return mentioned.some((id) => allowedSet.has(id));
  }
  if (alert.productId) {
    const prod = productsById.get(alert.productId);
    if (!prod) return false;
    return Array.from(allowedSet).some(
      (bid) =>
        prod.branchStocks &&
        Object.prototype.hasOwnProperty.call(prod.branchStocks, bid)
    );
  }
  const hay = `${alert.title} ${alert.message}`.toLowerCase();
  const matchedUser = users.find(
    (u) =>
      hay.includes(u.username.toLowerCase()) ||
      hay.includes(u.fullName.toLowerCase())
  );
  if (matchedUser) {
    return (
      allowedSet.has(matchedUser.branchId) ||
      (matchedUser.branchAccessMode === 'SELECTED' &&
        Array.isArray(matchedUser.allowedBranchIds) &&
        matchedUser.allowedBranchIds.some((id) => allowedSet.has(id)))
    );
  }
  return false;
}

export const systemRouter = Router();

systemRouter.get('/health', (_req, res) => {
  const storage = getStorageStatus();
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    database: storage.backend,
    postgresConfigured: storage.postgresConfigured,
    postgresConnected: storage.postgresConnected,
    postgresTarget: storage.postgresTarget,
    postgresError: storage.postgresError,
  });
});

systemRouter.get('/public-config', (_req, res) => {
  const db = getDb();
  res.json({
    company: db.config.company,
    theme: db.config.theme,
    security: {
      globalOtpEnabled: db.config.security.globalOtpEnabled,
      otpExpirationMinutes: db.config.security.otpExpirationMinutes || 5,
      sessionTimeoutMinutes: db.config.security.sessionTimeoutMinutes,
    },
  });
});

systemRouter.get('/bootstrap', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  if (evaluateExpiryAndOverstockAlerts()) {
    persist();
  }
  const perms = req.authPermissions!;
  const actor = req.authUser!;
  const allowedIds = getUserAllowedBranchIds(actor, db);
  const allowedSet = new Set(allowedIds);
  const allBranchesAllowed = hasAllBranchAccess(actor, db);

  const hasFullDashboard = Boolean(
    perms.modules.dashboard?.view &&
      perms.modules.dashboard?.create &&
      perms.modules.dashboard?.update &&
      perms.modules.dashboard?.delete &&
      perms.modules.dashboard?.export
  );

  const canSeeAllAllocations = Boolean(
    hasFullDashboard ||
      perms.special?.viewAllStockAllocations ||
      perms.modules.requisitions?.update ||
      perms.modules.inventory?.update ||
      perms.modules.reports?.view
  );
  const allBranches = db.branches.filter((b) => !b.deletedAt);
  const canManageAllBranchRefs = Boolean(
    allBranchesAllowed || perms.modules.users?.view || perms.modules.settings?.view
  );
  const allReqs = (db.requisitions || []).filter(
    (r) => !r.deletedAt && (allBranchesAllowed || allowedSet.has(r.branchId))
  );
  const activeUsers = db.users.filter((u) => !u.deletedAt);
  const usersById = new Map(activeUsers.map((u) => [u.id, u]));
  const productsById = new Map(
    db.products.filter((p) => !p.deletedAt).map((p) => [p.id, p])
  );
  const allAllocs = (db.allocations || []).filter((a) => {
    if (!allBranchesAllowed && !allowedSet.has(a.branchId)) return false;
    const prod = productsById.get(a.productId);
    if (!prod) return false;
    return Boolean(
      prod.branchStocks &&
        Object.prototype.hasOwnProperty.call(prod.branchStocks, a.branchId)
    );
  });

  res.json({
    user: actor,
    branches: canManageAllBranchRefs
      ? allBranches
      : allBranches.filter((b) => allowedSet.has(b.id)),
    roles:
      hasFullDashboard ||
      perms.modules.roles.view ||
      perms.modules.users.view ||
      perms.modules.settings.view
        ? db.roles.filter((r) => !r.deletedAt)
        : [],
    users:
      hasFullDashboard ||
      perms.modules.users.view ||
      perms.modules.reports.view ||
      canSeeAllAllocations
        ? activeUsers
            .filter(
              (u) =>
                allBranchesAllowed ||
                allowedSet.has(u.branchId) ||
                (u.branchAccessMode === 'SELECTED' &&
                  Array.isArray(u.allowedBranchIds) &&
                  u.allowedBranchIds.some((id) => allowedSet.has(id)))
            )
            .map(sanitizeUser)
        : [],
    deviceSessions:
      hasFullDashboard || perms.modules.settings.view ? db.deviceSessions.slice(0, 100) : [],
    categories: db.categories.filter((c) => !c.deletedAt),
    products: db.products.filter((p) => !p.deletedAt),
    batches: db.batches
      .filter((b) => !b.deletedAt && (allBranchesAllowed || allowedSet.has(b.branchId))),
    movements: db.movements
      .filter((m) => allBranchesAllowed || allowedSet.has(m.branchId))
      .slice(0, 400),
    recipes: db.recipes.filter(
      (r) =>
        !r.deletedAt &&
        (allBranchesAllowed ||
          !r.branchIds ||
          r.branchIds.length === 0 ||
          r.branchIds.some((bid) => allowedSet.has(bid)))
    ),
    purchases: db.purchases.filter(
      (p) => !p.deletedAt && (allBranchesAllowed || allowedSet.has(p.branchId))
    ),
    sales: db.sales.filter(
      (s) => !s.deletedAt && (allBranchesAllowed || allowedSet.has(s.branchId))
    ),
    transfers: db.transfers.filter(
      (t) =>
        !t.deletedAt &&
        (allBranchesAllowed ||
          allowedSet.has(t.fromBranchId) ||
          allowedSet.has(t.toBranchId))
    ),
    requisitions:
      hasFullDashboard ||
      perms.modules.requisitions?.view ||
      perms.modules.inventory?.view ||
      perms.modules.inventory?.update
        ? canSeeAllAllocations || perms.modules.inventory?.view
          ? allReqs
          : allReqs.filter((r) => r.requestedById === actor.id)
        : [],
    allocations:
      hasFullDashboard ||
      perms.modules.requisitions?.view ||
      perms.modules.sales?.create ||
      perms.modules.recipes?.view ||
      canSeeAllAllocations
        ? canSeeAllAllocations
          ? allAllocs
          : allAllocs.filter((a) => a.salesPersonId === actor.id)
        : [],
    purchaseRequests:
      hasFullDashboard ||
      perms.modules.inventory?.view ||
      perms.modules.purchases?.view ||
      perms.modules.alerts?.view
        ? (db.purchaseRequests || []).filter(
            (pr) => !pr.deletedAt && (allBranchesAllowed || allowedSet.has(pr.branchId))
          )
        : [],
    recipeProductions:
      hasFullDashboard || perms.modules.recipes?.view || perms.modules.products?.view
        ? (db.recipeProductions || [])
            .filter((rp) => allBranchesAllowed || allowedSet.has(rp.branchId))
            .slice(0, 500)
        : [],
    auditLogs:
      hasFullDashboard || perms.modules.auditLogs.view || perms.modules.reports.view
        ? (allBranchesAllowed
            ? db.auditLogs
            : db.auditLogs.filter((l) =>
                isAuditLogInBranchScope(l, allBranches, usersById, allowedSet)
              )
          ).slice(0, 500)
        : [],
    alerts: db.alerts
      .filter(
        (a) =>
          (hasFullDashboard || isAlertVisibleForPermissions(a.type, perms)) &&
          (allBranchesAllowed ||
            isAlertInBranchScope(a, allBranches, productsById, activeUsers, allowedSet))
      )
      .slice(0, 100),
    config: db.config,
  });
});

systemRouter.post('/sync', requireAuth, (req: AuthedRequest, res) => {
  const {mutations} = req.body as {mutations?: OfflineMutation[]};
  if (!Array.isArray(mutations)) {
    res.status(400).json({error: 'mutations array required'});
    return;
  }
  const db = getDb();
  const actor = req.authUser!;
  const meta = parseClientMeta(req);
  const results: Array<{id: string; status: 'ok' | 'error'; error?: string}> = [];

  for (const m of mutations) {
    try {
      const p = m.payload as Record<string, any>;
      switch (m.type) {
        case 'CREATE_PRODUCT': {
          const prodId = p.id || uid('prod');
          if (db.products.some((x) => x.id === prodId && !x.deletedAt)) {
            break;
          }
          const normalizedSku = normalizeSku(p.sku);
          if (!normalizedSku) {
            throw new Error('SKU is required for synced product');
          }
          const dupSku = findDuplicateProductBySku(db.products, normalizedSku);
          if (dupSku) {
            throw new Error(
              `SKU "${normalizedSku}" already exists on "${dupSku.name}" across branches`
            );
          }
          const requestedBarcode = normalizeBarcode(p.barcode);
          if (requestedBarcode) {
            const dupBarcode = findDuplicateProductByBarcode(
              db.products,
              requestedBarcode
            );
            if (dupBarcode) {
              throw new Error(
                `Barcode "${requestedBarcode}" already exists on "${dupBarcode.name}" across branches`
              );
            }
          }
          const newProd: Product = {
            id: prodId,
            name: String(p.name || '').trim(),
            sku: normalizedSku,
            barcode: requestedBarcode || suggestNextUniqueBarcode(db.products),
            categoryId: String(p.categoryId),
            unit: String(p.unit || 'Piece'),
            variant: String(p.variant || ''),
            costPrice: Number(p.costPrice || 0),
            sellingPrice: Number(p.sellingPrice || 0),
            reorderLevel: Number(p.reorderLevel || 5),
            currentQty: Number(p.currentQty || 0),
            branchStocks: p.branchStocks || {[actor.branchId || 'branch-bole']: Number(p.currentQty || 0)},
            imageUrl: p.imageUrl,
            trackExpiry: Boolean(p.trackExpiry),
            isFinishedGood: Boolean(p.isFinishedGood),
            allowDirectSale: Boolean(p.allowDirectSale),
            status: 'ACTIVE',
            createdAt: m.createdAt,
            updatedAt: new Date().toISOString(),
            deletedAt: null,
          };
          db.products.unshift(newProd);
          evaluateProductAlerts(newProd, Object.keys(newProd.branchStocks || {})[0]);
          break;
        }
        case 'CREATE_SALE': {
          const targetBranch = p.branchId || actor.branchId || 'branch-bole';
          if (!hasBranchAccess(req, targetBranch)) {
            throw new Error('Branch access denied for queued sale');
          }
          if (!db.sales.some((s) => s.invoiceNumber === p.invoiceNumber)) {
            processSaleTransaction({
              invoiceNumber: p.invoiceNumber,
              customerName: p.customerName || 'Walk-in Guest',
              branchId: targetBranch,
              paymentMethod: p.paymentMethod || 'CASH',
              items: p.items || [],
              discountType: p.discountType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED',
              discountValue: Number(p.discountValue ?? p.discount ?? 0),
              manualOverride: Boolean(p.manualOverride),
              actorId: actor.id,
              actorName: `${actor.fullName} (Offline Sync)`,
            });
          }
          break;
        }
        case 'CREATE_PURCHASE': {
          const targetBranch = p.branchId || actor.branchId || 'branch-bole';
          if (!hasBranchAccess(req, targetBranch)) {
            throw new Error('Branch access denied for queued purchase');
          }
          if (!db.purchases.some((x) => x.grnNumber === p.grnNumber)) {
            createPurchaseRecord({
              grnNumber: p.grnNumber,
              supplierName: p.supplierName || 'Local Supplier',
              branchId: targetBranch,
              items: p.items || [],
              notes: p.notes || 'Offline synchronized purchase',
              purchaseDate: p.purchaseDate,
              asDraft: Boolean(p.asDraft),
              actorId: actor.id,
              actorName: `${actor.fullName} (Offline Sync)`,
            });
          }
          break;
        }
        case 'STOCK_RECEIVE':
        case 'STOCK_OUT': {
          const targetBranch = p.branchId || actor.branchId || 'branch-bole';
          if (!hasBranchAccess(req, targetBranch)) {
            throw new Error('Branch access denied for queued stock adjustment');
          }
          const syncLines =
            Array.isArray(p.items) && p.items.length > 0
              ? p.items
              : [{productId: p.productId, quantity: p.quantity}];
          for (const line of syncLines) {
            const prod = db.products.find((x) => x.id === line.productId && !x.deletedAt);
            if (prod) {
              adjustProductStock({
                product: prod,
                branchId: targetBranch,
                delta:
                  m.type === 'STOCK_RECEIVE'
                    ? Math.abs(Number(line.quantity))
                    : -Math.abs(Number(line.quantity)),
                type:
                  p.movementType ||
                  (m.type === 'STOCK_RECEIVE' ? 'GRN_RECEIVE' : 'ADJUSTMENT'),
                reason: p.reason || 'Offline synchronized stock update',
                reference: p.reference || `SYNC-${m.id}`,
                batchNumber: p.batchNumber,
                actorId: actor.id,
                actorName: `${actor.fullName} (Offline Sync)`,
              });
            }
          }
          break;
        }
        default:
          break;
      }
      results.push({id: m.id, status: 'ok'});
    } catch (err: any) {
      results.push({id: m.id, status: 'error', error: err?.message || 'Sync error'});
    }
  }

  addAuditLog({
    eventName: 'Offline Queue Synchronized',
    description: `Synchronized ${results.filter((r) => r.status === 'ok').length}/${mutations.length} offline queued operations.`,
    actorId: actor.id,
    actorName: actor.fullName,
    action: 'OFFLINE_SYNC',
    impactedEntity: 'SystemSync',
    module: 'Inventory',
    ...meta,
  });
  persist();
  res.json({results});
});

systemRouter.get('/search', requireAuth, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q) {
    res.json({results: []});
    return;
  }
  const db = getDb();
  const perms = req.authPermissions!;
  const results: Array<{
    id: string;
    entityType: string;
    title: string;
    subtitle: string;
    route: string;
  }> = [];

  const allowedSet = new Set(getUserAllowedBranchIds(req.authUser!, db));
  const allBranchesAllowed = hasAllBranchAccess(req.authUser!, db);
  const allBranches = db.branches.filter((b) => !b.deletedAt);
  const activeUsers = db.users.filter((u) => !u.deletedAt);
  const usersById = new Map(activeUsers.map((u) => [u.id, u]));

  if (perms.modules.products.view) {
    for (const p of db.products.filter(
      (x) =>
        !x.deletedAt &&
        (x.isFinishedGood || Boolean(x.allowDirectSale)) &&
        (allBranchesAllowed ||
          Object.keys(x.branchStocks || {}).some((bid) => allowedSet.has(bid)))
    )) {
      if (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      ) {
        const scopedQty = allBranchesAllowed
          ? p.currentQty
          : Object.entries(p.branchStocks || {}).reduce(
              (sum, [bid, qty]) => sum + (allowedSet.has(bid) ? qty : 0),
              0
            );
        results.push({
          id: p.id,
          entityType: 'Product',
          title: p.name,
          subtitle: `${p.sku} · ${scopedQty} ${p.unit} · ${p.sellingPrice} ETB`,
          route: '/products',
        });
      }
    }
  }

  if (perms.modules.categories.view) {
    for (const c of db.categories.filter((x) => !x.deletedAt)) {
      if (c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)) {
        results.push({
          id: c.id,
          entityType: 'Category',
          title: c.name,
          subtitle: c.description || 'Product Category',
          route: '/categories',
        });
      }
    }
  }

  if (perms.modules.recipes.view) {
    for (const r of db.recipes.filter(
      (x) =>
        !x.deletedAt &&
        (allBranchesAllowed ||
          !x.branchIds ||
          x.branchIds.length === 0 ||
          x.branchIds.some((bid) => allowedSet.has(bid)))
    )) {
      if (r.name.toLowerCase().includes(q) || r.notes.toLowerCase().includes(q)) {
        results.push({
          id: r.id,
          entityType: 'Recipe',
          title: r.name,
          subtitle: `Yield: ${r.outputYieldQty} ${r.outputUnit}`,
          route: '/recipes',
        });
      }
    }
  }

  if (perms.modules.purchases.view) {
    for (const pur of db.purchases.filter(
      (x) => !x.deletedAt && (allBranchesAllowed || allowedSet.has(x.branchId))
    )) {
      if (
        pur.grnNumber.toLowerCase().includes(q) ||
        pur.supplierName.toLowerCase().includes(q)
      ) {
        results.push({
          id: pur.id,
          entityType: pur.supplierName.toLowerCase().includes(q) ? 'Supplier / Purchase' : 'Purchase Order',
          title: `${pur.grnNumber} — ${pur.supplierName}`,
          subtitle: `${pur.totalAmount.toLocaleString()} ETB · ${new Date(pur.createdAt).toLocaleDateString()}`,
          route: '/purchases',
        });
      }
    }
  }

  if (perms.modules.sales.view) {
    for (const s of db.sales.filter(
      (x) => !x.deletedAt && (allBranchesAllowed || allowedSet.has(x.branchId))
    )) {
      if (
        s.invoiceNumber.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q)
      ) {
        results.push({
          id: s.id,
          entityType: s.customerName.toLowerCase().includes(q) ? 'Customer / Sale' : 'Sales Order',
          title: `${s.invoiceNumber} — ${s.customerName}`,
          subtitle: `${s.totalAmount.toLocaleString()} ETB · ${s.paymentMethod}`,
          route: '/sales',
        });
      }
    }
  }

  if (perms.modules.inventory.view || perms.modules.purchases.view) {
    for (const pr of (db.purchaseRequests || []).filter(
      (x) => !x.deletedAt && (allBranchesAllowed || allowedSet.has(x.branchId))
    )) {
      const itemsMatch = (pr.items || []).some(
        (it) =>
          it.materialName.toLowerCase().includes(q) ||
          (it.sku || '').toLowerCase().includes(q)
      );
      if (
        pr.requestCode.toLowerCase().includes(q) ||
        pr.materialName.toLowerCase().includes(q) ||
        (pr.requestedByName || '').toLowerCase().includes(q) ||
        itemsMatch
      ) {
        results.push({
          id: pr.id,
          entityType: 'Purchase Request',
          title: `${pr.requestCode} — ${pr.materialName}`,
          subtitle: `${pr.requestedQty} ${pr.unit} · ${pr.requestedByName} · ${pr.status}`,
          route: '/inventory?tab=purchaseRequests',
        });
      }
    }
  }

  if (perms.modules.inventory.view) {
    for (const m of db.movements
      .filter((x) => allBranchesAllowed || allowedSet.has(x.branchId))
      .slice(0, 150)) {
      if (m.reference.toLowerCase().includes(q) || m.reason.toLowerCase().includes(q)) {
        results.push({
          id: m.id,
          entityType: 'Inventory Transaction',
          title: `${m.type} (${m.reference})`,
          subtitle: m.reason,
          route: '/inventory',
        });
      }
    }
  }

  if (perms.modules.users.view) {
    for (const u of activeUsers.filter(
      (x) =>
        allBranchesAllowed ||
        allowedSet.has(x.branchId) ||
        (x.branchAccessMode === 'SELECTED' &&
          Array.isArray(x.allowedBranchIds) &&
          x.allowedBranchIds.some((id) => allowedSet.has(id)))
    )) {
      if (
        u.fullName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q)
      ) {
        results.push({
          id: u.id,
          entityType: 'User',
          title: u.fullName,
          subtitle: `@${u.username} · ${u.email}`,
          route: '/users',
        });
      }
    }
  }

  if (perms.modules.auditLogs.view) {
    for (const a of (allBranchesAllowed
      ? db.auditLogs
      : db.auditLogs.filter((l) =>
          isAuditLogInBranchScope(l, allBranches, usersById, allowedSet)
        )
    ).slice(0, 150)) {
      if (
        a.eventName.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.eventId.toLowerCase().includes(q)
      ) {
        results.push({
          id: a.id,
          entityType: 'Audit Log',
          title: `${a.eventId}: ${a.eventName}`,
          subtitle: a.description,
          route: '/audit-logs',
        });
      }
    }
  }

  res.json({results: results.slice(0, 20)});
});
