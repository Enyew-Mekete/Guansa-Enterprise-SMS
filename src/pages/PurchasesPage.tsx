import React, {useEffect, useMemo, useState} from 'react';
import {createPortal, flushSync} from 'react-dom';
import {useLocation, useNavigate, useSearchParams} from 'react-router-dom';
import {
  BarChart3,
  Barcode,
  CheckCircle2,
  Clock,
  Download,
  Edit2,
  Eye,
  FileText,
  FileUp,
  Paperclip,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  ShoppingCart,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {api, getErrorMessage} from '../lib/api.ts';
import {
  normalizeBarcode,
  normalizeSku,
  suggestNextUniqueBarcode,
  suggestNextUniqueSku,
} from '../lib/productCodeUtils.ts';
import type {
  Purchase,
  PurchaseItem,
  PurchaseRequest,
  PurchaseRequestItem,
  PurchaseStatus,
} from '../types/index.ts';
import {
  AttachmentViewerModal,
  downloadAttachment,
  isValidAttachmentFile,
  normalizeAttachmentDataUrl,
} from '../components/ui/AttachmentViewerModal.tsx';
import {
  BranchFilterSelect,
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
import {PurchasesAnalyticsSection} from '../components/purchases/PurchasesAnalyticsSection.tsx';

type StatusTab = 'ALL' | 'PENDING_RECEIPTS' | PurchaseStatus;

const UNIT_OPTIONS = [
  'KG',
  'Gram',
  'Liter',
  'ML',
  'Cup',
  'Piece',
  'Bottle',
  'Box',
  'Pack',
  'Crate',
];

const STATUS_BADGE: Record<
  PurchaseStatus,
  {label: string; tone: 'neutral' | 'warning' | 'primary' | 'success' | 'danger'}
> = {
  DRAFT: {
    label: 'Draft',
    tone: 'neutral',
  },
  PENDING_VERIFICATION: {
    label: 'Pending Verification',
    tone: 'warning',
  },
  VERIFIED: {
    label: 'Verified (Ready)',
    tone: 'primary',
  },
  PARTIALLY_RECEIVED: {
    label: 'Partially Received',
    tone: 'warning',
  },
  RECEIVED: {
    label: 'Received (In Stock)',
    tone: 'success',
  },
  REJECTED: {
    label: 'Rejected',
    tone: 'danger',
  },
};

export const PurchasesPage: React.FC = () => {
  const {user, data, isOnline, can, refreshData, queueOfflineAction} = useAuth();
  const {toast, confirm} = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeSection: 'recorded' | 'requests' =
    searchParams.get('tab') === 'requests' ? 'requests' : 'recorded';
  const setActiveSection = (section: 'recorded' | 'requests') => {
    setSearchParams({tab: section});
  };
  const {
    branchFilter,
    setBranchFilter,
    allowedBranches,
    hasAllBranches,
    effectiveAllowedBranchIds,
  } = useBranchFilter();

  const [search, setSearch] = useState('');
  const [statusTab, setStatusTab] = useState<StatusTab>('ALL');
  const [prSearch, setPrSearch] = useState('');
  const [prStatusFilter, setPrStatusFilter] = useState<
    'ALL' | 'PENDING' | 'ACCEPTED' | 'PURCHASED' | 'REJECTED'
  >('ALL');
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Purchase | null>(null);
  const [linkedPurchaseRequest, setLinkedPurchaseRequest] =
    useState<PurchaseRequest | null>(null);
  const [viewing, setViewing] = useState<Purchase | null>(null);
  const [viewingPr, setViewingPr] = useState<PurchaseRequest | null>(null);
  const [printingPr, setPrintingPr] = useState<PurchaseRequest | null>(null);
  const [reviewingPr, setReviewingPr] = useState<PurchaseRequest | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'ACCEPTED' | 'REJECTED'>('ACCEPTED');
  const [acceptedDeliveryDate, setAcceptedDeliveryDate] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewItemChoices, setReviewItemChoices] = useState<
    Array<{
      id: string;
      materialName: string;
      unit: string;
      requestedQty: number;
      accepted: boolean;
      acceptedQty: string;
    }>
  >([]);
  const [viewingAttachment, setViewingAttachment] = useState<{
    name: string;
    dataUrl?: string;
  } | null>(null);
  const [printingPurchase, setPrintingPurchase] = useState<Purchase | null>(null);
  const [saving, setSaving] = useState(false);

  const [supplierName, setSupplierName] = useState('');
  const [branchId, setBranchId] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [notes, setNotes] = useState('');
  const [attachmentName, setAttachmentName] = useState('');
  const [attachmentDataUrl, setAttachmentDataUrl] = useState('');
  const [items, setItems] = useState<PurchaseItem[]>([]);

  const purchases = data?.purchases || [];
  const products = data?.products || [];
  const categories = data?.categories || [];
  const branches = data?.branches || [];
  const company = data?.config?.company;
  const currency = company?.currency || 'ETB';
  const defaultReorderLevel = data?.config?.notifications?.defaultReorderLevel ?? 10;

  const rawMaterialCategories = useMemo(() => {
    const rawCats = categories.filter((c) => c.categoryType === 'RAW_MATERIAL');
    return rawCats.length > 0 ? rawCats : categories;
  }, [categories]);

  const acceptedPurchaseRequests = useMemo(() => {
    return (data?.purchaseRequests || []).filter(
      (r) =>
        !r.deletedAt &&
        r.status === 'ACCEPTED' &&
        (hasAllBranches || effectiveAllowedBranchIds.has(r.branchId))
    );
  }, [data?.purchaseRequests, hasAllBranches, effectiveAllowedBranchIds]);

  const acceptedPrMaterialOptions = useMemo(() => {
    const opts: Array<{
      key: string;
      pr: PurchaseRequest;
      item: PurchaseRequestItem;
      label: string;
    }> = [];
    for (const pr of acceptedPurchaseRequests) {
      const prLines: PurchaseRequestItem[] =
        Array.isArray(pr.items) && pr.items.length > 0
          ? pr.items
          : [
              {
                id: `${pr.id}-0`,
                isNewMaterial: !pr.productId,
                productId: pr.productId,
                materialName: pr.materialName,
                sku: pr.sku,
                categoryId: pr.categoryId,
                unit: pr.unit,
                requestedQty: pr.requestedQty,
                accepted: true,
                acceptedQty: pr.acceptedTotalQty ?? pr.requestedQty,
                estimatedUnitPrice: pr.estimatedUnitPrice,
              },
            ];
      for (let i = 0; i < prLines.length; i += 1) {
        const it = prLines[i];
        if (it.accepted === false || (it.acceptedQty !== undefined && it.acceptedQty <= 0)) {
          continue;
        }
        const qtyToBuy = it.acceptedQty ?? it.requestedQty;
        opts.push({
          key: `${pr.id}::${it.id || i}`,
          pr,
          item: it,
          label: `${pr.requestCode} · ${it.materialName} (${qtyToBuy} ${it.unit} · By ${pr.requestedByName})`,
        });
      }
    }
    return opts;
  }, [acceptedPurchaseRequests]);

  const buildPurchaseItemFromPrLine = (
    it: PurchaseRequestItem,
    lineIdx: number,
    existingCatalog: typeof products
  ): PurchaseItem => {
    const prod = it.productId ? products.find((p) => p.id === it.productId) : undefined;
    const catId =
      it.categoryId || prod?.categoryId || rawMaterialCategories[0]?.id || 'cat-raw';
    const catName = categories.find((c) => c.id === catId)?.name || it.categoryName || 'Raw Materials';
    return {
      productId: prod?.id || it.productId || '',
      materialName: prod?.name || it.materialName,
      categoryId: catId,
      categoryName: catName,
      sku: prod?.sku || it.sku || suggestNextUniqueSku(existingCatalog),
      barcode: prod?.barcode || suggestNextUniqueBarcode(existingCatalog),
      unit: it.unit || prod?.unit || 'KG',
      variant: prod?.variant || '',
      reorderLevel: prod?.reorderLevel ?? defaultReorderLevel,
      trackExpiry: Boolean(prod?.trackExpiry),
      quantity: Number(it.acceptedQty ?? it.requestedQty),
      unitCost: it.estimatedUnitPrice ?? prod?.costPrice ?? 0,
      batchNumber: `BCH-${Date.now().toString().slice(-5)}-${lineIdx + 1}`,
      expiryDate: '',
    };
  };

  const applyPurchaseRequestToForm = (pr: PurchaseRequest) => {
    const rawLines: PurchaseRequestItem[] =
      Array.isArray(pr.items) && pr.items.length > 0
        ? pr.items
        : [
            {
              id: `${pr.id}-0`,
              isNewMaterial: !pr.productId,
              productId: pr.productId,
              materialName: pr.materialName,
              sku: pr.sku,
              categoryId: pr.categoryId,
              unit: pr.unit,
              requestedQty: pr.requestedQty,
              accepted: true,
              acceptedQty: pr.acceptedTotalQty ?? pr.requestedQty,
              estimatedUnitPrice: pr.estimatedUnitPrice,
            },
          ];
    const acceptedLines = rawLines.filter(
      (it) => it.accepted !== false && (it.acceptedQty === undefined || it.acceptedQty > 0)
    );
    const chosen = acceptedLines.length > 0 ? acceptedLines : rawLines;
    const builtItems: PurchaseItem[] = [];
    for (let i = 0; i < chosen.length; i += 1) {
      const virtualCatalog = [
        ...products,
        ...builtItems.map((b, bi) => ({
          ...products[0],
          id: `pr-draft-${bi}`,
          sku: normalizeSku(b.sku || ''),
          barcode: normalizeBarcode(b.barcode || ''),
        })),
      ];
      builtItems.push(buildPurchaseItemFromPrLine(chosen[i], i, virtualCatalog));
    }
    setLinkedPurchaseRequest(pr);
    setBranchId(pr.branchId);
    setNotes(
      `Reference: ${pr.requestCode} (Ordered by ${pr.requestedByName})${
        pr.acceptedDeliveryDate ? ` · Delivery: ${pr.acceptedDeliveryDate}` : ''
      }${pr.notes ? ` · ${pr.notes}` : ''}`
    );
    setItems(builtItems);
  };

  useEffect(() => {
    const onAfterPrint = () => {
      document.body.removeAttribute('data-print-mode');
      setPrintingPurchase(null);
      setPrintingPr(null);
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
      document.body.removeAttribute('data-print-mode');
    };
  }, []);

  useEffect(() => {
    const state = location.state as {fromPurchaseRequest?: PurchaseRequest} | null;
    const pr = state?.fromPurchaseRequest;
    if (!pr) return;
    setEditing(null);
    setSupplierName('');
    setPurchaseDate(new Date().toISOString().slice(0, 10));
    setAttachmentName('');
    setAttachmentDataUrl('');
    applyPurchaseRequestToForm(pr);
    setModalOpen(true);
    navigate('/purchases?tab=recorded', {replace: true, state: null});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state, navigate]);

  const handlePrintSinglePr = (pr: PurchaseRequest) => {
    flushSync(() => {
      setPrintingPr(pr);
    });
    document.body.setAttribute('data-print-mode', 'single-pr');
    window.print();
    window.setTimeout(() => {
      document.body.removeAttribute('data-print-mode');
      setPrintingPr(null);
    }, 1000);
  };

  const handlePrintSingleGrn = (purchase: Purchase) => {
    flushSync(() => {
      setPrintingPurchase(purchase);
    });
    document.body.setAttribute('data-print-mode', 'single-grn');
    window.print();
    window.setTimeout(() => {
      document.body.removeAttribute('data-print-mode');
      setPrintingPurchase(null);
    }, 1000);
  };

  const resolveItemDisplay = (item: PurchaseItem) => {
    const prod = item.productId
      ? products.find((x) => x.id === item.productId)
      : undefined;
    const catId = item.categoryId || prod?.categoryId || '';
    const cat = categories.find((c) => c.id === catId);
    return {
      name: item.materialName || prod?.name || item.productId || 'Purchased Material',
      categoryName: item.categoryName || cat?.name || 'Raw Material',
      unit: item.unit || prod?.unit || 'KG',
      sku: item.sku || prod?.sku || '',
      barcode: item.barcode || prod?.barcode || '',
      variant: item.variant || prod?.variant || '',
    };
  };

  const buildVirtualCatalogWithDraftLines = (existingRows: PurchaseItem[], skipIdx?: number) => {
    const synthetic = existingRows
      .filter((_, idx) => idx !== skipIdx)
      .map((row, idx) => ({
        ...products[0],
        id: `draft-row-${idx}`,
        sku: normalizeSku(row.sku || ''),
        barcode: normalizeBarcode(row.barcode || ''),
      }));
    return [...products, ...synthetic];
  };

  const createBlankPurchaseLine = (existingRows: PurchaseItem[] = []): PurchaseItem => {
    const defaultCat =
      rawMaterialCategories.find((c) => c.name.toLowerCase().includes('raw')) ||
      rawMaterialCategories[0];
    const virtualCatalog = buildVirtualCatalogWithDraftLines(existingRows);
    const nextSku = suggestNextUniqueSku(virtualCatalog);
    const nextBarcode = suggestNextUniqueBarcode(virtualCatalog);
    return {
      productId: '',
      materialName: '',
      categoryId: defaultCat?.id || 'cat-raw',
      categoryName: defaultCat?.name || 'Raw Materials',
      sku: nextSku,
      barcode: nextBarcode,
      unit: 'KG',
      variant: '',
      reorderLevel: defaultReorderLevel,
      trackExpiry: false,
      quantity: 10,
      unitCost: 0,
      batchNumber: `BCH-${Date.now().toString().slice(-5)}-${existingRows.length + 1}`,
      expiryDate: '',
    };
  };

  const branchScoped = useMemo(() => {
    if (branchFilter !== 'ALL') {
      return purchases.filter((p) => p.branchId === branchFilter);
    }
    if (hasAllBranches) return purchases;
    return purchases.filter((p) => effectiveAllowedBranchIds.has(p.branchId));
  }, [purchases, branchFilter, hasAllBranches, effectiveAllowedBranchIds]);

  const counters = useMemo(() => {
    const draft = branchScoped.filter((p) => p.status === 'DRAFT');
    const pendingReceipts = branchScoped.filter(
      (p) =>
        p.status === 'PENDING_VERIFICATION' ||
        p.status === 'VERIFIED' ||
        p.status === 'PARTIALLY_RECEIVED'
    );
    const received = branchScoped.filter((p) => (p.status || 'RECEIVED') === 'RECEIVED');
    const rejected = branchScoped.filter((p) => p.status === 'REJECTED');
    return {
      draft: draft.length,
      draftValue: draft.reduce((s, p) => s + Number(p.totalAmount || 0), 0),
      pending: pendingReceipts.length,
      pendingValue: pendingReceipts.reduce((s, p) => s + Number(p.totalAmount || 0), 0),
      received: received.length,
      receivedValue: received.reduce((s, p) => s + Number(p.totalAmount || 0), 0),
      rejected: rejected.length,
    };
  }, [branchScoped]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branchScoped.filter((p) => {
      const status = p.status || 'RECEIVED';
      if (statusTab === 'PENDING_RECEIPTS') {
        if (
          status !== 'PENDING_VERIFICATION' &&
          status !== 'VERIFIED' &&
          status !== 'PARTIALLY_RECEIVED'
        ) {
          return false;
        }
      } else if (statusTab !== 'ALL' && status !== statusTab) {
        return false;
      }
      if (!q) return true;
      const itemMatch = p.items.some((it) => {
        const info = resolveItemDisplay(it);
        return (
          info.name.toLowerCase().includes(q) ||
          info.categoryName.toLowerCase().includes(q) ||
          info.sku.toLowerCase().includes(q) ||
          info.barcode.toLowerCase().includes(q)
        );
      });
      return (
        p.grnNumber.toLowerCase().includes(q) ||
        (p.purchaseRequestCode || '').toLowerCase().includes(q) ||
        (p.purchaseRequestOrderedBy || '').toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q) ||
        p.notes.toLowerCase().includes(q) ||
        itemMatch
      );
    });
  }, [branchScoped, search, statusTab, products, categories]);

  const purchaseAccessors = useMemo(
    () => ({
      grn: (p: Purchase) => p.grnNumber,
      material: (p: Purchase) => p.items.map((it) => resolveItemDisplay(it).name).join(', '),
      category: (p: Purchase) => p.items.map((it) => resolveItemDisplay(it).categoryName).join(', '),
      cost: (p: Purchase) => p.totalAmount,
      qty: (p: Purchase) => p.items.reduce((s, it) => s + Number(it.quantity || 0), 0),
      status: (p: Purchase) => p.status || 'RECEIVED',
    }),
    [products, categories]
  );
  const purchaseSort = useSortableData(filtered, purchaseAccessors);
  const pagination = useTablePagination(purchaseSort.sortedItems);

  const canReviewPr = can('purchases', 'update') || can('purchases', 'create');

  const scopedPurchaseRequests = useMemo(() => {
    const list = (data?.purchaseRequests || []).filter((r) => !r.deletedAt);
    if (branchFilter !== 'ALL') {
      return list.filter((r) => r.branchId === branchFilter);
    }
    if (hasAllBranches) return list;
    return list.filter((r) => effectiveAllowedBranchIds.has(r.branchId));
  }, [data?.purchaseRequests, branchFilter, hasAllBranches, effectiveAllowedBranchIds]);

  const prCounters = useMemo(() => {
    return {
      pending: scopedPurchaseRequests.filter((r) => r.status === 'PENDING').length,
      accepted: scopedPurchaseRequests.filter((r) => r.status === 'ACCEPTED').length,
      purchased: scopedPurchaseRequests.filter((r) => r.status === 'PURCHASED').length,
      rejected: scopedPurchaseRequests.filter((r) => r.status === 'REJECTED').length,
    };
  }, [scopedPurchaseRequests]);

  const filteredPurchaseRequests = useMemo(() => {
    const q = prSearch.trim().toLowerCase();
    return scopedPurchaseRequests.filter((r) => {
      if (prStatusFilter !== 'ALL' && r.status !== prStatusFilter) return false;
      if (!q) return true;
      const linesMatch = (r.items || []).some(
        (it) =>
          it.materialName.toLowerCase().includes(q) ||
          (it.sku || '').toLowerCase().includes(q)
      );
      return (
        r.requestCode.toLowerCase().includes(q) ||
        r.materialName.toLowerCase().includes(q) ||
        (r.sku || '').toLowerCase().includes(q) ||
        (r.requestedByName || '').toLowerCase().includes(q) ||
        (r.notes || '').toLowerCase().includes(q) ||
        linesMatch
      );
    });
  }, [scopedPurchaseRequests, prSearch, prStatusFilter]);

  const prAccessors = useMemo(
    () => ({
      code: (r: PurchaseRequest) => r.requestCode,
      createdAt: (r: PurchaseRequest) => r.createdAt,
      material: (r: PurchaseRequest) =>
        (r.items || []).map((i) => i.materialName).join(', ') || r.materialName,
      requestedBy: (r: PurchaseRequest) => r.requestedByName,
      qty: (r: PurchaseRequest) => r.acceptedTotalQty ?? r.requestedQty,
      status: (r: PurchaseRequest) => r.status,
    }),
    []
  );
  const prSort = useSortableData(filteredPurchaseRequests, prAccessors);
  const prPagination = useTablePagination(prSort.sortedItems);

  const openReviewPrModal = (
    pr: PurchaseRequest,
    decision: 'ACCEPTED' | 'REJECTED'
  ) => {
    const rawLines: PurchaseRequestItem[] =
      Array.isArray(pr.items) && pr.items.length > 0
        ? pr.items
        : [
            {
              id: `${pr.id}-0`,
              isNewMaterial: !pr.productId,
              productId: pr.productId,
              materialName: pr.materialName,
              sku: pr.sku,
              categoryId: pr.categoryId,
              unit: pr.unit,
              requestedQty: pr.requestedQty,
              accepted: true,
              acceptedQty: pr.requestedQty,
              estimatedUnitPrice: pr.estimatedUnitPrice,
            },
          ];
    setReviewingPr(pr);
    setReviewDecision(decision);
    setAcceptedDeliveryDate(pr.deliveryEndDate || '');
    setReviewNotes('');
    setReviewItemChoices(
      rawLines.map((it, idx) => ({
        id: it.id || `${pr.id}-${idx}`,
        materialName: it.materialName,
        unit: it.unit,
        requestedQty: it.requestedQty,
        accepted: true,
        acceptedQty: String(it.acceptedQty ?? it.requestedQty),
      }))
    );
  };

  const handleReviewPrSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingPr) return;
    if (reviewDecision === 'ACCEPTED') {
      const chosen = reviewItemChoices.filter((c) => c.accepted);
      if (chosen.length === 0) {
        toast(
          'Select At Least One Material',
          'Check at least one material line and enter an accepted quantity.',
          'warning'
        );
        return;
      }
      const bad = chosen.find((c) => !c.acceptedQty || Number(c.acceptedQty) <= 0);
      if (bad) {
        toast(
          'Invalid Quantity',
          `Enter a positive accepted quantity for "${bad.materialName}".`,
          'warning'
        );
        return;
      }
    }
    setSaving(true);
    try {
      await api.put<PurchaseRequest>(`/purchase-requests/${reviewingPr.id}/review`, {
        decision: reviewDecision,
        acceptedDeliveryDate:
          reviewDecision === 'ACCEPTED' && acceptedDeliveryDate.trim()
            ? acceptedDeliveryDate.trim()
            : undefined,
        reviewNotes: reviewNotes.trim() || undefined,
        itemReviews:
          reviewDecision === 'ACCEPTED'
            ? reviewItemChoices.map((c, index) => ({
                id: c.id,
                index,
                accepted: c.accepted,
                acceptedQty: c.accepted ? Number(c.acceptedQty) : 0,
              }))
            : undefined,
      });
      toast(
        reviewDecision === 'ACCEPTED'
          ? 'Purchase Request Accepted'
          : 'Purchase Request Rejected',
        reviewDecision === 'ACCEPTED'
          ? `${reviewingPr.requestCode} accepted. You can now Record Purchase from this PRO/RFQ.`
          : `${reviewingPr.requestCode} rejected and Inventory Officer notified.`,
        reviewDecision === 'ACCEPTED' ? 'success' : 'info'
      );
      setReviewingPr(null);
      setViewingPr(null);
      await refreshData();
    } catch (err) {
      toast('Review Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const startPurchaseFromPr = (pr: PurchaseRequest) => {
    setViewingPr(null);
    setEditing(null);
    setSupplierName('');
    setPurchaseDate(new Date().toISOString().slice(0, 10));
    setAttachmentName('');
    setAttachmentDataUrl('');
    applyPurchaseRequestToForm(pr);
    setActiveSection('recorded');
    setModalOpen(true);
  };

  const openCreate = () => {
    setEditing(null);
    setLinkedPurchaseRequest(null);
    setSupplierName('');
    const defaultBr =
      (branchFilter !== 'ALL' ? branchFilter : '') ||
      allowedBranches.find((b) => b.id === user?.branchId)?.id ||
      allowedBranches[0]?.id ||
      user?.branchId ||
      'branch-bole';
    setBranchId(defaultBr);
    setPurchaseDate(new Date().toISOString().slice(0, 10));
    setNotes('');
    setAttachmentName('');
    setAttachmentDataUrl('');
    setItems([createBlankPurchaseLine([])]);
    setModalOpen(true);
  };

  const openEdit = (p: Purchase) => {
    setEditing(p);
    setLinkedPurchaseRequest(null);
    setSupplierName(p.supplierName);
    setBranchId(p.branchId);
    setPurchaseDate((p.purchaseDate || p.createdAt).slice(0, 10));
    setNotes(p.notes || '');
    setAttachmentName(p.attachmentName || '');
    setAttachmentDataUrl(p.attachmentDataUrl || '');
    setItems(
      p.items.map((item, idx) => {
        const prod = item.productId
          ? products.find((x) => x.id === item.productId)
          : undefined;
        const resolvedCatId =
          item.categoryId || prod?.categoryId || categories[0]?.id || 'cat-raw';
        const resolvedCatName =
          item.categoryName ||
          categories.find((c) => c.id === resolvedCatId)?.name ||
          'Raw Materials';
        return {
          productId: item.productId || '',
          materialName: item.materialName || prod?.name || '',
          categoryId: resolvedCatId,
          categoryName: resolvedCatName,
          sku: item.sku || prod?.sku || '',
          barcode: item.barcode || prod?.barcode || '',
          unit: item.unit || prod?.unit || 'KG',
          variant: item.variant ?? prod?.variant ?? '',
          reorderLevel: item.reorderLevel ?? prod?.reorderLevel ?? defaultReorderLevel,
          trackExpiry: item.trackExpiry ?? prod?.trackExpiry ?? Boolean(item.expiryDate),
          quantity: item.quantity,
          unitCost: item.unitCost,
          batchNumber:
            item.batchNumber || `BCH-${Date.now().toString().slice(-5)}-${idx + 1}`,
          expiryDate: item.expiryDate || '',
        };
      })
    );
    setModalOpen(true);
  };

  const handleAttachment = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!isValidAttachmentFile(file)) {
      toast(
        'Unsupported File Type',
        'Please attach a PDF, Word, Excel, CSV, TXT, PNG, JPG, GIF, or WEBP document.',
        'warning'
      );
      e.target.value = '';
      return;
    }
    if (file.size > 2_500_000) {
      toast('File Too Large', 'Attached document must be 2.5 MB or smaller.', 'warning');
      e.target.value = '';
      return;
    }
    setAttachmentName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAttachmentDataUrl(normalizeAttachmentDataUrl(file, reader.result));
      }
    };
    reader.readAsDataURL(file);
  };

  const updateItemField = (idx: number, patch: Partial<PurchaseItem>) => {
    setItems((prev) =>
      prev.map((row, i) => (i === idx ? {...row, ...patch} : row))
    );
  };

  const submitPurchase = async (asDraft: boolean) => {
    if (!supplierName.trim()) {
      toast('Validation Error', 'Supplier name is required.', 'warning');
      return;
    }
    if (items.length === 0) {
      toast('Validation Error', 'Add at least one purchased material line.', 'warning');
      return;
    }
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (!String(it.materialName || '').trim()) {
        toast(
          'Validation Error',
          `Purchase Material Name is required on line #${i + 1}.`,
          'warning'
        );
        return;
      }
      if (!String(it.categoryId || '').trim()) {
        toast(
          'Validation Error',
          `Category is required for "${it.materialName || `line #${i + 1}`}".`,
          'warning'
        );
        return;
      }
      if (!Number.isFinite(Number(it.quantity)) || Number(it.quantity) <= 0) {
        toast(
          'Validation Error',
          `Quantity must be greater than zero for "${it.materialName}".`,
          'warning'
        );
        return;
      }
      if (!Number.isFinite(Number(it.unitCost)) || Number(it.unitCost) < 0) {
        toast(
          'Validation Error',
          `Cost must be 0 or higher for "${it.materialName}".`,
          'warning'
        );
        return;
      }
    }

    setSaving(true);
    const grnNumber = editing
      ? editing.grnNumber
      : `GRN-${new Date().getFullYear()}-${Date.now().toString().slice(-4)}`;

    const normalizedItems: PurchaseItem[] = items.map((it) => {
      const cat = categories.find((c) => c.id === it.categoryId);
      return {
        ...it,
        productId: it.productId || undefined,
        materialName: String(it.materialName || '').trim(),
        categoryId: it.categoryId,
        categoryName: cat?.name || it.categoryName || 'Raw Materials',
        sku: normalizeSku(it.sku || ''),
        barcode: normalizeBarcode(it.barcode || ''),
        unit: it.unit || 'KG',
        variant: (it.variant || '').trim(),
        reorderLevel: Number(it.reorderLevel ?? defaultReorderLevel),
        trackExpiry: Boolean(it.trackExpiry || it.expiryDate),
        quantity: Number(it.quantity),
        unitCost: Number(it.unitCost),
        batchNumber: (it.batchNumber || '').trim() || `BCH-${Date.now().toString().slice(-5)}`,
        expiryDate: it.expiryDate || '',
      };
    });

    const payload = {
      grnNumber,
      supplierName: supplierName.trim(),
      branchId,
      items: normalizedItems,
      notes,
      purchaseDate: new Date(purchaseDate).toISOString(),
      asDraft,
      purchaseRequestId: linkedPurchaseRequest?.id || undefined,
      purchaseRequestOrderedBy: linkedPurchaseRequest?.requestedByName || undefined,
      attachmentName: attachmentName || undefined,
      attachmentDataUrl: attachmentDataUrl || undefined,
    };

    try {
      if (editing) {
        if (!isOnline) {
          toast('Offline Mode', 'Editing existing purchase records requires an active connection.', 'warning');
          return;
        }
        await api.put(`/purchases/${editing.id}`, payload);
        toast(
          'Purchase Updated',
          editing.status === 'RECEIVED'
            ? `${editing.grnNumber} updated and branch stock / recipe costs synchronized.`
            : `${editing.grnNumber} updated (awaiting Inventory Officer verification before stock update).`,
          'success'
        );
        setModalOpen(false);
        await refreshData();
        return;
      }

      if (!isOnline) {
        const total = normalizedItems.reduce((s, i) => s + i.quantity * i.unitCost, 0);
        queueOfflineAction('CREATE_PURCHASE', payload, (prev) => ({
          ...prev,
          purchases: [
            {
              id: `pur-off-${Date.now()}`,
              grnNumber,
              supplierName: supplierName.trim(),
              branchId,
              items: normalizedItems,
              totalAmount: total,
              status: asDraft ? 'DRAFT' : 'PENDING_VERIFICATION',
              purchaseDate: payload.purchaseDate,
              purchaseRequestId: linkedPurchaseRequest?.id,
              purchaseRequestCode: linkedPurchaseRequest?.requestCode,
              purchaseRequestOrderedBy: linkedPurchaseRequest?.requestedByName,
              notes,
              createdBy: `${prev.user.fullName} (Offline)`,
              createdAt: new Date().toISOString(),
              deletedAt: null,
            },
            ...prev.purchases,
          ],
        }));
        toast('Purchase Queued Offline', `${grnNumber} will sync when connected.`, 'warning');
        setModalOpen(false);
        return;
      }

      await api.post('/purchases', payload);
      toast(
        asDraft ? 'Draft Saved' : 'Submitted for Inventory Verification',
        asDraft
          ? `${grnNumber} saved as Draft. Inventory stock unchanged.`
          : `${grnNumber} submitted to Inventory > Stock Receive Queue. Material enters Catalog & Stock once confirmed.`,
        'success'
      );
      setLinkedPurchaseRequest(null);
      setModalOpen(false);
      await refreshData();
    } catch (err) {
      toast('Purchase Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitDraft = async (p: Purchase) => {
    try {
      await api.put(`/purchases/${p.id}/submit`);
      toast(
        'Submitted to Inventory Queue',
        `${p.grnNumber} moved to Pending Verification in Inventory > Stock Receive Queue.`,
        'success'
      );
      await refreshData();
    } catch (err) {
      toast('Submit Failed', getErrorMessage(err), 'error');
    }
  };

  const handleSoftDelete = async (p: Purchase) => {
    const ok = await confirm({
      title: 'Confirm Delete Purchase Record',
      message:
        (p.status || 'RECEIVED') === 'RECEIVED'
          ? `Are you sure you want to delete received purchase ${p.grnNumber} from ${p.supplierName}? Confirmed stock quantities from this GRN will be reversed.`
          : `Are you sure you want to delete purchase ${p.grnNumber} from ${p.supplierName}?`,
      confirmLabel: 'Confirm Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/purchases/${p.id}`);
      toast('Purchase Deleted', `${p.grnNumber} archived.`, 'success');
      await refreshData();
    } catch (err) {
      toast('Delete Failed', getErrorMessage(err), 'error');
    }
  };

  const modalTotal = items.reduce(
    (s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitCost) || 0),
    0
  );

  const exportRows = filtered.map((p) => {
    const lineInfos = p.items.map((it) => resolveItemDisplay(it));
    const totalQty = p.items.reduce((s, it) => s + Number(it.quantity || 0), 0);
    return {
      grnNumber: p.grnNumber,
      materialNames: lineInfos.map((i) => i.name).join(', '),
      categories: Array.from(new Set(lineInfos.map((i) => i.categoryName))).join(', '),
      supplierName: p.supplierName,
      branch: branches.find((b) => b.id === p.branchId)?.name || p.branchId,
      status: STATUS_BADGE[p.status || 'RECEIVED'].label,
      totalQty,
      totalAmount: p.totalAmount,
      createdBy: p.createdBy,
      date: new Date(p.purchaseDate || p.createdAt).toLocaleDateString(),
    };
  });

  return (
    <div className="space-y-5">
      <ErpPageHeader
        title="Procurement & Purchase Orders"
        subtitle={
          activeSection === 'requests'
            ? 'Review incoming Purchase Requests (PRO/RFQ) from Inventory Officers, accept items & delivery dates, and convert approved orders into Recorded Purchases.'
            : 'Register supplier deliveries, link accepted PRO/RFQ purchase requests, and route incoming receipts through warehouse verification.'
        }
        badge={
          activeSection === 'requests'
            ? `${scopedPurchaseRequests.length} Requests (${prCounters.pending} Pending)`
            : `${branchScoped.length} Orders`
        }
        actions={
          <>
            {activeSection === 'recorded' && (
              <>
                <button
                  type="button"
                  onClick={() => setShowAnalytics((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] text-xs font-semibold border transition whitespace-nowrap ${
                    showAnalytics
                      ? 'border-[var(--brand-primary)] bg-blue-50 dark:bg-blue-950/50 text-[#2563EB] dark:text-blue-300'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  {showAnalytics ? 'Hide Analytics' : 'Show Analytics'}
                </button>
                <ExportToolbar
                  filename="guansa-purchases"
                  title="Purchase Summary Report"
                  columns={[
                    {header: 'Purchase ID', key: 'grnNumber'},
                    {header: 'Purchase Material Name', key: 'materialNames'},
                    {header: 'Category', key: 'categories'},
                    {header: 'Supplier', key: 'supplierName'},
                    {header: 'Branch', key: 'branch'},
                    {header: 'Status', key: 'status'},
                    {header: 'Qty', key: 'totalQty'},
                    {header: `Cost Total (${currency})`, key: 'totalAmount'},
                    {header: 'Recorded By', key: 'createdBy'},
                    {header: 'Date', key: 'date'},
                  ]}
                  rows={exportRows}
                />
                {can('purchases', 'create') && (
                  <button
                    type="button"
                    onClick={openCreate}
                    style={{backgroundColor: 'var(--brand-btn)'}}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] text-sm font-semibold text-white hover:opacity-95 whitespace-nowrap shadow-xs"
                  >
                    <Plus className="w-4 h-4" />
                    Record Purchase
                  </button>
                )}
              </>
            )}
          </>
        }
      />

      {/* Section Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setActiveSection('recorded')}
          style={
            activeSection === 'recorded'
              ? {backgroundColor: 'var(--brand-btn)'}
              : undefined
          }
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-[10px] text-xs font-semibold transition ${
            activeSection === 'recorded'
              ? 'text-white shadow-xs'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <ShoppingCart className="w-3.5 h-3.5" />
          Recorded Purchases ({branchScoped.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveSection('requests')}
          style={
            activeSection === 'requests'
              ? {backgroundColor: 'var(--brand-btn)'}
              : undefined
          }
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-[10px] text-xs font-semibold transition ${
            activeSection === 'requests'
              ? 'text-white shadow-xs'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          Purchase Requests (PRO/RFQ)
          {prCounters.pending > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                activeSection === 'requests'
                  ? 'bg-white/20 text-white'
                  : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
              }`}
            >
              {prCounters.pending} Pending
            </span>
          )}
        </button>
      </div>

      {activeSection === 'requests' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <ErpKpiCard
              label="Pending Review"
              value={prCounters.pending}
              icon={Clock}
              tone={prCounters.pending > 0 ? 'warning' : 'success'}
              subtitle="Sent from Inventory Officers"
              active={prStatusFilter === 'PENDING'}
              onClick={() =>
                setPrStatusFilter((prev) => (prev === 'PENDING' ? 'ALL' : 'PENDING'))
              }
            />
            <ErpKpiCard
              label="Accepted Requests"
              value={prCounters.accepted}
              icon={CheckCircle2}
              tone="primary"
              subtitle="Ready to Record Purchase"
              active={prStatusFilter === 'ACCEPTED'}
              onClick={() =>
                setPrStatusFilter((prev) => (prev === 'ACCEPTED' ? 'ALL' : 'ACCEPTED'))
              }
            />
            <ErpKpiCard
              label="Purchased (GRN Linked)"
              value={prCounters.purchased}
              icon={ShoppingCart}
              tone="success"
              subtitle="Fulfilled & linked to GRNs"
              active={prStatusFilter === 'PURCHASED'}
              onClick={() =>
                setPrStatusFilter((prev) => (prev === 'PURCHASED' ? 'ALL' : 'PURCHASED'))
              }
            />
            <ErpKpiCard
              label="Rejected Requests"
              value={prCounters.rejected}
              icon={XCircle}
              tone={prCounters.rejected > 0 ? 'danger' : 'neutral'}
              subtitle="Returned with notes"
              active={prStatusFilter === 'REJECTED'}
              onClick={() =>
                setPrStatusFilter((prev) => (prev === 'REJECTED' ? 'ALL' : 'REJECTED'))
              }
            />
          </div>

          <div className="erp-card p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={prSearch}
                  onChange={(e) => setPrSearch(e.target.value)}
                  placeholder="Search PRO/RFQ ID, material, or officer..."
                  className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                />
              </div>
              <BranchFilterSelect value={branchFilter} onChange={setBranchFilter} />
            </div>

            <select
              aria-label="Filter purchase requests by status"
              value={prStatusFilter}
              onChange={(e) =>
                setPrStatusFilter(
                  e.target.value as 'ALL' | 'PENDING' | 'ACCEPTED' | 'PURCHASED' | 'REJECTED'
                )
              }
              className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
            >
              <option value="ALL">Purchase Request History (All)</option>
              <option value="PENDING">Pending Review</option>
              <option value="ACCEPTED">Accepted</option>
              <option value="PURCHASED">Purchased (GRN)</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>

          <TablePaginationBar
            totalItems={prPagination.totalItems}
            startRecord={prPagination.startRecord}
            endRecord={prPagination.endRecord}
            currentPage={prPagination.currentPage}
            totalPages={prPagination.totalPages}
            pageSize={prPagination.pageSize}
            onPageSizeChange={prPagination.setPageSize}
            onPageChange={prPagination.setCurrentPage}
          />

          <div className="erp-card overflow-hidden">
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead>
                  <tr>
                    <SortableTh label="PRO / RFQ ID" sortKey="code" sort={prSort.sort} onSort={prSort.toggleSort} />
                    <SortableTh label="Created Date" sortKey="createdAt" sort={prSort.sort} onSort={prSort.toggleSort} />
                    <SortableTh label="Requested Materials" sortKey="material" sort={prSort.sort} onSort={prSort.toggleSort} />
                    <SortableTh label="Inventory Officer" sortKey="requestedBy" sort={prSort.sort} onSort={prSort.toggleSort} />
                    <SortableTh label="Req / Accepted Qty" sortKey="qty" sort={prSort.sort} onSort={prSort.toggleSort} align="right" />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-right">
                      Est. Total
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider">
                      Delivery &amp; Audit
                    </th>
                    <SortableTh label="Status" sortKey="status" sort={prSort.sort} onSort={prSort.toggleSort} />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {prPagination.paginatedItems.map((pr) => {
                    const br = branches.find((b) => b.id === pr.branchId);
                    const prLines =
                      Array.isArray(pr.items) && pr.items.length > 0
                        ? pr.items
                        : [
                            {
                              id: `${pr.id}-0`,
                              isNewMaterial: !pr.productId,
                              productId: pr.productId,
                              materialName: pr.materialName,
                              sku: pr.sku,
                              categoryId: pr.categoryId,
                              unit: pr.unit,
                              requestedQty: pr.requestedQty,
                              estimatedUnitPrice: pr.estimatedUnitPrice,
                            } as PurchaseRequestItem,
                          ];
                    const prTone =
                      pr.status === 'PENDING'
                        ? 'warning'
                        : pr.status === 'ACCEPTED'
                        ? 'primary'
                        : pr.status === 'PURCHASED'
                        ? 'success'
                        : 'danger';
                    const totalEst = prLines.reduce(
                      (s, it) =>
                        it.estimatedUnitPrice !== undefined
                          ? s + Number(it.acceptedQty ?? it.requestedQty) * it.estimatedUnitPrice
                          : s,
                      0
                    );
                    const hasEst = prLines.some((it) => it.estimatedUnitPrice !== undefined);

                    return (
                      <tr key={pr.id} className="align-top">
                        <td className="font-mono text-xs whitespace-nowrap">
                          <div className="font-bold text-[#2563EB] dark:text-blue-400">
                            {pr.requestCode}
                          </div>
                          {pr.attachmentName && (
                            <button
                              type="button"
                              onClick={() =>
                                setViewingAttachment({
                                  name: pr.attachmentName || `${pr.requestCode}-doc`,
                                  dataUrl: pr.attachmentDataUrl,
                                })
                              }
                              className="mt-1 inline-flex items-center gap-1 text-[11px] font-sans text-[#2563EB] hover:underline"
                            >
                              <Paperclip className="w-3 h-3" />
                              {pr.attachmentName}
                            </button>
                          )}
                        </td>
                        <td className="text-xs font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {new Date(pr.createdAt).toLocaleString()}
                        </td>
                        <td className="text-xs text-slate-900 dark:text-white">
                          <div className="space-y-1">
                            {prLines.map((it, idx) => (
                              <div key={idx} className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-semibold">{it.materialName}</span>
                                {it.isNewMaterial && (
                                  <ErpStatusBadge label="New Material" tone="primary" />
                                )}
                                {it.accepted === false && (
                                  <ErpStatusBadge label="Excluded" tone="danger" />
                                )}
                              </div>
                            ))}
                            {pr.notes && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                                {pr.notes}
                              </p>
                            )}
                          </div>
                        </td>
                        <td className="text-xs whitespace-nowrap">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {pr.requestedByName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {br?.name || pr.branchId}
                          </div>
                        </td>
                        <td className="text-right font-mono text-xs whitespace-nowrap">
                          {prLines.map((it, idx) => (
                            <div key={idx}>
                              {it.requestedQty} {it.unit}
                              {it.acceptedQty !== undefined &&
                                it.accepted !== false &&
                                it.acceptedQty !== it.requestedQty && (
                                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                    {' '}
                                    → {it.acceptedQty}
                                  </span>
                                )}
                            </div>
                          ))}
                        </td>
                        <td className="text-right font-mono text-xs font-semibold whitespace-nowrap">
                          {hasEst ? `${totalEst.toLocaleString()} ${currency}` : '—'}
                        </td>
                        <td className="text-xs text-slate-600 dark:text-slate-300">
                          {pr.deliveryEndDate && (
                            <div>Req. End: {pr.deliveryEndDate}</div>
                          )}
                          {pr.acceptedDeliveryDate && (
                            <div className="text-emerald-700 dark:text-emerald-400 font-medium">
                              Accepted Delivery: {pr.acceptedDeliveryDate}
                            </div>
                          )}
                          {pr.reviewedByName && (
                            <div className="text-[11px]">
                              Reviewed: {pr.reviewedByName}
                            </div>
                          )}
                          {pr.linkedGrnNumber && (
                            <div className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                              GRN: {pr.linkedGrnNumber}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap">
                          <ErpStatusBadge label={pr.status} tone={prTone} />
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingPr(pr)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View
                            </button>
                            {pr.status === 'PENDING' && canReviewPr && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openReviewPrModal(pr, 'ACCEPTED')}
                                  style={{backgroundColor: 'var(--brand-btn)'}}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold text-white hover:opacity-95"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Accept
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openReviewPrModal(pr, 'REJECTED')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold border border-red-300 text-red-600 hover:bg-red-50 dark:border-red-800 dark:text-red-400"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  Reject
                                </button>
                              </>
                            )}
                            {pr.status === 'ACCEPTED' && can('purchases', 'create') && (
                              <button
                                type="button"
                                onClick={() => startPurchaseFromPr(pr)}
                                style={{backgroundColor: 'var(--brand-btn)'}}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold text-white hover:opacity-95"
                              >
                                <ShoppingCart className="w-3.5 h-3.5" />
                                Record Purchase
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredPurchaseRequests.length === 0 && (
                <ErpEmptyState
                  icon={FileText}
                  title="No purchase requests found"
                  description="Purchase requests created by Inventory Officers will appear here for review and acceptance."
                />
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <ErpKpiCard
          label="Draft Purchases"
          value={counters.draft}
          icon={FileText}
          tone="neutral"
          subtitle={`${counters.draftValue.toLocaleString()} ${currency} pending submit`}
          active={statusTab === 'DRAFT'}
          onClick={() => setStatusTab((prev) => (prev === 'DRAFT' ? 'ALL' : 'DRAFT'))}
        />
        <ErpKpiCard
          label="Pending Receipts"
          value={counters.pending}
          icon={Clock}
          tone={counters.pending > 0 ? 'warning' : 'success'}
          subtitle={`${counters.pendingValue.toLocaleString()} ${currency} in queue`}
          active={statusTab === 'PENDING_RECEIPTS'}
          onClick={() =>
            setStatusTab((prev) =>
              prev === 'PENDING_RECEIPTS' ? 'ALL' : 'PENDING_RECEIPTS'
            )
          }
        />
        <ErpKpiCard
          label="Completed Purchases"
          value={counters.received}
          icon={CheckCircle2}
          tone="success"
          subtitle={`${counters.receivedValue.toLocaleString()} ${currency} confirmed`}
          active={statusTab === 'RECEIVED'}
          onClick={() =>
            setStatusTab((prev) => (prev === 'RECEIVED' ? 'ALL' : 'RECEIVED'))
          }
        />
        <ErpKpiCard
          label="Rejected Purchases"
          value={counters.rejected}
          icon={XCircle}
          tone={counters.rejected > 0 ? 'danger' : 'neutral'}
          subtitle="Returned to procurement officer"
          active={statusTab === 'REJECTED'}
          onClick={() =>
            setStatusTab((prev) => (prev === 'REJECTED' ? 'ALL' : 'REJECTED'))
          }
        />
      </div>

      {/* 3 Purchase Analytics Charts */}
      {showAnalytics && (
        <PurchasesAnalyticsSection
          purchases={branchScoped}
          branches={branches}
          currency={currency}
        />
      )}

      {/* Filters & Status Views */}
      <div className="erp-card p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Purchase ID, PRO/RFQ, material, supplier..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 focus:border-[var(--brand-primary)]"
            />
          </div>
          <BranchFilterSelect value={branchFilter} onChange={setBranchFilter} />
        </div>

        <select
          aria-label="Filter purchases by status"
          value={statusTab}
          onChange={(e) => setStatusTab(e.target.value as StatusTab)}
          className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
        >
          <option value="ALL">Purchase History (All Statuses)</option>
          <option value="PENDING_RECEIPTS">Pending Stock Receipts (Queue)</option>
          <option value="PENDING_VERIFICATION">Pending Verification</option>
          <option value="VERIFIED">Verified</option>
          <option value="PARTIALLY_RECEIVED">Partially Received</option>
          <option value="RECEIVED">Received (In Stock)</option>
          <option value="REJECTED">Rejected</option>
          <option value="DRAFT">Drafts</option>
        </select>
      </div>

      {/* Pagination Bar above table */}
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

      <div className="erp-card overflow-hidden">
        <div className="erp-table-wrap">
          <table className="erp-table">
            <thead>
              <tr>
                <SortableTh label="Purchase ID" sortKey="grn" sort={purchaseSort.sort} onSort={purchaseSort.toggleSort} />
                <SortableTh label="Purchase Material Name" sortKey="material" sort={purchaseSort.sort} onSort={purchaseSort.toggleSort} />
                <SortableTh label="Category" sortKey="category" sort={purchaseSort.sort} onSort={purchaseSort.toggleSort} />
                <SortableTh label={`Cost (${currency})`} sortKey="cost" sort={purchaseSort.sort} onSort={purchaseSort.toggleSort} align="right" />
                <SortableTh label="Qty" sortKey="qty" sort={purchaseSort.sort} onSort={purchaseSort.toggleSort} align="right" />
                <SortableTh label="Branch & Status" sortKey="status" sort={purchaseSort.sort} onSort={purchaseSort.toggleSort} />
                <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {pagination.paginatedItems.map((p) => {
                const br = branches.find((b) => b.id === p.branchId);
                const status = p.status || 'RECEIVED';
                const badge = STATUS_BADGE[status] || STATUS_BADGE.RECEIVED;
                const lineInfos = p.items.map((it) => ({
                  item: it,
                  info: resolveItemDisplay(it),
                }));
                return (
                  <tr key={p.id} className="align-top">
                    <td className="font-mono text-xs text-slate-900 dark:text-white whitespace-nowrap">
                      <div className="font-semibold">{p.grnNumber}</div>
                      {p.purchaseRequestCode && (
                        <div className="text-[11px] font-semibold text-[#2563EB] dark:text-blue-400">
                          Ref: {p.purchaseRequestCode}
                          {p.purchaseRequestOrderedBy ? ` · ${p.purchaseRequestOrderedBy}` : ''}
                        </div>
                      )}
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {new Date(p.purchaseDate || p.createdAt).toLocaleDateString()} · {p.createdBy}
                      </div>
                    </td>
                    <td className="text-xs text-slate-900 dark:text-white">
                      <div className="space-y-1">
                        {lineInfos.map(({info}, i) => (
                          <div key={i} className="font-semibold">
                            {info.name}
                            {info.sku && (
                              <span className="ml-1.5 font-mono text-[11px] font-normal text-slate-500">
                                {info.sku}
                              </span>
                            )}
                          </div>
                        ))}
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Supplier: {p.supplierName}
                        </div>
                        {status === 'REJECTED' && p.rejectionReason && (
                          <div className="text-[11px] font-normal text-[#EF4444]">
                            Reason: {p.rejectionReason}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="text-xs text-slate-700 dark:text-slate-300">
                      <div className="space-y-1">
                        {lineInfos.map(({info}, i) => (
                          <div key={i}>{info.categoryName}</div>
                        ))}
                      </div>
                    </td>
                    <td className="text-right font-mono tabular-nums text-xs text-slate-900 dark:text-white whitespace-nowrap">
                      <div className="space-y-1">
                        {lineInfos.map(({item, info}, i) => (
                          <div key={i}>
                            {Number(item.unitCost).toLocaleString()} / {info.unit}
                          </div>
                        ))}
                        <div className="font-bold pt-0.5 border-t border-slate-200 dark:border-slate-700">
                          Total: {p.totalAmount.toLocaleString()} {currency}
                        </div>
                      </div>
                    </td>
                    <td className="text-right font-mono tabular-nums text-xs text-slate-900 dark:text-white whitespace-nowrap">
                      <div className="space-y-1">
                        {lineInfos.map(({item, info}, i) => {
                          const recQty =
                            status === 'RECEIVED'
                              ? item.quantity
                              : Number(item.receivedQuantity ?? 0);
                          return (
                            <div key={i} className="font-semibold">
                              {status === 'PARTIALLY_RECEIVED'
                                ? `${recQty}/${item.quantity} ${info.unit}`
                                : `${item.quantity} ${info.unit}`}
                            </div>
                          );
                        })}
                      </div>
                    </td>
                    <td className="text-xs text-slate-900 dark:text-white whitespace-nowrap">
                      <div className="font-medium mb-1">{br?.name || p.branchId}</div>
                      <ErpStatusBadge label={badge.label} tone={badge.tone} />
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setViewing(p)}
                          className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="View Purchase Record & GRN"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {(p.attachmentDataUrl || p.attachmentName) && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setViewingAttachment({
                                  name: p.attachmentName || `${p.grnNumber}-attachment`,
                                  dataUrl: p.attachmentDataUrl,
                                })
                              }
                              className="p-1.5 rounded-lg text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                              title={`View Attachment (${p.attachmentName || 'Document'})`}
                            >
                              <Paperclip className="w-4 h-4" />
                            </button>
                            {p.attachmentDataUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  downloadAttachment(
                                    p.attachmentName || `${p.grnNumber}-attachment`,
                                    p.attachmentDataUrl
                                  )
                                }
                                className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title={`Download Attachment (${p.attachmentName || 'Document'})`}
                              >
                                <Download className="w-4 h-4" />
                              </button>
                            )}
                          </>
                        )}
                        {(status === 'DRAFT' || status === 'REJECTED') &&
                          can('purchases', 'update') && (
                            <button
                              type="button"
                              onClick={() => void handleSubmitDraft(p)}
                              className="p-1.5 rounded-lg text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                              title="Submit for Inventory Verification"
                            >
                              <Send className="w-4 h-4" />
                            </button>
                          )}
                        {can('purchases', 'update') && (
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title="Edit Purchase Record"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                        )}
                        {can('purchases', 'delete') && (
                          <button
                            type="button"
                            onClick={() => void handleSoftDelete(p)}
                            className="p-1.5 rounded-lg text-slate-700 dark:text-slate-200 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                            title="Delete Purchase Record"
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
                  <td colSpan={7}>
                    <ErpEmptyState
                      icon={ShoppingCart}
                      title="No purchase records match the selected filter"
                      description="Adjust your search query, status filter, or branch selection."
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* Record / Edit Purchase Modal (Inline Add-Product Style Intake — No Product Picker) */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editing
            ? `Edit Purchase Record — ${editing.grnNumber}`
            : 'Register Purchase Order / Purchased Materials'
        }
        subtitle={
          editing
            ? editing.status === 'RECEIVED'
              ? 'Update purchased material details, cost, or quantities (confirmed warehouse stock & recipe costs update automatically).'
              : 'Modify purchased material lines; stock enters inventory once Inventory Officer confirms receipt.'
            : 'Enter new purchased materials directly (like Add Product). Inventory Officer confirms receipt in Stock Receive Queue to add to Stock.'
        }
        size="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPurchase(false);
          }}
          className="space-y-4"
        >
          {!editing && (
            <div className="rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2">
              <label className="block text-xs font-semibold text-black dark:text-white">
                Purchase Request Reference (PRO / RFQ by Inventory Officer)
              </label>
              <select
                value={linkedPurchaseRequest?.id || ''}
                onChange={(e) => {
                  const prId = e.target.value;
                  if (!prId) {
                    setLinkedPurchaseRequest(null);
                    return;
                  }
                  const found = acceptedPurchaseRequests.find((r) => r.id === prId);
                  if (found) applyPurchaseRequestToForm(found);
                }}
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              >
                <option value="">
                  {acceptedPurchaseRequests.length > 0
                    ? '-- Optional: Load Accepted PRO/RFQ Order (or pick material below) --'
                    : 'Direct Purchase (No Accepted PRO/RFQ Pending)'}
                </option>
                {acceptedPurchaseRequests.map((pr) => (
                  <option key={pr.id} value={pr.id}>
                    {pr.requestCode} — {pr.materialName} (Ordered by {pr.requestedByName})
                  </option>
                ))}
              </select>

              {linkedPurchaseRequest && (
                <div className="rounded-lg border border-[#2563EB] bg-[#2563EB]/10 px-3 py-2 text-xs text-black dark:text-white flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#2563EB] dark:text-sky-300">
                      Reference: {linkedPurchaseRequest.requestCode} · Ordered by Inventory Officer:{' '}
                      {linkedPurchaseRequest.requestedByName}
                    </p>
                    <p className="text-[11px] opacity-90">
                      Accepted Qty: {linkedPurchaseRequest.acceptedTotalQty ?? linkedPurchaseRequest.requestedQty}{' '}
                      {linkedPurchaseRequest.unit}
                      {linkedPurchaseRequest.acceptedDeliveryDate
                        ? ` · Target Delivery: ${linkedPurchaseRequest.acceptedDeliveryDate}`
                        : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLinkedPurchaseRequest(null)}
                    className="text-[11px] font-semibold underline"
                  >
                    Unlink Reference
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Supplier Name *
              </label>
              <input
                type="text"
                required
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="e.g. Wonji Sugar Distribution"
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Receiving Branch
              </label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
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
                Purchase Date
              </label>
              <input
                type="date"
                required
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-black dark:text-white">
                Purchased Material Intake ({items.length} line{items.length === 1 ? '' : 's'})
              </label>
              <button
                type="button"
                onClick={() =>
                  setItems((prev) => [createBlankPurchaseLine(prev), ...prev])
                }
                className="text-xs font-semibold hover:underline"
                style={{color: 'var(--brand-primary)'}}
              >
                + Add Material Line
              </button>
            </div>

            {items.map((item, idx) => {
              const lineSubtotal =
                (Number(item.quantity) || 0) * (Number(item.unitCost) || 0);
              const matchedPrOption = acceptedPrMaterialOptions.find(
                (o) =>
                  (!linkedPurchaseRequest || o.pr.id === linkedPurchaseRequest.id) &&
                  o.item.materialName.toLowerCase() === (item.materialName || '').trim().toLowerCase()
              );
              return (
                <div
                  key={idx}
                  className="rounded-xl border border-[var(--brand-primary)]/50 bg-slate-50/60 dark:bg-slate-800/40 p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between border-b border-[var(--brand-primary)]/20 pb-2">
                    <span className="text-xs font-bold text-black dark:text-white">
                      Material #{items.length - idx}
                    </span>
                    <div className="flex items-center gap-3">
                      <span className="text-xs font-mono tabular-nums font-semibold text-black dark:text-white">
                        Line Subtotal: {lineSubtotal.toLocaleString()} {currency}
                      </span>
                      {items.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1 text-black dark:text-white hover:text-red-600"
                          title="Remove material line"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        Purchase Material Name *
                      </label>
                      {acceptedPrMaterialOptions.length > 0 && !editing && (
                        <select
                          value={matchedPrOption?.key || '__CUSTOM__'}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val === '__CUSTOM__') {
                              updateItemField(idx, {
                                productId: '',
                                materialName: '',
                              });
                              return;
                            }
                            const opt = acceptedPrMaterialOptions.find((o) => o.key === val);
                            if (!opt) return;
                            const virtualCatalog = buildVirtualCatalogWithDraftLines(items, idx);
                            const built = buildPurchaseItemFromPrLine(opt.item, idx, virtualCatalog);
                            setLinkedPurchaseRequest(opt.pr);
                            setBranchId(opt.pr.branchId);
                            if (!notes.trim()) {
                              setNotes(
                                `Reference: ${opt.pr.requestCode} (Ordered by ${opt.pr.requestedByName})`
                              );
                            }
                            updateItemField(idx, built);
                          }}
                          className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white mb-1.5"
                        >
                          <option value="__CUSTOM__">
                            Custom / Direct Material Entry
                          </option>
                          <optgroup label="Accepted Purchase Request Materials">
                            {acceptedPrMaterialOptions.map((opt) => (
                              <option key={opt.key} value={opt.key}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      )}
                      <input
                        type="text"
                        required
                        value={item.materialName || ''}
                        onChange={(e) =>
                          updateItemField(idx, {materialName: e.target.value})
                        }
                        placeholder="Select above or enter material name"
                        className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        Category *
                      </label>
                      <select
                        required
                        value={item.categoryId || ''}
                        onChange={(e) => {
                          const cat = categories.find((c) => c.id === e.target.value);
                          updateItemField(idx, {
                            categoryId: e.target.value,
                            categoryName: cat?.name || '',
                          });
                        }}
                        className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                      >
                        {rawMaterialCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                        {item.categoryId &&
                          !rawMaterialCategories.some((c) => c.id === item.categoryId) && (
                            <option value={item.categoryId}>
                              {item.categoryName ||
                                categories.find((c) => c.id === item.categoryId)?.name ||
                                item.categoryId}
                            </option>
                          )}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        Unit of Measure
                      </label>
                      <select
                        value={item.unit || 'KG'}
                        onChange={(e) => updateItemField(idx, {unit: e.target.value})}
                        className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                      >
                        {UNIT_OPTIONS.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        Cost Price ({currency}) *
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        required
                        value={item.unitCost}
                        onChange={(e) =>
                          updateItemField(idx, {unitCost: Number(e.target.value)})
                        }
                        className="w-full px-3 py-2 text-xs sm:text-sm font-mono tabular-nums rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        Qty *
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={item.quantity}
                        onChange={(e) =>
                          updateItemField(idx, {quantity: Number(e.target.value)})
                        }
                        className="w-full px-3 py-2 text-xs sm:text-sm font-mono tabular-nums rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        Reorder Level
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={item.reorderLevel ?? defaultReorderLevel}
                        onChange={(e) =>
                          updateItemField(idx, {reorderLevel: Number(e.target.value)})
                        }
                        className="w-full px-3 py-2 text-xs sm:text-sm font-mono tabular-nums rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        SKU (Auto-Assigned / Editable)
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={item.sku || ''}
                          onChange={(e) => updateItemField(idx, {sku: e.target.value})}
                          className="flex-1 min-w-0 px-3 py-2 text-xs font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const vCatalog = buildVirtualCatalogWithDraftLines(items, idx);
                            updateItemField(idx, {sku: suggestNextUniqueSku(vCatalog)});
                          }}
                          className="px-2.5 py-2 rounded-xl border border-[var(--brand-primary)] text-black dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700"
                          title="Suggest next unique SKU"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        Barcode (Auto-Assigned / Editable)
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={item.barcode || ''}
                          onChange={(e) => updateItemField(idx, {barcode: e.target.value})}
                          className="flex-1 min-w-0 px-3 py-2 text-xs font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const vCatalog = buildVirtualCatalogWithDraftLines(items, idx);
                            updateItemField(idx, {
                              barcode: suggestNextUniqueBarcode(vCatalog),
                            });
                          }}
                          className="px-2.5 py-2 rounded-xl border border-[var(--brand-primary)] text-black dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700"
                          title="Suggest next unique barcode"
                        >
                          <Barcode className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        Variant / Specification (Optional)
                      </label>
                      <input
                        type="text"
                        value={item.variant || ''}
                        onChange={(e) => updateItemField(idx, {variant: e.target.value})}
                        placeholder="e.g. Grade A, Fine Granulated"
                        className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-1">
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-black dark:text-white cursor-pointer py-2">
                      <input
                        type="checkbox"
                        checked={Boolean(item.trackExpiry || item.expiryDate)}
                        onChange={(e) =>
                          updateItemField(idx, {
                            trackExpiry: e.target.checked,
                            expiryDate: e.target.checked ? item.expiryDate : '',
                          })
                        }
                        className="rounded"
                      />
                      Track Batch &amp; Expiry Date
                    </label>
                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        Batch Number
                      </label>
                      <input
                        type="text"
                        value={item.batchNumber || ''}
                        onChange={(e) =>
                          updateItemField(idx, {batchNumber: e.target.value})
                        }
                        className="w-full px-3 py-1.5 text-xs font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                        Expiry Date (Optional)
                      </label>
                      <input
                        type="date"
                        value={item.expiryDate || ''}
                        onChange={(e) =>
                          updateItemField(idx, {
                            expiryDate: e.target.value,
                            trackExpiry: Boolean(e.target.value) || item.trackExpiry,
                          })
                        }
                        className="w-full px-3 py-1.5 text-xs rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Attachment / Supplier Invoice (PNG, JPG, PDF, TXT)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-[var(--brand-primary)] text-xs text-black dark:text-white cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  <FileUp className="w-4 h-4" />
                  <span className="truncate max-w-[180px]">
                    {attachmentName || 'Attach Receipt / Document'}
                  </span>
                  <input
                    type="file"
                    accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt"
                    onChange={handleAttachment}
                    className="hidden"
                  />
                </label>
                {attachmentDataUrl && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setViewingAttachment({
                          name: attachmentName || 'Attachment',
                          dataUrl: attachmentDataUrl,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-[var(--brand-primary)] text-xs font-semibold text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)]"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAttachmentName('');
                        setAttachmentDataUrl('');
                      }}
                      className="px-2.5 py-2 rounded-xl border border-red-300 text-xs font-semibold text-red-600 dark:border-red-800 dark:text-red-400"
                    >
                      Remove
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className="text-right">
              <span className="text-xs text-black dark:text-white">Total Purchase Cost</span>
              <p className="text-xl font-bold font-mono tabular-nums text-black dark:text-white">
                {modalTotal.toLocaleString()} {currency}
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-black dark:text-white mb-1">
              Notes
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Delivery vehicle / payment reference"
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white whitespace-nowrap"
            >
              Cancel
            </button>
            {!editing && (
              <button
                type="button"
                disabled={saving || items.length === 0}
                onClick={() => void submitPurchase(true)}
                className="px-4 py-2 text-sm font-medium rounded-xl border border-[var(--brand-primary)] text-black dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                Save as Draft
              </button>
            )}
            <button
              type="submit"
              disabled={saving || items.length === 0}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-5 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50 whitespace-nowrap"
            >
              {saving
                ? editing
                  ? 'Saving...'
                  : 'Submitting...'
                : editing
                ? 'Save Purchase Changes'
                : 'Submit (Pending Verification)'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View / Print GRN Modal */}
      <Modal
        open={Boolean(viewing)}
        onClose={() => setViewing(null)}
        title={`Purchase Receipt — ${viewing?.grnNumber}`}
        size="md"
      >
        {viewing && (
          <div className="space-y-4">
            <div className="flex justify-between text-xs text-black dark:text-white">
              <div>
                <p className="font-semibold text-black dark:text-white">
                  Supplier: {viewing.supplierName}
                </p>
                <p>
                  Branch: {branches.find((b) => b.id === viewing.branchId)?.name}
                </p>
                <p>
                  Status:{' '}
                  <strong>{STATUS_BADGE[viewing.status || 'RECEIVED'].label}</strong>
                </p>
                {viewing.purchaseRequestCode && (
                  <p>
                    Reference PRO/RFQ:{' '}
                    <strong className="font-mono text-[#2563EB] dark:text-sky-400">
                      {viewing.purchaseRequestCode}
                    </strong>
                    {viewing.purchaseRequestOrderedBy
                      ? ` (Ordered by ${viewing.purchaseRequestOrderedBy})`
                      : ''}
                  </p>
                )}
              </div>
              <div className="text-right font-mono">
                <p>{new Date(viewing.purchaseDate || viewing.createdAt).toLocaleString()}</p>
                <p>Recorded By: {viewing.createdBy}</p>
                {viewing.verifiedBy && <p>Verified By: {viewing.verifiedBy}</p>}
                {viewing.confirmedBy && <p>Confirmed By: {viewing.confirmedBy}</p>}
              </div>
            </div>
            {viewing.status === 'REJECTED' && viewing.rejectionReason && (
              <div className="rounded-xl border border-red-300 bg-red-50/70 dark:border-red-900 dark:bg-red-950/30 p-3 text-xs text-red-900 dark:text-red-200">
                <strong>Rejected by {viewing.rejectedBy || 'Inventory'}:</strong>{' '}
                {viewing.rejectionReason}
              </div>
            )}
            <div className="border border-[var(--brand-primary)] rounded-xl overflow-hidden">
              <table className="w-full text-xs">
                <thead className="border-b border-[var(--brand-primary)]/30 bg-white dark:bg-slate-900 text-black dark:text-white">
                  <tr>
                    <th className="py-2 px-3 text-left">Material &amp; Category</th>
                    <th className="py-2 px-3 text-right">Qty</th>
                    <th className="py-2 px-3 text-right">Unit Cost</th>
                    <th className="py-2 px-3 text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--brand-primary)]/20 text-black dark:text-white">
                  {viewing.items.map((item, idx) => {
                    const info = resolveItemDisplay(item);
                    return (
                      <tr key={idx}>
                        <td className="py-2 px-3">
                          <div className="font-medium">{info.name}</div>
                          <div className="text-[11px] opacity-75">
                            {info.categoryName}
                            {info.sku ? ` · ${info.sku}` : ''}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {viewing.status === 'PARTIALLY_RECEIVED'
                            ? `${Number(item.receivedQuantity ?? 0)} / ${item.quantity} ${info.unit}`
                            : `${item.quantity} ${info.unit}`}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {item.unitCost.toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                          {(item.quantity * item.unitCost).toLocaleString()} {currency}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {(viewing.attachmentName || viewing.attachmentDataUrl) && (
              <div className="rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50 dark:bg-slate-800/50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-black dark:text-white">
                <div className="flex items-center gap-2 min-w-0">
                  <Paperclip className="w-4 h-4 shrink-0 text-[var(--brand-primary)]" />
                  <span className="truncate">
                    Attached Document: <strong>{viewing.attachmentName || 'Document'}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setViewingAttachment({
                        name: viewing.attachmentName || `${viewing.grnNumber}-attachment`,
                        dataUrl: viewing.attachmentDataUrl,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--brand-primary)] text-xs font-semibold text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)]"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    View
                  </button>
                  {viewing.attachmentDataUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadAttachment(
                          viewing.attachmentName || `${viewing.grnNumber}-attachment`,
                          viewing.attachmentDataUrl
                        )
                      }
                      style={{backgroundColor: 'var(--brand-btn)'}}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white hover:opacity-95"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </button>
                  )}
                </div>
              </div>
            )}
            <div className="flex items-center justify-between pt-2">
              <p className="text-sm font-bold font-mono tabular-nums text-black dark:text-white">
                Total: {viewing.totalAmount.toLocaleString()} {currency}
              </p>
              <button
                type="button"
                onClick={() => handlePrintSingleGrn(viewing)}
                style={{backgroundColor: 'var(--brand-btn)'}}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-xl"
              >
                <Printer className="w-3.5 h-3.5" /> Print GRN
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Isolated Single GRN Print Document */}
      {printingPurchase &&
        createPortal(
          <div className="print-only-doc hidden print:block max-w-2xl mx-auto text-black bg-white p-6 space-y-4">
            <div className="flex items-start justify-between border-b-2 border-[#2563EB] pb-3">
              <div>
                <h1 className="text-xl font-bold text-[#2563EB]">
                  {company?.name || "Guansa Ma'ed"}
                </h1>
                <p className="text-xs text-black">{company?.address || ''}</p>
                <p className="text-xs text-black">
                  Tel: {company?.phone || ''} · TIN: {company?.tin || ''}
                </p>
              </div>
              <div className="text-right font-mono text-xs">
                <p className="text-sm font-bold">GOODS RECEIVING NOTE (GRN)</p>
                <p className="font-semibold">{printingPurchase.grnNumber}</p>
                <p>{new Date(printingPurchase.purchaseDate || printingPurchase.createdAt).toLocaleString()}</p>
                <p>Status: {STATUS_BADGE[printingPurchase.status || 'RECEIVED'].label}</p>
              </div>
            </div>

            <div className="flex justify-between text-xs border-b border-slate-300 pb-3">
              <div>
                <p>
                  <strong>Supplier:</strong> {printingPurchase.supplierName}
                </p>
                <p>
                  <strong>Receiving Branch:</strong>{' '}
                  {branches.find((b) => b.id === printingPurchase.branchId)?.name ||
                    printingPurchase.branchId}
                </p>
                {printingPurchase.purchaseRequestCode && (
                  <p>
                    <strong>Reference PRO/RFQ:</strong> {printingPurchase.purchaseRequestCode}
                    {printingPurchase.purchaseRequestOrderedBy
                      ? ` (Ordered by ${printingPurchase.purchaseRequestOrderedBy})`
                      : ''}
                  </p>
                )}
              </div>
              <div className="text-right">
                <p>
                  <strong>Recorded By:</strong> {printingPurchase.createdBy}
                </p>
                {printingPurchase.verifiedBy && (
                  <p>
                    <strong>Verified By:</strong> {printingPurchase.verifiedBy}
                  </p>
                )}
                {printingPurchase.confirmedBy && (
                  <p>
                    <strong>Confirmed By:</strong> {printingPurchase.confirmedBy}
                  </p>
                )}
                {printingPurchase.notes && (
                  <p>
                    <strong>Notes:</strong> {printingPurchase.notes}
                  </p>
                )}
              </div>
            </div>

            <table className="w-full text-xs border-collapse border border-slate-300">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300">
                  <th className="py-2 px-3 text-left">Material &amp; Category</th>
                  <th className="py-2 px-3 text-right">Qty</th>
                  <th className="py-2 px-3 text-right">Unit Cost</th>
                  <th className="py-2 px-3 text-right">Line Total</th>
                </tr>
              </thead>
              <tbody>
                {printingPurchase.items.map((item, idx) => {
                  const info = resolveItemDisplay(item);
                  return (
                    <tr key={idx} className="border-b border-slate-200">
                      <td className="py-2 px-3">
                        <div className="font-medium">{info.name}</div>
                        <div className="text-[10px] text-slate-600">
                          {info.categoryName}
                          {info.sku ? ` · ${info.sku}` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        {item.quantity} {info.unit}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        {item.unitCost.toLocaleString()}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-semibold">
                        {(item.quantity * item.unitCost).toLocaleString()} {currency}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="text-right font-mono text-base font-bold pt-2">
              Total Purchase Cost: {printingPurchase.totalAmount.toLocaleString()} {currency}
            </div>
          </div>,
          document.body
        )}

      <AttachmentViewerModal
        open={Boolean(viewingAttachment)}
        onClose={() => setViewingAttachment(null)}
        attachmentName={viewingAttachment?.name}
        attachmentDataUrl={viewingAttachment?.dataUrl}
      />

      {/* View Purchase Request (PRO/RFQ) Modal */}
      <Modal
        open={Boolean(viewingPr)}
        onClose={() => setViewingPr(null)}
        title={viewingPr ? `Purchase Request — ${viewingPr.requestCode}` : 'Purchase Request'}
        subtitle={
          viewingPr
            ? `Created ${new Date(viewingPr.createdAt).toLocaleString()} by ${viewingPr.requestedByName}`
            : ''
        }
        size="lg"
      >
        {viewingPr && (() => {
          const lines =
            Array.isArray(viewingPr.items) && viewingPr.items.length > 0
              ? viewingPr.items
              : [
                  {
                    id: `${viewingPr.id}-0`,
                    isNewMaterial: !viewingPr.productId,
                    productId: viewingPr.productId,
                    materialName: viewingPr.materialName,
                    sku: viewingPr.sku,
                    categoryId: viewingPr.categoryId,
                    unit: viewingPr.unit,
                    requestedQty: viewingPr.requestedQty,
                    accepted: viewingPr.status === 'ACCEPTED' || viewingPr.status === 'PURCHASED',
                    acceptedQty: viewingPr.acceptedTotalQty ?? viewingPr.requestedQty,
                    estimatedUnitPrice: viewingPr.estimatedUnitPrice,
                  } as PurchaseRequestItem,
                ];
          const br = branches.find((b) => b.id === viewingPr.branchId);
          return (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
                <div>
                  <span className="text-slate-500">PRO / RFQ ID:</span>
                  <div className="font-mono font-bold text-[#2563EB]">{viewingPr.requestCode}</div>
                </div>
                <div>
                  <span className="text-slate-500">Target Branch:</span>
                  <div className="font-semibold">{br?.name || viewingPr.branchId}</div>
                </div>
                <div>
                  <span className="text-slate-500">Requested By:</span>
                  <div className="font-semibold">{viewingPr.requestedByName}</div>
                </div>
                <div>
                  <span className="text-slate-500">Delivery End Date:</span>
                  <div className="font-semibold">{viewingPr.deliveryEndDate || 'Flexible'}</div>
                </div>
              </div>

              <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="py-2 px-3">Material</th>
                      <th className="py-2 px-3 text-right">Requested</th>
                      <th className="py-2 px-3 text-right">Accepted</th>
                      <th className="py-2 px-3 text-right">Est. Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                    {lines.map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3 font-semibold">
                          {it.materialName}
                          {it.isNewMaterial && (
                            <span className="ml-1.5 text-[10px] text-[#2563EB]">(New)</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono">
                          {it.requestedQty} {it.unit}
                        </td>
                        <td className="py-2 px-3 text-right font-mono">
                          {it.accepted === false
                            ? 'Excluded'
                            : `${it.acceptedQty ?? it.requestedQty} ${it.unit}`}
                        </td>
                        <td className="py-2 px-3 text-right font-mono">
                          {it.estimatedUnitPrice !== undefined
                            ? `${it.estimatedUnitPrice.toLocaleString()} ${currency}`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {viewingPr.notes && (
                <div className="text-xs text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl">
                  <strong>Notes:</strong> {viewingPr.notes}
                </div>
              )}

              {(viewingPr.attachmentDataUrl || viewingPr.attachmentName) && (
                <div className="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                  <span className="font-medium truncate">
                    Attachment: {viewingPr.attachmentName || `${viewingPr.requestCode}-doc`}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setViewingAttachment({
                          name: viewingPr.attachmentName || `${viewingPr.requestCode}-doc`,
                          dataUrl: viewingPr.attachmentDataUrl,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--brand-primary)] text-xs font-semibold text-[var(--brand-primary)]"
                    >
                      <Eye className="w-3.5 h-3.5" /> View
                    </button>
                    {viewingPr.attachmentDataUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadAttachment(
                            viewingPr.attachmentName || `${viewingPr.requestCode}-doc`,
                            viewingPr.attachmentDataUrl
                          )
                        }
                        style={{backgroundColor: 'var(--brand-btn)'}}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white"
                      >
                        <Download className="w-3.5 h-3.5" /> Download
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div className="flex items-center gap-2">
                  {viewingPr.status === 'PENDING' && canReviewPr && (
                    <>
                      <button
                        type="button"
                        onClick={() => openReviewPrModal(viewingPr, 'ACCEPTED')}
                        style={{backgroundColor: 'var(--brand-btn)'}}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold text-white"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Accept Items
                      </button>
                      <button
                        type="button"
                        onClick={() => openReviewPrModal(viewingPr, 'REJECTED')}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold border border-red-300 text-red-600"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    </>
                  )}
                  {viewingPr.status === 'ACCEPTED' && can('purchases', 'create') && (
                    <button
                      type="button"
                      onClick={() => startPurchaseFromPr(viewingPr)}
                      style={{backgroundColor: 'var(--brand-btn)'}}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold text-white"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      Record Purchase
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setViewingPr(null)}
                    className="px-4 py-2 text-xs font-semibold rounded-xl border border-[var(--brand-primary)]"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePrintSinglePr(viewingPr)}
                    style={{backgroundColor: 'var(--brand-btn)'}}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl text-white"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print PRO / RFQ
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Review / Accept / Reject Purchase Request Modal */}
      <Modal
        open={Boolean(reviewingPr)}
        onClose={() => setReviewingPr(null)}
        title={
          reviewingPr
            ? `${reviewDecision === 'ACCEPTED' ? 'Accept' : 'Reject'} Purchase Request — ${reviewingPr.requestCode}`
            : 'Review Purchase Request'
        }
        subtitle="Select approved materials, confirm accepted quantities, and set an optional delivery date."
        size="lg"
      >
        {reviewingPr && (
          <form onSubmit={handleReviewPrSubmit} className="space-y-4">
            {reviewDecision === 'ACCEPTED' && (
              <>
                <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="py-2 px-3">Accept</th>
                        <th className="py-2 px-3">Material</th>
                        <th className="py-2 px-3 text-right">Requested</th>
                        <th className="py-2 px-3 text-right">Accepted Qty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                      {reviewItemChoices.map((row, idx) => (
                        <tr key={row.id}>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={row.accepted}
                              onChange={(e) =>
                                setReviewItemChoices((prev) =>
                                  prev.map((c, i) =>
                                    i === idx ? {...c, accepted: e.target.checked} : c
                                  )
                                )
                              }
                            />
                          </td>
                          <td className="py-2 px-3 font-semibold">{row.materialName}</td>
                          <td className="py-2 px-3 text-right font-mono">
                            {row.requestedQty} {row.unit}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              disabled={!row.accepted}
                              value={row.acceptedQty}
                              onChange={(e) =>
                                setReviewItemChoices((prev) =>
                                  prev.map((c, i) =>
                                    i === idx ? {...c, acceptedQty: e.target.value} : c
                                  )
                                )
                              }
                              className="w-24 px-2 py-1 text-right font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Confirmed Delivery Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={acceptedDeliveryDate}
                    onChange={(e) => setAcceptedDeliveryDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">
                {reviewDecision === 'REJECTED'
                  ? 'Rejection Reason (Optional)'
                  : 'Procurement Review Notes (Optional)'}
              </label>
              <textarea
                rows={2}
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder={
                  reviewDecision === 'REJECTED'
                    ? 'Explain why this request was rejected...'
                    : 'Supplier availability, expected delivery time, etc.'
                }
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReviewingPr(null)}
                className="px-4 py-2 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                style={
                  reviewDecision === 'ACCEPTED'
                    ? {backgroundColor: 'var(--brand-btn)'}
                    : undefined
                }
                className={`px-4 py-2 text-xs font-semibold rounded-xl text-white ${
                  reviewDecision === 'REJECTED' ? 'bg-red-600 hover:bg-red-700' : ''
                }`}
              >
                {saving
                  ? 'Submitting...'
                  : reviewDecision === 'ACCEPTED'
                  ? 'Confirm Acceptance'
                  : 'Confirm Reject'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Isolated Single PRO / RFQ Print Document */}
      {printingPr &&
        createPortal(
          <div className="print-only-doc hidden print:block max-w-2xl mx-auto text-black bg-white p-6 space-y-4">
            <div className="flex items-start justify-between border-b-2 border-[#2563EB] pb-3">
              <div>
                <h1 className="text-xl font-bold text-[#2563EB]">
                  {company?.name || "Guansa Ma'ed"}
                </h1>
                <p className="text-xs">{company?.address || ''}</p>
                <p className="text-xs">
                  Tel: {company?.phone || ''} · TIN: {company?.tin || ''}
                </p>
              </div>
              <div className="text-right font-mono text-xs">
                <p className="text-sm font-bold">PURCHASE REQUEST (PRO / RFQ)</p>
                <p className="font-semibold">{printingPr.requestCode}</p>
                <p>{new Date(printingPr.createdAt).toLocaleString()}</p>
                <p>Status: {printingPr.status}</p>
              </div>
            </div>
            <div className="text-xs space-y-1">
              <p>
                <strong>Requested By:</strong> {printingPr.requestedByName}
              </p>
              <p>
                <strong>Branch:</strong>{' '}
                {branches.find((b) => b.id === printingPr.branchId)?.name || printingPr.branchId}
              </p>
              {printingPr.deliveryEndDate && (
                <p>
                  <strong>Requested Delivery End Date:</strong> {printingPr.deliveryEndDate}
                </p>
              )}
              {printingPr.acceptedDeliveryDate && (
                <p>
                  <strong>Accepted Delivery Date:</strong> {printingPr.acceptedDeliveryDate}
                </p>
              )}
            </div>
            <table className="w-full text-xs border-collapse border border-slate-300">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300">
                  <th className="py-2 px-3 text-left">Material</th>
                  <th className="py-2 px-3 text-right">Requested</th>
                  <th className="py-2 px-3 text-right">Accepted</th>
                </tr>
              </thead>
              <tbody>
                {(Array.isArray(printingPr.items) && printingPr.items.length > 0
                  ? printingPr.items
                  : [
                      {
                        materialName: printingPr.materialName,
                        unit: printingPr.unit,
                        requestedQty: printingPr.requestedQty,
                        acceptedQty: printingPr.acceptedTotalQty ?? printingPr.requestedQty,
                        accepted: true,
                      } as PurchaseRequestItem,
                    ]
                ).map((it, idx) => (
                  <tr key={idx} className="border-b border-slate-200">
                    <td className="py-2 px-3">{it.materialName}</td>
                    <td className="py-2 px-3 text-right font-mono">
                      {it.requestedQty} {it.unit}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {it.accepted === false
                        ? 'Excluded'
                        : `${it.acceptedQty ?? it.requestedQty} ${it.unit}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
          document.body
        )}
    </div>
  );
};
