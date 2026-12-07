import {Router} from 'express';
import {addAuditLog, getDb, persist} from '../db/store.ts';
import {
  type AuthedRequest,
  assertBranchAccess,
  getUserAllowedBranchIds,
  hasAllBranchAccess,
  parseClientMeta,
  requireApprovedRequisitionPrivilege,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import {
  closeSalesAllocation,
  createStockRequisition,
  editApprovedStockRequisition,
  reverseApprovedStockRequisition,
  reviewStockRequisition,
} from '../services/requisitionService.ts';
import {pushAlert} from '../services/inventoryService.ts';

export const requisitionsRouter = Router();

requisitionsRouter.get('/requisitions', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const perms = req.authPermissions!;
  const hasRequisitionAccess = Boolean(
    perms.modules.requisitions?.view ||
      perms.modules.inventory?.view ||
      perms.modules.inventory?.update
  );
  if (!hasRequisitionAccess) {
    res.status(403).json({error: 'Permission denied: Inventory or Requisitions view required'});
    return;
  }
  const allBranchesAllowed = hasAllBranchAccess(req.authUser!, db);
  const allowedSet = new Set(getUserAllowedBranchIds(req.authUser!, db));
  const canSeeAll = Boolean(
    perms.special?.viewAllStockAllocations ||
      perms.modules.requisitions?.update ||
      perms.modules.inventory?.update ||
      perms.modules.reports?.view
  );
  const canSeeAllReqs = Boolean(canSeeAll || perms.modules.inventory?.view);
  const reqs = (db.requisitions || []).filter(
    (r) => !r.deletedAt && (allBranchesAllowed || allowedSet.has(r.branchId))
  );
  const productsById = new Map(
    db.products.filter((p) => !p.deletedAt).map((p) => [p.id, p])
  );
  const allocs = (db.allocations || []).filter((a) => {
    if (!allBranchesAllowed && !allowedSet.has(a.branchId)) return false;
    const prod = productsById.get(a.productId);
    if (!prod) return false;
    return Boolean(
      prod.branchStocks &&
        Object.prototype.hasOwnProperty.call(prod.branchStocks, a.branchId)
    );
  });
  res.json({
    requisitions: canSeeAllReqs ? reqs : reqs.filter((r) => r.requestedById === req.authUser!.id),
    allocations: canSeeAll ? allocs : allocs.filter((a) => a.salesPersonId === req.authUser!.id),
  });
});

requisitionsRouter.post('/requisitions', requireAuth, requirePermission('requisitions', 'create'), (req: AuthedRequest, res) => {
  const {productId, branchId, requestedQty, notes, items} = req.body as {
    productId?: string;
    branchId?: string;
    requestedQty?: number;
    notes?: string;
    items?: Array<{
      productId?: string;
      requestedQty?: number;
      notes?: string;
    }>;
  };
  const resolvedBranchId = String(branchId || '').trim();
  if (!resolvedBranchId) {
    res.status(400).json({error: 'Source branch is required'});
    return;
  }
  if (!assertBranchAccess(req, res, resolvedBranchId)) return;

  const isBatch = Array.isArray(items);
  const rawLines = isBatch
    ? items
    : [{productId, requestedQty, notes}];

  if (!rawLines || rawLines.length === 0) {
    res.status(400).json({error: 'At least one raw material line is required'});
    return;
  }

  try {
    const db = getDb();
    const branch = db.branches.find((b) => b.id === resolvedBranchId && !b.deletedAt);
    if (!branch) {
      res.status(400).json({error: 'Selected branch not found'});
      return;
    }

    const validatedLines: Array<{productId: string; requestedQty: number; notes: string; prodName: string}> = [];
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i];
      const pId = String(line?.productId || '').trim();
      const qty = Number(line?.requestedQty);
      if (!pId || !Number.isFinite(qty) || qty <= 0) {
        res.status(400).json({
          error: `Line #${i + 1}: Raw material and positive quantity are required`,
        });
        return;
      }
      const prod = db.products.find((p) => p.id === pId && !p.deletedAt);
      if (!prod) {
        res.status(400).json({error: `Line #${i + 1}: Requested raw material not found`});
        return;
      }
      validatedLines.push({
        productId: prod.id,
        requestedQty: Number(qty.toFixed(4)),
        notes: String(line?.notes ?? notes ?? '').trim(),
        prodName: prod.name,
      });
    }

    // Reverse before unshifting so the top line in the form appears first in the queue
    const createdReversed = [...validatedLines].reverse().map((line) =>
      createStockRequisition({
        productId: line.productId,
        branchId: resolvedBranchId,
        requestedQty: line.requestedQty,
        notes: line.notes,
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
      })
    );
    const created = createdReversed.reverse();
    const branchName = branch.name || resolvedBranchId;

    if (created.length === 1) {
      const record = created[0];
      const prodName = validatedLines[0].prodName;
      addAuditLog({
        eventName: 'Raw Material Requested',
        description: `${req.authUser!.fullName} requested ${record.requestedQty} ${record.unit} of "${prodName}" from "${branchName}" (${record.requestCode}).`,
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
        action: 'Raw Material Request Submitted',
        impactedEntity: `${record.requestCode} — ${prodName}`,
        module: 'Inventory',
        ...parseClientMeta(req),
      });
    } else {
      const summaryText = created
        .map((r, idx) => `${r.requestCode}: ${r.requestedQty} ${r.unit} ${validatedLines[idx].prodName}`)
        .join('; ');
      addAuditLog({
        eventName: 'Raw Materials Requested (Multi-Line)',
        description: `${req.authUser!.fullName} requested ${created.length} raw materials from "${branchName}": ${summaryText}.`,
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
        action: 'Multi-Line Raw Material Request Submitted',
        impactedEntity: `${created.length} Requisitions (${created.map((r) => r.requestCode).join(', ')})`,
        module: 'Inventory',
        ...parseClientMeta(req),
      });
    }

    if (isBatch) {
      res.status(201).json({requisitions: created, count: created.length});
    } else {
      res.status(201).json(created[0]);
    }
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

requisitionsRouter.put('/requisitions/:id/review', requireAuth, (req: AuthedRequest, res) => {
  const perms = req.authPermissions!;
  if (!perms.modules.inventory?.update && !perms.modules.requisitions?.update) {
    res.status(403).json({
      error: 'Permission denied: Inventory Update or Requisition Update required',
    });
    return;
  }
  const {decision, approvedQty, reviewNotes} = req.body as {
    decision?: 'APPROVED' | 'REJECTED';
    approvedQty?: number;
    reviewNotes?: string;
  };
  if (decision !== 'APPROVED' && decision !== 'REJECTED') {
    res.status(400).json({error: 'Decision must be APPROVED or REJECTED'});
    return;
  }
  try {
    const db = getDb();
    const targetReq = (db.requisitions || []).find((r) => r.id === req.params.id && !r.deletedAt);
    if (!targetReq) {
      res.status(404).json({error: 'Stock requisition not found'});
      return;
    }
    if (!assertBranchAccess(req, res, targetReq.branchId)) return;
    const {requisition, allocation} = reviewStockRequisition({
      requisitionId: req.params.id,
      decision,
      approvedQty: approvedQty !== undefined ? Number(approvedQty) : undefined,
      reviewNotes: reviewNotes ? String(reviewNotes) : undefined,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    const prodName = db.products.find((p) => p.id === requisition.productId)?.name || requisition.productId;
    const branchName = db.branches.find((b) => b.id === requisition.branchId)?.name || requisition.branchId;
    addAuditLog({
      eventName: decision === 'APPROVED' ? 'Raw Material Approved & Issued' : 'Raw Material Request Rejected',
      description:
        decision === 'APPROVED'
          ? `Approved ${requisition.requestCode}: deducted ${requisition.approvedQty} ${requisition.unit} of "${prodName}" from "${branchName}" stock and added to ${requisition.requestedByName} (${allocation?.allocationCode} · Total Issued: ${allocation?.allocatedQty} ${requisition.unit}, Remaining: ${allocation?.remainingQty} ${requisition.unit}).`
          : `Rejected ${requisition.requestCode} from ${requisition.requestedByName} for ${requisition.requestedQty} ${requisition.unit} "${prodName}"${reviewNotes ? `: ${reviewNotes}` : ''}.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: decision === 'APPROVED' ? 'Raw Material Approved' : 'Raw Material Rejected',
      impactedEntity: `${requisition.requestCode} — ${prodName}`,
      module: 'Inventory',
      ...parseClientMeta(req),
    });
    res.json({requisition, allocation});
  } catch (err: any) {
    const status = err.message.includes('not found') ? 404 : 400;
    res.status(status).json({error: err.message});
  }
});

// Privilege-gated: Super Admin or role with special.manageApprovedRequisitions
requisitionsRouter.post(
  '/requisitions/:id/reverse',
  requireAuth,
  requireApprovedRequisitionPrivilege,
  (req: AuthedRequest, res) => {
    const {reason} = req.body as {reason?: string};
    const targetReq = (getDb().requisitions || []).find((r) => r.id === req.params.id && !r.deletedAt);
    if (!targetReq) {
      res.status(404).json({error: 'Stock requisition not found'});
      return;
    }
    if (!assertBranchAccess(req, res, targetReq.branchId)) return;
    try {
      const result = reverseApprovedStockRequisition({
        requisitionId: req.params.id,
        reason,
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
      });
      addAuditLog({
        eventName: 'Approved Stock Request Reversed',
        description: `Reversed approved request ${result.requisition.requestCode} ("${result.productName}" issued to ${result.requisition.requestedByName} at "${result.branchName}"): returned ${result.returnedToStockQty} ${result.requisition.unit} to branch warehouse stock${result.requisition.reverseReason ? ` — Reason: ${result.requisition.reverseReason}` : ''}.`,
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
        action: 'Approved Request Reversed',
        impactedEntity: `${result.requisition.requestCode} — ${result.productName}`,
        module: 'Inventory',
        ...parseClientMeta(req),
      });
      res.json({
        requisition: result.requisition,
        allocation: result.allocation,
        returnedToStockQty: result.returnedToStockQty,
      });
    } catch (err: any) {
      const status = err.message.includes('not found') ? 404 : 400;
      res.status(status).json({error: err.message});
    }
  }
);

// Privilege-gated: Super Admin or role with special.manageApprovedRequisitions
requisitionsRouter.put(
  '/requisitions/:id/approved-edit',
  requireAuth,
  requireApprovedRequisitionPrivilege,
  (req: AuthedRequest, res) => {
    const {approvedQty, productId, branchId, reviewNotes} = req.body as {
      approvedQty?: number;
      productId?: string;
      branchId?: string;
      reviewNotes?: string;
    };
    const targetReq = (getDb().requisitions || []).find((r) => r.id === req.params.id && !r.deletedAt);
    if (!targetReq) {
      res.status(404).json({error: 'Stock requisition not found'});
      return;
    }
    if (
      !assertBranchAccess(req, res, targetReq.branchId) ||
      (branchId && !assertBranchAccess(req, res, branchId))
    ) {
      return;
    }
    try {
      const result = editApprovedStockRequisition({
        requisitionId: req.params.id,
        approvedQty: approvedQty !== undefined ? Number(approvedQty) : undefined,
        productId,
        branchId,
        reviewNotes,
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
      });

      const changes: string[] = [];
      if (result.prev.productId !== result.next.productId) {
        changes.push(`Material: "${result.prev.productName}" → "${result.next.productName}"`);
      }
      if (result.prev.branchId !== result.next.branchId) {
        changes.push(`Branch: "${result.prev.branchName}" → "${result.next.branchName}"`);
      }
      if (result.prev.approvedQty !== result.next.approvedQty) {
        changes.push(
          `Approved Qty: ${result.prev.approvedQty} ${result.prev.unit} → ${result.next.approvedQty} ${result.next.unit}`
        );
      }
      if (result.prev.reviewNotes !== result.next.reviewNotes) {
        changes.push(`Notes updated`);
      }

      addAuditLog({
        eventName: 'Approved Stock Request Edited',
        description:
          changes.length > 0
            ? `Edited approved request ${result.requisition.requestCode} for ${result.requisition.requestedByName}: ${changes.join('; ')}.`
            : `Saved approved request ${result.requisition.requestCode} with no quantity/branch changes.`,
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
        action: 'Approved Request Edited',
        impactedEntity: `${result.requisition.requestCode} — ${result.next.productName}`,
        module: 'Inventory',
        ...parseClientMeta(req),
      });
      res.json({
        requisition: result.requisition,
        allocation: result.allocation,
      });
    } catch (err: any) {
      const status = err.message.includes('not found') ? 404 : 400;
      res.status(status).json({error: err.message});
    }
  }
);

requisitionsRouter.delete('/requisitions/:id', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const reqRecord = (db.requisitions || []).find((r) => r.id === req.params.id && !r.deletedAt);
  if (!reqRecord) {
    res.status(404).json({error: 'Requisition not found'});
    return;
  }
  if (!assertBranchAccess(req, res, reqRecord.branchId)) return;
  const perms = req.authPermissions!;
  const isOwnerPending =
    reqRecord.requestedById === req.authUser!.id &&
    reqRecord.status === 'PENDING' &&
    perms.modules.requisitions?.create;
  if (!perms.modules.requisitions?.delete && !isOwnerPending) {
    res.status(403).json({error: 'Permission denied to delete this request'});
    return;
  }
  if (reqRecord.status === 'APPROVED') {
    res.status(400).json({error: 'Approved requests must be reversed before archiving so branch stock stays balanced'});
    return;
  }
  reqRecord.deletedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Raw Material Request Cancelled',
    description: `Cancelled request ${reqRecord.requestCode} (${reqRecord.requestedQty} ${reqRecord.unit}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Requisition Archived',
    impactedEntity: reqRecord.requestCode,
    module: 'Inventory',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});

requisitionsRouter.post('/allocations/:id/close', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = (db.allocations || []).find((a) => a.id === req.params.id);
  if (!existing) {
    res.status(404).json({error: 'Allocation not found'});
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId)) return;
  const perms = req.authPermissions!;
  const canClose =
    Boolean(perms.modules.requisitions?.update || perms.special?.viewAllStockAllocations) ||
    (Boolean(perms.modules.requisitions?.create) && existing.salesPersonId === req.authUser!.id);
  if (!canClose) {
    res.status(403).json({error: 'Permission denied to finish or close this allocation'});
    return;
  }
  const {actualRemainingQty, notes} = req.body as {
    actualRemainingQty?: number;
    notes?: string;
  };
  try {
    const updated = closeSalesAllocation({
      allocationId: req.params.id,
      actualRemainingQty: actualRemainingQty !== undefined ? Number(actualRemainingQty) : 0,
      notes,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    const prodName = db.products.find((p) => p.id === updated.productId)?.name || updated.productId;
    if (
      updated.varianceStatus === 'LOSS' &&
      db.config.notifications?.lossVarianceAlerts !== false
    ) {
      pushAlert({
        type: 'VARIANCE_LOSS',
        severity: 'WARNING',
        title: `Loss Variance (${updated.allocationCode}): ${prodName}`,
        message: `${updated.salesPersonName} closed batch ${updated.allocationCode} with ${updated.varianceQty} ${updated.unit} unaccounted loss (${updated.varianceAmount.toLocaleString()} ${db.config.company?.currency || 'ETB'}).`,
        productId: updated.productId,
        branchId: updated.branchId,
      });
    }
    addAuditLog({
      eventName: 'Raw Material Batch Closed',
      description: `Closed ${updated.allocationCode} ("${prodName}" issued to ${updated.salesPersonName}): Allocated ${updated.allocatedQty} ${updated.unit}, Sales Used ${updated.usedQty} ${updated.unit}, Returned ${updated.returnedQty} ${updated.unit} → Status: ${updated.varianceStatus}${updated.varianceQty > 0 ? ` (${updated.varianceQty} ${updated.unit} / ${updated.varianceAmount.toLocaleString()} ETB)` : ''}.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: `Batch Variance: ${updated.varianceStatus}`,
      impactedEntity: `${updated.allocationCode} — ${prodName}`,
      module: 'Sales',
      ...parseClientMeta(req),
    });
    persist();
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});
