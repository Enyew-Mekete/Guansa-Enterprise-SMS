import React, {useEffect, useMemo, useState} from 'react';
import {createPortal, flushSync} from 'react-dom';
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  Edit2,
  ImagePlus,
  Package,
  Plus,
  Power,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {api, getErrorMessage} from '../lib/api.ts';
import {parseExcelOrCsvFile} from '../lib/exportUtils.ts';
import {
  findDuplicateProductByBarcode,
  findDuplicateProductBySku,
  normalizeBarcode,
  normalizeSku,
  suggestNextUniqueBarcode,
  suggestNextUniqueSku,
} from '../lib/productCodeUtils.ts';
import type {Product} from '../types/index.ts';
import {BarcodeSvg, QrCodeImg} from '../components/ui/BarcodeDisplay.tsx';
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
import {ExportToolbar} from '../components/ui/ExportToolbar.tsx';
import {Modal} from '../components/ui/Modal.tsx';
import {
  TablePaginationBar,
  useTablePagination,
} from '../components/ui/TablePagination.tsx';

export const ProductsPage: React.FC = () => {
  const {user, data, isOnline, can, refreshData, queueOfflineAction} = useAuth();
  const {toast, confirm} = useToast();
  const {branchFilter, setBranchFilter, allowedBranches, hasAllBranches} =
    useBranchFilter();

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [stockFilter, setStockFilter] = useState<
    'ALL' | 'ACTIVE_STATUS' | 'LOW' | 'OUT' | 'OVERRIDE'
  >('ALL');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [labelProduct, setLabelProduct] = useState<Product | null>(null);
  const [printingLabelProduct, setPrintingLabelProduct] = useState<Product | null>(null);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importRows, setImportRows] = useState<Array<Record<string, unknown>>>([]);
  const [saving, setSaving] = useState(false);

  const [sourceMaterialId, setSourceMaterialId] = useState('');
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [unit, setUnit] = useState('Piece');
  const [variant, setVariant] = useState('');
  const [costPrice, setCostPrice] = useState('0');
  const [sellingPrice, setSellingPrice] = useState('0');
  const [reorderLevel, setReorderLevel] = useState('10');
  const [currentQty, setCurrentQty] = useState('0');
  const [branchId, setBranchId] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [trackExpiry, setTrackExpiry] = useState(false);
  const [isFinishedGood, setIsFinishedGood] = useState(true);
  const [allowDirectSale, setAllowDirectSale] = useState(true);
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [externalAliasesText, setExternalAliasesText] = useState('');

  const products = data?.products || [];
  const categories = data?.categories || [];
  const branches = data?.branches || [];
  const allocations = data?.allocations || [];
  const currency = data?.config?.company?.currency || 'ETB';

  const productCategories = useMemo(() => {
    const list = categories.filter((c) => c.categoryType !== 'RAW_MATERIAL');
    return list.length > 0 ? list : categories;
  }, [categories]);

  const catalogProducts = useMemo(
    () => products.filter((p) => p.isFinishedGood || Boolean(p.allowDirectSale)),
    [products]
  );

  const availableRawMaterials = useMemo(() => {
    const rawMats = products.filter((p) => !p.isFinishedGood && !p.deletedAt);
    const activeAllocMap = new Map<string, number>();
    for (const a of allocations) {
      if (a.status !== 'ACTIVE') continue;
      if (branchFilter !== 'ALL' && a.branchId !== branchFilter) continue;
      if (
        branchFilter === 'ALL' &&
        !hasAllBranches &&
        !allowedBranches.some((b) => b.id === a.branchId)
      ) {
        continue;
      }
      activeAllocMap.set(
        a.productId,
        Number(((activeAllocMap.get(a.productId) || 0) + a.remainingQty).toFixed(4))
      );
    }

    return rawMats.map((m) => {
      const storeQty =
        branchFilter !== 'ALL'
          ? m.branchStocks?.[branchFilter] ?? 0
          : hasAllBranches
          ? m.currentQty
          : allowedBranches.reduce((s, b) => s + (m.branchStocks?.[b.id] ?? 0), 0);
      const allocRem = activeAllocMap.get(m.id) || 0;
      return {
        product: m,
        allocRem,
        storeQty,
        hasActiveAlloc: allocRem > 0,
      };
    });
  }, [products, allocations, branchFilter, hasAllBranches, allowedBranches]);

  const getScopedQty = (p: Product) => {
    if (branchFilter !== 'ALL') {
      return p.branchStocks?.[branchFilter] ?? 0;
    }
    if (hasAllBranches) return p.currentQty;
    return allowedBranches.reduce(
      (sum, b) => sum + (p.branchStocks?.[b.id] ?? 0),
      0
    );
  };

  const getBranchLabel = (p: Product) => {
    if (branchFilter !== 'ALL') {
      return branches.find((b) => b.id === branchFilter)?.name || branchFilter;
    }
    const activeBranchIds = Object.keys(p.branchStocks || {});
    if (activeBranchIds.length === 0) return 'Unassigned';
    if (activeBranchIds.length === 1) {
      return branches.find((b) => b.id === activeBranchIds[0])?.name || activeBranchIds[0];
    }
    return `${activeBranchIds.length} Branches`;
  };

  useEffect(() => {
    const onAfterPrint = () => {
      document.body.removeAttribute('data-print-mode');
      setPrintingLabelProduct(null);
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
      document.body.removeAttribute('data-print-mode');
    };
  }, []);

  const handlePrintSingleLabel = (p: Product) => {
    flushSync(() => {
      setPrintingLabelProduct(p);
    });
    document.body.setAttribute('data-print-mode', 'single-label');
    window.print();
    window.setTimeout(() => {
      document.body.removeAttribute('data-print-mode');
      setPrintingLabelProduct(null);
    }, 1000);
  };

  const scopedCatalog = useMemo(
    () =>
      catalogProducts.filter((p) => {
        if (branchFilter !== 'ALL') return hasProductInBranch(p, branchFilter);
        if (!hasAllBranches) return allowedBranches.some((b) => hasProductInBranch(p, b.id));
        return true;
      }),
    [catalogProducts, branchFilter, hasAllBranches, allowedBranches]
  );

  const summary = useMemo(() => {
    const total = scopedCatalog.length;
    const active = scopedCatalog.filter((p) => p.status === 'ACTIVE').length;
    const low = scopedCatalog.filter((p) => {
      const q = getScopedQty(p);
      return q > 0 && q <= p.reorderLevel;
    }).length;
    const out = scopedCatalog.filter((p) => getScopedQty(p) <= 0).length;
    return {total, active, low, out};
  }, [scopedCatalog, branchFilter, hasAllBranches, allowedBranches]);

  const overrideProductIds = useMemo(() => {
    const ids = new Set<string>();
    for (const rec of data?.recipeProductions || []) {
      if (!rec.manualOverride) continue;
      if (branchFilter !== 'ALL' && rec.branchId !== branchFilter) continue;
      if (
        branchFilter === 'ALL' &&
        !hasAllBranches &&
        !allowedBranches.some((b) => b.id === rec.branchId)
      ) {
        continue;
      }
      ids.add(rec.finishedProductId);
    }
    return ids;
  }, [data?.recipeProductions, branchFilter, hasAllBranches, allowedBranches]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedCatalog.filter((p) => {
      const qty = getScopedQty(p);
      if (catFilter !== 'ALL' && p.categoryId !== catFilter) return false;
      if (stockFilter === 'ACTIVE_STATUS' && p.status !== 'ACTIVE') return false;
      if (stockFilter === 'LOW' && (qty > p.reorderLevel || qty <= 0)) return false;
      if (stockFilter === 'OUT' && qty > 0) return false;
      if (stockFilter === 'OVERRIDE' && !overrideProductIds.has(p.id)) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.variant.toLowerCase().includes(q) ||
        Boolean(p.externalAliases?.some((a) => a.toLowerCase().includes(q)))
      );
    });
  }, [
    scopedCatalog,
    search,
    catFilter,
    stockFilter,
    overrideProductIds,
    branchFilter,
    hasAllBranches,
    allowedBranches,
  ]);

  const sortAccessors = useMemo(
    () => ({
      name: (p: Product) => p.name,
      sku: (p: Product) => p.sku,
      barcode: (p: Product) => p.barcode,
      category: (p: Product) => categories.find((c) => c.id === p.categoryId)?.name || '',
      branch: (p: Product) => getBranchLabel(p),
      costPrice: (p: Product) => p.costPrice,
      sellingPrice: (p: Product) => p.sellingPrice,
      qty: (p: Product) => getScopedQty(p),
      reorderLevel: (p: Product) => p.reorderLevel,
      status: (p: Product) => p.status,
    }),
    [categories, branches, branchFilter, hasAllBranches, allowedBranches]
  );

  const {sortedItems, sort, toggleSort} = useSortableData(filtered, sortAccessors);
  const pagination = useTablePagination(sortedItems);

  const defaultBranchId =
    (branchFilter !== 'ALL' ? branchFilter : '') ||
    allowedBranches.find((b) => b.id === user?.branchId)?.id ||
    allowedBranches[0]?.id ||
    user?.branchId ||
    'branch-bole';

  const duplicateSkuProduct = useMemo(() => {
    if (!sku.trim()) return undefined;
    return findDuplicateProductBySku(products, sku, editing?.id);
  }, [products, sku, editing]);

  const duplicateBarcodeProduct = useMemo(() => {
    if (!barcode.trim()) return undefined;
    return findDuplicateProductByBarcode(products, barcode, editing?.id);
  }, [products, barcode, editing]);

  const openCreate = () => {
    const initialSku = suggestNextUniqueSku(products);
    const initialBarcode = suggestNextUniqueBarcode(products);
    const defaultMat =
      availableRawMaterials.find((r) => r.hasActiveAlloc || r.storeQty > 0)?.product ||
      availableRawMaterials[0]?.product;

    setEditing(null);
    setSourceMaterialId(defaultMat?.id || '');
    setName(defaultMat?.name || '');
    setSku(initialSku);
    setBarcode(initialBarcode);
    setCategoryId(productCategories[0]?.id || 'cat-food');
    setUnit(defaultMat?.unit || 'Piece');
    setVariant('');
    setCostPrice(String(defaultMat?.costPrice ?? 0));
    setSellingPrice('0');
    setReorderLevel(String(data?.config?.notifications?.defaultReorderLevel ?? 10));
    setCurrentQty('0');
    setBranchId(defaultBranchId);
    setImageUrl('');
    setTrackExpiry(false);
    setIsFinishedGood(true);
    setAllowDirectSale(true);
    setStatus('ACTIVE');
    setExternalAliasesText('');
    setModalOpen(true);

    if (isOnline) {
      api
        .get<{sku: string; barcode: string}>('/products/next-codes')
        .then((res) => {
          if (res.data?.sku) {
            setSku((prev) => (prev === initialSku ? res.data.sku : prev));
          }
          if (res.data?.barcode) {
            setBarcode((prev) => (prev === initialBarcode ? res.data.barcode : prev));
          }
        })
        .catch(() => {});
    }
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    const matchedRaw = availableRawMaterials.find(
      (r) => r.product.id === p.id || r.product.name.toLowerCase() === p.name.toLowerCase()
    );
    setSourceMaterialId(matchedRaw ? matchedRaw.product.id : '__existing__');
    setName(p.name);
    setSku(p.sku);
    setBarcode(p.barcode);
    setCategoryId(p.categoryId);
    setUnit(p.unit);
    setVariant(p.variant);
    setCostPrice(String(p.costPrice));
    setSellingPrice(String(p.sellingPrice));
    setReorderLevel(String(p.reorderLevel));
    setCurrentQty(String(getScopedQty(p)));
    setBranchId(defaultBranchId);
    setImageUrl(p.imageUrl || '');
    setTrackExpiry(p.trackExpiry);
    setIsFinishedGood(p.isFinishedGood);
    setAllowDirectSale(Boolean(p.allowDirectSale));
    setStatus(p.status);
    setExternalAliasesText((p.externalAliases || []).join(', '));
    setModalOpen(true);
  };

  const handleSuggestNextSku = () => {
    setSku(suggestNextUniqueSku(products, undefined, editing?.id));
  };

  const handleSuggestNextBarcode = () => {
    setBarcode(suggestNextUniqueBarcode(products, undefined, editing?.id));
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setImageUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedSku = normalizeSku(sku);
    const cleanedBarcode = normalizeBarcode(barcode);
    if (!cleanedSku) {
      toast('Validation Error', 'SKU is required.', 'error');
      return;
    }
    if (!cleanedBarcode) {
      toast('Validation Error', 'Barcode is required.', 'error');
      return;
    }
    const skuDup = findDuplicateProductBySku(products, cleanedSku, editing?.id);
    if (skuDup) {
      toast('Duplicate SKU', `SKU "${cleanedSku}" is already used by "${skuDup.name}" across branches.`, 'error');
      return;
    }
    const barcodeDup = findDuplicateProductByBarcode(products, cleanedBarcode, editing?.id);
    if (barcodeDup) {
      toast('Duplicate Barcode', `Barcode "${cleanedBarcode}" is already used by "${barcodeDup.name}" (${barcodeDup.sku}) across branches.`, 'error');
      return;
    }

    setSaving(true);
    const payload = {
      sourceMaterialId: sourceMaterialId && sourceMaterialId !== '__existing__' ? sourceMaterialId : undefined,
      name: name.trim(),
      sku: cleanedSku,
      barcode: cleanedBarcode,
      categoryId,
      unit,
      variant,
      costPrice: Number(costPrice),
      sellingPrice: Number(sellingPrice),
      reorderLevel: Number(reorderLevel),
      currentQty: Number(currentQty),
      branchId,
      imageUrl: imageUrl || undefined,
      trackExpiry,
      isFinishedGood,
      allowDirectSale,
      externalAliases: externalAliasesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      status,
    };

    try {
      if (!isOnline && !editing) {
        const offlineId = `prod-off-${Date.now()}`;
        queueOfflineAction('CREATE_PRODUCT', {...payload, id: offlineId}, (prev) => ({
          ...prev,
          products: [
            {
              id: offlineId,
              name: payload.name,
              sku: payload.sku.toUpperCase(),
              barcode: payload.barcode,
              categoryId: payload.categoryId,
              unit: payload.unit,
              variant: payload.variant,
              costPrice: payload.costPrice,
              sellingPrice: payload.sellingPrice,
              reorderLevel: payload.reorderLevel,
              currentQty: payload.currentQty,
              branchStocks: {[payload.branchId]: payload.currentQty},
              imageUrl: payload.imageUrl,
              trackExpiry: payload.trackExpiry,
              isFinishedGood: payload.isFinishedGood,
              allowDirectSale: payload.allowDirectSale,
              status: 'ACTIVE',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
              deletedAt: null,
            },
            ...prev.products,
          ],
        }));
        toast('Saved Offline', `${name} queued locally and will sync when online.`, 'warning');
        setModalOpen(false);
        return;
      }

      if (editing) {
        await api.put(`/products/${editing.id}`, payload);
        toast('Product Updated', `${name} updated successfully.`, 'success');
      } else {
        await api.post('/products', payload);
        toast('Product Registered', `${name} added to inventory catalog.`, 'success');
      }
      setModalOpen(false);
      await refreshData();
    } catch (err) {
      toast('Save Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSoftDelete = async (p: Product) => {
    const ok = await confirm({
      title: 'Confirm Delete Product',
      message: `Are you sure you want to delete "${p.name}" (${p.sku})? Historical sales and audit trails will remain intact.`,
      confirmLabel: 'Confirm Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/products/${p.id}`);
      toast('Product Deleted', `"${p.name}" moved to archive.`, 'success');
      setSelectedIds((prev) => prev.filter((id) => id !== p.id));
      await refreshData();
    } catch (err) {
      toast('Delete Failed', getErrorMessage(err), 'error');
    }
  };

  const handleBulkStatus = async (nextStatus: 'ACTIVE' | 'INACTIVE') => {
    if (selectedIds.length === 0) return;
    setSaving(true);
    try {
      await Promise.all(selectedIds.map((id) => api.put(`/products/${id}`, {status: nextStatus})));
      toast(
        'Bulk Status Updated',
        `Updated ${selectedIds.length} product(s) to ${nextStatus}.`,
        'success'
      );
      setSelectedIds([]);
      await refreshData();
    } catch (err) {
      toast('Bulk Update Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    const ok = await confirm({
      title: 'Bulk Delete Products',
      message: `Archive ${selectedIds.length} selected product(s)? Historical sales and audit trails remain intact.`,
      confirmLabel: 'Delete Selected',
      variant: 'danger',
    });
    if (!ok) return;
    setSaving(true);
    try {
      await Promise.all(selectedIds.map((id) => api.delete(`/products/${id}`)));
      toast('Products Archived', `Removed ${selectedIds.length} product(s).`, 'success');
      setSelectedIds([]);
      await refreshData();
    } catch (err) {
      toast('Bulk Delete Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const rows = await parseExcelOrCsvFile(file);
    setImportRows(rows);
  };

  const handleRunImport = async () => {
    if (importRows.length === 0) return;
    setSaving(true);
    try {
      const res = await api.post<{imported: number; skippedDuplicates?: number}>(
        '/products/import',
        {items: importRows, branchId: defaultBranchId}
      );
      const skippedNote = res.data.skippedDuplicates
        ? ` (${res.data.skippedDuplicates} duplicate SKU/barcode rows skipped)`
        : '';
      toast(
        'Excel Import Complete',
        `Imported ${res.data.imported} new products into catalog.${skippedNote}`,
        'success'
      );
      setImportModalOpen(false);
      setImportRows([]);
      await refreshData();
    } catch (err) {
      toast('Import Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const visiblePageIds = pagination.paginatedItems.map((p) => p.id);
  const allVisibleSelected =
    visiblePageIds.length > 0 && visiblePageIds.every((id) => selectedIds.includes(id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visiblePageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visiblePageIds])));
    }
  };

  const exportSource =
    selectedIds.length > 0
      ? filtered.filter((p) => selectedIds.includes(p.id))
      : sortedItems;

  const exportRows = exportSource.map((p) => ({
    sku: p.sku,
    barcode: p.barcode,
    name: p.name,
    category: categories.find((c) => c.id === p.categoryId)?.name || '—',
    branch: getBranchLabel(p),
    variant: p.variant || '—',
    unit: p.unit,
    costPrice: p.costPrice,
    sellingPrice: p.sellingPrice,
    reorderLevel: p.reorderLevel,
    currentQty: getScopedQty(p),
    status: p.status,
  }));

  return (
    <div className="space-y-5">
      <ErpPageHeader
        title="Product Catalog & Barcode Registry"
        subtitle="Manage sellable menu items, direct-sale retail SKUs, pricing, reorder thresholds, and barcode labels."
        actions={
          <>
            {can('products', 'create') && (
              <>
                <button
                  type="button"
                  onClick={openCreate}
                  style={{backgroundColor: 'var(--brand-btn)'}}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] text-xs sm:text-sm font-semibold text-white hover:opacity-95 whitespace-nowrap shadow-xs"
                >
                  <Plus className="w-4 h-4" />
                  Add Product
                </button>
                <button
                  type="button"
                  onClick={() => setImportModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:border-[var(--brand-primary)] whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import Excel
                </button>
              </>
            )}
            <ExportToolbar
              filename="guansa-products"
              title="Product Catalog"
              columns={[
                {header: 'SKU', key: 'sku'},
                {header: 'Barcode', key: 'barcode'},
                {header: 'Product', key: 'name'},
                {header: 'Category', key: 'category'},
                {header: 'Branch', key: 'branch'},
                {header: 'Cost', key: 'costPrice'},
                {header: 'Selling', key: 'sellingPrice'},
                {header: 'Stock', key: 'currentQty'},
                {header: 'Reorder', key: 'reorderLevel'},
                {header: 'Status', key: 'status'},
              ]}
              rows={exportRows}
              label={selectedIds.length > 0 ? `Export (${selectedIds.length})` : 'Export'}
            />
          </>
        }
      />

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <ErpKpiCard
          label="Total Products"
          value={summary.total}
          icon={Package}
          tone="primary"
          subtitle="Click to view all"
          active={stockFilter === 'ALL'}
          onClick={() => setStockFilter('ALL')}
        />
        <ErpKpiCard
          label="Active Products"
          value={summary.active}
          icon={CheckCircle2}
          tone="success"
          subtitle="Enabled for catalog & POS"
          active={stockFilter === 'ACTIVE_STATUS'}
          onClick={() => setStockFilter('ACTIVE_STATUS')}
        />
        <ErpKpiCard
          label="Low Stock Products"
          value={summary.low}
          icon={AlertTriangle}
          tone="warning"
          subtitle="At or below reorder level"
          active={stockFilter === 'LOW'}
          onClick={() => setStockFilter('LOW')}
        />
        <ErpKpiCard
          label="Out Of Stock Products"
          value={summary.out}
          icon={XCircle}
          tone="danger"
          subtitle="Requires production or GRN"
          active={stockFilter === 'OUT'}
          onClick={() => setStockFilter('OUT')}
        />
      </div>

      {/* Filters & Bulk Actions Bar */}
      <div className="rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by product name, SKU, barcode, or variant..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-[var(--brand-primary)]"
            />
          </div>
          <select
            aria-label="Filter by category"
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value)}
            className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
          >
            <option value="ALL">All Product Categories</option>
            {productCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <BranchFilterSelect
            value={branchFilter}
            onChange={setBranchFilter}
            ariaLabel="Filter product quantities by branch"
          />
          <select
            aria-label="Filter by stock status"
            value={stockFilter}
            onChange={(e) =>
              setStockFilter(
                e.target.value as 'ALL' | 'ACTIVE_STATUS' | 'LOW' | 'OUT' | 'OVERRIDE'
              )
            }
            className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
          >
            <option value="ALL">All Stock Statuses</option>
            <option value="ACTIVE_STATUS">Active Status</option>
            <option value="LOW">Low Stock</option>
            <option value="OUT">Out of Stock</option>
            <option value="OVERRIDE">Override Products ({overrideProductIds.size})</option>
          </select>
        </div>

        {selectedIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs">
            <span className="font-semibold text-[#2563EB] dark:text-blue-300">
              {selectedIds.length} product(s) selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {can('products', 'update') && (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleBulkStatus('ACTIVE')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-300 bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 font-semibold hover:bg-emerald-50"
                  >
                    <Power className="w-3 h-3" /> Set Active
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleBulkStatus('INACTIVE')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 font-semibold hover:bg-amber-50"
                  >
                    <Power className="w-3 h-3" /> Set Inactive
                  </button>
                </>
              )}
              {can('products', 'delete') && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleBulkDelete()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-red-300 bg-white dark:bg-slate-900 text-[#EF4444] font-semibold hover:bg-red-50"
                >
                  <Trash2 className="w-3 h-3" /> Delete Selected
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="px-2.5 py-1 rounded-md text-slate-600 dark:text-slate-300 hover:underline"
              >
                Clear
              </button>
            </div>
          </div>
        )}
      </div>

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

      {/* Enterprise Product Table */}
      <div className="erp-table-wrap overflow-x-auto max-h-[68vh]">
        <table className="erp-table">
          <thead>
            <tr>
              <th className="w-10 text-center">
                <input
                  type="checkbox"
                  aria-label="Select all visible products"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  className="rounded border-slate-300"
                />
              </th>
              <SortableTh label="Product" sortKey="name" sort={sort} onSort={toggleSort} />
              <SortableTh label="SKU" sortKey="sku" sort={sort} onSort={toggleSort} />
              <SortableTh label="Barcode" sortKey="barcode" sort={sort} onSort={toggleSort} />
              <SortableTh label="Category" sortKey="category" sort={sort} onSort={toggleSort} />
              <SortableTh label="Branch" sortKey="branch" sort={sort} onSort={toggleSort} />
              <SortableTh label={`Cost (${currency})`} sortKey="costPrice" sort={sort} onSort={toggleSort} align="right" />
              <SortableTh label={`Selling (${currency})`} sortKey="sellingPrice" sort={sort} onSort={toggleSort} align="right" />
              <SortableTh label="Stock" sortKey="qty" sort={sort} onSort={toggleSort} align="right" />
              <SortableTh label="Reorder Level" sortKey="reorderLevel" sort={sort} onSort={toggleSort} align="right" />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={toggleSort} />
              <th className="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {pagination.paginatedItems.map((p) => {
              const cat = categories.find((c) => c.id === p.categoryId);
              const qty = getScopedQty(p);
              const isOut = qty <= 0;
              const isLow = !isOut && qty <= p.reorderLevel;
              const checked = selectedIds.includes(p.id);

              return (
                <tr key={p.id}>
                  <td className="text-center">
                    <input
                      type="checkbox"
                      aria-label={`Select ${p.name}`}
                      checked={checked}
                      onChange={() =>
                        setSelectedIds((prev) =>
                          prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                        )
                      }
                      className="rounded border-slate-300"
                    />
                  </td>
                  <td>
                    <div className="flex items-center gap-2.5 min-w-[180px]">
                      {p.imageUrl ? (
                        <img
                          src={p.imageUrl}
                          alt={p.name}
                          className="w-9 h-9 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-center shrink-0">
                          <Package className="w-4 h-4 text-[#2563EB]" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {p.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {p.variant || 'Standard'} · {p.unit} ·{' '}
                          {p.allowDirectSale ? 'Direct POS' : p.isFinishedGood ? 'Recipe Menu' : 'Raw'}
                          {p.externalAliases && p.externalAliases.length > 0
                            ? ` · POS: ${p.externalAliases.slice(0, 2).join(', ')}${
                                p.externalAliases.length > 2 ? ` +${p.externalAliases.length - 2}` : ''
                              }`
                            : ''}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="font-mono text-xs text-slate-700 dark:text-slate-200 whitespace-nowrap">
                    {p.sku}
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() => setLabelProduct(p)}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:border-[var(--brand-primary)] font-mono text-xs text-slate-700 dark:text-slate-200"
                      title="Preview Barcode & QR Label"
                    >
                      <Barcode className="w-3.5 h-3.5 text-[#2563EB]" />
                      <span>{p.barcode}</span>
                    </button>
                  </td>
                  <td className="text-slate-700 dark:text-slate-200 whitespace-nowrap">
                    {cat?.name || '—'}
                  </td>
                  <td className="text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {getBranchLabel(p)}
                  </td>
                  <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {p.costPrice.toLocaleString()}
                  </td>
                  <td className="text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                    {p.sellingPrice.toLocaleString()}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                        {qty} {p.unit}
                      </span>
                      <ErpStatusBadge
                        label={isOut ? 'Out' : isLow ? 'Low' : 'In Stock'}
                        tone={isOut ? 'danger' : isLow ? 'warning' : 'success'}
                      />
                    </div>
                  </td>
                  <td className="text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {p.reorderLevel}
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ErpStatusBadge
                        label={p.status}
                        tone={p.status === 'ACTIVE' ? 'success' : 'neutral'}
                      />
                      {overrideProductIds.has(p.id) && (
                        <ErpStatusBadge label="Manual Override" tone="warning" />
                      )}
                    </div>
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setLabelProduct(p)}
                        className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[#2563EB]"
                        title="View Barcode & QR Label"
                      >
                        <QrCode className="w-4 h-4" />
                      </button>
                      {can('products', 'update') && (
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[#2563EB]"
                          title="Edit product"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                      )}
                      {can('products', 'delete') && (
                        <button
                          type="button"
                          onClick={() => void handleSoftDelete(p)}
                          className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                          title="Delete product"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={12}>
                  <ErpEmptyState
                    icon={Package}
                    title="No products match your filters"
                    description="Adjust search, category, branch, or stock status filters to display matching catalog items."
                  />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Create / Edit Product Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Product — ${editing.name}` : 'Register New Product'}
        subtitle="Select Product Name from Available Raw Materials (cost inherited automatically), assign a Product Category, and set selling price."
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Product Name (From Available Raw Materials)
              </label>
              <select
                required
                value={sourceMaterialId}
                onChange={(e) => {
                  const val = e.target.value;
                  setSourceMaterialId(val);
                  if (val === '__existing__' && editing) {
                    setName(editing.name);
                    setUnit(editing.unit);
                    setCostPrice(String(editing.costPrice));
                    return;
                  }
                  const found = availableRawMaterials.find((r) => r.product.id === val)?.product;
                  if (found) {
                    setName(found.name);
                    setUnit(found.unit);
                    setCostPrice(String(found.costPrice));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                <option value="" disabled>
                  Select from Available Raw Materials...
                </option>
                {editing && sourceMaterialId === '__existing__' && (
                  <option value="__existing__">
                    {editing.name} (Recipe Menu Product · Cost: {editing.costPrice.toLocaleString()} {currency})
                  </option>
                )}
                {availableRawMaterials.some((r) => r.hasActiveAlloc) && (
                  <optgroup label="Active Raw Material Allocations">
                    {availableRawMaterials
                      .filter((r) => r.hasActiveAlloc)
                      .map((r) => (
                        <option key={r.product.id} value={r.product.id}>
                          {r.product.name} · Alloc Rem: {r.allocRem} {r.product.unit} · Cost:{' '}
                          {r.product.costPrice.toLocaleString()} {currency}
                        </option>
                      ))}
                  </optgroup>
                )}
                {availableRawMaterials.some((r) => !r.hasActiveAlloc) && (
                  <optgroup label="Warehouse Raw Materials">
                    {availableRawMaterials
                      .filter((r) => !r.hasActiveAlloc)
                      .map((r) => (
                        <option key={r.product.id} value={r.product.id}>
                          {r.product.name} · Stock: {r.storeQty} {r.product.unit} · Cost:{' '}
                          {r.product.costPrice.toLocaleString()} {currency}
                        </option>
                      ))}
                  </optgroup>
                )}
              </select>
              {name && (
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                  Auto-inherited Cost Price: {Number(costPrice || 0).toLocaleString()} {currency} / {unit}
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Product Category
              </label>
              <select
                required
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {productCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                {categoryId &&
                  !productCategories.some((c) => c.id === categoryId) && (
                    <option value={categoryId}>
                      {categories.find((c) => c.id === categoryId)?.name || categoryId}
                    </option>
                  )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                SKU (Globally Unique)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  className={`flex-1 px-3 py-2 text-sm font-mono rounded-lg border bg-white dark:bg-slate-800 ${
                    duplicateSkuProduct ? 'border-[#EF4444]' : 'border-slate-300 dark:border-slate-700'
                  }`}
                />
                <button
                  type="button"
                  onClick={handleSuggestNextSku}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[var(--brand-primary)]"
                  title="Suggest next unique sequential SKU"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
              {duplicateSkuProduct && (
                <p className="text-[11px] text-[#EF4444] mt-1">
                  Already used by "{duplicateSkuProduct.name}" across branches.
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Barcode (EAN / Code128 — Globally Unique)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  className={`flex-1 px-3 py-2 text-sm font-mono rounded-lg border bg-white dark:bg-slate-800 ${
                    duplicateBarcodeProduct ? 'border-[#EF4444]' : 'border-slate-300 dark:border-slate-700'
                  }`}
                />
                <button
                  type="button"
                  onClick={handleSuggestNextBarcode}
                  className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[var(--brand-primary)]"
                  title="Suggest next unique sequential barcode"
                >
                  <Barcode className="w-4 h-4" />
                </button>
              </div>
              {duplicateBarcodeProduct && (
                <p className="text-[11px] text-[#EF4444] mt-1">
                  Already used by "{duplicateBarcodeProduct.name}" ({duplicateBarcodeProduct.sku}) across branches.
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Unit
              </label>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              >
                {['KG', 'Gram', 'Liter', 'ML', 'Cup', 'Piece', 'Bottle', 'Box', 'Pack'].map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Variant (Optional)
              </label>
              <input
                type="text"
                value={variant}
                onChange={(e) => setVariant(e.target.value)}
                placeholder="e.g. 500ml, Fine Granulated, Large"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Selling Price ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={sellingPrice}
                onChange={(e) => setSellingPrice(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Reorder Level
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={reorderLevel}
                onChange={(e) => setReorderLevel(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>
            {!editing ? (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Opening Quantity
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={currentQty}
                    onChange={(e) => setCurrentQty(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Leave 0 to await Inventory Officer receipt (Inventory &rarr; Receive Stock) before POS sales activate.
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Initial Branch Store
                  </label>
                  <select
                    value={branchId}
                    onChange={(e) => setBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    {allowedBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Product Status
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={allowDirectSale}
                onChange={(e) => {
                  setAllowDirectSale(e.target.checked);
                  if (e.target.checked) setIsFinishedGood(true);
                }}
                className="rounded"
              />
              Direct POS Sale (No Recipe Needed, e.g. Packed Water)
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={trackExpiry}
                onChange={(e) => setTrackExpiry(e.target.checked)}
                className="rounded"
              />
              Track Batch &amp; Expiry Dates
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={isFinishedGood}
                onChange={(e) => setIsFinishedGood(e.target.checked)}
                className="rounded"
              />
              Finished / Menu Item (Recipe Eligible)
            </label>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              POS Import Aliases (Comma-separated, auto-synced from PEDSPOS / POS Imports)
            </label>
            <input
              type="text"
              value={externalAliasesText}
              onChange={(e) => setExternalAliasesText(e.target.value)}
              placeholder="e.g. QUANTA FRFIR, BEYAYNETU, Coffee"
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Product Image (Optional)
            </label>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer hover:border-[var(--brand-primary)]">
                <ImagePlus className="w-4 h-4" />
                Upload Image
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="hidden"
                />
              </label>
              {imageUrl && (
                <img
                  src={imageUrl}
                  alt="Preview"
                  className="w-10 h-10 rounded-lg object-cover border border-slate-300 dark:border-slate-700"
                />
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm rounded-[10px] border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || Boolean(duplicateSkuProduct) || Boolean(duplicateBarcodeProduct)}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-5 py-2 text-sm font-semibold rounded-[10px] text-white hover:opacity-95 disabled:opacity-50"
            >
              {saving ? 'Saving...' : editing ? 'Save Product' : 'Register Product'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Barcode & QR Code Label Modal */}
      <Modal
        open={Boolean(labelProduct)}
        onClose={() => setLabelProduct(null)}
        title="Product Barcode & QR Code Label"
        subtitle={labelProduct ? `${labelProduct.name} · ${labelProduct.sku}` : ''}
        size="sm"
      >
        {labelProduct && (
          <div className="space-y-4 text-center">
            <div className="p-4 rounded-[10px] border border-slate-200 bg-white text-black space-y-3">
              <p className="text-sm font-bold text-black">{labelProduct.name}</p>
              <p className="text-xs text-slate-700">
                SKU: {labelProduct.sku} · {labelProduct.sellingPrice.toLocaleString()} {currency} / {labelProduct.unit}
              </p>
              <div className="flex justify-center">
                <BarcodeSvg value={labelProduct.barcode} />
              </div>
              <div className="flex justify-center">
                <QrCodeImg
                  value={JSON.stringify({
                    sku: labelProduct.sku,
                    barcode: labelProduct.barcode,
                    name: labelProduct.name,
                    price: labelProduct.sellingPrice,
                  })}
                  size={104}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => handlePrintSingleLabel(labelProduct)}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white rounded-[10px]"
            >
              <Printer className="w-4 h-4" /> Print Label
            </button>
          </div>
        )}
      </Modal>

      {/* Isolated Single Barcode & QR Label Print Document */}
      {printingLabelProduct &&
        createPortal(
          <div className="print-only-doc hidden print:block max-w-sm mx-auto text-black bg-white p-6">
            <div className="p-4 rounded-[10px] border-2 border-[#2563EB] space-y-3 text-center">
              <p className="text-base font-bold text-black">{printingLabelProduct.name}</p>
              <p className="text-xs text-black font-mono">
                SKU: {printingLabelProduct.sku} ·{' '}
                {printingLabelProduct.sellingPrice.toLocaleString()} {currency} /{' '}
                {printingLabelProduct.unit}
              </p>
              <div className="flex justify-center">
                <BarcodeSvg value={printingLabelProduct.barcode} />
              </div>
              <div className="flex justify-center">
                <QrCodeImg
                  value={JSON.stringify({
                    sku: printingLabelProduct.sku,
                    barcode: printingLabelProduct.barcode,
                    name: printingLabelProduct.name,
                    price: printingLabelProduct.sellingPrice,
                  })}
                  size={112}
                />
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Excel Bulk Import Modal */}
      <Modal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        title="Import Products via Excel / CSV"
        subtitle="Upload an .xlsx or .csv file with columns: name, sku, barcode (optional), category, unit, costPrice, sellingPrice, reorderLevel, currentQty."
        size="md"
      >
        <div className="space-y-4">
          <input
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleExcelFile}
            className="block w-full text-xs text-slate-700 dark:text-slate-200 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border file:border-slate-300 dark:file:border-slate-700 file:text-xs file:font-semibold file:bg-slate-50 dark:file:bg-slate-800 file:text-slate-900 dark:file:text-white"
          />
          {importRows.length > 0 && (
            <div className="p-3 rounded-[10px] border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs">
              Parsed <strong>{importRows.length}</strong> product rows ready for import.
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportModalOpen(false)}
              className="px-4 py-2 text-sm rounded-[10px] border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={importRows.length === 0 || saving}
              onClick={handleRunImport}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-4 py-2 text-sm font-semibold rounded-[10px] text-white disabled:opacity-50"
            >
              {saving ? 'Importing...' : `Import ${importRows.length} Rows`}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
