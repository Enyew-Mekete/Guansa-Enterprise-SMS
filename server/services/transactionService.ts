import type {
  DiscountType,
  Product,
  Purchase,
  PurchaseItem,
  Recipe,
  Sale,
  SaleItem,
  SaleReturnItem,
  SaleReturnRecord,
} from '../../src/types/index.ts';
import {
  findDuplicateProductByBarcode,
  findDuplicateProductBySku,
  normalizeBarcode,
  normalizeSku,
  suggestNextUniqueBarcode,
  suggestNextUniqueSku,
} from '../../src/lib/productCodeUtils.ts';
import {getDb, persist, uid} from '../db/store.ts';
import {
  adjustProductStock,
  evaluateExpiryAndOverstockAlerts,
  evaluateProductAlerts,
} from './inventoryService.ts';
import {recomputeAllocationVariance} from './requisitionService.ts';

const SAFE_ATTACHMENT_RE =
  /^data:(image\/(png|jpeg|jpg|gif|webp)|application\/pdf|text\/plain|text\/csv|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|application\/vnd\.ms-excel|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet);base64,[A-Za-z0-9+/=]+$/i;

export function validateAttachmentDataUrl(dataUrl?: string): string | undefined {
  if (!dataUrl) return undefined;
  const trimmed = String(dataUrl).trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 3_600_000) {
    throw new Error('Attached document is too large (max ~2.5 MB)');
  }
  if (!SAFE_ATTACHMENT_RE.test(trimmed)) {
    throw new Error(
      'Unsupported attachment type. Allowed: PDF, Word (.doc/.docx), Excel (.xls/.xlsx), CSV, TXT, PNG, JPG, GIF, or WEBP.'
    );
  }
  return trimmed;
}

function findActiveRecipeForBranch(productId: string, branchId: string): Recipe | undefined {
  const db = getDb();
  const candidates = db.recipes.filter(
    (r) => r.finishedProductId === productId && r.isActive && !r.deletedAt
  );
  const branchSpecific = candidates.find(
    (r) => Array.isArray(r.branchIds) && r.branchIds.length > 0 && r.branchIds.includes(branchId)
  );
  if (branchSpecific) return branchSpecific;
  return candidates.find((r) => !r.branchIds || r.branchIds.length === 0);
}

function normalizeAndValidatePurchaseItem(item: PurchaseItem): PurchaseItem {
  const db = getDb();
  const linkedProd = item.productId
    ? db.products.find((p) => p.id === item.productId && !p.deletedAt)
    : undefined;
  const materialName = String(item.materialName || linkedProd?.name || '').trim();
  if (!materialName) {
    throw new Error('Purchase Material Name is required for every line item');
  }
  const categoryId = String(item.categoryId || linkedProd?.categoryId || '').trim();
  const category = db.categories.find((c) => c.id === categoryId && !c.deletedAt);
  if (!category) {
    throw new Error(`Valid category is required for "${materialName}"`);
  }
  const qty = Number(item.quantity);
  const cost = Number(item.unitCost);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error(`Purchase quantity must be greater than 0 for "${materialName}"`);
  }
  if (!Number.isFinite(cost) || cost < 0) {
    throw new Error(`Unit cost cannot be negative for "${materialName}"`);
  }
  const unit = String(item.unit || linkedProd?.unit || 'KG').trim() || 'KG';
  const cleanSku = item.sku ? normalizeSku(item.sku) : linkedProd?.sku || undefined;
  const cleanBarcode = item.barcode ? normalizeBarcode(item.barcode) : linkedProd?.barcode || undefined;
  const defaultReorder = db.config?.notifications?.defaultReorderLevel ?? 10;
  const reorderLevel =
    item.reorderLevel !== undefined && item.reorderLevel !== null && Number.isFinite(Number(item.reorderLevel))
      ? Math.max(0, Number(item.reorderLevel))
      : linkedProd?.reorderLevel ?? defaultReorder;

  return {
    productId: linkedProd?.id || undefined,
    materialName,
    categoryId: category.id,
    categoryName: category.name,
    sku: cleanSku || undefined,
    barcode: cleanBarcode || undefined,
    unit,
    variant: String(item.variant ?? linkedProd?.variant ?? '').trim(),
    reorderLevel,
    trackExpiry: Boolean(item.trackExpiry ?? linkedProd?.trackExpiry ?? Boolean(item.expiryDate)),
    quantity: Number(qty.toFixed(4)),
    receivedQuantity:
      item.receivedQuantity !== undefined &&
      item.receivedQuantity !== null &&
      Number.isFinite(Number(item.receivedQuantity))
        ? Math.max(0, Number(Number(item.receivedQuantity).toFixed(4)))
        : 0,
    unitCost: Number(cost.toFixed(2)),
    batchNumber: item.batchNumber ? String(item.batchNumber).trim() : undefined,
    expiryDate: item.expiryDate || null,
  };
}

function resolveOrCreateProductForPurchaseItem(item: PurchaseItem, nowIso: string): Product {
  const db = getDb();
  let product = item.productId
    ? db.products.find((p) => p.id === item.productId && !p.deletedAt)
    : undefined;

  const targetName = String(item.materialName || '').trim();
  const normalizedTargetName = targetName.toLowerCase();

  if (!product && item.sku) {
    const bySku = findDuplicateProductBySku(db.products, item.sku);
    if (bySku && (!targetName || bySku.name.trim().toLowerCase() === normalizedTargetName)) {
      product = bySku;
    }
  }

  if (!product && targetName) {
    product = db.products.find(
      (p) =>
        !p.deletedAt &&
        p.name.trim().toLowerCase() === normalizedTargetName &&
        (!item.categoryId || p.categoryId === item.categoryId) &&
        !p.isFinishedGood
    );
  }

  if (!product) {
    const requestedSku = item.sku ? normalizeSku(item.sku) : '';
    const assignedSku =
      requestedSku && !findDuplicateProductBySku(db.products, requestedSku)
        ? requestedSku
        : suggestNextUniqueSku(db.products);
    const requestedBarcode = item.barcode ? normalizeBarcode(item.barcode) : '';
    const assignedBarcode =
      requestedBarcode && !findDuplicateProductByBarcode(db.products, requestedBarcode)
        ? requestedBarcode
        : suggestNextUniqueBarcode(db.products);
    const categoryId =
      item.categoryId ||
      db.categories.find((c) => !c.deletedAt)?.id ||
      'cat-raw';

    product = {
      id: uid('prod'),
      name: targetName || 'Purchased Raw Material',
      sku: assignedSku,
      barcode: assignedBarcode,
      categoryId,
      unit: item.unit || 'KG',
      variant: item.variant || '',
      costPrice: Number(item.unitCost || 0),
      sellingPrice: Number(item.unitCost || 0),
      reorderLevel: item.reorderLevel ?? db.config?.notifications?.defaultReorderLevel ?? 10,
      currentQty: 0,
      branchStocks: {},
      trackExpiry: Boolean(item.trackExpiry || item.expiryDate),
      isFinishedGood: false,
      allowDirectSale: false,
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    db.products.unshift(product);
  } else {
    product.costPrice = Number(item.unitCost || 0);
    if (item.categoryId && !product.categoryId) product.categoryId = item.categoryId;
    if (item.unit && !product.unit) product.unit = item.unit;
    if (item.trackExpiry) product.trackExpiry = true;
    product.updatedAt = nowIso;
  }

  item.productId = product.id;
  item.sku = product.sku;
  item.barcode = product.barcode;
  item.materialName = item.materialName || product.name;
  item.categoryId = item.categoryId || product.categoryId;
  item.categoryName =
    db.categories.find((c) => c.id === item.categoryId)?.name || item.categoryName;
  item.unit = item.unit || product.unit;
  return product;
}

export function syncRecipesUsingIngredients(ingredientIds: Set<string>, nowIso: string): void {
  if (ingredientIds.size === 0) return;
  const db = getDb();
  for (const rec of db.recipes) {
    if (rec.deletedAt) continue;
    const usesChanged = rec.ingredients.some((ing) => ingredientIds.has(ing.ingredientId));
    if (!usesChanged) continue;
    const batchCost = rec.ingredients.reduce((sum, ing) => {
      const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
      return sum + (Number(ing.quantity) || 0) * (Number(ingProd?.costPrice) || 0);
    }, 0);
    const unitCost = rec.outputYieldQty > 0 ? batchCost / rec.outputYieldQty : 0;
    rec.calculatedBatchCost = Number(batchCost.toFixed(2));
    rec.calculatedUnitCost = Number(unitCost.toFixed(2));
    rec.updatedAt = nowIso;
    const finished = db.products.find((p) => p.id === rec.finishedProductId && !p.deletedAt);
    if (finished) {
      finished.costPrice = Number(unitCost.toFixed(2));
      finished.updatedAt = nowIso;
    }
  }
}

export function computeSaleTotals(params: {
  subtotal: number;
  discountType?: DiscountType;
  discountValue?: number;
  legacyDiscount?: number;
  taxRate?: number;
}): {
  discountType: DiscountType;
  discountValue: number;
  discountAmount: number;
  netSubtotal: number;
  tax: number;
  totalAmount: number;
} {
  const subtotal = Number(params.subtotal.toFixed(2));
  const discountType: DiscountType =
    params.discountType === 'PERCENTAGE' || params.discountType === 'FIXED'
      ? params.discountType
      : 'FIXED';
  const rawVal =
    params.discountValue !== undefined && params.discountValue !== null
      ? Number(params.discountValue)
      : Number(params.legacyDiscount || 0);

  if (!Number.isFinite(rawVal) || rawVal < 0) {
    throw new Error('Discount value cannot be negative');
  }

  let discountAmount = 0;
  if (discountType === 'PERCENTAGE') {
    if (rawVal > 100) {
      throw new Error('Percentage discount cannot exceed 100%');
    }
    discountAmount = Number((subtotal * (rawVal / 100)).toFixed(2));
  } else {
    if (rawVal > subtotal) {
      throw new Error(
        `Fixed discount (${rawVal.toLocaleString()} ETB) cannot exceed order subtotal (${subtotal.toLocaleString()} ETB)`
      );
    }
    discountAmount = Number(rawVal.toFixed(2));
  }

  const netSubtotal = Math.max(0, Number((subtotal - discountAmount).toFixed(2)));
  const tax = Number((netSubtotal * (params.taxRate ?? 0.15)).toFixed(2));
  const totalAmount = Number((netSubtotal + tax).toFixed(2));

  return {
    discountType,
    discountValue: Number(rawVal.toFixed(2)),
    discountAmount,
    netSubtotal,
    tax,
    totalAmount,
  };
}

export function createPurchaseRecord(params: {
  grnNumber: string;
  supplierName: string;
  branchId: string;
  items: PurchaseItem[];
  notes: string;
  purchaseDate?: string;
  asDraft?: boolean;
  purchaseRequestId?: string;
  purchaseRequestOrderedBy?: string;
  attachmentName?: string;
  attachmentDataUrl?: string;
  actorId: string;
  actorName: string;
}): Purchase {
  const db = getDb();
  const normalizedItems = params.items.map(normalizeAndValidatePurchaseItem);
  const safeAttachmentUrl = validateAttachmentDataUrl(params.attachmentDataUrl);
  const totalAmount = normalizedItems.reduce(
    (sum, item) => sum + Number(item.quantity) * Number(item.unitCost),
    0
  );

  const linkedPr = params.purchaseRequestId
    ? (db.purchaseRequests || []).find(
        (r) => r.id === params.purchaseRequestId && !r.deletedAt
      )
    : undefined;
  if (params.purchaseRequestId && !linkedPr) {
    throw new Error('Linked Purchase Request was not found');
  }
  if (linkedPr && linkedPr.status !== 'ACCEPTED') {
    throw new Error(
      `Purchase Request ${linkedPr.requestCode} must be ACCEPTED before recording a purchase (current status: ${linkedPr.status})`
    );
  }

  const nowIso = new Date().toISOString();
  const purchase: Purchase = {
    id: uid('pur'),
    grnNumber: params.grnNumber,
    supplierName: params.supplierName,
    branchId: params.branchId,
    items: normalizedItems,
    totalAmount: Number(totalAmount.toFixed(2)),
    status: params.asDraft ? 'DRAFT' : 'PENDING_VERIFICATION',
    purchaseDate: params.purchaseDate || nowIso,
    purchaseRequestId: linkedPr?.id,
    purchaseRequestCode: linkedPr?.requestCode,
    purchaseRequestOrderedBy: linkedPr?.requestedByName || params.purchaseRequestOrderedBy,
    notes: params.notes,
    attachmentName: params.attachmentName,
    attachmentDataUrl: safeAttachmentUrl,
    createdBy: params.actorName,
    createdAt: nowIso,
    deletedAt: null,
  };

  if (linkedPr) {
    linkedPr.status = 'PURCHASED';
    linkedPr.linkedPurchaseId = purchase.id;
    linkedPr.linkedGrnNumber = purchase.grnNumber;
    linkedPr.purchasedById = params.actorId;
    linkedPr.purchasedByName = params.actorName;
    linkedPr.purchasedAt = nowIso;
  }

  // Controlled workflow: Purchase intake does NOT register raw materials into Warehouse Stock
  // until Inventory Officer verifies & confirms physical receipt in Stock Receive Queue.
  db.purchases.unshift(purchase);
  persist();
  return purchase;
}

export function submitDraftPurchase(purchaseId: string): Purchase {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === purchaseId && !p.deletedAt);
  if (!pur) throw new Error('Purchase record not found');
  if (pur.status !== 'DRAFT' && pur.status !== 'REJECTED') {
    throw new Error(`Cannot submit purchase in ${pur.status} status`);
  }
  pur.status = 'PENDING_VERIFICATION';
  pur.rejectedBy = undefined;
  pur.rejectedById = undefined;
  pur.rejectedAt = undefined;
  pur.rejectionReason = undefined;
  persist();
  return pur;
}

export function verifyPurchaseRecord(params: {
  purchaseId: string;
  actorId: string;
  actorName: string;
}): Purchase {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === params.purchaseId && !p.deletedAt);
  if (!pur) throw new Error('Purchase record not found');
  if (pur.status !== 'PENDING_VERIFICATION') {
    throw new Error(`Only Pending Verification purchases can be verified (current: ${pur.status})`);
  }
  pur.status = 'VERIFIED';
  pur.verifiedById = params.actorId;
  pur.verifiedBy = params.actorName;
  pur.verifiedAt = new Date().toISOString();
  persist();
  return pur;
}

export function rejectPurchaseRecord(params: {
  purchaseId: string;
  reason: string;
  actorId: string;
  actorName: string;
}): Purchase {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === params.purchaseId && !p.deletedAt);
  if (!pur) throw new Error('Purchase record not found');
  if (pur.status !== 'PENDING_VERIFICATION' && pur.status !== 'VERIFIED') {
    throw new Error(`Cannot reject purchase in ${pur.status} status`);
  }
  const cleanReason = String(params.reason || '').trim();
  if (!cleanReason) {
    throw new Error('Rejection reason is required');
  }
  pur.status = 'REJECTED';
  pur.rejectedById = params.actorId;
  pur.rejectedBy = params.actorName;
  pur.rejectedAt = new Date().toISOString();
  pur.rejectionReason = cleanReason;
  persist();
  return pur;
}

export interface PurchaseReceiptAcceptanceInput {
  index?: number;
  productId?: string;
  materialName?: string;
  accepted?: boolean;
  receiveQty?: number;
}

export function confirmPurchaseReceipt(params: {
  purchaseId: string;
  acceptedItems?: PurchaseReceiptAcceptanceInput[];
  actorId: string;
  actorName: string;
}): Purchase {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === params.purchaseId && !p.deletedAt);
  if (!pur) throw new Error('Purchase record not found');
  if (pur.status === 'RECEIVED') {
    throw new Error('This purchase receipt has already been fully received into inventory');
  }
  if (pur.status === 'REJECTED' || pur.status === 'DRAFT') {
    throw new Error(`Cannot confirm stock receipt from ${pur.status} status`);
  }

  const nowIso = new Date().toISOString();
  const touchedIngredientIds = new Set<string>();
  const hasExplicitSelection =
    Array.isArray(params.acceptedItems) && params.acceptedItems.length > 0;
  let receivedLinesCount = 0;

  for (let idx = 0; idx < pur.items.length; idx++) {
    const item = pur.items[idx];
    const orderedQty = Number(item.quantity || 0);
    const prevReceived = Number(item.receivedQuantity ?? 0);
    const remainingQty = Math.max(0, Number((orderedQty - prevReceived).toFixed(4)));
    if (remainingQty <= 0) continue;

    let acceptNow = 0;
    if (!hasExplicitSelection) {
      acceptNow = remainingQty;
    } else {
      const match =
        params.acceptedItems!.find((c) => c.index === idx) ||
        params.acceptedItems!.find(
          (c) =>
            (c.productId && item.productId && c.productId === item.productId) ||
            (c.materialName &&
              item.materialName &&
              c.materialName.trim().toLowerCase() === item.materialName.trim().toLowerCase())
        );
      if (match && match.accepted !== false) {
        const rawQty =
          match.receiveQty !== undefined && match.receiveQty !== null
            ? Number(match.receiveQty)
            : remainingQty;
        if (!Number.isFinite(rawQty) || rawQty < 0) {
          throw new Error(
            `Invalid accepted quantity for "${item.materialName || item.productId || 'material'}"`
          );
        }
        if (rawQty > remainingQty + 0.0001) {
          throw new Error(
            `Accepted quantity (${rawQty}) for "${
              item.materialName || item.productId || 'material'
            }" exceeds remaining unreceived quantity (${remainingQty})`
          );
        }
        acceptNow = Number(Math.min(remainingQty, rawQty).toFixed(4));
      }
    }

    if (acceptNow <= 0) continue;

    receivedLinesCount += 1;
    const product = resolveOrCreateProductForPurchaseItem(item, nowIso);
    touchedIngredientIds.add(product.id);
    adjustProductStock({
      product,
      branchId: pur.branchId,
      delta: acceptNow,
      type: 'PURCHASE_RECEIVE',
      reason:
        acceptNow < orderedQty
          ? `Partially received (${acceptNow}/${orderedQty}) purchase from ${pur.supplierName}`
          : `Verified & received purchase from ${pur.supplierName}`,
      reference: pur.grnNumber,
      batchNumber: item.batchNumber,
      actorId: params.actorId,
      actorName: params.actorName,
    });
    if (item.batchNumber || item.expiryDate) {
      db.batches.unshift({
        id: uid('batch'),
        productId: product.id,
        branchId: pur.branchId,
        batchNumber: item.batchNumber || `BCH-${Date.now().toString().slice(-6)}`,
        quantity: acceptNow,
        unitCost: item.unitCost,
        receivedAt: nowIso,
        expiryDate: item.expiryDate || null,
        deletedAt: null,
      });
    }
    item.receivedQuantity = Number((prevReceived + acceptNow).toFixed(4));
  }

  if (receivedLinesCount === 0) {
    throw new Error('Select at least one material line with a positive quantity to receive into stock');
  }

  syncRecipesUsingIngredients(touchedIngredientIds, nowIso);
  evaluateExpiryAndOverstockAlerts();

  if (!pur.verifiedBy) {
    pur.verifiedById = params.actorId;
    pur.verifiedBy = params.actorName;
    pur.verifiedAt = nowIso;
  }
  const allCompleted = pur.items.every(
    (it) => Number(it.receivedQuantity ?? 0) + 0.0001 >= Number(it.quantity || 0)
  );
  pur.status = allCompleted ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
  pur.confirmedById = params.actorId;
  pur.confirmedBy = params.actorName;
  pur.confirmedAt = nowIso;
  persist();
  return pur;
}

export function processPurchaseReceipt(params: {
  grnNumber: string;
  supplierName: string;
  branchId: string;
  items: PurchaseItem[];
  notes: string;
  purchaseDate?: string;
  asDraft?: boolean;
  attachmentName?: string;
  attachmentDataUrl?: string;
  actorId: string;
  actorName: string;
}) {
  return createPurchaseRecord(params);
}

export function updatePurchaseReceipt(params: {
  purchaseId: string;
  supplierName: string;
  branchId: string;
  items: PurchaseItem[];
  notes: string;
  purchaseDate?: string;
  attachmentName?: string;
  attachmentDataUrl?: string;
  actorId: string;
  actorName: string;
}) {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === params.purchaseId && !p.deletedAt);
  if (!pur) throw new Error('Purchase record not found');

  const safeAttachmentUrl =
    params.attachmentDataUrl !== undefined
      ? validateAttachmentDataUrl(params.attachmentDataUrl)
      : undefined;
  const normalizedItems = params.items.map(normalizeAndValidatePurchaseItem);

  const prev = {
    supplierName: pur.supplierName,
    branchId: pur.branchId,
    totalAmount: pur.totalAmount,
    notes: pur.notes,
    itemsCount: pur.items.length,
    status: pur.status,
  };

  let totalAmount = 0;
  const nowIso = new Date().toISOString();
  const touchedIngredientIds = new Set<string>();

  if (pur.status === 'RECEIVED' || pur.status === 'PARTIALLY_RECEIVED') {
    const wasFullyReceived = pur.status === 'RECEIVED';
    for (const oldItem of pur.items) {
      const prevRecQty = wasFullyReceived
        ? Number(oldItem.receivedQuantity ?? oldItem.quantity)
        : Number(oldItem.receivedQuantity ?? 0);
      if (prevRecQty <= 0) continue;
      const product = db.products.find((p) => p.id === oldItem.productId && !p.deletedAt);
      if (!product) continue;
      adjustProductStock({
        product,
        branchId: pur.branchId,
        delta: -prevRecQty,
        type: 'ADJUSTMENT',
        reason: `Reversal for purchase edit (${pur.grnNumber})`,
        reference: pur.grnNumber,
        batchNumber: oldItem.batchNumber,
        actorId: params.actorId,
        actorName: params.actorName,
      });
      if (oldItem.batchNumber) {
        const existingBatch = db.batches.find(
          (b) =>
            !b.deletedAt &&
            b.productId === oldItem.productId &&
            b.branchId === pur.branchId &&
            b.batchNumber === oldItem.batchNumber
        );
        if (existingBatch) {
          existingBatch.quantity = Math.max(
            0,
            Number((existingBatch.quantity - prevRecQty).toFixed(4))
          );
        }
      }
    }

    if (wasFullyReceived) {
      for (const item of normalizedItems) {
        const product = resolveOrCreateProductForPurchaseItem(item, nowIso);
        touchedIngredientIds.add(product.id);
        totalAmount += item.quantity * item.unitCost;
        item.receivedQuantity = item.quantity;
        adjustProductStock({
          product,
          branchId: params.branchId,
          delta: item.quantity,
          type: 'PURCHASE_RECEIVE',
          reason: `Edited purchase from ${params.supplierName} (${pur.grnNumber})`,
          reference: pur.grnNumber,
          batchNumber: item.batchNumber,
          actorId: params.actorId,
          actorName: params.actorName,
        });
        if (item.batchNumber || item.expiryDate) {
          const existingBatch = item.batchNumber
            ? db.batches.find(
                (b) =>
                  !b.deletedAt &&
                  b.productId === product.id &&
                  b.branchId === params.branchId &&
                  b.batchNumber === item.batchNumber
              )
            : undefined;
          if (existingBatch) {
            existingBatch.quantity = Number((existingBatch.quantity + item.quantity).toFixed(4));
            existingBatch.unitCost = item.unitCost;
            if (item.expiryDate !== undefined) {
              existingBatch.expiryDate = item.expiryDate || null;
            }
          } else {
            db.batches.unshift({
              id: uid('batch'),
              productId: product.id,
              branchId: params.branchId,
              batchNumber: item.batchNumber || `BCH-${Date.now().toString().slice(-6)}`,
              quantity: item.quantity,
              unitCost: item.unitCost,
              receivedAt: nowIso,
              expiryDate: item.expiryDate || null,
              deletedAt: null,
            });
          }
        }
      }
    } else {
      // Previously PARTIALLY_RECEIVED: return to PENDING_VERIFICATION with 0 received so Inventory verifies updated quantities
      for (const item of normalizedItems) {
        totalAmount += Number(item.quantity) * Number(item.unitCost);
        item.receivedQuantity = 0;
      }
      pur.status = 'PENDING_VERIFICATION';
      pur.verifiedBy = undefined;
      pur.verifiedById = undefined;
      pur.verifiedAt = undefined;
      pur.confirmedBy = undefined;
      pur.confirmedById = undefined;
      pur.confirmedAt = undefined;
    }
    syncRecipesUsingIngredients(touchedIngredientIds, nowIso);
  } else {
    for (const item of normalizedItems) {
      totalAmount += Number(item.quantity) * Number(item.unitCost);
    }
    // If a verified or rejected purchase is edited by Purchase Officer, return it to Pending Verification
    if (pur.status === 'VERIFIED' || pur.status === 'REJECTED') {
      pur.status = 'PENDING_VERIFICATION';
      pur.verifiedBy = undefined;
      pur.verifiedById = undefined;
      pur.verifiedAt = undefined;
      pur.rejectedBy = undefined;
      pur.rejectedById = undefined;
      pur.rejectedAt = undefined;
      pur.rejectionReason = undefined;
    }
  }

  pur.supplierName = params.supplierName;
  pur.branchId = params.branchId;
  pur.items = normalizedItems;
  pur.totalAmount = Number(totalAmount.toFixed(2));
  pur.notes = params.notes;
  if (params.purchaseDate) {
    pur.purchaseDate = params.purchaseDate;
  }
  if (params.attachmentName !== undefined) {
    pur.attachmentName = params.attachmentName || undefined;
  }
  if (params.attachmentDataUrl !== undefined) {
    pur.attachmentDataUrl = safeAttachmentUrl;
  }

  persist();
  return {purchase: pur, prev};
}

export function softDeletePurchaseRecord(params: {
  purchaseId: string;
  actorId: string;
  actorName: string;
}): Purchase {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === params.purchaseId && !p.deletedAt);
  if (!pur) throw new Error('Purchase record not found');

  if (pur.status === 'RECEIVED' || pur.status === 'PARTIALLY_RECEIVED') {
    const wasFullyReceived = pur.status === 'RECEIVED';
    for (const oldItem of pur.items) {
      const prevRecQty = wasFullyReceived
        ? Number(oldItem.receivedQuantity ?? oldItem.quantity)
        : Number(oldItem.receivedQuantity ?? 0);
      if (prevRecQty <= 0) continue;
      const product = db.products.find((p) => p.id === oldItem.productId && !p.deletedAt);
      if (!product) continue;
      adjustProductStock({
        product,
        branchId: pur.branchId,
        delta: -prevRecQty,
        type: 'ADJUSTMENT',
        reason: `Reversed stock from archived purchase (${pur.grnNumber})`,
        reference: pur.grnNumber,
        batchNumber: oldItem.batchNumber,
        actorId: params.actorId,
        actorName: params.actorName,
      });
      if (oldItem.batchNumber) {
        const existingBatch = db.batches.find(
          (b) =>
            !b.deletedAt &&
            b.productId === oldItem.productId &&
            b.branchId === pur.branchId &&
            b.batchNumber === oldItem.batchNumber
        );
        if (existingBatch) {
          existingBatch.quantity = Math.max(
            0,
            Number((existingBatch.quantity - prevRecQty).toFixed(4))
          );
        }
      }
    }
  }

  pur.deletedAt = new Date().toISOString();
  persist();
  return pur;
}

function reverseSaleDeductions(params: {
  sale: Sale;
  reasonPrefix: string;
  actorId: string;
  actorName: string;
}) {
  const db = getDb();
  const {sale} = params;
  for (const oldItem of sale.items) {
    if (oldItem.recipeUsed && oldItem.recipeDeductions?.length) {
      for (const ded of oldItem.recipeDeductions) {
        if (ded.allocationId && ded.allocationDeductedQty && ded.allocationDeductedQty > 0) {
          const alloc = db.allocations.find((a) => a.id === ded.allocationId);
          if (alloc) {
            alloc.usedQty = Math.max(
              0,
              Number((alloc.usedQty - ded.allocationDeductedQty).toFixed(4))
            );
            alloc.usageHistory = alloc.usageHistory.filter((u) => u.saleId !== sale.id);
            recomputeAllocationVariance(alloc);
          }
        }
        const warehouseQty =
          ded.warehouseDeductedQty !== undefined
            ? ded.warehouseDeductedQty
            : ded.allocationId
            ? 0
            : ded.deductedQty;
        if (warehouseQty > 0) {
          const ingProd = db.products.find((p) => p.id === ded.ingredientId && !p.deletedAt);
          if (ingProd) {
            adjustProductStock({
              product: ingProd,
              branchId: sale.branchId,
              delta: warehouseQty,
              type: 'ADJUSTMENT',
              reason: `${params.reasonPrefix} ${sale.invoiceNumber}`,
              reference: sale.invoiceNumber,
              actorId: params.actorId,
              actorName: params.actorName,
            });
          }
        }
      }
    } else {
      const prod = db.products.find((p) => p.id === oldItem.productId && !p.deletedAt);
      const restoreQty = oldItem.importOverride
        ? Math.max(0, Number((oldItem.quantity - (oldItem.importOverrideQty || 0)).toFixed(4)))
        : oldItem.quantity;
      if (prod && restoreQty > 0) {
        adjustProductStock({
          product: prod,
          branchId: sale.branchId,
          delta: restoreQty,
          type: 'ADJUSTMENT',
          reason: `${params.reasonPrefix} ${sale.invoiceNumber}`,
          reference: sale.invoiceNumber,
          actorId: params.actorId,
          actorName: params.actorName,
        });
      }
    }
  }
}

export function processSaleTransaction(params: {
  invoiceNumber: string;
  customerName: string;
  branchId: string;
  paymentMethod: 'CASH' | 'TELEBIRR' | 'BANK_TRANSFER' | 'CARD';
  items: Array<{productId: string; quantity: number; unitPrice: number}>;
  discountType?: DiscountType;
  discountValue?: number;
  discount?: number;
  taxRate?: number;
  manualOverride?: boolean;
  salesPersonId?: string;
  actorId: string;
  actorName: string;
}) {
  const db = getDb();
  const sellerId = params.salesPersonId || params.actorId;
  const saleId = uid('sale');
  const nowIso = new Date().toISOString();

  let previewSubtotal = 0;
  const totalQtyByProd = new Map<string, number>();
  for (const line of params.items) {
    previewSubtotal += Number(line.quantity) * Number(line.unitPrice);
    const product = db.products.find((p) => p.id === line.productId && !p.deletedAt);
    if (!product) throw new Error(`Product ${line.productId} not found`);
    const recipe = findActiveRecipeForBranch(product.id, params.branchId);
    if (!recipe && !product.allowDirectSale) {
      throw new Error(
        `"${product.name}" cannot be sold until it is configured by an active recipe for this branch (or marked as a Direct Sale product).`
      );
    }
    if (!recipe && product.allowDirectSale && !params.manualOverride) {
      const availableBranch = Number((product.branchStocks[params.branchId] ?? 0).toFixed(4));
      if (availableBranch <= 0) {
        throw new Error(
          `"${product.name}" is a direct-sale product with 0 branch stock. Inventory Officer must receive stock into this branch before selling.`
        );
      }
    }
    totalQtyByProd.set(
      product.id,
      Number(((totalQtyByProd.get(product.id) || 0) + Number(line.quantity)).toFixed(4))
    );
  }

  if (!params.manualOverride) {
    for (const [prodId, totalQty] of totalQtyByProd.entries()) {
      const product = db.products.find((p) => p.id === prodId && !p.deletedAt);
      if (!product) continue;
      const availableBranch = Number((product.branchStocks[params.branchId] ?? 0).toFixed(4));
      if (availableBranch + 0.0001 < totalQty) {
        const recipe = findActiveRecipeForBranch(product.id, params.branchId);
        throw new Error(
          recipe
            ? `Insufficient prepared stock for ${product.name}: requested ${totalQty} ${product.unit}, available in Products ${availableBranch} ${product.unit}. Prepare more via Recipes -> Produce first.`
            : `Insufficient stock for ${product.name}: requested ${totalQty} ${product.unit}, available in branch stock ${availableBranch} ${product.unit}. Receive stock via Inventory first.`
        );
      }
    }
  }

  // Validate discount before mutating any inventory balances
  const totals = computeSaleTotals({
    subtotal: previewSubtotal,
    discountType: params.discountType,
    discountValue: params.discountValue,
    legacyDiscount: params.discount,
    taxRate: params.taxRate,
  });

  let subtotal = 0;
  let totalCogs = 0;
  const processedItems: SaleItem[] = [];

  for (const line of params.items) {
    const product = db.products.find((p) => p.id === line.productId && !p.deletedAt)!;
    const recipe = findActiveRecipeForBranch(product.id, params.branchId);

    const lineRevenue = line.quantity * line.unitPrice;
    subtotal += lineRevenue;

    let computedUnitCost = 0;
    if (recipe) {
      for (const ing of recipe.ingredients) {
        const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
        if (!ingProd) continue;
        computedUnitCost += (ing.quantity / recipe.outputYieldQty) * ingProd.costPrice;
      }
    }

    adjustProductStock({
      product,
      branchId: params.branchId,
      delta: -line.quantity,
      type: 'SALE_OUT',
      reason: params.manualOverride
        ? `Sale (Manual Override) to ${params.customerName}`
        : recipe
        ? `Sale of recipe-prepared product to ${params.customerName}`
        : `Direct POS sale of stocked product to ${params.customerName}`,
      reference: params.invoiceNumber,
      actorId: params.actorId,
      actorName: params.actorName,
    });

    const unitCost = recipe
      ? Number(computedUnitCost.toFixed(2)) || product.costPrice
      : product.costPrice;
    totalCogs += unitCost * line.quantity;
    processedItems.push({
      productId: product.id,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      unitCost,
      recipeUsed: Boolean(recipe),
      recipeDeductions: [],
    });
  }

  const sale: Sale = {
    id: saleId,
    invoiceNumber: params.invoiceNumber,
    customerName: params.customerName || 'Walk-in Guest',
    branchId: params.branchId,
    paymentMethod: params.paymentMethod,
    items: processedItems,
    subtotal: Number(subtotal.toFixed(2)),
    discountType: totals.discountType,
    discountValue: totals.discountValue,
    discountAmount: totals.discountAmount,
    discount: totals.discountAmount,
    tax: totals.tax,
    totalAmount: totals.totalAmount,
    totalCogs: Number(totalCogs.toFixed(2)),
    manualOverride: Boolean(params.manualOverride),
    salesPersonId: sellerId,
    createdBy: params.actorName,
    createdAt: nowIso,
    deletedAt: null,
  };
  db.sales.unshift(sale);
  persist();
  return sale;
}

export function updateSaleTransaction(params: {
  saleId: string;
  customerName: string;
  branchId: string;
  paymentMethod: 'CASH' | 'TELEBIRR' | 'BANK_TRANSFER' | 'CARD';
  items: Array<{productId: string; quantity: number; unitPrice: number}>;
  discountType?: DiscountType;
  discountValue?: number;
  discount?: number;
  taxRate?: number;
  manualOverride?: boolean;
  salesPersonId?: string;
  actorId: string;
  actorName: string;
}) {
  const db = getDb();
  const sale = db.sales.find((s) => s.id === params.saleId && !s.deletedAt);
  if (!sale) throw new Error('Sale order not found');

  const sellerId = params.salesPersonId || sale.salesPersonId || params.actorId;
  const prev = {
    customerName: sale.customerName,
    branchId: sale.branchId,
    paymentMethod: sale.paymentMethod,
    discountType: sale.discountType || 'FIXED',
    discountValue: sale.discountValue ?? sale.discount,
    discount: sale.discount,
    totalAmount: sale.totalAmount,
    manualOverride: sale.manualOverride,
    itemsCount: sale.items.length,
  };

  const restoredWarehouseByProduct = new Map<string, number>();
  const restoredAllocById = new Map<string, number>();
  for (const oldItem of sale.items) {
    if (oldItem.recipeUsed && oldItem.recipeDeductions?.length) {
      for (const ded of oldItem.recipeDeductions) {
        if (ded.allocationId && ded.allocationDeductedQty && ded.allocationDeductedQty > 0) {
          restoredAllocById.set(
            ded.allocationId,
            (restoredAllocById.get(ded.allocationId) || 0) + ded.allocationDeductedQty
          );
        }
        const wQty =
          ded.warehouseDeductedQty !== undefined
            ? ded.warehouseDeductedQty
            : ded.allocationId
            ? 0
            : ded.deductedQty;
        if (wQty > 0) {
          restoredWarehouseByProduct.set(
            ded.ingredientId,
            (restoredWarehouseByProduct.get(ded.ingredientId) || 0) + wQty
          );
        }
      }
    } else {
      const restoreQty = oldItem.importOverride
        ? Math.max(0, Number((oldItem.quantity - (oldItem.importOverrideQty || 0)).toFixed(4)))
        : oldItem.quantity;
      restoredWarehouseByProduct.set(
        oldItem.productId,
        (restoredWarehouseByProduct.get(oldItem.productId) || 0) + restoreQty
      );
    }
  }

  const existingProdIds = new Set(sale.items.map((i) => i.productId));
  let previewSubtotal = 0;
  const totalQtyByProd = new Map<string, number>();
  for (const line of params.items) {
    previewSubtotal += Number(line.quantity) * Number(line.unitPrice);
    const product = db.products.find((p) => p.id === line.productId && !p.deletedAt);
    if (!product) throw new Error(`Product ${line.productId} not found`);
    const recipe = findActiveRecipeForBranch(product.id, params.branchId);
    if (!recipe && !product.allowDirectSale && !existingProdIds.has(product.id)) {
      throw new Error(
        `"${product.name}" cannot be sold until it is configured by an active recipe for this branch (or marked as a Direct Sale product).`
      );
    }
    totalQtyByProd.set(
      product.id,
      Number(((totalQtyByProd.get(product.id) || 0) + Number(line.quantity)).toFixed(4))
    );
  }

  if (!params.manualOverride) {
    for (const [prodId, totalQty] of totalQtyByProd.entries()) {
      const product = db.products.find((p) => p.id === prodId && !p.deletedAt);
      if (!product) continue;
      const branchRestored =
        sale.branchId === params.branchId ? restoredWarehouseByProduct.get(product.id) || 0 : 0;
      const effectiveAvailable = (product.branchStocks[params.branchId] ?? 0) + branchRestored;
      if (effectiveAvailable + 0.0001 < totalQty) {
        const recipe = findActiveRecipeForBranch(product.id, params.branchId);
        throw new Error(
          recipe
            ? `Insufficient prepared stock for ${product.name}: requested ${totalQty} ${product.unit}, available in Products ${Number(
                effectiveAvailable.toFixed(3)
              )}. Prepare more via Recipes -> Produce first.`
            : `Insufficient stock for ${product.name}: requested ${totalQty} ${product.unit}, available in branch stock ${Number(
                effectiveAvailable.toFixed(3)
              )}.`
        );
      }
    }
  }

  const totals = computeSaleTotals({
    subtotal: previewSubtotal,
    discountType: params.discountType,
    discountValue: params.discountValue,
    legacyDiscount: params.discount,
    taxRate: params.taxRate,
  });

  reverseSaleDeductions({
    sale,
    reasonPrefix: 'Reversal for edited sale',
    actorId: params.actorId,
    actorName: params.actorName,
  });

  let subtotal = 0;
  let totalCogs = 0;
  const processedItems: SaleItem[] = [];

  for (const line of params.items) {
    const product = db.products.find((p) => p.id === line.productId && !p.deletedAt)!;
    const recipe = findActiveRecipeForBranch(product.id, params.branchId);

    subtotal += line.quantity * line.unitPrice;

    let computedUnitCost = 0;
    if (recipe) {
      for (const ing of recipe.ingredients) {
        const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
        if (!ingProd) continue;
        computedUnitCost += (ing.quantity / recipe.outputYieldQty) * ingProd.costPrice;
      }
    }

    adjustProductStock({
      product,
      branchId: params.branchId,
      delta: -line.quantity,
      type: 'SALE_OUT',
      reason: params.manualOverride
        ? `Edited sale (Manual Override) to ${params.customerName}`
        : `Edited sale to ${params.customerName}`,
      reference: sale.invoiceNumber,
      actorId: params.actorId,
      actorName: params.actorName,
    });

    const unitCost = Number(computedUnitCost.toFixed(2)) || product.costPrice;
    totalCogs += unitCost * line.quantity;
    processedItems.push({
      productId: product.id,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      unitCost,
      recipeUsed: Boolean(recipe),
      recipeDeductions: [],
    });
  }

  sale.customerName = params.customerName || 'Walk-in Guest';
  sale.branchId = params.branchId;
  sale.paymentMethod = params.paymentMethod;
  sale.items = processedItems;
  sale.subtotal = Number(subtotal.toFixed(2));
  sale.discountType = totals.discountType;
  sale.discountValue = totals.discountValue;
  sale.discountAmount = totals.discountAmount;
  sale.discount = totals.discountAmount;
  sale.tax = totals.tax;
  sale.totalAmount = totals.totalAmount;
  sale.totalCogs = Number(totalCogs.toFixed(2));
  sale.manualOverride = Boolean(params.manualOverride);
  sale.salesPersonId = sellerId;

  persist();
  return {sale, prev};
}

export function softDeleteSaleTransaction(params: {
  saleId: string;
  actorId: string;
  actorName: string;
}): Sale {
  const db = getDb();
  const sale = db.sales.find((s) => s.id === params.saleId && !s.deletedAt);
  if (!sale) throw new Error('Sale not found');
  reverseSaleDeductions({
    sale,
    reasonPrefix: 'Restored stock from archived sale',
    actorId: params.actorId,
    actorName: params.actorName,
  });
  sale.deletedAt = new Date().toISOString();
  persist();
  return sale;
}

export function processSaleReturn(params: {
  saleId: string;
  items: Array<{productId: string; quantity: number}>;
  reason?: string;
  actorId: string;
  actorName: string;
}): {sale: Sale; returnRecord: SaleReturnRecord} {
  const db = getDb();
  const sale = db.sales.find((s) => s.id === params.saleId && !s.deletedAt);
  if (!sale) throw new Error('Sale record not found');
  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new Error('At least one return item and quantity is required');
  }

  const returnCode = `RET-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
  const nowIso = new Date().toISOString();
  const cleanReason = String(params.reason || 'Customer product return').trim();

  // Compute remaining net subtotal & discount ratio before applying returns
  const prevNetSubtotal = Math.max(
    0,
    sale.subtotal - (sale.discountAmount ?? sale.discount ?? 0)
  );
  const effectiveDiscountRatio =
    sale.subtotal > 0
      ? Math.min(1, (sale.discountAmount ?? sale.discount ?? 0) / sale.subtotal)
      : 0;
  const effectiveTaxRate = prevNetSubtotal > 0 ? sale.tax / prevNetSubtotal : 0.15;

  const pendingReturnAdjustments: Array<{
    saleItem: SaleItem;
    product: Product;
    qty: number;
    lineGross: number;
    lineDisc: number;
    lineTax: number;
    lineRefund: number;
    lineCogs: number;
  }> = [];

  // Pre-validate all return lines before mutating stock
  const requestedByProduct = new Map<string, number>();
  for (const line of params.items) {
    const qty = Number(line.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    requestedByProduct.set(
      line.productId,
      Number(((requestedByProduct.get(line.productId) || 0) + qty).toFixed(4))
    );
  }
  if (requestedByProduct.size === 0) {
    throw new Error('Please enter a positive return quantity for at least one product');
  }

  for (const [productId, reqQty] of requestedByProduct.entries()) {
    const matchingLines = sale.items.filter((i) => i.productId === productId);
    if (matchingLines.length === 0) {
      throw new Error(`Product ${productId} was not part of invoice ${sale.invoiceNumber}`);
    }
    const nonRecipeLines = matchingLines.filter((i) => !i.recipeUsed);
    if (nonRecipeLines.length === 0) {
      const prodName =
        db.products.find((p) => p.id === productId)?.name || productId;
      throw new Error(
        `"${prodName}" is a recipe-prepared item and cannot be returned via non-recipe bar/direct return.`
      );
    }
    const product = db.products.find((p) => p.id === productId && !p.deletedAt);
    if (!product) {
      throw new Error(`Product ${productId} no longer exists`);
    }

    const totalReturnable = Number(
      nonRecipeLines
        .reduce((s, it) => s + Math.max(0, it.quantity - (it.returnedQty || 0)), 0)
        .toFixed(4)
    );
    if (reqQty > totalReturnable + 0.0001) {
      throw new Error(
        `Cannot return ${reqQty} ${product.unit} of "${product.name}": only ${totalReturnable} ${product.unit} remaining returnable.`
      );
    }

    let leftToAllocate = reqQty;
    for (const saleItem of nonRecipeLines) {
      if (leftToAllocate <= 0) break;
      const lineAvail = Math.max(0, Number((saleItem.quantity - (saleItem.returnedQty || 0)).toFixed(4)));
      if (lineAvail <= 0) continue;
      const take = Math.min(lineAvail, leftToAllocate);
      const lineGross = Number((take * saleItem.unitPrice).toFixed(2));
      const lineDisc = Number((lineGross * effectiveDiscountRatio).toFixed(2));
      const lineNet = Math.max(0, Number((lineGross - lineDisc).toFixed(2)));
      const lineTax = Number((lineNet * effectiveTaxRate).toFixed(2));
      const lineRefund = Number((lineNet + lineTax).toFixed(2));
      const lineCogs = Number((take * saleItem.unitCost).toFixed(2));

      pendingReturnAdjustments.push({
        saleItem,
        product,
        qty: take,
        lineGross,
        lineDisc,
        lineTax,
        lineRefund,
        lineCogs,
      });
      leftToAllocate = Number((leftToAllocate - take).toFixed(4));
    }
  }

  let totalRefundGross = 0;
  let totalRefundDisc = 0;
  let totalRefundTax = 0;
  let totalRefundAmount = 0;
  let totalRefundCogs = 0;
  const recordItems: SaleReturnItem[] = [];

  for (const adj of pendingReturnAdjustments) {
    adj.saleItem.returnedQty = Number(((adj.saleItem.returnedQty || 0) + adj.qty).toFixed(4));
    adjustProductStock({
      product: adj.product,
      branchId: sale.branchId,
      delta: adj.qty,
      type: 'SALE_RETURN',
      reason: `Sale Return (${sale.invoiceNumber}): ${cleanReason}`,
      reference: returnCode,
      actorId: params.actorId,
      actorName: params.actorName,
    });
    totalRefundGross += adj.lineGross;
    totalRefundDisc += adj.lineDisc;
    totalRefundTax += adj.lineTax;
    totalRefundAmount += adj.lineRefund;
    totalRefundCogs += adj.lineCogs;
    recordItems.push({
      productId: adj.product.id,
      productName: adj.product.name,
      quantity: adj.qty,
      unitPrice: adj.saleItem.unitPrice,
      unitCost: adj.saleItem.unitCost,
      refundAmount: adj.lineRefund,
    });
  }

  const returnRecord: SaleReturnRecord = {
    id: uid('ret'),
    returnCode,
    items: recordItems,
    refundSubtotal: Number(Math.max(0, totalRefundGross - totalRefundDisc).toFixed(2)),
    refundTax: Number(totalRefundTax.toFixed(2)),
    refundAmount: Number(totalRefundAmount.toFixed(2)),
    refundCogs: Number(totalRefundCogs.toFixed(2)),
    reason: cleanReason,
    returnedById: params.actorId,
    returnedByName: params.actorName,
    returnedAt: nowIso,
  };

  sale.subtotal = Math.max(0, Number((sale.subtotal - totalRefundGross).toFixed(2)));
  sale.discountAmount = Math.max(
    0,
    Number(((sale.discountAmount ?? sale.discount ?? 0) - totalRefundDisc).toFixed(2))
  );
  sale.discount = sale.discountAmount;
  sale.tax = Math.max(0, Number((sale.tax - totalRefundTax).toFixed(2)));
  sale.totalAmount = Math.max(0, Number((sale.totalAmount - totalRefundAmount).toFixed(2)));
  sale.totalCogs = Math.max(0, Number((sale.totalCogs - totalRefundCogs).toFixed(2)));
  sale.returnedAmount = Number(((sale.returnedAmount || 0) + totalRefundAmount).toFixed(2));
  if (!Array.isArray(sale.returns)) sale.returns = [];
  sale.returns.unshift(returnRecord);

  persist();
  return {sale, returnRecord};
}

export interface PosImportRowInput {
  productId?: string;
  sku?: string;
  productName?: string;
  externalItemName?: string;
  category?: string;
  quantity: number;
  unitPrice: number;
  totalBeforeTax?: number;
  adds?: number;
  discount?: number;
  discountType?: DiscountType;
  discountValue?: number;
  tax?: number;
  grandTotal?: number;
  customerName?: string;
  paymentMethod?: 'CASH' | 'TELEBIRR' | 'BANK_TRANSFER' | 'CARD';
  invoiceNumber?: string;
  saveAlias?: boolean;
}

export interface PosImportResultSummary {
  importedInvoices: number;
  importedLines: number;
  skippedCount: number;
  overrideLinesCount: number;
  aliasesAdded: number;
  sales: Sale[];
  skippedRows: Array<{name: string; reason: string}>;
}

function findProductForPosImportRow(
  products: Product[],
  row: PosImportRowInput
): Product | undefined {
  if (row.productId) {
    const byId = products.find((p) => p.id === row.productId && !p.deletedAt);
    if (byId) return byId;
  }
  const skuClean = String(row.sku || '').trim().toLowerCase();
  const extClean = String(row.externalItemName || row.productName || '')
    .trim()
    .toLowerCase();

  if (skuClean) {
    const bySkuOrBarcode = products.find(
      (p) =>
        !p.deletedAt &&
        (p.sku.toLowerCase() === skuClean || p.barcode.toLowerCase() === skuClean)
    );
    if (bySkuOrBarcode) return bySkuOrBarcode;
  }
  if (extClean) {
    const byAlias = products.find(
      (p) =>
        !p.deletedAt &&
        Array.isArray(p.externalAliases) &&
        p.externalAliases.some((a) => a.trim().toLowerCase() === extClean)
    );
    if (byAlias) return byAlias;

    const byName = products.find(
      (p) => !p.deletedAt && p.name.trim().toLowerCase() === extClean
    );
    if (byName) return byName;
  }
  return undefined;
}

export function processPosImportTransactions(params: {
  rows: PosImportRowInput[];
  branchId: string;
  paymentMethod?: 'CASH' | 'TELEBIRR' | 'BANK_TRANSFER' | 'CARD';
  customerName?: string;
  importSource?: string;
  reportDate?: string;
  groupingMode?: 'PER_CATEGORY' | 'SINGLE_INVOICE' | 'PER_ROW';
  saveAliases?: boolean;
  actorId: string;
  actorName: string;
}): PosImportResultSummary {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const importSource = String(params.importSource || 'PEDSPOS CR V1.0.0').trim();
  const groupingMode = params.groupingMode || 'PER_CATEGORY';
  const defaultPayment = params.paymentMethod || 'CASH';
  const saveAliases = params.saveAliases !== false;

  const matchedEntries: Array<{
    row: PosImportRowInput;
    product: Product;
    categoryLabel: string;
    externalName: string;
  }> = [];
  const skippedRows: Array<{name: string; reason: string}> = [];
  let aliasesAdded = 0;

  for (const row of params.rows) {
    const qty = Number(row.quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      skippedRows.push({
        name: String(row.externalItemName || row.productName || row.sku || 'Unknown'),
        reason: 'Quantity must be greater than 0',
      });
      continue;
    }
    const product = findProductForPosImportRow(db.products, row);
    if (!product) {
      skippedRows.push({
        name: String(row.externalItemName || row.productName || row.sku || 'Unknown'),
        reason: 'Unmapped product (not matched in Product Catalog)',
      });
      continue;
    }

    const externalName = String(row.externalItemName || row.productName || product.name).trim();
    if (
      saveAliases &&
      row.saveAlias !== false &&
      externalName &&
      externalName.toLowerCase() !== product.name.trim().toLowerCase()
    ) {
      const existingAliases = Array.isArray(product.externalAliases)
        ? product.externalAliases
        : [];
      const alreadyHas = existingAliases.some(
        (a) => a.trim().toLowerCase() === externalName.toLowerCase()
      );
      if (!alreadyHas) {
        product.externalAliases = [...existingAliases, externalName];
        product.updatedAt = nowIso;
        aliasesAdded += 1;
      }
    }

    const catName =
      String(row.category || '').trim() ||
      db.categories.find((c) => c.id === product.categoryId)?.name ||
      'POS Import';

    matchedEntries.push({
      row,
      product,
      categoryLabel: catName,
      externalName,
    });
  }

  if (matchedEntries.length === 0) {
    throw new Error(
      skippedRows.length > 0
        ? `No valid mapped rows to import (${skippedRows[0].name}: ${skippedRows[0].reason})`
        : 'No valid POS rows to import'
    );
  }

  // Group entries: default is 1 Invoice per Category ('PER_CATEGORY')
  const groups = new Map<string, typeof matchedEntries>();
  for (let i = 0; i < matchedEntries.length; i++) {
    const entry = matchedEntries[i];
    const key =
      groupingMode === 'SINGLE_INVOICE'
        ? 'ALL_CATEGORIES'
        : groupingMode === 'PER_ROW'
        ? `ROW_${i}`
        : entry.categoryLabel;
    const list = groups.get(key) || [];
    list.push(entry);
    groups.set(key, list);
  }

  const createdSales: Sale[] = [];
  let totalImportedLines = 0;
  let totalOverrideLines = 0;
  const dateStamp = nowIso.slice(2, 10).replace(/-/g, '');
  let groupSeq = 0;

  for (const [groupKey, entries] of groups.entries()) {
    groupSeq += 1;
    const categoryLabel =
      groupingMode === 'SINGLE_INVOICE'
        ? Array.from(new Set(entries.map((e) => e.categoryLabel))).join(', ')
        : entries[0].categoryLabel;

    const explicitInvoice =
      entries.length === 1 && entries[0].row.invoiceNumber
        ? String(entries[0].row.invoiceNumber).trim()
        : '';
    const slug = categoryLabel
      .replace(/[^a-zA-Z0-9]+/g, '')
      .slice(0, 6)
      .toUpperCase() || 'CAT';
    const baseInvoice =
      explicitInvoice ||
      `POS-${dateStamp}-${slug}-${Date.now().toString().slice(-4)}${groupSeq}`;
    const invoiceNumber = db.sales.some((s) => s.invoiceNumber === baseInvoice)
      ? `${baseInvoice}-${Math.floor(10 + Math.random() * 89)}`
      : baseInvoice;

    let groupSubtotal = 0;
    let groupDiscount = 0;
    let groupTax = 0;
    let groupGrandTotal = 0;
    let groupCogs = 0;
    let groupOverrideCount = 0;
    const processedItems: SaleItem[] = [];

    for (const entry of entries) {
      const {row, product, externalName} = entry;
      const qty = Number(Number(row.quantity).toFixed(4));
      const unitPrice = Number(
        (row.unitPrice !== undefined && Number.isFinite(Number(row.unitPrice))
          ? Number(row.unitPrice)
          : product.sellingPrice || 0
        ).toFixed(4)
      );
      const lineBeforeTax =
        row.totalBeforeTax !== undefined && Number(row.totalBeforeTax) > 0
          ? Number(row.totalBeforeTax)
          : Number((qty * unitPrice).toFixed(2));
      const lineAdds = Number(row.adds || 0);
      const lineSubtotalWithAdds = Number((lineBeforeTax + lineAdds).toFixed(2));
      const lineDiscount =
        row.discount !== undefined
          ? Number(row.discount)
          : row.discountType === 'PERCENTAGE' && row.discountValue
          ? Number((lineSubtotalWithAdds * (Number(row.discountValue) / 100)).toFixed(2))
          : Number(row.discountValue || 0);
      const lineNet = Math.max(0, Number((lineSubtotalWithAdds - lineDiscount).toFixed(2)));
      const lineTax =
        row.tax !== undefined && Number.isFinite(Number(row.tax))
          ? Number(Number(row.tax).toFixed(2))
          : Number((lineNet * 0.15).toFixed(2));
      const lineGrand =
        row.grandTotal !== undefined && Number(row.grandTotal) > 0
          ? Number(Number(row.grandTotal).toFixed(2))
          : Number((lineNet + lineTax).toFixed(2));

      // Deduct EXISTING branch Product stock ONLY (never Raw Material / Available Raw Material).
      // Apply safe POS import override when branch Product stock == 0 or < qty, and label clearly.
      const currentBranchStock = Math.max(
        0,
        Number((product.branchStocks?.[params.branchId] ?? 0).toFixed(4))
      );
      const deductQty = Number(Math.min(currentBranchStock, qty).toFixed(4));
      const overrideQty = Number(Math.max(0, qty - deductQty).toFixed(4));
      const isOverride = overrideQty > 0.0001;

      if (deductQty > 0) {
        adjustProductStock({
          product,
          branchId: params.branchId,
          delta: -deductQty,
          type: 'SALE_OUT',
          reason: isOverride
            ? `POS Import (${importSource} · ${categoryLabel}): deducted ${deductQty} ${product.unit} + Safe Import Override (${overrideQty} ${product.unit})`
            : `POS Import (${importSource} · ${categoryLabel})`,
          reference: invoiceNumber,
          actorId: params.actorId,
          actorName: params.actorName,
        });
      } else {
        evaluateProductAlerts(product, params.branchId);
      }

      if (isOverride) {
        groupOverrideCount += 1;
        totalOverrideLines += 1;
      }

      const recipe = findActiveRecipeForBranch(product.id, params.branchId);
      let computedUnitCost = 0;
      if (recipe) {
        for (const ing of recipe.ingredients) {
          const ingProd = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
          if (!ingProd) continue;
          computedUnitCost += (ing.quantity / recipe.outputYieldQty) * ingProd.costPrice;
        }
      }
      const unitCost =
        (recipe ? Number(computedUnitCost.toFixed(2)) : 0) || Number(product.costPrice || 0);

      groupSubtotal += lineSubtotalWithAdds;
      groupDiscount += lineDiscount;
      groupTax += lineTax;
      groupGrandTotal += lineGrand;
      groupCogs += unitCost * qty;
      totalImportedLines += 1;

      processedItems.push({
        productId: product.id,
        quantity: qty,
        unitPrice: Number(unitPrice.toFixed(2)),
        unitCost,
        externalItemName: externalName,
        importOverride: isOverride,
        importOverrideQty: overrideQty,
        recipeUsed: false,
        recipeDeductions: [],
      });
    }

    const baseCustomer =
      (entries.length === 1 && entries[0].row.customerName) ||
      params.customerName ||
      importSource;
    const customerLabel =
      groupingMode === 'PER_CATEGORY'
        ? `${baseCustomer} — ${categoryLabel}`
        : baseCustomer;

    const sale: Sale = {
      id: uid('sale'),
      invoiceNumber,
      customerName: customerLabel,
      branchId: params.branchId,
      paymentMethod: entries[0]?.row.paymentMethod || defaultPayment,
      items: processedItems,
      subtotal: Number(groupSubtotal.toFixed(2)),
      discountType: 'FIXED',
      discountValue: Number(groupDiscount.toFixed(2)),
      discountAmount: Number(groupDiscount.toFixed(2)),
      discount: Number(groupDiscount.toFixed(2)),
      tax: Number(groupTax.toFixed(2)),
      totalAmount: Number(groupGrandTotal.toFixed(2)),
      totalCogs: Number(groupCogs.toFixed(2)),
      manualOverride: groupOverrideCount > 0,
      importSource,
      importCategory: categoryLabel,
      importReportDate: params.reportDate || undefined,
      importOverrideCount: groupOverrideCount,
      importNotes:
        groupOverrideCount > 0
          ? `Imported from ${importSource} (${categoryLabel}). Safe POS Import Override applied on ${groupOverrideCount} line(s) with 0/insufficient branch Product stock (Raw Materials untouched).`
          : `Imported from ${importSource} (${categoryLabel}). All quantities deducted from branch Product stock (Raw Materials untouched).`,
      salesPersonId: params.actorId,
      createdBy: params.actorName,
      createdAt: nowIso,
      deletedAt: null,
    };

    db.sales.unshift(sale);
    createdSales.push(sale);
  }

  evaluateExpiryAndOverstockAlerts();
  persist();

  return {
    importedInvoices: createdSales.length,
    importedLines: totalImportedLines,
    skippedCount: skippedRows.length,
    overrideLinesCount: totalOverrideLines,
    aliasesAdded,
    sales: createdSales,
    skippedRows,
  };
}
