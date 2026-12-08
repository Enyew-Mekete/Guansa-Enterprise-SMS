import {Router} from 'express';
import type {PurchaseRequest, PurchaseRequestItem, StockMovement} from '../../src/types/index.ts';
import {addAuditLog, getDb, persist, uid} from '../db/store.ts';
import {
  type AuthedRequest,
  assertBranchAccess,
  getUserAllowedBranchIds,
  hasAllBranchAccess,
  parseClientMeta,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import {
  adjustProductStock,
  evaluateExpiryAndOverstockAlerts,
  pushAlert,
} from '../services/inventoryService.ts';
import {validateAttachmentDataUrl} from '../services/transactionService.ts';

export const inventoryRouter = Router();

inventoryRouter.post('/inventory/receive', requireAuth, requirePermission('inventory', 'create'), (req: AuthedRequest, res) => {
  const {productId, branchId, quantity, unitCost, receiveType, reference, batchNumber, expiryDate, reason} = req.body;
  if (!productId || !branchId || !quantity || Number(quantity) <= 0) {
    res.status(400).json({error: 'Raw material, branch, and positive quantity are required'});
    return;
  }
  if (!assertBranchAccess(req, res, String(branchId))) return;
  const db = getDb();
  const product = db.products.find((p) => p.id === productId && !p.deletedAt);
  if (!product) {
    res.status(404).json({error: 'Raw material not found'});
    return;
  }
  if (product.isFinishedGood) {
    res.status(400).json({error: 'Only raw materials can be received in Inventory. Manage finished products in Products or Recipes.'});
    return;
  }
  const qty = Number(quantity);
  if (unitCost !== undefined && Number(unitCost) > 0) {
    product.costPrice = Number(unitCost);
  }
  const ref = reference || `GRN-${Date.now().toString().slice(-6)}`;
  const movType = (receiveType || 'GRN_RECEIVE') as StockMovement['type'];
  adjustProductStock({
    product,
    branchId,
    delta: qty,
    type: movType,
    reason: reason || `Stock received (${movType})`,
    reference: ref,
    batchNumber,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
  });

  if (batchNumber || expiryDate) {
    db.batches.unshift({
      id: uid('batch'),
      productId: product.id,
      branchId,
      batchNumber: batchNumber || `BCH-${Date.now().toString().slice(-6)}`,
      quantity: qty,
      unitCost: product.costPrice,
      receivedAt: new Date().toISOString(),
      expiryDate: expiryDate || null,
      deletedAt: null,
    });
    evaluateExpiryAndOverstockAlerts();
  }

  const branchName = db.branches.find((b) => b.id === branchId)?.name || branchId;
  addAuditLog({
    eventName: 'Stock Received',
    description: `Received ${qty} ${product.unit} of "${product.name}" at "${branchName}" (Ref: ${ref}, Type: ${movType}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Stock Received (GRN)',
    impactedEntity: product.name,
    module: 'Inventory',
    ...parseClientMeta(req),
  });
  persist();
  res.json({product});
});

inventoryRouter.post('/inventory/out', requireAuth, requirePermission('inventory', 'update'), (req: AuthedRequest, res) => {
  const {productId, branchId, quantity, outType, reason, reference, items} = req.body as {
    productId?: string;
    branchId?: string;
    quantity?: number;
    outType?: string;
    reason?: string;
    reference?: string;
    items?: Array<{
      productId?: string;
      quantity?: number;
      outType?: string;
      reason?: string;
    }>;
  };
  if (!branchId) {
    res.status(400).json({error: 'Branch is required'});
    return;
  }
  if (!assertBranchAccess(req, res, String(branchId))) return;

  const rawItems =
    Array.isArray(items) && items.length > 0
      ? items
      : [{productId, quantity, outType, reason}];

  if (rawItems.length === 0) {
    res.status(400).json({error: 'At least one raw material line item is required'});
    return;
  }

  const db = getDb();
  const baseOutType = (outType || 'INTERNAL_CONSUMPTION') as StockMovement['type'];
  const baseReason = String(reason || '').trim();

  // Atomic upfront validation across all lines (including cumulative quantities for duplicate material lines)
  const cumulativeByProduct = new Map<string, number>();
  const resolvedLines: Array<{
    product: (typeof db.products)[number];
    qty: number;
    movType: StockMovement['type'];
    lineReason: string;
  }> = [];

  for (let idx = 0; idx < rawItems.length; idx += 1) {
    const line = rawItems[idx];
    const pid = line?.productId ? String(line.productId) : '';
    const qty = Number(line?.quantity);
    if (!pid || !Number.isFinite(qty) || qty <= 0) {
      res.status(400).json({
        error: `Line #${idx + 1}: Raw material and positive quantity are required`,
      });
      return;
    }
    const product = db.products.find((p) => p.id === pid && !p.deletedAt);
    if (!product) {
      res.status(404).json({error: `Line #${idx + 1}: Raw material not found`});
      return;
    }
    if (product.isFinishedGood) {
      res.status(400).json({
        error: `Line #${idx + 1}: Only raw materials can be adjusted in Inventory. Manage finished products in Products or Recipes.`,
      });
      return;
    }
    const movType = (line?.outType || baseOutType || 'INTERNAL_CONSUMPTION') as StockMovement['type'];
    const prevAccum = cumulativeByProduct.get(product.id) ?? 0;
    const nextAccum = Number((prevAccum + qty).toFixed(4));
    const available = product.branchStocks[branchId] ?? 0;
    if (available < nextAccum && movType !== 'ADJUSTMENT') {
      res.status(400).json({
        error: `Line #${idx + 1}: Insufficient "${product.name}" stock at selected branch (available: ${available} ${product.unit}, requested total: ${nextAccum} ${product.unit})`,
      });
      return;
    }
    cumulativeByProduct.set(product.id, nextAccum);
    const lineReason =
      String(line?.reason || baseReason || '').trim() || `Stock issued (${movType})`;
    resolvedLines.push({
      product,
      qty: Number(qty.toFixed(4)),
      movType,
      lineReason,
    });
  }

  const ref = String(reference || '').trim() || `OUT-${Date.now().toString().slice(-6)}`;
  for (const line of resolvedLines) {
    adjustProductStock({
      product: line.product,
      branchId: String(branchId),
      delta: -line.qty,
      type: line.movType,
      reason: line.lineReason,
      reference: ref,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
  }

  const branchName = db.branches.find((b) => b.id === branchId)?.name || branchId;
  const itemsSummary = resolvedLines
    .map((l) => `${l.qty} ${l.product.unit} "${l.product.name}"`)
    .join(', ');
  addAuditLog({
    eventName: 'Stock Issued',
    description: `Issued ${itemsSummary} from "${branchName}" (${baseOutType} · Ref: ${ref}${baseReason ? ` · ${baseReason}` : ''}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Stock Issued / Adjusted',
    impactedEntity:
      resolvedLines.length === 1
        ? resolvedLines[0].product.name
        : `${resolvedLines.length} Raw Materials (${ref})`,
    module: 'Inventory',
    ...parseClientMeta(req),
  });
  persist();
  const affectedProducts = Array.from(new Set(resolvedLines.map((l) => l.product)));
  res.json({
    product: affectedProducts[0],
    products: affectedProducts,
    reference: ref,
    count: resolvedLines.length,
  });
});

inventoryRouter.post('/inventory/transfer', requireAuth, requirePermission('inventory', 'update'), (req: AuthedRequest, res) => {
  const {fromBranchId, toBranchId, productId, quantity, notes, items} = req.body as {
    fromBranchId?: string;
    toBranchId?: string;
    productId?: string;
    quantity?: number;
    notes?: string;
    items?: Array<{
      productId?: string;
      quantity?: number;
    }>;
  };
  if (!fromBranchId || !toBranchId) {
    res.status(400).json({error: 'Source branch and target branch are required'});
    return;
  }
  if (fromBranchId === toBranchId) {
    res.status(400).json({error: 'Source and destination branches must be different'});
    return;
  }
  if (
    !assertBranchAccess(req, res, String(fromBranchId)) ||
    !assertBranchAccess(req, res, String(toBranchId))
  ) {
    return;
  }

  const rawItems =
    Array.isArray(items) && items.length > 0 ? items : [{productId, quantity}];
  if (rawItems.length === 0) {
    res.status(400).json({error: 'At least one raw material line item is required'});
    return;
  }

  const db = getDb();
  const cumulativeByProduct = new Map<string, number>();
  const resolvedLines: Array<{
    product: (typeof db.products)[number];
    qty: number;
  }> = [];

  for (let idx = 0; idx < rawItems.length; idx += 1) {
    const line = rawItems[idx];
    const pid = line?.productId ? String(line.productId) : '';
    const qty = Number(line?.quantity);
    if (!pid || !Number.isFinite(qty) || qty <= 0) {
      res.status(400).json({
        error: `Line #${idx + 1}: Raw material and positive quantity are required`,
      });
      return;
    }
    const product = db.products.find((p) => p.id === pid && !p.deletedAt);
    if (!product) {
      res.status(404).json({error: `Line #${idx + 1}: Raw material not found`});
      return;
    }
    if (product.isFinishedGood) {
      res.status(400).json({
        error: `Line #${idx + 1}: Only raw materials currently available in stock can be transferred between stores.`,
      });
      return;
    }
    const prevAccum = cumulativeByProduct.get(product.id) ?? 0;
    const nextAccum = Number((prevAccum + qty).toFixed(4));
    const avail = product.branchStocks[fromBranchId] ?? 0;
    if (avail < nextAccum) {
      res.status(400).json({
        error: `Line #${idx + 1}: Insufficient "${product.name}" stock in source branch (available: ${avail} ${product.unit}, requested total: ${nextAccum} ${product.unit})`,
      });
      return;
    }
    cumulativeByProduct.set(product.id, nextAccum);
    resolvedLines.push({
      product,
      qty: Number(qty.toFixed(4)),
    });
  }

  const code = `TRF-${Date.now().toString().slice(-6)}`;
  const nowIso = new Date().toISOString();
  const createdTransfers = [];

  for (const line of resolvedLines) {
    adjustProductStock({
      product: line.product,
      branchId: String(fromBranchId),
      delta: -line.qty,
      type: 'TRANSFER_OUT',
      reason: notes || `Transfer to ${toBranchId}`,
      reference: code,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    adjustProductStock({
      product: line.product,
      branchId: String(toBranchId),
      delta: line.qty,
      type: 'TRANSFER_IN',
      reason: notes || `Transfer from ${fromBranchId}`,
      reference: code,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });

    const transfer = {
      id: uid('trf'),
      transferCode: code,
      fromBranchId: String(fromBranchId),
      toBranchId: String(toBranchId),
      productId: line.product.id,
      quantity: line.qty,
      notes: String(notes || ''),
      status: 'COMPLETED' as const,
      createdBy: req.authUser!.fullName,
      createdAt: nowIso,
      deletedAt: null,
    };
    db.transfers.unshift(transfer);
    createdTransfers.push(transfer);
  }

  const fromName = db.branches.find((b) => b.id === fromBranchId)?.name || fromBranchId;
  const toName = db.branches.find((b) => b.id === toBranchId)?.name || toBranchId;
  const itemsSummary = resolvedLines
    .map((l) => `${l.qty} ${l.product.unit} "${l.product.name}"`)
    .join(', ');
  addAuditLog({
    eventName: 'Stock Transfer Completed',
    description: `Transferred ${itemsSummary} from "${fromName}" → "${toName}" (${code}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Branch Stock Transfer',
    impactedEntity:
      resolvedLines.length === 1
        ? resolvedLines[0].product.name
        : `${resolvedLines.length} Raw Materials (${code})`,
    module: 'Inventory',
    ...parseClientMeta(req),
  });
  persist();
  const affectedProducts = Array.from(new Set(resolvedLines.map((l) => l.product)));
  res.status(201).json({
    transfer: createdTransfers[0],
    transfers: createdTransfers,
    transferCode: code,
    product: affectedProducts[0],
    products: affectedProducts,
  });
});

// ==================== PURCHASE REQUESTS ====================

inventoryRouter.get('/purchase-requests', requireAuth, (req: AuthedRequest, res) => {
  const perms = req.authPermissions!;
  if (
    !perms.modules.inventory?.view &&
    !perms.modules.purchases?.view &&
    !perms.modules.alerts?.view
  ) {
    res.status(403).json({error: 'Permission denied to view purchase requests'});
    return;
  }
  const db = getDb();
  const actor = req.authUser!;
  const allBranchesAllowed = hasAllBranchAccess(actor, db);
  const allowedSet = new Set(getUserAllowedBranchIds(actor, db));
  const list = (db.purchaseRequests || []).filter(
    (r) => !r.deletedAt && (allBranchesAllowed || allowedSet.has(r.branchId))
  );
  res.json({purchaseRequests: list});
});

function generateNextRfqCode(existing: PurchaseRequest[]): string {
  let maxNum = 0;
  for (const r of existing || []) {
    const match = String(r.requestCode || '').trim().match(/^RFQ(\d+)$/i);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `RFQ${String(maxNum + 1).padStart(5, '0')}`;
}

inventoryRouter.post('/purchase-requests', requireAuth, (req: AuthedRequest, res) => {
  const perms = req.authPermissions!;
  if (!perms.modules.inventory?.create && !perms.modules.inventory?.update) {
    res.status(403).json({error: 'Permission denied: inventory purchase request privilege required'});
    return;
  }
  const body = req.body as {
    branchId?: string;
    productId?: string;
    materialName?: string;
    sku?: string;
    categoryId?: string;
    unit?: string;
    requestedQty?: number;
    estimatedUnitPrice?: number | string | null;
    deliveryEndDate?: string | null;
    notes?: string;
    attachmentName?: string;
    attachmentDataUrl?: string;
    items?: Array<{
      isNewMaterial?: boolean;
      productId?: string;
      materialName?: string;
      sku?: string;
      categoryId?: string;
      unit?: string;
      requestedQty?: number;
      estimatedUnitPrice?: number | string | null;
      notes?: string;
    }>;
  };

  const branchId = body.branchId ? String(body.branchId) : '';
  if (!branchId) {
    res.status(400).json({error: 'Target branch is required'});
    return;
  }
  if (!assertBranchAccess(req, res, branchId)) return;

  const db = getDb();
  const branch = db.branches.find((b) => b.id === branchId && !b.deletedAt);
  if (!branch) {
    res.status(404).json({error: 'Branch not found'});
    return;
  }

  let safeAttachmentDataUrl: string | undefined;
  try {
    safeAttachmentDataUrl = validateAttachmentDataUrl(body.attachmentDataUrl);
  } catch (err: any) {
    res.status(400).json({error: err.message || 'Invalid attachment file'});
    return;
  }
  const cleanAttachmentName =
    safeAttachmentDataUrl && body.attachmentName ? String(body.attachmentName).trim() : undefined;

  const rawItems =
    Array.isArray(body.items) && body.items.length > 0
      ? body.items
      : [
          {
            isNewMaterial: !body.productId,
            productId: body.productId,
            materialName: body.materialName,
            sku: body.sku,
            categoryId: body.categoryId,
            unit: body.unit,
            requestedQty: body.requestedQty,
            estimatedUnitPrice: body.estimatedUnitPrice,
          },
        ];

  const normalizedItems: PurchaseRequestItem[] = [];
  for (let idx = 0; idx < rawItems.length; idx += 1) {
    const line = rawItems[idx];
    const isNew = Boolean(line.isNewMaterial) || !line.productId;
    const qtyVal = Number(line.requestedQty);
    if (!Number.isFinite(qtyVal) || qtyVal <= 0) {
      res.status(400).json({error: `Line #${idx + 1}: Requested quantity must be greater than 0`});
      return;
    }

    let parsedPrice: number | undefined;
    if (
      line.estimatedUnitPrice !== undefined &&
      line.estimatedUnitPrice !== null &&
      String(line.estimatedUnitPrice).trim() !== ''
    ) {
      const pVal = Number(line.estimatedUnitPrice);
      if (!Number.isFinite(pVal) || pVal < 0) {
        res.status(400).json({error: `Line #${idx + 1}: Optional estimated price must be 0 or greater`});
        return;
      }
      parsedPrice = Number(pVal.toFixed(2));
    }

    if (!isNew) {
      const prod = db.products.find((p) => p.id === String(line.productId) && !p.deletedAt);
      if (!prod) {
        res.status(404).json({error: `Line #${idx + 1}: Selected raw material was not found`});
        return;
      }
      const cat = db.categories.find((c) => c.id === prod.categoryId && !c.deletedAt);
      normalizedItems.push({
        id: uid('pritm'),
        isNewMaterial: false,
        productId: prod.id,
        materialName: prod.name,
        sku: prod.sku,
        categoryId: prod.categoryId,
        categoryName: cat?.name,
        unit: String(line.unit || prod.unit || 'KG').trim() || prod.unit,
        requestedQty: Number(qtyVal.toFixed(4)),
        estimatedUnitPrice: parsedPrice,
        notes: line.notes ? String(line.notes).trim() : undefined,
      });
    } else {
      const cleanName = String(line.materialName || '').trim();
      if (!cleanName) {
        res.status(400).json({error: `Line #${idx + 1}: New raw material name is required`});
        return;
      }
      const fallbackRawCat =
        db.categories.find((c) => !c.deletedAt && c.categoryType === 'RAW_MATERIAL') ||
        db.categories.find((c) => !c.deletedAt);
      const catId = String(line.categoryId || fallbackRawCat?.id || '').trim();
      const cat = db.categories.find((c) => c.id === catId && !c.deletedAt);
      if (!cat) {
        res.status(400).json({error: `Line #${idx + 1}: Valid category is required for "${cleanName}"`});
        return;
      }
      const cleanUnit = String(line.unit || 'KG').trim() || 'KG';
      normalizedItems.push({
        id: uid('pritm'),
        isNewMaterial: true,
        productId: undefined,
        materialName: cleanName,
        sku: line.sku ? String(line.sku).trim().toUpperCase() : undefined,
        categoryId: cat.id,
        categoryName: cat.name,
        unit: cleanUnit,
        requestedQty: Number(qtyVal.toFixed(4)),
        estimatedUnitPrice: parsedPrice,
        notes: line.notes ? String(line.notes).trim() : undefined,
      });
    }
  }

  const cleanDeliveryEnd =
    body.deliveryEndDate && String(body.deliveryEndDate).trim()
      ? String(body.deliveryEndDate).trim()
      : undefined;

  if (!Array.isArray(db.purchaseRequests)) db.purchaseRequests = [];
  const nowIso = new Date().toISOString();
  const requestCode = generateNextRfqCode(db.purchaseRequests);
  const firstItem = normalizedItems[0];
  const uniqueUnits = Array.from(new Set(normalizedItems.map((i) => i.unit)));
  const totalRequestedQty = Number(
    normalizedItems.reduce((sum, i) => sum + i.requestedQty, 0).toFixed(4)
  );
  const materialSummary = normalizedItems.map((i) => i.materialName).join(', ');

  const pr: PurchaseRequest = {
    id: uid('preq'),
    requestCode,
    productId: normalizedItems.length === 1 ? firstItem.productId : undefined,
    materialName: materialSummary,
    sku: normalizedItems.map((i) => i.sku).filter(Boolean).join(', '),
    categoryId: firstItem.categoryId,
    branchId: branch.id,
    requestedQty: totalRequestedQty,
    unit: uniqueUnits.length === 1 ? uniqueUnits[0] : 'items',
    estimatedUnitPrice: normalizedItems.length === 1 ? firstItem.estimatedUnitPrice : undefined,
    items: normalizedItems,
    deliveryEndDate: cleanDeliveryEnd,
    notes: String(body.notes || '').trim(),
    attachmentName: cleanAttachmentName,
    attachmentDataUrl: safeAttachmentDataUrl,
    status: 'PENDING',
    requestedById: req.authUser!.id,
    requestedByName: req.authUser!.fullName,
    createdAt: nowIso,
    deletedAt: null,
  };

  db.purchaseRequests.unshift(pr);

  const itemsText = normalizedItems
    .map(
      (it) =>
        `${it.materialName}${it.isNewMaterial ? ' [New]' : ''} (${it.requestedQty} ${it.unit}${
          it.estimatedUnitPrice !== undefined ? ` @ ${it.estimatedUnitPrice.toLocaleString()} ETB` : ''
        })`
    )
    .join(', ');

  pushAlert({
    type: 'REORDER_TRIGGER',
    severity: 'WARNING',
    title: `Purchase Request ${pr.requestCode} (${branch.name}): ${
      normalizedItems.length === 1 ? firstItem.materialName : `${normalizedItems.length} Materials`
    }`,
    message: `${req.authUser!.fullName} requested ${itemsText} for ${branch.name}${
      cleanDeliveryEnd ? ` · Needed by ${cleanDeliveryEnd}` : ''
    }.`,
    productId: firstItem.productId,
    branchId: branch.id,
  });

  addAuditLog({
    eventName: 'Purchase Request Created',
    description: `Created Purchase Request ${pr.requestCode} for "${branch.name}": ${itemsText}${
      cleanDeliveryEnd ? `, Delivery End Date: ${cleanDeliveryEnd}` : ''
    }${cleanAttachmentName ? ` [Attachment: ${cleanAttachmentName}]` : ''}.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Purchase Request Created',
    impactedEntity: pr.requestCode,
    module: 'Inventory',
    ...parseClientMeta(req),
  });
  persist();
  res.status(201).json(pr);
});

inventoryRouter.put('/purchase-requests/:id/review', requireAuth, (req: AuthedRequest, res) => {
  const perms = req.authPermissions!;
  if (!perms.modules.purchases?.update && !perms.modules.purchases?.create) {
    res.status(403).json({error: 'Permission denied: Purchasing Officer privilege required to review purchase requests'});
    return;
  }
  const db = getDb();
  const pr = (db.purchaseRequests || []).find((r) => r.id === req.params.id && !r.deletedAt);
  if (!pr) {
    res.status(404).json({error: 'Purchase request not found'});
    return;
  }
  if (!assertBranchAccess(req, res, pr.branchId)) return;
  if (pr.status !== 'PENDING') {
    res.status(400).json({error: `Purchase request ${pr.requestCode} is already ${pr.status}`});
    return;
  }

  const {decision, acceptedDeliveryDate, reviewNotes, itemReviews} = req.body as {
    decision?: 'ACCEPTED' | 'REJECTED';
    acceptedDeliveryDate?: string;
    reviewNotes?: string;
    itemReviews?: Array<{
      id?: string;
      index?: number;
      accepted?: boolean;
      acceptedQty?: number;
    }>;
  };
  if (decision !== 'ACCEPTED' && decision !== 'REJECTED') {
    res.status(400).json({error: 'decision must be ACCEPTED or REJECTED'});
    return;
  }

  if (!Array.isArray(pr.items) || pr.items.length === 0) {
    pr.items = [
      {
        id: `${pr.id}-item-0`,
        isNewMaterial: !pr.productId,
        productId: pr.productId,
        materialName: pr.materialName,
        sku: pr.sku,
        categoryId: pr.categoryId,
        unit: pr.unit,
        requestedQty: pr.requestedQty,
        estimatedUnitPrice: pr.estimatedUnitPrice,
      },
    ];
  }

  if (decision === 'ACCEPTED') {
    if (Array.isArray(itemReviews) && itemReviews.length > 0) {
      for (let i = 0; i < pr.items.length; i += 1) {
        const it = pr.items[i];
        const match =
          itemReviews.find((rv) => rv.id && rv.id === it.id) ||
          itemReviews.find((rv) => rv.index === i);
        if (match) {
          const isAcc = Boolean(match.accepted);
          if (isAcc) {
            const q = Number(match.acceptedQty ?? it.requestedQty);
            if (!Number.isFinite(q) || q <= 0) {
              res.status(400).json({
                error: `Accepted quantity must be greater than 0 for "${it.materialName}"`,
              });
              return;
            }
            it.accepted = true;
            it.acceptedQty = Number(q.toFixed(4));
          } else {
            it.accepted = false;
            it.acceptedQty = 0;
          }
        } else {
          it.accepted = false;
          it.acceptedQty = 0;
        }
      }
    } else {
      for (const it of pr.items) {
        it.accepted = true;
        it.acceptedQty = it.requestedQty;
      }
    }

    const acceptedItems = pr.items.filter((it) => it.accepted && (it.acceptedQty ?? 0) > 0);
    if (acceptedItems.length === 0) {
      res.status(400).json({
        error: 'Select at least one material with a positive accepted quantity to accept this request',
      });
      return;
    }
    pr.acceptedTotalQty = Number(
      acceptedItems.reduce((sum, it) => sum + Number(it.acceptedQty ?? 0), 0).toFixed(4)
    );
  } else {
    for (const it of pr.items) {
      it.accepted = false;
      it.acceptedQty = 0;
    }
    pr.acceptedTotalQty = 0;
  }

  const nowIso = new Date().toISOString();
  pr.status = decision;
  pr.reviewedById = req.authUser!.id;
  pr.reviewedByName = req.authUser!.fullName;
  pr.reviewedAt = nowIso;
  if (acceptedDeliveryDate !== undefined && String(acceptedDeliveryDate).trim()) {
    pr.acceptedDeliveryDate = String(acceptedDeliveryDate).trim();
  }
  if (reviewNotes !== undefined) {
    pr.reviewNotes = String(reviewNotes).trim();
  }

  const acceptedSummary =
    decision === 'ACCEPTED'
      ? pr.items
          .filter((it) => it.accepted)
          .map((it) => `${it.materialName}: ${it.acceptedQty} ${it.unit}`)
          .join(', ')
      : `${pr.materialName} (${pr.requestedQty} ${pr.unit})`;

  addAuditLog({
    eventName: `Purchase Request ${decision === 'ACCEPTED' ? 'Accepted' : 'Rejected'}`,
    description: `Purchasing Officer ${req.authUser!.fullName} ${decision.toLowerCase()} Purchase Request ${pr.requestCode} (${acceptedSummary})${pr.acceptedDeliveryDate ? ` · Delivery Date: ${pr.acceptedDeliveryDate}` : ''}${pr.reviewNotes ? ` · ${pr.reviewNotes}` : ''}.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: decision === 'ACCEPTED' ? 'Purchase Request Accepted' : 'Purchase Request Rejected',
    impactedEntity: pr.requestCode,
    module: 'Purchases',
    ...parseClientMeta(req),
  });
  persist();
  res.json(pr);
});
