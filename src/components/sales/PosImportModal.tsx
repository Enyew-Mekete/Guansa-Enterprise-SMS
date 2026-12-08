import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Layers,
  Plus,
  RefreshCw,
  Upload,
} from 'lucide-react';
import {useAuth} from '../../context/AuthContext.tsx';
import {useToast} from '../../context/ToastContext.tsx';
import {api, getErrorMessage} from '../../lib/api.ts';
import {
  type ParsedPosImportResult,
  type ParsedPosSaleRow,
  parsePosSalesImportFile,
} from '../../lib/posImportParser.ts';
import type {Branch, Category, Product} from '../../types/index.ts';
import {Modal} from '../ui/Modal.tsx';

interface ReviewPosRow extends ParsedPosSaleRow {
  included: boolean;
  productId: string;
  autoMatchedBy?: 'ALIAS' | 'SKU' | 'NAME' | 'FUZZY' | 'MANUAL' | 'CREATED';
}

interface PosImportModalProps {
  open: boolean;
  onClose: () => void;
  defaultBranchId: string;
  allowedBranches: Branch[];
  products: Product[];
  categories: Category[];
  currency: string;
  onImported: () => Promise<void>;
}

function normalizeMatchToken(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function autoMatchProduct(
  row: ParsedPosSaleRow,
  products: Product[]
): {productId: string; matchedBy?: ReviewPosRow['autoMatchedBy']} {
  const active = products.filter((p) => !p.deletedAt);
  const skuLow = (row.sku || '').trim().toLowerCase();
  const descLow = row.description.trim().toLowerCase();
  const descNorm = normalizeMatchToken(row.description);

  if (skuLow) {
    const bySku = active.find(
      (p) => p.sku.toLowerCase() === skuLow || p.barcode.toLowerCase() === skuLow
    );
    if (bySku) return {productId: bySku.id, matchedBy: 'SKU'};
  }

  const byAlias = active.find(
    (p) =>
      Array.isArray(p.externalAliases) &&
      p.externalAliases.some((a) => a.trim().toLowerCase() === descLow)
  );
  if (byAlias) return {productId: byAlias.id, matchedBy: 'ALIAS'};

  const byExactName = active.find((p) => p.name.trim().toLowerCase() === descLow);
  if (byExactName) return {productId: byExactName.id, matchedBy: 'NAME'};

  if (descNorm.length >= 3) {
    const byNorm = active.find((p) => {
      const pNorm = normalizeMatchToken(p.name);
      return (
        pNorm === descNorm ||
        (pNorm.length >= 4 && descNorm.length >= 4 && (pNorm.startsWith(descNorm) || descNorm.startsWith(pNorm)))
      );
    });
    if (byNorm) return {productId: byNorm.id, matchedBy: 'FUZZY'};
  }

  return {productId: ''};
}

export const PosImportModal: React.FC<PosImportModalProps> = ({
  open,
  onClose,
  defaultBranchId,
  allowedBranches,
  products,
  categories,
  currency,
  onImported,
}) => {
  const {can, refreshData} = useAuth();
  const {toast} = useToast();

  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [creatingRowKey, setCreatingRowKey] = useState<string | null>(null);
  const [parsedMeta, setParsedMeta] = useState<Omit<ParsedPosImportResult, 'rows'> | null>(
    null
  );
  const [rows, setRows] = useState<ReviewPosRow[]>([]);
  const [branchId, setBranchId] = useState(defaultBranchId);
  const [paymentMethod, setPaymentMethod] = useState<
    'CASH' | 'TELEBIRR' | 'BANK_TRANSFER' | 'CARD'
  >('CASH');
  const [groupingMode, setGroupingMode] = useState<
    'PER_CATEGORY' | 'SINGLE_INVOICE' | 'PER_ROW'
  >('PER_CATEGORY');
  const [importSource, setImportSource] = useState('PEDSPOS CR V1.0.0');
  const [customerLabel, setCustomerLabel] = useState('PEDSPOS CR V1.0.0');
  const [saveAliases, setSaveAliases] = useState(true);
  const [reviewFilter, setReviewFilter] = useState<'ALL' | 'UNMAPPED' | 'OVERRIDE'>('ALL');

  useEffect(() => {
    if (open) {
      setBranchId(defaultBranchId || allowedBranches[0]?.id || '');
    }
  }, [open, defaultBranchId, allowedBranches]);

  const sortedProducts = useMemo(() => {
    const active = products.filter((p) => !p.deletedAt);
    const sellable = active.filter((p) => p.isFinishedGood || Boolean(p.allowDirectSale));
    const others = active.filter((p) => !p.isFinishedGood && !p.allowDirectSale);
    return {sellable, others};
  }, [products]);

  const productCategories = useMemo(() => {
    const prodCats = categories.filter(
      (c) => !c.deletedAt && c.categoryType !== 'RAW_MATERIAL'
    );
    return prodCats.length > 0 ? prodCats : categories.filter((c) => !c.deletedAt);
  }, [categories]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsing(true);
    try {
      const result = await parsePosSalesImportFile(file);
      const {rows: parsedRows, ...meta} = result;
      setParsedMeta(meta);
      if (result.detectedLayout === 'PEDSPOS_CATEGORY_SUMMARY') {
        setImportSource('PEDSPOS CR V1.0.0');
        setCustomerLabel('PEDSPOS CR V1.0.0');
        setGroupingMode('PER_CATEGORY');
      } else {
        setImportSource(`POS Import (${result.sourceFormat})`);
        setCustomerLabel('POS Import');
      }

      const mapped: ReviewPosRow[] = parsedRows.map((r) => {
        const match = autoMatchProduct(r, products);
        return {
          ...r,
          included: true,
          productId: match.productId,
          autoMatchedBy: match.matchedBy,
        };
      });
      setRows(mapped);
      setReviewFilter('ALL');
      if (mapped.length === 0) {
        toast(
          'No Sales Rows Found',
          result.warnings[0] ||
            'The uploaded file did not contain any valid POS sales rows.',
          'warning'
        );
      }
    } catch (err) {
      toast('File Read Error', getErrorMessage(err), 'error');
    } finally {
      setParsing(false);
    }
  };

  const handleQuickCreateProduct = async (row: ReviewPosRow) => {
    if (!can('products', 'create')) return;
    setCreatingRowKey(row.rowKey);
    try {
      const catMatch =
        productCategories.find(
          (c) => c.name.trim().toLowerCase() === row.category.trim().toLowerCase()
        ) || productCategories[0];
      if (!catMatch) {
        toast('Category Required', 'Create a Product Category before quick-adding products.', 'error');
        return;
      }

      const res = await api.post<Product>('/products', {
        name: row.description,
        categoryId: catMatch.id,
        branchId,
        unit: row.uom || 'pcs',
        costPrice: 0,
        sellingPrice: Number(row.unitPrice || 0),
        reorderLevel: 5,
        currentQty: 0,
        isFinishedGood: true,
        allowDirectSale: true,
        externalAliases: [row.description],
      });
      const created = res.data;
      await refreshData();
      setRows((prev) =>
        prev.map((r) =>
          r.rowKey === row.rowKey ||
          r.description.trim().toLowerCase() === row.description.trim().toLowerCase()
            ? {...r, productId: created.id, autoMatchedBy: 'CREATED'}
            : r
        )
      );
      toast(
        'Product Registered',
        `Added "${created.name}" (${created.sku}) with 0 branch stock and mapped it to this POS item.`,
        'success'
      );
    } catch (err) {
      toast('Quick Create Failed', getErrorMessage(err), 'error');
    } finally {
      setCreatingRowKey(null);
    }
  };

  const stats = useMemo(() => {
    const included = rows.filter((r) => r.included);
    const unmapped = included.filter((r) => !r.productId);
    const mapped = included.filter((r) => Boolean(r.productId));

    // Calculate override count dynamically accounting for cumulative qty per product
    const remainingByProd = new Map<string, number>();
    let overrideCount = 0;
    const overrideRowKeys = new Set<string>();

    for (const r of included) {
      if (!r.productId) continue;
      const prod = products.find((p) => p.id === r.productId);
      const initial = Math.max(0, Number((prod?.branchStocks?.[branchId] ?? 0).toFixed(4)));
      const avail = remainingByProd.has(r.productId)
        ? remainingByProd.get(r.productId)!
        : initial;
      const deduct = Math.min(avail, r.quantity);
      const deficit = Number((r.quantity - deduct).toFixed(4));
      remainingByProd.set(r.productId, Number((avail - deduct).toFixed(4)));
      if (deficit > 0.0001) {
        overrideCount += 1;
        overrideRowKeys.add(r.rowKey);
      }
    }

    const categoriesSet = new Set(included.map((r) => r.category.trim() || 'Uncategorized'));
    const invoiceCount =
      included.length === 0
        ? 0
        : groupingMode === 'PER_CATEGORY'
        ? categoriesSet.size
        : groupingMode === 'SINGLE_INVOICE'
        ? 1
        : included.length;

    const totalBeforeTax = Number(
      included.reduce((s, r) => s + r.totalBeforeTax + r.adds, 0).toFixed(2)
    );
    const totalDiscount = Number(
      included.reduce((s, r) => s + r.discount, 0).toFixed(2)
    );
    const totalTax = Number(included.reduce((s, r) => s + r.tax, 0).toFixed(2));
    const grandTotal = Number(included.reduce((s, r) => s + r.grandTotal, 0).toFixed(2));

    return {
      includedCount: included.length,
      mappedCount: mapped.length,
      unmappedCount: unmapped.length,
      overrideCount,
      overrideRowKeys,
      invoiceCount,
      categoriesCount: categoriesSet.size,
      totalBeforeTax,
      totalDiscount,
      totalTax,
      grandTotal,
    };
  }, [rows, products, branchId, groupingMode]);

  const visibleRows = useMemo(() => {
    if (reviewFilter === 'UNMAPPED') {
      return rows.filter((r) => r.included && !r.productId);
    }
    if (reviewFilter === 'OVERRIDE') {
      return rows.filter((r) => stats.overrideRowKeys.has(r.rowKey));
    }
    return rows;
  }, [rows, reviewFilter, stats.overrideRowKeys]);

  const handleConfirmImport = async () => {
    const included = rows.filter((r) => r.included);
    if (included.length === 0) {
      toast('No Rows Selected', 'Select at least one POS line item to import.', 'warning');
      return;
    }
    if (stats.unmappedCount > 0) {
      toast(
        'Unmapped Items Remaining',
        `${stats.unmappedCount} included item(s) must be mapped to a Product (or unchecked / quick-added) before confirming.`,
        'warning'
      );
      setReviewFilter('UNMAPPED');
      return;
    }

    setSaving(true);
    try {
      const res = await api.post<{
        importedInvoices: number;
        importedLines: number;
        overrideLinesCount: number;
        aliasesAdded: number;
      }>('/sales/import', {
        branchId,
        paymentMethod,
        customerName: customerLabel.trim() || importSource,
        importSource: importSource.trim() || 'PEDSPOS CR V1.0.0',
        reportDate: parsedMeta?.reportDate || undefined,
        groupingMode,
        saveAliases,
        rows: included.map((r) => ({
          productId: r.productId,
          sku: r.sku,
          productName: r.description,
          externalItemName: r.description,
          category: r.category,
          quantity: r.quantity,
          unitPrice: r.unitPrice,
          totalBeforeTax: r.totalBeforeTax,
          adds: r.adds,
          discount: r.discount,
          tax: r.tax,
          grandTotal: r.grandTotal,
          customerName: r.customerName,
          paymentMethod: r.paymentMethod || paymentMethod,
          invoiceNumber: r.invoiceNumber,
          saveAlias: saveAliases,
        })),
      });

      const d = res.data;
      toast(
        'POS Import Confirmed',
        `Recorded ${d.importedInvoices} invoice(s) (${d.importedLines} items). Branch product stocks deducted (Raw Materials untouched).${
          d.overrideLinesCount > 0
            ? ` Safe POS Override applied on ${d.overrideLinesCount} item(s).`
            : ''
        }${d.aliasesAdded > 0 ? ` Synced ${d.aliasesAdded} product alias(es).` : ''}`,
        'success'
      );
      setRows([]);
      setParsedMeta(null);
      await onImported();
      onClose();
    } catch (err) {
      toast('POS Import Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import POS Sales Summary (PEDSPOS CR V1.0.0 & Multi-Format)"
      subtitle="Upload Excel (.xlsx/.xls), CSV/TSV, PDF (including PEDSPOS Sales Summary By Category), or JSON — review & map products before confirming."
      size="xl"
    >
      <div className="space-y-4">
        {/* Upload Bar */}
        <div className="rounded-xl border border-dashed border-[var(--brand-primary)]/60 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-white"
              style={{backgroundColor: 'var(--brand-primary)'}}
            >
              {parsedMeta?.sourceFormat === 'PDF' ? (
                <FileText className="w-5 h-5" />
              ) : (
                <FileSpreadsheet className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {parsedMeta
                  ? `${parsedMeta.fileName} (${parsedMeta.sourceFormat} · ${
                      parsedMeta.detectedLayout === 'PEDSPOS_CATEGORY_SUMMARY'
                        ? 'PEDSPOS Category Summary'
                        : 'Flat POS Table'
                    })`
                  : 'Select PEDSPOS / POS Sales Export File'}
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Supported: Excel (.xlsx, .xls), CSV/TSV (.csv, .tsv), PDF (.pdf), JSON (.json)
                {parsedMeta?.reportDate ? ` · Report Period: ${parsedMeta.reportDate}` : ''}
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer shrink-0 shadow-xs hover:opacity-95"
            style={{backgroundColor: 'var(--brand-btn)'}}
          >
            {parsing ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>{parsing ? 'Parsing File...' : parsedMeta ? 'Choose Another File' : 'Upload File'}</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv,.tsv,.txt,.pdf,.json"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
        </div>

        {/* Review Configuration & Summary */}
        {rows.length > 0 && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Target Branch / Outlet *
                </label>
                <select
                  value={branchId}
                  onChange={(e) => setBranchId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                >
                  {allowedBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Invoice Grouping Mode
                </label>
                <select
                  value={groupingMode}
                  onChange={(e) =>
                    setGroupingMode(
                      e.target.value as 'PER_CATEGORY' | 'SINGLE_INVOICE' | 'PER_ROW'
                    )
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="PER_CATEGORY">1 Invoice per Category (Recommended)</option>
                  <option value="SINGLE_INVOICE">1 Combined Invoice (All Categories)</option>
                  <option value="PER_ROW">1 Invoice per Item Row</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Default Payment Method
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) =>
                    setPaymentMethod(
                      e.target.value as 'CASH' | 'TELEBIRR' | 'BANK_TRANSFER' | 'CARD'
                    )
                  }
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="CASH">Cash</option>
                  <option value="TELEBIRR">Telebirr</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="CARD">Card</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Source / Customer Prefix
                </label>
                <input
                  type="text"
                  value={customerLabel}
                  onChange={(e) => setCustomerLabel(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {/* Summary KPI Strip */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 text-xs">
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Invoices to Create</p>
                <p className="text-base font-bold font-mono text-[#2563EB] dark:text-blue-400">
                  {stats.invoiceCount}{' '}
                  <span className="text-[11px] font-sans font-medium text-slate-500">
                    ({stats.categoriesCount} cat.)
                  </span>
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Matched Products</p>
                <p className="text-base font-bold font-mono text-emerald-600 dark:text-emerald-400">
                  {stats.mappedCount} / {stats.includedCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Unmapped Items</p>
                <p
                  className={`text-base font-bold font-mono ${
                    stats.unmappedCount > 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {stats.unmappedCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">0-Stock Overrides</p>
                <p
                  className={`text-base font-bold font-mono ${
                    stats.overrideCount > 0
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {stats.overrideCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Grand Total ({currency})
                </p>
                <p className="text-base font-bold font-mono text-slate-900 dark:text-white">
                  {stats.grandTotal.toLocaleString()}
                </p>
              </div>
            </div>

            {/* Filter Tabs & Alias Sync Option */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setReviewFilter('ALL')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                    reviewFilter === 'ALL'
                      ? 'border-[var(--brand-primary)] bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  All Rows ({rows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setReviewFilter('UNMAPPED')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                    reviewFilter === 'UNMAPPED'
                      ? 'border-red-500 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Unmapped ({stats.unmappedCount})
                </button>
                <button
                  type="button"
                  onClick={() => setReviewFilter('OVERRIDE')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                    reviewFilter === 'OVERRIDE'
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  POS Import Override ({stats.overrideCount})
                </button>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveAliases}
                  onChange={(e) => setSaveAliases(e.target.checked)}
                />
                <span>Sync &amp; remember mapped POS item names as Product Aliases</span>
              </label>
            </div>

            {/* Policy Banner */}
            <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 px-3 py-2 text-[11px] text-slate-700 dark:text-slate-200 flex items-start gap-2">
              <Layers className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
              <span>
                <strong>Stock &amp; Override Rule:</strong> Import deducts{' '}
                <strong>existing Branch Product stock only</strong> — Raw Material warehouse stock
                and <em>Available Raw Material</em> allocations are <strong>never</strong> touched.
                When a branch Product has <strong>0</strong> (or insufficient) stock, a{' '}
                <strong className="text-amber-700 dark:text-amber-300">
                  Safe POS Import Override
                </strong>{' '}
                is applied and labeled on the invoice &amp; receipt.
              </span>
            </div>

            {/* Review & Mapping Table */}
            <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
              <div className="max-h-[340px] overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="py-2 px-2 text-center w-8">
                        <input
                          type="checkbox"
                          title="Include/Exclude all rows"
                          checked={rows.length > 0 && rows.every((r) => r.included)}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((r) => ({...r, included: e.target.checked}))
                            )
                          }
                        />
                      </th>
                      <th className="py-2 px-2 text-left">POS Category</th>
                      <th className="py-2 px-2 text-left">POS Description</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">Unit Price</th>
                      <th className="py-2 px-2 text-right">Grand Total</th>
                      <th className="py-2 px-2 text-left min-w-[230px]">
                        Mapped Guansa Product
                      </th>
                      <th className="py-2 px-2 text-left">Stock Impact</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {visibleRows.map((row) => {
                      const matchedProd = products.find((p) => p.id === row.productId);
                      const branchStock = matchedProd?.branchStocks?.[branchId] ?? 0;
                      const isOverride = stats.overrideRowKeys.has(row.rowKey);

                      return (
                        <tr
                          key={row.rowKey}
                          className={
                            !row.included
                              ? 'opacity-45 bg-slate-50 dark:bg-slate-900/50'
                              : !row.productId
                              ? 'bg-red-50/40 dark:bg-red-950/15'
                              : isOverride
                              ? 'bg-amber-50/40 dark:bg-amber-950/15'
                              : ''
                          }
                        >
                          <td className="py-2 px-2 text-center">
                            <input
                              type="checkbox"
                              checked={row.included}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((r) =>
                                    r.rowKey === row.rowKey
                                      ? {...r, included: e.target.checked}
                                      : r
                                  )
                                )
                              }
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="text"
                              value={row.category}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((r) =>
                                    r.rowKey === row.rowKey
                                      ? {...r, category: e.target.value}
                                      : r
                                  )
                                )
                              }
                              className="w-32 px-2 py-1 text-[11px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {row.description}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              UOM: {row.uom} · Tax: {row.tax.toLocaleString()}
                              {row.autoMatchedBy ? ` · Match: ${row.autoMatchedBy}` : ''}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              value={row.quantity}
                              onChange={(e) => {
                                const q = Number(e.target.value);
                                setRows((prev) =>
                                  prev.map((r) => {
                                    if (r.rowKey !== row.rowKey) return r;
                                    const newBefore = Number((q * r.unitPrice).toFixed(2));
                                    const newNet = Math.max(0, newBefore + r.adds - r.discount);
                                    const newTax = Number((newNet * 0.15).toFixed(2));
                                    return {
                                      ...r,
                                      quantity: q,
                                      totalBeforeTax: newBefore,
                                      tax: newTax,
                                      grandTotal: Number((newNet + newTax).toFixed(2)),
                                    };
                                  })
                                );
                              }}
                              className="w-16 px-1.5 py-1 text-right font-mono text-[11px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                            />
                          </td>
                          <td className="py-2 px-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={row.unitPrice}
                              onChange={(e) => {
                                const up = Number(e.target.value);
                                setRows((prev) =>
                                  prev.map((r) => {
                                    if (r.rowKey !== row.rowKey) return r;
                                    const newBefore = Number((r.quantity * up).toFixed(2));
                                    const newNet = Math.max(0, newBefore + r.adds - r.discount);
                                    const newTax = Number((newNet * 0.15).toFixed(2));
                                    return {
                                      ...r,
                                      unitPrice: up,
                                      totalBeforeTax: newBefore,
                                      tax: newTax,
                                      grandTotal: Number((newNet + newTax).toFixed(2)),
                                    };
                                  })
                                );
                              }}
                              className="w-20 px-1.5 py-1 text-right font-mono text-[11px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                            />
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {row.grandTotal.toLocaleString()}
                          </td>
                          <td className="py-2 px-2">
                            <div className="flex items-center gap-1.5">
                              <select
                                value={row.productId}
                                onChange={(e) =>
                                  setRows((prev) =>
                                    prev.map((r) =>
                                      r.rowKey === row.rowKey
                                        ? {
                                            ...r,
                                            productId: e.target.value,
                                            autoMatchedBy: 'MANUAL',
                                          }
                                        : r
                                    )
                                  )
                                }
                                className={`flex-1 min-w-[165px] px-2 py-1 text-[11px] rounded-lg border bg-white dark:bg-slate-800 text-slate-900 dark:text-white ${
                                  !row.productId && row.included
                                    ? 'border-red-500'
                                    : 'border-slate-300 dark:border-slate-700'
                                }`}
                              >
                                <option value="">-- Select Product --</option>
                                {sortedProducts.sellable.length > 0 && (
                                  <optgroup label="Sellable Products">
                                    {sortedProducts.sellable.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.name} ({p.sku}) · Stock: {p.branchStocks?.[branchId] ?? 0}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                {sortedProducts.others.length > 0 && (
                                  <optgroup label="Other Catalog Items">
                                    {sortedProducts.others.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.name} ({p.sku}) · Stock: {p.branchStocks?.[branchId] ?? 0}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                              </select>

                              {!row.productId && can('products', 'create') && (
                                <button
                                  type="button"
                                  disabled={creatingRowKey === row.rowKey}
                                  onClick={() => void handleQuickCreateProduct(row)}
                                  title="Register this POS item as a new Product in Catalog"
                                  className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[10px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700 shrink-0 disabled:opacity-50"
                                >
                                  <Plus className="w-3 h-3" />
                                  Add
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-2 whitespace-nowrap">
                            {!row.included ? (
                              <span className="text-[11px] text-slate-400">Skipped</span>
                            ) : !matchedProd ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
                                <AlertTriangle className="w-3 h-3" />
                                Map Required
                              </span>
                            ) : isOverride ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                <AlertTriangle className="w-3 h-3" />
                                {branchStock <= 0
                                  ? '0 Stock · Safe Override'
                                  : `Stock ${branchStock} · Partial Override`}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="w-3 h-3" />
                                Stock: {branchStock} &rarr;{' '}
                                {Number((branchStock - row.quantity).toFixed(3))}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Footer Totals & Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs font-mono text-slate-700 dark:text-slate-200 space-x-3">
                <span>
                  Subtotal: <strong>{stats.totalBeforeTax.toLocaleString()} {currency}</strong>
                </span>
                <span>
                  Tax: <strong>{stats.totalTax.toLocaleString()} {currency}</strong>
                </span>
                <span>
                  Grand Total: <strong>{stats.grandTotal.toLocaleString()} {currency}</strong>
                </span>
                {parsedMeta?.summaryTotals?.grandTotal !== undefined &&
                  Math.abs(parsedMeta.summaryTotals.grandTotal - stats.grandTotal) > 0.05 && (
                    <span className="text-amber-600 dark:text-amber-400 font-sans">
                      (File Summary: {parsedMeta.summaryTotals.grandTotal.toLocaleString()} {currency})
                    </span>
                  )}
              </div>

              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    saving || stats.includedCount === 0 || stats.unmappedCount > 0
                  }
                  onClick={() => void handleConfirmImport()}
                  style={{backgroundColor: 'var(--brand-btn)'}}
                  className="px-5 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50"
                >
                  {saving
                    ? 'Confirming Import...'
                    : `Confirm & Record ${stats.invoiceCount} Invoice(s)`}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
