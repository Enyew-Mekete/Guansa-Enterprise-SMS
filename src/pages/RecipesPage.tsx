import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  BarChart2,
  CheckCircle2,
  ChefHat,
  Edit2,
  History,
  Layers,
  LayoutGrid,
  Play,
  Plus,
  Search,
  Table as TableIcon,
  Trash2,
  X,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {api, getErrorMessage} from '../lib/api.ts';
import type {
  Recipe,
  RecipeIngredient,
  RecipeProductionRecord,
} from '../types/index.ts';
import {
  BranchFilterSelect,
  hasProductInBranch,
  useBranchFilter,
} from '../components/ui/BranchFilterSelect.tsx';
import {
  ErpEmptyState,
  ErpKpiCard,
  ErpPageHeader,
  ErpStatusBadge,
  SortableTh,
  useSortableData,
} from '../components/ui/ErpPrimitives.tsx';
import {Modal} from '../components/ui/Modal.tsx';
import {
  TablePaginationBar,
  useTablePagination,
} from '../components/ui/TablePagination.tsx';
import {RecipeBreakdownModal} from '../components/recipes/RecipeBreakdownModal.tsx';

export const RecipesPage: React.FC = () => {
  const {user, data, can, canSpecial, allowedBranches, hasAllBranches, refreshData} =
    useAuth();
  const {toast, confirm} = useToast();
  const {branchFilter, setBranchFilter, effectiveAllowedBranchIds} = useBranchFilter();

  const [activeTab, setActiveTab] = useState<'recipes' | 'history'>('recipes');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [recipeKpiFilter, setRecipeKpiFilter] = useState<'ALL' | 'ACTIVE' | 'COSTED' | 'MISSING'>('ALL');
  const [overrideFilter, setOverrideFilter] = useState<'ALL' | 'OVERRIDE' | 'STANDARD'>(
    'ALL'
  );
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Recipe | null>(null);
  const [produceRecipe, setProduceRecipe] = useState<Recipe | null>(null);
  const [breakdownRecipe, setBreakdownRecipe] = useState<Recipe | null>(null);
  const [saving, setSaving] = useState(false);

  // Recipe form
  const [name, setName] = useState('');
  const [finishedProductId, setFinishedProductId] = useState('');
  const [productCategoryId, setProductCategoryId] = useState('');
  const [outputYieldQty, setOutputYieldQty] = useState('10');
  const [outputUnit, setOutputUnit] = useState('Cup');
  const [notes, setNotes] = useState('');
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>([]);
  const [applyAllBranches, setApplyAllBranches] = useState(true);
  const [selectedBranchIds, setSelectedBranchIds] = useState<string[]>([]);
  const [initialBatches, setInitialBatches] = useState('0');
  const [initialBranchId, setInitialBranchId] = useState('');
  const [sellingPriceInput, setSellingPriceInput] = useState('0');
  const [sellingPriceManual, setSellingPriceManual] = useState(false);
  const [markupPercent, setMarkupPercent] = useState('');

  // Production modal
  const [batchesCount, setBatchesCount] = useState('1');
  const [prodBranchId, setProdBranchId] = useState('');
  const [manualOverride, setManualOverride] = useState(false);

  const recipes = data?.recipes || [];
  const recipeProductions = data?.recipeProductions || [];
  const products = data?.products || [];
  const categories = data?.categories || [];
  const branches = data?.branches || [];
  const allocations = data?.allocations || [];
  const currency = data?.config?.company?.currency || 'ETB';

  const productCategories = useMemo(() => {
    const list = categories.filter((c) => c.categoryType !== 'RAW_MATERIAL');
    return list.length > 0 ? list : categories;
  }, [categories]);

  const rawMaterialProducts = useMemo(() => {
    const raw = products.filter((p) => !p.isFinishedGood && !p.deletedAt);
    return raw.length > 0 ? raw : products;
  }, [products]);

  const getCategoryName = (categoryId?: string) =>
    categories.find((c) => c.id === categoryId)?.name || 'Uncategorized';

  const canProduce = can('recipes', 'update') || can('recipes', 'create');

  const scopedQty = (p: (typeof products)[number]) => {
    if (branchFilter !== 'ALL') return p.branchStocks?.[branchFilter] ?? 0;
    if (hasAllBranches) return p.currentQty;
    return allowedBranches.reduce((sum, b) => sum + (p.branchStocks?.[b.id] ?? 0), 0);
  };

  const getScopedAllocationStats = (p: (typeof products)[number]) => {
    const active = allocations.filter((a) => {
      if (a.status !== 'ACTIVE' || a.productId !== p.id) return false;
      if (!hasProductInBranch(p, a.branchId)) return false;
      if (branchFilter !== 'ALL') return a.branchId === branchFilter;
      return hasAllBranches || effectiveAllowedBranchIds.has(a.branchId);
    });
    return {
      count: active.length,
      codes: active.map((a) => a.allocationCode),
      approvedQty: Number(active.reduce((s, a) => s + a.allocatedQty, 0).toFixed(4)),
      usedQty: Number(active.reduce((s, a) => s + a.usedQty, 0).toFixed(4)),
      remainingQty: Number(active.reduce((s, a) => s + a.remainingQty, 0).toFixed(4)),
    };
  };

  const scopedAllocatedQty = (p: (typeof products)[number]) =>
    getScopedAllocationStats(p).remainingQty;

  const computeRecipeQuickStats = (r: Recipe) => {
    let batchCost = 0;
    let hasMissingIngredient = false;
    for (const ing of r.ingredients) {
      const p = products.find((x) => x.id === ing.ingredientId);
      if (!p) {
        hasMissingIngredient = true;
        continue;
      }
      batchCost += ing.quantity * p.costPrice;
      const avail = scopedQty(p) + scopedAllocatedQty(p);
      if (avail + 0.0001 < ing.quantity) hasMissingIngredient = true;
    }
    const unitCost = r.outputYieldQty > 0 ? batchCost / r.outputYieldQty : 0;
    const finished = products.find((p) => p.id === r.finishedProductId);
    const sellingPrice =
      r.sellingPrice ?? finished?.sellingPrice ?? Number(unitCost.toFixed(2));
    const margin =
      sellingPrice > 0 ? ((sellingPrice - unitCost) / sellingPrice) * 100 : 0;
    return {
      batchCost,
      unitCost,
      sellingPrice,
      margin,
      hasMissingIngredient,
      finished,
    };
  };

  const scopedAllRecipes = useMemo(() => {
    return recipes.filter((r) => {
      const rBranches = r.branchIds || [];
      if (branchFilter !== 'ALL') {
        if (rBranches.length > 0 && !rBranches.includes(branchFilter)) return false;
      } else if (!hasAllBranches) {
        if (rBranches.length > 0 && !rBranches.some((id) => effectiveAllowedBranchIds.has(id))) {
          return false;
        }
      }
      return true;
    });
  }, [recipes, branchFilter, hasAllBranches, effectiveAllowedBranchIds]);

  const recipeKpis = useMemo(() => {
    let active = 0;
    let costed = 0;
    let missing = 0;
    for (const r of scopedAllRecipes) {
      if (r.isActive !== false) active += 1;
      const qs = computeRecipeQuickStats(r);
      if (qs.batchCost > 0) costed += 1;
      if (qs.hasMissingIngredient) missing += 1;
    }
    return {total: scopedAllRecipes.length, active, costed, missing};
  }, [scopedAllRecipes, products, allocations, branchFilter, hasAllBranches]);

  const filteredRecipes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedAllRecipes.filter((r) => {
      const qs = computeRecipeQuickStats(r);
      if (recipeKpiFilter === 'ACTIVE' && r.isActive === false) return false;
      if (recipeKpiFilter === 'COSTED' && qs.batchCost <= 0) return false;
      if (recipeKpiFilter === 'MISSING' && !qs.hasMissingIngredient) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (qs.finished?.name || '').toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q)
      );
    });
  }, [scopedAllRecipes, recipeKpiFilter, search, products, allocations, branchFilter]);

  const filteredProductions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return recipeProductions.filter((rec) => {
      if (branchFilter !== 'ALL') {
        if (rec.branchId !== branchFilter) return false;
      } else if (!hasAllBranches && !effectiveAllowedBranchIds.has(rec.branchId)) {
        return false;
      }
      if (overrideFilter === 'OVERRIDE' && !rec.manualOverride) return false;
      if (overrideFilter === 'STANDARD' && rec.manualOverride) return false;
      if (!q) return true;
      return (
        rec.productionCode.toLowerCase().includes(q) ||
        rec.recipeName.toLowerCase().includes(q) ||
        rec.finishedProductName.toLowerCase().includes(q) ||
        rec.actorName.toLowerCase().includes(q) ||
        rec.emptyRawMaterials.some((m) => m.ingredientName.toLowerCase().includes(q))
      );
    });
  }, [
    recipeProductions,
    branchFilter,
    hasAllBranches,
    effectiveAllowedBranchIds,
    overrideFilter,
    search,
  ]);

  const recipeAccessors = useMemo(
    () => ({
      name: (r: Recipe) => r.name,
      category: (r: Recipe) =>
        getCategoryName(products.find((p) => p.id === r.finishedProductId)?.categoryId),
      serving: (r: Recipe) => r.outputYieldQty,
      cost: (r: Recipe) => computeRecipeQuickStats(r).unitCost,
      price: (r: Recipe) => computeRecipeQuickStats(r).sellingPrice,
      margin: (r: Recipe) => computeRecipeQuickStats(r).margin,
      status: (r: Recipe) =>
        computeRecipeQuickStats(r).hasMissingIngredient
          ? 'Missing'
          : r.isActive === false
          ? 'Inactive'
          : 'Active',
    }),
    [products, categories, allocations, branchFilter]
  );
  const recipeSort = useSortableData(filteredRecipes, recipeAccessors);
  const pagination = useTablePagination(recipeSort.sortedItems);

  const historyAccessors = useMemo(
    () => ({
      code: (rec: RecipeProductionRecord) => rec.createdAt,
      recipe: (rec: RecipeProductionRecord) => rec.finishedProductName,
      branch: (rec: RecipeProductionRecord) => branches.find((b) => b.id === rec.branchId)?.name || rec.branchId,
      produced: (rec: RecipeProductionRecord) => rec.unitsProduced,
      mode: (rec: RecipeProductionRecord) => (rec.manualOverride ? 'Manual Override' : 'Standard'),
      actor: (rec: RecipeProductionRecord) => rec.actorName,
    }),
    [branches]
  );
  const historySort = useSortableData(filteredProductions, historyAccessors);
  const historyPagination = useTablePagination(historySort.sortedItems);

  const modalIngredientStats = useMemo(() => {
    const yieldNum = Math.max(0.0001, Number(outputYieldQty) || 0);
    let batchCost = 0;
    const rows = ingredients.map((ing) => {
      const p = products.find((x) => x.id === ing.ingredientId);
      const unitCost = Number(p?.costPrice || 0);
      const qty = Number(ing.quantity || 0);
      const lineCost = Number((qty * unitCost).toFixed(2));
      batchCost += lineCost;
      return {
        ingredientId: ing.ingredientId,
        name: p?.name || ing.ingredientId,
        unitCost,
        lineCost,
      };
    });
    batchCost = Number(batchCost.toFixed(2));
    const unitCost = Number((batchCost / yieldNum).toFixed(2));
    return {batchCost, unitCost, yieldNum, rows};
  }, [ingredients, products, outputYieldQty]);

  useEffect(() => {
    if (!modalOpen) return;
    const pctStr = markupPercent.trim();
    if (pctStr !== '' && Number.isFinite(Number(pctStr))) {
      const pct = Number(pctStr);
      const adjusted =
        modalIngredientStats.unitCost + (modalIngredientStats.unitCost * pct) / 100;
      setSellingPriceInput(Math.max(0, adjusted).toFixed(2));
      return;
    }
    if (!editing && !sellingPriceManual) {
      setSellingPriceInput(
        modalIngredientStats.unitCost > 0
          ? modalIngredientStats.unitCost.toFixed(2)
          : '0'
      );
    }
  }, [
    modalOpen,
    editing,
    sellingPriceManual,
    markupPercent,
    modalIngredientStats.unitCost,
  ]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setFinishedProductId('');
    setProductCategoryId(productCategories[0]?.id || 'cat-food');
    setOutputYieldQty('10');
    setOutputUnit('Cup');
    setNotes('');
    if (branchFilter !== 'ALL') {
      setApplyAllBranches(false);
      setSelectedBranchIds([branchFilter]);
    } else if (!hasAllBranches && allowedBranches.length > 0) {
      setApplyAllBranches(false);
      setSelectedBranchIds(allowedBranches.map((b) => b.id));
    } else {
      setApplyAllBranches(true);
      setSelectedBranchIds([]);
    }
    const defaultBr =
      (branchFilter !== 'ALL' ? branchFilter : '') ||
      allowedBranches.find((b) => b.id === user?.branchId)?.id ||
      allowedBranches[0]?.id ||
      '';
    setInitialBatches('0');
    setInitialBranchId(defaultBr);
    setSellingPriceManual(false);
    setMarkupPercent('');
    setSellingPriceInput('0');
    setIngredients([
      {
        ingredientId: rawMaterialProducts[0]?.id || '',
        quantity: 1,
        unit: rawMaterialProducts[0]?.unit || 'KG',
      },
    ]);
    setModalOpen(true);
  };

  const openEdit = (r: Recipe) => {
    const finished = products.find((p) => p.id === r.finishedProductId);
    setEditing(r);
    setName(r.name);
    setFinishedProductId(r.finishedProductId);
    setProductCategoryId(
      finished?.categoryId || productCategories[0]?.id || 'cat-food'
    );
    setOutputYieldQty(String(r.outputYieldQty));
    setOutputUnit(r.outputUnit);
    setNotes(r.notes);
    const hasSpecific = Array.isArray(r.branchIds) && r.branchIds.length > 0;
    setApplyAllBranches(!hasSpecific);
    setSelectedBranchIds(hasSpecific ? [...(r.branchIds || [])] : []);
    setInitialBatches('0');
    setIngredients(r.ingredients.map((i) => ({...i})));
    let fallbackBatch = 0;
    for (const ing of r.ingredients) {
      const p = products.find((x) => x.id === ing.ingredientId);
      if (p) fallbackBatch += ing.quantity * p.costPrice;
    }
    const fallbackUnit = r.outputYieldQty > 0 ? fallbackBatch / r.outputYieldQty : 0;
    const initialSp =
      r.sellingPrice ?? finished?.sellingPrice ?? Number(fallbackUnit.toFixed(2));
    setSellingPriceManual(true);
    setMarkupPercent('');
    setSellingPriceInput(String(initialSp));
    setModalOpen(true);
  };

  const toggleRecipeBranch = (bId: string) => {
    setSelectedBranchIds((prev) =>
      prev.includes(bId) ? prev.filter((id) => id !== bId) : [...prev, bId]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applyAllBranches && selectedBranchIds.length === 0) {
      toast('Branch Required', 'Select at least one branch or choose Apply to All Branches.', 'warning');
      return;
    }
    const trimmedPrice = sellingPriceInput.trim();
    const parsedSellingPrice = Number(trimmedPrice);
    if (!trimmedPrice || !Number.isFinite(parsedSellingPrice) || parsedSellingPrice < 0) {
      toast(
        'Selling Price Required',
        'Enter a valid manual selling price (0 or higher), or click "Use Cost Price".',
        'warning'
      );
      return;
    }
    setSaving(true);
    try {
      const initBatchNum = !editing && canProduce ? Number(initialBatches || 0) : 0;
      const validInitialBranches = applyAllBranches
        ? allowedBranches
        : allowedBranches.filter((b) => selectedBranchIds.includes(b.id));
      const resolvedInitialBranchId =
        validInitialBranches.find((b) => b.id === initialBranchId)?.id ||
        validInitialBranches[0]?.id ||
        '';
      const payload = {
        name,
        ...(editing && finishedProductId ? {finishedProductId} : {}),
        categoryId: productCategoryId,
        outputYieldQty: Number(outputYieldQty),
        outputUnit,
        ingredients,
        notes,
        sellingPrice: Number(parsedSellingPrice.toFixed(2)),
        branchIds: applyAllBranches ? [] : selectedBranchIds,
        ...(initBatchNum > 0
          ? {
              initialBatches: initBatchNum,
              initialBranchId: resolvedInitialBranchId,
            }
          : {}),
      };
      if (editing) {
        await api.put(`/recipes/${editing.id}`, payload);
        toast('Recipe Updated', `"${name}" updated successfully.`, 'success');
      } else {
        await api.post('/recipes', payload);
        toast(
          'Recipe Created',
          initBatchNum > 0
            ? `"${name}" configured and ${initBatchNum} initial batch(es) prepared into Products.`
            : `"${name}" configured and added to Products for preparation & POS sales.`,
          'success'
        );
      }
      setModalOpen(false);
      await refreshData();
    } catch (err) {
      toast('Save Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSoftDelete = async (r: Recipe) => {
    const ok = await confirm({
      title: 'Confirm Delete Recipe',
      message: `Are you sure you want to delete "${r.name}"? Future sales of the linked item will no longer deduct ingredients automatically.`,
      confirmLabel: 'Confirm Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/recipes/${r.id}`);
      toast('Recipe Deleted', `"${r.name}" moved to archive.`, 'success');
      await refreshData();
    } catch (err) {
      toast('Delete Failed', getErrorMessage(err), 'error');
    }
  };

  const handleProduce = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!produceRecipe) return;
    const resolvedBranchId =
      prodBranchId ||
      allowedBranches.find((b) => b.id === user?.branchId)?.id ||
      allowedBranches[0]?.id ||
      '';
    const countVal = Number(batchesCount) > 0 ? Number(batchesCount) : 0;
    const hasGap = produceRecipe.ingredients.some((ing) => {
      const ingProd = products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
      if (!ingProd) return true;
      const needed = Number((ing.quantity * (countVal || 1)).toFixed(4));
      const activeAllocs = allocations.filter(
        (a) =>
          a.status === 'ACTIVE' &&
          a.productId === ing.ingredientId &&
          (!resolvedBranchId || a.branchId === resolvedBranchId)
      );
      const allocRem = Number(
        activeAllocs.reduce((s, a) => s + a.remainingQty, 0).toFixed(4)
      );
      return activeAllocs.length === 0 || allocRem <= 0 || allocRem + 0.0001 < needed;
    });
    const effectiveOverride = Boolean(manualOverride && hasGap);
    setSaving(true);
    try {
      const res = await api.post<{
        producedUnits: number;
        reference: string;
        overrideWarning?: string;
        productionRecord?: RecipeProductionRecord;
      }>(`/recipes/${produceRecipe.id}/produce`, {
        batchesCount: Number(batchesCount),
        branchId: resolvedBranchId,
        manualOverride: effectiveOverride,
      });
      if (res.data.overrideWarning) {
        toast(
          'Manual Override Production',
          `${res.data.overrideWarning} Produced ${res.data.producedUnits} ${produceRecipe.outputUnit} (${res.data.reference}). Main store & future stock will NOT be reduced.`,
          'warning'
        );
      } else {
        toast(
          'Production Batch Recorded',
          `Produced ${res.data.producedUnits} ${produceRecipe.outputUnit} (${res.data.reference}).`,
          'success'
        );
      }
      setProduceRecipe(null);
      await refreshData();
    } catch (err) {
      toast('Production Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const computeRecipeMetrics = (r: Recipe) => {
    let batchCost = 0;
    let maxBatches = Infinity;
    for (const ing of r.ingredients) {
      const p = products.find((x) => x.id === ing.ingredientId);
      if (!p) continue;
      batchCost += ing.quantity * p.costPrice;
      const availQty = scopedQty(p) + scopedAllocatedQty(p);
      const possibleBatches = ing.quantity > 0 ? availQty / ing.quantity : 0;
      if (possibleBatches < maxBatches) maxBatches = possibleBatches;
    }
    const maxYield =
      maxBatches === Infinity ? 0 : Math.floor(maxBatches * r.outputYieldQty);
    const unitCost = r.outputYieldQty > 0 ? batchCost / r.outputYieldQty : 0;
    const finished = products.find((p) => p.id === r.finishedProductId);
    const effectiveSellingPrice =
      r.sellingPrice ?? finished?.sellingPrice ?? Number(unitCost.toFixed(2));
    const unitProfit = Number((effectiveSellingPrice - unitCost).toFixed(2));
    const margin =
      effectiveSellingPrice > 0
        ? ((effectiveSellingPrice - unitCost) / effectiveSellingPrice) * 100
        : 0;
    return {
      batchCost,
      unitCost,
      maxYield,
      margin,
      finished,
      effectiveSellingPrice,
      unitProfit,
    };
  };

  const formatRecipeBranches = (r: Recipe) => {
    if (!r.branchIds || r.branchIds.length === 0) return 'All Branches';
    return r.branchIds
      .map((id) => branches.find((b) => b.id === id)?.name || id)
      .join(', ');
  };

  return (
    <div className="space-y-5">
      <ErpPageHeader
        title="Recipe Management & Costing"
        subtitle="Configure ingredient formulas, compute real-time unit costing and margin, inspect ingredient availability, and prepare product batches into store stock."
        badge={`${recipeKpis.total} Recipes`}
        actions={
          can('recipes', 'create') ? (
            <button
              type="button"
              onClick={openCreate}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] text-sm font-semibold text-white hover:opacity-95 whitespace-nowrap shadow-xs"
            >
              <Plus className="w-4 h-4" />
              Create Recipe
            </button>
          ) : undefined
        }
      />

      {/* 4 Recipe Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <ErpKpiCard
          label="Total Recipes"
          value={recipeKpis.total}
          icon={ChefHat}
          tone="primary"
          subtitle="Configured production formulas"
          active={activeTab === 'recipes' && recipeKpiFilter === 'ALL'}
          onClick={() => {
            setRecipeKpiFilter('ALL');
            setActiveTab('recipes');
          }}
        />
        <ErpKpiCard
          label="Active Recipes"
          value={recipeKpis.active}
          icon={CheckCircle2}
          tone="success"
          subtitle="Enabled for kitchen & bar prep"
          active={activeTab === 'recipes' && recipeKpiFilter === 'ACTIVE'}
          onClick={() => {
            setRecipeKpiFilter((prev) => (prev === 'ACTIVE' ? 'ALL' : 'ACTIVE'));
            setActiveTab('recipes');
          }}
        />
        <ErpKpiCard
          label="Costed Recipes"
          value={recipeKpis.costed}
          icon={Layers}
          tone="primary"
          subtitle="Live ingredient unit cost computed"
          active={activeTab === 'recipes' && recipeKpiFilter === 'COSTED'}
          onClick={() => {
            setRecipeKpiFilter((prev) => (prev === 'COSTED' ? 'ALL' : 'COSTED'));
            setActiveTab('recipes');
          }}
        />
        <ErpKpiCard
          label="Missing Ingredients"
          value={recipeKpis.missing}
          icon={AlertTriangle}
          tone={recipeKpis.missing > 0 ? 'warning' : 'success'}
          subtitle="Short on allocated or store stock"
          active={activeTab === 'recipes' && recipeKpiFilter === 'MISSING'}
          onClick={() => {
            setRecipeKpiFilter((prev) => (prev === 'MISSING' ? 'ALL' : 'MISSING'));
            setActiveTab('recipes');
          }}
        />
      </div>

      {/* Sub-navigation & Filters */}
      <div className="erp-card p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="flex items-center gap-1 p-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60">
            <button
              type="button"
              onClick={() => setActiveTab('recipes')}
              style={
                activeTab === 'recipes'
                  ? {backgroundColor: 'var(--brand-btn)', color: '#ffffff'}
                  : undefined
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                activeTab === 'recipes'
                  ? 'shadow-xs'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800'
              }`}
            >
              <ChefHat className="w-3.5 h-3.5" />
              Recipes ({filteredRecipes.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              style={
                activeTab === 'history'
                  ? {backgroundColor: 'var(--brand-btn)', color: '#ffffff'}
                  : undefined
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                activeTab === 'history'
                  ? 'shadow-xs'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Production History ({filteredProductions.length})
            </button>
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                activeTab === 'recipes'
                  ? 'Search recipes or output product...'
                  : 'Search production code, recipe, empty material...'
              }
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 focus:border-[var(--brand-primary)]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'recipes' && (
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800/60">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                style={
                  viewMode === 'table'
                    ? {backgroundColor: 'var(--brand-btn)', color: '#ffffff'}
                    : undefined
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold ${
                  viewMode === 'table' ? 'shadow-xs' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <TableIcon className="w-3.5 h-3.5" />
                Table
              </button>
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                style={
                  viewMode === 'cards'
                    ? {backgroundColor: 'var(--brand-btn)', color: '#ffffff'}
                    : undefined
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold ${
                  viewMode === 'cards' ? 'shadow-xs' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Cards
              </button>
            </div>
          )}

          {activeTab === 'history' && (
            <select
              aria-label="Filter production history by override mode"
              value={overrideFilter}
              onChange={(e) =>
                setOverrideFilter(e.target.value as 'ALL' | 'OVERRIDE' | 'STANDARD')
              }
              className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
            >
              <option value="ALL">All Production Runs</option>
              <option value="OVERRIDE">Manual Override Only</option>
              <option value="STANDARD">Standard Productions Only</option>
            </select>
          )}
          <BranchFilterSelect value={branchFilter} onChange={setBranchFilter} />
        </div>
      </div>

      {activeTab === 'recipes' && (
        <div className="space-y-3">
          <TablePaginationBar
            totalItems={pagination.totalItems}
            startRecord={pagination.startRecord}
            endRecord={pagination.endRecord}
            currentPage={pagination.currentPage}
            totalPages={pagination.totalPages}
            pageSize={pagination.pageSize}
            onPageSizeChange={pagination.setPageSize}
            onPageChange={pagination.setCurrentPage}
          />

          {viewMode === 'table' ? (
            <div className="erp-card overflow-hidden">
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <SortableTh label="Recipe" sortKey="name" sort={recipeSort.sort} onSort={recipeSort.toggleSort} />
                      <SortableTh label="Category" sortKey="category" sort={recipeSort.sort} onSort={recipeSort.toggleSort} />
                      <SortableTh label="Serving Size" sortKey="serving" sort={recipeSort.sort} onSort={recipeSort.toggleSort} align="right" />
                      <SortableTh label={`Cost (${currency})`} sortKey="cost" sort={recipeSort.sort} onSort={recipeSort.toggleSort} align="right" />
                      <SortableTh label={`Selling Price (${currency})`} sortKey="price" sort={recipeSort.sort} onSort={recipeSort.toggleSort} align="right" />
                      <SortableTh label="Profit Margin" sortKey="margin" sort={recipeSort.sort} onSort={recipeSort.toggleSort} align="right" />
                      <SortableTh label="Status" sortKey="status" sort={recipeSort.sort} onSort={recipeSort.toggleSort} />
                      <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagination.paginatedItems.map((r) => {
                      const {
                        unitCost,
                        maxYield,
                        margin,
                        finished,
                        effectiveSellingPrice,
                        unitProfit,
                      } = computeRecipeMetrics(r);
                      const quick = computeRecipeQuickStats(r);
                      const produceBranches =
                        r.branchIds && r.branchIds.length > 0
                          ? allowedBranches.filter((b) => r.branchIds!.includes(b.id))
                          : allowedBranches;

                      return (
                        <tr key={r.id}>
                          <td>
                            <button
                              type="button"
                              onClick={() => setBreakdownRecipe(r)}
                              className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline text-left"
                            >
                              {r.name}
                            </button>
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {r.ingredients.length} ingredients · Cap: {maxYield} {r.outputUnit}s
                            </div>
                          </td>
                          <td className="text-xs text-slate-700 dark:text-slate-300">
                            {getCategoryName(finished?.categoryId)}
                          </td>
                          <td className="text-right font-mono tabular-nums text-xs text-slate-900 dark:text-white">
                            {r.outputYieldQty} {r.outputUnit}
                          </td>
                          <td className="text-right font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-white">
                            {unitCost.toFixed(2)} {currency}
                          </td>
                          <td className="text-right font-mono tabular-nums text-xs font-bold text-[#2563EB] dark:text-blue-400">
                            {effectiveSellingPrice.toFixed(2)} {currency}
                          </td>
                          <td className="text-right font-mono tabular-nums text-xs">
                            <span
                              className={`font-semibold ${
                                unitProfit > 0.005
                                  ? 'text-[#10B981]'
                                  : unitProfit < -0.005
                                  ? 'text-[#EF4444]'
                                  : 'text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              {margin.toFixed(1)}% ({unitProfit >= 0 ? '+' : ''}
                              {unitProfit.toFixed(2)})
                            </span>
                          </td>
                          <td>
                            {quick.hasMissingIngredient ? (
                              <ErpStatusBadge label="Missing Ingredients" tone="warning" />
                            ) : r.isActive === false ? (
                              <ErpStatusBadge label="Inactive" tone="neutral" />
                            ) : (
                              <ErpStatusBadge label="Ready" tone="success" />
                            )}
                          </td>
                          <td className="text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setBreakdownRecipe(r)}
                                className="p-1.5 rounded-lg text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                title="Recipe Cost Breakdown & Ingredient Analysis"
                              >
                                <BarChart2 className="w-4 h-4" />
                              </button>
                              {canProduce && produceBranches.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setProduceRecipe(r);
                                    setBatchesCount('1');
                                    setProdBranchId(
                                      (branchFilter !== 'ALL' &&
                                      produceBranches.some((b) => b.id === branchFilter)
                                        ? branchFilter
                                        : '') ||
                                        produceBranches.find((b) => b.id === user?.branchId)?.id ||
                                        produceBranches[0]?.id ||
                                        ''
                                    );
                                    setManualOverride(false);
                                  }}
                                  style={{backgroundColor: 'var(--brand-btn)'}}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg text-white hover:opacity-95"
                                  title="Prepare product batch from raw materials into Products"
                                >
                                  <Play className="w-3 h-3" />
                                  Prepare
                                </button>
                              )}
                              {can('recipes', 'update') && (
                                <button
                                  type="button"
                                  onClick={() => openEdit(r)}
                                  className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  title="Edit recipe"
                                >
                                  <Edit2 className="w-4 h-4" />
                                </button>
                              )}
                              {can('recipes', 'delete') && (
                                <button
                                  type="button"
                                  onClick={() => void handleSoftDelete(r)}
                                  className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                                  title="Delete recipe"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredRecipes.length === 0 && (
                      <tr>
                        <td colSpan={8}>
                          <ErpEmptyState
                            icon={ChefHat}
                            title="No recipes match your filters"
                            description="Adjust search terms, KPI filter, or branch selection."
                          />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {pagination.paginatedItems.map((r) => {
                const {
                  unitCost,
                  maxYield,
                  margin,
                  finished,
                  effectiveSellingPrice,
                  unitProfit,
                } = computeRecipeMetrics(r);
                const produceBranches =
                  r.branchIds && r.branchIds.length > 0
                    ? allowedBranches.filter((b) => r.branchIds!.includes(b.id))
                    : allowedBranches;

                return (
                  <div
                    key={r.id}
                    className="erp-card p-5 flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] shrink-0">
                            <ChefHat className="w-5 h-5" />
                          </div>
                          <div>
                            <button
                              type="button"
                              onClick={() => setBreakdownRecipe(r)}
                              className="text-base font-bold text-[#2563EB] dark:text-blue-400 hover:underline text-left"
                            >
                              {r.name}
                            </button>
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                              Product: <strong>{finished?.name || r.finishedProductId}</strong> ·{' '}
                              Category: <span className="font-medium">{getCategoryName(finished?.categoryId)}</span>
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                              In Products: <strong>{finished ? scopedQty(finished) : 0} {finished?.unit || r.outputUnit}</strong> ·{' '}
                              Sell Price: <strong>{effectiveSellingPrice.toLocaleString()} {currency}</strong> ·{' '}
                              Yield: {r.outputYieldQty} {r.outputUnit} · Scope: {formatRecipeBranches(r)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setBreakdownRecipe(r)}
                            className="p-1.5 rounded-lg text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                            title="Cost Breakdown & Ingredient Analysis"
                          >
                            <BarChart2 className="w-4 h-4" />
                          </button>
                          {canProduce && produceBranches.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setProduceRecipe(r);
                                setBatchesCount('1');
                                setProdBranchId(
                                  (branchFilter !== 'ALL' &&
                                  produceBranches.some((b) => b.id === branchFilter)
                                    ? branchFilter
                                    : '') ||
                                    produceBranches.find((b) => b.id === user?.branchId)?.id ||
                                    produceBranches[0]?.id ||
                                    ''
                                );
                                setManualOverride(false);
                              }}
                              style={{backgroundColor: 'var(--brand-btn)'}}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg text-white hover:opacity-95"
                              title="Prepare product batch from raw materials into Products"
                            >
                              <Play className="w-3.5 h-3.5" />
                              Prepare
                            </button>
                          )}
                          {can('recipes', 'update') && (
                            <button
                              type="button"
                              onClick={() => openEdit(r)}
                              className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Edit recipe"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {can('recipes', 'delete') && (
                            <button
                              type="button"
                              onClick={() => void handleSoftDelete(r)}
                              className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                              title="Delete recipe"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="mt-4 rounded-[10px] border border-slate-200 dark:border-slate-800 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="py-2 px-3">Raw Material</th>
                              <th className="py-2 px-3 text-right">Per Batch</th>
                              <th className="py-2 px-3 text-right">Per {r.outputUnit}</th>
                              <th className="py-2 px-3 text-right">Allocated / Store</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-slate-900 dark:text-white">
                            {r.ingredients.map((ing, idx) => {
                              const p = products.find((x) => x.id === ing.ingredientId);
                              const perUnit = ing.quantity / r.outputYieldQty;
                              const storeAvail = p ? scopedQty(p) : 0;
                              const allocStats = p
                                ? getScopedAllocationStats(p)
                                : {count: 0, codes: [], approvedQty: 0, usedQty: 0, remainingQty: 0};
                              return (
                                <tr key={idx}>
                                  <td className="py-2 px-3 font-medium">
                                    {p?.name || ing.ingredientId}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                                    {ing.quantity} {ing.unit}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                                    {perUnit.toFixed(3)} {ing.unit}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono tabular-nums">
                                    <span className="text-[#2563EB] font-semibold">
                                      Alloc: {allocStats.remainingQty}
                                    </span>{' '}
                                    · Store: {storeAvail} {p?.unit}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-3 gap-3 text-xs">
                      <div>
                        <p className="text-slate-500 dark:text-slate-400">Remaining Capacity</p>
                        <p className="font-mono font-bold text-sm mt-0.5 tabular-nums text-[#2563EB]">
                          {maxYield} {r.outputUnit}s
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500 dark:text-slate-400">Cost / {r.outputUnit}</p>
                        <p className="font-mono font-semibold text-sm mt-0.5 tabular-nums text-slate-900 dark:text-white">
                          {unitCost.toFixed(2)} {currency}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500 dark:text-slate-400">Profit / Loss</p>
                        <p
                          className={`font-mono font-semibold text-sm mt-0.5 tabular-nums ${
                            unitProfit < -0.005
                              ? 'text-[#EF4444]'
                              : unitProfit > 0.005
                              ? 'text-[#10B981]'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {unitProfit > 0.005
                            ? `+${unitProfit.toFixed(2)} (${margin.toFixed(1)}%)`
                            : unitProfit < -0.005
                            ? `${unitProfit.toFixed(2)} Loss`
                            : '0.00 Break-Even'}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
              {filteredRecipes.length === 0 && (
                <div className="lg:col-span-2 erp-card">
                  <ErpEmptyState
                    icon={ChefHat}
                    title="No recipes found"
                    description="Adjust search terms or branch filter."
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Production History Tab (including Manual Override filter) */}
      {activeTab === 'history' && (
        <div className="space-y-3">
          <TablePaginationBar
            totalItems={historyPagination.totalItems}
            startRecord={historyPagination.startRecord}
            endRecord={historyPagination.endRecord}
            currentPage={historyPagination.currentPage}
            totalPages={historyPagination.totalPages}
            pageSize={historyPagination.pageSize}
            onPageSizeChange={historyPagination.setPageSize}
            onPageChange={historyPagination.setCurrentPage}
          />
          <div className="erp-card overflow-hidden">
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead>
                  <tr>
                    <SortableTh label="Production ID & Time" sortKey="code" sort={historySort.sort} onSort={historySort.toggleSort} />
                    <SortableTh label="Recipe & Finished Product" sortKey="recipe" sort={historySort.sort} onSort={historySort.toggleSort} />
                    <SortableTh label="Branch" sortKey="branch" sort={historySort.sort} onSort={historySort.toggleSort} />
                    <SortableTh label="Produced" sortKey="produced" sort={historySort.sort} onSort={historySort.toggleSort} align="right" />
                    <SortableTh label="Production Mode" sortKey="mode" sort={historySort.sort} onSort={historySort.toggleSort} />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Empty / Short Raw Materials
                    </th>
                    <SortableTh label="Prepared By" sortKey="actor" sort={historySort.sort} onSort={historySort.toggleSort} />
                  </tr>
                </thead>
                <tbody>
                  {historyPagination.paginatedItems.map((rec) => {
                    const br = branches.find((b) => b.id === rec.branchId);
                    return (
                      <tr key={rec.id} className="align-top">
                        <td className="font-mono text-xs text-slate-900 dark:text-white whitespace-nowrap">
                          <div className="font-bold">{rec.productionCode}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {new Date(rec.createdAt).toLocaleString()}
                          </div>
                        </td>
                        <td className="text-xs text-slate-900 dark:text-white">
                          <div className="font-semibold">{rec.finishedProductName}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Recipe: {rec.recipeName}
                          </div>
                        </td>
                        <td className="text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {br?.name || rec.branchId}
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs text-slate-900 dark:text-white whitespace-nowrap">
                          <div className="font-bold">
                            +{rec.unitsProduced} {rec.outputUnit}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {rec.batchesProduced} batch(es)
                          </div>
                        </td>
                        <td className="text-xs whitespace-nowrap">
                          {rec.manualOverride ? (
                            <ErpStatusBadge
                              label="Manual Override"
                              tone="warning"
                              icon={AlertTriangle}
                            />
                          ) : (
                            <ErpStatusBadge label="Standard" tone="success" />
                          )}
                        </td>
                        <td className="text-xs text-slate-900 dark:text-white">
                          {rec.emptyRawMaterials.length > 0 ? (
                            <div className="space-y-0.5">
                              {rec.emptyRawMaterials.map((m, idx) => (
                                <div
                                  key={idx}
                                  className="font-mono text-[11px] text-amber-700 dark:text-amber-300"
                                >
                                  {m.ingredientName}: avail {m.availableQty} / needed {m.neededQty}{' '}
                                  {m.unit} (short {m.shortageQty})
                                </div>
                              ))}
                              {rec.warningMessage && (
                                <div className="text-[11px] italic text-slate-500 dark:text-slate-400">
                                  {rec.warningMessage}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              Sufficient Available Raw Material
                            </span>
                          )}
                        </td>
                        <td className="text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {rec.actorName}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredProductions.length === 0 && (
                    <tr>
                      <td colSpan={7}>
                        <ErpEmptyState
                          icon={History}
                          title="No production history records match your filters"
                          description="Adjust search or override filter mode."
                        />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Recipe Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Recipe — ${editing.name}` : 'Create New Recipe'}
        subtitle="Enter Recipe & Product Name manually, pick a Product Category, and link raw material ingredients to auto-register into Products."
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Recipe Title &amp; Finished Product Name (Manual Entry)
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Classic Margherita Pizza, Fresh Mango Juice, Beef Burger"
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Product Category
              </label>
              <select
                required
                value={productCategoryId}
                onChange={(e) => setProductCategoryId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              >
                {productCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                {productCategoryId &&
                  !productCategories.some((c) => c.id === productCategoryId) && (
                    <option value={productCategoryId}>
                      {getCategoryName(productCategoryId)}
                    </option>
                  )}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Yield Quantity
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.1"
                  required
                  value={outputYieldQty}
                  onChange={(e) => setOutputYieldQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Yield Unit
                </label>
                <input
                  type="text"
                  required
                  value={outputUnit}
                  onChange={(e) => setOutputUnit(e.target.value)}
                  placeholder="Cup, Plate, Piece"
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Optional Branch Applicability */}
          <div className="rounded-xl border border-[var(--brand-primary)]/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-black dark:text-white">
                Branch Applicability (Optional)
              </span>
              {hasAllBranches && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-black dark:text-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyAllBranches}
                    onChange={(e) => setApplyAllBranches(e.target.checked)}
                  />
                  Apply to All Branches
                </label>
              )}
            </div>
            {!applyAllBranches && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {allowedBranches.map((b) => (
                  <label
                    key={b.id}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[var(--brand-primary)]/40 text-xs text-black dark:text-white cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                  >
                    <input
                      type="checkbox"
                      checked={selectedBranchIds.includes(b.id)}
                      onChange={() => toggleRecipeBranch(b.id)}
                    />
                    <span className="truncate font-medium">{b.name}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-black dark:text-white">
                Raw Material Ingredients
              </label>
              <button
                type="button"
                onClick={() =>
                  setIngredients((prev) => [
                    {
                      ingredientId: rawMaterialProducts[0]?.id || '',
                      quantity: 1,
                      unit: rawMaterialProducts[0]?.unit || 'KG',
                    },
                    ...prev,
                  ])
                }
                className="text-xs font-semibold hover:underline"
                style={{color: 'var(--brand-primary)'}}
              >
                + Add Ingredient
              </button>
            </div>
            {ingredients.length > 0 && (
              <div className="grid grid-cols-12 gap-2 px-1 text-[11px] font-semibold text-black dark:text-white">
                <span className="col-span-6">Raw Material</span>
                <span className="col-span-3">Quantity</span>
                <span className="col-span-2">Unit</span>
                <span className="col-span-1 text-center">Action</span>
              </div>
            )}
            {ingredients.map((ing, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={ing.ingredientId}
                  onChange={(e) => {
                    const p = products.find((x) => x.id === e.target.value);
                    setIngredients((prev) =>
                      prev.map((row, i) =>
                        i === idx
                          ? {
                              ...row,
                              ingredientId: e.target.value,
                              unit: p?.unit || row.unit,
                            }
                          : row
                      )
                    );
                  }}
                  className="col-span-6 px-3 py-2 text-xs rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                >
                  {rawMaterialProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku} · {p.costPrice.toLocaleString()} {currency}/{p.unit})
                    </option>
                  ))}
                  {ing.ingredientId &&
                    !rawMaterialProducts.some((p) => p.id === ing.ingredientId) &&
                    (() => {
                      const existingIng = products.find((x) => x.id === ing.ingredientId);
                      return (
                        <option value={ing.ingredientId}>
                          {existingIng ? `${existingIng.name} (${existingIng.sku})` : ing.ingredientId}
                        </option>
                      );
                    })()}
                </select>
                <input
                  type="number"
                  step="0.001"
                  min="0.001"
                  required
                  value={ing.quantity}
                  onChange={(e) =>
                    setIngredients((prev) =>
                      prev.map((row, i) =>
                        i === idx ? {...row, quantity: Number(e.target.value)} : row
                      )
                    )
                  }
                  className="col-span-3 px-3 py-2 text-xs font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
                <span className="col-span-2 text-xs font-mono text-black dark:text-white">
                  {ing.unit}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setIngredients((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="col-span-1 p-1.5 text-black dark:text-white hover:text-red-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          {/* Calculated Ingredient Cost & Editable Selling Price with Live Profit/Loss */}
          <div className="rounded-xl border border-[var(--brand-primary)] bg-slate-50/70 dark:bg-slate-800/50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--brand-primary)]/20 pb-2.5">
              <div>
                <p className="text-xs font-bold text-black dark:text-white">
                  Calculated Selling Cost (From Ingredient Purchase Costs)
                </p>
                <p className="text-[11px] font-mono tabular-nums text-black/80 dark:text-white/80">
                  Batch Cost: {modalIngredientStats.batchCost.toLocaleString()} {currency} · Suggested Cost / {outputUnit}:{' '}
                  <strong>
                    {modalIngredientStats.unitCost.toFixed(2)} {currency}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSellingPriceManual(false);
                  setMarkupPercent('');
                  setSellingPriceInput(
                    modalIngredientStats.unitCost > 0
                      ? modalIngredientStats.unitCost.toFixed(2)
                      : '0'
                  );
                }}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-[var(--brand-primary)] text-black dark:text-white hover:bg-white dark:hover:bg-slate-700 whitespace-nowrap"
              >
                Use Cost Price ({modalIngredientStats.unitCost.toFixed(2)})
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Adjust by % (Optional)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    step="0.1"
                    min="-99"
                    value={markupPercent}
                    onChange={(e) => {
                      const val = e.target.value;
                      setMarkupPercent(val);
                      if (val.trim() !== '' && Number.isFinite(Number(val))) {
                        const pct = Number(val);
                        const nextPrice = Math.max(
                          0,
                          modalIngredientStats.unitCost +
                            (modalIngredientStats.unitCost * pct) / 100
                        );
                        setSellingPriceManual(true);
                        setSellingPriceInput(nextPrice.toFixed(2));
                      }
                    }}
                    placeholder="e.g. 30"
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-900 text-black dark:text-white"
                  />
                  <span className="text-xs font-mono font-bold text-black dark:text-white">%</span>
                </div>
                <p className="text-[10.5px] font-mono text-black/75 dark:text-white/75 mt-1">
                  {markupPercent.trim() !== '' && Number.isFinite(Number(markupPercent))
                    ? `${modalIngredientStats.unitCost.toFixed(2)} + ${markupPercent}% = ${sellingPriceInput} ${currency}`
                    : 'Clear % to edit price manually'}
                </p>
              </div>
              <div className="sm:col-span-4">
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Selling Price ({currency} / {outputUnit})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={sellingPriceInput}
                  onChange={(e) => {
                    setMarkupPercent('');
                    setSellingPriceManual(true);
                    setSellingPriceInput(e.target.value);
                  }}
                  placeholder={`Suggested: ${modalIngredientStats.unitCost.toFixed(2)}`}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-900 text-black dark:text-white"
                />
              </div>

              <div className="sm:col-span-4">

              {(() => {
                const raw = sellingPriceInput.trim();
                const parsed = Number(raw);
                if (!raw || !Number.isFinite(parsed) || parsed < 0) {
                  return (
                    <div className="rounded-xl border border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-200">
                      Price cleared — enter a manual selling price to view Profit / Loss (Calculated Cost: {modalIngredientStats.unitCost.toFixed(2)} {currency}).
                    </div>
                  );
                }
                const unitDiff = Number((parsed - modalIngredientStats.unitCost).toFixed(2));
                const batchDiff = Number((unitDiff * modalIngredientStats.yieldNum).toFixed(2));
                const marginPct = parsed > 0 ? (unitDiff / parsed) * 100 : 0;
                if (unitDiff > 0.005) {
                  return (
                    <div className="rounded-xl border border-emerald-300 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/30 px-3 py-2 text-xs font-mono tabular-nums text-emerald-900 dark:text-emerald-200">
                      <div className="font-bold">
                        Profit: +{unitDiff.toFixed(2)} {currency} / {outputUnit}
                      </div>
                      <div className="text-[11px]">
                        Batch: +{batchDiff.toFixed(2)} {currency} · {marginPct.toFixed(1)}% margin
                      </div>
                    </div>
                  );
                }
                if (unitDiff < -0.005) {
                  return (
                    <div className="rounded-xl border border-red-300 bg-red-50/70 dark:border-red-800 dark:bg-red-950/30 px-3 py-2 text-xs font-mono tabular-nums text-red-900 dark:text-red-200">
                      <div className="font-bold">
                        Loss: {unitDiff.toFixed(2)} {currency} / {outputUnit}
                      </div>
                      <div className="text-[11px]">
                        Batch: {batchDiff.toFixed(2)} {currency} (below ingredient cost)
                      </div>
                    </div>
                  );
                }
                return (
                  <div className="rounded-xl border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-black dark:text-white">
                    <div className="font-bold">Break-Even: 0.00 {currency}</div>
                    <div className="text-[11px] opacity-80">Selling at exact ingredient cost</div>
                  </div>
                );
              })()}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-black dark:text-white mb-1">
              Production Notes
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
            />
          </div>

          {!editing && canProduce && (
            <div className="rounded-xl border border-[var(--brand-primary)]/50 bg-[var(--brand-primary)]/5 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Prepare Initial Batches Now (Optional)
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={initialBatches}
                  onChange={(e) => setInitialBatches(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
                <p className="text-[11px] text-black dark:text-white mt-1">
                  Leave 0 to configure only. Values &gt; 0 immediately deduct Available Raw Material and add produced units to Products.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Target Branch for Initial Preparation
                </label>
                {(() => {
                  const initOpts = applyAllBranches
                    ? allowedBranches
                    : allowedBranches.filter((b) => selectedBranchIds.includes(b.id));
                  const effectiveVal =
                    initOpts.find((b) => b.id === initialBranchId)?.id || initOpts[0]?.id || '';
                  return (
                    <select
                      value={effectiveVal}
                      onChange={(e) => setInitialBranchId(e.target.value)}
                      disabled={initOpts.length <= 1}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white disabled:opacity-75"
                    >
                      {initOpts.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  );
                })()}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-5 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50"
            >
              {saving ? 'Saving...' : editing ? 'Save Recipe' : 'Create Recipe'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Manual Production / Prepare Recipe Batch Modal */}
      <Modal
        open={Boolean(produceRecipe)}
        onClose={() => setProduceRecipe(null)}
        title="Prepare Recipe Batch into Products"
        subtitle={produceRecipe?.name}
        size="md"
      >
        {produceRecipe && (() => {
          const finished = products.find((p) => p.id === produceRecipe.finishedProductId);
          const batchNum = Math.max(0, Number(batchesCount || 0));
          const producedUnits = Number((produceRecipe.outputYieldQty * batchNum).toFixed(4));
          const currentProdStock = finished?.branchStocks?.[prodBranchId] ?? 0;
          const afterProdStock = Number((currentProdStock + producedUnits).toFixed(4));
          return (
            <form onSubmit={handleProduce} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Number of Batches (1 batch = {produceRecipe.outputYieldQty}{' '}
                  {produceRecipe.outputUnit})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  value={batchesCount}
                  onChange={(e) => setBatchesCount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
                {batchNum > 0 && (
                  <div className="mt-2.5 p-3 rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50 dark:bg-slate-800/60 text-xs text-black dark:text-white space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--brand-primary)]/20 pb-2">
                      <div>
                        <p className="font-bold" style={{color: 'var(--brand-primary)'}}>
                          Finished Product: {finished?.name || produceRecipe.finishedProductId}
                        </p>
                        <p className="text-[11px] font-mono">
                          SKU: {finished?.sku || '—'} · Barcode: {finished?.barcode || '—'} ·{' '}
                          {getCategoryName(finished?.categoryId)}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        Products Stock: {currentProdStock} → {afterProdStock} {produceRecipe.outputUnit} (+{producedUnits})
                      </span>
                    </div>
                    <p className="text-[11px] font-semibold">
                      Raw Materials Deducted (Available Raw Material Only — Store Stock Is Never Reduced):
                    </p>
                    {(() => {
                      const targetBranchForGap =
                        prodBranchId ||
                        allowedBranches.find((b) => b.id === user?.branchId)?.id ||
                        allowedBranches[0]?.id ||
                        '';
                      const gapExists = produceRecipe.ingredients.some((ing) => {
                        const p = products.find((x) => x.id === ing.ingredientId && !x.deletedAt);
                        if (!p) return true;
                        const needed = Number((ing.quantity * batchNum).toFixed(4));
                        const activeAllocs = allocations.filter(
                          (a) =>
                            a.status === 'ACTIVE' &&
                            a.productId === ing.ingredientId &&
                            (!targetBranchForGap || a.branchId === targetBranchForGap)
                        );
                        const allocRem = Number(
                          activeAllocs.reduce((s, a) => s + a.remainingQty, 0).toFixed(4)
                        );
                        return activeAllocs.length === 0 || allocRem <= 0 || allocRem + 0.0001 < needed;
                      });
                      const effectiveOverride = manualOverride && gapExists;
                      return produceRecipe.ingredients.map((ing, idx) => {
                        const p = products.find((x) => x.id === ing.ingredientId);
                        const needed = Number((ing.quantity * batchNum).toFixed(4));
                        const activeAllocs = allocations.filter(
                          (a) =>
                            a.status === 'ACTIVE' &&
                            a.productId === ing.ingredientId &&
                            a.branchId === prodBranchId
                        );
                        const approvedSum = Number(
                          activeAllocs.reduce((s, a) => s + a.allocatedQty, 0).toFixed(4)
                        );
                        const usedSum = Number(
                          activeAllocs.reduce((s, a) => s + a.usedQty, 0).toFixed(4)
                        );
                        const allocRem = Number(
                          activeAllocs.reduce((s, a) => s + a.remainingQty, 0).toFixed(4)
                        );
                        const short = !effectiveOverride && allocRem + 0.0001 < needed;
                        const isEmptyOverride = effectiveOverride && allocRem + 0.0001 < needed;
                        const allocRemAfter = Math.max(0, Number((allocRem - needed).toFixed(4)));
                        const allocCodes = activeAllocs.map((a) => a.allocationCode).join(', ');
                        return (
                          <div key={idx} className="space-y-0.5 text-[11px] border-t border-[var(--brand-primary)]/10 pt-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold">
                                {p?.name || ing.ingredientId}{' '}
                                <span className="font-mono font-normal">
                                  ({allocCodes || p?.id || ing.ingredientId})
                                </span>
                              </span>
                              <span
                                className={
                                  short
                                    ? 'text-red-600 dark:text-red-400 font-bold font-mono'
                                    : isEmptyOverride
                                    ? 'text-amber-600 dark:text-amber-400 font-bold font-mono'
                                    : 'font-mono font-semibold'
                                }
                              >
                                -{needed} {ing.unit}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] text-black/80 dark:text-white/80">
                              <span>
                                SKU: {p?.sku || '—'} · Barcode: {p?.barcode || '—'} · {getCategoryName(p?.categoryId)}
                              </span>
                              <span>
                                {activeAllocs.length > 0
                                  ? `App: ${approvedSum} · Used: ${usedSum} · Avail: ${allocRem} → ${allocRemAfter} ${ing.unit}`
                                  : `Available Raw Material: 0 ${ing.unit} (Empty)`}
                                {isEmptyOverride && ' · Override'}
                              </span>
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Branch Store
                </label>
                {(() => {
                  const modalBranches =
                    produceRecipe.branchIds && produceRecipe.branchIds.length > 0
                      ? allowedBranches.filter((b) => produceRecipe.branchIds!.includes(b.id))
                      : allowedBranches;
                  return (
                    <>
                      <select
                        value={prodBranchId}
                        onChange={(e) => setProdBranchId(e.target.value)}
                        disabled={modalBranches.length <= 1}
                        className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white disabled:opacity-80"
                      >
                        {modalBranches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                      {modalBranches.length === 1 && (
                        <p className="text-[11px] text-black/80 dark:text-white/80 mt-1">
                          Scoped to your permitted branch for this recipe.
                        </p>
                      )}
                    </>
                  );
                })()}
              </div>
              {canSpecial('manualRecipeOverride') && (() => {
                const targetBranch =
                  prodBranchId ||
                  allowedBranches.find((b) => b.id === user?.branchId)?.id ||
                  allowedBranches[0]?.id ||
                  '';
                const checkCount = Number(batchesCount) > 0 ? Number(batchesCount) : 1;
                const emptyIngNames = produceRecipe.ingredients
                  .filter((ing) => {
                    const ingProd = products.find((p) => p.id === ing.ingredientId && !p.deletedAt);
                    if (!ingProd) return true;
                    const needed = Number((ing.quantity * checkCount).toFixed(4));
                    const activeAllocs = allocations.filter(
                      (a) =>
                        a.status === 'ACTIVE' &&
                        a.productId === ing.ingredientId &&
                        (!targetBranch || a.branchId === targetBranch)
                    );
                    const allocAvail = Number(
                      activeAllocs.reduce((s, a) => s + a.remainingQty, 0).toFixed(4)
                    );
                    return activeAllocs.length === 0 || allocAvail <= 0 || allocAvail + 0.0001 < needed;
                  })
                  .map((ing) => products.find((p) => p.id === ing.ingredientId)?.name || ing.ingredientId);
                const hasAvailableRawMaterialGap = emptyIngNames.length > 0;
                const effectiveOverride = manualOverride && hasAvailableRawMaterialGap;
                const finishedProd = products.find((p) => p.id === produceRecipe.finishedProductId);

                return (
                  <div className="space-y-1.5">
                    <label
                      className={`flex items-center gap-2 text-xs text-black dark:text-white ${
                        hasAvailableRawMaterialGap
                          ? 'cursor-pointer'
                          : 'cursor-not-allowed opacity-60'
                      }`}
                      title={
                        hasAvailableRawMaterialGap
                          ? 'Click to enable or disable Manual Override for empty/insufficient Available Raw Material'
                          : 'Disabled because all required ingredients currently exist sufficiently in Available Raw Material'
                      }
                    >
                      <input
                        type="checkbox"
                        disabled={!hasAvailableRawMaterialGap}
                        checked={effectiveOverride}
                        onChange={(e) => setManualOverride(e.target.checked)}
                      />
                      Manual Override (allow production even if Available Raw Material is empty/warns)
                    </label>
                    {!hasAvailableRawMaterialGap && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Not clickable: all recipe ingredients currently exist sufficiently in Available Raw Material.
                      </p>
                    )}
                    {effectiveOverride && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30 px-3 py-2 text-[11px] font-medium text-amber-900 dark:text-amber-200">
                        Notice: Preparing <strong>{finishedProd?.name || produceRecipe.name}</strong>{' '}
                        with empty/insufficient Raw Materials:{' '}
                        <strong>{emptyIngNames.join(', ')}</strong>. Main store &amp; future restocks
                        will NOT be deducted for this override run.
                      </div>
                    )}
                  </div>
                );
              })()}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProduceRecipe(null)}
                  className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  style={{backgroundColor: 'var(--brand-btn)'}}
                  className="px-5 py-2 text-sm font-semibold rounded-xl text-white"
                >
                  {saving ? 'Preparing...' : 'Prepare into Products'}
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>

      {/* Recipe Cost Breakdown & Ingredient Analysis Modal */}
      <RecipeBreakdownModal
        recipe={breakdownRecipe}
        onClose={() => setBreakdownRecipe(null)}
        products={products}
        allocations={allocations}
        branchFilter={branchFilter}
        hasAllBranches={hasAllBranches}
        allowedBranchIds={effectiveAllowedBranchIds}
        currency={currency}
        onPrepare={
          canProduce
            ? (r) => {
                const produceBranches =
                  r.branchIds && r.branchIds.length > 0
                    ? allowedBranches.filter((b) => r.branchIds!.includes(b.id))
                    : allowedBranches;
                setProduceRecipe(r);
                setBatchesCount('1');
                setProdBranchId(
                  (branchFilter !== 'ALL' &&
                  produceBranches.some((b) => b.id === branchFilter)
                    ? branchFilter
                    : '') ||
                    produceBranches.find((b) => b.id === user?.branchId)?.id ||
                    produceBranches[0]?.id ||
                    ''
                );
                setManualOverride(false);
              }
            : undefined
        }
      />
    </div>
  );
};
