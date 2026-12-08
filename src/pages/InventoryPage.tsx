import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {createPortal, flushSync} from 'react-dom';
import {useNavigate, useSearchParams} from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  BarChart3,
  Boxes,
  CalendarX2,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  ClipboardPlus,
  Clock,
  Download,
  Edit2,
  Eye,
  FileText,
  History,
  Layers,
  PackageCheck,
  Paperclip,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {api, getErrorMessage} from '../lib/api.ts';
import type {
  Purchase,
  PurchaseRequest,
  PurchaseRequestItem,
  PurchaseRequestStatus,
  PurchaseStatus,
  StockRequisition,
} from '../types/index.ts';
import {
  AttachmentViewerModal,
  downloadAttachment,
  isValidAttachmentFile,
  normalizeAttachmentDataUrl,
} from '../components/ui/AttachmentViewerModal.tsx';
import {
  BranchFilterSelect,
  hasProductInBranch,
  useBranchFilter,
} from '../components/ui/BranchFilterSelect.tsx';
import {ExportToolbar} from '../components/ui/ExportToolbar.tsx';
import {Modal} from '../components/ui/Modal.tsx';
import {
  TablePaginationBar,
  useTablePagination,
} from '../components/ui/TablePagination.tsx';
import {
  ErpEmptyState,
  ErpKpiCard,
  ErpPageHeader,
  ErpStatusBadge,
  SortableTh,
  useSortableData,
} from '../components/ui/ErpPrimitives.tsx';
import {InventoryAnalyticsSection} from '../components/inventory/InventoryAnalyticsSection.tsx';

type InventoryTab =
  | 'current'
  | 'purchaseRequests'
  | 'receiveQueue'
  | 'rawMaterialQueue'
  | 'transfers'
  | 'movements'
  | 'batches'
  | 'analytics'
  | 'health';

type HealthSubTab = 'low' | 'dead' | 'fast' | 'slow' | 'expired';
type QueueStatusFilter = 'QUEUE' | 'ALL' | PurchaseStatus;
type RmQueueStatusFilter = 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVERSED';

type PrDraftLine = {
  mode: 'EXISTING' | 'NEW';
  productId: string;
  materialName: string;
  categoryId: string;
  unit: string;
  sku: string;
  requestedQty: string;
  estimatedUnitPrice: string;
};

type StockOutDraftLine = {
  key: string;
  productId: string;
  quantity: string;
};

type TransferDraftLine = {
  key: string;
  productId: string;
  quantity: string;
};

type PrReviewItemChoice = {
  id: string;
  materialName: string;
  unit: string;
  isNewMaterial?: boolean;
  requestedQty: number;
  accepted: boolean;
  acceptedQty: string;
  estimatedUnitPrice?: number;
};

const PR_UNIT_OPTIONS = [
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

const PR_STATUS_META: Record<PurchaseRequestStatus, {label: string; cls: string}> = {
  PENDING: {
    label: 'Pending Review',
    cls: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200',
  },
  ACCEPTED: {
    label: 'Accepted (Ready to Purchase)',
    cls: 'border-[#2563EB] bg-blue-50 text-[#2563EB] dark:bg-blue-950/50 dark:text-blue-300',
  },
  PURCHASED: {
    label: 'Purchased (GRN Recorded)',
    cls: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200',
  },
  REJECTED: {
    label: 'Rejected',
    cls: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200',
  },
};

const QUEUE_STATUS_META: Record<PurchaseStatus, {label: string; cls: string}> = {
  DRAFT: {
    label: 'Draft',
    cls: 'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200',
  },
  PENDING_VERIFICATION: {
    label: 'Pending Verification',
    cls: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200',
  },
  VERIFIED: {
    label: 'Verified (Ready)',
    cls: 'border-[#2563EB] bg-blue-50 text-[#2563EB] dark:bg-blue-950/50 dark:text-blue-300',
  },
  PARTIALLY_RECEIVED: {
    label: 'Partially Received',
    cls: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200',
  },
  RECEIVED: {
    label: 'Received (In Stock)',
    cls: 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200',
  },
  REJECTED: {
    label: 'Rejected',
    cls: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200',
  },
};

type ReceiptLineDraft = {
  checked: boolean;
  receiveQty: string;
};

export const InventoryPage: React.FC = () => {
  const {
    user,
    data,
    isOnline,
    can,
    canSpecial,
    allowedBranches,
    hasAllBranches,
    refreshData,
    queueOfflineAction,
  } = useAuth();
  const {toast, confirm} = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {branchFilter, setBranchFilter, effectiveAllowedBranchIds} = useBranchFilter();

  const [tab, setTab] = useState<InventoryTab>('current');
  const [healthTab, setHealthTab] = useState<HealthSubTab>('low');
  const [queueFilter, setQueueFilter] = useState<QueueStatusFilter>('QUEUE');
  const [rmQueueFilter, setRmQueueFilter] = useState<RmQueueStatusFilter>('ALL');
  const [prStatusFilter, setPrStatusFilter] = useState<'ALL' | PurchaseRequestStatus>('ALL');
  const [search, setSearch] = useState('');

  // Stock Receive / Out / Transfer Modals
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [outOpen, setOutOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [outItems, setOutItems] = useState<StockOutDraftLine[]>([]);
  const [transferItems, setTransferItems] = useState<TransferDraftLine[]>([]);
  const [saving, setSaving] = useState(false);

  // Stock Receive Queue & Attachment Viewer Modals
  const [inspectingPurchase, setInspectingPurchase] = useState<Purchase | null>(null);
  const [receiptLineDrafts, setReceiptLineDrafts] = useState<ReceiptLineDraft[]>([]);
  const [rejectingPurchase, setRejectingPurchase] = useState<Purchase | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [viewingAttachment, setViewingAttachment] = useState<{
    name: string;
    dataUrl?: string;
  } | null>(null);

  // Raw Material Queue (Sales Requisition Review) Modals
  const [reviewingRmReq, setReviewingRmReq] = useState<StockRequisition | null>(null);
  const [rmReviewDecision, setRmReviewDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED');
  const [rmReviewQty, setRmReviewQty] = useState('');
  const [rmReviewNotes, setRmReviewNotes] = useState('');
  const [reversingRmReq, setReversingRmReq] = useState<StockRequisition | null>(null);
  const [rmReverseReason, setRmReverseReason] = useState('');
  const [editingApprovedRmReq, setEditingApprovedRmReq] = useState<StockRequisition | null>(null);
  const [editApprovedRmProductId, setEditApprovedRmProductId] = useState('');
  const [editApprovedRmBranchId, setEditApprovedRmBranchId] = useState('');
  const [editApprovedRmQty, setEditApprovedRmQty] = useState('');
  const [editApprovedRmNotes, setEditApprovedRmNotes] = useState('');

  // Purchase Request Modals
  const [prModalOpen, setPrModalOpen] = useState(false);
  const [prBranchId, setPrBranchId] = useState('');
  const [prItems, setPrItems] = useState<PrDraftLine[]>([]);
  const [prDeliveryEndDate, setPrDeliveryEndDate] = useState('');
  const [prNotes, setPrNotes] = useState('');
  const [prAttachmentName, setPrAttachmentName] = useState('');
  const [prAttachmentDataUrl, setPrAttachmentDataUrl] = useState('');
  const [viewingPr, setViewingPr] = useState<PurchaseRequest | null>(null);
  const [printingPr, setPrintingPr] = useState<PurchaseRequest | null>(null);
  const [reviewingPr, setReviewingPr] = useState<PurchaseRequest | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'ACCEPTED' | 'REJECTED'>('ACCEPTED');
  const [acceptedDeliveryDate, setAcceptedDeliveryDate] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewItemChoices, setReviewItemChoices] = useState<PrReviewItemChoice[]>([]);

  // Form states
  const [productId, setProductId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [fromBranchId, setFromBranchId] = useState('');
  const [toBranchId, setToBranchId] = useState('');
  const [quantity, setQuantity] = useState('10');
  const [unitCost, setUnitCost] = useState('');
  const [receiveType, setReceiveType] = useState('GRN_RECEIVE');
  const [outType, setOutType] = useState('INTERNAL_CONSUMPTION');
  const [reference, setReference] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [reason, setReason] = useState('');

  const products = data?.products || [];
  const categories = data?.categories || [];
  const allBranches = data?.branches || [];
  const batches = data?.batches || [];
  const movements = data?.movements || [];
  const transfers = data?.transfers || [];
  const purchases = data?.purchases || [];
  const purchaseRequests = data?.purchaseRequests || [];
  const requisitions = data?.requisitions || [];
  const allocations = data?.allocations || [];
  const company = data?.config?.company;
  const currency = company?.currency || 'ETB';
  const nearExpiryDays = data?.config?.notifications?.nearExpiryDays || 14;

  const rawMaterialCategories = useMemo(() => {
    const rawCats = categories.filter((c) => !c.deletedAt && c.categoryType === 'RAW_MATERIAL');
    return rawCats.length > 0 ? rawCats : categories.filter((c) => !c.deletedAt);
  }, [categories]);

  const getCategoryName = useCallback(
    (categoryId?: string) =>
      categories.find((c) => c.id === categoryId)?.name || 'Uncategorized',
    [categories]
  );

  // Inventory tracks Raw Materials only; recipe-created / finished products belong in Products
  const rawMaterials = useMemo(
    () => products.filter((p) => !p.isFinishedGood && !p.deletedAt),
    [products]
  );

  const rawMaterialById = useMemo(
    () => new Map(rawMaterials.map((p) => [p.id, p])),
    [rawMaterials]
  );

  const displayedBranchColumns = useMemo(() => {
    if (branchFilter === 'ALL') return allowedBranches;
    return allowedBranches.filter((b) => b.id === branchFilter);
  }, [allowedBranches, branchFilter]);

  const defaultBranchId =
    (branchFilter !== 'ALL' ? branchFilter : '') ||
    allowedBranches.find((b) => b.id === user?.branchId)?.id ||
    allowedBranches[0]?.id ||
    user?.branchId ||
    '';

  const openReceive = useCallback(() => {
    setProductId(rawMaterials[0]?.id || '');
    setBranchId(defaultBranchId);
    setQuantity('10');
    setUnitCost(String(rawMaterials[0]?.costPrice || ''));
    setReceiveType('GRN_RECEIVE');
    setReference(`GRN-${Date.now().toString().slice(-5)}`);
    setBatchNumber(`BCH-${Date.now().toString().slice(-5)}`);
    setExpiryDate('');
    setReason('');
    setReceiveOpen(true);
  }, [rawMaterials, defaultBranchId]);

  const openOut = useCallback(() => {
    const stocked = rawMaterials.filter((p) =>
      defaultBranchId ? (p.branchStocks?.[defaultBranchId] ?? 0) > 0 : p.currentQty > 0
    );
    const firstId = stocked[0]?.id || rawMaterials[0]?.id || '';
    setProductId(stocked[0]?.id || '');
    setBranchId(defaultBranchId);
    setQuantity('1');
    setOutType('INTERNAL_CONSUMPTION');
    setReference(`OUT-${Date.now().toString().slice(-5)}`);
    setReason('');
    setOutItems([
      {
        key: `out-line-${Date.now()}-0`,
        productId: stocked[0]?.id || firstId,
        quantity: '1',
      },
    ]);
    setOutOpen(true);
  }, [rawMaterials, defaultBranchId]);

  const openTransfer = useCallback(() => {
    const stocked = rawMaterials.filter((p) =>
      defaultBranchId ? (p.branchStocks?.[defaultBranchId] ?? 0) > 0 : p.currentQty > 0
    );
    setProductId(stocked[0]?.id || '');
    setFromBranchId(defaultBranchId);
    setToBranchId(
      allBranches.find((b) => b.id !== defaultBranchId)?.id ||
        allowedBranches[1]?.id ||
        defaultBranchId
    );
    setQuantity('5');
    setReason('');
    setTransferItems([
      {
        key: `trf-line-${Date.now()}-0`,
        productId: stocked[0]?.id || '',
        quantity: '1',
      },
    ]);
    setTransferOpen(true);
  }, [rawMaterials, defaultBranchId, allBranches, allowedBranches]);

  const updateOutLine = useCallback(
    (idx: number, patch: Partial<StockOutDraftLine>) => {
      setOutItems((prev) =>
        prev.map((line, i) => (i === idx ? {...line, ...patch} : line))
      );
    },
    []
  );

  const addOutItem = useCallback(() => {
    const candidates =
      outType === 'ADJUSTMENT'
        ? rawMaterials
        : rawMaterials.filter((p) =>
            branchId ? (p.branchStocks?.[branchId] ?? 0) > 0 : p.currentQty > 0
          );
    setOutItems((prev) => {
      const used = new Set(prev.map((l) => l.productId));
      const nextProd =
        candidates.find((p) => !used.has(p.id)) || candidates[0];
      return [
        {
          key: `out-line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId: nextProd?.id || '',
          quantity: '1',
        },
        ...prev,
      ];
    });
  }, [outType, rawMaterials, branchId]);

  const updateTransferLine = useCallback(
    (idx: number, patch: Partial<TransferDraftLine>) => {
      setTransferItems((prev) =>
        prev.map((line, i) => (i === idx ? {...line, ...patch} : line))
      );
    },
    []
  );

  const addTransferItem = useCallback(() => {
    const candidates = rawMaterials.filter((p) =>
      fromBranchId ? (p.branchStocks?.[fromBranchId] ?? 0) > 0 : p.currentQty > 0
    );
    setTransferItems((prev) => {
      const used = new Set(prev.map((l) => l.productId));
      const nextProd =
        candidates.find((p) => !used.has(p.id)) || candidates[0];
      return [
        {
          key: `trf-line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId: nextProd?.id || '',
          quantity: '1',
        },
        ...prev,
      ];
    });
  }, [rawMaterials, fromBranchId]);

  const buildBlankPrLine = useCallback(
    (
      resolvedBranch: string,
      preferredProd?: (typeof products)[number],
      forceMode?: 'EXISTING' | 'NEW'
    ): PrDraftLine => {
      const defaultCatId = rawMaterialCategories[0]?.id || 'cat-raw';
      const chosenProd = preferredProd || rawMaterials[0];
      const useExisting =
        forceMode === 'NEW' ? false : forceMode === 'EXISTING' ? Boolean(chosenProd) : Boolean(chosenProd);
      if (useExisting && chosenProd) {
        const currentInBranch = chosenProd.branchStocks?.[resolvedBranch] ?? 0;
        const suggested = Math.max(
          10,
          Math.ceil((chosenProd.reorderLevel || 10) * 2 - currentInBranch)
        );
        return {
          mode: 'EXISTING',
          productId: chosenProd.id,
          materialName: chosenProd.name,
          categoryId: chosenProd.categoryId,
          unit: chosenProd.unit || 'KG',
          sku: chosenProd.sku || '',
          requestedQty: String(suggested),
          estimatedUnitPrice: '',
        };
      }
      return {
        mode: 'NEW',
        productId: '',
        materialName: '',
        categoryId: defaultCatId,
        unit: 'KG',
        sku: '',
        requestedQty: '10',
        estimatedUnitPrice: '',
      };
    },
    [rawMaterials, rawMaterialCategories]
  );

  const openCreatePurchaseRequest = useCallback(
    (targetProdId?: string, targetBranchId?: string) => {
      const resolvedBranch =
        (targetBranchId && allowedBranches.some((b) => b.id === targetBranchId)
          ? targetBranchId
          : '') || defaultBranchId;
      const resolvedProd =
        rawMaterials.find((p) => p.id === targetProdId) ||
        products.find((p) => p.id === targetProdId && !p.deletedAt) ||
        rawMaterials[0];
      setPrBranchId(resolvedBranch);
      setPrItems([buildBlankPrLine(resolvedBranch, resolvedProd)]);
      setPrDeliveryEndDate('');
      setPrNotes('');
      setPrAttachmentName('');
      setPrAttachmentDataUrl('');
      setPrModalOpen(true);
    },
    [allowedBranches, defaultBranchId, rawMaterials, products, buildBlankPrLine]
  );

  const openReviewPurchaseRequest = useCallback(
    (pr: PurchaseRequest, decision: 'ACCEPTED' | 'REJECTED') => {
      const sourceItems: PurchaseRequestItem[] =
        Array.isArray(pr.items) && pr.items.length > 0
          ? pr.items
          : [
              {
                id: `${pr.id}-item-0`,
                isNewMaterial: !pr.productId,
                productId: pr.productId,
                materialName: pr.materialName,
                sku: pr.sku,
                categoryId: pr.categoryId,
                unit: pr.unit,
                requestedQty: pr.requestedQty,
                estimatedUnitPrice: pr.estimatedUnitPrice,
              },
            ];
      setReviewingPr(pr);
      setReviewDecision(decision);
      setAcceptedDeliveryDate(decision === 'ACCEPTED' ? pr.deliveryEndDate || '' : '');
      setReviewNotes('');
      setReviewItemChoices(
        sourceItems.map((it) => ({
          id: it.id,
          materialName: it.materialName,
          unit: it.unit,
          isNewMaterial: it.isNewMaterial || !it.productId,
          requestedQty: it.requestedQty,
          accepted: true,
          acceptedQty: String(it.acceptedQty ?? it.requestedQty),
          estimatedUnitPrice: it.estimatedUnitPrice,
        }))
      );
    },
    []
  );

  const handlePrintSinglePr = useCallback((pr: PurchaseRequest) => {
    flushSync(() => {
      setPrintingPr(pr);
    });
    document.body.setAttribute('data-print-mode', 'single-pr');
    window.print();
    window.setTimeout(() => {
      document.body.removeAttribute('data-print-mode');
      setPrintingPr(null);
    }, 1000);
  }, []);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const reqProd = searchParams.get('requestProductId');
    const reqBranch = searchParams.get('branchId');
    if (tabParam === 'receiveQueue') {
      setTab('receiveQueue');
    } else if (tabParam === 'rawMaterialQueue') {
      setTab('rawMaterialQueue');
    } else if (tabParam === 'purchaseRequests') {
      setTab('purchaseRequests');
    } else if (tabParam === 'transfers') {
      setTab('transfers');
    } else if (tabParam === 'analytics') {
      setTab('analytics');
    } else if (tabParam === 'health') {
      setTab('health');
    } else if (tabParam === 'batches') {
      setTab('batches');
    } else if (tabParam === 'movements') {
      setTab('movements');
    }
    if (reqProd && (can('inventory', 'create') || can('inventory', 'update'))) {
      setTab('purchaseRequests');
      openCreatePurchaseRequest(reqProd, reqBranch || undefined);
      setSearchParams({tab: 'purchaseRequests'}, {replace: true});
      return;
    }
    const action = searchParams.get('action');
    if (!action) return;
    if (action === 'receive' && can('inventory', 'create')) {
      openReceive();
      setSearchParams({}, {replace: true});
    } else if (action === 'transfer' && can('inventory', 'update')) {
      openTransfer();
      setSearchParams({}, {replace: true});
    } else if (action === 'out' && can('inventory', 'update')) {
      openOut();
      setSearchParams({}, {replace: true});
    }
  }, [
    searchParams,
    setSearchParams,
    can,
    openReceive,
    openTransfer,
    openOut,
    openCreatePurchaseRequest,
  ]);

  const matchesBranchScope = useCallback(
    (bId: string) => {
      if (branchFilter !== 'ALL') return bId === branchFilter;
      return hasAllBranches || effectiveAllowedBranchIds.has(bId);
    },
    [branchFilter, hasAllBranches, effectiveAllowedBranchIds]
  );

  const getScopedProductQty = useCallback(
    (p: (typeof products)[number]) => {
      if (branchFilter !== 'ALL') return p.branchStocks?.[branchFilter] ?? 0;
      if (hasAllBranches) return p.currentQty;
      return allowedBranches.reduce(
        (sum, b) => sum + (p.branchStocks?.[b.id] ?? 0),
        0
      );
    },
    [branchFilter, hasAllBranches, allowedBranches]
  );

  const handleReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload = {
      productId,
      branchId,
      quantity: Number(quantity),
      unitCost: unitCost ? Number(unitCost) : undefined,
      receiveType,
      reference,
      batchNumber,
      expiryDate: expiryDate || null,
      reason,
    };
    try {
      if (!isOnline) {
        queueOfflineAction('STOCK_RECEIVE', payload, (prev) => ({
          ...prev,
          products: prev.products.map((p) =>
            p.id === productId
              ? {
                  ...p,
                  currentQty: Number((p.currentQty + Number(quantity)).toFixed(3)),
                  branchStocks: {
                    ...p.branchStocks,
                    [branchId]: Number(
                      ((p.branchStocks[branchId] ?? 0) + Number(quantity)).toFixed(3)
                    ),
                  },
                }
              : p
          ),
        }));
        toast('Queued Offline', 'GRN receipt saved locally and queued for sync.', 'warning');
        setReceiveOpen(false);
        return;
      }
      await api.post('/inventory/receive', payload);
      toast('Stock Received', `Recorded ${receiveType} (${reference}).`, 'success');
      setReceiveOpen(false);
      await refreshData();
    } catch (err) {
      toast('Receive Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStockOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchId) {
      toast('Branch Required', 'Select a branch for stock out / adjustment.', 'warning');
      return;
    }
    if (outItems.length === 0) {
      toast('Item Required', 'Add at least one raw material line item.', 'warning');
      return;
    }

    const cumulative = new Map<string, number>();
    const parsedItems: Array<{productId: string; quantity: number}> = [];
    for (let idx = 0; idx < outItems.length; idx += 1) {
      const line = outItems[idx];
      const itemLabel = `Item #${outItems.length - idx}`;
      const qtyVal = Number(line.quantity);
      if (!line.productId || !Number.isFinite(qtyVal) || qtyVal <= 0) {
        toast(
          'Invalid Line Item',
          `${itemLabel}: Select a raw material and enter a quantity greater than 0.`,
          'warning'
        );
        return;
      }
      const prod = rawMaterialById.get(line.productId);
      const nextSum = Number(((cumulative.get(line.productId) ?? 0) + qtyVal).toFixed(4));
      const avail = prod?.branchStocks?.[branchId] ?? 0;
      if (outType !== 'ADJUSTMENT' && nextSum > avail + 0.0001) {
        toast(
          'Insufficient Branch Stock',
          `${itemLabel} (${prod?.name || 'Material'}): Requested total (${nextSum}) exceeds available stock (${avail} ${prod?.unit || ''}).`,
          'warning'
        );
        return;
      }
      cumulative.set(line.productId, nextSum);
      parsedItems.push({
        productId: line.productId,
        quantity: Number(qtyVal.toFixed(4)),
      });
    }

    setSaving(true);
    const payload = {
      branchId,
      outType,
      reference,
      reason,
      items: parsedItems,
    };
    try {
      if (!isOnline) {
        const deductByProduct = new Map<string, number>();
        for (const it of parsedItems) {
          deductByProduct.set(
            it.productId,
            Number(((deductByProduct.get(it.productId) ?? 0) + it.quantity).toFixed(4))
          );
        }
        queueOfflineAction('STOCK_OUT', {...payload, movementType: outType}, (prev) => ({
          ...prev,
          products: prev.products.map((p) => {
            const sub = deductByProduct.get(p.id);
            if (!sub) return p;
            return {
              ...p,
              currentQty: Number((p.currentQty - sub).toFixed(4)),
              branchStocks: {
                ...p.branchStocks,
                [branchId]: Number(((p.branchStocks[branchId] ?? 0) - sub).toFixed(4)),
              },
            };
          }),
        }));
        toast(
          'Queued Offline',
          `${parsedItems.length} stock deduction item(s) queued for sync.`,
          'warning'
        );
        setOutOpen(false);
        return;
      }
      await api.post('/inventory/out', payload);
      toast(
        'Stock Issued',
        `Recorded ${parsedItems.length} raw material item(s) (${outType} · ${reference}).`,
        'success'
      );
      setOutOpen(false);
      await refreshData();
    } catch (err) {
      toast('Stock Out Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromBranchId || !toBranchId) {
      toast('Branches Required', 'Select both source and destination branches.', 'warning');
      return;
    }
    if (fromBranchId === toBranchId) {
      toast('Invalid Branch Pair', 'Source and destination branches must be different.', 'warning');
      return;
    }
    if (transferItems.length === 0) {
      toast('Item Required', 'Add at least one raw material line item to transfer.', 'warning');
      return;
    }

    const cumulative = new Map<string, number>();
    const parsedItems: Array<{productId: string; quantity: number}> = [];
    for (let idx = 0; idx < transferItems.length; idx += 1) {
      const line = transferItems[idx];
      const itemLabel = `Item #${transferItems.length - idx}`;
      const qtyVal = Number(line.quantity);
      if (!line.productId || !Number.isFinite(qtyVal) || qtyVal <= 0) {
        toast(
          'Invalid Transfer Item',
          `${itemLabel}: Select a raw material and enter a quantity greater than 0.`,
          'warning'
        );
        return;
      }
      const prod = rawMaterialById.get(line.productId);
      const nextSum = Number(((cumulative.get(line.productId) ?? 0) + qtyVal).toFixed(4));
      const avail = prod?.branchStocks?.[fromBranchId] ?? 0;
      if (nextSum > avail + 0.0001) {
        toast(
          'Insufficient Source Stock',
          `${itemLabel} (${prod?.name || 'Material'}): Requested transfer total (${nextSum}) exceeds available source stock (${avail} ${prod?.unit || ''}).`,
          'warning'
        );
        return;
      }
      cumulative.set(line.productId, nextSum);
      parsedItems.push({
        productId: line.productId,
        quantity: Number(qtyVal.toFixed(4)),
      });
    }

    setSaving(true);
    try {
      await api.post('/inventory/transfer', {
        fromBranchId,
        toBranchId,
        notes: reason,
        items: parsedItems,
      });
      toast(
        'Transfer Completed',
        `Transferred ${parsedItems.length} raw material item(s) between branches.`,
        'success'
      );
      setTransferOpen(false);
      await refreshData();
    } catch (err) {
      toast('Transfer Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  // ==================== STOCK RECEIVE QUEUE ACTIONS ====================
  const handleVerifyPurchase = async (purchase: Purchase) => {
    setSaving(true);
    try {
      await api.put(`/purchases/${purchase.id}/verify`);
      toast(
        'Purchase Verified',
        `${purchase.grnNumber} marked as Verified. Click Confirm Receipt to post items into branch stock.`,
        'success'
      );
      setInspectingPurchase((prev) =>
        prev && prev.id === purchase.id ? {...prev, status: 'VERIFIED'} : prev
      );
      await refreshData();
    } catch (err) {
      toast('Verification Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const openInspectPurchase = useCallback((pur: Purchase) => {
    setInspectingPurchase(pur);
    const st = pur.status || 'RECEIVED';
    setReceiptLineDrafts(
      pur.items.map((item) => {
        const prevRec =
          st === 'RECEIVED' ? item.quantity : Number(item.receivedQuantity ?? 0);
        const remaining = Math.max(0, Number((item.quantity - prevRec).toFixed(4)));
        return {
          checked: remaining > 0,
          receiveQty: String(remaining),
        };
      })
    );
  }, []);

  const handleConfirmReceipt = async (purchase: Purchase, acceptAll = false) => {
    const branchName =
      allBranches.find((b) => b.id === purchase.branchId)?.name || purchase.branchId;
    const st = purchase.status || 'RECEIVED';

    let acceptedItemsPayload:
      | Array<{
          index: number;
          productId?: string;
          materialName?: string;
          accepted: boolean;
          receiveQty: number;
        }>
      | undefined;

    let selectedSummaryLines = purchase.items.length;
    if (!acceptAll && receiptLineDrafts.length === purchase.items.length) {
      const parsed: NonNullable<typeof acceptedItemsPayload> = [];
      for (let idx = 0; idx < purchase.items.length; idx++) {
        const item = purchase.items[idx];
        const prevRec =
          st === 'RECEIVED' ? item.quantity : Number(item.receivedQuantity ?? 0);
        const remaining = Math.max(0, Number((item.quantity - prevRec).toFixed(4)));
        const draft = receiptLineDrafts[idx];
        if (remaining <= 0 || !draft?.checked) {
          parsed.push({
            index: idx,
            productId: item.productId,
            materialName: item.materialName,
            accepted: false,
            receiveQty: 0,
          });
          continue;
        }
        const qtyVal = Number(draft.receiveQty);
        if (!Number.isFinite(qtyVal) || qtyVal <= 0) {
          toast(
            'Invalid Quantity',
            `Enter a positive quantity to receive for "${item.materialName || item.productId || 'material'}".`,
            'warning'
          );
          return;
        }
        if (qtyVal > remaining + 0.0001) {
          toast(
            'Quantity Exceeds Remaining',
            `Accepted quantity (${qtyVal}) exceeds remaining ${remaining} for "${item.materialName || item.productId || 'material'}".`,
            'warning'
          );
          return;
        }
        parsed.push({
          index: idx,
          productId: item.productId,
          materialName: item.materialName,
          accepted: true,
          receiveQty: Number(qtyVal.toFixed(4)),
        });
      }
      const chosenLines = parsed.filter((p) => p.accepted && p.receiveQty > 0);
      if (chosenLines.length === 0) {
        toast(
          'Select At Least One Material',
          'Check at least one material line with a positive quantity to post into stock.',
          'warning'
        );
        return;
      }
      acceptedItemsPayload = parsed;
      selectedSummaryLines = chosenLines.length;
    }

    const ok = await confirm({
      title: `${acceptAll ? 'Accept All Stock Receipt' : 'Confirm Selected Stock Receipt'} — ${purchase.grnNumber}`,
      message: `Confirm physical delivery of ${selectedSummaryLines} selected line item(s) from "${purchase.supplierName}" into ${branchName}? Stock balances and batches will update immediately.`,
      confirmLabel: acceptAll ? 'Accept All & Post Stock' : 'Post Selected Stock',
      variant: 'primary',
    });
    if (!ok) return;
    setSaving(true);
    try {
      const res = await api.put<Purchase>(`/purchases/${purchase.id}/confirm-receipt`, {
        acceptedItems: acceptedItemsPayload,
      });
      toast(
        res.data.status === 'PARTIALLY_RECEIVED'
          ? 'Partial Stock Receipt Posted'
          : 'Stock Received & Posted',
        res.data.status === 'PARTIALLY_RECEIVED'
          ? `${purchase.grnNumber} partially received. Remaining unreceived quantities stay in the Stock Receive Queue.`
          : `${purchase.grnNumber} fully received. Branch inventory stock and batches updated.`,
        'success'
      );
      setInspectingPurchase(null);
      await refreshData();
    } catch (err) {
      toast('Confirm Receipt Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRejectPurchaseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectingPurchase) return;
    if (!rejectionReason.trim()) {
      toast('Rejection Reason Required', 'Please specify why this purchase receipt was rejected.', 'warning');
      return;
    }
    setSaving(true);
    try {
      await api.put(`/purchases/${rejectingPurchase.id}/reject`, {
        rejectionReason: rejectionReason.trim(),
      });
      toast(
        'Receipt Rejected',
        `${rejectingPurchase.grnNumber} rejected. Inventory stock remains unchanged.`,
        'info'
      );
      setRejectingPurchase(null);
      setRejectionReason('');
      setInspectingPurchase(null);
      await refreshData();
    } catch (err) {
      toast('Rejection Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  // ==================== PURCHASE REQUEST ACTIONS ====================
  const updatePrLine = (idx: number, patch: Partial<PrDraftLine>) => {
    setPrItems((prev) => prev.map((row, i) => (i === idx ? {...row, ...patch} : row)));
  };

  const handlePrAttachmentChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!isValidAttachmentFile(file)) {
      toast(
        'Unsupported File Type',
        'Allowed documents: PDF, Word (.doc/.docx), Excel (.xls/.xlsx), CSV, TXT, PNG, JPG, GIF, WEBP.',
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
    setPrAttachmentName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPrAttachmentDataUrl(normalizeAttachmentDataUrl(file, reader.result));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCreatePurchaseRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prBranchId || prItems.length === 0) {
      toast('Validation Error', 'Target branch and at least one requested material are required.', 'warning');
      return;
    }
    for (let i = 0; i < prItems.length; i += 1) {
      const line = prItems[i];
      if (line.mode === 'EXISTING' && !line.productId) {
        toast('Validation Error', `Line #${i + 1}: Please select an existing raw material.`, 'warning');
        return;
      }
      if (line.mode === 'NEW') {
        if (!line.materialName.trim()) {
          toast('Validation Error', `Line #${i + 1}: Enter the new raw material name.`, 'warning');
          return;
        }
        if (!line.categoryId) {
          toast('Validation Error', `Line #${i + 1}: Select a category for "${line.materialName}".`, 'warning');
          return;
        }
      }
      if (!line.requestedQty || Number(line.requestedQty) <= 0) {
        toast('Validation Error', `Line #${i + 1}: Requested quantity must be greater than 0.`, 'warning');
        return;
      }
    }

    setSaving(true);
    try {
      const res = await api.post<PurchaseRequest>('/purchase-requests', {
        branchId: prBranchId,
        items: prItems.map((line) => ({
          isNewMaterial: line.mode === 'NEW',
          productId: line.mode === 'EXISTING' ? line.productId : undefined,
          materialName: line.mode === 'NEW' ? line.materialName.trim() : undefined,
          categoryId: line.mode === 'NEW' ? line.categoryId : undefined,
          unit: line.unit,
          sku: line.mode === 'NEW' && line.sku.trim() ? line.sku.trim().toUpperCase() : undefined,
          requestedQty: Number(line.requestedQty),
          estimatedUnitPrice: line.estimatedUnitPrice.trim()
            ? Number(line.estimatedUnitPrice)
            : undefined,
        })),
        deliveryEndDate: prDeliveryEndDate.trim() || undefined,
        notes: prNotes.trim(),
        attachmentName: prAttachmentName || undefined,
        attachmentDataUrl: prAttachmentDataUrl || undefined,
      });
      toast(
        'Purchase Request Created',
        `${res.data.requestCode} submitted with ${res.data.items?.length || 1} material line(s).`,
        'success'
      );
      setPrModalOpen(false);
      await refreshData();
    } catch (err) {
      toast('Purchase Request Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReviewPurchaseRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingPr) return;
    if (reviewDecision === 'ACCEPTED') {
      const selected = reviewItemChoices.filter((c) => c.accepted);
      if (selected.length === 0) {
        toast(
          'Select At Least One Material',
          'Check at least one requested material and enter an accepted quantity.',
          'warning'
        );
        return;
      }
      const badQty = selected.find((c) => !c.acceptedQty || Number(c.acceptedQty) <= 0);
      if (badQty) {
        toast(
          'Invalid Accepted Quantity',
          `Enter a positive accepted quantity for "${badQty.materialName}".`,
          'warning'
        );
        return;
      }
    }

    setSaving(true);
    try {
      const res = await api.put<PurchaseRequest>(
        `/purchase-requests/${reviewingPr.id}/review`,
        {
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
        }
      );
      toast(
        reviewDecision === 'ACCEPTED'
          ? 'Purchase Request Accepted'
          : 'Purchase Request Rejected',
        `${res.data.requestCode} marked as ${res.data.status}.`,
        reviewDecision === 'ACCEPTED' ? 'success' : 'info'
      );
      setReviewingPr(null);
      if (viewingPr?.id === res.data.id) {
        setViewingPr(res.data);
      }
      await refreshData();
    } catch (err) {
      toast('Review Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  // ==================== RAW MATERIAL QUEUE (SALES REQUISITIONS) ====================
  const openRmReviewModal = (req: StockRequisition, decision: 'APPROVED' | 'REJECTED') => {
    setReviewingRmReq(req);
    setRmReviewDecision(decision);
    setRmReviewQty(String(req.requestedQty));
    setRmReviewNotes('');
  };

  const handleRmReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingRmReq) return;
    setSaving(true);
    try {
      await api.put(`/requisitions/${reviewingRmReq.id}/review`, {
        decision: rmReviewDecision,
        approvedQty: rmReviewDecision === 'APPROVED' ? Number(rmReviewQty) : undefined,
        reviewNotes: rmReviewNotes.trim() || undefined,
      });
      toast(
        rmReviewDecision === 'APPROVED' ? 'Approved & Issued' : 'Request Rejected',
        rmReviewDecision === 'APPROVED'
          ? `${rmReviewQty} ${reviewingRmReq.unit} deducted from branch stock and issued to ${reviewingRmReq.requestedByName}.`
          : `Request ${reviewingRmReq.requestCode} rejected.`,
        rmReviewDecision === 'APPROVED' ? 'success' : 'info'
      );
      setReviewingRmReq(null);
      await refreshData();
    } catch (err) {
      toast('Review Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const openRmReverseModal = (req: StockRequisition) => {
    setReversingRmReq(req);
    setRmReverseReason('');
  };

  const handleRmReverseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversingRmReq) return;
    setSaving(true);
    try {
      const res = await api.post<{returnedToStockQty: number}>(
        `/requisitions/${reversingRmReq.id}/reverse`,
        {reason: rmReverseReason}
      );
      toast(
        'Approved Request Reversed',
        `Reversed ${reversingRmReq.requestCode} and returned ${res.data.returnedToStockQty} ${reversingRmReq.unit} back to branch warehouse stock.`,
        'success'
      );
      setReversingRmReq(null);
      await refreshData();
    } catch (err) {
      toast('Reverse Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const openRmEditApprovedModal = (req: StockRequisition) => {
    setEditingApprovedRmReq(req);
    setEditApprovedRmProductId(req.productId);
    setEditApprovedRmBranchId(req.branchId);
    setEditApprovedRmQty(String(req.approvedQty ?? req.requestedQty));
    setEditApprovedRmNotes(req.reviewNotes || '');
  };

  const handleRmEditApprovedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingApprovedRmReq) return;
    setSaving(true);
    try {
      await api.put(`/requisitions/${editingApprovedRmReq.id}/approved-edit`, {
        productId: editApprovedRmProductId,
        branchId: editApprovedRmBranchId,
        approvedQty: Number(editApprovedRmQty),
        reviewNotes: editApprovedRmNotes,
      });
      toast(
        'Approved Request Updated',
        `Updated ${editingApprovedRmReq.requestCode} and reconciled branch & salesperson stock balances.`,
        'success'
      );
      setEditingApprovedRmReq(null);
      await refreshData();
    } catch (err) {
      toast('Update Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  // ==================== SCOPED & FILTERED DATASETS ====================
  const q = search.trim().toLowerCase();

  const productExistsInScope = useCallback(
    (p: (typeof products)[number]) => {
      if (branchFilter !== 'ALL') return hasProductInBranch(p, branchFilter);
      if (hasAllBranches) return true;
      return allowedBranches.some((b) => hasProductInBranch(p, b.id));
    },
    [branchFilter, hasAllBranches, allowedBranches]
  );

  const scopedRawMaterials = useMemo(
    () => rawMaterials.filter(productExistsInScope),
    [rawMaterials, productExistsInScope]
  );

  const stockOutProducts = useMemo(
    () =>
      outType === 'ADJUSTMENT'
        ? rawMaterials
        : rawMaterials.filter((p) =>
            branchId ? (p.branchStocks?.[branchId] ?? 0) > 0 : p.currentQty > 0
          ),
    [rawMaterials, branchId, outType]
  );

  const transferSourceProducts = useMemo(
    () =>
      rawMaterials.filter((p) =>
        fromBranchId ? (p.branchStocks?.[fromBranchId] ?? 0) > 0 : p.currentQty > 0
      ),
    [rawMaterials, fromBranchId]
  );

  const filteredCurrentProducts = useMemo(() => {
    return scopedRawMaterials.filter((p) => {
      if (!q) return true;
      const catName = getCategoryName(p.categoryId).toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        catName.includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      );
    });
  }, [scopedRawMaterials, q, getCategoryName]);

  const branchScopedPurchases = useMemo(
    () => purchases.filter((p) => !p.deletedAt && matchesBranchScope(p.branchId)),
    [purchases, matchesBranchScope]
  );

  const queueCounters = useMemo(
    () => ({
      pending: branchScopedPurchases.filter(
        (p) => (p.status || 'RECEIVED') === 'PENDING_VERIFICATION'
      ).length,
      verified: branchScopedPurchases.filter(
        (p) => p.status === 'VERIFIED' || p.status === 'PARTIALLY_RECEIVED'
      ).length,
      received: branchScopedPurchases.filter((p) => (p.status || 'RECEIVED') === 'RECEIVED')
        .length,
      rejected: branchScopedPurchases.filter((p) => p.status === 'REJECTED').length,
    }),
    [branchScopedPurchases]
  );

  const filteredQueuePurchases = useMemo(() => {
    return branchScopedPurchases.filter((p) => {
      const status = p.status || 'RECEIVED';
      if (status === 'DRAFT') return false;
      if (queueFilter === 'QUEUE') {
        if (
          status !== 'PENDING_VERIFICATION' &&
          status !== 'VERIFIED' &&
          status !== 'PARTIALLY_RECEIVED' &&
          status !== 'REJECTED'
        ) {
          return false;
        }
      } else if (queueFilter !== 'ALL' && status !== queueFilter) {
        return false;
      }
      if (!q) return true;
      const itemMatch = p.items.some((it) => {
        const prod = products.find((x) => x.id === it.productId);
        return (
          (it.materialName || '').toLowerCase().includes(q) ||
          (it.categoryName || '').toLowerCase().includes(q) ||
          (it.sku || '').toLowerCase().includes(q) ||
          (it.barcode || '').toLowerCase().includes(q) ||
          (prod &&
            (prod.name.toLowerCase().includes(q) ||
              prod.sku.toLowerCase().includes(q) ||
              prod.barcode.toLowerCase().includes(q)))
        );
      });
      return (
        p.grnNumber.toLowerCase().includes(q) ||
        p.supplierName.toLowerCase().includes(q) ||
        p.createdBy.toLowerCase().includes(q) ||
        itemMatch
      );
    });
  }, [branchScopedPurchases, queueFilter, q, products]);

  const branchScopedRequisitions = useMemo(
    () => requisitions.filter((r) => !r.deletedAt && matchesBranchScope(r.branchId)),
    [requisitions, matchesBranchScope]
  );

  const rmQueueCounters = useMemo(
    () => ({
      pending: branchScopedRequisitions.filter((r) => r.status === 'PENDING').length,
      approved: branchScopedRequisitions.filter((r) => r.status === 'APPROVED').length,
      rejected: branchScopedRequisitions.filter((r) => r.status === 'REJECTED').length,
      reversed: branchScopedRequisitions.filter((r) => r.status === 'REVERSED').length,
    }),
    [branchScopedRequisitions]
  );

  const filteredRmQueue = useMemo(() => {
    return branchScopedRequisitions.filter((r) => {
      if (rmQueueFilter !== 'ALL' && r.status !== rmQueueFilter) return false;
      if (!q) return true;
      const prod = products.find((p) => p.id === r.productId);
      const br = allBranches.find((b) => b.id === r.branchId);
      const cat = getCategoryName(prod?.categoryId).toLowerCase();
      return (
        r.requestCode.toLowerCase().includes(q) ||
        r.requestedByName.toLowerCase().includes(q) ||
        (r.reviewedByName || '').toLowerCase().includes(q) ||
        (r.notes || '').toLowerCase().includes(q) ||
        (prod?.name || r.productId).toLowerCase().includes(q) ||
        (prod?.sku || '').toLowerCase().includes(q) ||
        (prod?.barcode || '').toLowerCase().includes(q) ||
        (br?.name || '').toLowerCase().includes(q) ||
        cat.includes(q)
      );
    });
  }, [branchScopedRequisitions, rmQueueFilter, q, products, allBranches, getCategoryName]);

  const filteredBatches = useMemo(() => {
    return batches.filter((b) => {
      const prod = rawMaterialById.get(b.productId);
      if (!prod) return false;
      if (!matchesBranchScope(b.branchId)) return false;
      if (!q) return true;
      const catName = getCategoryName(prod.categoryId).toLowerCase();
      return (
        b.batchNumber.toLowerCase().includes(q) ||
        prod.name.toLowerCase().includes(q) ||
        catName.includes(q) ||
        prod.sku.toLowerCase().includes(q) ||
        prod.barcode.toLowerCase().includes(q)
      );
    });
  }, [batches, matchesBranchScope, q, rawMaterialById, getCategoryName]);

  const filteredMovements = useMemo(() => {
    return movements.filter((m) => {
      const prod = rawMaterialById.get(m.productId);
      if (!prod) return false;
      if (!matchesBranchScope(m.branchId)) return false;
      if (!q) return true;
      const catName = getCategoryName(prod.categoryId).toLowerCase();
      return (
        m.type.toLowerCase().includes(q) ||
        m.reference.toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q) ||
        prod.name.toLowerCase().includes(q) ||
        catName.includes(q) ||
        prod.sku.toLowerCase().includes(q) ||
        prod.barcode.toLowerCase().includes(q)
      );
    });
  }, [movements, matchesBranchScope, q, rawMaterialById, getCategoryName]);

  const filteredTransfers = useMemo(() => {
    return transfers.filter((t) => {
      const prod = rawMaterialById.get(t.productId);
      if (!prod) return false;
      if (branchFilter !== 'ALL') {
        if (t.fromBranchId !== branchFilter && t.toBranchId !== branchFilter) return false;
      } else if (!hasAllBranches) {
        if (
          !effectiveAllowedBranchIds.has(t.fromBranchId) &&
          !effectiveAllowedBranchIds.has(t.toBranchId)
        ) {
          return false;
        }
      }
      if (!q) return true;
      const catName = getCategoryName(prod.categoryId).toLowerCase();
      return (
        t.transferCode.toLowerCase().includes(q) ||
        prod.name.toLowerCase().includes(q) ||
        catName.includes(q) ||
        prod.sku.toLowerCase().includes(q) ||
        prod.barcode.toLowerCase().includes(q) ||
        (t.notes || '').toLowerCase().includes(q)
      );
    });
  }, [
    transfers,
    branchFilter,
    hasAllBranches,
    effectiveAllowedBranchIds,
    q,
    rawMaterialById,
    getCategoryName,
  ]);

  // Scoped Raw Material Inventory Health Analytics
  const healthLists = useMemo(() => {
    const scopedMovements = movements.filter(
      (m) => matchesBranchScope(m.branchId) && rawMaterialById.has(m.productId)
    );
    const scopedBatches = batches.filter(
      (b) => matchesBranchScope(b.branchId) && rawMaterialById.has(b.productId)
    );

    const consumedCounts = new Map<string, number>();
    for (const m of scopedMovements) {
      if (m.quantity < 0 && m.type !== 'TRANSFER_OUT') {
        consumedCounts.set(
          m.productId,
          Number(((consumedCounts.get(m.productId) || 0) + Math.abs(m.quantity)).toFixed(2))
        );
      }
    }
    const low = scopedRawMaterials.filter((p) => getScopedProductQty(p) <= p.reorderLevel);
    const dead = scopedRawMaterials.filter(
      (p) =>
        getScopedProductQty(p) > 0 &&
        !scopedMovements.some((m) => m.productId === p.id && m.quantity < 0)
    );
    const fast = [...scopedRawMaterials]
      .filter((p) => (consumedCounts.get(p.id) || 0) > 0)
      .sort((a, b) => (consumedCounts.get(b.id) || 0) - (consumedCounts.get(a.id) || 0));
    const slow = scopedRawMaterials.filter(
      (p) => (consumedCounts.get(p.id) || 0) <= 5 && getScopedProductQty(p) > 0
    );
    const expired = scopedBatches.filter(
      (b) =>
        b.expiryDate &&
        new Date(b.expiryDate).getTime() <= Date.now() + nearExpiryDays * 86400000
    );
    const actuallyExpired = scopedBatches.filter(
      (b) => b.expiryDate && new Date(b.expiryDate).getTime() <= Date.now()
    );
    return {low, dead, fast, slow, expired, actuallyExpired, consumedCounts};
  }, [
    scopedRawMaterials,
    rawMaterialById,
    movements,
    batches,
    nearExpiryDays,
    matchesBranchScope,
    getScopedProductQty,
  ]);

  const activeHealthProducts = useMemo(() => {
    if (healthTab === 'expired') return [];
    const base = healthLists[healthTab];
    if (!q) return base;
    return base.filter((p) => {
      const catName = getCategoryName(p.categoryId).toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        catName.includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      );
    });
  }, [healthLists, healthTab, q, getCategoryName]);

  const activeHealthExpired = useMemo(() => {
    if (healthTab !== 'expired') return [];
    if (!q) return healthLists.expired;
    return healthLists.expired.filter((b) => {
      const p = rawMaterialById.get(b.productId);
      const catName = p ? getCategoryName(p.categoryId).toLowerCase() : '';
      return (
        b.batchNumber.toLowerCase().includes(q) ||
        (p?.name || '').toLowerCase().includes(q) ||
        catName.includes(q) ||
        (p?.sku || '').toLowerCase().includes(q) ||
        (p?.barcode || '').toLowerCase().includes(q)
      );
    });
  }, [healthLists.expired, healthTab, q, rawMaterialById, getCategoryName]);

  const branchScopedPurchaseRequests = useMemo(
    () =>
      purchaseRequests.filter(
        (r) => !r.deletedAt && matchesBranchScope(r.branchId)
      ),
    [purchaseRequests, matchesBranchScope]
  );

  const prCounters = useMemo(
    () => ({
      pending: branchScopedPurchaseRequests.filter((r) => r.status === 'PENDING').length,
      accepted: branchScopedPurchaseRequests.filter((r) => r.status === 'ACCEPTED').length,
      purchased: branchScopedPurchaseRequests.filter((r) => r.status === 'PURCHASED').length,
      rejected: branchScopedPurchaseRequests.filter((r) => r.status === 'REJECTED').length,
    }),
    [branchScopedPurchaseRequests]
  );

  const filteredPurchaseRequests = useMemo(() => {
    return branchScopedPurchaseRequests.filter((r) => {
      if (prStatusFilter !== 'ALL' && r.status !== prStatusFilter) return false;
      if (!q) return true;
      const lineMatch = (r.items || []).some(
        (it) =>
          it.materialName.toLowerCase().includes(q) ||
          (it.sku || '').toLowerCase().includes(q) ||
          (it.categoryName || getCategoryName(it.categoryId)).toLowerCase().includes(q)
      );
      return (
        r.requestCode.toLowerCase().includes(q) ||
        r.materialName.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.requestedByName.toLowerCase().includes(q) ||
        (r.reviewedByName || '').toLowerCase().includes(q) ||
        (r.linkedGrnNumber || '').toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q) ||
        lineMatch
      );
    });
  }, [branchScopedPurchaseRequests, prStatusFilter, q, getCategoryName]);

  const currentSort = useSortableData(filteredCurrentProducts, {
    name: (p) => p.name,
    category: (p) => getCategoryName(p.categoryId),
    sku: (p) => p.sku,
    qty: (p) => getScopedProductQty(p),
    valuation: (p) => getScopedProductQty(p) * p.costPrice,
    status: (p) => {
      const qVal = getScopedProductQty(p);
      return qVal <= 0 ? 0 : qVal <= p.reorderLevel ? 1 : 2;
    },
  });

  const prSort = useSortableData(
    filteredPurchaseRequests,
    {
      code: (r) => r.requestCode,
      created: (r) => r.createdAt,
      branch: (r) => allBranches.find((b) => b.id === r.branchId)?.name || r.branchId,
      qty: (r) => r.requestedQty,
      status: (r) => r.status,
    },
    {key: 'created', dir: 'desc'}
  );

  const queueSort = useSortableData(
    filteredQueuePurchases,
    {
      grn: (p) => p.grnNumber,
      branch: (p) => allBranches.find((b) => b.id === p.branchId)?.name || p.branchId,
      supplier: (p) => p.supplierName,
      date: (p) => p.purchaseDate || p.createdAt,
      status: (p) => p.status || 'RECEIVED',
    },
    {key: 'date', dir: 'desc'}
  );

  const rmQueueSort = useSortableData(
    filteredRmQueue,
    {
      code: (r) => r.requestCode,
      created: (r) => r.createdAt,
      material: (r) => products.find((p) => p.id === r.productId)?.name || r.productId,
      branch: (r) => allBranches.find((b) => b.id === r.branchId)?.name || r.branchId,
      requestedBy: (r) => r.requestedByName,
      qty: (r) => r.requestedQty,
      status: (r) => r.status,
    },
    {key: 'created', dir: 'desc'}
  );

  const batchesSort = useSortableData(
    filteredBatches,
    {
      batch: (b) => b.batchNumber,
      material: (b) => rawMaterialById.get(b.productId)?.name || b.productId,
      category: (b) => getCategoryName(rawMaterialById.get(b.productId)?.categoryId),
      branch: (b) => allBranches.find((x) => x.id === b.branchId)?.name || b.branchId,
      qty: (b) => b.quantity,
      received: (b) => b.receivedAt,
      expiry: (b) => b.expiryDate || '9999-12-31',
    },
    {key: 'expiry', dir: 'asc'}
  );

  const movementsSort = useSortableData(
    filteredMovements,
    {
      date: (m) => m.createdAt,
      type: (m) => m.type,
      material: (m) => rawMaterialById.get(m.productId)?.name || m.productId,
      category: (m) => getCategoryName(rawMaterialById.get(m.productId)?.categoryId),
      branch: (m) => allBranches.find((b) => b.id === m.branchId)?.code || m.branchId,
      delta: (m) => m.quantity,
      balance: (m) => m.balanceAfter,
      actor: (m) => m.actorName,
    },
    {key: 'date', dir: 'desc'}
  );

  const transfersSort = useSortableData(
    filteredTransfers,
    {
      code: (t) => t.transferCode,
      material: (t) => rawMaterialById.get(t.productId)?.name || t.productId,
      from: (t) => allBranches.find((b) => b.id === t.fromBranchId)?.name || t.fromBranchId,
      to: (t) => allBranches.find((b) => b.id === t.toBranchId)?.name || t.toBranchId,
      qty: (t) => t.quantity,
      date: (t) => t.createdAt,
    },
    {key: 'date', dir: 'desc'}
  );

  const healthProdSort = useSortableData(activeHealthProducts, {
    name: (p) => p.name,
    category: (p) => getCategoryName(p.categoryId),
    sku: (p) => p.sku,
    qty: (p) => getScopedProductQty(p),
    reorder: (p) => p.reorderLevel,
    used: (p) => healthLists.consumedCounts.get(p.id) || 0,
  });

  const healthExpSort = useSortableData(activeHealthExpired, {
    batch: (b) => b.batchNumber,
    material: (b) => rawMaterialById.get(b.productId)?.name || b.productId,
    branch: (b) => allBranches.find((x) => x.id === b.branchId)?.name || b.branchId,
    qty: (b) => b.quantity,
    expiry: (b) => b.expiryDate || '',
  });

  // Pagination hooks per tab
  const currentPagination = useTablePagination(currentSort.sortedItems);
  const prPagination = useTablePagination(prSort.sortedItems);
  const queuePagination = useTablePagination(queueSort.sortedItems);
  const rmQueuePagination = useTablePagination(rmQueueSort.sortedItems);
  const batchesPagination = useTablePagination(batchesSort.sortedItems);
  const movementsPagination = useTablePagination(movementsSort.sortedItems);
  const transfersPagination = useTablePagination(transfersSort.sortedItems);
  const healthProductPagination = useTablePagination(healthProdSort.sortedItems);
  const healthExpiredPagination = useTablePagination(healthExpSort.sortedItems);

  const totalCostVal = scopedRawMaterials.reduce(
    (s, p) => s + getScopedProductQty(p) * p.costPrice,
    0
  );
  const totalAvailableUnits = scopedRawMaterials.reduce(
    (s, p) => s + getScopedProductQty(p),
    0
  );

  const exportRows = currentSort.sortedItems.map((p) => {
    const qty = getScopedProductQty(p);
    return {
      sku: p.sku,
      name: p.name,
      category: getCategoryName(p.categoryId),
      unit: p.unit,
      qty,
      costPrice: p.costPrice,
      valuation: Number((qty * p.costPrice).toFixed(2)),
      reorderLevel: p.reorderLevel,
    };
  });

  const canVerifyOrConfirm = can('inventory', 'update');
  const canApproveRmQueue = can('inventory', 'update') || can('requisitions', 'update');
  const canManageApprovedRm =
    user?.roleId === 'role-super-admin' ||
    (user?.roleName || '').trim().toLowerCase() === 'super admin' ||
    canSpecial('manageApprovedRequisitions');
  const canCreatePurchaseRequest = can('inventory', 'create') || can('inventory', 'update');
  const canReviewPurchaseRequest = can('purchases', 'update') || can('purchases', 'create');

  return (
    <div className="space-y-5">
      <ErpPageHeader
        title="Inventory & Warehouse Control"
        subtitle={`Scoped Raw Materials Valuation: ${Math.round(totalCostVal).toLocaleString()} ${currency} across ${scopedRawMaterials.length} SKU(s)`}
        badge={
          branchFilter === 'ALL'
            ? 'All Allowed Branches'
            : allBranches.find((b) => b.id === branchFilter)?.code
        }
        actions={
          <>
            <ExportToolbar
              filename="guansa-raw-materials-inventory"
              title="Raw Materials Inventory Valuation Report"
              columns={[
                {header: 'SKU', key: 'sku'},
                {header: 'Raw Material', key: 'name'},
                {header: 'Category', key: 'category'},
                {header: 'Unit', key: 'unit'},
                {header: 'Quantity', key: 'qty'},
                {header: 'Unit Cost', key: 'costPrice'},
                {header: 'Valuation', key: 'valuation'},
              ]}
              rows={exportRows}
            />
            {can('inventory', 'update') && (
              <button
                type="button"
                onClick={openTransfer}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[8px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Transfer
              </button>
            )}
            {can('inventory', 'update') && (
              <button
                type="button"
                onClick={openOut}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[8px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <ArrowUpFromLine className="w-3.5 h-3.5" />
                Stock Out
              </button>
            )}
            {can('inventory', 'create') && (
              <button
                type="button"
                onClick={openReceive}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[8px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                Receive GRN
              </button>
            )}
            {canCreatePurchaseRequest && (
              <button
                type="button"
                onClick={() => openCreatePurchaseRequest()}
                style={{backgroundColor: 'var(--brand-btn)'}}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[8px] text-xs font-semibold text-white hover:opacity-95"
              >
                <ClipboardPlus className="w-3.5 h-3.5" />
                Purchase Request
              </button>
            )}
          </>
        }
      />

      {/* 5 Inventory Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <ErpKpiCard
          label="Stock Value"
          value={`${Math.round(totalCostVal).toLocaleString()} ${currency}`}
          icon={Wallet}
          tone="primary"
          subtitle={`${scopedRawMaterials.length} raw material SKU(s)`}
          active={tab === 'current'}
          onClick={() => setTab('current')}
        />
        <ErpKpiCard
          label="Total Available Stock"
          value={Number(totalAvailableUnits.toFixed(1)).toLocaleString()}
          icon={Boxes}
          tone="success"
          subtitle="Aggregate units in warehouse"
          active={tab === 'current'}
          onClick={() => setTab('current')}
        />
        <ErpKpiCard
          label="Low Stock Items"
          value={healthLists.low.length}
          icon={AlertTriangle}
          tone={healthLists.low.length > 0 ? 'warning' : 'success'}
          subtitle="At or below reorder level"
          active={tab === 'health' && healthTab === 'low'}
          onClick={() => {
            setTab('health');
            setHealthTab('low');
          }}
        />
        <ErpKpiCard
          label="Expired Items"
          value={healthLists.actuallyExpired.length}
          icon={CalendarX2}
          tone={healthLists.actuallyExpired.length > 0 ? 'danger' : 'neutral'}
          subtitle={`${healthLists.expired.length} near expiry (${nearExpiryDays}d)`}
          active={tab === 'health' && healthTab === 'expired'}
          onClick={() => {
            setTab('health');
            setHealthTab('expired');
          }}
        />
        <ErpKpiCard
          label="Transfer Requests"
          value={filteredTransfers.length}
          icon={ArrowLeftRight}
          tone="neutral"
          subtitle={`${prCounters.pending} pending PRO/RFQ`}
          active={tab === 'transfers'}
          onClick={() => setTab('transfers')}
        />
      </div>

      {/* Sub-navigation Tabs */}
      <div className="erp-card p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1">
          {[
            {id: 'current', label: 'Current Stock', icon: Boxes},
            {
              id: 'purchaseRequests',
              label: `Purchase Requests (${prCounters.pending})`,
              icon: FileText,
            },
            {
              id: 'receiveQueue',
              label: `Receive Queue (${queueCounters.pending + queueCounters.verified})`,
              icon: ClipboardCheck,
            },
            {
              id: 'rawMaterialQueue',
              label: `Raw Material Queue (${rmQueueCounters.pending})`,
              icon: ClipboardList,
            },
            {id: 'transfers', label: `Transfer (${filteredTransfers.length})`, icon: ArrowLeftRight},
            {id: 'movements', label: 'Movement History', icon: History},
            {id: 'batches', label: 'Batches & Expiry', icon: Layers},
            {id: 'analytics', label: 'Analytics', icon: BarChart3},
            {id: 'health', label: 'Stock Health', icon: ShieldAlert},
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as InventoryTab)}
                style={
                  active
                    ? {backgroundColor: 'var(--brand-primary)', color: '#ffffff'}
                    : undefined
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[8px] whitespace-nowrap transition-colors ${
                  active
                    ? 'shadow-2xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search raw material, category, SKU, batch..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-[8px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>
          <BranchFilterSelect value={branchFilter} onChange={setBranchFilter} />
        </div>
      </div>

      {/* TAB 1: CURRENT STOCK */}
      {tab === 'current' && (
        <div className="erp-card overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800">
            <TablePaginationBar
              totalItems={currentPagination.totalItems}
              startRecord={currentPagination.startRecord}
              endRecord={currentPagination.endRecord}
              currentPage={currentPagination.currentPage}
              totalPages={currentPagination.totalPages}
              pageSize={currentPagination.pageSize}
              onPageSizeChange={currentPagination.setPageSize}
              onPageChange={currentPagination.setCurrentPage}
            />
          </div>
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  <SortableTh
                    label="Raw Material"
                    sortKey="name"
                    sort={currentSort.sort}
                    onSort={currentSort.toggleSort}
                  />
                  <SortableTh
                    label="Category"
                    sortKey="category"
                    sort={currentSort.sort}
                    onSort={currentSort.toggleSort}
                  />
                  <SortableTh
                    label="SKU"
                    sortKey="sku"
                    sort={currentSort.sort}
                    onSort={currentSort.toggleSort}
                  />
                  {displayedBranchColumns.map((b) => (
                    <th
                      key={b.id}
                      className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right whitespace-nowrap"
                    >
                      {b.code}
                    </th>
                  ))}
                  <SortableTh
                    label="Total Qty"
                    sortKey="qty"
                    sort={currentSort.sort}
                    onSort={currentSort.toggleSort}
                    align="right"
                  />
                  <SortableTh
                    label={`Valuation (${currency})`}
                    sortKey="valuation"
                    sort={currentSort.sort}
                    onSort={currentSort.toggleSort}
                    align="right"
                  />
                  <SortableTh
                    label="Status"
                    sortKey="status"
                    sort={currentSort.sort}
                    onSort={currentSort.toggleSort}
                  />
                  {canCreatePurchaseRequest && (
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                      Action
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {currentPagination.paginatedItems.map((p) => {
                  const displayQty = getScopedProductQty(p);
                  const val = displayQty * p.costPrice;
                  const statusTone =
                    displayQty <= 0
                      ? {label: 'Out of Stock', tone: 'danger' as const}
                      : displayQty <= p.reorderLevel
                      ? {label: 'Low Stock', tone: 'warning' as const}
                      : {label: 'Healthy', tone: 'success' as const};

                  return (
                    <tr key={p.id}>
                      <td className="font-semibold text-slate-900 dark:text-white">
                        <div>{p.name}</div>
                        <div className="text-[11px] font-normal text-slate-500">
                          Reorder at {p.reorderLevel} {p.unit}
                        </div>
                      </td>
                      <td className="text-xs text-slate-600 dark:text-slate-300">
                        {getCategoryName(p.categoryId)}
                      </td>
                      <td className="font-mono text-xs">{p.sku}</td>
                      {displayedBranchColumns.map((b) => (
                        <td
                          key={b.id}
                          className="text-right font-mono tabular-nums text-xs"
                        >
                          {p.branchStocks[b.id] ?? 0}
                        </td>
                      ))}
                      <td className="text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                        {displayQty} {p.unit}
                      </td>
                      <td className="text-right font-mono tabular-nums">
                        {Math.round(val).toLocaleString()}
                      </td>
                      <td>
                        <ErpStatusBadge label={statusTone.label} tone={statusTone.tone} />
                      </td>
                      {canCreatePurchaseRequest && (
                        <td className="text-right whitespace-nowrap">
                          {statusTone.label !== 'Healthy' ? (
                            <button
                              type="button"
                              onClick={() => openCreatePurchaseRequest(p.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold border border-[var(--brand-primary)] text-[var(--brand-primary)] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                              title="Create Purchase Request for low stock"
                            >
                              <ClipboardPlus className="w-3.5 h-3.5" />
                              Request Purchase
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredCurrentProducts.length === 0 && (
              <ErpEmptyState
                icon={Boxes}
                title="No raw materials match the filter"
                description="Try clearing the search query or selecting another branch."
              />
            )}
          </div>
        </div>
      )}

      {/* TAB 1B: PURCHASE REQUESTS & HISTORY */}
      {tab === 'purchaseRequests' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <ErpKpiCard
              label="Pending Review"
              value={prCounters.pending}
              icon={Clock}
              tone="warning"
              active={prStatusFilter === 'PENDING'}
              onClick={() => setPrStatusFilter(prStatusFilter === 'PENDING' ? 'ALL' : 'PENDING')}
            />
            <ErpKpiCard
              label="Accepted Requests"
              value={prCounters.accepted}
              icon={CheckCircle2}
              tone="primary"
              active={prStatusFilter === 'ACCEPTED'}
              onClick={() => setPrStatusFilter(prStatusFilter === 'ACCEPTED' ? 'ALL' : 'ACCEPTED')}
            />
            <ErpKpiCard
              label="Purchased (GRN Linked)"
              value={prCounters.purchased}
              icon={ShoppingCart}
              tone="success"
              active={prStatusFilter === 'PURCHASED'}
              onClick={() => setPrStatusFilter(prStatusFilter === 'PURCHASED' ? 'ALL' : 'PURCHASED')}
            />
            <ErpKpiCard
              label="Rejected"
              value={prCounters.rejected}
              icon={XCircle}
              tone="danger"
              active={prStatusFilter === 'REJECTED'}
              onClick={() => setPrStatusFilter(prStatusFilter === 'REJECTED' ? 'ALL' : 'REJECTED')}
            />
          </div>

          <div className="erp-card overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter purchase request history by status"
                  value={prStatusFilter}
                  onChange={(e) =>
                    setPrStatusFilter(e.target.value as 'ALL' | PurchaseRequestStatus)
                  }
                  className="px-3 py-2 text-xs sm:text-sm rounded-[8px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
                >
                  <option value="ALL">Purchase Request History (All)</option>
                  <option value="PENDING">Pending Review</option>
                  <option value="ACCEPTED">Accepted (Ready for Purchase)</option>
                  <option value="PURCHASED">Purchased (GRN Recorded)</option>
                  <option value="REJECTED">Rejected</option>
                </select>

                {canCreatePurchaseRequest && (
                  <button
                    type="button"
                    onClick={() => openCreatePurchaseRequest()}
                    style={{backgroundColor: 'var(--brand-btn)'}}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[8px] text-xs font-semibold text-white hover:opacity-95 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Purchase Request
                  </button>
                )}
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
            </div>

            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead>
                  <tr>
                    <SortableTh
                      label="PRO / RFQ ID"
                      sortKey="code"
                      sort={prSort.sort}
                      onSort={prSort.toggleSort}
                    />
                    <SortableTh
                      label="Created Date"
                      sortKey="created"
                      sort={prSort.sort}
                      onSort={prSort.toggleSort}
                    />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Requested Materials
                    </th>
                    <SortableTh
                      label="Branch"
                      sortKey="branch"
                      sort={prSort.sort}
                      onSort={prSort.toggleSort}
                    />
                    <SortableTh
                      label="Req / Accepted Qty"
                      sortKey="qty"
                      sort={prSort.sort}
                      onSort={prSort.toggleSort}
                      align="right"
                    />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                      Est. Price (Opt)
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Delivery Dates
                    </th>
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      History &amp; Audit
                    </th>
                    <SortableTh
                      label="Status"
                      sortKey="status"
                      sort={prSort.sort}
                      onSort={prSort.toggleSort}
                    />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {prPagination.paginatedItems.map((pr) => {
                    const meta = PR_STATUS_META[pr.status] || PR_STATUS_META.PENDING;
                    const prTone =
                      pr.status === 'PENDING'
                        ? 'warning'
                        : pr.status === 'ACCEPTED'
                        ? 'primary'
                        : pr.status === 'PURCHASED'
                        ? 'success'
                        : 'danger';
                    const br = allBranches.find((b) => b.id === pr.branchId);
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
                    const acceptedLines = prLines.filter((it) => it.accepted !== false);
                    const totalEst = prLines.reduce(
                      (s, it) =>
                        it.estimatedUnitPrice !== undefined
                          ? s + Number(it.acceptedQty ?? it.requestedQty) * it.estimatedUnitPrice
                          : s,
                      0
                    );
                    const hasAnyEst = prLines.some((it) => it.estimatedUnitPrice !== undefined);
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
                              className="inline-flex items-center gap-1 mt-1 text-[11px] font-sans text-[#2563EB] dark:text-blue-400 hover:underline"
                            >
                              <Paperclip className="w-3 h-3" />
                              Attachment
                            </button>
                          )}
                        </td>
                        <td className="font-mono text-xs whitespace-nowrap">
                          <div className="font-medium">
                            {new Date(pr.createdAt).toLocaleDateString()}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {new Date(pr.createdAt).toLocaleTimeString()}
                          </div>
                        </td>
                        <td className="text-xs min-w-[220px]">
                          <div className="space-y-1">
                            {prLines.slice(0, 3).map((it, idx) => (
                              <div key={it.id || idx} className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold">{it.materialName}</span>
                                {it.isNewMaterial || !it.productId ? (
                                  <ErpStatusBadge label="New" tone="warning" />
                                ) : null}
                                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                  ({it.requestedQty} {it.unit}
                                  {pr.status === 'ACCEPTED' || pr.status === 'PURCHASED'
                                    ? it.accepted === false
                                      ? ' · Declined'
                                      : ` → Acc: ${it.acceptedQty ?? it.requestedQty}`
                                    : ''}
                                  )
                                </span>
                              </div>
                            ))}
                            {prLines.length > 3 && (
                              <div className="text-[11px] text-[#2563EB] font-medium">
                                +{prLines.length - 3} more material(s) (click View)
                              </div>
                            )}
                          </div>
                          {pr.notes && (
                            <div className="text-[11px] text-slate-500 mt-1">{pr.notes}</div>
                          )}
                        </td>
                        <td className="text-xs whitespace-nowrap">{br?.name || pr.branchId}</td>
                        <td className="text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          <div className="font-bold">
                            {pr.requestedQty} {pr.unit}
                          </div>
                          {(pr.status === 'ACCEPTED' || pr.status === 'PURCHASED') && (
                            <div className="text-[11px] text-[#2563EB] dark:text-blue-400 font-semibold">
                              Acc:{' '}
                              {pr.acceptedTotalQty ??
                                acceptedLines.reduce(
                                  (s, it) => s + Number(it.acceptedQty ?? it.requestedQty),
                                  0
                                )}{' '}
                              {pr.unit}
                            </div>
                          )}
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          {hasAnyEst ? (
                            <div>
                              {prLines.length === 1 && prLines[0].estimatedUnitPrice !== undefined && (
                                <div>
                                  {prLines[0].estimatedUnitPrice.toLocaleString()} {currency}/
                                  {prLines[0].unit}
                                </div>
                              )}
                              <div className="text-[11px] text-slate-500 font-semibold">
                                Est: {totalEst.toLocaleString()} {currency}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400 font-sans">Not specified</span>
                          )}
                        </td>
                        <td className="text-xs font-mono whitespace-nowrap">
                          <div>End: {pr.deliveryEndDate || '—'}</div>
                          {pr.acceptedDeliveryDate && (
                            <div className="text-[11px] text-[#2563EB] dark:text-blue-400 font-semibold">
                              Accepted: {pr.acceptedDeliveryDate}
                            </div>
                          )}
                        </td>
                        <td className="text-xs">
                          <div>Req: {pr.requestedByName}</div>
                          {pr.reviewedByName && (
                            <div className="text-[11px] text-slate-500">
                              Rev: {pr.reviewedByName}
                              {pr.reviewedAt
                                ? ` (${new Date(pr.reviewedAt).toLocaleString()})`
                                : ''}
                            </div>
                          )}
                          {pr.reviewNotes && (
                            <div className="text-[11px] italic text-slate-500">
                              &ldquo;{pr.reviewNotes}&rdquo;
                            </div>
                          )}
                          {pr.linkedGrnNumber && (
                            <div className="text-[11px] font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                              GRN: {pr.linkedGrnNumber}
                              {pr.purchasedByName ? ` · ${pr.purchasedByName}` : ''}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap">
                          <ErpStatusBadge label={meta.label} tone={prTone} />
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingPr(pr)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                              title="View PRO/RFQ details & print"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View
                            </button>
                            {pr.status === 'PENDING' && canReviewPurchaseRequest && (
                              <button
                                type="button"
                                onClick={() => navigate('/purchases?tab=requests')}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold border border-[var(--brand-primary)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)]"
                                title="Review incoming request in Purchases > Purchase Requests"
                              >
                                <ShoppingCart className="w-3.5 h-3.5" />
                                Review in Purchases
                              </button>
                            )}
                            {pr.status === 'ACCEPTED' && can('purchases', 'create') && (
                              <button
                                type="button"
                                onClick={() =>
                                  navigate('/purchases?tab=recorded', {
                                    state: {fromPurchaseRequest: pr},
                                  })
                                }
                                style={{backgroundColor: 'var(--brand-btn)'}}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold text-white hover:opacity-95"
                              >
                                <ShoppingCart className="w-3.5 h-3.5" />
                                Record in Purchases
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
                  title="No purchase requests match the selected filter"
                  description="Create a new PRO/RFQ or adjust the status filter."
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: STOCK RECEIVE QUEUE (CONTROLLED PURCHASE VERIFICATION) */}
      {tab === 'receiveQueue' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <ErpKpiCard
              label="Pending Receipts"
              value={queueCounters.pending}
              icon={Clock}
              tone="warning"
              active={queueFilter === 'PENDING_VERIFICATION'}
              onClick={() => setQueueFilter('PENDING_VERIFICATION')}
            />
            <ErpKpiCard
              label="Verified Receipts"
              value={queueCounters.verified}
              icon={ClipboardCheck}
              tone="primary"
              active={queueFilter === 'VERIFIED'}
              onClick={() => setQueueFilter('VERIFIED')}
            />
            <ErpKpiCard
              label="Received Stock"
              value={queueCounters.received}
              icon={CheckCircle2}
              tone="success"
              active={queueFilter === 'RECEIVED'}
              onClick={() => setQueueFilter('RECEIVED')}
            />
            <ErpKpiCard
              label="Rejected Receipts"
              value={queueCounters.rejected}
              icon={XCircle}
              tone="danger"
              active={queueFilter === 'REJECTED'}
              onClick={() => setQueueFilter('REJECTED')}
            />
          </div>

          <div className="erp-card overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <select
                aria-label="Filter stock receive queue"
                value={queueFilter}
                onChange={(e) => setQueueFilter(e.target.value as QueueStatusFilter)}
                className="px-3 py-2 text-xs sm:text-sm rounded-[8px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
              >
                <option value="QUEUE">Active Queue (Pending / Verified / Partial / Rejected)</option>
                <option value="PENDING_VERIFICATION">Pending Verification Only</option>
                <option value="VERIFIED">Verified (Awaiting Receipt Confirm)</option>
                <option value="PARTIALLY_RECEIVED">Partially Received (Remaining Items)</option>
                <option value="RECEIVED">Received (Completed)</option>
                <option value="REJECTED">Rejected Only</option>
                <option value="ALL">All Submitted Purchases</option>
              </select>

              <TablePaginationBar
                totalItems={queuePagination.totalItems}
                startRecord={queuePagination.startRecord}
                endRecord={queuePagination.endRecord}
                currentPage={queuePagination.currentPage}
                totalPages={queuePagination.totalPages}
                pageSize={queuePagination.pageSize}
                onPageSizeChange={queuePagination.setPageSize}
                onPageChange={queuePagination.setCurrentPage}
              />
            </div>

            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead>
                  <tr>
                    <SortableTh
                      label="GRN #"
                      sortKey="grn"
                      sort={queueSort.sort}
                      onSort={queueSort.toggleSort}
                    />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Items & Qty / Unit
                    </th>
                    <SortableTh
                      label="Warehouse / Branch"
                      sortKey="branch"
                      sort={queueSort.sort}
                      onSort={queueSort.toggleSort}
                    />
                    <SortableTh
                      label="Supplier"
                      sortKey="supplier"
                      sort={queueSort.sort}
                      onSort={queueSort.toggleSort}
                    />
                    <SortableTh
                      label="Purchase Date"
                      sortKey="date"
                      sort={queueSort.sort}
                      onSort={queueSort.toggleSort}
                    />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Recorded By
                    </th>
                    <SortableTh
                      label="Status"
                      sortKey="status"
                      sort={queueSort.sort}
                      onSort={queueSort.toggleSort}
                    />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                      Verification Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {queuePagination.paginatedItems.map((pur) => {
                    const status = pur.status || 'RECEIVED';
                    const meta = QUEUE_STATUS_META[status] || QUEUE_STATUS_META.RECEIVED;
                    const qTone =
                      status === 'PENDING_VERIFICATION' || status === 'PARTIALLY_RECEIVED'
                        ? 'warning'
                        : status === 'VERIFIED'
                        ? 'primary'
                        : status === 'RECEIVED'
                        ? 'success'
                        : status === 'REJECTED'
                        ? 'danger'
                        : 'neutral';
                    const br = allBranches.find((b) => b.id === pur.branchId);
                    const isActionable =
                      status === 'PENDING_VERIFICATION' ||
                      status === 'VERIFIED' ||
                      status === 'PARTIALLY_RECEIVED';
                    return (
                      <tr key={pur.id}>
                        <td className="font-mono text-xs font-semibold">
                          <div>{pur.grnNumber}</div>
                          <div className="text-[11px] font-normal text-slate-500">
                            {pur.totalAmount.toLocaleString()} {currency}
                          </div>
                        </td>
                        <td className="text-xs">
                          <div className="space-y-0.5">
                            {pur.items.slice(0, 3).map((it, i) => {
                              const prod = products.find((p) => p.id === it.productId);
                              const catName =
                                it.categoryName ||
                                categories.find((c) => c.id === (it.categoryId || prod?.categoryId))
                                  ?.name;
                              const matName = it.materialName || prod?.name || it.productId || 'Material';
                              const matUnit = it.unit || prod?.unit || '';
                              const recQty =
                                status === 'RECEIVED'
                                  ? it.quantity
                                  : Number(it.receivedQuantity ?? 0);
                              return (
                                <div key={i} className="font-mono text-[11px]">
                                  <span className="font-sans font-semibold">{matName}</span>
                                  {catName ? (
                                    <span className="font-sans text-slate-500"> ({catName})</span>
                                  ) : null}
                                  :{' '}
                                  {status === 'PARTIALLY_RECEIVED'
                                    ? `${recQty}/${it.quantity} ${matUnit}`
                                    : `${it.quantity} ${matUnit}`}
                                </div>
                              );
                            })}
                            {pur.items.length > 3 && (
                              <div className="text-[11px] text-slate-500">
                                +{pur.items.length - 3} more item(s)
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="text-xs">{br?.name || pur.branchId}</td>
                        <td className="text-xs font-medium">
                          <div>{pur.supplierName}</div>
                          {status === 'REJECTED' && pur.rejectionReason && (
                            <div className="text-[11px] text-red-600 dark:text-red-400">
                              Reason: {pur.rejectionReason}
                            </div>
                          )}
                        </td>
                        <td className="text-xs font-mono whitespace-nowrap">
                          {new Date(pur.purchaseDate || pur.createdAt).toLocaleDateString()}
                        </td>
                        <td className="text-xs">
                          <div>{pur.createdBy}</div>
                          {pur.verifiedBy && (
                            <div className="text-[11px] text-slate-500">Verified: {pur.verifiedBy}</div>
                          )}
                          {pur.confirmedBy && (
                            <div className="text-[11px] text-slate-500">Confirmed: {pur.confirmedBy}</div>
                          )}
                        </td>
                        <td>
                          <ErpStatusBadge label={meta.label} tone={qTone} />
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openInspectPurchase(pur)}
                              style={
                                canVerifyOrConfirm && isActionable
                                  ? {backgroundColor: 'var(--brand-btn)'}
                                  : undefined
                              }
                              className={
                                canVerifyOrConfirm && isActionable
                                  ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-xs font-semibold text-white hover:opacity-95'
                                  : 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }
                              title="Review items, select full or partial quantities & attachment before verifying or posting stock"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              {canVerifyOrConfirm && isActionable
                                ? status === 'PARTIALLY_RECEIVED'
                                  ? 'Receive Remaining'
                                  : 'Review & Receive'
                                : 'Inspect'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredQueuePurchases.length === 0 && (
                <ErpEmptyState
                  icon={ClipboardCheck}
                  title="No purchase receipts match the selected queue filter"
                  description="Switch queue filters to view historical completed receipts."
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2B: RAW MATERIAL QUEUE (SALES OFFICER REQUESTS APPROVED FROM STOCK) */}
      {tab === 'rawMaterialQueue' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <ErpKpiCard
              label="Pending Requests"
              value={rmQueueCounters.pending}
              icon={Clock}
              tone="warning"
              subtitle="Awaiting Inventory approval"
              active={rmQueueFilter === 'PENDING'}
              onClick={() =>
                setRmQueueFilter((prev) => (prev === 'PENDING' ? 'ALL' : 'PENDING'))
              }
            />
            <ErpKpiCard
              label="Approved & Issued"
              value={rmQueueCounters.approved}
              icon={CheckCircle2}
              tone="success"
              subtitle="Deducted from branch stock"
              active={rmQueueFilter === 'APPROVED'}
              onClick={() =>
                setRmQueueFilter((prev) => (prev === 'APPROVED' ? 'ALL' : 'APPROVED'))
              }
            />
            <ErpKpiCard
              label="Rejected Requests"
              value={rmQueueCounters.rejected}
              icon={XCircle}
              tone="danger"
              subtitle="Declined by Inventory"
              active={rmQueueFilter === 'REJECTED'}
              onClick={() =>
                setRmQueueFilter((prev) => (prev === 'REJECTED' ? 'ALL' : 'REJECTED'))
              }
            />
            <ErpKpiCard
              label="Reversed Issues"
              value={rmQueueCounters.reversed}
              icon={RotateCcw}
              tone="neutral"
              subtitle="Returned back to warehouse"
              active={rmQueueFilter === 'REVERSED'}
              onClick={() =>
                setRmQueueFilter((prev) => (prev === 'REVERSED' ? 'ALL' : 'REVERSED'))
              }
            />
          </div>

          <div className="erp-card overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <select
                aria-label="Filter raw material queue"
                value={rmQueueFilter}
                onChange={(e) => setRmQueueFilter(e.target.value as RmQueueStatusFilter)}
                className="px-3 py-2 text-xs sm:text-sm rounded-[8px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
              >
                <option value="ALL">All Raw Material Requests ({branchScopedRequisitions.length})</option>
                <option value="PENDING">Pending Approval Only ({rmQueueCounters.pending})</option>
                <option value="APPROVED">Approved &amp; Issued ({rmQueueCounters.approved})</option>
                <option value="REJECTED">Rejected ({rmQueueCounters.rejected})</option>
                <option value="REVERSED">Reversed ({rmQueueCounters.reversed})</option>
              </select>

              <TablePaginationBar
                totalItems={rmQueuePagination.totalItems}
                startRecord={rmQueuePagination.startRecord}
                endRecord={rmQueuePagination.endRecord}
                currentPage={rmQueuePagination.currentPage}
                totalPages={rmQueuePagination.totalPages}
                pageSize={rmQueuePagination.pageSize}
                onPageSizeChange={rmQueuePagination.setPageSize}
                onPageChange={rmQueuePagination.setCurrentPage}
              />
            </div>

            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead>
                  <tr>
                    <SortableTh
                      label="Request #"
                      sortKey="code"
                      sort={rmQueueSort.sort}
                      onSort={rmQueueSort.toggleSort}
                    />
                    <SortableTh
                      label="Requested Date"
                      sortKey="created"
                      sort={rmQueueSort.sort}
                      onSort={rmQueueSort.toggleSort}
                    />
                    <SortableTh
                      label="Raw Material & Stock"
                      sortKey="material"
                      sort={rmQueueSort.sort}
                      onSort={rmQueueSort.toggleSort}
                    />
                    <SortableTh
                      label="Branch"
                      sortKey="branch"
                      sort={rmQueueSort.sort}
                      onSort={rmQueueSort.toggleSort}
                    />
                    <SortableTh
                      label="Requested By"
                      sortKey="requestedBy"
                      sort={rmQueueSort.sort}
                      onSort={rmQueueSort.toggleSort}
                    />
                    <SortableTh
                      label="Req / Approved Qty"
                      sortKey="qty"
                      sort={rmQueueSort.sort}
                      onSort={rmQueueSort.toggleSort}
                      align="right"
                    />
                    <SortableTh
                      label="Status"
                      sortKey="status"
                      sort={rmQueueSort.sort}
                      onSort={rmQueueSort.toggleSort}
                    />
                    <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                      Inventory Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rmQueuePagination.paginatedItems.map((r) => {
                    const prod = products.find((p) => p.id === r.productId);
                    const br = allBranches.find((b) => b.id === r.branchId);
                    const warehouseStock = prod?.branchStocks?.[r.branchId] ?? 0;
                    const linkedAlloc = allocations.find(
                      (a) => a.id === r.allocationId || a.requisitionId === r.id
                    );
                    const canEditApprovedRow =
                      canManageApprovedRm && r.status === 'APPROVED';
                    const canReverseApprovedRow =
                      canManageApprovedRm &&
                      r.status === 'APPROVED' &&
                      (!linkedAlloc ||
                        (linkedAlloc.status === 'ACTIVE' &&
                          linkedAlloc.allocatedQty > linkedAlloc.usedQty));
                    const rmTone =
                      r.status === 'PENDING'
                        ? 'warning'
                        : r.status === 'APPROVED'
                        ? 'success'
                        : r.status === 'REJECTED'
                        ? 'danger'
                        : 'neutral';
                    return (
                      <tr key={r.id}>
                        <td className="font-mono text-xs font-semibold text-[#2563EB] dark:text-blue-400 whitespace-nowrap">
                          {r.requestCode}
                        </td>
                        <td className="font-mono text-xs whitespace-nowrap">
                          <div>{new Date(r.createdAt).toLocaleDateString()}</div>
                          <div className="text-[11px] text-slate-500">
                            {new Date(r.createdAt).toLocaleTimeString()}
                          </div>
                        </td>
                        <td className="text-xs">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {prod?.name || r.productId}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            {getCategoryName(prod?.categoryId)} · Store Avail:{' '}
                            <strong
                              className={
                                warehouseStock >= r.requestedQty
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }
                            >
                              {warehouseStock} {r.unit}
                            </strong>
                          </div>
                          {r.notes && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{r.notes}</div>
                          )}
                        </td>
                        <td className="text-xs whitespace-nowrap">{br?.name || r.branchId}</td>
                        <td className="text-xs">
                          <div className="font-medium">{r.requestedByName}</div>
                          {r.reviewedByName && (
                            <div className="text-[11px] text-slate-500">
                              Reviewed: {r.reviewedByName}
                            </div>
                          )}
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs whitespace-nowrap">
                          <div className="font-bold">
                            {r.requestedQty} {r.unit}
                          </div>
                          {r.approvedQty !== undefined && r.status === 'APPROVED' && (
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                              Issued: {r.approvedQty} {r.unit}
                            </div>
                          )}
                        </td>
                        <td className="text-xs">
                          <ErpStatusBadge label={r.status} tone={rmTone} />
                          {r.reviewNotes && (
                            <div className="text-[11px] text-slate-500 mt-1 max-w-[180px] truncate">
                              {r.reviewNotes}
                            </div>
                          )}
                          {r.reverseReason && r.status === 'REVERSED' && (
                            <div className="text-[11px] text-purple-600 dark:text-purple-400 mt-1 max-w-[180px] truncate">
                              Reversed: {r.reverseReason}
                            </div>
                          )}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {r.status === 'PENDING' && canApproveRmQueue && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openRmReviewModal(r, 'APPROVED')}
                                  style={{backgroundColor: 'var(--brand-btn)'}}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold text-white hover:opacity-95"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Approve &amp; Issue
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openRmReviewModal(r, 'REJECTED')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold bg-red-50 text-red-700 hover:bg-red-100 dark:bg-red-950/50 dark:text-red-300"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  Reject
                                </button>
                              </>
                            )}
                            {canEditApprovedRow && (
                              <button
                                type="button"
                                onClick={() => openRmEditApprovedModal(r)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold border border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                                title="Edit approved quantity or details"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                                Edit
                              </button>
                            )}
                            {canReverseApprovedRow && (
                              <button
                                type="button"
                                onClick={() => openRmReverseModal(r)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold bg-purple-50 text-purple-700 hover:bg-purple-100 dark:bg-purple-950/50 dark:text-purple-300"
                                title="Reverse approved issue & return unused stock to warehouse"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Reverse
                              </button>
                            )}
                            {r.status !== 'PENDING' &&
                              !canEditApprovedRow &&
                              !canReverseApprovedRow && (
                                <span className="text-[11px] text-slate-400">—</span>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filteredRmQueue.length === 0 && (
                <ErpEmptyState
                  icon={ClipboardList}
                  title="No raw material requests match the filter"
                  description="Sales Officer raw material requisitions awaiting warehouse stock issue appear here."
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: BATCHES & EXPIRY */}
      {tab === 'batches' && (
        <div className="erp-card overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800">
            <TablePaginationBar
              totalItems={batchesPagination.totalItems}
              startRecord={batchesPagination.startRecord}
              endRecord={batchesPagination.endRecord}
              currentPage={batchesPagination.currentPage}
              totalPages={batchesPagination.totalPages}
              pageSize={batchesPagination.pageSize}
              onPageSizeChange={batchesPagination.setPageSize}
              onPageChange={batchesPagination.setCurrentPage}
            />
          </div>
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  <SortableTh
                    label="Batch #"
                    sortKey="batch"
                    sort={batchesSort.sort}
                    onSort={batchesSort.toggleSort}
                  />
                  <SortableTh
                    label="Raw Material"
                    sortKey="material"
                    sort={batchesSort.sort}
                    onSort={batchesSort.toggleSort}
                  />
                  <SortableTh
                    label="Category"
                    sortKey="category"
                    sort={batchesSort.sort}
                    onSort={batchesSort.toggleSort}
                  />
                  <SortableTh
                    label="Branch"
                    sortKey="branch"
                    sort={batchesSort.sort}
                    onSort={batchesSort.toggleSort}
                  />
                  <SortableTh
                    label="Qty"
                    sortKey="qty"
                    sort={batchesSort.sort}
                    onSort={batchesSort.toggleSort}
                    align="right"
                  />
                  <SortableTh
                    label="Received"
                    sortKey="received"
                    sort={batchesSort.sort}
                    onSort={batchesSort.toggleSort}
                  />
                  <SortableTh
                    label="Expiry Date"
                    sortKey="expiry"
                    sort={batchesSort.sort}
                    onSort={batchesSort.toggleSort}
                  />
                </tr>
              </thead>
              <tbody>
                {batchesPagination.paginatedItems.map((b) => {
                  const prod = rawMaterialById.get(b.productId);
                  const br = allBranches.find((x) => x.id === b.branchId);
                  const daysLeft = b.expiryDate
                    ? Math.ceil((new Date(b.expiryDate).getTime() - Date.now()) / 86400000)
                    : null;
                  return (
                    <tr key={b.id}>
                      <td className="font-mono text-xs font-semibold">{b.batchNumber}</td>
                      <td className="text-xs font-semibold">{prod?.name || b.productId}</td>
                      <td className="text-xs">{getCategoryName(prod?.categoryId)}</td>
                      <td className="text-xs">{br?.name || b.branchId}</td>
                      <td className="text-right font-mono tabular-nums text-xs">
                        {b.quantity} {prod?.unit}
                      </td>
                      <td className="text-xs font-mono">
                        {new Date(b.receivedAt).toLocaleDateString()}
                      </td>
                      <td className="text-xs font-mono">
                        {b.expiryDate ? (
                          <ErpStatusBadge
                            label={`${b.expiryDate} (${daysLeft !== null && daysLeft <= 0 ? 'Expired' : `${daysLeft}d left`})`}
                            tone={
                              daysLeft !== null && daysLeft <= 0
                                ? 'danger'
                                : daysLeft !== null && daysLeft <= nearExpiryDays
                                ? 'warning'
                                : 'success'
                            }
                          />
                        ) : (
                          <span className="text-slate-400">Non-expiring</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredBatches.length === 0 && (
              <ErpEmptyState
                icon={Layers}
                title="No raw material batches recorded"
                description="Received lots and shelf-life dates appear here."
              />
            )}
          </div>
        </div>
      )}

      {/* TAB 4: STOCK MOVEMENT HISTORY */}
      {tab === 'movements' && (
        <div className="erp-card overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800">
            <TablePaginationBar
              totalItems={movementsPagination.totalItems}
              startRecord={movementsPagination.startRecord}
              endRecord={movementsPagination.endRecord}
              currentPage={movementsPagination.currentPage}
              totalPages={movementsPagination.totalPages}
              pageSize={movementsPagination.pageSize}
              onPageSizeChange={movementsPagination.setPageSize}
              onPageChange={movementsPagination.setCurrentPage}
            />
          </div>
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  <SortableTh
                    label="Timestamp"
                    sortKey="date"
                    sort={movementsSort.sort}
                    onSort={movementsSort.toggleSort}
                  />
                  <SortableTh
                    label="Type"
                    sortKey="type"
                    sort={movementsSort.sort}
                    onSort={movementsSort.toggleSort}
                  />
                  <SortableTh
                    label="Raw Material"
                    sortKey="material"
                    sort={movementsSort.sort}
                    onSort={movementsSort.toggleSort}
                  />
                  <SortableTh
                    label="Category"
                    sortKey="category"
                    sort={movementsSort.sort}
                    onSort={movementsSort.toggleSort}
                  />
                  <SortableTh
                    label="Branch"
                    sortKey="branch"
                    sort={movementsSort.sort}
                    onSort={movementsSort.toggleSort}
                  />
                  <SortableTh
                    label="Delta"
                    sortKey="delta"
                    sort={movementsSort.sort}
                    onSort={movementsSort.toggleSort}
                    align="right"
                  />
                  <SortableTh
                    label="Balance"
                    sortKey="balance"
                    sort={movementsSort.sort}
                    onSort={movementsSort.toggleSort}
                    align="right"
                  />
                  <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Reference / Reason
                  </th>
                  <SortableTh
                    label="Actor"
                    sortKey="actor"
                    sort={movementsSort.sort}
                    onSort={movementsSort.toggleSort}
                  />
                </tr>
              </thead>
              <tbody>
                {movementsPagination.paginatedItems.map((m) => {
                  const prod = rawMaterialById.get(m.productId);
                  const br = allBranches.find((b) => b.id === m.branchId);
                  return (
                    <tr key={m.id}>
                      <td className="text-xs font-mono whitespace-nowrap">
                        {new Date(m.createdAt).toLocaleString()}
                      </td>
                      <td>
                        <ErpStatusBadge
                          label={m.type}
                          tone={m.quantity >= 0 ? 'success' : 'warning'}
                        />
                      </td>
                      <td className="text-xs font-semibold">{prod?.name || m.productId}</td>
                      <td className="text-xs">{getCategoryName(prod?.categoryId)}</td>
                      <td className="text-xs font-mono">{br?.code || m.branchId}</td>
                      <td
                        className={`text-right font-mono tabular-nums text-xs font-bold ${
                          m.quantity >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'
                        }`}
                      >
                        {m.quantity > 0 ? `+${m.quantity}` : m.quantity} {prod?.unit}
                      </td>
                      <td className="text-right font-mono tabular-nums text-xs">
                        {m.balanceAfter}
                      </td>
                      <td className="text-xs">
                        <span className="font-mono font-medium">{m.reference}</span> · {m.reason}
                      </td>
                      <td className="text-xs">{m.actorName}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredMovements.length === 0 && (
              <ErpEmptyState
                icon={History}
                title="No raw material movements match the filter"
                description="Warehouse receipts, stock outs, and transfers appear here."
              />
            )}
          </div>
        </div>
      )}

      {/* TAB 5: TRANSFERS */}
      {tab === 'transfers' && (
        <div className="erp-card overflow-hidden">
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              {can('inventory', 'update') && (
                <button
                  type="button"
                  onClick={openTransfer}
                  style={{backgroundColor: 'var(--brand-btn)'}}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[8px] text-xs font-semibold text-white hover:opacity-95"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Stock Transfer
                </button>
              )}
            </div>
            <TablePaginationBar
              totalItems={transfersPagination.totalItems}
              startRecord={transfersPagination.startRecord}
              endRecord={transfersPagination.endRecord}
              currentPage={transfersPagination.currentPage}
              totalPages={transfersPagination.totalPages}
              pageSize={transfersPagination.pageSize}
              onPageSizeChange={transfersPagination.setPageSize}
              onPageChange={transfersPagination.setCurrentPage}
            />
          </div>
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  <SortableTh
                    label="Transfer Code"
                    sortKey="code"
                    sort={transfersSort.sort}
                    onSort={transfersSort.toggleSort}
                  />
                  <SortableTh
                    label="Raw Material"
                    sortKey="material"
                    sort={transfersSort.sort}
                    onSort={transfersSort.toggleSort}
                  />
                  <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Category
                  </th>
                  <SortableTh
                    label="From Branch"
                    sortKey="from"
                    sort={transfersSort.sort}
                    onSort={transfersSort.toggleSort}
                  />
                  <SortableTh
                    label="To Branch"
                    sortKey="to"
                    sort={transfersSort.sort}
                    onSort={transfersSort.toggleSort}
                  />
                  <SortableTh
                    label="Quantity"
                    sortKey="qty"
                    sort={transfersSort.sort}
                    onSort={transfersSort.toggleSort}
                    align="right"
                  />
                  <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Notes
                  </th>
                  <SortableTh
                    label="Date"
                    sortKey="date"
                    sort={transfersSort.sort}
                    onSort={transfersSort.toggleSort}
                  />
                </tr>
              </thead>
              <tbody>
                {transfersPagination.paginatedItems.map((t) => {
                  const prod = rawMaterialById.get(t.productId);
                  const fromB = allBranches.find((b) => b.id === t.fromBranchId);
                  const toB = allBranches.find((b) => b.id === t.toBranchId);
                  return (
                    <tr key={t.id}>
                      <td className="font-mono text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                        {t.transferCode}
                      </td>
                      <td className="text-xs font-semibold">{prod?.name || t.productId}</td>
                      <td className="text-xs">{getCategoryName(prod?.categoryId)}</td>
                      <td className="text-xs">{fromB?.name || t.fromBranchId}</td>
                      <td className="text-xs">{toB?.name || t.toBranchId}</td>
                      <td className="text-right font-mono tabular-nums text-xs font-bold">
                        {t.quantity} {prod?.unit}
                      </td>
                      <td className="text-xs">{t.notes || '—'}</td>
                      <td className="text-xs font-mono">
                        {new Date(t.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredTransfers.length === 0 && (
              <ErpEmptyState
                icon={ArrowLeftRight}
                title="No branch transfers found"
                description="Click New Stock Transfer to move raw materials between stores."
              />
            )}
          </div>
        </div>
      )}

      {/* TAB 7: INVENTORY ANALYTICS */}
      {tab === 'analytics' && (
        <InventoryAnalyticsSection
          movements={movements}
          rawMaterials={scopedRawMaterials}
          rawMaterialById={rawMaterialById}
          matchesBranchScope={matchesBranchScope}
          getScopedProductQty={getScopedProductQty}
          totalCostVal={totalCostVal}
          currency={currency}
        />
      )}

      {/* TAB 6: STOCK HEALTH REPORTS */}
      {tab === 'health' && (
        <div className="space-y-4">
          <div className="erp-card p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {[
                {id: 'low', label: `Low Stock (${healthLists.low.length})`},
                {id: 'dead', label: `Dead Stock (${healthLists.dead.length})`},
                {id: 'fast', label: `Fast Moving (${healthLists.fast.length})`},
                {id: 'slow', label: `Slow Moving (${healthLists.slow.length})`},
                {id: 'expired', label: `Expired / Near Expiry (${healthLists.expired.length})`},
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setHealthTab(s.id as HealthSubTab)}
                  style={
                    healthTab === s.id
                      ? {backgroundColor: 'var(--brand-primary)', color: '#ffffff'}
                      : undefined
                  }
                  className={`px-3 py-1.5 text-xs font-semibold rounded-[8px] ${
                    healthTab === s.id
                      ? 'shadow-2xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {healthTab === 'expired' ? (
              <TablePaginationBar
                totalItems={healthExpiredPagination.totalItems}
                startRecord={healthExpiredPagination.startRecord}
                endRecord={healthExpiredPagination.endRecord}
                currentPage={healthExpiredPagination.currentPage}
                totalPages={healthExpiredPagination.totalPages}
                pageSize={healthExpiredPagination.pageSize}
                onPageSizeChange={healthExpiredPagination.setPageSize}
                onPageChange={healthExpiredPagination.setCurrentPage}
              />
            ) : (
              <TablePaginationBar
                totalItems={healthProductPagination.totalItems}
                startRecord={healthProductPagination.startRecord}
                endRecord={healthProductPagination.endRecord}
                currentPage={healthProductPagination.currentPage}
                totalPages={healthProductPagination.totalPages}
                pageSize={healthProductPagination.pageSize}
                onPageSizeChange={healthProductPagination.setPageSize}
                onPageChange={healthProductPagination.setCurrentPage}
              />
            )}
          </div>

          <div className="erp-card overflow-hidden">
            <div className="erp-table-wrap">
              {healthTab === 'expired' ? (
                <table className="erp-table">
                  <thead>
                    <tr>
                      <SortableTh
                        label="Batch"
                        sortKey="batch"
                        sort={healthExpSort.sort}
                        onSort={healthExpSort.toggleSort}
                      />
                      <SortableTh
                        label="Raw Material"
                        sortKey="material"
                        sort={healthExpSort.sort}
                        onSort={healthExpSort.toggleSort}
                      />
                      <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                        Category
                      </th>
                      <SortableTh
                        label="Branch"
                        sortKey="branch"
                        sort={healthExpSort.sort}
                        onSort={healthExpSort.toggleSort}
                      />
                      <SortableTh
                        label="Qty"
                        sortKey="qty"
                        sort={healthExpSort.sort}
                        onSort={healthExpSort.toggleSort}
                        align="right"
                      />
                      <SortableTh
                        label="Expiry Date"
                        sortKey="expiry"
                        sort={healthExpSort.sort}
                        onSort={healthExpSort.toggleSort}
                      />
                    </tr>
                  </thead>
                  <tbody>
                    {healthExpiredPagination.paginatedItems.map((b) => {
                      const p = rawMaterialById.get(b.productId);
                      const br = allBranches.find((x) => x.id === b.branchId);
                      const isExpired = b.expiryDate && new Date(b.expiryDate).getTime() <= Date.now();
                      return (
                        <tr key={b.id}>
                          <td className="font-mono text-xs">{b.batchNumber}</td>
                          <td className="text-xs font-semibold">{p?.name}</td>
                          <td className="text-xs">{getCategoryName(p?.categoryId)}</td>
                          <td className="text-xs">{br?.name || b.branchId}</td>
                          <td className="text-right font-mono tabular-nums text-xs">
                            {b.quantity} {p?.unit}
                          </td>
                          <td>
                            <ErpStatusBadge
                              label={b.expiryDate || '—'}
                              tone={isExpired ? 'danger' : 'warning'}
                            />
                          </td>
                        </tr>
                      );
                    })}
                    {activeHealthExpired.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-xs text-slate-500">
                          No expiring or expired raw material batches in this branch scope.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="erp-table">
                  <thead>
                    <tr>
                      <SortableTh
                        label="Raw Material"
                        sortKey="name"
                        sort={healthProdSort.sort}
                        onSort={healthProdSort.toggleSort}
                      />
                      <SortableTh
                        label="Category"
                        sortKey="category"
                        sort={healthProdSort.sort}
                        onSort={healthProdSort.toggleSort}
                      />
                      <SortableTh
                        label="SKU"
                        sortKey="sku"
                        sort={healthProdSort.sort}
                        onSort={healthProdSort.toggleSort}
                      />
                      <SortableTh
                        label="Branch Stock Qty"
                        sortKey="qty"
                        sort={healthProdSort.sort}
                        onSort={healthProdSort.toggleSort}
                        align="right"
                      />
                      <SortableTh
                        label="Reorder Level"
                        sortKey="reorder"
                        sort={healthProdSort.sort}
                        onSort={healthProdSort.toggleSort}
                        align="right"
                      />
                      <SortableTh
                        label="Used / Outflow Qty"
                        sortKey="used"
                        sort={healthProdSort.sort}
                        onSort={healthProdSort.toggleSort}
                        align="right"
                      />
                      {healthTab === 'low' && canCreatePurchaseRequest && (
                        <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                          Action
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {healthProductPagination.paginatedItems.map((p) => (
                      <tr key={p.id}>
                        <td className="text-xs font-semibold">{p.name}</td>
                        <td className="text-xs">{getCategoryName(p.categoryId)}</td>
                        <td className="font-mono text-xs">{p.sku}</td>
                        <td className="text-right font-mono tabular-nums text-xs font-bold">
                          {getScopedProductQty(p)} {p.unit}
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs">
                          {p.reorderLevel}
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs">
                          {healthLists.consumedCounts.get(p.id) || 0} {p.unit}
                        </td>
                        {healthTab === 'low' && canCreatePurchaseRequest && (
                          <td className="text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openCreatePurchaseRequest(p.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-xs font-semibold border border-[var(--brand-primary)] text-[var(--brand-primary)] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                            >
                              <ClipboardPlus className="w-3.5 h-3.5" />
                              Request Purchase
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                    {activeHealthProducts.length === 0 && (
                      <tr>
                        <td
                          colSpan={healthTab === 'low' && canCreatePurchaseRequest ? 7 : 6}
                          className="py-10 text-center text-xs text-slate-500"
                        >
                          No raw materials match this stock health category.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Inspect Purchase Receipt Modal */}
      <Modal
        open={Boolean(inspectingPurchase)}
        onClose={() => setInspectingPurchase(null)}
        title={`Inspect Stock Receipt — ${inspectingPurchase?.grnNumber}`}
        subtitle={
          inspectingPurchase
            ? `Supplier: ${inspectingPurchase.supplierName} · Branch: ${
                allBranches.find((b) => b.id === inspectingPurchase.branchId)?.name ||
                inspectingPurchase.branchId
              }`
            : undefined
        }
        size="lg"
      >
        {inspectingPurchase && (() => {
          const status = inspectingPurchase.status || 'RECEIVED';
          const canReceiveItems =
            canVerifyOrConfirm &&
            (status === 'PENDING_VERIFICATION' ||
              status === 'VERIFIED' ||
              status === 'PARTIALLY_RECEIVED');
          const selectedTotalCost = inspectingPurchase.items.reduce((sum, item, idx) => {
            const prevRec =
              status === 'RECEIVED' ? item.quantity : Number(item.receivedQuantity ?? 0);
            const remaining = Math.max(0, Number((item.quantity - prevRec).toFixed(4)));
            if (!canReceiveItems) return sum + item.quantity * item.unitCost;
            const draft = receiptLineDrafts[idx];
            if (!draft?.checked || remaining <= 0) return sum;
            const qty = Math.max(0, Math.min(remaining, Number(draft.receiveQty) || 0));
            return sum + qty * item.unitCost;
          }, 0);
          return (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-xs text-black dark:text-white rounded-xl border border-[var(--brand-primary)] p-3">
                <div>
                  <p>
                    Recorded By: <strong>{inspectingPurchase.createdBy}</strong>
                  </p>
                  <p>
                    Purchase Date:{' '}
                    <span className="font-mono">
                      {new Date(
                        inspectingPurchase.purchaseDate || inspectingPurchase.createdAt
                      ).toLocaleDateString()}
                    </span>
                  </p>
                </div>
                <div className="text-right">
                  <p>
                    Status: <strong>{QUEUE_STATUS_META[status].label}</strong>
                  </p>
                  {inspectingPurchase.purchaseRequestCode && (
                    <p>
                      Reference PRO/RFQ:{' '}
                      <strong className="font-mono text-[#2563EB] dark:text-sky-400">
                        {inspectingPurchase.purchaseRequestCode}
                      </strong>
                      {inspectingPurchase.purchaseRequestOrderedBy
                        ? ` (Ordered by ${inspectingPurchase.purchaseRequestOrderedBy})`
                        : ''}
                    </p>
                  )}
                  {inspectingPurchase.verifiedBy && (
                    <p>Verified By: {inspectingPurchase.verifiedBy}</p>
                  )}
                  {inspectingPurchase.confirmedBy && (
                    <p>Confirmed By: {inspectingPurchase.confirmedBy}</p>
                  )}
                </div>
              </div>

              {status === 'REJECTED' && inspectingPurchase.rejectionReason && (
                <div className="rounded-xl border border-red-300 bg-red-50/70 dark:border-red-900 dark:bg-red-950/30 p-3 text-xs text-red-900 dark:text-red-200">
                  <strong>Rejection Reason:</strong> {inspectingPurchase.rejectionReason}
                </div>
              )}

              {canReceiveItems && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 rounded-xl px-3 py-2 border border-slate-200 dark:border-slate-700">
                  <span>
                    Select lines and adjust <strong>Accept Now</strong> quantities for partial delivery, or choose <strong>Accept All &amp; Post Stock</strong>.
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setReceiptLineDrafts(
                          inspectingPurchase.items.map((item) => {
                            const prevRec = Number(item.receivedQuantity ?? 0);
                            const rem = Math.max(0, Number((item.quantity - prevRec).toFixed(4)));
                            return {checked: rem > 0, receiveQty: String(rem)};
                          })
                        )
                      }
                      className="font-semibold text-[#2563EB] hover:underline"
                    >
                      Select All Remaining
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={() =>
                        setReceiptLineDrafts(
                          inspectingPurchase.items.map(() => ({checked: false, receiveQty: '0'}))
                        )
                      }
                      className="font-semibold text-slate-600 dark:text-slate-300 hover:underline"
                    >
                      Clear Selection
                    </button>
                  </div>
                </div>
              )}

              <div className="border border-[var(--brand-primary)] rounded-xl overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-[var(--brand-primary)]/30 text-black dark:text-white">
                    <tr>
                      {canReceiveItems && <th className="py-2 px-3 text-center">Accept</th>}
                      <th className="py-2 px-3 text-left">Material &amp; Category</th>
                      <th className="py-2 px-3 text-right">Ordered</th>
                      <th className="py-2 px-3 text-right">Already Rec.</th>
                      {canReceiveItems && (
                        <th className="py-2 px-3 text-right">Accept Now Qty</th>
                      )}
                      <th className="py-2 px-3 text-right">Unit Cost</th>
                      <th className="py-2 px-3 text-right">Line Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--brand-primary)]/20 text-black dark:text-white">
                    {inspectingPurchase.items.map((item, idx) => {
                      const prod = products.find((p) => p.id === item.productId);
                      const matName = item.materialName || prod?.name || item.productId || 'Material';
                      const matUnit = item.unit || prod?.unit || '';
                      const catName =
                        item.categoryName ||
                        categories.find((c) => c.id === (item.categoryId || prod?.categoryId))?.name;
                      const sku = item.sku || prod?.sku;
                      const prevRec =
                        status === 'RECEIVED' ? item.quantity : Number(item.receivedQuantity ?? 0);
                      const remaining = Math.max(0, Number((item.quantity - prevRec).toFixed(4)));
                      const draft = receiptLineDrafts[idx] || {
                        checked: remaining > 0,
                        receiveQty: String(remaining),
                      };
                      const effectiveQty = canReceiveItems
                        ? draft.checked && remaining > 0
                          ? Math.max(0, Math.min(remaining, Number(draft.receiveQty) || 0))
                          : 0
                        : item.quantity;
                      return (
                        <tr key={idx} className={remaining <= 0 && canReceiveItems ? 'opacity-60' : ''}>
                          {canReceiveItems && (
                            <td className="py-2 px-3 text-center">
                              <input
                                type="checkbox"
                                disabled={remaining <= 0}
                                checked={draft.checked && remaining > 0}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setReceiptLineDrafts((prev) =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? {
                                            checked,
                                            receiveQty: checked
                                              ? Number(row.receiveQty) > 0
                                                ? row.receiveQty
                                                : String(remaining)
                                              : '0',
                                          }
                                        : row
                                    )
                                  );
                                }}
                                aria-label={`Select ${matName} for receipt`}
                                className="rounded"
                              />
                            </td>
                          )}
                          <td className="py-2 px-3">
                            <div className="font-medium">{matName}</div>
                            <div className="text-[11px] opacity-75">
                              {catName || 'Raw Materials'}
                              {sku ? ` · ${sku}` : ''}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {item.quantity} {matUnit}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {prevRec} {matUnit}
                          </td>
                          {canReceiveItems && (
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {remaining > 0 ? (
                                <input
                                  type="number"
                                  min={0}
                                  max={remaining}
                                  step="any"
                                  disabled={!draft.checked}
                                  value={draft.receiveQty}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setReceiptLineDrafts((prev) =>
                                      prev.map((row, i) =>
                                        i === idx ? {...row, receiveQty: val} : row
                                      )
                                    );
                                  }}
                                  aria-label={`Quantity to accept for ${matName}`}
                                  className="w-24 px-2 py-1 text-right text-xs font-mono rounded-lg border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white disabled:opacity-40"
                                />
                              ) : (
                                <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                  Complete
                                </span>
                              )}
                            </td>
                          )}
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {item.unitCost.toLocaleString()} {currency}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                            {(effectiveQty * item.unitCost).toLocaleString()} {currency}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(inspectingPurchase.attachmentName || inspectingPurchase.attachmentDataUrl) && (
                <div className="rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50 dark:bg-slate-800/50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-black dark:text-white">
                  <div className="flex items-center gap-2 min-w-0">
                    <Paperclip className="w-4 h-4 shrink-0 text-[var(--brand-primary)]" />
                    <span className="truncate">
                      Attached Document:{' '}
                      <strong>{inspectingPurchase.attachmentName || 'Document'}</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setViewingAttachment({
                          name:
                            inspectingPurchase.attachmentName ||
                            `${inspectingPurchase.grnNumber}-attachment`,
                          dataUrl: inspectingPurchase.attachmentDataUrl,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--brand-primary)] text-xs font-semibold text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)]"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View
                    </button>
                    {inspectingPurchase.attachmentDataUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadAttachment(
                            inspectingPurchase.attachmentName ||
                              `${inspectingPurchase.grnNumber}-attachment`,
                            inspectingPurchase.attachmentDataUrl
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

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div className="text-xs text-black dark:text-white">
                  <p className="text-sm font-bold font-mono">
                    {canReceiveItems
                      ? `Posting Now: ${selectedTotalCost.toLocaleString()} ${currency}`
                      : `Total: ${inspectingPurchase.totalAmount.toLocaleString()} ${currency}`}
                  </p>
                  {canReceiveItems && (
                    <p className="text-[11px] font-mono text-slate-500">
                      GRN Full Order Total: {inspectingPurchase.totalAmount.toLocaleString()} {currency}
                    </p>
                  )}
                </div>
                {canReceiveItems && (
                  <div className="flex flex-wrap items-center gap-2">
                    {(status === 'PENDING_VERIFICATION' || status === 'VERIFIED') && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setRejectingPurchase(inspectingPurchase);
                          setRejectionReason('');
                        }}
                        className="px-3 py-2 text-xs font-semibold rounded-xl border border-red-300 text-red-600 dark:border-red-800 dark:text-red-400"
                      >
                        Reject
                      </button>
                    )}
                    {status === 'PENDING_VERIFICATION' && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleVerifyPurchase(inspectingPurchase)}
                        className="px-3 py-2 text-xs font-semibold rounded-xl border border-[#2563EB] text-[#2563EB]"
                      >
                        Verify Details
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleConfirmReceipt(inspectingPurchase, false)}
                      className="px-3.5 py-2 text-xs font-semibold rounded-xl border border-[var(--brand-primary)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)]"
                    >
                      Accept Selected / Partial
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleConfirmReceipt(inspectingPurchase, true)}
                      style={{backgroundColor: 'var(--brand-btn)'}}
                      className="px-4 py-2 text-xs font-semibold rounded-xl text-white"
                    >
                      Accept All &amp; Post Stock
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Reject Purchase Receipt Modal */}
      <Modal
        open={Boolean(rejectingPurchase)}
        onClose={() => setRejectingPurchase(null)}
        title={`Reject Stock Receipt — ${rejectingPurchase?.grnNumber}`}
        subtitle="Provide a clear reason (e.g. quantity mismatch, damaged goods, wrong branch). Stock will NOT be added."
        size="sm"
      >
        <form onSubmit={handleRejectPurchaseSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-black dark:text-white mb-1">
              Mandatory Rejection Reason
            </label>
            <textarea
              rows={3}
              required
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="Explain why the physical receipt was rejected..."
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRejectingPurchase(null)}
              className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold rounded-xl bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
            >
              {saving ? 'Rejecting...' : 'Confirm Rejection'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Receive Stock (GRN) Modal */}
      <Modal
        open={receiveOpen}
        onClose={() => setReceiveOpen(false)}
        title="Receive Stock (GRN / Supplier Intake)"
        subtitle="Record incoming raw material inventory with batch and expiry tracking."
        size="md"
      >
        <form onSubmit={handleReceive} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Receiving Type
              </label>
              <select
                value={receiveType}
                onChange={(e) => setReceiveType(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              >
                <option value="GRN_RECEIVE">GRN (Goods Receiving Note)</option>
                <option value="PURCHASE_RECEIVE">Purchase Receiving</option>
                <option value="SUPPLIER_RECEIVE">Supplier Receiving</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Reference / GRN #
              </label>
              <input
                type="text"
                required
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Raw Material
              </label>
              <select
                value={productId}
                onChange={(e) => {
                  setProductId(e.target.value);
                  const found = rawMaterialById.get(e.target.value);
                  if (found) setUnitCost(String(found.costPrice));
                }}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              >
                {rawMaterials.length === 0 ? (
                  <option value="">No raw materials registered</option>
                ) : (
                  rawMaterials.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {getCategoryName(p.categoryId)} ({p.unit})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Destination Branch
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
                Quantity Received
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Unit Cost ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Batch Number
              </label>
              <input
                type="text"
                value={batchNumber}
                onChange={(e) => setBatchNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Expiry Date (Optional)
              </label>
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-black dark:text-white mb-1">
              Notes
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Supplier delivery remarks"
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setReceiveOpen(false)}
              className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !productId || rawMaterials.length === 0}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-5 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Confirm GRN Intake'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Multi-Item Stock Out / Adjustment Modal */}
      <Modal
        open={outOpen}
        onClose={() => setOutOpen(false)}
        title="Stock Out / Adjustment"
        subtitle="Record internal consumption, damaged raw materials, expired write-offs, or inventory adjustments for one or more items."
        size="lg"
      >
        <form onSubmit={handleStockOut} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Branch
              </label>
              <select
                value={branchId}
                onChange={(e) => {
                  const nextBr = e.target.value;
                  setBranchId(nextBr);
                  const nextProds =
                    outType === 'ADJUSTMENT'
                      ? rawMaterials
                      : rawMaterials.filter((p) => (p.branchStocks?.[nextBr] ?? 0) > 0);
                  setOutItems((prev) =>
                    prev.map((line) =>
                      nextProds.some((p) => p.id === line.productId)
                        ? line
                        : {...line, productId: nextProds[0]?.id || ''}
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
                Outflow Reason Type
              </label>
              <select
                value={outType}
                onChange={(e) => {
                  const nextType = e.target.value;
                  setOutType(nextType);
                  const nextProds =
                    nextType === 'ADJUSTMENT'
                      ? rawMaterials
                      : rawMaterials.filter((p) =>
                          branchId ? (p.branchStocks?.[branchId] ?? 0) > 0 : p.currentQty > 0
                        );
                  setOutItems((prev) =>
                    prev.map((line) =>
                      nextProds.some((p) => p.id === line.productId)
                        ? line
                        : {...line, productId: nextProds[0]?.id || ''}
                    )
                  );
                }}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              >
                <option value="INTERNAL_CONSUMPTION">Internal Consumption</option>
                <option value="DAMAGE">Damage</option>
                <option value="EXPIRED">Expired Raw Material</option>
                <option value="ADJUSTMENT">Inventory Adjustment</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Reference
              </label>
              <input
                type="text"
                required
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-black dark:text-white">
                Stock Out Items ({outItems.length})
              </span>
              <button
                type="button"
                onClick={addOutItem}
                disabled={stockOutProducts.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-[var(--brand-primary)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)] disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                + Add Item
              </button>
            </div>

            <div className="space-y-2.5 max-h-[38vh] overflow-y-auto pr-1">
              {outItems.map((line, idx) => {
                const selectedProd = rawMaterialById.get(line.productId);
                const branchAvail = selectedProd?.branchStocks?.[branchId] ?? 0;
                const totalRequestedForMat = outItems
                  .filter((l) => l.productId === line.productId && line.productId)
                  .reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
                const overAvailable =
                  outType !== 'ADJUSTMENT' &&
                  Boolean(selectedProd) &&
                  totalRequestedForMat > branchAvail + 0.0001;
                return (
                  <div
                    key={line.key}
                    className={`rounded-xl border p-3 space-y-2 ${
                      overAvailable
                        ? 'border-red-400 bg-red-50/60 dark:border-red-700 dark:bg-red-950/30'
                        : 'border-[var(--brand-primary)]/40 bg-slate-50/70 dark:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold font-mono text-[var(--brand-primary)]">
                        Item #{outItems.length - idx}
                      </span>
                      {outItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setOutItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-8">
                        <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                          Raw Material *
                        </label>
                        <select
                          required
                          value={line.productId}
                          onChange={(e) =>
                            updateOutLine(idx, {productId: e.target.value})
                          }
                          className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                        >
                          {stockOutProducts.length === 0 ? (
                            <option value="">
                              No raw materials currently available in this branch
                            </option>
                          ) : (
                            stockOutProducts.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} · {getCategoryName(p.categoryId)} (
                                {p.branchStocks?.[branchId] ?? 0} {p.unit} in branch)
                              </option>
                            ))
                          )}
                        </select>
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                          Quantity Deducted {selectedProd ? `(${selectedProd.unit})` : ''} *
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={line.quantity}
                          onChange={(e) =>
                            updateOutLine(idx, {quantity: e.target.value})
                          }
                          className="w-full px-3 py-2 text-xs sm:text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                        />
                      </div>
                    </div>

                    {overAvailable && (
                      <p className="text-[11px] font-semibold text-[#EF4444]">
                        Total requested ({totalRequestedForMat} {selectedProd?.unit}) exceeds available branch stock ({branchAvail} {selectedProd?.unit}).
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-black dark:text-white mb-1">
              Explanation / Reason *
            </label>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why raw material stock is being removed"
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">
              {outItems.length} item(s) · Total Qty:{' '}
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {outItems
                  .reduce((s, it) => s + (Number(it.quantity) || 0), 0)
                  .toLocaleString(undefined, {maximumFractionDigits: 3})}
              </span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setOutOpen(false)}
                className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  saving ||
                  outItems.length === 0 ||
                  stockOutProducts.length === 0 ||
                  outItems.some((it) => !it.productId || Number(it.quantity) <= 0)
                }
                style={{backgroundColor: 'var(--brand-btn)'}}
                className="px-5 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50"
              >
                {saving
                  ? 'Recording...'
                  : `Confirm Stock Out (${outItems.length})`}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Multi-Item Branch Stock Transfer Modal */}
      <Modal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        title="Stock Transfer Between Stores"
        subtitle="Move one or more currently available raw materials securely between Guansa Ma'ed branches."
        size="lg"
      >
        <form onSubmit={handleTransfer} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                From Branch
              </label>
              <select
                value={fromBranchId}
                onChange={(e) => {
                  const nextFrom = e.target.value;
                  setFromBranchId(nextFrom);
                  const nextProds = rawMaterials.filter(
                    (p) => (p.branchStocks?.[nextFrom] ?? 0) > 0
                  );
                  setTransferItems((prev) =>
                    prev.map((line) =>
                      nextProds.some((p) => p.id === line.productId)
                        ? line
                        : {...line, productId: nextProds[0]?.id || ''}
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
                To Branch
              </label>
              <select
                value={toBranchId}
                onChange={(e) => setToBranchId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              >
                {allBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-black dark:text-white">
                Transfer Items ({transferItems.length})
              </span>
              <button
                type="button"
                onClick={addTransferItem}
                disabled={transferSourceProducts.length === 0}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-[var(--brand-primary)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)] disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                + Add Item
              </button>
            </div>

            <div className="space-y-2.5 max-h-[38vh] overflow-y-auto pr-1">
              {transferItems.map((line, idx) => {
                const selectedProd = rawMaterialById.get(line.productId);
                const sourceAvail = selectedProd?.branchStocks?.[fromBranchId] ?? 0;
                const totalRequestedForMat = transferItems
                  .filter((l) => l.productId === line.productId && line.productId)
                  .reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
                const overAvailable =
                  Boolean(selectedProd) && totalRequestedForMat > sourceAvail + 0.0001;
                return (
                  <div
                    key={line.key}
                    className={`rounded-xl border p-3 space-y-2 ${
                      overAvailable
                        ? 'border-red-400 bg-red-50/60 dark:border-red-700 dark:bg-red-950/30'
                        : 'border-[var(--brand-primary)]/40 bg-slate-50/70 dark:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold font-mono text-[var(--brand-primary)]">
                        Item #{transferItems.length - idx}
                      </span>
                      {transferItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setTransferItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-8">
                        <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                          Raw Material / Transfer Item *
                        </label>
                        <select
                          required
                          value={line.productId}
                          onChange={(e) =>
                            updateTransferLine(idx, {productId: e.target.value})
                          }
                          className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                        >
                          {transferSourceProducts.length === 0 ? (
                            <option value="">
                              No raw materials currently available in source branch
                            </option>
                          ) : (
                            transferSourceProducts.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} · {getCategoryName(p.categoryId)} (Avail:{' '}
                                {p.branchStocks[fromBranchId] ?? 0} {p.unit})
                              </option>
                            ))
                          )}
                        </select>
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                          Quantity to Transfer {selectedProd ? `(${selectedProd.unit})` : ''} *
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={line.quantity}
                          onChange={(e) =>
                            updateTransferLine(idx, {quantity: e.target.value})
                          }
                          className="w-full px-3 py-2 text-xs sm:text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                        />
                      </div>
                    </div>

                    {overAvailable && (
                      <p className="text-[11px] font-semibold text-[#EF4444]">
                        Total requested ({totalRequestedForMat} {selectedProd?.unit}) exceeds source branch availability ({sourceAvail} {selectedProd?.unit}).
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-black dark:text-white mb-1">
              Transfer Notes
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Weekly café replenishment"
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">
              {transferItems.length} item(s) · Total Qty:{' '}
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {transferItems
                  .reduce((s, it) => s + (Number(it.quantity) || 0), 0)
                  .toLocaleString(undefined, {maximumFractionDigits: 3})}
              </span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTransferOpen(false)}
                className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  saving ||
                  transferItems.length === 0 ||
                  transferSourceProducts.length === 0 ||
                  transferItems.some((it) => !it.productId || Number(it.quantity) <= 0)
                }
                style={{backgroundColor: 'var(--brand-btn)'}}
                className="px-5 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50"
              >
                {saving
                  ? 'Transferring...'
                  : `Execute Transfer (${transferItems.length})`}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Create Multi-Item Purchase Request Modal (Existing + New Raw Material + Optional Document) */}
      <Modal
        open={prModalOpen}
        onClose={() => setPrModalOpen(false)}
        title="Create Purchase Request (PRO / RFQ)"
        subtitle="Request one or more existing or new raw materials with optional supporting documentation for Purchasing Officer review."
        size="lg"
      >
        <form onSubmit={handleCreatePurchaseRequest} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Target Branch *
              </label>
              <select
                required
                value={prBranchId}
                onChange={(e) => setPrBranchId(e.target.value)}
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
                Optional Delivery End Date
              </label>
              <input
                type="date"
                value={prDeliveryEndDate}
                onChange={(e) => setPrDeliveryEndDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Request Date &amp; Time
              </label>
              <input
                type="text"
                readOnly
                value={new Date().toLocaleString()}
                className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50 dark:bg-slate-800/60 text-black dark:text-white"
              />
            </div>
          </div>

          {/* Requested Material Lines */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-black dark:text-white">
                Requested Raw Materials ({prItems.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  setPrItems((prev) => [buildBlankPrLine(prBranchId), ...prev])
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-[var(--brand-primary)] text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)]"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Material Line
              </button>
            </div>

            <div className="space-y-3 max-h-[42vh] overflow-y-auto pr-1">
              {prItems.map((line, idx) => {
                const selectedProd =
                  line.mode === 'EXISTING' ? rawMaterialById.get(line.productId) : undefined;
                return (
                  <div
                    key={idx}
                    className="rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50/70 dark:bg-slate-800/40 p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold font-mono text-[var(--brand-primary)]">
                          Item #{prItems.length - idx}
                        </span>
                        <div className="inline-flex rounded-lg border border-[var(--brand-primary)]/40 bg-white dark:bg-slate-900 p-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              const firstProd = rawMaterials[0];
                              updatePrLine(idx, {
                                mode: 'EXISTING',
                                productId: firstProd?.id || '',
                                materialName: firstProd?.name || '',
                                categoryId: firstProd?.categoryId || line.categoryId,
                                unit: firstProd?.unit || 'KG',
                                sku: firstProd?.sku || '',
                              });
                            }}
                            style={
                              line.mode === 'EXISTING'
                                ? {backgroundColor: 'var(--brand-primary)', color: '#ffffff'}
                                : undefined
                            }
                            className={`px-2.5 py-1 text-[11px] font-semibold rounded-md ${
                              line.mode === 'EXISTING' ? '' : 'text-black dark:text-white'
                            }`}
                          >
                            Existing Raw Material
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updatePrLine(idx, {
                                mode: 'NEW',
                                productId: '',
                                materialName: line.mode === 'NEW' ? line.materialName : '',
                                sku: '',
                                categoryId: line.categoryId || rawMaterialCategories[0]?.id || 'cat-raw',
                                unit: line.unit || 'KG',
                              })
                            }
                            style={
                              line.mode === 'NEW'
                                ? {backgroundColor: 'var(--brand-primary)', color: '#ffffff'}
                                : undefined
                            }
                            className={`px-2.5 py-1 text-[11px] font-semibold rounded-md ${
                              line.mode === 'NEW' ? '' : 'text-black dark:text-white'
                            }`}
                          >
                            New Raw Material
                          </button>
                        </div>
                      </div>

                      {prItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPrItems((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </div>

                    {line.mode === 'EXISTING' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-6">
                          <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                            Select Existing Raw Material *
                          </label>
                          <select
                            required
                            value={line.productId}
                            onChange={(e) => {
                              const prod = rawMaterialById.get(e.target.value);
                              updatePrLine(idx, {
                                productId: e.target.value,
                                materialName: prod?.name || '',
                                categoryId: prod?.categoryId || line.categoryId,
                                unit: prod?.unit || 'KG',
                                sku: prod?.sku || '',
                              });
                            }}
                            className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                          >
                            {rawMaterials.length === 0 ? (
                              <option value="">No raw materials registered (switch to New)</option>
                            ) : (
                              rawMaterials.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.sku} · Stock: {p.branchStocks?.[prBranchId] ?? 0}{' '}
                                  {p.unit})
                                </option>
                              ))
                            )}
                          </select>
                        </div>
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                            Requested Qty ({selectedProd?.unit || line.unit}) *
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            required
                            value={line.requestedQty}
                            onChange={(e) =>
                              updatePrLine(idx, {requestedQty: e.target.value})
                            }
                            className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                            Opt. Est. Price ({currency})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={line.estimatedUnitPrice}
                            onChange={(e) =>
                              updatePrLine(idx, {estimatedUnitPrice: e.target.value})
                            }
                            placeholder={
                              selectedProd ? `Last: ${selectedProd.costPrice}` : 'Optional'
                            }
                            className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-5">
                          <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                            New Raw Material Name *
                          </label>
                          <input
                            type="text"
                            required
                            value={line.materialName}
                            onChange={(e) =>
                              updatePrLine(idx, {materialName: e.target.value})
                            }
                            placeholder="e.g. Smoked Paprika"
                            className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                            Category *
                          </label>
                          <select
                            required
                            value={line.categoryId}
                            onChange={(e) =>
                              updatePrLine(idx, {categoryId: e.target.value})
                            }
                            className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                          >
                            {rawMaterialCategories.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-3">
                          <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                            Unit
                          </label>
                          <select
                            value={line.unit}
                            onChange={(e) => updatePrLine(idx, {unit: e.target.value})}
                            className="w-full px-3 py-2 text-xs rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                          >
                            {PR_UNIT_OPTIONS.map((u) => (
                              <option key={u} value={u}>
                                {u}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-6">
                          <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                            Qty *
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            required
                            value={line.requestedQty}
                            onChange={(e) =>
                              updatePrLine(idx, {requestedQty: e.target.value})
                            }
                            placeholder="e.g. 1000"
                            className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                          />
                        </div>
                        <div className="sm:col-span-6">
                          <label className="block text-[11px] font-semibold text-black dark:text-white mb-1">
                            Opt. Est. Price ({currency})
                          </label>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={line.estimatedUnitPrice}
                            onChange={(e) =>
                              updatePrLine(idx, {estimatedUnitPrice: e.target.value})
                            }
                            placeholder="Optional"
                            className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Request Notes
              </label>
              <input
                type="text"
                value={prNotes}
                onChange={(e) => setPrNotes(e.target.value)}
                placeholder="e.g. Urgent low-stock replenishment before weekend shift"
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Optional Document Attachment (PDF, Word, Excel, Image)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.gif,.webp"
                  onChange={handlePrAttachmentChange}
                  className="block w-full text-xs text-black dark:text-white file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-[var(--brand-primary)] file:text-xs file:font-semibold file:bg-white dark:file:bg-slate-800"
                />
                {prAttachmentName && (
                  <button
                    type="button"
                    onClick={() => {
                      setPrAttachmentName('');
                      setPrAttachmentDataUrl('');
                    }}
                    className="p-1.5 rounded-lg border border-red-300 text-red-600"
                    title="Remove attachment"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {prAttachmentName && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1 truncate">
                  Attached: {prAttachmentName}
                </p>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPrModalOpen(false)}
              className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || prItems.length === 0}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-5 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50"
            >
              {saving ? 'Submitting...' : 'Submit Purchase Request'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View Purchase Request Details & Print Modal */}
      <Modal
        open={Boolean(viewingPr)}
        onClose={() => setViewingPr(null)}
        title={`Purchase Request — ${viewingPr?.requestCode}`}
        subtitle={
          viewingPr
            ? `${PR_STATUS_META[viewingPr.status]?.label || viewingPr.status} · Branch: ${
                allBranches.find((b) => b.id === viewingPr.branchId)?.name || viewingPr.branchId
              }`
            : undefined
        }
        size="lg"
      >
        {viewingPr && (() => {
          const prLines =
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
                    estimatedUnitPrice: viewingPr.estimatedUnitPrice,
                  } as PurchaseRequestItem,
                ];
          return (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-[var(--brand-primary)]/40 p-3 text-xs text-black dark:text-white">
                <div className="space-y-1">
                  <p>
                    <strong>PRO / RFQ ID:</strong>{' '}
                    <span className="font-mono font-bold text-[#2563EB]">
                      {viewingPr.requestCode}
                    </span>
                  </p>
                  <p>
                    <strong>Created Date:</strong>{' '}
                    <span className="font-mono">
                      {new Date(viewingPr.createdAt).toLocaleString()}
                    </span>
                  </p>
                  <p>
                    <strong>Requested By:</strong> {viewingPr.requestedByName}
                  </p>
                  <p>
                    <strong>Delivery End Date:</strong>{' '}
                    <span className="font-mono">{viewingPr.deliveryEndDate || '—'}</span>
                  </p>
                </div>
                <div className="space-y-1 sm:text-right">
                  <p>
                    <strong>Status:</strong>{' '}
                    {PR_STATUS_META[viewingPr.status]?.label || viewingPr.status}
                  </p>
                  {viewingPr.reviewedByName && (
                    <p>
                      <strong>Reviewed By:</strong> {viewingPr.reviewedByName}
                      {viewingPr.reviewedAt
                        ? ` (${new Date(viewingPr.reviewedAt).toLocaleString()})`
                        : ''}
                    </p>
                  )}
                  {viewingPr.acceptedDeliveryDate && (
                    <p>
                      <strong>Accepted Delivery Date:</strong>{' '}
                      <span className="font-mono">{viewingPr.acceptedDeliveryDate}</span>
                    </p>
                  )}
                  {viewingPr.linkedGrnNumber && (
                    <p>
                      <strong>Linked GRN:</strong>{' '}
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        {viewingPr.linkedGrnNumber}
                      </span>
                      {viewingPr.purchasedByName ? ` (${viewingPr.purchasedByName})` : ''}
                    </p>
                  )}
                </div>
              </div>

              {(viewingPr.notes || viewingPr.reviewNotes) && (
                <div className="rounded-xl border border-[var(--brand-primary)]/30 bg-slate-50 dark:bg-slate-800/40 p-3 text-xs text-black dark:text-white space-y-1">
                  {viewingPr.notes && (
                    <p>
                      <strong>Request Notes:</strong> {viewingPr.notes}
                    </p>
                  )}
                  {viewingPr.reviewNotes && (
                    <p>
                      <strong>Purchasing Officer Notes:</strong> {viewingPr.reviewNotes}
                    </p>
                  )}
                </div>
              )}

              <div className="rounded-xl border border-[var(--brand-primary)] overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-[var(--brand-primary)]/30 text-black dark:text-white">
                    <tr>
                      <th className="py-2 px-3 text-left">#</th>
                      <th className="py-2 px-3 text-left">Material &amp; Source</th>
                      <th className="py-2 px-3 text-left">Category</th>
                      <th className="py-2 px-3 text-right">Requested Qty</th>
                      <th className="py-2 px-3 text-right">Accepted Qty</th>
                      <th className="py-2 px-3 text-right">Est. Price</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--brand-primary)]/20 text-black dark:text-white">
                    {prLines.map((it, idx) => (
                      <tr key={it.id || idx}>
                        <td className="py-2 px-3 font-mono">{idx + 1}</td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-1.5 font-semibold">
                            <span>{it.materialName}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                it.isNewMaterial || !it.productId
                                  ? 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300'
                                  : 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300'
                              }`}
                            >
                              {it.isNewMaterial || !it.productId ? 'New' : 'Existing'}
                            </span>
                          </div>
                          {it.sku && (
                            <div className="text-[11px] font-mono opacity-75">SKU: {it.sku}</div>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          {it.categoryName || getCategoryName(it.categoryId)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {it.requestedQty} {it.unit}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                          {viewingPr.status === 'PENDING' ? (
                            <span className="opacity-60">Pending</span>
                          ) : it.accepted === false ? (
                            <span className="text-red-600 dark:text-red-400">Declined</span>
                          ) : (
                            <span className="text-emerald-700 dark:text-emerald-400">
                              {it.acceptedQty ?? it.requestedQty} {it.unit}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {it.estimatedUnitPrice !== undefined
                            ? `${it.estimatedUnitPrice.toLocaleString()} ${currency}/${it.unit}`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(viewingPr.attachmentName || viewingPr.attachmentDataUrl) && (
                <div className="rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50 dark:bg-slate-800/50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-black dark:text-white">
                  <div className="flex items-center gap-2 min-w-0">
                    <Paperclip className="w-4 h-4 shrink-0 text-[var(--brand-primary)]" />
                    <span className="truncate">
                      Attached Document:{' '}
                      <strong>{viewingPr.attachmentName || 'Document'}</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setViewingAttachment({
                          name: viewingPr.attachmentName || `${viewingPr.requestCode}-doc`,
                          dataUrl: viewingPr.attachmentDataUrl,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--brand-primary)] text-xs font-semibold text-[var(--brand-primary)] hover:bg-[var(--brand-primary-soft)]"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View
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
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-white hover:opacity-95"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div className="flex items-center gap-2">
                  {viewingPr.status === 'PENDING' && canReviewPurchaseRequest && (
                    <button
                      type="button"
                      onClick={() => {
                        setViewingPr(null);
                        navigate('/purchases?tab=requests');
                      }}
                      style={{backgroundColor: 'var(--brand-btn)'}}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-semibold text-white hover:opacity-95"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      Review in Purchases &gt; Purchase Requests
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setViewingPr(null)}
                    className="px-4 py-2 text-xs font-semibold rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePrintSinglePr(viewingPr)}
                    style={{backgroundColor: 'var(--brand-btn)'}}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl text-white hover:opacity-95"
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

      {/* Review Purchase Request Modal (Selective Item Accept with Qty / Reject by Purchase Officer) */}
      <Modal
        open={Boolean(reviewingPr)}
        onClose={() => setReviewingPr(null)}
        title={`${
          reviewDecision === 'ACCEPTED' ? 'Accept' : 'Reject'
        } Purchase Request — ${reviewingPr?.requestCode}`}
        subtitle={
          reviewingPr
            ? `${reviewItemChoices.length} material line(s) requested by ${reviewingPr.requestedByName}`
            : undefined
        }
        size={reviewDecision === 'ACCEPTED' ? 'lg' : 'sm'}
      >
        {reviewingPr && (
          <form onSubmit={handleReviewPurchaseRequest} className="space-y-4">
            <div className="rounded-xl border border-[var(--brand-primary)]/40 p-3 text-xs text-black dark:text-white flex flex-wrap items-center justify-between gap-2">
              <div>
                <p>
                  Requested At:{' '}
                  <span className="font-mono">
                    {new Date(reviewingPr.createdAt).toLocaleString()}
                  </span>
                </p>
                {reviewingPr.deliveryEndDate && (
                  <p>
                    Requested Delivery End Date:{' '}
                    <strong className="font-mono">{reviewingPr.deliveryEndDate}</strong>
                  </p>
                )}
              </div>
              {reviewingPr.attachmentName && (
                <button
                  type="button"
                  onClick={() =>
                    setViewingAttachment({
                      name: reviewingPr.attachmentName || `${reviewingPr.requestCode}-doc`,
                      dataUrl: reviewingPr.attachmentDataUrl,
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--brand-primary)] text-xs font-semibold text-[var(--brand-primary)]"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  View Attached Document
                </button>
              )}
            </div>

            {reviewDecision === 'ACCEPTED' && (
              <>
                <div className="rounded-xl border border-[var(--brand-primary)] overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="border-b border-[var(--brand-primary)]/30 text-black dark:text-white">
                      <tr>
                        <th className="py-2 px-3 text-left">Accept</th>
                        <th className="py-2 px-3 text-left">Material</th>
                        <th className="py-2 px-3 text-right">Requested Qty</th>
                        <th className="py-2 px-3 text-right">Accepted Qty *</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--brand-primary)]/20 text-black dark:text-white">
                      {reviewItemChoices.map((choice, idx) => (
                        <tr key={choice.id || idx}>
                          <td className="py-2 px-3">
                            <input
                              type="checkbox"
                              checked={choice.accepted}
                              onChange={(e) =>
                                setReviewItemChoices((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? {...row, accepted: e.target.checked} : row
                                  )
                                )
                              }
                              className="h-4 w-4 rounded border-[var(--brand-primary)]"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-semibold flex items-center gap-1.5">
                              <span>{choice.materialName}</span>
                              {choice.isNewMaterial && (
                                <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 text-[10px]">
                                  New
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right font-mono">
                            {choice.requestedQty} {choice.unit}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              disabled={!choice.accepted}
                              value={choice.acceptedQty}
                              onChange={(e) =>
                                setReviewItemChoices((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? {...row, acceptedQty: e.target.value} : row
                                  )
                                )
                              }
                              className="w-28 px-2.5 py-1 text-right font-mono text-xs rounded-lg border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white disabled:opacity-40"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                    Accepted Delivery Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={acceptedDeliveryDate}
                    onChange={(e) => setAcceptedDeliveryDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Review Notes {reviewDecision === 'REJECTED' ? '(Recommended)' : '(Optional)'}
              </label>
              <textarea
                rows={2}
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder={
                  reviewDecision === 'ACCEPTED'
                    ? 'Supplier confirmation / delivery schedule...'
                    : 'Reason for rejecting request...'
                }
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReviewingPr(null)}
                className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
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
                className={`px-4 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50 ${
                  reviewDecision === 'REJECTED' ? 'bg-red-600 hover:bg-red-700' : ''
                }`}
              >
                {saving
                  ? 'Saving...'
                  : reviewDecision === 'ACCEPTED'
                  ? 'Confirm Accept Selected Items'
                  : 'Confirm Reject Request'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Inventory Officer: Approve / Reject Sales Officer Raw Material Request Modal */}
      <Modal
        open={Boolean(reviewingRmReq)}
        onClose={() => setReviewingRmReq(null)}
        title={
          rmReviewDecision === 'APPROVED'
            ? `Approve & Issue Raw Material — ${reviewingRmReq?.requestCode}`
            : `Reject Raw Material Request — ${reviewingRmReq?.requestCode}`
        }
        subtitle={
          reviewingRmReq
            ? `Requested by ${reviewingRmReq.requestedByName} (${reviewingRmReq.requestedQty} ${reviewingRmReq.unit})`
            : undefined
        }
        size="sm"
      >
        {reviewingRmReq && (
          <form onSubmit={handleRmReviewSubmit} className="space-y-4">
            <div className="rounded-xl border border-[var(--brand-primary)]/40 bg-slate-50/70 dark:bg-slate-800/50 p-3 text-xs space-y-1 text-black dark:text-white">
              <div>
                Material:{' '}
                <strong>
                  {products.find((p) => p.id === reviewingRmReq.productId)?.name ||
                    reviewingRmReq.productId}
                </strong>
              </div>
              <div>
                Source Branch:{' '}
                <strong>
                  {allBranches.find((b) => b.id === reviewingRmReq.branchId)?.name ||
                    reviewingRmReq.branchId}
                </strong>
              </div>
              <div>
                Branch Warehouse Stock Available:{' '}
                <strong className="font-mono">
                  {products.find((p) => p.id === reviewingRmReq.productId)?.branchStocks?.[
                    reviewingRmReq.branchId
                  ] ?? 0}{' '}
                  {reviewingRmReq.unit}
                </strong>
              </div>
            </div>

            {rmReviewDecision === 'APPROVED' && (
              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Approved Issue Quantity ({reviewingRmReq.unit}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={rmReviewQty}
                  onChange={(e) => setRmReviewQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Inventory Officer Notes
              </label>
              <input
                type="text"
                value={rmReviewNotes}
                onChange={(e) => setRmReviewNotes(e.target.value)}
                placeholder={
                  rmReviewDecision === 'APPROVED'
                    ? 'Issued from warehouse stock'
                    : 'Reason for rejecting request'
                }
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReviewingRmReq(null)}
                className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                style={{
                  backgroundColor:
                    rmReviewDecision === 'APPROVED' ? 'var(--brand-btn)' : '#dc2626',
                }}
                className="px-5 py-2 text-sm font-semibold rounded-xl text-white disabled:opacity-50"
              >
                {saving
                  ? 'Processing...'
                  : rmReviewDecision === 'APPROVED'
                  ? 'Confirm & Issue Stock'
                  : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reverse Approved Raw Material Request Modal (Privileged) */}
      <Modal
        open={Boolean(reversingRmReq)}
        onClose={() => setReversingRmReq(null)}
        title={`Reverse Approved Request — ${reversingRmReq?.requestCode}`}
        subtitle="Unconsumed allocated stock returns to branch warehouse stock and logs to Audit Trail."
        size="sm"
      >
        {reversingRmReq && (() => {
          const linkedAlloc = allocations.find(
            (a) => a.id === reversingRmReq.allocationId || a.requisitionId === reversingRmReq.id
          );
          const returnable = linkedAlloc
            ? linkedAlloc.status === 'ACTIVE'
              ? Math.max(0, Number((linkedAlloc.allocatedQty - linkedAlloc.usedQty).toFixed(4)))
              : 0
            : Number(reversingRmReq.approvedQty ?? reversingRmReq.requestedQty);
          return (
            <form onSubmit={handleRmReverseSubmit} className="space-y-4">
              <div className="rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800/50 p-3 text-xs space-y-1 text-black dark:text-white">
                <div>
                  Issued to: <strong>{reversingRmReq.requestedByName}</strong>
                </div>
                <div>
                  Approved Qty:{' '}
                  <strong className="font-mono">
                    {reversingRmReq.approvedQty} {reversingRmReq.unit}
                  </strong>
                  {linkedAlloc && (
                    <span className="ml-2 font-mono">
                      (Used in POS: {linkedAlloc.usedQty} {reversingRmReq.unit})
                    </span>
                  )}
                </div>
                <div className="text-purple-700 dark:text-purple-300 font-semibold">
                  Stock returned to branch warehouse: {returnable} {reversingRmReq.unit}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Reversal Reason *
                </label>
                <input
                  type="text"
                  required
                  value={rmReverseReason}
                  onChange={(e) => setRmReverseReason(e.target.value)}
                  placeholder="e.g. Incorrect quantity issued or cancelled shift"
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReversingRmReq(null)}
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

      {/* Edit Approved Raw Material Request Modal (Privileged) */}
      <Modal
        open={Boolean(editingApprovedRmReq)}
        onClose={() => setEditingApprovedRmReq(null)}
        title={`Edit Approved Request — ${editingApprovedRmReq?.requestCode}`}
        subtitle="Adjust approved quantity, material, or branch. Branch warehouse and salesperson balances reconcile automatically."
        size="md"
      >
        {editingApprovedRmReq && (() => {
          const linkedAlloc = allocations.find(
            (a) =>
              a.id === editingApprovedRmReq.allocationId ||
              a.requisitionId === editingApprovedRmReq.id
          );
          const posUsedQty = linkedAlloc?.usedQty ?? 0;
          const lockedMaterialOrBranch = posUsedQty > 0;
          const selectedProd = products.find((p) => p.id === editApprovedRmProductId);
          return (
            <form onSubmit={handleRmEditApprovedSubmit} className="space-y-4">
              {lockedMaterialOrBranch && (
                <div className="rounded-xl border border-amber-300 bg-amber-50/80 dark:border-amber-800 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200">
                  POS sales have already consumed{' '}
                  <strong className="font-mono">
                    {posUsedQty} {editingApprovedRmReq.unit}
                  </strong>{' '}
                  from this allocation. Approved quantity must remain at least{' '}
                  <strong className="font-mono">
                    {posUsedQty} {editingApprovedRmReq.unit}
                  </strong>
                  .
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Raw Material
                </label>
                <select
                  required
                  disabled={lockedMaterialOrBranch}
                  value={editApprovedRmProductId}
                  onChange={(e) => setEditApprovedRmProductId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white disabled:opacity-60"
                >
                  {rawMaterials.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.unit}) — Branch Stock: {p.branchStocks?.[editApprovedRmBranchId] ?? 0} {p.unit}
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
                    value={editApprovedRmBranchId}
                    onChange={(e) => setEditApprovedRmBranchId(e.target.value)}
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
                    Approved Quantity ({selectedProd?.unit || editingApprovedRmReq.unit})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={Math.max(0.01, posUsedQty)}
                    required
                    value={editApprovedRmQty}
                    onChange={(e) => setEditApprovedRmQty(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                  Inventory / Admin Notes
                </label>
                <input
                  type="text"
                  value={editApprovedRmNotes}
                  onChange={(e) => setEditApprovedRmNotes(e.target.value)}
                  placeholder="Reason for adjusting approved quantity"
                  className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingApprovedRmReq(null)}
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

      {/* Isolated Single PRO / RFQ Print Document */}
      {printingPr &&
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
                <p className="text-sm font-bold">PURCHASE REQUEST ORDER (PRO / RFQ)</p>
                <p className="font-semibold text-[#2563EB]">{printingPr.requestCode}</p>
                <p>Created: {new Date(printingPr.createdAt).toLocaleString()}</p>
                <p>Status: {PR_STATUS_META[printingPr.status]?.label || printingPr.status}</p>
              </div>
            </div>

            <div className="flex justify-between text-xs border-b border-slate-300 pb-3">
              <div>
                <p>
                  <strong>Target Branch:</strong>{' '}
                  {allBranches.find((b) => b.id === printingPr.branchId)?.name ||
                    printingPr.branchId}
                </p>
                <p>
                  <strong>Requested By (Inventory Officer):</strong> {printingPr.requestedByName}
                </p>
                <p>
                  <strong>Delivery End Date:</strong> {printingPr.deliveryEndDate || '—'}
                </p>
              </div>
              <div className="text-right">
                {printingPr.reviewedByName && (
                  <p>
                    <strong>Reviewed By:</strong> {printingPr.reviewedByName}
                  </p>
                )}
                {printingPr.acceptedDeliveryDate && (
                  <p>
                    <strong>Accepted Delivery:</strong> {printingPr.acceptedDeliveryDate}
                  </p>
                )}
                {printingPr.linkedGrnNumber && (
                  <p>
                    <strong>Linked GRN:</strong> {printingPr.linkedGrnNumber}
                  </p>
                )}
              </div>
            </div>

            <table className="w-full text-xs border-collapse border border-slate-300">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300">
                  <th className="py-2 px-3 text-left">#</th>
                  <th className="py-2 px-3 text-left">Material &amp; Type</th>
                  <th className="py-2 px-3 text-left">Category</th>
                  <th className="py-2 px-3 text-right">Requested Qty</th>
                  <th className="py-2 px-3 text-right">Accepted Qty</th>
                  <th className="py-2 px-3 text-right">Est. Unit Price</th>
                </tr>
              </thead>
              <tbody>
                {(printingPr.items && printingPr.items.length > 0
                  ? printingPr.items
                  : [
                      {
                        id: `${printingPr.id}-0`,
                        isNewMaterial: !printingPr.productId,
                        productId: printingPr.productId,
                        materialName: printingPr.materialName,
                        sku: printingPr.sku,
                        categoryId: printingPr.categoryId,
                        unit: printingPr.unit,
                        requestedQty: printingPr.requestedQty,
                        estimatedUnitPrice: printingPr.estimatedUnitPrice,
                      } as PurchaseRequestItem,
                    ]
                ).map((it, idx) => (
                  <tr key={it.id || idx} className="border-b border-slate-200">
                    <td className="py-2 px-3 font-mono">{idx + 1}</td>
                    <td className="py-2 px-3">
                      <div className="font-medium">
                        {it.materialName} ({it.isNewMaterial || !it.productId ? 'New' : 'Existing'})
                      </div>
                      {it.sku && <div className="text-[10px] text-slate-600">{it.sku}</div>}
                    </td>
                    <td className="py-2 px-3">
                      {it.categoryName || getCategoryName(it.categoryId)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {it.requestedQty} {it.unit}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">
                      {printingPr.status === 'PENDING'
                        ? '—'
                        : it.accepted === false
                        ? 'Declined'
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

            {printingPr.notes && (
              <p className="text-xs">
                <strong>Request Notes:</strong> {printingPr.notes}
              </p>
            )}
            {printingPr.reviewNotes && (
              <p className="text-xs">
                <strong>Purchasing Review Notes:</strong> {printingPr.reviewNotes}
              </p>
            )}
          </div>,
          document.body
        )}

      <AttachmentViewerModal
        open={Boolean(viewingAttachment)}
        onClose={() => setViewingAttachment(null)}
        attachmentName={viewingAttachment?.name}
        attachmentDataUrl={viewingAttachment?.dataUrl}
      />
    </div>
  );
};
