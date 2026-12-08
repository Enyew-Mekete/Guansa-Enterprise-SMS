import {Router} from 'express';
import {addAuditLog, getDb} from '../db/store.ts';
import {
  type AuthedRequest,
  assertBranchAccess,
  parseClientMeta,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import {
  confirmPurchaseReceipt,
  createPurchaseRecord,
  processPosImportTransactions,
  processSaleReturn,
  processSaleTransaction,
  rejectPurchaseRecord,
  softDeletePurchaseRecord,
  softDeleteSaleTransaction,
  submitDraftPurchase,
  updatePurchaseReceipt,
  updateSaleTransaction,
  verifyPurchaseRecord,
} from '../services/transactionService.ts';

export const transactionsRouter = Router();

// ==================== PURCHASES (CONTROLLED WORKFLOW) ====================

transactionsRouter.post('/purchases', requireAuth, requirePermission('purchases', 'create'), (req: AuthedRequest, res) => {
  const {
    supplierName,
    branchId,
    items,
    notes,
    purchaseDate,
    asDraft,
    grnNumber,
    purchaseRequestId,
    purchaseRequestOrderedBy,
    attachmentName,
    attachmentDataUrl,
  } = req.body;
  if (!supplierName || !branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({error: 'Supplier, branch, and at least one item are required'});
    return;
  }
  if (!assertBranchAccess(req, res, String(branchId))) return;
  try {
    const grn = grnNumber || `GRN-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
    const purchase = createPurchaseRecord({
      grnNumber: grn,
      supplierName: String(supplierName).trim(),
      branchId: String(branchId),
      items,
      notes: String(notes || ''),
      purchaseDate: purchaseDate ? String(purchaseDate) : undefined,
      asDraft: Boolean(asDraft),
      purchaseRequestId: purchaseRequestId ? String(purchaseRequestId) : undefined,
      purchaseRequestOrderedBy: purchaseRequestOrderedBy ? String(purchaseRequestOrderedBy) : undefined,
      attachmentName,
      attachmentDataUrl,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    const branchName = getDb().branches.find((b) => b.id === purchase.branchId)?.name || purchase.branchId;
    const matSummary = purchase.items
      .map((it) => `${it.materialName || it.productId} (${it.quantity} ${it.unit || ''} @ ${it.unitCost} ETB)`)
      .join(', ');
    addAuditLog({
      eventName: purchase.status === 'DRAFT' ? 'Purchase Saved as Draft' : 'Purchase Submitted for Verification',
      description: `${purchase.status === 'DRAFT' ? 'Saved draft purchase' : 'Submitted purchase'} ${purchase.grnNumber} from "${purchase.supplierName}" (${branchName}, ${purchase.totalAmount.toLocaleString()} ETB): ${matSummary}${purchase.purchaseRequestCode ? ` [Ref: ${purchase.purchaseRequestCode}${purchase.purchaseRequestOrderedBy ? ` by ${purchase.purchaseRequestOrderedBy}` : ''}]` : ''}. Status: ${purchase.status} — awaiting Inventory verification before stock update.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: purchase.status === 'DRAFT' ? 'Purchase Drafted' : 'Purchase Pending Verification',
      impactedEntity: purchase.grnNumber,
      module: 'Purchases',
      ...parseClientMeta(req),
    });
    res.status(201).json(purchase);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

transactionsRouter.put('/purchases/:id', requireAuth, requirePermission('purchases', 'update'), (req: AuthedRequest, res) => {
  const {supplierName, branchId, items, notes, purchaseDate, attachmentName, attachmentDataUrl} = req.body;
  if (!supplierName || !branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({error: 'Supplier, branch, and at least one item are required'});
    return;
  }
  try {
    const db = getDb();
    const existingPur = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
    if (!existingPur) {
      res.status(404).json({error: 'Purchase record not found'});
      return;
    }
    if (
      !assertBranchAccess(req, res, existingPur.branchId) ||
      !assertBranchAccess(req, res, String(branchId))
    ) {
      return;
    }
    const {purchase, prev} = updatePurchaseReceipt({
      purchaseId: req.params.id,
      supplierName: String(supplierName).trim(),
      branchId: String(branchId),
      items,
      notes: String(notes || ''),
      purchaseDate: purchaseDate ? String(purchaseDate) : undefined,
      attachmentName,
      attachmentDataUrl,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });

    const changes: string[] = [];
    if (prev.supplierName !== purchase.supplierName) {
      changes.push(`Supplier: "${prev.supplierName}" → "${purchase.supplierName}"`);
    }
    if (prev.branchId !== purchase.branchId) {
      const prevBr = db.branches.find((b) => b.id === prev.branchId)?.name || prev.branchId;
      const nextBr = db.branches.find((b) => b.id === purchase.branchId)?.name || purchase.branchId;
      changes.push(`Branch: "${prevBr}" → "${nextBr}"`);
    }
    if (prev.totalAmount !== purchase.totalAmount) {
      changes.push(`Total: ${prev.totalAmount.toLocaleString()} → ${purchase.totalAmount.toLocaleString()} ETB`);
    }
    if (prev.itemsCount !== purchase.items.length) {
      changes.push(`Line items: ${prev.itemsCount} → ${purchase.items.length} rows`);
    }
    if (prev.status !== purchase.status) {
      changes.push(`Status: ${prev.status} → ${purchase.status}`);
    }
    if (prev.notes !== purchase.notes) {
      changes.push(`Notes updated`);
    }

    addAuditLog({
      eventName: 'Purchase Updated',
      description:
        changes.length > 0
          ? `Updated purchase ${purchase.grnNumber}: ${changes.join('; ')}.`
          : `Saved purchase ${purchase.grnNumber} with no field changes.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Purchase Updated',
      impactedEntity: purchase.grnNumber,
      module: 'Purchases',
      ...parseClientMeta(req),
    });
    res.json(purchase);
  } catch (err: any) {
    const status = err.message === 'Purchase record not found' ? 404 : 400;
    res.status(status).json({error: err.message});
  }
});

transactionsRouter.put('/purchases/:id/submit', requireAuth, requirePermission('purchases', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!existing) {
    res.status(404).json({error: 'Purchase record not found'});
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId)) return;
  try {
    const prevStatus = existing.status;
    const purchase = submitDraftPurchase(req.params.id);
    addAuditLog({
      eventName: 'Purchase Submitted for Verification',
      description: `Submitted purchase ${purchase.grnNumber} (${prevStatus} → PENDING_VERIFICATION) to Inventory Stock Receive Queue.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Purchase Submitted',
      impactedEntity: purchase.grnNumber,
      module: 'Purchases',
      ...parseClientMeta(req),
    });
    res.json(purchase);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

transactionsRouter.put('/purchases/:id/verify', requireAuth, requirePermission('inventory', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!existing) {
    res.status(404).json({error: 'Purchase record not found'});
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId)) return;
  try {
    const prevStatus = existing.status;
    const purchase = verifyPurchaseRecord({
      purchaseId: req.params.id,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    addAuditLog({
      eventName: 'Purchase Receipt Verified',
      description: `Inventory Officer ${req.authUser!.fullName} verified physical delivery details for ${purchase.grnNumber} (${prevStatus} → VERIFIED). Stock remains unposted until final receipt confirmation.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Purchase Verified',
      impactedEntity: purchase.grnNumber,
      module: 'Inventory',
      ...parseClientMeta(req),
    });
    res.json(purchase);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

transactionsRouter.put('/purchases/:id/reject', requireAuth, requirePermission('inventory', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!existing) {
    res.status(404).json({error: 'Purchase record not found'});
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId)) return;
  try {
    const prevStatus = existing.status;
    const purchase = rejectPurchaseRecord({
      purchaseId: req.params.id,
      reason: String(req.body?.rejectionReason || req.body?.reason || ''),
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    addAuditLog({
      eventName: 'Purchase Receipt Rejected',
      description: `Rejected purchase receipt ${purchase.grnNumber} (${prevStatus} → REJECTED). Reason: "${purchase.rejectionReason}". Inventory stock was not modified.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Purchase Rejected',
      impactedEntity: purchase.grnNumber,
      module: 'Inventory',
      ...parseClientMeta(req),
    });
    res.json(purchase);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

transactionsRouter.put('/purchases/:id/confirm-receipt', requireAuth, requirePermission('inventory', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const existing = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!existing) {
    res.status(404).json({error: 'Purchase record not found'});
    return;
  }
  if (!assertBranchAccess(req, res, existing.branchId)) return;
  try {
    const prevStatus = existing.status;
    const prevReceivedByIdx = existing.items.map((it) => Number(it.receivedQuantity ?? 0));
    const acceptedItems = Array.isArray(req.body?.acceptedItems)
      ? req.body.acceptedItems
      : undefined;
    const purchase = confirmPurchaseReceipt({
      purchaseId: req.params.id,
      acceptedItems,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    const branchName = db.branches.find((b) => b.id === purchase.branchId)?.name || purchase.branchId;
    const receivedSummary = purchase.items
      .map((it, idx) => {
        const delta = Number(
          (Number(it.receivedQuantity ?? it.quantity) - (prevReceivedByIdx[idx] ?? 0)).toFixed(4)
        );
        return delta > 0
          ? `${it.materialName || it.productId} (+${delta}/${it.quantity} ${it.unit || ''})`
          : null;
      })
      .filter(Boolean)
      .join(', ');
    const eventLabel =
      purchase.status === 'PARTIALLY_RECEIVED'
        ? 'Partial Stock Receipt Confirmed'
        : 'Stock Receipt Confirmed';
    addAuditLog({
      eventName: eventLabel,
      description: `Confirmed ${
        purchase.status === 'PARTIALLY_RECEIVED' ? 'partial ' : ''
      }stock receipt for ${purchase.grnNumber} (${prevStatus} → ${
        purchase.status
      }) into "${branchName}" (${receivedSummary}; GRN Total: ${purchase.totalAmount.toLocaleString()} ETB). Raw material catalog, branch stock levels, batches & linked recipe costs updated.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: eventLabel,
      impactedEntity: purchase.grnNumber,
      module: 'Inventory',
      ...parseClientMeta(req),
    });
    res.json(purchase);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

transactionsRouter.delete('/purchases/:id', requireAuth, requirePermission('purchases', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const pur = db.purchases.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!pur) {
    res.status(404).json({error: 'Purchase record not found'});
    return;
  }
  if (!assertBranchAccess(req, res, pur.branchId)) return;
  try {
    const deleted = softDeletePurchaseRecord({
      purchaseId: req.params.id,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    addAuditLog({
      eventName: 'Purchase Deleted',
      description: `Archived purchase record ${deleted.grnNumber} (${deleted.supplierName}, Status: ${deleted.status})${deleted.status === 'RECEIVED' ? ' and reversed received stock balances' : ''}.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Purchase Archived',
      impactedEntity: deleted.grnNumber,
      module: 'Purchases',
      ...parseClientMeta(req),
    });
    res.json({success: true});
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

// ==================== SALES ====================

transactionsRouter.post('/sales', requireAuth, requirePermission('sales', 'create'), (req: AuthedRequest, res) => {
  const {
    customerName,
    branchId,
    paymentMethod,
    items,
    discountType,
    discountValue,
    discount,
    manualOverride,
    salesPersonId,
  } = req.body;
  if (!branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({error: 'Branch and at least one sale item are required'});
    return;
  }
  if (!assertBranchAccess(req, res, String(branchId))) return;
  if (manualOverride && !req.authPermissions?.special.manualRecipeOverride) {
    res.status(403).json({error: 'Your role does not permit manual recipe override'});
    return;
  }
  const canAttributeOthers = Boolean(
    req.authPermissions?.special?.viewAllStockAllocations ||
      req.authPermissions?.modules.requisitions?.update ||
      req.authPermissions?.modules.sales?.update
  );
  const resolvedSellerId =
    salesPersonId && canAttributeOthers ? String(salesPersonId) : req.authUser!.id;
  try {
    const invoice = `INV-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;
    const sale = processSaleTransaction({
      invoiceNumber: invoice,
      customerName: String(customerName || 'Walk-in Guest').trim(),
      branchId: String(branchId),
      paymentMethod: paymentMethod || 'CASH',
      items,
      discountType,
      discountValue: discountValue !== undefined ? Number(discountValue) : undefined,
      discount: discount !== undefined ? Number(discount) : undefined,
      manualOverride: Boolean(manualOverride),
      salesPersonId: resolvedSellerId,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    const recipeSummary = sale.items
      .filter((i) => i.recipeUsed && i.recipeDeductions?.length)
      .flatMap((i) => i.recipeDeductions!.map((d) => `${d.deductedQty} ${d.unit} ${d.ingredientName}`))
      .join(', ');
    const discountNote =
      sale.discount > 0
        ? ` | Discount (${sale.discountType === 'PERCENTAGE' ? `${sale.discountValue}%` : 'Fixed'}): -${sale.discount.toLocaleString()} ETB`
        : '';
    addAuditLog({
      eventName: 'Sale Recorded',
      description: `Completed ${sale.invoiceNumber} for "${sale.customerName}" (${sale.totalAmount.toLocaleString()} ETB, ${sale.paymentMethod}${discountNote})${recipeSummary ? `; auto-consumed: ${recipeSummary}` : ''}.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Sale Completed',
      impactedEntity: sale.invoiceNumber,
      module: 'Sales',
      ...parseClientMeta(req),
    });
    res.status(201).json(sale);
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

transactionsRouter.put('/sales/:id', requireAuth, requirePermission('sales', 'update'), (req: AuthedRequest, res) => {
  const {
    customerName,
    branchId,
    paymentMethod,
    items,
    discountType,
    discountValue,
    discount,
    manualOverride,
  } = req.body;
  if (!branchId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({error: 'Branch and at least one sale item are required'});
    return;
  }
  const db = getDb();
  const existing = db.sales.find((s) => s.id === req.params.id && !s.deletedAt);
  if (!existing) {
    res.status(404).json({error: 'Sale record not found'});
    return;
  }
  if (
    !assertBranchAccess(req, res, existing.branchId) ||
    !assertBranchAccess(req, res, String(branchId))
  ) {
    return;
  }
  if (
    Boolean(manualOverride) !== existing.manualOverride &&
    Boolean(manualOverride) &&
    !req.authPermissions?.special.manualRecipeOverride
  ) {
    res.status(403).json({error: 'Your role does not permit manual recipe override'});
    return;
  }
  const canAttributeOthers = Boolean(
    req.authPermissions?.special?.viewAllStockAllocations ||
      req.authPermissions?.modules.requisitions?.update ||
      req.authPermissions?.modules.sales?.update
  );
  const nextSellerId =
    req.body.salesPersonId && canAttributeOthers
      ? String(req.body.salesPersonId)
      : existing.salesPersonId;
  try {
    const {sale, prev} = updateSaleTransaction({
      saleId: req.params.id,
      customerName: String(customerName || 'Walk-in Guest').trim(),
      branchId: String(branchId),
      paymentMethod: paymentMethod || 'CASH',
      items,
      discountType,
      discountValue: discountValue !== undefined ? Number(discountValue) : undefined,
      discount: discount !== undefined ? Number(discount) : undefined,
      manualOverride: Boolean(manualOverride),
      salesPersonId: nextSellerId,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });

    const changes: string[] = [];
    if (prev.customerName !== sale.customerName) {
      changes.push(`Customer: "${prev.customerName}" → "${sale.customerName}"`);
    }
    if (prev.branchId !== sale.branchId) {
      const prevBr = db.branches.find((b) => b.id === prev.branchId)?.name || prev.branchId;
      const nextBr = db.branches.find((b) => b.id === sale.branchId)?.name || sale.branchId;
      changes.push(`Branch: "${prevBr}" → "${nextBr}"`);
    }
    if (prev.paymentMethod !== sale.paymentMethod) {
      changes.push(`Payment: ${prev.paymentMethod} → ${sale.paymentMethod}`);
    }
    if (prev.discount !== sale.discount || prev.discountType !== (sale.discountType || 'FIXED')) {
      changes.push(
        `Discount: ${prev.discount} ETB (${prev.discountType}) → ${sale.discount} ETB (${sale.discountType})`
      );
    }
    if (prev.totalAmount !== sale.totalAmount) {
      changes.push(`Total: ${prev.totalAmount.toLocaleString()} → ${sale.totalAmount.toLocaleString()} ETB`);
    }
    if (prev.manualOverride !== sale.manualOverride) {
      changes.push(`Manual Override: ${prev.manualOverride ? 'Yes' : 'No'} → ${sale.manualOverride ? 'Yes' : 'No'}`);
    }
    if (prev.itemsCount !== sale.items.length) {
      changes.push(`Line items: ${prev.itemsCount} → ${sale.items.length} items`);
    }

    addAuditLog({
      eventName: 'Sale Updated',
      description:
        changes.length > 0
          ? `Updated sale ${sale.invoiceNumber}: ${changes.join('; ')}.`
          : `Saved sale ${sale.invoiceNumber} with no field changes.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Sale Updated',
      impactedEntity: sale.invoiceNumber,
      module: 'Sales',
      ...parseClientMeta(req),
    });
    res.json(sale);
  } catch (err: any) {
    const status = err.message === 'Sale record not found' ? 404 : 400;
    res.status(status).json({error: err.message});
  }
});

transactionsRouter.post('/sales/import', requireAuth, requirePermission('sales', 'create'), (req: AuthedRequest, res) => {
  const {
    rows,
    branchId,
    paymentMethod,
    customerName,
    importSource,
    reportDate,
    groupingMode,
    saveAliases,
  } = req.body as {
    rows: Array<Record<string, any>>;
    branchId?: string;
    paymentMethod?: 'CASH' | 'TELEBIRR' | 'BANK_TRANSFER' | 'CARD';
    customerName?: string;
    importSource?: string;
    reportDate?: string;
    groupingMode?: 'PER_CATEGORY' | 'SINGLE_INVOICE' | 'PER_ROW';
    saveAliases?: boolean;
  };
  if (!Array.isArray(rows) || rows.length === 0) {
    res.status(400).json({error: 'No sales rows found to import'});
    return;
  }
  const db = getDb();
  const targetBranch =
    branchId ||
    req.authUser!.branchId ||
    db.branches.find((b) => !b.deletedAt)?.id ||
    'branch-piassa';
  if (!assertBranchAccess(req, res, targetBranch)) return;

  try {
    const result = processPosImportTransactions({
      rows: rows.map((r) => ({
        productId: r.productId ? String(r.productId) : undefined,
        sku: r.sku ? String(r.sku) : undefined,
        productName: r.productName ? String(r.productName) : undefined,
        externalItemName: r.externalItemName
          ? String(r.externalItemName)
          : r.description
          ? String(r.description)
          : undefined,
        category: r.category ? String(r.category) : undefined,
        quantity: Number(r.quantity || 0),
        unitPrice: Number(r.unitPrice || 0),
        totalBeforeTax:
          r.totalBeforeTax !== undefined ? Number(r.totalBeforeTax) : undefined,
        adds: r.adds !== undefined ? Number(r.adds) : undefined,
        discount: r.discount !== undefined ? Number(r.discount) : undefined,
        discountType: r.discountType === 'PERCENTAGE' ? 'PERCENTAGE' : 'FIXED',
        discountValue:
          r.discountValue !== undefined ? Number(r.discountValue) : undefined,
        tax: r.tax !== undefined ? Number(r.tax) : undefined,
        grandTotal: r.grandTotal !== undefined ? Number(r.grandTotal) : undefined,
        customerName: r.customerName ? String(r.customerName) : undefined,
        paymentMethod: r.paymentMethod,
        invoiceNumber: r.invoiceNumber ? String(r.invoiceNumber) : undefined,
        saveAlias: r.saveAlias !== undefined ? Boolean(r.saveAlias) : undefined,
      })),
      branchId: targetBranch,
      paymentMethod,
      customerName,
      importSource,
      reportDate,
      groupingMode: groupingMode || 'PER_CATEGORY',
      saveAliases,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });

    const branchName =
      db.branches.find((b) => b.id === targetBranch)?.name || targetBranch;
    const totalImportedValue = result.sales.reduce((s, inv) => s + inv.totalAmount, 0);
    addAuditLog({
      eventName: 'POS Sales Imported',
      description: `Imported ${result.importedInvoices} invoice(s) (${result.importedLines} item lines, ${Number(totalImportedValue.toFixed(2)).toLocaleString()} ETB) from "${importSource || 'PEDSPOS CR V1.0.0'}"${reportDate ? ` [${reportDate}]` : ''} into "${branchName}"${result.overrideLinesCount > 0 ? ` — Safe POS Import Override on ${result.overrideLinesCount} zero/low-stock line(s)` : ''}${result.aliasesAdded > 0 ? ` — ${result.aliasesAdded} POS product alias(es) synced` : ''}.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'POS Sales Imported',
      impactedEntity: `${result.importedInvoices} Invoices (${result.importedLines} Lines)`,
      module: 'Sales',
      ...parseClientMeta(req),
    });

    res.json({
      imported: result.importedInvoices,
      ...result,
    });
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

transactionsRouter.delete('/sales/:id', requireAuth, requirePermission('sales', 'delete'), (req: AuthedRequest, res) => {
  const existingSale = getDb().sales.find((s) => s.id === req.params.id && !s.deletedAt);
  if (!existingSale) {
    res.status(404).json({error: 'Sale not found'});
    return;
  }
  if (!assertBranchAccess(req, res, existingSale.branchId)) return;
  try {
    const sale = softDeleteSaleTransaction({
      saleId: req.params.id,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    addAuditLog({
      eventName: 'Sale Deleted',
      description: `Archived sale invoice ${sale.invoiceNumber} (${sale.customerName}) and restored stock/allocation balances.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Sale Archived',
      impactedEntity: sale.invoiceNumber,
      module: 'Sales',
      ...parseClientMeta(req),
    });
    res.json({success: true});
  } catch (err: any) {
    const status = err.message === 'Sale not found' ? 404 : 400;
    res.status(status).json({error: err.message});
  }
});

transactionsRouter.post('/sales/:id/return', requireAuth, (req: AuthedRequest, res) => {
  const perms = req.authPermissions!;
  if (!perms.modules.sales?.create && !perms.modules.sales?.update) {
    res.status(403).json({error: 'Permission denied: sales privilege required to process returns'});
    return;
  }
  const existingSale = getDb().sales.find((s) => s.id === req.params.id && !s.deletedAt);
  if (!existingSale) {
    res.status(404).json({error: 'Sale not found'});
    return;
  }
  if (!assertBranchAccess(req, res, existingSale.branchId)) return;

  const {items, reason} = req.body as {
    items?: Array<{productId: string; quantity: number}>;
    reason?: string;
  };
  try {
    const {sale, returnRecord} = processSaleReturn({
      saleId: req.params.id,
      items: items || [],
      reason,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    const returnedSummary = returnRecord.items
      .map((it) => `${it.quantity} × ${it.productName || it.productId}`)
      .join(', ');
    addAuditLog({
      eventName: 'Sale Items Returned',
      description: `Processed Sale Return ${returnRecord.returnCode} for ${sale.invoiceNumber} (${returnedSummary}; Refund: ${returnRecord.refundAmount.toLocaleString()} ETB). Reason: ${returnRecord.reason}`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Sale Return Processed',
      impactedEntity: sale.invoiceNumber,
      module: 'Sales',
      ...parseClientMeta(req),
    });
    res.json({sale, returnRecord});
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});
