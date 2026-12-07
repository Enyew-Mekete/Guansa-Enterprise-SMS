import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Boxes,
  CheckCircle2,
  ChefHat,
  DollarSign,
  FileSpreadsheet,
  GitCompareArrows,
  Landmark,
  Percent,
  Receipt,
  Search,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {TrendBarChart} from '../components/charts/ThemeCharts.tsx';
import {
  BranchFilterSelect,
  hasProductInBranch,
  matchesAuditLogBranchScope,
  useBranchFilter,
} from '../components/ui/BranchFilterSelect.tsx';
import {
  ErpEmptyState,
  ErpKpiCard,
  ErpPageHeader,
  ErpSectionHeader,
  SortableTh,
  useSortableData,
} from '../components/ui/ErpPrimitives.tsx';
import {ExportToolbar} from '../components/ui/ExportToolbar.tsx';
import {
  TablePaginationBar,
  useTablePagination,
} from '../components/ui/TablePagination.tsx';

type ReportType =
  | 'pnl'
  | 'inventory'
  | 'sales'
  | 'purchase'
  | 'variance'
  | 'recipes'
  | 'userActivity'
  | 'audit';

export const ReportsPage: React.FC = () => {
  const {data, allowedBranches, hasAllBranches} = useAuth();
  const {branchFilter, setBranchFilter, effectiveAllowedBranchIds} = useBranchFilter();
  const [searchParams] = useSearchParams();

  const [reportType, setReportType] = useState<ReportType>(() => {
    const t = searchParams.get('tab');
    return t === 'variance' || t === 'recipes' || t === 'inventory' || t === 'sales' || t === 'purchase' || t === 'userActivity' || t === 'audit'
      ? t
      : 'pnl';
  });
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [productFilter, setProductFilter] = useState('ALL');
  const [userFilter, setUserFilter] = useState('ALL');
  const [tableSearch, setTableSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(() => {
    const s = searchParams.get('status');
    return s === 'LOSS' || s === 'NORMAL' || s === 'MORE' || s === 'ACTIVE' || s === 'CLOSED'
      ? s
      : 'ALL';
  });

  const products = data?.products || [];
  const categories = data?.categories || [];
  const sales = data?.sales || [];
  const purchases = data?.purchases || [];
  const users = data?.users || [];
  const auditLogs = data?.auditLogs || [];
  const movements = data?.movements || [];
  const branches = data?.branches || [];
  const allocations = data?.allocations || [];
  const currency = data?.config?.company?.currency || 'ETB';

  useEffect(() => {
    const t = searchParams.get('tab');
    if (
      t === 'pnl' ||
      t === 'inventory' ||
      t === 'sales' ||
      t === 'purchase' ||
      t === 'variance' ||
      t === 'recipes' ||
      t === 'userActivity' ||
      t === 'audit'
    ) {
      setReportType(t);
    }
    const s = searchParams.get('status');
    if (s === 'LOSS' || s === 'NORMAL' || s === 'MORE' || s === 'ACTIVE' || s === 'CLOSED' || s === 'ALL') {
      setStatusFilter(s);
    }
  }, [searchParams]);

  const matchesBranch = useCallback(
    (bId: string) => {
      if (branchFilter !== 'ALL') return bId === branchFilter;
      return hasAllBranches || effectiveAllowedBranchIds.has(bId);
    },
    [branchFilter, hasAllBranches, effectiveAllowedBranchIds]
  );

  const getProductQty = useCallback(
    (p: (typeof products)[number]) => {
      if (branchFilter !== 'ALL') return p.branchStocks?.[branchFilter] ?? 0;
      if (hasAllBranches) return p.currentQty;
      return allowedBranches.reduce((sum, b) => sum + (p.branchStocks?.[b.id] ?? 0), 0);
    },
    [branchFilter, hasAllBranches, allowedBranches]
  );

  const inDateRange = useCallback(
    (iso: string) => {
      const d = iso.slice(0, 10);
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      return true;
    },
    [startDate, endDate]
  );

  // Filtered Sales
  const filteredSales = useMemo(() => {
    return sales.filter((s) => {
      if (!inDateRange(s.createdAt)) return false;
      if (!matchesBranch(s.branchId)) return false;
      if (userFilter !== 'ALL' && s.createdBy !== userFilter) return false;
      if (productFilter !== 'ALL' && !s.items.some((i) => i.productId === productFilter)) {
        return false;
      }
      if (categoryFilter !== 'ALL') {
        const matchCat = s.items.some((i) => {
          const p = products.find((x) => x.id === i.productId);
          return p?.categoryId === categoryFilter;
        });
        if (!matchCat) return false;
      }
      return true;
    });
  }, [sales, inDateRange, matchesBranch, userFilter, productFilter, categoryFilter, products]);

  // Filtered Purchases
  const filteredPurchases = useMemo(() => {
    return purchases.filter((p) => {
      if (!inDateRange(p.purchaseDate || p.createdAt)) return false;
      if (!matchesBranch(p.branchId)) return false;
      if (userFilter !== 'ALL' && p.createdBy !== userFilter) return false;
      if (productFilter !== 'ALL' && !p.items.some((i) => i.productId === productFilter)) {
        return false;
      }
      if (categoryFilter !== 'ALL') {
        const matchCat = p.items.some((i) => {
          const catId =
            i.categoryId || products.find((x) => x.id === i.productId)?.categoryId;
          return catId === categoryFilter;
        });
        if (!matchCat) return false;
      }
      return true;
    });
  }, [purchases, inDateRange, matchesBranch, userFilter, productFilter, categoryFilter, products]);

  const scopedProducts = useMemo(() => {
    return products.filter((p) => {
      if (branchFilter !== 'ALL') return hasProductInBranch(p, branchFilter);
      if (hasAllBranches) return true;
      return allowedBranches.some((b) => hasProductInBranch(p, b.id));
    });
  }, [products, branchFilter, hasAllBranches, allowedBranches]);

  useEffect(() => {
    if (productFilter !== 'ALL' && !scopedProducts.some((p) => p.id === productFilter)) {
      setProductFilter('ALL');
    }
  }, [productFilter, scopedProducts]);

  // Filtered Inventory (Raw Materials only, matching Inventory module)
  const filteredInventory = useMemo(() => {
    return scopedProducts.filter((p) => {
      if (p.isFinishedGood) return false;
      const qty = getProductQty(p);
      if (categoryFilter !== 'ALL' && p.categoryId !== categoryFilter) return false;
      if (productFilter !== 'ALL' && p.id !== productFilter) return false;
      if (statusFilter === 'LOW' && qty > p.reorderLevel) return false;
      if (statusFilter === 'HEALTHY' && qty <= p.reorderLevel) return false;
      return true;
    });
  }, [scopedProducts, getProductQty, categoryFilter, productFilter, statusFilter]);

  // Scoped Users
  const scopedUsers = useMemo(() => {
    return users.filter((u) => {
      if (branchFilter !== 'ALL') {
        return (
          u.branchId === branchFilter ||
          (u.branchAccessMode === 'SELECTED' &&
            Array.isArray(u.allowedBranchIds) &&
            u.allowedBranchIds.includes(branchFilter))
        );
      }
      if (hasAllBranches) return true;
      return (
        effectiveAllowedBranchIds.has(u.branchId) ||
        (u.branchAccessMode === 'SELECTED' &&
          Array.isArray(u.allowedBranchIds) &&
          u.allowedBranchIds.some((id) => effectiveAllowedBranchIds.has(id)))
      );
    });
  }, [users, branchFilter, hasAllBranches, effectiveAllowedBranchIds]);

  // Filtered Audit
  const filteredAudit = useMemo(() => {
    const userById = new Map(users.map((u) => [u.id, u]));
    return auditLogs.filter((a) => {
      if (!inDateRange(a.createdAt)) return false;
      if (userFilter !== 'ALL' && a.actorName !== userFilter) return false;
      return matchesAuditLogBranchScope({
        log: a,
        branchFilter,
        hasAllBranches,
        effectiveAllowedBranchIds,
        branches,
        userById,
      });
    });
  }, [auditLogs, inDateRange, userFilter, branchFilter, hasAllBranches, effectiveAllowedBranchIds, branches, users]);

  // Filtered Allocations & Variance (Loss / Normal / More)
  const filteredAllocations = useMemo(() => {
    return allocations.filter((a) => {
      if (!inDateRange(a.closedAt || a.createdAt)) return false;
      if (!matchesBranch(a.branchId)) return false;
      const prod = products.find((x) => x.id === a.productId && !x.deletedAt);
      if (!prod || !hasProductInBranch(prod, a.branchId)) return false;
      if (userFilter !== 'ALL' && a.salesPersonName !== userFilter) return false;
      if (productFilter !== 'ALL' && a.productId !== productFilter) return false;
      if (categoryFilter !== 'ALL' && prod.categoryId !== categoryFilter) {
        return false;
      }
      if (statusFilter === 'LOSS' || statusFilter === 'MORE' || statusFilter === 'NORMAL') {
        if (a.varianceStatus !== statusFilter) return false;
      } else if (statusFilter === 'ACTIVE' || statusFilter === 'CLOSED') {
        if (a.status !== statusFilter) return false;
      }
      return true;
    });
  }, [allocations, inDateRange, matchesBranch, userFilter, productFilter, categoryFilter, products, statusFilter]);

  const varianceSummary = useMemo(() => {
    let lossCount = 0;
    let lossValue = 0;
    let moreCount = 0;
    let moreValue = 0;
    let normalCount = 0;
    for (const a of filteredAllocations) {
      if (a.varianceStatus === 'LOSS') {
        lossCount++;
        lossValue += a.varianceAmount || 0;
      } else if (a.varianceStatus === 'MORE') {
        moreCount++;
        moreValue += a.varianceAmount || 0;
      } else {
        normalCount++;
      }
    }
    return {
      total: filteredAllocations.length,
      lossCount,
      lossValue: Number(lossValue.toFixed(2)),
      moreCount,
      moreValue: Number(moreValue.toFixed(2)),
      normalCount,
    };
  }, [filteredAllocations]);

  // Filtered Recipe & Production Consumption Movements
  const filteredRecipeMovements = useMemo(() => {
    return movements.filter((m) => {
      const isRecipeOrProd = m.type === 'RECIPE_CONSUMPTION' || m.reference.startsWith('PRD-');
      if (!isRecipeOrProd) return false;
      if (!inDateRange(m.createdAt)) return false;
      if (!matchesBranch(m.branchId)) return false;
      if (userFilter !== 'ALL' && m.actorName !== userFilter) return false;
      if (productFilter !== 'ALL' && m.productId !== productFilter) return false;
      if (categoryFilter !== 'ALL') {
        const p = products.find((x) => x.id === m.productId);
        if (p?.categoryId !== categoryFilter) return false;
      }
      return true;
    });
  }, [movements, inDateRange, matchesBranch, userFilter, productFilter, categoryFilter, products]);

  const recipeSummary = useMemo(() => {
    let productionRuns = 0;
    let posDeductions = 0;
    let ingredientCostConsumed = 0;
    for (const m of filteredRecipeMovements) {
      const p = products.find((x) => x.id === m.productId);
      if (m.reference.startsWith('PRD-') && m.quantity > 0) {
        productionRuns++;
      }
      if (m.type === 'RECIPE_CONSUMPTION' && m.reference.startsWith('INV-')) {
        posDeductions++;
      }
      if (m.type === 'RECIPE_CONSUMPTION') {
        ingredientCostConsumed += Math.abs(m.quantity) * (p?.costPrice || 0);
      }
    }
    return {
      productionRuns,
      posDeductions,
      ingredientCostConsumed: Number(ingredientCostConsumed.toFixed(2)),
      totalEvents: filteredRecipeMovements.length,
    };
  }, [filteredRecipeMovements, products]);

  // Financial P&L + Discount Analytics Metrics
  const pnlSummary = useMemo(() => {
    const grossRevenue = filteredSales.reduce((s, x) => s + x.subtotal, 0);
    let percentageDiscounts = 0;
    let percentageCount = 0;
    let fixedDiscounts = 0;
    let fixedCount = 0;

    for (const s of filteredSales) {
      const amt = s.discountAmount ?? s.discount ?? 0;
      if (amt <= 0) continue;
      if (s.discountType === 'PERCENTAGE') {
        percentageDiscounts += amt;
        percentageCount++;
      } else {
        fixedDiscounts += amt;
        fixedCount++;
      }
    }

    const discounts = Number((percentageDiscounts + fixedDiscounts).toFixed(2));
    const netRevenue = Number((grossRevenue - discounts).toFixed(2));
    const taxCollected = filteredSales.reduce((s, x) => s + x.tax, 0);
    const totalCogs = filteredSales.reduce((s, x) => s + x.totalCogs, 0);
    const purchaseSpend = filteredPurchases
      .filter((p) => {
        const st = p.status || 'RECEIVED';
        return st === 'RECEIVED' || st === 'PARTIALLY_RECEIVED';
      })
      .reduce((s, x) => {
        if ((x.status || 'RECEIVED') === 'RECEIVED') {
          return s + x.totalAmount;
        }
        const partialSum = x.items.reduce(
          (ls, it) => ls + Number(it.receivedQuantity ?? 0) * Number(it.unitCost || 0),
          0
        );
        return s + partialSum;
      }, 0);
    const wastageLoss = movements
      .filter(
        (m) =>
          (m.type === 'DAMAGE' || m.type === 'EXPIRED') &&
          matchesBranch(m.branchId) &&
          inDateRange(m.createdAt)
      )
      .reduce((s, m) => {
        const p = products.find((x) => x.id === m.productId);
        return s + Math.abs(m.quantity) * (p?.costPrice || 0);
      }, 0);
    const grossProfit = netRevenue - totalCogs;
    const netOperatingProfit = grossProfit - wastageLoss;
    const marginPct = netRevenue > 0 ? (netOperatingProfit / netRevenue) * 100 : 0;

    return {
      grossRevenue,
      discounts,
      percentageDiscounts: Number(percentageDiscounts.toFixed(2)),
      percentageCount,
      fixedDiscounts: Number(fixedDiscounts.toFixed(2)),
      fixedCount,
      netRevenue,
      taxCollected,
      totalCogs,
      purchaseSpend,
      wastageLoss,
      grossProfit,
      netOperatingProfit,
      marginPct,
    };
  }, [filteredSales, filteredPurchases, movements, products, matchesBranch, inDateRange]);

  // P&L Chart
  const pnlChartData = useMemo(() => {
    return filteredSales
      .slice(0, 10)
      .reverse()
      .map((s) => ({
        label: s.invoiceNumber.slice(-4),
        primary: Math.round(s.subtotal - (s.discountAmount ?? s.discount ?? 0)),
        secondary: Math.round(s.totalCogs),
      }));
  }, [filteredSales]);

  // Active Report Columns & Rows for unified table + ExportToolbar
  const {title, columns, rows} = useMemo<{
    title: string;
    columns: Array<{header: string; key: string}>;
    rows: Array<Record<string, unknown>>;
  }>(() => {
    if (reportType === 'pnl') {
      return {
        title: 'Financial Profit & Loss Report',
        columns: [
          {header: 'Line Item', key: 'line'},
          {header: 'Category', key: 'group'},
          {header: `Amount (${currency})`, key: 'amount'},
        ],
        rows: [
          {line: 'Gross Sales Revenue', group: 'Income', amount: pnlSummary.grossRevenue.toFixed(2)},
          {
            line: `Discounts — Percentage (${pnlSummary.percentageCount} orders)`,
            group: 'Deduction',
            amount: `-${pnlSummary.percentageDiscounts.toFixed(2)}`,
          },
          {
            line: `Discounts — Fixed Amount (${pnlSummary.fixedCount} orders)`,
            group: 'Deduction',
            amount: `-${pnlSummary.fixedDiscounts.toFixed(2)}`,
          },
          {line: 'Total Sales Discounts', group: 'Deduction', amount: `-${pnlSummary.discounts.toFixed(2)}`},
          {line: 'Net Sales Revenue (Pre-VAT)', group: 'Income', amount: pnlSummary.netRevenue.toFixed(2)},
          {line: 'Cost of Goods Sold (COGS + Recipes)', group: 'Cost', amount: `-${pnlSummary.totalCogs.toFixed(2)}`},
          {line: 'Gross Profit', group: 'Profit', amount: pnlSummary.grossProfit.toFixed(2)},
          {line: 'Damage & Expiry Write-Offs', group: 'Loss', amount: `-${pnlSummary.wastageLoss.toFixed(2)}`},
          {line: 'Net Operating Profit', group: 'Bottom Line', amount: pnlSummary.netOperatingProfit.toFixed(2)},
          {line: 'Total VAT Collected (15%)', group: 'Tax Liability', amount: pnlSummary.taxCollected.toFixed(2)},
          {line: 'Confirmed Purchases Spend (Received)', group: 'Cashflow', amount: pnlSummary.purchaseSpend.toFixed(2)},
        ],
      };
    }
    if (reportType === 'inventory') {
      return {
        title: 'Raw Materials Inventory Valuation & Stock Report',
        columns: [
          {header: 'SKU', key: 'sku'},
          {header: 'Raw Material', key: 'name'},
          {header: 'Category', key: 'category'},
          {header: 'Stock Qty', key: 'qty'},
          {header: 'Unit Cost', key: 'cost'},
          {header: 'Valuation', key: 'valuation'},
          {header: 'Status', key: 'status'},
        ],
        rows: filteredInventory.map((p) => {
          const qty = getProductQty(p);
          return {
            sku: p.sku,
            name: p.name,
            category: categories.find((c) => c.id === p.categoryId)?.name || '—',
            qty: `${qty} ${p.unit}`,
            cost: p.costPrice,
            valuation: Number((qty * p.costPrice).toFixed(2)),
            status: qty <= 0 ? 'Out' : qty <= p.reorderLevel ? 'Low' : 'Healthy',
          };
        }),
      };
    }
    if (reportType === 'sales') {
      return {
        title: 'Sales & Discount Analytics Report',
        columns: [
          {header: 'Invoice #', key: 'invoice'},
          {header: 'Customer', key: 'customer'},
          {header: 'Payment', key: 'payment'},
          {header: 'Subtotal', key: 'subtotal'},
          {header: 'Discount Mode', key: 'discountMode'},
          {header: 'Discount Value', key: 'discountValue'},
          {header: 'Discount Amt', key: 'discountAmount'},
          {header: 'Net Subtotal', key: 'net'},
          {header: 'VAT (15%)', key: 'tax'},
          {header: 'Grand Total', key: 'total'},
          {header: 'COGS', key: 'cogs'},
          {header: 'Gross Profit', key: 'profit'},
          {header: 'Date', key: 'date'},
        ],
        rows: filteredSales.map((s) => {
          const discAmt = s.discountAmount ?? s.discount ?? 0;
          const net = Number((s.subtotal - discAmt).toFixed(2));
          return {
            invoice: s.invoiceNumber,
            customer: s.customerName,
            payment: s.paymentMethod,
            subtotal: s.subtotal,
            discountMode: s.discountType === 'PERCENTAGE' ? 'Percentage (%)' : 'Fixed (ETB)',
            discountValue:
              s.discountType === 'PERCENTAGE'
                ? `${s.discountValue ?? 0}%`
                : `${s.discountValue ?? discAmt} ${currency}`,
            discountAmount: discAmt,
            net,
            tax: s.tax,
            total: s.totalAmount,
            cogs: s.totalCogs,
            profit: Number((net - s.totalCogs).toFixed(2)),
            date: new Date(s.createdAt).toLocaleDateString(),
          };
        }),
      };
    }
    if (reportType === 'purchase') {
      return {
        title: 'Purchase & Procurement Report',
        columns: [
          {header: 'Purchase ID', key: 'grn'},
          {header: 'Purchase Material Name', key: 'materials'},
          {header: 'Category', key: 'categories'},
          {header: 'Supplier', key: 'supplier'},
          {header: 'Status', key: 'status'},
          {header: 'Qty', key: 'qty'},
          {header: `Total (${currency})`, key: 'total'},
          {header: 'Recorded By', key: 'actor'},
          {header: 'Date', key: 'date'},
        ],
        rows: filteredPurchases.map((p) => {
          const matNames = p.items.map((it) => {
            const prod = products.find((x) => x.id === it.productId);
            return it.materialName || prod?.name || it.productId || 'Material';
          });
          const catNames = Array.from(
            new Set(
              p.items.map((it) => {
                const prod = products.find((x) => x.id === it.productId);
                const catId = it.categoryId || prod?.categoryId;
                return (
                  it.categoryName ||
                  categories.find((c) => c.id === catId)?.name ||
                  'Raw Materials'
                );
              })
            )
          );
          const totalQty = p.items.reduce((s, it) => s + Number(it.quantity || 0), 0);
          return {
            grn: p.grnNumber,
            materials: matNames.join(', '),
            categories: catNames.join(', '),
            supplier: p.supplierName,
            status: p.status || 'RECEIVED',
            qty: totalQty,
            total: p.totalAmount,
            actor: p.createdBy,
            date: new Date(p.purchaseDate || p.createdAt).toLocaleDateString(),
          };
        }),
      };
    }
    if (reportType === 'variance') {
      return {
        title: 'Salesperson & Raw Material Allocation Variance Report (Loss / Normal / More)',
        columns: [
          {header: 'Allocation #', key: 'code'},
          {header: 'Salesperson / User', key: 'salesPerson'},
          {header: 'Raw Material', key: 'product'},
          {header: 'Branch', key: 'branch'},
          {header: 'Allocated', key: 'allocated'},
          {header: 'Used (POS)', key: 'used'},
          {header: 'Returned', key: 'returned'},
          {header: 'Actual Consumed', key: 'actualConsumed'},
          {header: 'Variance Status', key: 'varianceStatus'},
          {header: 'Variance Qty', key: 'varianceQty'},
          {header: `Variance Value (${currency})`, key: 'varianceAmount'},
          {header: 'Batch Status', key: 'status'},
          {header: 'Date', key: 'date'},
        ],
        rows: filteredAllocations.map((a) => {
          const prod = products.find((p) => p.id === a.productId);
          const br = branches.find((b) => b.id === a.branchId);
          return {
            code: a.allocationCode,
            salesPerson: a.salesPersonName,
            product: prod?.name || a.productId,
            branch: br?.name || a.branchId,
            allocated: `${a.allocatedQty} ${a.unit}`,
            used: `${a.usedQty} ${a.unit}`,
            returned: `${a.returnedQty} ${a.unit}`,
            actualConsumed: `${a.actualConsumedQty} ${a.unit}`,
            varianceStatus: a.varianceStatus,
            varianceQty:
              a.varianceQty > 0
                ? `${a.varianceStatus === 'LOSS' ? '-' : '+'}${a.varianceQty} ${a.unit}`
                : `0 ${a.unit}`,
            varianceAmount:
              a.varianceAmount > 0
                ? `${a.varianceStatus === 'LOSS' ? '-' : '+'}${a.varianceAmount.toLocaleString()}`
                : '0',
            status: a.status,
            date: new Date(a.closedAt || a.createdAt).toLocaleString(),
          };
        }),
      };
    }
    if (reportType === 'recipes') {
      return {
        title: 'Recipe & Production Consumption Report',
        columns: [
          {header: 'Reference', key: 'reference'},
          {header: 'Activity Type', key: 'activityType'},
          {header: 'Product / Ingredient', key: 'product'},
          {header: 'Branch', key: 'branch'},
          {header: 'Qty Change', key: 'qty'},
          {header: `Cost Value (${currency})`, key: 'costValue'},
          {header: 'Reason / Recipe', key: 'reason'},
          {header: 'Executed By', key: 'actor'},
          {header: 'Date', key: 'date'},
        ],
        rows: filteredRecipeMovements.map((m) => {
          const prod = products.find((p) => p.id === m.productId);
          const br = branches.find((b) => b.id === m.branchId);
          const activityType =
            m.reference.startsWith('PRD-') && m.quantity > 0
              ? 'Production Output'
              : m.reference.startsWith('PRD-')
              ? 'Production Consumption'
              : 'POS Recipe Consumption';
          return {
            reference: m.reference,
            activityType,
            product: prod?.name || m.productId,
            branch: br?.name || m.branchId,
            qty: `${m.quantity > 0 ? `+${m.quantity}` : m.quantity} ${prod?.unit || ''}`,
            costValue: Number((Math.abs(m.quantity) * (prod?.costPrice || 0)).toFixed(2)),
            reason: m.reason,
            actor: m.actorName,
            date: new Date(m.createdAt).toLocaleString(),
          };
        }),
      };
    }
    if (reportType === 'userActivity') {
      return {
        title: 'User Activity Summary Report',
        columns: [
          {header: 'Full Name', key: 'fullName'},
          {header: 'Username', key: 'username'},
          {header: 'Role', key: 'role'},
          {header: 'Branch', key: 'branch'},
          {header: 'Audit Actions', key: 'actions'},
          {header: 'Last Login', key: 'lastLogin'},
        ],
        rows: scopedUsers.map((u) => ({
          fullName: u.fullName,
          username: u.username,
          role: u.roleName || '—',
          branch: u.branchName || '—',
          actions: filteredAudit.filter((a) => a.actorId === u.id).length,
          lastLogin: u.lastLogin ? new Date(u.lastLogin).toLocaleString() : 'Never',
        })),
      };
    }
    return {
      title: 'Compliance Audit Report',
      columns: [
        {header: 'Event ID', key: 'eventId'},
        {header: 'Event', key: 'eventName'},
        {header: 'Actor', key: 'actor'},
        {header: 'Module', key: 'module'},
        {header: 'IP Address', key: 'ip'},
        {header: 'Timestamp', key: 'date'},
      ],
      rows: filteredAudit.map((a) => ({
        eventId: a.eventId,
        eventName: a.eventName,
        actor: a.actorName,
        module: a.module,
        ip: a.ipAddress,
        date: new Date(a.createdAt).toLocaleString(),
      })),
    };
  }, [
    reportType,
    currency,
    pnlSummary,
    filteredInventory,
    getProductQty,
    categories,
    filteredSales,
    filteredPurchases,
    filteredAllocations,
    filteredRecipeMovements,
    products,
    branches,
    scopedUsers,
    filteredAudit,
  ]);

  const searchedRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      columns.some((c) =>
        String((r as Record<string, unknown>)[c.key] ?? '')
          .toLowerCase()
          .includes(q)
      )
    );
  }, [rows, columns, tableSearch]);

  const sortAccessors = useMemo(() => {
    const acc: Record<string, (row: Record<string, unknown>) => string | number> = {};
    for (const c of columns) {
      acc[c.key] = (row) => {
        const val = row[c.key];
        if (typeof val === 'number') return val;
        return String(val ?? '');
      };
    }
    return acc;
  }, [columns]);

  const {sortedItems, sort, toggleSort} = useSortableData(searchedRows, sortAccessors);
  const pagination = useTablePagination(sortedItems);

  const categoryCardTotals = useMemo(() => {
    const inventoryTotalValue = filteredInventory.reduce(
      (sum, p) => sum + getProductQty(p) * Number(p.costPrice || 0),
      0
    );
    const purchaseTotalValue = filteredPurchases.reduce(
      (sum, p) => sum + Number(p.totalAmount || 0),
      0
    );
    const salesTotalValue = filteredSales.reduce(
      (sum, s) => sum + Number(s.totalAmount || 0),
      0
    );
    return {
      inventoryTotalValue: Number(inventoryTotalValue.toFixed(2)),
      purchaseTotalValue: Number(purchaseTotalValue.toFixed(2)),
      salesTotalValue: Number(salesTotalValue.toFixed(2)),
    };
  }, [filteredInventory, getProductQty, filteredPurchases, filteredSales]);

  const reportCategoryCards: Array<{
    id: ReportType;
    title: string;
    subtitle: string;
    metric: string;
    valueMetric?: string;
    icon: React.ComponentType<{className?: string}>;
    toneBg: string;
    toneText: string;
  }> = [
    {
      id: 'inventory',
      title: 'Inventory Reports',
      subtitle: 'Stock valuation, reorder & raw material levels',
      metric: `${filteredInventory.length} items`,
      valueMetric: `${categoryCardTotals.inventoryTotalValue.toLocaleString(undefined, {maximumFractionDigits: 2})} ${currency}`,
      icon: Boxes,
      toneBg: 'bg-blue-50 dark:bg-blue-950/60',
      toneText: 'text-[#2563EB] dark:text-blue-400',
    },
    {
      id: 'purchase',
      title: 'Purchase Reports',
      subtitle: 'GRN intake, supplier spend & procurement log',
      metric: `${filteredPurchases.length} orders`,
      valueMetric: `${categoryCardTotals.purchaseTotalValue.toLocaleString(undefined, {maximumFractionDigits: 2})} ${currency}`,
      icon: ShoppingBag,
      toneBg: 'bg-emerald-50 dark:bg-emerald-950/60',
      toneText: 'text-[#10B981] dark:text-emerald-400',
    },
    {
      id: 'sales',
      title: 'Sales Reports',
      subtitle: 'Invoices, VAT, discounts & gross margin',
      metric: `${filteredSales.length} invoices`,
      valueMetric: `${categoryCardTotals.salesTotalValue.toLocaleString(undefined, {maximumFractionDigits: 2})} ${currency}`,
      icon: Receipt,
      toneBg: 'bg-amber-50 dark:bg-amber-950/60',
      toneText: 'text-[#F59E0B] dark:text-amber-400',
    },
    {
      id: 'recipes',
      title: 'Recipe Reports',
      subtitle: 'Production batches & ingredient consumption',
      metric: `${filteredRecipeMovements.length} events`,
      icon: ChefHat,
      toneBg: 'bg-blue-50 dark:bg-blue-950/60',
      toneText: 'text-[#2563EB] dark:text-blue-400',
    },
    {
      id: 'pnl',
      title: 'Financial Reports',
      subtitle: 'Profit & Loss, COGS & operating margin',
      metric: `${pnlSummary.marginPct.toFixed(1)}% margin`,
      icon: Landmark,
      toneBg: 'bg-emerald-50 dark:bg-emerald-950/60',
      toneText: 'text-[#10B981] dark:text-emerald-400',
    },
    {
      id: 'audit',
      title: 'Audit Reports',
      subtitle: 'Security compliance, user & module trail',
      metric: `${filteredAudit.length} events`,
      icon: FileSpreadsheet,
      toneBg: 'bg-slate-100 dark:bg-slate-800',
      toneText: 'text-[#64748B] dark:text-slate-300',
    },
  ];

  return (
    <div className="space-y-6">
      <ErpPageHeader
        title="Reports & Financial Analytics"
        subtitle="Branch-scoped inventory valuation, procurement, sales & discounts, recipe production, audit compliance, and Profit & Loss reporting."
        badge="Executive BI"
        actions={
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Select Report"
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReportType)}
              className="px-3 py-2 text-xs sm:text-sm rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold"
            >
              <option value="pnl">Select Report: Financial (P&amp;L)</option>
              <option value="inventory">Select Report: Inventory Report</option>
              <option value="sales">Select Report: Sales &amp; Discounts</option>
              <option value="purchase">Select Report: Purchase Report</option>
              <option value="recipes">Select Report: Recipe &amp; Production</option>
              <option value="audit">Select Report: Audit Report</option>
              <option value="variance">Select Report: Allocation Variance</option>
              <option value="userActivity">Select Report: User Activity</option>
            </select>

            <ExportToolbar
              filename={`guansa-${reportType}-report`}
              title={title}
              columns={columns}
              rows={rows}
            />
          </div>
        }
      />

      {/* 6 Report Category Cards + Secondary Analytical Views */}
      <div className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          {reportCategoryCards.map((card) => {
            const Icon = card.icon;
            const active = reportType === card.id;
            return (
              <button
                key={card.id}
                type="button"
                onClick={() => setReportType(card.id)}
                className={`rounded-[10px] border p-3.5 text-left transition-all shadow-2xs bg-white dark:bg-slate-900 ${
                  active
                    ? 'border-[var(--brand-primary)] ring-2 ring-[var(--brand-primary)]/15'
                    : 'border-slate-200 dark:border-slate-800 hover:border-[var(--brand-primary)]/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${card.toneBg} ${card.toneText}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="text-right min-w-0">
                    <span className={`block text-[11px] font-mono font-semibold ${card.toneText}`}>
                      {card.metric}
                    </span>
                    {card.valueMetric && (
                      <span className={`block text-[11px] font-mono font-bold ${card.toneText} truncate mt-0.5`}>
                        {card.valueMetric}
                      </span>
                    )}
                  </div>
                </div>
                <p className={`mt-2.5 text-xs font-bold ${card.toneText}`}>
                  {card.title}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                  {card.subtitle}
                </p>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400 font-medium">Specialized Reports:</span>
          <button
            type="button"
            onClick={() => setReportType('variance')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] border font-semibold transition-colors ${
              reportType === 'variance'
                ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-[var(--brand-primary)]'
            }`}
          >
            <GitCompareArrows className="w-3.5 h-3.5" />
            Allocation Variance ({filteredAllocations.length})
          </button>
          <button
            type="button"
            onClick={() => setReportType('userActivity')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] border font-semibold transition-colors ${
              reportType === 'userActivity'
                ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-[var(--brand-primary)]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            User Activity Summary ({scopedUsers.length})
          </button>
        </div>
      </div>

      {/* Unified Multi-Filter Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-3 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-2xs">
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
            Branch
          </label>
          <BranchFilterSelect
            value={branchFilter}
            onChange={setBranchFilter}
            className="w-full"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
            Start Date
          </label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full px-2.5 py-2 text-xs rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
            End Date
          </label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="w-full px-2.5 py-2 text-xs rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
            Category
          </label>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-full px-2.5 py-2 text-xs rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
          >
            <option value="ALL">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
            Product
          </label>
          <select
            value={productFilter}
            onChange={(e) => setProductFilter(e.target.value)}
            className="w-full px-2.5 py-2 text-xs rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
          >
            <option value="ALL">All Products</option>
            {scopedProducts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
            User
          </label>
          <select
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            className="w-full px-2.5 py-2 text-xs rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
          >
            <option value="ALL">All Users</option>
            {scopedUsers.map((u) => (
              <option key={u.id} value={u.fullName}>
                {u.fullName}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
            {reportType === 'variance' ? 'Variance Status' : 'Stock Status'}
          </label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full px-2.5 py-2 text-xs rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
          >
            <option value="ALL">All Statuses</option>
            {reportType === 'variance' ? (
              <>
                <option value="LOSS">LOSS (Shortage)</option>
                <option value="MORE">MORE (Over-Yield)</option>
                <option value="NORMAL">NORMAL (Exact Match)</option>
                <option value="ACTIVE">ACTIVE Batches</option>
                <option value="CLOSED">CLOSED Batches</option>
              </>
            ) : (
              <>
                <option value="HEALTHY">Healthy</option>
                <option value="LOW">Low / Out</option>
              </>
            )}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
            Search Rows
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Filter table..."
              className="w-full pl-8 pr-2.5 py-2 text-xs rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
            />
          </div>
        </div>
      </div>

      {/* Allocation Variance KPI Strip */}
      {reportType === 'variance' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <ErpKpiCard
            label="Tracked Allocations"
            value={varianceSummary.total}
            icon={GitCompareArrows}
            tone="primary"
            subtitle="Filtered batches"
          />
          <ErpKpiCard
            label={`LOSS Batches (${varianceSummary.lossCount})`}
            value={`-${varianceSummary.lossValue.toLocaleString()} ${currency}`}
            icon={TrendingDown}
            tone="danger"
            subtitle="Shortage value"
          />
          <ErpKpiCard
            label={`MORE Yield (${varianceSummary.moreCount})`}
            value={`+${varianceSummary.moreValue.toLocaleString()} ${currency}`}
            icon={TrendingUp}
            tone="success"
            subtitle="Over-yield value"
          />
          <ErpKpiCard
            label="NORMAL (Exact Match)"
            value={varianceSummary.normalCount}
            icon={CheckCircle2}
            tone="primary"
            subtitle="Zero discrepancy"
          />
        </div>
      )}

      {/* Recipe & Production KPI Strip */}
      {reportType === 'recipes' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <ErpKpiCard
            label="Production Batch Runs"
            value={recipeSummary.productionRuns}
            icon={ChefHat}
            tone="primary"
            subtitle="Completed production batches"
          />
          <ErpKpiCard
            label="POS Recipe Deductions"
            value={recipeSummary.posDeductions}
            icon={Activity}
            tone="success"
            subtitle="Auto-deducted ingredients"
          />
          <ErpKpiCard
            label="Ingredient Cost Consumed"
            value={`${recipeSummary.ingredientCostConsumed.toLocaleString()} ${currency}`}
            icon={DollarSign}
            tone="warning"
            subtitle="Total raw material cost"
          />
        </div>
      )}

      {/* Discount Analytics Strip (shown on P&L and Sales & Discounts reports) */}
      {(reportType === 'pnl' || reportType === 'sales') && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <ErpKpiCard
            label="Total Discounts Given"
            value={`-${pnlSummary.discounts.toLocaleString()} ${currency}`}
            icon={Percent}
            tone="danger"
            subtitle="Combined POS deductions"
          />
          <ErpKpiCard
            label="Percentage Discounts"
            value={`-${pnlSummary.percentageDiscounts.toLocaleString()} ${currency}`}
            icon={Percent}
            tone="primary"
            subtitle={`${pnlSummary.percentageCount} orders`}
          />
          <ErpKpiCard
            label="Fixed Amount Discounts"
            value={`-${pnlSummary.fixedDiscounts.toLocaleString()} ${currency}`}
            icon={DollarSign}
            tone="warning"
            subtitle={`${pnlSummary.fixedCount} orders`}
          />
          <ErpKpiCard
            label="Net Sales After Discounts"
            value={`${pnlSummary.netRevenue.toLocaleString()} ${currency}`}
            icon={Receipt}
            tone="success"
            subtitle="Pre-VAT net revenue"
          />
        </div>
      )}

      {/* P&L Executive Summary Cards & Chart */}
      {reportType === 'pnl' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <ErpKpiCard
              label="Gross Sales Revenue"
              value={`${pnlSummary.grossRevenue.toLocaleString()} ${currency}`}
              icon={DollarSign}
              tone="primary"
              subtitle="Before discounts"
            />
            <ErpKpiCard
              label="Total COGS (Incl. Recipes)"
              value={`${pnlSummary.totalCogs.toLocaleString()} ${currency}`}
              icon={Boxes}
              tone="warning"
              subtitle="Direct & recipe cost"
            />
            <ErpKpiCard
              label="Net Operating Profit"
              value={`${pnlSummary.netOperatingProfit.toLocaleString()} ${currency}`}
              icon={Landmark}
              tone={pnlSummary.netOperatingProfit >= 0 ? 'success' : 'danger'}
              subtitle="After wastage write-offs"
            />
            <ErpKpiCard
              label="Operating Margin"
              value={`${pnlSummary.marginPct.toFixed(1)}%`}
              icon={TrendingUp}
              tone="primary"
              subtitle={`VAT collected: ${pnlSummary.taxCollected.toLocaleString()} ${currency}`}
            />
          </div>

          <TrendBarChart
            title="Per-Invoice Net Revenue vs Cost of Goods Sold (COGS)"
            subtitle="Gross margin comparison across recent invoices"
            data={pnlChartData}
            primaryLabel="Net Revenue"
            secondaryLabel="COGS"
            unitPrefix={`${currency} `}
          />
        </div>
      )}

      {/* Report Data Table Section */}
      <div className="space-y-3">
        <ErpSectionHeader
          title={title}
          subtitle={`Showing ${sortedItems.length} record(s) matching current filters`}
        />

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

        <div className="erp-card">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[var(--brand-primary)]" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              {title}
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono ml-auto">
              {sortedItems.length} rows
            </span>
          </div>
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <SortableTh
                      key={c.key}
                      label={c.header}
                      sortKey={c.key}
                      sort={sort}
                      onSort={toggleSort}
                    />
                  ))}
                </tr>
              </thead>
              <tbody>
                {pagination.paginatedItems.map((r, idx) => (
                  <tr key={idx}>
                    {columns.map((c) => (
                      <td key={c.key} className="font-mono tabular-nums whitespace-nowrap">
                        {String((r as Record<string, unknown>)[c.key] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
                {sortedItems.length === 0 && (
                  <tr>
                    <td colSpan={columns.length} className="p-0">
                      <ErpEmptyState
                        icon={BarChart3}
                        title="No matching records"
                        description="Adjust the branch, date range, category, product, or search query to inspect report data."
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
