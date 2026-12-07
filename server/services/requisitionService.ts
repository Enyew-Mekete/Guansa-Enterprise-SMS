import type {
  RecipeProductionEmptyMaterial,
  RecipeProductionRecord,
  SalesAllocation,
  StockRequisition,
} from '../../src/types/index.ts';
import {getDb, persist, uid} from '../db/store.ts';
import {adjustProductStock} from './inventoryService.ts';

export function recomputeAllocationVariance(alloc: SalesAllocation): void {
  alloc.usedQty = Number(Math.max(0, alloc.usedQty).toFixed(4));
  if (alloc.status === 'ACTIVE') {
    // Active allocations track Issued vs POS Used & Remaining cleanly without premature MORE/LOSS variance.
    // Variance (LOSS / NORMAL / MORE) is reconciled only when Finish Batch records actual physical returns.
    if (alloc.usedQty > alloc.allocatedQty) {
      alloc.usedQty = Number(alloc.allocatedQty.toFixed(4));
    }
    alloc.remainingQty = Math.max(0, Number((alloc.allocatedQty - alloc.usedQty).toFixed(4)));
    alloc.actualConsumedQty = Number(Math.min(alloc.allocatedQty, alloc.usedQty).toFixed(4));
    alloc.varianceStatus = 'NORMAL';
    alloc.varianceQty = 0;
    alloc.varianceAmount = 0;
  } else if (alloc.status === 'REVERSED') {
    alloc.remainingQty = 0;
    alloc.actualConsumedQty = Math.max(
      0,
      Number((alloc.allocatedQty - alloc.returnedQty).toFixed(4))
    );
    alloc.varianceStatus = 'NORMAL';
    alloc.varianceQty = 0;
    alloc.varianceAmount = 0;
  } else {
    alloc.remainingQty = 0;
    alloc.actualConsumedQty = Math.max(
      0,
      Number((alloc.allocatedQty - alloc.returnedQty).toFixed(4))
    );
    const diff = Number((alloc.usedQty - alloc.actualConsumedQty).toFixed(4));
    if (diff < -0.0001) {
      alloc.varianceStatus = 'LOSS';
      alloc.varianceQty = Number(Math.abs(diff).toFixed(4));
      alloc.varianceAmount = Number((alloc.varianceQty * alloc.unitCost).toFixed(2));
    } else if (diff > 0.0001) {
      alloc.varianceStatus = 'MORE';
      alloc.varianceQty = Number(diff.toFixed(4));
      alloc.varianceAmount = Number((alloc.varianceQty * alloc.unitCost).toFixed(2));
    } else {
      alloc.varianceStatus = 'NORMAL';
      alloc.varianceQty = 0;
      alloc.varianceAmount = 0;
    }
  }
}

export function consolidateActiveAllocations(db: {
  allocations: SalesAllocation[];
  requisitions?: StockRequisition[];
}): void {
  if (!Array.isArray(db.allocations)) return;
  const activeByKey = new Map<string, SalesAllocation>();
  const duplicateIds = new Set<string>();

  // Sort oldest-first so the earliest active allocation becomes the consolidated primary record
  const sorted = [...db.allocations].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  for (const alloc of sorted) {
    if (alloc.status !== 'ACTIVE') {
      recomputeAllocationVariance(alloc);
      continue;
    }
    const key = `${alloc.salesPersonId}::${alloc.productId}::${alloc.branchId}`;
    const existing = activeByKey.get(key);
    if (!existing) {
      recomputeAllocationVariance(alloc);
      activeByKey.set(key, alloc);
      continue;
    }

    // Merge duplicate active allocation for same salesperson + product + branch into existing
    existing.allocatedQty = Number((existing.allocatedQty + alloc.allocatedQty).toFixed(4));
    existing.usedQty = Number((existing.usedQty + alloc.usedQty).toFixed(4));
    existing.unitCost = alloc.unitCost || existing.unitCost;
    if (Array.isArray(alloc.usageHistory) && alloc.usageHistory.length > 0) {
      existing.usageHistory = [...alloc.usageHistory, ...(existing.usageHistory || [])];
    }
    if (alloc.notes && !existing.notes?.includes(alloc.notes)) {
      existing.notes = [existing.notes, alloc.notes].filter(Boolean).join(' · ');
    }
    recomputeAllocationVariance(existing);
    duplicateIds.add(alloc.id);

    for (const req of db.requisitions || []) {
      if (req.allocationId === alloc.id) {
        req.allocationId = existing.id;
      }
    }
  }

  if (duplicateIds.size > 0) {
    db.allocations = db.allocations.filter((a) => !duplicateIds.has(a.id));
  }
}

export function getActiveAllocationsForIngredient(
  salesPersonId: string,
  productId: string,
  branchId: string
): SalesAllocation[] {
  const db = getDb();
  const matches = db.allocations.filter(
    (a) =>
      a.salesPersonId === salesPersonId &&
      a.productId === productId &&
      a.branchId === branchId &&
      a.status === 'ACTIVE'
  );
  // FIFO oldest-first within the exact branch
  return matches.sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}

export function createStockRequisition(params: {
  productId: string;
  branchId: string;
  requestedQty: number;
  notes?: string;
  actorId: string;
  actorName: string;
}): StockRequisition {
  const db = getDb();
  const product = db.products.find((p) => p.id === params.productId && !p.deletedAt);
  if (!product) throw new Error('Requested product not found');
  const branch = db.branches.find((b) => b.id === params.branchId && !b.deletedAt);
  if (!branch) throw new Error('Selected branch not found');
  const qty = Number(params.requestedQty);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('Requested quantity must be a positive number');
  }

  const year = new Date().getFullYear();
  const existingCodes = new Set((db.requisitions || []).map((r) => r.requestCode));
  let seqNum = Number(Date.now().toString().slice(-4));
  let candidateCode = `REQ-${year}-${String(seqNum).padStart(4, '0')}`;
  while (existingCodes.has(candidateCode)) {
    seqNum += 1;
    candidateCode = `REQ-${year}-${String(seqNum).padStart(4, '0')}`;
  }

  const reqRecord: StockRequisition = {
    id: uid('req'),
    requestCode: candidateCode,
    productId: product.id,
    branchId: branch.id,
    requestedById: params.actorId,
    requestedByName: params.actorName,
    requestedQty: Number(qty.toFixed(4)),
    approvedQty: null,
    unit: product.unit,
    status: 'PENDING',
    notes: String(params.notes || '').trim(),
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.requisitions.unshift(reqRecord);
  persist();
  return reqRecord;
}

export function reviewStockRequisition(params: {
  requisitionId: string;
  decision: 'APPROVED' | 'REJECTED';
  approvedQty?: number;
  reviewNotes?: string;
  actorId: string;
  actorName: string;
}): {requisition: StockRequisition; allocation: SalesAllocation | null} {
  const db = getDb();
  const reqRecord = db.requisitions.find((r) => r.id === params.requisitionId && !r.deletedAt);
  if (!reqRecord) throw new Error('Raw material requisition not found');
  if (reqRecord.status !== 'PENDING') {
    throw new Error(`Requisition ${reqRecord.requestCode} has already been ${reqRecord.status.toLowerCase()}`);
  }

  const nowIso = new Date().toISOString();
  if (params.decision === 'REJECTED') {
    reqRecord.status = 'REJECTED';
    reqRecord.approvedQty = 0;
    reqRecord.reviewNotes = String(params.reviewNotes || '').trim();
    reqRecord.reviewedById = params.actorId;
    reqRecord.reviewedByName = params.actorName;
    reqRecord.reviewedAt = nowIso;
    persist();
    return {requisition: reqRecord, allocation: null};
  }

  const product = db.products.find((p) => p.id === reqRecord.productId && !p.deletedAt);
  if (!product) throw new Error('Raw material product no longer exists');

  const issueQty = Number(params.approvedQty ?? reqRecord.requestedQty);
  if (!Number.isFinite(issueQty) || issueQty <= 0) {
    throw new Error('Approved quantity must be greater than zero');
  }

  const branchAvail = product.branchStocks[reqRecord.branchId] ?? 0;
  if (branchAvail < issueQty) {
    throw new Error(
      `Insufficient ${product.name} in branch stock: available ${branchAvail} ${product.unit}, requested ${issueQty} ${product.unit}`
    );
  }

  adjustProductStock({
    product,
    branchId: reqRecord.branchId,
    delta: -issueQty,
    type: 'ALLOCATION_OUT',
    reason: `Issued raw material to ${reqRecord.requestedByName} (${reqRecord.requestCode})`,
    reference: reqRecord.requestCode,
    actorId: params.actorId,
    actorName: params.actorName,
  });

  // Consolidate into existing ACTIVE allocation for the same salesperson + product + branch
  // so previous remaining balance + newly approved quantity combine into one live balance.
  const existingActive = db.allocations.find(
    (a) =>
      a.salesPersonId === reqRecord.requestedById &&
      a.productId === product.id &&
      a.branchId === reqRecord.branchId &&
      a.status === 'ACTIVE'
  );

  let allocation: SalesAllocation;
  if (existingActive) {
    const prevRemaining = existingActive.remainingQty;
    existingActive.allocatedQty = Number((existingActive.allocatedQty + issueQty).toFixed(4));
    existingActive.unitCost = product.costPrice;
    existingActive.approvedById = params.actorId;
    existingActive.approvedByName = params.actorName;
    const additionNote = `+${issueQty} ${product.unit} (${reqRecord.requestCode}; prev left: ${prevRemaining} → ${Number((prevRemaining + issueQty).toFixed(4))} ${product.unit})`;
    const extraNote = String(params.reviewNotes || reqRecord.notes || '').trim();
    existingActive.notes = [existingActive.notes, additionNote, extraNote]
      .filter(Boolean)
      .join(' · ');
    recomputeAllocationVariance(existingActive);
    allocation = existingActive;
  } else {
    allocation = {
      id: uid('alc'),
      allocationCode: `ALC-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`,
      requisitionId: reqRecord.id,
      productId: product.id,
      branchId: reqRecord.branchId,
      salesPersonId: reqRecord.requestedById,
      salesPersonName: reqRecord.requestedByName,
      allocatedQty: Number(issueQty.toFixed(4)),
      usedQty: 0,
      remainingQty: Number(issueQty.toFixed(4)),
      returnedQty: 0,
      actualConsumedQty: 0,
      unitCost: product.costPrice,
      varianceStatus: 'NORMAL',
      varianceQty: 0,
      varianceAmount: 0,
      unit: product.unit,
      status: 'ACTIVE',
      usageHistory: [],
      approvedById: params.actorId,
      approvedByName: params.actorName,
      createdAt: nowIso,
      closedAt: null,
      notes: params.reviewNotes || reqRecord.notes || '',
    };
    db.allocations.unshift(allocation);
  }

  reqRecord.status = 'APPROVED';
  reqRecord.approvedQty = Number(issueQty.toFixed(4));
  reqRecord.reviewNotes = String(params.reviewNotes || '').trim();
  reqRecord.reviewedById = params.actorId;
  reqRecord.reviewedByName = params.actorName;
  reqRecord.reviewedAt = nowIso;
  reqRecord.allocationId = allocation.id;

  persist();
  return {requisition: reqRecord, allocation};
}

export function reverseApprovedStockRequisition(params: {
  requisitionId: string;
  reason?: string;
  actorId: string;
  actorName: string;
}): {
  requisition: StockRequisition;
  allocation: SalesAllocation | null;
  returnedToStockQty: number;
  productName: string;
  branchName: string;
} {
  const db = getDb();
  const reqRecord = db.requisitions.find((r) => r.id === params.requisitionId && !r.deletedAt);
  if (!reqRecord) throw new Error('Raw material requisition not found');
  if (reqRecord.status === 'REVERSED') {
    throw new Error(`Requisition ${reqRecord.requestCode} has already been reversed`);
  }
  if (reqRecord.status !== 'APPROVED') {
    throw new Error(`Only APPROVED requisitions can be reversed (current status: ${reqRecord.status})`);
  }

  const nowIso = new Date().toISOString();
  const reasonText = String(params.reason || 'Reversed approved stock issuance').trim();

  const alloc =
    db.allocations.find(
      (a) => a.id === reqRecord.allocationId || a.requisitionId === reqRecord.id
    ) || null;

  const product = db.products.find((p) => p.id === reqRecord.productId && !p.deletedAt);
  const branch = db.branches.find((b) => b.id === reqRecord.branchId && !b.deletedAt);
  const thisReqQty = Number((reqRecord.approvedQty ?? reqRecord.requestedQty).toFixed(4));

  const siblingApproved = alloc
    ? (db.requisitions || []).filter(
        (r) =>
          !r.deletedAt &&
          r.status === 'APPROVED' &&
          r.id !== reqRecord.id &&
          (r.allocationId === alloc.id || alloc.requisitionId === r.id)
      )
    : [];

  let returnQty = 0;
  if (alloc && siblingApproved.length > 0 && alloc.status === 'ACTIVE') {
    if (alloc.remainingQty + 0.0001 < thisReqQty) {
      throw new Error(
        `Cannot reverse ${reqRecord.requestCode} (${thisReqQty} ${reqRecord.unit}): only ${alloc.remainingQty} ${alloc.unit} remains unconsumed on ${alloc.allocationCode}.`
      );
    }
    returnQty = thisReqQty;
    alloc.allocatedQty = Number(Math.max(alloc.usedQty, alloc.allocatedQty - thisReqQty).toFixed(4));
    if (alloc.requisitionId === reqRecord.id) {
      alloc.requisitionId = siblingApproved[0].id;
    }
    recomputeAllocationVariance(alloc);
  } else if (alloc) {
    if (alloc.status === 'ACTIVE') {
      returnQty = Number(Math.max(0, alloc.allocatedQty - alloc.usedQty).toFixed(4));
      alloc.returnedQty = returnQty;
    } else {
      // If CLOSED, unused physical stock was already returned when closed; do not double credit
      returnQty = 0;
    }
    alloc.status = 'REVERSED';
    alloc.reversedById = params.actorId;
    alloc.reversedByName = params.actorName;
    alloc.reversedAt = nowIso;
    alloc.reverseReason = reasonText;
    alloc.closedAt = alloc.closedAt || nowIso;
    recomputeAllocationVariance(alloc);
  } else {
    returnQty = thisReqQty;
  }

  if (returnQty > 0 && product) {
    adjustProductStock({
      product,
      branchId: reqRecord.branchId,
      delta: returnQty,
      type: 'ALLOCATION_REVERSAL',
      reason: `Reversed approved request ${reqRecord.requestCode} (${reasonText})`,
      reference: reqRecord.requestCode,
      actorId: params.actorId,
      actorName: params.actorName,
    });
  }

  reqRecord.status = 'REVERSED';
  reqRecord.reversedById = params.actorId;
  reqRecord.reversedByName = params.actorName;
  reqRecord.reversedAt = nowIso;
  reqRecord.reverseReason = reasonText;

  persist();
  return {
    requisition: reqRecord,
    allocation: alloc,
    returnedToStockQty: returnQty,
    productName: product?.name || reqRecord.productId,
    branchName: branch?.name || reqRecord.branchId,
  };
}

export function editApprovedStockRequisition(params: {
  requisitionId: string;
  approvedQty?: number;
  productId?: string;
  branchId?: string;
  reviewNotes?: string;
  actorId: string;
  actorName: string;
}): {
  requisition: StockRequisition;
  allocation: SalesAllocation | null;
  prev: {
    approvedQty: number;
    productId: string;
    productName: string;
    branchId: string;
    branchName: string;
    unit: string;
    reviewNotes: string;
  };
  next: {
    approvedQty: number;
    productId: string;
    productName: string;
    branchId: string;
    branchName: string;
    unit: string;
    reviewNotes: string;
  };
} {
  const db = getDb();
  const reqRecord = db.requisitions.find((r) => r.id === params.requisitionId && !r.deletedAt);
  if (!reqRecord) throw new Error('Raw material requisition not found');
  if (reqRecord.status !== 'APPROVED') {
    throw new Error(`Only APPROVED requisitions can be edited with privilege (current status: ${reqRecord.status})`);
  }

  const alloc =
    db.allocations.find(
      (a) => a.id === reqRecord.allocationId || a.requisitionId === reqRecord.id
    ) || null;
  if (alloc && alloc.status !== 'ACTIVE') {
    throw new Error(`Cannot edit allocation ${alloc.allocationCode} because it is already ${alloc.status.toLowerCase()}`);
  }

  const oldProductId = reqRecord.productId;
  const oldBranchId = reqRecord.branchId;
  const oldQty = Number((reqRecord.approvedQty ?? reqRecord.requestedQty).toFixed(4));
  const oldNotes = reqRecord.reviewNotes || '';

  const targetProductId = params.productId ? String(params.productId) : oldProductId;
  const targetBranchId = params.branchId ? String(params.branchId) : oldBranchId;
  const newQty = Number((params.approvedQty ?? oldQty).toFixed(4));

  if (!Number.isFinite(newQty) || newQty <= 0) {
    throw new Error('Approved quantity must be greater than zero');
  }

  const oldProduct = db.products.find((p) => p.id === oldProductId && !p.deletedAt);
  const newProduct = db.products.find((p) => p.id === targetProductId && !p.deletedAt);
  if (!newProduct) throw new Error('Selected raw material product not found');

  const oldBranch = db.branches.find((b) => b.id === oldBranchId && !b.deletedAt);
  const newBranch = db.branches.find((b) => b.id === targetBranchId && !b.deletedAt);
  if (!newBranch) throw new Error('Selected branch not found');

  const siblingApproved = alloc
    ? (db.requisitions || []).filter(
        (r) =>
          !r.deletedAt &&
          r.status === 'APPROVED' &&
          r.id !== reqRecord.id &&
          (r.allocationId === alloc.id || alloc.requisitionId === r.id)
      )
    : [];

  const usedQty = alloc?.usedQty ?? 0;
  const itemOrBranchChanged = targetProductId !== oldProductId || targetBranchId !== oldBranchId;
  if (itemOrBranchChanged && siblingApproved.length > 0) {
    throw new Error(
      `Cannot change product or branch because ${alloc?.allocationCode} combines multiple approved requisitions. Reverse this request and submit a new one instead.`
    );
  }
  if (itemOrBranchChanged && usedQty > 0) {
    throw new Error(
      `Cannot change raw material or branch after POS sales have consumed ${usedQty} ${reqRecord.unit} from this allocation`
    );
  }
  const deltaIssue = Number((newQty - oldQty).toFixed(4));
  const projectedAllocTotal = alloc ? Number((alloc.allocatedQty + deltaIssue).toFixed(4)) : newQty;
  if (projectedAllocTotal < usedQty) {
    throw new Error(
      `Updated allocation total (${projectedAllocTotal} ${newProduct.unit}) cannot be lower than quantity already consumed by POS sales (${usedQty} ${newProduct.unit})`
    );
  }

  if (itemOrBranchChanged) {
    const branchAvail = newProduct.branchStocks[targetBranchId] ?? 0;
    if (branchAvail < newQty) {
      throw new Error(
        `Insufficient ${newProduct.name} in ${newBranch.name}: available ${branchAvail} ${newProduct.unit}, requested ${newQty} ${newProduct.unit}`
      );
    }
    if (oldProduct && oldQty > 0) {
      adjustProductStock({
        product: oldProduct,
        branchId: oldBranchId,
        delta: oldQty,
        type: 'ALLOCATION_RETURN',
        reason: `Returned for edited approved request ${reqRecord.requestCode}`,
        reference: reqRecord.requestCode,
        actorId: params.actorId,
        actorName: params.actorName,
      });
    }
    adjustProductStock({
      product: newProduct,
      branchId: targetBranchId,
      delta: -newQty,
      type: 'ALLOCATION_OUT',
      reason: `Re-issued via approved request edit ${reqRecord.requestCode} to ${reqRecord.requestedByName}`,
      reference: reqRecord.requestCode,
      actorId: params.actorId,
      actorName: params.actorName,
    });
  } else {
    if (deltaIssue > 0) {
      const branchAvail = newProduct.branchStocks[targetBranchId] ?? 0;
      if (branchAvail < deltaIssue) {
        throw new Error(
          `Insufficient additional ${newProduct.name} in ${newBranch.name}: available ${branchAvail} ${newProduct.unit}, need +${deltaIssue} ${newProduct.unit}`
        );
      }
      adjustProductStock({
        product: newProduct,
        branchId: targetBranchId,
        delta: -deltaIssue,
        type: 'ALLOCATION_OUT',
        reason: `Increased approved issuance ${reqRecord.requestCode} (${oldQty} → ${newQty} ${newProduct.unit})`,
        reference: reqRecord.requestCode,
        actorId: params.actorId,
        actorName: params.actorName,
      });
    } else if (deltaIssue < 0) {
      const returnDelta = Number(Math.abs(deltaIssue).toFixed(4));
      adjustProductStock({
        product: newProduct,
        branchId: targetBranchId,
        delta: returnDelta,
        type: 'ALLOCATION_RETURN',
        reason: `Reduced approved issuance ${reqRecord.requestCode} (${oldQty} → ${newQty} ${newProduct.unit})`,
        reference: reqRecord.requestCode,
        actorId: params.actorId,
        actorName: params.actorName,
      });
    }
  }

  const nowIso = new Date().toISOString();
  const nextNotes = params.reviewNotes !== undefined ? String(params.reviewNotes).trim() : oldNotes;

  reqRecord.productId = newProduct.id;
  reqRecord.branchId = newBranch.id;
  reqRecord.unit = newProduct.unit;
  reqRecord.approvedQty = newQty;
  reqRecord.reviewNotes = nextNotes;
  reqRecord.editedById = params.actorId;
  reqRecord.editedByName = params.actorName;
  reqRecord.editedAt = nowIso;

  if (alloc) {
    alloc.productId = newProduct.id;
    alloc.branchId = newBranch.id;
    alloc.unit = newProduct.unit;
    alloc.unitCost = newProduct.costPrice;
    alloc.allocatedQty = itemOrBranchChanged ? newQty : projectedAllocTotal;
    if (nextNotes) {
      alloc.notes = nextNotes;
    }
    recomputeAllocationVariance(alloc);
  }

  persist();
  return {
    requisition: reqRecord,
    allocation: alloc,
    prev: {
      approvedQty: oldQty,
      productId: oldProductId,
      productName: oldProduct?.name || oldProductId,
      branchId: oldBranchId,
      branchName: oldBranch?.name || oldBranchId,
      unit: oldProduct?.unit || reqRecord.unit,
      reviewNotes: oldNotes,
    },
    next: {
      approvedQty: newQty,
      productId: newProduct.id,
      productName: newProduct.name,
      branchId: newBranch.id,
      branchName: newBranch.name,
      unit: newProduct.unit,
      reviewNotes: nextNotes,
    },
  };
}

export function closeSalesAllocation(params: {
  allocationId: string;
  actualRemainingQty?: number;
  notes?: string;
  actorId: string;
  actorName: string;
}): SalesAllocation {
  const db = getDb();
  const alloc = db.allocations.find((a) => a.id === params.allocationId);
  if (!alloc) throw new Error('Sales raw material allocation not found');
  if (alloc.status === 'CLOSED' || alloc.status === 'REVERSED') {
    throw new Error(`Allocation ${alloc.allocationCode} is already ${alloc.status.toLowerCase()}`);
  }

  const returnQty = Number(params.actualRemainingQty ?? 0);
  if (!Number.isFinite(returnQty) || returnQty < 0 || returnQty > alloc.allocatedQty) {
    throw new Error(
      `Actual remaining / returned quantity must be between 0 and ${alloc.allocatedQty} ${alloc.unit}`
    );
  }

  if (returnQty > 0) {
    const product = db.products.find((p) => p.id === alloc.productId && !p.deletedAt);
    if (product) {
      adjustProductStock({
        product,
        branchId: alloc.branchId,
        delta: returnQty,
        type: 'ALLOCATION_RETURN',
        reason: `Returned unused ${product.name} from ${alloc.salesPersonName} (${alloc.allocationCode})`,
        reference: alloc.allocationCode,
        actorId: params.actorId,
        actorName: params.actorName,
      });
    }
  }

  alloc.returnedQty = Number(returnQty.toFixed(4));
  alloc.status = 'CLOSED';
  alloc.closedAt = new Date().toISOString();
  if (params.notes !== undefined && String(params.notes).trim()) {
    alloc.notes = String(params.notes).trim();
  }
  recomputeAllocationVariance(alloc);

  persist();
  return alloc;
}

export function produceRecipeBatch(params: {
  recipeId: string;
  batchesCount: number;
  branchId: string;
  manualOverride?: boolean;
  canUseBranchAllocations?: boolean;
  actorId: string;
  actorName: string;
}): {
  reference: string;
  producedUnits: number;
  overrideWarning?: string;
  productionRecord: RecipeProductionRecord;
  finishedProduct: {
    id: string;
    name: string;
    sku: string;
    barcode: string;
    unit: string;
    branchStockAfter: number;
  };
  deductions: Array<{
    ingredientId: string;
    ingredientName: string;
    sku: string;
    barcode: string;
    category: string;
    allocationId?: string;
    allocationCode?: string;
    approvedQty: number;
    usedQty: number;
    remainingQty: number;
    deductedFromAlloc: number;
    deductedFromBranch: number;
    unit: string;
  }>;
} {
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === params.recipeId && !r.deletedAt);
  if (!recipe) throw new Error('Recipe not found');
  if (!recipe.isActive) throw new Error(`Recipe "${recipe.name}" is inactive`);

  const count = Number(params.batchesCount);
  if (!Number.isFinite(count) || count <= 0) {
    throw new Error('Production batch count must be positive');
  }

  const targetBranch = params.branchId;
  if (
    Array.isArray(recipe.branchIds) &&
    recipe.branchIds.length > 0 &&
    !recipe.branchIds.includes(targetBranch)
  ) {
    throw new Error('Recipe is not enabled for the selected branch');
  }

  const finished = db.products.find(
    (p) => p.id === recipe.finishedProductId && !p.deletedAt
  );
  if (!finished) {
    throw new Error('Finished product linked to this recipe was not found');
  }

  const getAllocPool = (ingId: string): SalesAllocation[] => {
    const actorOwn = getActiveAllocationsForIngredient(
      params.actorId,
      ingId,
      targetBranch
    );
    if (!params.canUseBranchAllocations) return actorOwn;
    const ownIds = new Set(actorOwn.map((a) => a.id));
    const branchOthers = db.allocations
      .filter(
        (a) =>
          a.status === 'ACTIVE' &&
          a.productId === ingId &&
          a.branchId === targetBranch &&
          !ownIds.has(a.id)
      )
      .sort(
        (a, b) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );
    return [...actorOwn, ...branchOthers];
  };

  // Pre-validate against Available Raw Material (never deduct directly from main Store)
  let hasAnyAvailableGap = false;
  for (const ing of recipe.ingredients) {
    const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
    if (!ingProd) {
      hasAnyAvailableGap = true;
      continue;
    }
    const needed = Number((ing.quantity * count).toFixed(4));
    const allocPool = getAllocPool(ingProd.id);
    const allocAvail = Number(
      allocPool.reduce((s, a) => s + a.remainingQty, 0).toFixed(4)
    );
    if (allocPool.length === 0 || allocAvail <= 0 || allocAvail + 0.0001 < needed) {
      hasAnyAvailableGap = true;
      if (!params.manualOverride) {
        throw new Error(
          `Insufficient Available Raw Material for ${ingProd.name}: needs ${needed} ${ingProd.unit}, Available Raw Material ${allocAvail} ${ingProd.unit}. Request stock via Raw Materials or enable Manual Override.`
        );
      }
    }
  }

  const effectiveManualOverride = Boolean(params.manualOverride) && hasAnyAvailableGap;
  const ref = `PRD-${Date.now().toString().slice(-6)}`;
  const nowIso = new Date().toISOString();
  const producedUnits = Number((recipe.outputYieldQty * count).toFixed(3));
  const deductions: ReturnType<typeof produceRecipeBatch>['deductions'] = [];
  const emptyRawMaterials: RecipeProductionEmptyMaterial[] = [];

  for (const ing of recipe.ingredients) {
    const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
    if (!ingProd) continue;
    const categoryName =
      db.categories.find((c) => c.id === ingProd.categoryId)?.name || 'Raw Material';
    const needed = Number((ing.quantity * count).toFixed(4));
    const allocPool = getAllocPool(ingProd.id);

    let remainingToCharge = needed;
    let deductedFromAlloc = 0;
    let primaryAlloc: SalesAllocation | undefined;

    for (let i = 0; i < allocPool.length && remainingToCharge > 0; i++) {
      const alloc = allocPool[i];
      const take = Math.min(alloc.remainingQty, remainingToCharge);
      if (take <= 0) continue;
      if (!primaryAlloc) primaryAlloc = alloc;

      alloc.usedQty = Number((alloc.usedQty + take).toFixed(4));
      alloc.usageHistory.unshift({
        saleId: ref,
        invoiceNumber: ref,
        finishedProductId: finished.id,
        finishedProductName: `${finished.name} (Prepared${effectiveManualOverride ? ' · Manual Override' : ''})`,
        finishedQty: producedUnits,
        ingredientUsedQty: Number(take.toFixed(4)),
        createdAt: nowIso,
      });
      recomputeAllocationVariance(alloc);

      deductedFromAlloc = Number((deductedFromAlloc + take).toFixed(4));
      remainingToCharge = Number((remainingToCharge - take).toFixed(4));
    }

    // Track empty/insufficient Available Raw Material; NEVER reduce from main branch store stock
    if (remainingToCharge > 0.0001) {
      emptyRawMaterials.push({
        ingredientId: ingProd.id,
        ingredientName: ingProd.name,
        neededQty: needed,
        availableQty: deductedFromAlloc,
        shortageQty: remainingToCharge,
        unit: ingProd.unit,
      });
    }

    const totalApproved = Number(
      allocPool.reduce((s, a) => s + a.allocatedQty, 0).toFixed(4)
    );
    const totalUsed = Number(
      allocPool.reduce((s, a) => s + a.usedQty, 0).toFixed(4)
    );
    const totalRemaining = Number(
      allocPool.reduce((s, a) => s + a.remainingQty, 0).toFixed(4)
    );

    deductions.push({
      ingredientId: ingProd.id,
      ingredientName: ingProd.name,
      sku: ingProd.sku,
      barcode: ingProd.barcode,
      category: categoryName,
      allocationId: primaryAlloc?.id,
      allocationCode: primaryAlloc?.allocationCode,
      approvedQty: totalApproved,
      usedQty: totalUsed,
      remainingQty: totalRemaining,
      deductedFromAlloc,
      deductedFromBranch: 0,
      unit: ingProd.unit,
    });
  }

  adjustProductStock({
    product: finished,
    branchId: targetBranch,
    delta: producedUnits,
    type: 'PRODUCTION_IN',
    reason: effectiveManualOverride
      ? `Prepared ${producedUnits} ${recipe.outputUnit} from recipe ${recipe.name} (Manual Override)`
      : `Prepared ${producedUnits} ${recipe.outputUnit} from recipe ${recipe.name}`,
    reference: ref,
    actorId: params.actorId,
    actorName: params.actorName,
  });

  const emptyIngredientNames = emptyRawMaterials.map((e) => e.ingredientName);
  const emptyListText = emptyIngredientNames.join(', ');
  const overrideWarning = effectiveManualOverride
    ? emptyListText
      ? `You prepared/produced ${finished.name} with empty Raw Material(s): ${emptyListText}`
      : `You prepared/produced ${finished.name} using Manual Override from empty Raw Materials`
    : undefined;

  const productionRecord: RecipeProductionRecord = {
    id: uid('prd'),
    productionCode: ref,
    recipeId: recipe.id,
    recipeName: recipe.name,
    finishedProductId: finished.id,
    finishedProductName: finished.name,
    branchId: targetBranch,
    batchesProduced: Number(count.toFixed(4)),
    unitsProduced: producedUnits,
    outputUnit: recipe.outputUnit,
    manualOverride: effectiveManualOverride,
    emptyRawMaterials,
    warningMessage: overrideWarning,
    actorId: params.actorId,
    actorName: params.actorName,
    createdAt: nowIso,
  };
  if (!Array.isArray(db.recipeProductions)) db.recipeProductions = [];
  db.recipeProductions.unshift(productionRecord);

  if (effectiveManualOverride && db.config?.notifications?.dashboardAlerts !== false) {
    const branchName =
      db.branches.find((b) => b.id === targetBranch && !b.deletedAt)?.name || targetBranch;
    const emptyDetailList =
      emptyRawMaterials.length > 0
        ? ` (${emptyRawMaterials
            .map((e) => `${e.ingredientName}: avail ${e.availableQty}/${e.neededQty} ${e.unit}`)
            .join(', ')})`
        : '';
    db.alerts.unshift({
      id: uid('alt'),
      type: 'MANUAL_OVERRIDE_PRODUCTION',
      severity: 'WARNING',
      title: `Manual Override Production: ${finished.name}${emptyListText ? ` (${emptyListText})` : ''}`,
      message: `You prepared/produced ${producedUnits} ${recipe.outputUnit} of ${finished.name} at ${branchName} (${ref}) using empty/short raw material(s): ${emptyListText || 'Available Raw Material'}${emptyDetailList}. Main store stock was NOT deducted.`,
      productId: finished.id,
      branchId: targetBranch,
      isRead: false,
      createdAt: nowIso,
    });
  }

  persist();

  return {
    reference: ref,
    producedUnits,
    overrideWarning,
    productionRecord,
    finishedProduct: {
      id: finished.id,
      name: finished.name,
      sku: finished.sku,
      barcode: finished.barcode,
      unit: finished.unit,
      branchStockAfter: finished.branchStocks?.[targetBranch] ?? 0,
    },
    deductions,
  };
}

