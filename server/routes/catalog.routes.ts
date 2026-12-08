import {Router} from 'express';
import type {Product} from '../../src/types/index.ts';
import {
  findDuplicateProductByBarcode,
  findDuplicateProductBySku,
  normalizeBarcode,
  normalizeSku,
  suggestNextUniqueBarcode,
  suggestNextUniqueSku,
} from '../../src/lib/productCodeUtils.ts';
import {addAuditLog, getDb, persist, uid} from '../db/store.ts';
import {
  type AuthedRequest,
  assertBranchAccess,
  parseClientMeta,
  requireAuth,
  requirePermission,
} from '../middleware/auth.ts';
import {evaluateProductAlerts} from '../services/inventoryService.ts';

export const catalogRouter = Router();

// ==================== CATEGORIES ====================

catalogRouter.post('/categories', requireAuth, requirePermission('categories', 'create'), (req: AuthedRequest, res) => {
  const {name, description, categoryType, parentId, status} = req.body;
  if (!name) {
    res.status(400).json({error: 'Category name is required'});
    return;
  }
  const resolvedType = categoryType === 'RAW_MATERIAL' ? 'RAW_MATERIAL' : 'PRODUCT';
  const db = getDb();
  const category = {
    id: uid('cat'),
    name: String(name).trim(),
    description: String(description || ''),
    categoryType: resolvedType as 'RAW_MATERIAL' | 'PRODUCT',
    parentId: parentId || null,
    status: (status || 'ACTIVE') as 'ACTIVE' | 'INACTIVE',
    createdAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.categories.unshift(category);
  addAuditLog({
    eventName: 'Category Created',
    description: `Created ${resolvedType === 'RAW_MATERIAL' ? 'Raw Material' : 'Product'} category "${category.name}" (Status: ${category.status}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Category Created',
    impactedEntity: category.name,
    module: 'Categories',
    ...parseClientMeta(req),
  });
  persist();
  res.status(201).json(category);
});

catalogRouter.put('/categories/:id', requireAuth, requirePermission('categories', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const cat = db.categories.find((c) => c.id === req.params.id && !c.deletedAt);
  if (!cat) {
    res.status(404).json({error: 'Category not found'});
    return;
  }
  const {name, description, categoryType, parentId, status} = req.body;
  const changes: string[] = [];
  if (name && String(name).trim() !== cat.name) {
    changes.push(`Name: "${cat.name}" → "${String(name).trim()}"`);
    cat.name = String(name).trim();
  }
  if (description !== undefined && String(description) !== cat.description) {
    changes.push(`Description updated`);
    cat.description = String(description);
  }
  if (categoryType === 'RAW_MATERIAL' || categoryType === 'PRODUCT') {
    if (categoryType !== cat.categoryType) {
      changes.push(`Type: ${cat.categoryType || 'PRODUCT'} → ${categoryType}`);
      cat.categoryType = categoryType;
    }
  }
  if (parentId !== undefined && (parentId || null) !== cat.parentId) {
    const prevParent = db.categories.find((c) => c.id === cat.parentId)?.name || 'Root';
    const nextParent = db.categories.find((c) => c.id === parentId)?.name || 'Root';
    changes.push(`Parent: "${prevParent}" → "${nextParent}"`);
    cat.parentId = parentId || null;
  }
  if (status && status !== cat.status) {
    changes.push(`Status: ${cat.status} → ${status}`);
    cat.status = status;
  }
  addAuditLog({
    eventName: 'Category Updated',
    description:
      changes.length > 0
        ? `Updated category "${cat.name}": ${changes.join('; ')}.`
        : `Saved category "${cat.name}" with no field changes.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Category Updated',
    impactedEntity: cat.name,
    module: 'Categories',
    ...parseClientMeta(req),
  });
  persist();
  res.json(cat);
});

catalogRouter.delete('/categories/:id', requireAuth, requirePermission('categories', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const cat = db.categories.find((c) => c.id === req.params.id && !c.deletedAt);
  if (!cat) {
    res.status(404).json({error: 'Category not found'});
    return;
  }
  cat.deletedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Category Deleted',
    description: `Archived category "${cat.name}".`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Category Archived',
    impactedEntity: cat.name,
    module: 'Categories',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});

// ==================== PRODUCTS ====================

catalogRouter.get('/products/next-codes', requireAuth, (req: AuthedRequest, res) => {
  const mods = req.authPermissions?.modules;
  if (!mods?.products?.view && !mods?.products?.create && !mods?.products?.update) {
    res.status(403).json({error: 'Permission denied'});
    return;
  }
  const db = getDb();
  res.json({
    sku: suggestNextUniqueSku(db.products),
    barcode: suggestNextUniqueBarcode(db.products),
  });
});

catalogRouter.post('/products', requireAuth, requirePermission('products', 'create'), (req: AuthedRequest, res) => {
  const body = req.body;
  const db = getDb();
  const sourceMaterial = body.sourceMaterialId
    ? db.products.find((p) => p.id === String(body.sourceMaterialId) && !p.deletedAt)
    : undefined;
  const trimmedName = String(body.name || sourceMaterial?.name || '').trim();
  const normalizedSku = normalizeSku(body.sku || suggestNextUniqueSku(db.products));
  if (!trimmedName || !normalizedSku || !body.categoryId) {
    res.status(400).json({error: 'Product name (from Available Raw Materials), SKU, and category are required'});
    return;
  }
  const dupSku = findDuplicateProductBySku(db.products, normalizedSku);
  if (dupSku) {
    res.status(409).json({
      error: `SKU "${normalizedSku}" is already in use by "${dupSku.name}" across branches`,
    });
    return;
  }

  const requestedBarcode = normalizeBarcode(body.barcode);
  if (requestedBarcode) {
    const dupBarcode = findDuplicateProductByBarcode(db.products, requestedBarcode);
    if (dupBarcode) {
      res.status(409).json({
        error: `Barcode "${requestedBarcode}" is already in use by "${dupBarcode.name}" (${dupBarcode.sku}) across branches`,
      });
      return;
    }
  }
  const assignedBarcode =
    requestedBarcode || suggestNextUniqueBarcode(db.products);

  const initialQty = Number(body.currentQty || 0);
  const targetBranch = body.branchId || req.authUser!.branchId || 'branch-bole';
  if (!assertBranchAccess(req, res, targetBranch)) return;
  const branchStocks: Record<string, number> = {[targetBranch]: initialQty};
  const resolvedCostPrice = sourceMaterial
    ? Number(sourceMaterial.costPrice || 0)
    : Number(body.costPrice || 0);
  const resolvedUnit = String(body.unit || sourceMaterial?.unit || 'Piece');

  const product: Product = {
    id: uid('prod'),
    name: trimmedName,
    sku: normalizedSku,
    barcode: assignedBarcode,
    categoryId: String(body.categoryId),
    unit: resolvedUnit,
    variant: String(body.variant || ''),
    costPrice: resolvedCostPrice,
    sellingPrice: Number(body.sellingPrice || 0),
    reorderLevel: Number(body.reorderLevel || 5),
    currentQty: initialQty,
    branchStocks,
    imageUrl: body.imageUrl || undefined,
    trackExpiry: Boolean(body.trackExpiry),
    isFinishedGood: body.isFinishedGood !== undefined ? Boolean(body.isFinishedGood) : true,
    allowDirectSale: body.allowDirectSale !== undefined ? Boolean(body.allowDirectSale) : true,
    externalAliases: Array.isArray(body.externalAliases)
      ? body.externalAliases.map((s: unknown) => String(s).trim()).filter(Boolean)
      : [],
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    deletedAt: null,
  };
  db.products.unshift(product);
  if (initialQty > 0) {
    db.movements.unshift({
      id: uid('mov'),
      productId: product.id,
      branchId: targetBranch,
      type: 'GRN_RECEIVE',
      reason: 'Opening stock balance',
      quantity: initialQty,
      balanceAfter: initialQty,
      reference: `INIT-${product.sku}`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      createdAt: new Date().toISOString(),
    });
  }
  evaluateProductAlerts(product, targetBranch);
  addAuditLog({
    eventName: 'Product Added',
    description: `Registered product "${product.name}" (SKU: ${product.sku}, Barcode: ${product.barcode}, Cost: ${product.costPrice} ETB, Selling: ${product.sellingPrice} ETB, Opening Qty: ${initialQty} ${product.unit}, Direct POS Sale: ${product.allowDirectSale ? 'Yes' : 'Recipe Required'}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Product Registered',
    impactedEntity: product.name,
    module: 'Products',
    ...parseClientMeta(req),
  });
  persist();
  res.status(201).json(product);
});

catalogRouter.post('/products/import', requireAuth, requirePermission('products', 'create'), (req: AuthedRequest, res) => {
  const {items, branchId} = req.body as {items: Array<Record<string, any>>; branchId?: string};
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({error: 'No products found to import'});
    return;
  }
  const db = getDb();
  const targetBranch = branchId || req.authUser!.branchId || 'branch-bole';
  if (!assertBranchAccess(req, res, targetBranch)) return;
  let imported = 0;
  let skippedDuplicates = 0;
  const usedSkus = new Set<string>();
  const usedBarcodes = new Set<string>();

  for (const row of items) {
    if (!row.name || !row.sku) continue;
    const sku = normalizeSku(row.sku);
    if (!sku || findDuplicateProductBySku(db.products, sku) || usedSkus.has(sku)) {
      skippedDuplicates++;
      continue;
    }

    const rawBarcode = normalizeBarcode(row.barcode);
    let barcode = rawBarcode;
    if (barcode) {
      if (
        findDuplicateProductByBarcode(db.products, barcode) ||
        usedBarcodes.has(barcode)
      ) {
        skippedDuplicates++;
        continue;
      }
    } else {
      barcode = suggestNextUniqueBarcode(db.products, usedBarcodes);
    }

    const cat =
      db.categories.find(
        (c) => !c.deletedAt && c.name.toLowerCase() === String(row.category || '').toLowerCase()
      ) || db.categories.find((c) => !c.deletedAt);

    const qty = Number(row.currentQty || 0);
    const prod: Product = {
      id: uid('prod'),
      name: String(row.name).trim(),
      sku,
      barcode,
      categoryId: cat?.id || 'cat-raw',
      unit: String(row.unit || 'Piece'),
      variant: String(row.variant || ''),
      costPrice: Number(row.costPrice || 0),
      sellingPrice: Number(row.sellingPrice || 0),
      reorderLevel: Number(row.reorderLevel || 5),
      currentQty: qty,
      branchStocks: {[targetBranch]: qty},
      trackExpiry: Boolean(row.trackExpiry),
      isFinishedGood: Boolean(row.isFinishedGood),
      allowDirectSale:
        row.allowDirectSale !== undefined
          ? Boolean(row.allowDirectSale)
          : Boolean(row.isFinishedGood),
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    };
    db.products.unshift(prod);
    usedSkus.add(sku);
    usedBarcodes.add(barcode);
    evaluateProductAlerts(prod, targetBranch);
    imported++;
  }

  addAuditLog({
    eventName: 'Products Bulk Imported',
    description: `Imported ${imported} products from Excel/CSV sheet into branch "${db.branches.find((b) => b.id === targetBranch)?.name || targetBranch}"${skippedDuplicates > 0 ? ` (${skippedDuplicates} duplicate SKU/barcode rows skipped)` : ''}.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Products Bulk Imported',
    impactedEntity: `${imported} Products`,
    module: 'Products',
    ...parseClientMeta(req),
  });
  persist();
  res.json({imported, skippedDuplicates});
});

catalogRouter.put('/products/:id', requireAuth, requirePermission('products', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const product = db.products.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!product) {
    res.status(404).json({error: 'Product not found'});
    return;
  }
  const body = req.body;

  if (body.sku !== undefined) {
    const nextSku = normalizeSku(body.sku);
    if (!nextSku) {
      res.status(400).json({error: 'SKU cannot be empty'});
      return;
    }
    const dupSku = findDuplicateProductBySku(db.products, nextSku, product.id);
    if (dupSku) {
      res.status(409).json({
        error: `SKU "${nextSku}" is already in use by "${dupSku.name}" across branches`,
      });
      return;
    }
  }

  if (body.barcode !== undefined) {
    const nextBarcode = normalizeBarcode(body.barcode);
    if (!nextBarcode) {
      res.status(400).json({error: 'Barcode cannot be empty'});
      return;
    }
    const dupBarcode = findDuplicateProductByBarcode(
      db.products,
      nextBarcode,
      product.id
    );
    if (dupBarcode) {
      res.status(409).json({
        error: `Barcode "${nextBarcode}" is already in use by "${dupBarcode.name}" (${dupBarcode.sku}) across branches`,
      });
      return;
    }
  }

  const changes: string[] = [];

  if (body.name && String(body.name).trim() !== product.name) {
    changes.push(`Name: "${product.name}" → "${String(body.name).trim()}"`);
    product.name = String(body.name).trim();
  }
  if (body.sku !== undefined) {
    const nextSku = normalizeSku(body.sku);
    if (nextSku !== product.sku) {
      changes.push(`SKU: "${product.sku}" → "${nextSku}"`);
      product.sku = nextSku;
    }
  }
  if (body.barcode !== undefined) {
    const nextBarcode = normalizeBarcode(body.barcode);
    if (nextBarcode !== product.barcode) {
      changes.push(`Barcode: "${product.barcode}" → "${nextBarcode}"`);
      product.barcode = nextBarcode;
    }
  }
  if (body.categoryId && String(body.categoryId) !== product.categoryId) {
    const prevCat = db.categories.find((c) => c.id === product.categoryId)?.name || product.categoryId;
    const nextCat = db.categories.find((c) => c.id === body.categoryId)?.name || body.categoryId;
    changes.push(`Category: "${prevCat}" → "${nextCat}"`);
    product.categoryId = String(body.categoryId);
  }
  if (body.unit && String(body.unit) !== product.unit) {
    changes.push(`Unit: "${product.unit}" → "${String(body.unit)}"`);
    product.unit = String(body.unit);
  }
  if (body.variant !== undefined && String(body.variant) !== product.variant) {
    changes.push(`Variant: "${product.variant || '—'}" → "${String(body.variant) || '—'}"`);
    product.variant = String(body.variant);
  }
  if (body.costPrice !== undefined && Number(body.costPrice) !== product.costPrice) {
    changes.push(`Cost Price: ${product.costPrice} → ${Number(body.costPrice)} ETB`);
    product.costPrice = Number(body.costPrice);
  }
  if (body.sellingPrice !== undefined && Number(body.sellingPrice) !== product.sellingPrice) {
    changes.push(`Selling Price: ${product.sellingPrice} → ${Number(body.sellingPrice)} ETB`);
    product.sellingPrice = Number(body.sellingPrice);
  }
  if (body.reorderLevel !== undefined && Number(body.reorderLevel) !== product.reorderLevel) {
    changes.push(`Reorder Level: ${product.reorderLevel} → ${Number(body.reorderLevel)}`);
    product.reorderLevel = Number(body.reorderLevel);
  }
  if (body.imageUrl !== undefined && (body.imageUrl || undefined) !== product.imageUrl) {
    changes.push(`Product image updated`);
    product.imageUrl = body.imageUrl || undefined;
  }
  if (body.trackExpiry !== undefined && Boolean(body.trackExpiry) !== product.trackExpiry) {
    changes.push(`Track Expiry: ${product.trackExpiry ? 'Yes' : 'No'} → ${Boolean(body.trackExpiry) ? 'Yes' : 'No'}`);
    product.trackExpiry = Boolean(body.trackExpiry);
  }
  if (body.isFinishedGood !== undefined && Boolean(body.isFinishedGood) !== product.isFinishedGood) {
    changes.push(`Finished Good: ${product.isFinishedGood ? 'Yes' : 'No'} → ${Boolean(body.isFinishedGood) ? 'Yes' : 'No'}`);
    product.isFinishedGood = Boolean(body.isFinishedGood);
  }
  if (body.allowDirectSale !== undefined && Boolean(body.allowDirectSale) !== Boolean(product.allowDirectSale)) {
    changes.push(`Direct POS Sale: ${product.allowDirectSale ? 'Yes' : 'No'} → ${Boolean(body.allowDirectSale) ? 'Yes' : 'No'}`);
    product.allowDirectSale = Boolean(body.allowDirectSale);
  }
  if (Array.isArray(body.externalAliases)) {
    const cleanAliases = Array.from(
      new Set(body.externalAliases.map((s: unknown) => String(s).trim()).filter(Boolean))
    ) as string[];
    const prevAliases = (product.externalAliases || []).join(', ');
    const nextAliases = cleanAliases.join(', ');
    if (prevAliases !== nextAliases) {
      changes.push(`POS Aliases: [${prevAliases || '—'}] → [${nextAliases || '—'}]`);
      product.externalAliases = cleanAliases;
    }
  }
  if (body.status && body.status !== product.status) {
    changes.push(`Status: ${product.status} → ${body.status}`);
    product.status = body.status;
  }
  product.updatedAt = new Date().toISOString();

  evaluateProductAlerts(product);
  addAuditLog({
    eventName: 'Product Edited',
    description:
      changes.length > 0
        ? `Updated product "${product.name}" (SKU: ${product.sku}): ${changes.join('; ')}.`
        : `Saved product "${product.name}" (SKU: ${product.sku}) with no field changes.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Product Catalog Updated',
    impactedEntity: product.name,
    module: 'Products',
    ...parseClientMeta(req),
  });
  persist();
  res.json(product);
});

catalogRouter.delete('/products/:id', requireAuth, requirePermission('products', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const product = db.products.find((p) => p.id === req.params.id && !p.deletedAt);
  if (!product) {
    res.status(404).json({error: 'Product not found'});
    return;
  }
  product.deletedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Product Deleted',
    description: `Archived product "${product.name}" (SKU: ${product.sku}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Product Archived',
    impactedEntity: product.name,
    module: 'Products',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});
