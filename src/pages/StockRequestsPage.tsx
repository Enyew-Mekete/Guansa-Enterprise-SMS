import React, {useMemo, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ClipboardList,
  Clock,
  Edit2,
  Eye,
  Flag,
  Layers,
  PackageCheck,
  PackageX,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {api, getErrorMessage} from '../lib/api.ts';
import type {Product, SalesAllocation, StockRequisition} from '../types/index.ts';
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

type PageTab = 'catalog' | 'available' | 'usage' | 'requests';
type CatalogFilter = 'ALL' | 'LOW' | 'EXPIRING' | 'OUT' | 'HEALTHY';
type AllocFilter = 'ALL' | 'ACTIVE' | 'CLOSED' | 'REVERSED' | 'LOSS' | 'MORE' | 'NORMAL';
type ReqFilter = 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVERSED';

export const StockRequestsPage: React.FC = () => {
  const {user, data, can, canSpecial, allowedBranches, hasAllBranches, refreshData} = useAuth();
  const {toast, confirm} = useToast();
  const {branchFilter, setBranchFilter, effectiveAllowedBranchIds} = useBranchFilter();
  const [searchParams, setSearchParams] = useSearchParams();

  const resolveTabFromParam = (raw: string | null): PageTab => {
    if (raw === 'catalog') return 'catalog';
    if (raw === 'usage' || raw === 'allocations') return 'usage';
    if (raw === 'requests') return 'requests';
    return 'available';
  };
  const tab = resolveTabFromParam(searchParams.get('tab'));
  const setTab = (next: PageTab) => {
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.set('tab', next);
        return p;
      },
      {replace: true}
    );
  };

  const [search, setSearch] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('ALL');
  const [usageScope, setUsageScope] = useState<'ALL' | 'MINE'>('ALL');
  const [allocFilter, setAllocFilter] = useState<AllocFilter>('ALL');
  const [reqFilter, setReqFilter] = useState<ReqFilter>('ALL');
  const [saving, setSaving] = useState(false);

  // Request Raw Material Modal (Multi-line supported)
  type ReqDraftLine = {
    key: string;
    productId: string;
    requestedQty: string;
  };
  const [requestOpen, setRequestOpen] = useState(false);
  const [reqBranchId, setReqBranchId] = useState('');
  const [reqLines, setReqLines] = useState<ReqDraftLine[]>([]);
  const [reqNotes, setReqNotes] = useState('');

  // Stock Controller Review Modal
  const [reviewingReq, setReviewingReq] = useState<StockRequisition | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [reviewQty, setReviewQty] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');

  // Close / Finish Allocation Modal
  const [closingAlloc, setClosingAlloc] = useState<SalesAllocation | null>(null);
  const [actualRemainingInput, setActualRemainingInput] = useState('0');
  const [closeNotes, setCloseNotes] = useState('');

  // Details Modal
  const [viewingAlloc, setViewingAlloc] = useState<SalesAllocation | null>(null);

  // Reverse Approved Request Modal (Super Admin / Privileged)
  const [reversingReq, setReversingReq] = useState<StockRequisition | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  // Edit Approved Request Modal (Super Admin / Privileged)
  const [editingApprovedReq, setEditingApprovedReq] = useState<StockRequisition | null>(null);
  const [editApprovedProductId, setEditApprovedProductId] = useState('');
  const [editApprovedBranchId, setEditApprovedBranchId] = useState('');
  const [editApprovedQty, setEditApprovedQty] = useState('');
  const [editApprovedNotes, setEditApprovedNotes] = useState('');

  const products = data?.products || [];
  const categories = data?.categories || [];
  const branches = data?.branches || [];
  const requisitions = data?.requisitions || [];
  const allocations = data?.allocations || [];
  const batches = data?.batches || [];
  const purchases = data?.purchases || [];
  const nearExpiryDays = data?.config?.notifications?.nearExpiryDays ?? 14;
  const currency = data?.config?.company?.currency || 'ETB';

  const getCategoryName = (categoryId?: string) =>
    categories.find((c) => c.id === categoryId)?.name || 'Uncategorized';

  const canApprove = can('requisitions', 'update') || can('inventory', 'update');
  const canManageApproved =
    user?.roleId === 'role-super-admin' ||
    (user?.roleName || '').trim().toLowerCase() === 'super admin' ||
    canSpecial('manageApprovedRequisitions');
  const canViewAll =
    canSpecial('viewAllStockAllocations') ||
    can('requisitions', 'update') ||
    can('inventory', 'update') ||
    can('reports', 'view');

  const rawMaterials = useMemo(() => {
    const active = products.filter((p) => !p.deletedAt);
    const raw = active.filter((p) => !p.isFinishedGood);
    return raw.length > 0 ? raw : active;
  }, [products]);

  const modalRawMaterials = useMemo(
    () => rawMaterials.filter((p) => !reqBranchId || hasProductInBranch(p, reqBranchId)),
    [rawMaterials, reqBranchId]
  );

  const createBlankReqLine = (
    targetBranchId: string,
    preferredProductId?: string,
    excludeIds?: Set<string>
  ): ReqDraftLine => {
    const branchRaws = rawMaterials.filter(
      (p) => !targetBranchId || hasProductInBranch(p, targetBranchId)
    );
    const preferred = preferredProductId
      ? branchRaws.find((p) => p.id === preferredProductId) ||
        rawMaterials.find((p) => p.id === preferredProductId)
      : undefined;
    const nextUnused = excludeIds
      ? branchRaws.find((p) => !excludeIds.has(p.id))
      : undefined;
    const defaultRaw =
      preferred ||
      nextUnused ||
      branchRaws.find((p) => p.id === 'prod-sugar') ||
      branchRaws[0];
    return {
      key: `reqline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      productId: defaultRaw?.id || '',
      requestedQty: '1',
    };
  };

  const openRequestModal = (preselectedProductId?: string) => {
    const defaultBr =
      (branchFilter !== 'ALL' ? branchFilter : '') ||
      allowedBranches.find((b) => b.id === user?.branchId)?.id ||
      allowedBranches[0]?.id ||
      user?.branchId ||
      '';
    setReqBranchId(defaultBr);
    setReqLines([createBlankReqLine(defaultBr, preselectedProductId)]);
    setReqNotes('');
    setRequestOpen(true);
  };

  const openReviewModal = (req: StockRequisition, decision: 'APPROVED' | 'REJECTED') => {
    setReviewingReq(req);
    setReviewDecision(decision);
    setReviewQty(String(req.requestedQty));
    setReviewNotes('');
  };

  const openCloseModal = (alloc: SalesAllocation) => {
    setClosingAlloc(alloc);
    setActualRemainingInput('0');
    setCloseNotes('');
  };

  const openReverseModal = (req: StockRequisition) => {
    setReversingReq(req);
    setReverseReason('');
  };

  const openEditApprovedModal = (req: StockRequisition) => {
    setEditingApprovedReq(req);
    setEditApprovedProductId(req.productId);
    setEditApprovedBranchId(req.branchId);
    setEditApprovedQty(String(req.approvedQty ?? req.requestedQty));
    setEditApprovedNotes(req.reviewNotes || '');
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqBranchId) {
      toast('Missing Branch', 'Please select a source branch.', 'warning');
      return;
    }
    const validLines = reqLines.filter(
      (l) => l.productId && Number(l.requestedQty) > 0
    );
    if (validLines.length === 0 || validLines.length !== reqLines.length) {
      toast(
        'Invalid Raw Material Line',
        'Every raw material line must have a material selected and quantity greater than 0.',
        'warning'
      );
      return;
    }
    setSaving(true);
    try {
      await api.post('/requisitions', {
        branchId: reqBranchId,
        notes: reqNotes,
        items: validLines.map((l) => ({
          productId: l.productId,
          requestedQty: Number(l.requestedQty),
        })),
      });
      toast(
        'Request Submitted',
        validLines.length > 1
          ? `${validLines.length} raw material requisitions were sent to the Inventory Officer for approval.`
          : 'Your raw material requisition was sent to the Inventory Officer for approval.',
        'success'
      );
      setRequestOpen(false);
      setTab('requests');
      await refreshData();
    } catch (err) {
      toast('Request Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingReq) return;
    setSaving(true);
    try {
      await api.put(`/requisitions/${reviewingReq.id}/review`, {
        decision: reviewDecision,
        approvedQty: reviewDecision === 'APPROVED' ? Number(reviewQty) : undefined,
        reviewNotes,
      });
      toast(
        reviewDecision === 'APPROVED' ? 'Approved & Issued' : 'Request Rejected',
        reviewDecision === 'APPROVED'
          ? `${reviewQty} ${reviewingReq.unit} deducted from branch stock and added to ${reviewingReq.requestedByName}.`
          : `Request ${reviewingReq.requestCode} rejected.`,
        reviewDecision === 'APPROVED' ? 'success' : 'info'
      );
      setReviewingReq(null);
      await refreshData();
    } catch (err) {
      toast('Review Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelRequest = async (req: StockRequisition) => {
    const ok = await confirm({
      title: 'Cancel Requisition',
      message: `Cancel pending request ${req.requestCode} for ${req.requestedQty} ${req.unit}?`,
      confirmLabel: 'Cancel Request',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/requisitions/${req.id}`);
      toast('Request Cancelled', `${req.requestCode} removed.`, 'success');
      await refreshData();
    } catch (err) {
      toast('Cancel Failed', getErrorMessage(err), 'error');
    }
  };

  const handleCloseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closingAlloc) return;
    setSaving(true);
    try {
      const res = await api.post<SalesAllocation>(`/allocations/${closingAlloc.id}/close`, {
        actualRemainingQty: Number(actualRemainingInput || 0),
        notes: closeNotes,
      });
      const updated = res.data;
      toast(
        `Batch Closed (${updated.varianceStatus})`,
        updated.varianceStatus === 'LOSS'
          ? `Loss recorded: ${updated.varianceQty} ${updated.unit} (${updated.varianceAmount.toLocaleString()} ${currency}).`
          : updated.varianceStatus === 'MORE'
          ? `Excess sales profit recorded: +${updated.varianceQty} ${updated.unit} (+${updated.varianceAmount.toLocaleString()} ${currency}).`
          : 'Usage matched allocated stock cleanly (Normal).',
        updated.varianceStatus === 'LOSS' ? 'warning' : 'success'
      );
      setClosingAlloc(null);
      await refreshData();
    } catch (err) {
      toast('Close Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReverseApprovedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversingReq) return;
    setSaving(true);
    try {
      const res = await api.post<{returnedToStockQty: number}>(
        `/requisitions/${reversingReq.id}/reverse`,
        {reason: reverseReason}
      );
      toast(
        'Approved Request Reversed',
        `Reversed ${reversingReq.requestCode} and returned ${res.data.returnedToStockQty} ${reversingReq.unit} back to branch stock.`,
        'success'
      );
      setReversingReq(null);
      await refreshData();
    } catch (err) {
      toast('Reverse Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleEditApprovedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingApprovedReq) return;
    setSaving(true);
    try {
      await api.put(`/requisitions/${editingApprovedReq.id}/approved-edit`, {
        productId: editApprovedProductId,
        branchId: editApprovedBranchId,
        approvedQty: Number(editApprovedQty),
        reviewNotes: editApprovedNotes,
      });
      toast(
        'Approved Request Updated',
        `Updated ${editingApprovedReq.requestCode} and reconciled branch & salesperson stock balances.`,
        'success'
      );
      setEditingApprovedReq(null);
      await refreshData();
    } catch (err) {
      toast('Update Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const matchesBranch = (bId: string) => {
    if (branchFilter !== 'ALL') return bId === branchFilter;
    return hasAllBranches || effectiveAllowedBranchIds.has(bId);
  };

  const branchScopedRequisitions = useMemo(
    () => requisitions.filter((r) => matchesBranch(r.branchId)),
    [requisitions, branchFilter, hasAllBranches, effectiveAllowedBranchIds]
  );

  const branchScopedAllocations = useMemo(
    () =>
      allocations.filter((a) => {
        if (!matchesBranch(a.branchId)) return false;
        const prod = products.find((p) => p.id === a.productId && !p.deletedAt);
        return Boolean(prod && hasProductInBranch(prod, a.branchId));
      }),
    [allocations, products, branchFilter, hasAllBranches, effectiveAllowedBranchIds]
  );

  const pendingCount = useMemo(
    () => branchScopedRequisitions.filter((r) => r.status === 'PENDING').length,
    [branchScopedRequisitions]
  );

  const summary = useMemo(() => {
    let activeCount = 0;
    let totalAllocated = 0;
    let totalUsed = 0;
    let totalRemaining = 0;
    let lossCount = 0;
    let lossAmount = 0;
    let moreCount = 0;
    let moreAmount = 0;

    for (const a of branchScopedAllocations) {
      if (a.status === 'ACTIVE') activeCount++;
      totalAllocated += a.allocatedQty;
      totalUsed += a.usedQty;
      totalRemaining += a.remainingQty;
      if (a.varianceStatus === 'LOSS') {
        lossCount++;
        lossAmount += a.varianceAmount;
      } else if (a.varianceStatus === 'MORE') {
        moreCount++;
        moreAmount += a.varianceAmount;
      }
    }

    return {
      activeCount,
      totalAllocated: Number(totalAllocated.toFixed(3)),
      totalUsed: Number(totalUsed.toFixed(3)),
      totalRemaining: Number(totalRemaining.toFixed(3)),
      lossCount,
      lossAmount: Number(lossAmount.toFixed(2)),
      moreCount,
      moreAmount: Number(moreAmount.toFixed(2)),
    };
  }, [branchScopedAllocations]);

  const availableAllocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branchScopedAllocations.filter((a) => {
      if (a.status !== 'ACTIVE') return false;
      if (!q) return true;
      const prod = products.find((p) => p.id === a.productId);
      const cat = getCategoryName(prod?.categoryId);
      return (
        a.allocationCode.toLowerCase().includes(q) ||
        a.productId.toLowerCase().includes(q) ||
        a.salesPersonName.toLowerCase().includes(q) ||
        (prod?.name || '').toLowerCase().includes(q) ||
        (prod?.sku || '').toLowerCase().includes(q) ||
        (prod?.barcode || '').toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q)
      );
    });
  }, [branchScopedAllocations, search, products, categories]);

  const filteredAllocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branchScopedAllocations.filter((a) => {
      if (usageScope === 'MINE' && a.salesPersonId !== user?.id) return false;
      if (allocFilter === 'ACTIVE' && a.status !== 'ACTIVE') return false;
      if (allocFilter === 'CLOSED' && a.status !== 'CLOSED') return false;
      if (allocFilter === 'REVERSED' && a.status !== 'REVERSED') return false;
      if (
        (allocFilter === 'LOSS' || allocFilter === 'MORE' || allocFilter === 'NORMAL') &&
        a.varianceStatus !== allocFilter
      ) {
        return false;
      }
      if (!q) return true;
      const prod = products.find((p) => p.id === a.productId);
      const cat = getCategoryName(prod?.categoryId);
      return (
        a.allocationCode.toLowerCase().includes(q) ||
        a.productId.toLowerCase().includes(q) ||
        a.salesPersonName.toLowerCase().includes(q) ||
        (prod?.name || '').toLowerCase().includes(q) ||
        (prod?.sku || '').toLowerCase().includes(q) ||
        (prod?.barcode || '').toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q)
      );
    });
  }, [branchScopedAllocations, usageScope, user?.id, allocFilter, search, products, categories]);

  const filteredRequisitions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branchScopedRequisitions.filter((r) => {
      if (reqFilter !== 'ALL' && r.status !== reqFilter) return false;
      if (!q) return true;
      const prod = products.find((p) => p.id === r.productId);
      const cat = getCategoryName(prod?.categoryId);
      return (
        r.requestCode.toLowerCase().includes(q) ||
        r.productId.toLowerCase().includes(q) ||
        r.requestedByName.toLowerCase().includes(q) ||
        (prod?.name || '').toLowerCase().includes(q) ||
        (prod?.sku || '').toLowerCase().includes(q) ||
        (prod?.barcode || '').toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q)
      );
    });
  }, [branchScopedRequisitions, reqFilter, search, products, categories]);

  const latestSupplierByProduct = useMemo(() => {
    const map = new Map<string, string>();
    const sortedPurchases = [...purchases]
      .filter((p) => !p.deletedAt)
      .sort(
        (a, b) =>
          new Date(b.purchaseDate || b.createdAt).getTime() -
          new Date(a.purchaseDate || a.createdAt).getTime()
      );
    for (const p of sortedPurchases) {
      for (const it of p.items || []) {
        if (it.productId && !map.has(it.productId) && p.supplierName) {
          map.set(it.productId, p.supplierName);
        }
      }
    }
    return map;
  }, [purchases]);

  const expiringRawProductIds = useMemo(() => {
    const ids = new Set<string>();
    const now = Date.now();
    for (const b of batches) {
      if (b.deletedAt || b.quantity <= 0 || !b.expiryDate) continue;
      if (!matchesBranch(b.branchId)) continue;
      const daysLeft = Math.ceil((new Date(b.expiryDate).getTime() - now) / 86400000);
      if (daysLeft <= nearExpiryDays) {
        ids.add(b.productId);
      }
    }
    return ids;
  }, [batches, nearExpiryDays, branchFilter, hasAllBranches, effectiveAllowedBranchIds]);

  const getScopedMaterialStock = (p: Product) => {
    if (branchFilter !== 'ALL') {
      return Number(p.branchStocks?.[branchFilter] ?? 0);
    }
    if (hasAllBranches) {
      const vals = Object.values(p.branchStocks || {});
      return vals.length > 0 ? vals.reduce((s, v) => s + Number(v || 0), 0) : Number(p.currentQty || 0);
    }
    let total = 0;
    effectiveAllowedBranchIds.forEach((bId) => {
      total += Number(p.branchStocks?.[bId] ?? 0);
    });
    return total;
  };

  type MaterialCatalogRow = {
    product: Product;
    currentStock: number;
    supplier: string;
    isExpiring: boolean;
    status: 'OUT' | 'LOW' | 'EXPIRING' | 'HEALTHY';
  };

  const catalogRows = useMemo<MaterialCatalogRow[]>(() => {
    return rawMaterials
      .filter((p) => {
        if (branchFilter !== 'ALL') return hasProductInBranch(p, branchFilter);
        if (hasAllBranches) return true;
        return Array.from(effectiveAllowedBranchIds).some((bId) => hasProductInBranch(p, bId));
      })
      .map((p) => {
        const currentStock = getScopedMaterialStock(p);
        const isExpiring = expiringRawProductIds.has(p.id);
        const status: MaterialCatalogRow['status'] =
          currentStock <= 0
            ? 'OUT'
            : currentStock <= p.reorderLevel
            ? 'LOW'
            : isExpiring
            ? 'EXPIRING'
            : 'HEALTHY';
        return {
          product: p,
          currentStock,
          supplier: latestSupplierByProduct.get(p.id) || '—',
          isExpiring,
          status,
        };
      });
  }, [
    rawMaterials,
    branchFilter,
    hasAllBranches,
    effectiveAllowedBranchIds,
    expiringRawProductIds,
    latestSupplierByProduct,
  ]);

  const catalogStats = useMemo(() => {
    return {
      total: catalogRows.length,
      low: catalogRows.filter((r) => r.currentStock > 0 && r.currentStock <= r.product.reorderLevel).length,
      expiring: catalogRows.filter((r) => r.isExpiring).length,
      out: catalogRows.filter((r) => r.currentStock <= 0).length,
    };
  }, [catalogRows]);

  const filteredCatalogRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalogRows.filter((row) => {
      if (catalogFilter === 'LOW' && !(row.currentStock > 0 && row.currentStock <= row.product.reorderLevel)) {
        return false;
      }
      if (catalogFilter === 'EXPIRING' && !row.isExpiring) return false;
      if (catalogFilter === 'OUT' && row.currentStock > 0) return false;
      if (catalogFilter === 'HEALTHY' && row.status !== 'HEALTHY') return false;
      if (!q) return true;
      const cat = getCategoryName(row.product.categoryId);
      return (
        row.product.name.toLowerCase().includes(q) ||
        row.product.sku.toLowerCase().includes(q) ||
        row.product.barcode.toLowerCase().includes(q) ||
        row.supplier.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q)
      );
    });
  }, [catalogRows, catalogFilter, search, categories]);

  const catalogAccessors = useMemo(
    () => ({
      name: (r: MaterialCatalogRow) => r.product.name,
      sku: (r: MaterialCatalogRow) => r.product.sku,
      unit: (r: MaterialCatalogRow) => r.product.unit,
      stock: (r: MaterialCatalogRow) => r.currentStock,
      minStock: (r: MaterialCatalogRow) => r.product.reorderLevel,
      cost: (r: MaterialCatalogRow) => r.product.costPrice,
      supplier: (r: MaterialCatalogRow) => r.supplier,
      status: (r: MaterialCatalogRow) => r.status,
    }),
    []
  );
  const catalogSort = useSortableData(filteredCatalogRows, catalogAccessors);
  const catalogPagination = useTablePagination(catalogSort.sortedItems);

  const availableAccessors = useMemo(
    () => ({
      code: (a: SalesAllocation) => a.allocationCode,
      material: (a: SalesAllocation) => products.find((p) => p.id === a.productId)?.name || a.productId,
      sku: (a: SalesAllocation) => products.find((p) => p.id === a.productId)?.sku || '',
      category: (a: SalesAllocation) => getCategoryName(products.find((p) => p.id === a.productId)?.categoryId),
      holder: (a: SalesAllocation) => a.salesPersonName,
      approved: (a: SalesAllocation) => a.allocatedQty,
      used: (a: SalesAllocation) => a.usedQty,
      remaining: (a: SalesAllocation) => a.remainingQty,
    }),
    [products, categories]
  );
  const availableSort = useSortableData(availableAllocations, availableAccessors);
  const availablePagination = useTablePagination(availableSort.sortedItems);

  const allocAccessors = useMemo(
    () => ({
      code: (a: SalesAllocation) => a.allocationCode,
      material: (a: SalesAllocation) => products.find((p) => p.id === a.productId)?.name || a.productId,
      sku: (a: SalesAllocation) => products.find((p) => p.id === a.productId)?.sku || '',
      category: (a: SalesAllocation) => getCategoryName(products.find((p) => p.id === a.productId)?.categoryId),
      holder: (a: SalesAllocation) => a.salesPersonName,
      branch: (a: SalesAllocation) => branches.find((b) => b.id === a.branchId)?.code || a.branchId,
      approved: (a: SalesAllocation) => a.allocatedQty,
      used: (a: SalesAllocation) => a.usedQty,
      remaining: (a: SalesAllocation) => a.remainingQty,
      variance: (a: SalesAllocation) => a.varianceStatus,
      status: (a: SalesAllocation) => a.status,
    }),
    [products, categories, branches]
  );
  const allocSort = useSortableData(filteredAllocations, allocAccessors);
  const allocPagination = useTablePagination(allocSort.sortedItems);

  const reqAccessors = useMemo(
    () => ({
      code: (r: StockRequisition) => r.requestCode,
      material: (r: StockRequisition) => products.find((p) => p.id === r.productId)?.name || r.productId,
      branch: (r: StockRequisition) => branches.find((b) => b.id === r.branchId)?.name || r.branchId,
      requestedBy: (r: StockRequisition) => r.requestedByName,
      qty: (r: StockRequisition) => r.requestedQty,
      avail: (r: StockRequisition) => products.find((p) => p.id === r.productId)?.branchStocks?.[r.branchId] ?? 0,
      status: (r: StockRequisition) => r.status,
      reviewer: (r: StockRequisition) => r.reviewedByName || '',
    }),
    [products, branches]
  );
  const reqSort = useSortableData(filteredRequisitions, reqAccessors);
  const reqPagination = useTablePagination(reqSort.sortedItems);

  // Live preview when closing an allocation batch
  const closePreview = useMemo(() => {
    if (!closingAlloc) return null;
    const ret = Math.max(0, Math.min(closingAlloc.allocatedQty, Number(actualRemainingInput || 0)));
    const actualConsumed = Number((closingAlloc.allocatedQty - ret).toFixed(4));
    const diff = Number((closingAlloc.usedQty - actualConsumed).toFixed(4));
    if (diff < -0.0001) {
      const qty = Number(Math.abs(diff).toFixed(4));
      return {
        status: 'LOSS' as const,
        qty,
        amount: Number((qty * closingAlloc.unitCost).toFixed(2)),
        actualConsumed,
      };
    }
    if (diff > 0.0001) {
      const qty = Number(diff.toFixed(4));
      return {
        status: 'MORE' as const,
        qty,
        amount: Number((qty * closingAlloc.unitCost).toFixed(2)),
        actualConsumed,
      };
    }
    return {
      status: 'NORMAL' as const,
      qty: 0,
      amount: 0,
      actualConsumed,
    };
  }, [closingAlloc, actualRemainingInput]);

  const exportRows = filteredAllocations.map((a) => {
    const prod = products.find((p) => p.id === a.productId);
    const br = branches.find((b) => b.id === a.branchId);
    return {
      code: a.allocationCode,
      materialId: prod?.id || a.productId,
      material: prod?.name || a.productId,
      skuBarcode: prod ? `${prod.sku} / ${prod.barcode}` : '—',
      category: getCategoryName(prod?.categoryId),
      salesPerson: a.salesPersonName,
      branch: br?.name || a.branchId,
      allocated: `${a.allocatedQty} ${a.unit}`,
      used: `${a.usedQty} ${a.unit}`,
      remaining: `${a.remainingQty} ${a.unit}`,
      returned: `${a.returnedQty} ${a.unit}`,
      varianceStatus: a.varianceStatus,
      varianceQty: a.varianceQty > 0 ? `${a.varianceQty} ${a.unit}` : '0',
      varianceAmount: `${a.varianceAmount.toLocaleString()} ${currency}`,
      status: a.status,
      date: new Date(a.createdAt).toLocaleString(),
    };
  });

  const renderVarianceBadge = (a: SalesAllocation) => {
    if (a.varianceStatus === 'LOSS') {
      return (
        <div className="inline-flex flex-col">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 w-fit">
            <TrendingDown className="w-3 h-3" /> LOSS
          </span>
          <span className="text-[11px] font-mono text-red-600 dark:text-red-400 mt-0.5">
            -{a.varianceQty} {a.unit} ({a.varianceAmount.toLocaleString()} {currency})
          </span>
        </div>
      );
    }
    if (a.varianceStatus === 'MORE') {
      return (
        <div className="inline-flex flex-col">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 w-fit">
            <TrendingUp className="w-3 h-3" /> MORE (Profit)
          </span>
          <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
            +{a.varianceQty} {a.unit} (+{a.varianceAmount.toLocaleString()} {currency})
          </span>
        </div>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-black dark:bg-slate-800 dark:text-white border border-[var(--brand-primary)]/40">
        NORMAL
      </span>
    );
  };

  return (
    <div className="space-y-5">
      <ErpPageHeader
        title="Raw Materials & Production Allocation"
        subtitle={
          canViewAll
            ? 'Monitor raw material stock health, approve branch requisitions, and track recipe production consumption and batch variance.'
            : 'Browse raw materials catalog, request stock from Inventory Officers, track My Usage, and close finished batches.'
        }
        badge={`${catalogStats.total} Materials`}
        actions={
          <>
            {can('requisitions', 'export') && (
              <ExportToolbar
                filename="guansa-raw-materials"
                title="Raw Materials Allocations & Variance Report"
                columns={[
                  {header: 'Allocation Code', key: 'code'},
                  {header: 'Raw Material ID', key: 'materialId'},
                  {header: 'Raw Material', key: 'material'},
                  {header: 'SKU / Barcode', key: 'skuBarcode'},
                  {header: 'Category', key: 'category'},
                  {header: 'Salesperson', key: 'salesPerson'},
                  {header: 'Branch', key: 'branch'},
                  {header: 'Approved', key: 'allocated'},
                  {header: 'Used / Produced', key: 'used'},
                  {header: 'Remaining', key: 'remaining'},
                  {header: 'Returned', key: 'returned'},
                  {header: 'Variance', key: 'varianceStatus'},
                  {header: 'Var. Qty', key: 'varianceQty'},
                  {header: `Var. Amount (${currency})`, key: 'varianceAmount'},
                  {header: 'Status', key: 'status'},
                ]}
                rows={exportRows}
              />
            )}
            {can('requisitions', 'create') && (
              <button
                type="button"
                onClick={() => openRequestModal()}
                style={{backgroundColor: 'var(--brand-btn)'}}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] text-sm font-semibold text-white hover:opacity-95 whitespace-nowrap shadow-xs"
              >
                <Plus className="w-4 h-4" />
                Request Raw Material
              </button>
            )}
          </>
        }
      />

      {/* Primary Raw Materials Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <ErpKpiCard
          label="Total Materials"
          value={catalogStats.total}
          icon={Layers}
          tone="primary"
          subtitle="Active raw ingredients in scope"
          active={tab === 'catalog' && catalogFilter === 'ALL'}
          onClick={() => {
            setCatalogFilter('ALL');
            setTab('catalog');
          }}
        />
        <ErpKpiCard
          label="Low Stock"
          value={catalogStats.low}
          icon={AlertTriangle}
          tone={catalogStats.low > 0 ? 'warning' : 'success'}
          subtitle="At or below reorder point"
          active={tab === 'catalog' && catalogFilter === 'LOW'}
          onClick={() => {
            setCatalogFilter('LOW');
            setTab('catalog');
          }}
        />
        <ErpKpiCard
          label="Expiring Soon"
          value={catalogStats.expiring}
          icon={Clock}
          tone={catalogStats.expiring > 0 ? 'warning' : 'neutral'}
          subtitle={`Within ${nearExpiryDays}-day expiry window`}
          active={tab === 'catalog' && catalogFilter === 'EXPIRING'}
          onClick={() => {
            setCatalogFilter('EXPIRING');
            setTab('catalog');
          }}
        />
        <ErpKpiCard
          label="Out Of Stock"
          value={catalogStats.out}
          icon={PackageX}
          tone={catalogStats.out > 0 ? 'danger' : 'success'}
          subtitle="Zero warehouse balance"
          active={tab === 'catalog' && catalogFilter === 'OUT'}
          onClick={() => {
            setCatalogFilter('OUT');
            setTab('catalog');
          }}
        />
      </div>

      {/* Production Allocation & Variance Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setTab('requests')}
          className="erp-card p-3.5 text-left hover:border-[var(--brand-primary)] transition flex items-center justify-between gap-2"
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#D97706] dark:text-amber-300">
              Pending Requisitions
            </p>
            <p className="text-lg font-bold font-mono tabular-nums text-[#D97706] dark:text-amber-300 mt-0.5">
              {pendingCount}
            </p>
          </div>
          <ClipboardList className="w-4 h-4 text-[#D97706] dark:text-amber-300 shrink-0" />
        </button>
        <button
          type="button"
          onClick={() => setTab('available')}
          className="erp-card p-3.5 text-left hover:border-[var(--brand-primary)] transition flex items-center justify-between gap-2"
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#1D4ED8] dark:text-blue-300">
              Active Batches / Used
            </p>
            <p className="text-lg font-bold font-mono tabular-nums text-[#1D4ED8] dark:text-blue-300 mt-0.5">
              {summary.activeCount}{' '}
              <span className="text-xs font-normal opacity-80">
                ({summary.totalUsed} used)
              </span>
            </p>
          </div>
          <Boxes className="w-4 h-4 text-[#1D4ED8] dark:text-blue-300 shrink-0" />
        </button>
        <button
          type="button"
          onClick={() => {
            setAllocFilter('LOSS');
            setTab('usage');
          }}
          className="erp-card p-3.5 text-left hover:border-[var(--brand-primary)] transition flex items-center justify-between gap-2"
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#DC2626] dark:text-red-300">
              Loss Variance ({summary.lossCount})
            </p>
            <p className="text-lg font-bold font-mono tabular-nums text-[#DC2626] dark:text-red-300 mt-0.5">
              {summary.lossAmount.toLocaleString()} {currency}
            </p>
          </div>
          <TrendingDown className="w-4 h-4 text-[#DC2626] dark:text-red-300 shrink-0" />
        </button>
        <button
          type="button"
          onClick={() => {
            setAllocFilter('MORE');
            setTab('usage');
          }}
          className="erp-card p-3.5 text-left hover:border-[var(--brand-primary)] transition flex items-center justify-between gap-2"
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#059669] dark:text-emerald-300">
              Excess Yield ({summary.moreCount})
            </p>
            <p className="text-lg font-bold font-mono tabular-nums text-[#059669] dark:text-emerald-300 mt-0.5">
              +{summary.moreAmount.toLocaleString()} {currency}
            </p>
          </div>
          <TrendingUp className="w-4 h-4 text-[#059669] dark:text-emerald-300 shrink-0" />
        </button>
      </div>

      {/* Navigation Tabs + Filters */}
      <div className="erp-card p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {key: 'catalog', label: `Materials Catalog (${catalogStats.total})`, icon: Layers},
                {key: 'available', label: `Available Batches (${availableAllocations.length})`, icon: Boxes},
                {key: 'usage', label: `My Usage & Variance (${branchScopedAllocations.length})`, icon: PackageCheck},
                {key: 'requests', label: `Requisition Queue (${pendingCount} Pending)`, icon: ClipboardList},
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  style={active ? {backgroundColor: 'var(--brand-btn)'} : undefined}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    active
                      ? 'text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative min-w-[220px] max-w-sm flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search material, SKU, barcode, supplier, allocation..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 focus:border-[var(--brand-primary)]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <BranchFilterSelect value={branchFilter} onChange={setBranchFilter} />

            {tab === 'catalog' && (
              <select
                aria-label="Filter materials catalog status"
                value={catalogFilter}
                onChange={(e) => setCatalogFilter(e.target.value as CatalogFilter)}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="HEALTHY">Healthy</option>
                <option value="LOW">Low Stock</option>
                <option value="EXPIRING">Expiring Soon</option>
                <option value="OUT">Out Of Stock</option>
              </select>
            )}

            {tab === 'usage' && (
              <>
                {canViewAll && (
                  <select
                    aria-label="Scope Filter"
                    value={usageScope}
                    onChange={(e) => setUsageScope(e.target.value as 'ALL' | 'MINE')}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="ALL">All Branch Staff</option>
                    <option value="MINE">My Usage Only</option>
                  </select>
                )}
                <select
                  value={allocFilter}
                  onChange={(e) => setAllocFilter(e.target.value as AllocFilter)}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                >
                  <option value="ALL">All Allocations</option>
                  <option value="ACTIVE">Active Only</option>
                  <option value="CLOSED">Closed Only</option>
                  <option value="REVERSED">Reversed Only</option>
                  <option value="LOSS">Loss Only</option>
                  <option value="MORE">More / Profit Only</option>
                  <option value="NORMAL">Normal Only</option>
                </select>
              </>
            )}

            {tab === 'requests' && (
              <select
                value={reqFilter}
                onChange={(e) => setReqFilter(e.target.value as ReqFilter)}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING">Pending Approval</option>
                <option value="APPROVED">Approved</option>
                <option value="REJECTED">Rejected</option>
                <option value="REVERSED">Reversed</option>
              </select>
            )}
          </div>
        </div>
      </div>

      {/* Tab 0: Raw Materials Catalog Table */}
      {tab === 'catalog' && (
        <div className="space-y-3">
          <TablePaginationBar
            totalItems={catalogPagination.totalItems}
            startRecord={catalogPagination.startRecord}
            endRecord={catalogPagination.endRecord}
            currentPage={catalogPagination.currentPage}
            totalPages={catalogPagination.totalPages}
            pageSize={catalogPagination.pageSize}
            onPageSizeChange={catalogPagination.setPageSize}
            onPageChange={catalogPagination.setCurrentPage}
          />
          <div className="erp-card overflow-hidden">
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead>
                  <tr>
                    <SortableTh label="Material" sortKey="name" sort={catalogSort.sort} onSort={catalogSort.toggleSort} />
                    <SortableTh label="SKU" sortKey="sku" sort={catalogSort.sort} onSort={catalogSort.toggleSort} />
                    <SortableTh label="Unit" sortKey="unit" sort={catalogSort.sort} onSort={catalogSort.toggleSort} />
                    <SortableTh label="Current Stock" sortKey="stock" sort={catalogSort.sort} onSort={catalogSort.toggleSort} align="right" />
                    <SortableTh label="Minimum Stock" sortKey="minStock" sort={catalogSort.sort} onSort={catalogSort.toggleSort} align="right" />
                    <SortableTh label={`Cost (${currency})`} sortKey="cost" sort={catalogSort.sort} onSort={catalogSort.toggleSort} align="right" />
                    <SortableTh label="Supplier" sortKey="supplier" sort={catalogSort.sort} onSort={catalogSort.toggleSort} />
                    <SortableTh label="Status" sortKey="status" sort={catalogSort.sort} onSort={catalogSort.toggleSort} />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {catalogPagination.paginatedItems.map((row) => {
                    const p = row.product;
                    return (
                      <tr key={p.id}>
                        <td>
                          <div className="font-semibold text-slate-900 dark:text-white">{p.name}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {getCategoryName(p.categoryId)}
                          </div>
                        </td>
                        <td className="font-mono text-xs text-slate-700 dark:text-slate-300">
                          <div>{p.sku}</div>
                          <div className="text-[11px] text-slate-500">{p.barcode}</div>
                        </td>
                        <td className="text-xs font-medium text-slate-700 dark:text-slate-300">{p.unit}</td>
                        <td className="text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                          {row.currentStock} {p.unit}
                        </td>
                        <td className="text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                          {p.reorderLevel} {p.unit}
                        </td>
                        <td className="text-right font-mono tabular-nums text-slate-900 dark:text-white">
                          {Number(p.costPrice).toLocaleString()} {currency}
                        </td>
                        <td className="text-xs text-slate-700 dark:text-slate-300">{row.supplier}</td>
                        <td>
                          {row.status === 'OUT' ? (
                            <ErpStatusBadge label="Out Of Stock" tone="danger" />
                          ) : row.status === 'LOW' ? (
                            <ErpStatusBadge label="Low Stock" tone="warning" />
                          ) : row.status === 'EXPIRING' ? (
                            <ErpStatusBadge label="Expiring Soon" tone="warning" />
                          ) : (
                            <ErpStatusBadge label="Healthy" tone="success" />
                          )}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          {can('requisitions', 'create') && (
                            <button
                              type="button"
                              onClick={() => openRequestModal(p.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Request Stock
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredCatalogRows.length === 0 && (
                    <tr>
                      <td colSpan={9}>
                        <ErpEmptyState
                          icon={Layers}
                          title="No raw materials match your filters"
                          description="Adjust search terms, branch scope, or status filter."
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

      {/* Tab 1 (Default): Available Raw Material */}
      {tab === 'available' && (
        <div className="space-y-3">
          <TablePaginationBar
            totalItems={availablePagination.totalItems}
            startRecord={availablePagination.startRecord}
            endRecord={availablePagination.endRecord}
            currentPage={availablePagination.currentPage}
            totalPages={availablePagination.totalPages}
            pageSize={availablePagination.pageSize}
            onPageSizeChange={availablePagination.setPageSize}
            onPageChange={availablePagination.setCurrentPage}
          />
          <div className="erp-card overflow-hidden">
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead>
                  <tr>
                    <SortableTh label="Raw Material ID" sortKey="code" sort={availableSort.sort} onSort={availableSort.toggleSort} />
                    <SortableTh label="Raw Material" sortKey="material" sort={availableSort.sort} onSort={availableSort.toggleSort} />
                    <SortableTh label="SKU / Barcode" sortKey="sku" sort={availableSort.sort} onSort={availableSort.toggleSort} />
                    <SortableTh label="Category" sortKey="category" sort={availableSort.sort} onSort={availableSort.toggleSort} />
                    <SortableTh label="Branch / Holder" sortKey="holder" sort={availableSort.sort} onSort={availableSort.toggleSort} />
                    <SortableTh label="Approved" sortKey="approved" sort={availableSort.sort} onSort={availableSort.toggleSort} align="right" />
                    <SortableTh label="Used / Produced" sortKey="used" sort={availableSort.sort} onSort={availableSort.toggleSort} align="right" />
                    <SortableTh label="Remaining" sortKey="remaining" sort={availableSort.sort} onSort={availableSort.toggleSort} align="right" />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {availablePagination.paginatedItems.map((a) => {
                    const prod = products.find((p) => p.id === a.productId);
                    const br = branches.find((b) => b.id === a.branchId);
                    const branchAvail = prod?.branchStocks?.[a.branchId] ?? 0;
                    const pctUsed =
                      a.allocatedQty > 0
                        ? Math.min(100, Math.round((a.usedQty / a.allocatedQty) * 100))
                        : 0;
                    const canCloseThis =
                      canViewAll ||
                      (can('requisitions', 'create') && a.salesPersonId === user?.id);

                    return (
                      <tr key={a.id}>
                        <td>
                          <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                            {a.allocationCode}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {prod?.id || a.productId}
                          </div>
                        </td>
                        <td>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {prod?.name || a.productId}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            Issued {new Date(a.createdAt).toLocaleDateString()} · {a.unitCost} {currency}/{a.unit}
                          </div>
                        </td>
                        <td className="font-mono text-xs text-slate-700 dark:text-slate-300">
                          <div>{prod?.sku || '—'}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {prod?.barcode || '—'}
                          </div>
                        </td>
                        <td className="text-xs text-slate-700 dark:text-slate-300">
                          {getCategoryName(prod?.categoryId)}
                        </td>
                        <td className="text-xs text-slate-700 dark:text-slate-300">
                          <div className="font-semibold">{br?.code || a.branchId}</div>
                          <div className="text-[11px] text-slate-500">{a.salesPersonName}</div>
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-white">
                          {a.allocatedQty} {a.unit}
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-white">
                          {a.usedQty} {a.unit}
                          <div className="w-20 ml-auto h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 mt-1 overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${pctUsed}%`,
                                backgroundColor: 'var(--brand-primary)',
                              }}
                            />
                          </div>
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-white">
                          <div>
                            {a.remainingQty} {a.unit}
                          </div>
                          <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            Store: {branchAvail} {a.unit}
                          </div>
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingAlloc(a)}
                              className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="View recipe preparation usage breakdown"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            {canCloseThis && (
                              <button
                                type="button"
                                onClick={() => openCloseModal(a)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-50 text-amber-700 hover:bg-amber-100 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-900/60"
                                title="Mark raw material batch finished & calculate variance"
                              >
                                <Flag className="w-3.5 h-3.5" />
                                Finish Batch
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {availableAllocations.length === 0 && (
                    <tr>
                      <td colSpan={9}>
                        <ErpEmptyState
                          icon={Boxes}
                          title="No active raw material allocations in this branch"
                          description="Request raw materials from the Inventory Officer or browse the Materials Catalog tab."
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

      {/* Tab 2: My Usage (Allocations, Used & Variance) */}
      {tab === 'usage' && (
        <div className="space-y-3">
          <TablePaginationBar
            totalItems={allocPagination.totalItems}
            startRecord={allocPagination.startRecord}
            endRecord={allocPagination.endRecord}
            currentPage={allocPagination.currentPage}
            totalPages={allocPagination.totalPages}
            pageSize={allocPagination.pageSize}
            onPageSizeChange={allocPagination.setPageSize}
            onPageChange={allocPagination.setCurrentPage}
          />
          <div className="erp-card overflow-hidden">
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead>
                  <tr>
                    <SortableTh label="Raw Material ID" sortKey="code" sort={allocSort.sort} onSort={allocSort.toggleSort} />
                    <SortableTh label="Raw Material" sortKey="material" sort={allocSort.sort} onSort={allocSort.toggleSort} />
                    <SortableTh label="SKU / Barcode" sortKey="sku" sort={allocSort.sort} onSort={allocSort.toggleSort} />
                    <SortableTh label="Category" sortKey="category" sort={allocSort.sort} onSort={allocSort.toggleSort} />
                    <SortableTh label="Salesperson" sortKey="holder" sort={allocSort.sort} onSort={allocSort.toggleSort} />
                    <SortableTh label="Branch" sortKey="branch" sort={allocSort.sort} onSort={allocSort.toggleSort} />
                    <SortableTh label="Approved" sortKey="approved" sort={allocSort.sort} onSort={allocSort.toggleSort} align="right" />
                    <SortableTh label="Used / Produced" sortKey="used" sort={allocSort.sort} onSort={allocSort.toggleSort} align="right" />
                    <SortableTh label="Remaining" sortKey="remaining" sort={allocSort.sort} onSort={allocSort.toggleSort} align="right" />
                    <SortableTh label="Variance" sortKey="variance" sort={allocSort.sort} onSort={allocSort.toggleSort} />
                    <SortableTh label="State" sortKey="status" sort={allocSort.sort} onSort={allocSort.toggleSort} />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {allocPagination.paginatedItems.map((a) => {
                    const prod = products.find((p) => p.id === a.productId);
                    const br = branches.find((b) => b.id === a.branchId);
                    const pctUsed =
                      a.allocatedQty > 0
                        ? Math.min(100, Math.round((a.usedQty / a.allocatedQty) * 100))
                        : 0;
                    const canCloseThis =
                      a.status === 'ACTIVE' &&
                      (canViewAll ||
                        (can('requisitions', 'create') && a.salesPersonId === user?.id));

                    return (
                      <tr key={a.id}>
                        <td>
                          <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                            {a.allocationCode}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {prod?.id || a.productId}
                          </div>
                        </td>
                        <td>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {prod?.name || a.productId}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {new Date(a.createdAt).toLocaleDateString()} · {a.unitCost} {currency}/{a.unit}
                          </div>
                        </td>
                        <td className="font-mono text-xs text-slate-700 dark:text-slate-300">
                          <div>{prod?.sku || '—'}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {prod?.barcode || '—'}
                          </div>
                        </td>
                        <td className="text-xs text-slate-700 dark:text-slate-300">
                          {getCategoryName(prod?.categoryId)}
                        </td>
                        <td className="text-xs font-medium text-slate-900 dark:text-white">
                          {a.salesPersonName}
                        </td>
                        <td className="text-xs text-slate-700 dark:text-slate-300">
                          {br?.code || a.branchId}
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-white">
                          {a.allocatedQty} {a.unit}
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-white">
                          {a.usedQty} {a.unit}
                          <div className="w-20 ml-auto h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 mt-1 overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${pctUsed}%`,
                                backgroundColor:
                                  a.varianceStatus === 'MORE'
                                    ? '#10B981'
                                    : a.varianceStatus === 'LOSS'
                                    ? '#EF4444'
                                    : 'var(--brand-primary)',
                              }}
                            />
                          </div>
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-white">
                          {a.remainingQty} {a.unit}
                          {a.returnedQty > 0 && (
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              Ret: {a.returnedQty} {a.unit}
                            </div>
                          )}
                        </td>
                        <td>{renderVarianceBadge(a)}</td>
                        <td>
                          {a.status === 'ACTIVE' ? (
                            <ErpStatusBadge label="ACTIVE" tone="primary" />
                          ) : a.status === 'REVERSED' ? (
                            <ErpStatusBadge label="REVERSED" tone="warning" />
                          ) : (
                            <ErpStatusBadge label={a.status} tone="neutral" />
                          )}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setViewingAlloc(a)}
                              className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="View sales usage breakdown"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            {canCloseThis && (
                              <button
                                type="button"
                                onClick={() => openCloseModal(a)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-50 text-amber-700 hover:bg-amber-100 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-900/60"
                                title="Mark raw material finished & calculate variance"
                              >
                                <Flag className="w-3.5 h-3.5" />
                                Finish Batch
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {filteredAllocations.length === 0 && (
                    <tr>
                      <td colSpan={12}>
                        <ErpEmptyState
                          icon={PackageCheck}
                          title="No raw material allocations found"
                          description="Submit a requisition to allocate warehouse materials for production."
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

      {/* Tab 3: Requisitions Table */}
      {tab === 'requests' && (
        <div className="space-y-3">
          <TablePaginationBar
            totalItems={reqPagination.totalItems}
            startRecord={reqPagination.startRecord}
            endRecord={reqPagination.endRecord}
            currentPage={reqPagination.currentPage}
            totalPages={reqPagination.totalPages}
            pageSize={reqPagination.pageSize}
            onPageSizeChange={reqPagination.setPageSize}
            onPageChange={reqPagination.setCurrentPage}
          />
          <div className="erp-card overflow-hidden">
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead>
                  <tr>
                    <SortableTh label="Request #" sortKey="code" sort={reqSort.sort} onSort={reqSort.toggleSort} />
                    <SortableTh label="Raw Material" sortKey="material" sort={reqSort.sort} onSort={reqSort.toggleSort} />
                    <SortableTh label="Branch" sortKey="branch" sort={reqSort.sort} onSort={reqSort.toggleSort} />
                    <SortableTh label="Requested By" sortKey="requestedBy" sort={reqSort.sort} onSort={reqSort.toggleSort} />
                    <SortableTh label="Requested Qty" sortKey="qty" sort={reqSort.sort} onSort={reqSort.toggleSort} align="right" />
                    <SortableTh label="Branch Avail." sortKey="avail" sort={reqSort.sort} onSort={reqSort.toggleSort} align="right" />
                    <SortableTh label="Status" sortKey="status" sort={reqSort.sort} onSort={reqSort.toggleSort} />
                    <SortableTh label="Controller Review" sortKey="reviewer" sort={reqSort.sort} onSort={reqSort.toggleSort} />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {reqPagination.paginatedItems.map((r) => {
                    const prod = products.find((p) => p.id === r.productId);
                    const br = branches.find((b) => b.id === r.branchId);
                    const branchAvail = prod?.branchStocks?.[r.branchId] ?? 0;
                    const canCancel =
                      (r.status === 'PENDING' && r.requestedById === user?.id && can('requisitions', 'create')) ||
                      can('requisitions', 'delete');

                    const linkedAlloc = allocations.find(
                      (a) => a.id === r.allocationId || a.requisitionId === r.id
                    );
                    const canEditApprovedRow =
                      r.status === 'APPROVED' &&
                      canManageApproved &&
                      (!linkedAlloc || linkedAlloc.status === 'ACTIVE');
                    const canReverseApprovedRow = r.status === 'APPROVED' && canManageApproved;

                    return (
                      <tr key={r.id}>
                        <td>
                          <div className="font-mono text-xs font-semibold text-slate-900 dark:text-white">
                            {r.requestCode}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {new Date(r.createdAt).toLocaleString()}
                          </div>
                        </td>
                        <td>
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {prod?.name || r.productId}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {prod?.sku || '—'} / {prod?.barcode || '—'} · {getCategoryName(prod?.categoryId)}
                          </div>
                          {r.notes && (
                            <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-[220px]">
                              {r.notes}
                            </div>
                          )}
                        </td>
                        <td className="text-xs text-slate-700 dark:text-slate-300">
                          {br?.name || r.branchId}
                        </td>
                        <td className="text-xs font-medium text-slate-900 dark:text-white">
                          {r.requestedByName}
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs font-bold text-slate-900 dark:text-white">
                          {r.requestedQty} {r.unit}
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300">
                          {branchAvail} {r.unit}
                        </td>
                        <td>
                          {r.status === 'APPROVED' ? (
                            <ErpStatusBadge label="APPROVED" tone="success" />
                          ) : r.status === 'REJECTED' ? (
                            <ErpStatusBadge label="REJECTED" tone="danger" />
                          ) : r.status === 'REVERSED' ? (
                            <ErpStatusBadge label="REVERSED" tone="neutral" />
                          ) : (
                            <ErpStatusBadge label="PENDING" tone="warning" />
                          )}
                        </td>
                        <td className="text-xs text-slate-700 dark:text-slate-300">
                          {r.reviewedByName ? (
                            <div>
                              <span className="font-medium text-slate-900 dark:text-white">{r.reviewedByName}</span>
                              {(r.status === 'APPROVED' || r.status === 'REVERSED') && (
                                <span className="ml-1 font-mono text-[#10B981]">
                                  ({r.approvedQty} {r.unit})
                                </span>
                              )}
                              {r.reviewNotes && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {r.reviewNotes}
                                </div>
                              )}
                              {r.editedByName && (
                                <div className="text-[11px] text-[#2563EB] font-medium">
                                  Edited by {r.editedByName}
                                </div>
                              )}
                              {r.status === 'REVERSED' && r.reversedByName && (
                                <div className="text-[11px] text-purple-700 dark:text-purple-300 font-medium">
                                  Reversed by {r.reversedByName}
                                  {r.reverseReason ? ` (${r.reverseReason})` : ''}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400">Pending review</span>
                          )}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {r.status === 'PENDING' && canApprove && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openReviewModal(r, 'APPROVED')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openReviewModal(r, 'REJECTED')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-red-50 text-red-700 hover:bg-red-100 dark:bg-red-950/50 dark:text-red-300"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  Reject
                                </button>
                              </>
                            )}
                            {canEditApprovedRow && (
                              <button
                                type="button"
                                onClick={() => openEditApprovedModal(r)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                title="Edit approved quantity or details (Privileged)"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                                Edit
                              </button>
                            )}
                            {canReverseApprovedRow && (
                              <button
                                type="button"
                                onClick={() => openReverseModal(r)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-purple-50 text-purple-700 hover:bg-purple-100 dark:bg-purple-950/50 dark:text-purple-300"
                                title="Reverse approved request & return remaining stock (Privileged)"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Reverse
                              </button>
                            )}
                            {canCancel && r.status !== 'APPROVED' && (
                              <button
                                type="button"
                                onClick={() => void handleCancelRequest(r)}
                                className="px-2 py-1 text-xs rounded-lg text-slate-600 dark:text-slate-300 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                              >
                                Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {filteredRequisitions.length === 0 && (
                    <tr>
                      <td colSpan={9}>
                        <ErpEmptyState
                          icon={ClipboardList}
                          title="No raw material requisitions match your filters"
                          description="Adjust search terms, branch scope, or status filter."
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

      {/* Request Raw Material Modal (Multi-line with Top-Prepend) */}
      <Modal
        open={requestOpen}
        onClose={() => setRequestOpen(false)}
        title="Request Raw Material from Stock Controller"
        subtitle="Add one or more raw materials below. Approved quantities are deducted from branch warehouse stock and credited to your sales counter."
        size="lg"
      >
        <form onSubmit={handleSubmitRequest} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Source Branch *
              </label>
              <select
                required
                value={reqBranchId}
                onChange={(e) => {
                  const nextBr = e.target.value;
                  setReqBranchId(nextBr);
                  const nextRaws = rawMaterials.filter((p) =>
                    hasProductInBranch(p, nextBr)
                  );
                  setReqLines((prev) =>
                    prev.map((l) =>
                      nextRaws.some((p) => p.id === l.productId)
                        ? l
                        : {...l, productId: nextRaws[0]?.id || ''}
                    )
                  );
                }}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              >
                {allowedBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Notes / Purpose (Applied to Request)
              </label>
              <input
                type="text"
                value={reqNotes}
                onChange={(e) => setReqNotes(e.target.value)}
                placeholder="e.g. Morning tea & coffee counter shift"
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-black dark:text-white">
                Raw Materials Requested ({reqLines.length} line{reqLines.length === 1 ? '' : 's'})
              </label>
              <button
                type="button"
                disabled={modalRawMaterials.length === 0}
                onClick={() =>
                  setReqLines((prev) => [
                    createBlankReqLine(
                      reqBranchId,
                      undefined,
                      new Set(prev.map((l) => l.productId))
                    ),
                    ...prev,
                  ])
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-[var(--brand-primary)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)] disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Raw Material
              </button>
            </div>

            <div className="space-y-3 max-h-[44vh] overflow-y-auto pr-1">
              {reqLines.map((line, idx) => {
                const selProd = products.find((p) => p.id === line.productId);
                const branchAvail = selProd?.branchStocks?.[reqBranchId] ?? 0;
                const myActive = allocations.find(
                  (a) =>
                    a.status === 'ACTIVE' &&
                    a.salesPersonId === user?.id &&
                    a.productId === line.productId &&
                    a.branchId === reqBranchId
                );
                const prevRemaining = myActive?.remainingQty ?? 0;
                const requestedNum = Math.max(0, Number(line.requestedQty || 0) || 0);
                const combinedRemaining = Number((prevRemaining + requestedNum).toFixed(4));

                return (
                  <div
                    key={line.key}
                    className="rounded-xl border border-[var(--brand-primary)]/50 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold font-mono text-[var(--brand-primary)]">
                        Material #{reqLines.length - idx}
                      </span>
                      {reqLines.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setReqLines((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-8">
                        <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                          Raw Material / Ingredient *
                        </label>
                        <select
                          required
                          value={line.productId}
                          onChange={(e) =>
                            setReqLines((prev) =>
                              prev.map((row, i) =>
                                i === idx ? {...row, productId: e.target.value} : row
                              )
                            )
                          }
                          className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                        >
                          {modalRawMaterials.length === 0 ? (
                            <option value="">No raw materials stocked in this branch yet</option>
                          ) : (
                            modalRawMaterials.map((p) => {
                              const brAvail = p.branchStocks?.[reqBranchId] ?? 0;
                              return (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.unit}) — Branch Stock: {brAvail} {p.unit}
                                </option>
                              );
                            })
                          )}
                        </select>
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                          Requested Qty ({selProd?.unit || 'Unit'}) *
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={line.requestedQty}
                          onChange={(e) =>
                            setReqLines((prev) =>
                              prev.map((row, i) =>
                                i === idx ? {...row, requestedQty: e.target.value} : row
                              )
                            )
                          }
                          className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                        />
                      </div>
                    </div>

                    {selProd && reqBranchId && (
                      <div className="rounded-lg border border-[var(--brand-primary)]/40 bg-white/80 dark:bg-slate-900/50 px-3 py-2 text-[11px] grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-black dark:text-white font-mono">
                        <div>
                          Warehouse: <strong>{branchAvail} {selProd.unit}</strong>
                        </div>
                        <div>
                          Active Remaining{myActive ? ` (${myActive.allocationCode})` : ''}:{' '}
                          <strong>{prevRemaining} {selProd.unit}</strong>
                        </div>
                        <div className="font-bold" style={{color: 'var(--brand-primary)'}}>
                          After Approval: {combinedRemaining} {selProd.unit}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRequestOpen(false)}
              className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || reqLines.length === 0 || reqLines.some((l) => !l.productId) || modalRawMaterials.length === 0}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-5 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50"
            >
              {saving
                ? 'Sending...'
                : reqLines.length > 1
                ? `Submit ${reqLines.length} Requests`
                : 'Submit Request'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Stock Controller Approval / Rejection Modal */}
      <Modal
        open={Boolean(reviewingReq)}
        onClose={() => setReviewingReq(null)}
        title={
          reviewDecision === 'APPROVED'
            ? `Approve & Issue Stock — ${reviewingReq?.requestCode}`
            : `Reject Request — ${reviewingReq?.requestCode}`
        }
        subtitle={
          reviewingReq
            ? `Requested by ${reviewingReq.requestedByName} (${reviewingReq.requestedQty} ${reviewingReq.unit})`
            : undefined
        }
        size="sm"
      >
        {reviewingReq && (
          <form onSubmit={handleReviewSubmit} className="space-y-4">
            {reviewDecision === 'APPROVED' && (
              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Approved Issue Quantity ({reviewingReq.unit})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={reviewQty}
                  onChange={(e) => setReviewQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
                <p className="text-[11px] text-black dark:text-white mt-1">
                  Branch stock available:{' '}
                  <strong>
                    {products.find((p) => p.id === reviewingReq.productId)?.branchStocks?.[
                      reviewingReq.branchId
                    ] ?? 0}{' '}
                    {reviewingReq.unit}
                  </strong>
                </p>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Controller Notes
              </label>
              <input
                type="text"
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder={
                  reviewDecision === 'APPROVED'
                    ? 'Issued from warehouse shelf'
                    : 'Reason for rejection'
                }
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReviewingReq(null)}
                className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                style={{
                  backgroundColor:
                    reviewDecision === 'APPROVED' ? 'var(--brand-btn)' : '#dc2626',
                }}
                className="px-5 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50"
              >
                {saving
                  ? 'Processing...'
                  : reviewDecision === 'APPROVED'
                  ? 'Confirm & Issue Stock'
                  : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Finish / Close Batch Modal with Live Variance Preview */}
      <Modal
        open={Boolean(closingAlloc)}
        onClose={() => setClosingAlloc(null)}
        title={`Finish Raw Material Batch — ${closingAlloc?.allocationCode}`}
        subtitle="Enter unused physical stock returned to warehouse (leave 0 if all issued material is finished) to compute Loss / Normal / More variance."
        size="md"
      >
        {closingAlloc && closePreview && (
          <form onSubmit={handleCloseSubmit} className="space-y-4">
            <div className="grid grid-cols-3 gap-3 text-xs rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800/50 p-3 text-black dark:text-white">
              <div>
                <p className="text-black dark:text-white">Issued Qty</p>
                <p className="font-mono font-bold text-sm">
                  {closingAlloc.allocatedQty} {closingAlloc.unit}
                </p>
              </div>
              <div>
                <p className="text-black dark:text-white">Used by Sales</p>
                <p className="font-mono font-bold text-sm">
                  {closingAlloc.usedQty} {closingAlloc.unit}
                </p>
              </div>
              <div>
                <p className="text-black dark:text-white">Book Remaining</p>
                <p className="font-mono font-bold text-sm">
                  {closingAlloc.remainingQty} {closingAlloc.unit}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Physical Remaining Returned to Stock ({closingAlloc.unit})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={closingAlloc.allocatedQty}
                value={actualRemainingInput}
                onChange={(e) => setActualRemainingInput(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
              <p className="text-[11px] text-black dark:text-white mt-1">
                Leave at <strong>0</strong> if the entire {closingAlloc.allocatedQty} {closingAlloc.unit} was physically finished. Any returned amount is credited back to branch warehouse stock.
              </p>
            </div>

            {/* Live Variance Calculation Box */}
            <div
              className={`rounded-xl border p-3.5 text-xs ${
                closePreview.status === 'LOSS'
                  ? 'border-red-200 bg-red-50/70 text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200'
                  : closePreview.status === 'MORE'
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200'
                  : 'border-[var(--brand-primary)] bg-white text-black dark:bg-slate-800/50 dark:text-white'
              }`}
            >
              <div className="flex items-center justify-between font-semibold">
                <span>Calculated Variance Status: {closePreview.status}</span>
                <span className="font-mono">
                  {closePreview.status === 'LOSS'
                    ? `-${closePreview.qty} ${closingAlloc.unit} (-${closePreview.amount.toLocaleString()} ${currency})`
                    : closePreview.status === 'MORE'
                    ? `+${closePreview.qty} ${closingAlloc.unit} (+${closePreview.amount.toLocaleString()} ${currency})`
                    : `0 ${closingAlloc.unit}`}
                </span>
              </div>
              <p className="mt-1 opacity-90">
                {closePreview.status === 'LOSS'
                  ? `Physical consumption (${closePreview.actualConsumed} ${closingAlloc.unit}) exceeded recipe-expected sales usage (${closingAlloc.usedQty} ${closingAlloc.unit}), resulting in a loss of ${closePreview.amount.toLocaleString()} ${currency}.`
                  : closePreview.status === 'MORE'
                  ? `Sales achieved ${closingAlloc.usedQty} ${closingAlloc.unit} recipe value from ${closePreview.actualConsumed} ${closingAlloc.unit} physical stock — excess yield profit of +${closePreview.amount.toLocaleString()} ${currency}.`
                  : 'Sales recipe consumption matches physical material consumption.'}
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Closure Notes
              </label>
              <input
                type="text"
                value={closeNotes}
                onChange={(e) => setCloseNotes(e.target.value)}
                placeholder="e.g. Shift end batch finished"
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setClosingAlloc(null)}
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
                {saving ? 'Closing...' : 'Close Batch & Record Variance'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Allocation Usage Breakdown Modal */}
      <Modal
        open={Boolean(viewingAlloc)}
        onClose={() => setViewingAlloc(null)}
        title={`Usage & Variance Breakdown — ${viewingAlloc?.allocationCode}`}
        size="md"
      >
        {viewingAlloc && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs rounded-xl border border-[var(--brand-primary)] p-3 bg-white dark:bg-slate-800/40 text-black dark:text-white">
              <div>
                <p className="text-black dark:text-white">Issued</p>
                <p className="font-mono font-bold">
                  {viewingAlloc.allocatedQty} {viewingAlloc.unit}
                </p>
              </div>
              <div>
                <p className="text-black dark:text-white">Used (Sales)</p>
                <p className="font-mono font-bold">
                  {viewingAlloc.usedQty} {viewingAlloc.unit}
                </p>
              </div>
              <div>
                <p className="text-black dark:text-white">Remaining</p>
                <p className="font-mono font-bold">
                  {viewingAlloc.remainingQty} {viewingAlloc.unit}
                </p>
              </div>
              <div>
                <p className="text-black dark:text-white">Variance</p>
                <div className="mt-0.5">{renderVarianceBadge(viewingAlloc)}</div>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-black dark:text-white">
                Linked POS Sales Deductions ({viewingAlloc.usageHistory.length})
              </p>
              {viewingAlloc.usageHistory.length === 0 ? (
                <p className="text-xs text-black dark:text-white py-4 text-center border border-dashed border-[var(--brand-primary)] rounded-xl">
                  No sales recorded against this raw material batch yet.
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto border border-[var(--brand-primary)] rounded-xl divide-y divide-[var(--brand-primary)]/20 text-xs text-black dark:text-white">
                  {viewingAlloc.usageHistory.map((u, i) => (
                    <div key={i} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-semibold">{u.invoiceNumber}</span>
                        <span className="text-black dark:text-white ml-2">
                          {u.finishedQty} × {u.finishedProductName}
                        </span>
                        <div className="text-[11px] text-black dark:text-white">
                          {new Date(u.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-black dark:text-white shrink-0">
                        -{u.ingredientUsedQty} {viewingAlloc.unit}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Reverse Approved Request Modal (Super Admin / Privileged) */}
      <Modal
        open={Boolean(reversingReq)}
        onClose={() => setReversingReq(null)}
        title={`Reverse Approved Request — ${reversingReq?.requestCode}`}
        subtitle="Unconsumed allocated stock will be returned to the source branch warehouse and logged in the Audit Trail."
        size="sm"
      >
        {reversingReq && (() => {
          const linkedAlloc = allocations.find(
            (a) => a.id === reversingReq.allocationId || a.requisitionId === reversingReq.id
          );
          const returnable = linkedAlloc
            ? linkedAlloc.status === 'ACTIVE'
              ? Math.max(0, Number((linkedAlloc.allocatedQty - linkedAlloc.usedQty).toFixed(4)))
              : 0
            : Number(reversingReq.approvedQty ?? reversingReq.requestedQty);
          return (
            <form onSubmit={handleReverseApprovedSubmit} className="space-y-4">
              <div className="rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800/50 p-3 text-xs space-y-1 text-black dark:text-white">
                <div>
                  Issued to: <strong>{reversingReq.requestedByName}</strong>
                </div>
                <div>
                  Approved Qty:{' '}
                  <strong className="font-mono">
                    {reversingReq.approvedQty} {reversingReq.unit}
                  </strong>
                  {linkedAlloc && (
                    <span className="ml-2 font-mono">
                      (Used in POS: {linkedAlloc.usedQty} {reversingReq.unit})
                    </span>
                  )}
                </div>
                <div className="text-purple-700 dark:text-purple-300 font-semibold">
                  Stock returned to branch warehouse: {returnable} {reversingReq.unit}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Reversal Reason
                </label>
                <input
                  type="text"
                  required
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="e.g. Incorrect quantity approved or shift cancelled"
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReversingReq(null)}
                  className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-sm font-semibold rounded-xl bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50"
                >
                  {saving ? 'Reversing...' : 'Confirm Reversal'}
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>

      {/* Edit Approved Request Modal (Super Admin / Privileged) */}
      <Modal
        open={Boolean(editingApprovedReq)}
        onClose={() => setEditingApprovedReq(null)}
        title={`Edit Approved Request — ${editingApprovedReq?.requestCode}`}
        subtitle="Adjust approved quantity, material, or branch. Branch warehouse and allocation balances are reconciled automatically."
        size="md"
      >
        {editingApprovedReq && (() => {
          const linkedAlloc = allocations.find(
            (a) =>
              a.id === editingApprovedReq.allocationId ||
              a.requisitionId === editingApprovedReq.id
          );
          const posUsedQty = linkedAlloc?.usedQty ?? 0;
          const lockedMaterialOrBranch = posUsedQty > 0;
          const selectedProd = products.find((p) => p.id === editApprovedProductId);
          return (
            <form onSubmit={handleEditApprovedSubmit} className="space-y-4">
              {lockedMaterialOrBranch && (
                <div className="rounded-xl border border-amber-300 bg-amber-50/80 dark:border-amber-800 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
                  POS sales have already consumed{' '}
                  <strong className="font-mono">
                    {posUsedQty} {editingApprovedReq.unit}
                  </strong>{' '}
                  from this allocation. Approved quantity must remain at least{' '}
                  <strong className="font-mono">
                    {posUsedQty} {editingApprovedReq.unit}
                  </strong>
                  , and material/branch cannot be swapped.
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Raw Material
                </label>
                <select
                  required
                  disabled={lockedMaterialOrBranch}
                  value={editApprovedProductId}
                  onChange={(e) => setEditApprovedProductId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white disabled:opacity-60"
                >
                  {rawMaterials.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.unit}) — Branch Stock: {p.branchStocks?.[editApprovedBranchId] ?? 0} {p.unit}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                    Source Branch
                  </label>
                  <select
                    required
                    disabled={lockedMaterialOrBranch}
                    value={editApprovedBranchId}
                    onChange={(e) => setEditApprovedBranchId(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white disabled:opacity-60"
                  >
                    {allowedBranches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                    Approved Quantity ({selectedProd?.unit || editingApprovedReq.unit})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={Math.max(0.01, posUsedQty)}
                    required
                    value={editApprovedQty}
                    onChange={(e) => setEditApprovedQty(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Controller / Admin Notes
                </label>
                <input
                  type="text"
                  value={editApprovedNotes}
                  onChange={(e) => setEditApprovedNotes(e.target.value)}
                  placeholder="Reason for adjusting approved allocation"
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingApprovedReq(null)}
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
                  {saving ? 'Saving...' : 'Save Approved Changes'}
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>
    </div>
  );
};
