import {Router} from 'express';
import {
  suggestNextUniqueBarcode,
  suggestNextUniqueSku,
} from '../../src/lib/productCodeUtils.ts';
import type {Product} from '../../src/types/index.ts';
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
import {produceRecipeBatch} from '../services/requisitionService.ts';

export const recipesRouter = Router();

recipesRouter.get('/recipes/productions', requireAuth, requirePermission('recipes', 'view'), (req: AuthedRequest, res) => {
  const db = getDb();
  const actor = req.authUser!;
  const allBranchesAllowed = hasAllBranchAccess(actor, db);
  const allowedSet = new Set(getUserAllowedBranchIds(actor, db));
  const filterOverride = req.query.manualOverride;

  const list = (db.recipeProductions || []).filter((rp) => {
    if (!allBranchesAllowed && !allowedSet.has(rp.branchId)) return false;
    if (filterOverride === 'true' && !rp.manualOverride) return false;
    if (filterOverride === 'false' && rp.manualOverride) return false;
    return true;
  });
  res.json({productions: list});
});

function canPrepareRecipe(req: AuthedRequest): boolean {
  const perms = req.authPermissions;
  if (!perms) return false;
  return Boolean(perms.modules.recipes?.update || perms.modules.recipes?.create);
}

function computeRecipeIngredientCost(
  ingredients: Array<{ingredientId: string; quantity: number; unit: string}>,
  outputYieldQty: number
): {batchCost: number; unitCost: number} {
  const db = getDb();
  const batchCostRaw = ingredients.reduce((sum, ing) => {
    const prod = db.products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
    return sum + (Number(ing.quantity) || 0) * (Number(prod?.costPrice) || 0);
  }, 0);
  const batchCost = Number(batchCostRaw.toFixed(2));
  const unitCost =
    outputYieldQty > 0 ? Number((batchCostRaw / outputYieldQty).toFixed(2)) : 0;
  return {batchCost, unitCost};
}

function formatProfitLossLabel(sellingPrice: number, unitCost: number): string {
  const diff = Number((sellingPrice - unitCost).toFixed(2));
  if (diff > 0.005) return `Profit +${diff.toFixed(2)} ETB/unit`;
  if (diff < -0.005) return `Loss ${diff.toFixed(2)} ETB/unit`;
  return `Break-even (0.00 ETB/unit)`;
}

recipesRouter.post('/recipes', requireAuth, requirePermission('recipes', 'create'), (req: AuthedRequest, res) => {
  const {
    name,
    finishedProductId,
    categoryId,
    outputYieldQty,
    outputUnit,
    ingredients,
    sellingPrice,
    branchIds,
    notes,
    initialBatches,
    initialBranchId,
    manualOverride,
  } = req.body;
  if (!name || !outputYieldQty || !Array.isArray(ingredients) || ingredients.length === 0) {
    res.status(400).json({error: 'Recipe & product name, yield, and at least one ingredient are required'});
    return;
  }
  const yieldNum = Number(outputYieldQty);
  if (!Number.isFinite(yieldNum) || yieldNum <= 0) {
    res.status(400).json({error: 'Output yield quantity must be greater than 0'});
    return;
  }

  const db = getDb();
  const trimmedName = String(name).trim();
  const {batchCost, unitCost} = computeRecipeIngredientCost(ingredients, yieldNum);
  const parsedSell =
    sellingPrice !== undefined && sellingPrice !== null && String(sellingPrice).trim() !== ''
      ? Number(sellingPrice)
      : unitCost;
  if (!Number.isFinite(parsedSell) || parsedSell < 0) {
    res.status(400).json({error: 'Selling price must be 0 or greater'});
    return;
  }
  const resolvedSellingPrice = Number(parsedSell.toFixed(2));

  const cleanBranchIds = Array.isArray(branchIds)
    ? Array.from(new Set(branchIds.map(String).filter(Boolean)))
    : [];
  const scopeLabel =
    cleanBranchIds.length > 0
      ? cleanBranchIds
          .map((bid) => db.branches.find((b) => b.id === bid)?.name || bid)
          .join(', ')
      : 'All Branches';
  const nowIso = new Date().toISOString();

  let targetProduct = finishedProductId
    ? db.products.find((p) => p.id === String(finishedProductId) && !p.deletedAt)
    : undefined;
  let autoCreatedProductId: string | null = null;

  const fallbackProductCategory =
    db.categories.find(
      (c) => !c.deletedAt && c.id === String(categoryId || '')
    ) ||
    db.categories.find((c) => !c.deletedAt && c.categoryType !== 'RAW_MATERIAL') ||
    db.categories.find((c) => !c.deletedAt);

  if (!targetProduct) {
    const activeBranches = db.branches.filter((b) => !b.deletedAt);
    const seedBranchIds =
      cleanBranchIds.length > 0
        ? cleanBranchIds
        : activeBranches.map((b) => b.id);
    const branchStocks: Record<string, number> = {};
    for (const bid of seedBranchIds) {
      branchStocks[bid] = 0;
    }

    targetProduct = {
      id: uid('prod'),
      name: trimmedName,
      sku: suggestNextUniqueSku(db.products),
      barcode: suggestNextUniqueBarcode(db.products),
      categoryId: fallbackProductCategory?.id || 'cat-food',
      unit: String(outputUnit || 'Cup'),
      variant: '',
      costPrice: unitCost,
      sellingPrice: resolvedSellingPrice,
      reorderLevel: db.config.notifications.defaultReorderLevel ?? 10,
      currentQty: 0,
      branchStocks,
      trackExpiry: false,
      isFinishedGood: true,
      allowDirectSale: false,
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    } as Product;
    db.products.unshift(targetProduct);
    autoCreatedProductId = targetProduct.id;
  } else {
    targetProduct.name = trimmedName;
    if (categoryId && fallbackProductCategory) {
      targetProduct.categoryId = fallbackProductCategory.id;
    }
    targetProduct.unit = String(outputUnit || targetProduct.unit);
    targetProduct.costPrice = unitCost;
    targetProduct.sellingPrice = resolvedSellingPrice;
    targetProduct.isFinishedGood = true;
    targetProduct.updatedAt = nowIso;
  }

  const recipe = {
    id: uid('rec'),
    name: trimmedName,
    finishedProductId: targetProduct.id,
    outputYieldQty: yieldNum,
    outputUnit: String(outputUnit || 'Cup'),
    ingredients,
    calculatedUnitCost: unitCost,
    calculatedBatchCost: batchCost,
    sellingPrice: resolvedSellingPrice,
    branchIds: cleanBranchIds,
    notes: String(notes || ''),
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
  };
  db.recipes.unshift(recipe);

  let initialProduction: ReturnType<typeof produceRecipeBatch> | undefined;
  const initCount = Number(initialBatches || 0);
  if (initCount > 0) {
    const targetBranch =
      String(initialBranchId || '') ||
      (cleanBranchIds.length === 1 ? cleanBranchIds[0] : '') ||
      req.authUser!.branchId ||
      'branch-bole';
    if (!assertBranchAccess(req, res, targetBranch)) {
      db.recipes = db.recipes.filter((r) => r.id !== recipe.id);
      if (autoCreatedProductId) {
        db.products = db.products.filter((p) => p.id !== autoCreatedProductId);
      }
      return;
    }
    if (cleanBranchIds.length > 0 && !cleanBranchIds.includes(targetBranch)) {
      db.recipes = db.recipes.filter((r) => r.id !== recipe.id);
      if (autoCreatedProductId) {
        db.products = db.products.filter((p) => p.id !== autoCreatedProductId);
      }
      res.status(403).json({error: 'This recipe is not enabled for the selected branch'});
      return;
    }
    try {
      const canUseBranchAllocs = Boolean(
        req.authPermissions?.special?.viewAllStockAllocations ||
          req.authPermissions?.modules.recipes?.update ||
          req.authPermissions?.modules.requisitions?.update
      );
      initialProduction = produceRecipeBatch({
        recipeId: recipe.id,
        batchesCount: initCount,
        branchId: targetBranch,
        manualOverride:
          Boolean(manualOverride) &&
          Boolean(req.authPermissions?.special?.manualRecipeOverride),
        canUseBranchAllocations: canUseBranchAllocs,
        actorId: req.authUser!.id,
        actorName: req.authUser!.fullName,
      });
    } catch (err: any) {
      db.recipes = db.recipes.filter((r) => r.id !== recipe.id);
      if (autoCreatedProductId) {
        db.products = db.products.filter((p) => p.id !== autoCreatedProductId);
      }
      res.status(400).json({error: err.message});
      return;
    }
  }

  addAuditLog({
    eventName: 'Recipe Created',
    description: `Configured recipe & product "${recipe.name}" (Category: ${fallbackProductCategory?.name || targetProduct.categoryId}, SKU: ${targetProduct.sku}, Yield: ${recipe.outputYieldQty} ${recipe.outputUnit}, Ingredient Cost: ${unitCost.toFixed(2)} ETB/${recipe.outputUnit}, Selling Price: ${resolvedSellingPrice.toFixed(2)} ETB — ${formatProfitLossLabel(resolvedSellingPrice, unitCost)}, Branches: ${scopeLabel}).`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Recipe Created',
    impactedEntity: recipe.name,
    module: 'Recipes',
    ...parseClientMeta(req),
  });

  if (initialProduction) {
    addAuditLog({
      eventName: 'Recipe Production Executed',
      description: `Prepared ${initialProduction.producedUnits} ${recipe.outputUnit} of "${initialProduction.finishedProduct.name}" via "${recipe.name}" (${initialProduction.reference}).`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: 'Recipe Production Executed',
      impactedEntity: recipe.name,
      module: 'Recipes',
      ...parseClientMeta(req),
    });
  }

  persist();
  res.status(201).json(initialProduction ? {...recipe, initialProduction} : recipe);
});

recipesRouter.put('/recipes/:id', requireAuth, requirePermission('recipes', 'update'), (req: AuthedRequest, res) => {
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!recipe) {
    res.status(404).json({error: 'Recipe not found'});
    return;
  }
  const {name, finishedProductId, categoryId, outputYieldQty, outputUnit, ingredients, sellingPrice, branchIds, notes, isActive} = req.body;
  const changes: string[] = [];

  if (name && String(name).trim() !== recipe.name) {
    changes.push(`Name: "${recipe.name}" → "${String(name).trim()}"`);
    recipe.name = String(name).trim();
  }
  if (finishedProductId && String(finishedProductId) !== recipe.finishedProductId) {
    const prevProd = db.products.find((p) => p.id === recipe.finishedProductId)?.name || recipe.finishedProductId;
    const nextProd = db.products.find((p) => p.id === finishedProductId)?.name || finishedProductId;
    changes.push(`Finished Product: "${prevProd}" → "${nextProd}"`);
    recipe.finishedProductId = String(finishedProductId);
  }
  if (outputYieldQty !== undefined && Number(outputYieldQty) !== recipe.outputYieldQty) {
    const yieldNum = Number(outputYieldQty);
    if (!Number.isFinite(yieldNum) || yieldNum <= 0) {
      res.status(400).json({error: 'Output yield quantity must be greater than 0'});
      return;
    }
    changes.push(`Yield: ${recipe.outputYieldQty} → ${yieldNum}`);
    recipe.outputYieldQty = yieldNum;
  }
  if (outputUnit && String(outputUnit) !== recipe.outputUnit) {
    changes.push(`Output Unit: "${recipe.outputUnit}" → "${String(outputUnit)}"`);
    recipe.outputUnit = String(outputUnit);
  }
  if (Array.isArray(ingredients) && JSON.stringify(ingredients) !== JSON.stringify(recipe.ingredients)) {
    changes.push(`Ingredients: ${recipe.ingredients.length} → ${ingredients.length} items updated`);
    recipe.ingredients = ingredients;
  }
  if (Array.isArray(branchIds)) {
    const nextBranches = Array.from(new Set(branchIds.map(String).filter(Boolean)));
    const prevBranches = recipe.branchIds || [];
    if (JSON.stringify(prevBranches) !== JSON.stringify(nextBranches)) {
      const fmtScope = (ids: string[]) =>
        ids.length > 0
          ? ids.map((bid) => db.branches.find((b) => b.id === bid)?.name || bid).join(', ')
          : 'All Branches';
      changes.push(`Branches: "${fmtScope(prevBranches)}" → "${fmtScope(nextBranches)}"`);
      recipe.branchIds = nextBranches;
    }
  }
  if (notes !== undefined && String(notes) !== recipe.notes) {
    changes.push(`Production notes updated`);
    recipe.notes = String(notes);
  }
  if (isActive !== undefined && Boolean(isActive) !== recipe.isActive) {
    changes.push(`Active: ${recipe.isActive ? 'Yes' : 'No'} → ${Boolean(isActive) ? 'Yes' : 'No'}`);
    recipe.isActive = Boolean(isActive);
  }

  const {batchCost, unitCost} = computeRecipeIngredientCost(recipe.ingredients, recipe.outputYieldQty);
  recipe.calculatedBatchCost = batchCost;
  recipe.calculatedUnitCost = unitCost;

  const finishedProd = db.products.find((p) => p.id === recipe.finishedProductId && !p.deletedAt);
  const resolvedSell =
    sellingPrice !== undefined && sellingPrice !== null && String(sellingPrice).trim() !== ''
      ? Number(sellingPrice)
      : recipe.sellingPrice ?? finishedProd?.sellingPrice ?? unitCost;
  if (!Number.isFinite(resolvedSell) || resolvedSell < 0) {
    res.status(400).json({error: 'Selling price must be 0 or greater'});
    return;
  }
  const roundedSell = Number(resolvedSell.toFixed(2));
  if (recipe.sellingPrice !== roundedSell) {
    changes.push(
      `Selling Price: ${(recipe.sellingPrice ?? 0).toFixed(2)} → ${roundedSell.toFixed(2)} ETB (${formatProfitLossLabel(roundedSell, unitCost)})`
    );
    recipe.sellingPrice = roundedSell;
  }

  const nowIso = new Date().toISOString();
  recipe.updatedAt = nowIso;
  if (finishedProd) {
    finishedProd.name = recipe.name;
    finishedProd.unit = recipe.outputUnit;
    if (categoryId) {
      const nextCat = db.categories.find((c) => c.id === String(categoryId) && !c.deletedAt);
      if (nextCat && nextCat.id !== finishedProd.categoryId) {
        const prevCatName = db.categories.find((c) => c.id === finishedProd.categoryId)?.name || finishedProd.categoryId;
        changes.push(`Product Category: "${prevCatName}" → "${nextCat.name}"`);
        finishedProd.categoryId = nextCat.id;
      }
    }
    if (!finishedProd.branchStocks) finishedProd.branchStocks = {};
    const targetScopes =
      recipe.branchIds && recipe.branchIds.length > 0
        ? recipe.branchIds
        : db.branches.filter((b) => !b.deletedAt).map((b) => b.id);
    for (const bid of targetScopes) {
      if (!Object.prototype.hasOwnProperty.call(finishedProd.branchStocks, bid)) {
        finishedProd.branchStocks[bid] = 0;
      }
    }
    finishedProd.costPrice = unitCost;
    finishedProd.sellingPrice = roundedSell;
    finishedProd.isFinishedGood = true;
    finishedProd.updatedAt = nowIso;
  }

  addAuditLog({
    eventName: 'Recipe Updated',
    description:
      changes.length > 0
        ? `Updated recipe "${recipe.name}": ${changes.join('; ')}.`
        : `Saved recipe "${recipe.name}" with no field changes.`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Recipe Updated',
    impactedEntity: recipe.name,
    module: 'Recipes',
    ...parseClientMeta(req),
  });
  persist();
  res.json(recipe);
});

recipesRouter.post('/recipes/:id/produce', requireAuth, (req: AuthedRequest, res) => {
  if (!canPrepareRecipe(req)) {
    res.status(403).json({error: 'Access denied: recipe preparation privilege required'});
    return;
  }
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!recipe) {
    res.status(404).json({error: 'Recipe not found'});
    return;
  }
  const {batchesCount, branchId, manualOverride} = req.body as {
    batchesCount: number;
    branchId: string;
    manualOverride?: boolean;
  };
  if (manualOverride && !req.authPermissions?.special?.manualRecipeOverride) {
    res.status(403).json({error: 'Your role does not permit manual recipe override'});
    return;
  }
  const targetBranch = branchId || req.authUser!.branchId || 'branch-bole';
  if (!assertBranchAccess(req, res, targetBranch)) return;
  if (recipe.branchIds && recipe.branchIds.length > 0 && !recipe.branchIds.includes(targetBranch)) {
    res.status(403).json({error: 'This recipe is not enabled for the selected branch'});
    return;
  }

  try {
    const canUseBranchAllocations = Boolean(
      req.authPermissions?.special?.viewAllStockAllocations ||
        req.authPermissions?.modules.recipes?.update ||
        req.authPermissions?.modules.requisitions?.update
    );
    const result = produceRecipeBatch({
      recipeId: req.params.id,
      batchesCount: Number(batchesCount || 1),
      branchId: targetBranch,
      manualOverride: Boolean(manualOverride),
      canUseBranchAllocations,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
    });
    const branchName = db.branches.find((b) => b.id === targetBranch)?.name || targetBranch;
    addAuditLog({
      eventName: result.productionRecord.manualOverride
        ? 'Recipe Production Executed (Manual Override)'
        : 'Recipe Production Executed',
      description: `Prepared ${result.producedUnits} ${recipe.outputUnit} of "${result.finishedProduct.name}" at "${branchName}" via "${recipe.name}" (${result.reference})${result.productionRecord.manualOverride ? ' using Manual Override from Available Raw Material without deducting Store stock' : ''}. Updated Products stock to ${result.finishedProduct.branchStockAfter} ${result.finishedProduct.unit}.`,
      actorId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      action: result.productionRecord.manualOverride
        ? 'Recipe Production (Manual Override)'
        : 'Recipe Production Executed',
      impactedEntity: recipe.name,
      module: 'Recipes',
      ...parseClientMeta(req),
    });
    res.json({success: true, ...result});
  } catch (err: any) {
    res.status(400).json({error: err.message});
  }
});

recipesRouter.delete('/recipes/:id', requireAuth, requirePermission('recipes', 'delete'), (req: AuthedRequest, res) => {
  const db = getDb();
  const recipe = db.recipes.find((r) => r.id === req.params.id && !r.deletedAt);
  if (!recipe) {
    res.status(404).json({error: 'Recipe not found'});
    return;
  }
  recipe.deletedAt = new Date().toISOString();
  addAuditLog({
    eventName: 'Recipe Deleted',
    description: `Archived recipe "${recipe.name}".`,
    actorId: req.authUser!.id,
    actorName: req.authUser!.fullName,
    action: 'Recipe Archived',
    impactedEntity: recipe.name,
    module: 'Recipes',
    ...parseClientMeta(req),
  });
  persist();
  res.json({success: true});
});
