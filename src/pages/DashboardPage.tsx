import React, {useMemo, useState} from 'react';
import {Link, useNavigate} from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Boxes,
  CheckCircle2,
  ChefHat,
  ClipboardCheck,
  ClipboardList,
  Clock,
  FileBarChart2,
  Layers,
  Package,
  PlusCircle,
  Receipt,
  ShieldCheck,
  ShoppingCart,
  TrendingUp,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useTheme} from '../context/ThemeContext.tsx';
import {isAlertVisibleForHooks} from '../lib/alertAccess.ts';
import type {ModuleKey, Purchase, RolePermissions} from '../types/index.ts';
import {
  AllocationVariancePieChart,
  AreaLineChart,
  HorizontalBreakdownChart,
  TrendBarChart,
} from '../components/charts/ThemeCharts.tsx';
import {
  BranchFilterSelect,
  formatBranchOptionLabel,
  hasProductInBranch,
  matchesAlertBranchScope,
  matchesAuditLogBranchScope,
  useBranchFilter,
} from '../components/ui/BranchFilterSelect.tsx';
import {
  ErpKpiCard,
  ErpPageHeader,
  ErpSectionHeader,
  ErpStatusBadge,
  type ErpTone,
} from '../components/ui/ErpPrimitives.tsx';

type PeriodMode = 'daily' | 'weekly' | 'monthly' | 'custom';

const ALL_MODULES: ModuleKey[] = [
  'dashboard',
  'products',
  'categories',
  'inventory',
  'requisitions',
  'recipes',
  'purchases',
  'sales',
  'reports',
  'alerts',
  'roles',
  'users',
  'auditLogs',
  'settings',
];

const ALL_ACTIONS: Array<'view' | 'create' | 'update' | 'delete' | 'export'> = [
  'view',
  'create',
  'update',
  'delete',
  'export',
];

const ALL_SPECIAL: Array<keyof RolePermissions['special']> = [
  'resetPassword',
  'manageUsers',
  'manualRecipeOverride',
  'viewAllStockAllocations',
  'manageApprovedRequisitions',
];

const TOTAL_PRIVILEGE_COUNT = ALL_MODULES.length * ALL_ACTIONS.length + ALL_SPECIAL.length; // 75

function countGrantedPrivileges(permissions?: RolePermissions): number {
  if (!permissions) return 0;
  let count = 0;
  for (const mod of ALL_MODULES) {
    const modPerms = permissions.modules?.[mod];
    if (!modPerms) continue;
    for (const act of ALL_ACTIONS) {
      if (modPerms[act]) count++;
    }
  }
  for (const sp of ALL_SPECIAL) {
    if (permissions.special?.[sp]) count++;
  }
  return count;
}

function pctDelta(current: number, previous: number): number | null {
  if (previous === 0 && current === 0) return 0;
  if (previous === 0) return current > 0 ? 100 : 0;
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}

function getRow1GridClass(count: number): string {
  switch (count) {
    case 1:
      return 'grid-cols-1';
    case 2:
      return 'grid-cols-1 sm:grid-cols-2';
    case 3:
      return 'grid-cols-1 sm:grid-cols-3';
    case 4:
      return 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4';
    case 5:
      return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5';
    default:
      return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6';
  }
}

interface DashboardKpiItem {
  key: string;
  label: string;
  value: string | number;
  icon: React.ComponentType<{className?: string}>;
  tone: ErpTone;
  subtitle?: string;
  trendPercent?: number | null;
  trendLabel?: string;
  sparkline?: number[];
  prominent?: boolean;
  onClick?: () => void;
}

export const DashboardPage: React.FC = () => {
  const {user, data, can, canSpecial} = useAuth();
  const {theme} = useTheme();
  const navigate = useNavigate();
  const systemColor = theme.primaryColor || '#2563EB';
  const {
    branchFilter,
    setBranchFilter,
    allowedBranches,
    hasAllBranches,
    effectiveAllowedBranchIds,
  } = useBranchFilter();

  const [period, setPeriod] = useState<PeriodMode>('daily');
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date(Date.now() - 14 * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));

  const grantedPrivileges = useMemo(
    () => countGrantedPrivileges(user?.permissions),
    [user?.permissions]
  );
  const isFullEnterpriseAccess = grantedPrivileges === TOTAL_PRIVILEGE_COUNT;
  const hasFullDashboardPrivilege = Boolean(
    isFullEnterpriseAccess ||
      (can('dashboard', 'view') &&
        can('dashboard', 'create') &&
        can('dashboard', 'update') &&
        can('dashboard', 'delete') &&
        can('dashboard', 'export'))
  );

  const showProducts = can('products', 'view') || hasFullDashboardPrivilege;
  const showCategories = can('categories', 'view') || hasFullDashboardPrivilege;
  const showInventory = can('inventory', 'view') || hasFullDashboardPrivilege;
  const showRequisitions = can('requisitions', 'view') || hasFullDashboardPrivilege;
  const showRecipes = can('recipes', 'view') || hasFullDashboardPrivilege;
  const showPurchases = can('purchases', 'view') || hasFullDashboardPrivilege;
  const showSales = can('sales', 'view') || hasFullDashboardPrivilege;
  const showReports = can('reports', 'view') || hasFullDashboardPrivilege;
  const showAlerts = can('alerts', 'view') || hasFullDashboardPrivilege;
  const showAudit = can('auditLogs', 'view') || hasFullDashboardPrivilege;
  const showGovernance =
    can('roles', 'view') ||
    can('users', 'view') ||
    can('settings', 'view') ||
    hasFullDashboardPrivilege;
  const showAllocations = hasFullDashboardPrivilege || showRequisitions || showRecipes;

  const products = data?.products || [];
  const categories = data?.categories || [];
  const allSales = data?.sales || [];
  const allPurchases = data?.purchases || [];
  const allMovements = data?.movements || [];
  const allRequisitions = data?.requisitions || [];
  const allPurchaseRequests = data?.purchaseRequests || [];
  const recipes = data?.recipes || [];
  const allProductions = data?.recipeProductions || [];
  const alerts = data?.alerts || [];
  const auditLogs = data?.auditLogs || [];
  const allAllocations = data?.allocations || [];
  const currency = data?.config?.company?.currency || 'ETB';

  const matchesBranch = (itemBranchId?: string) => {
    if (!itemBranchId) return branchFilter === 'ALL';
    if (branchFilter !== 'ALL') return itemBranchId === branchFilter;
    if (hasAllBranches) return true;
    return allowedBranches.some((b) => b.id === itemBranchId);
  };

  const sales = useMemo(
    () => allSales.filter((s) => !s.deletedAt && matchesBranch(s.branchId)),
    [allSales, branchFilter, hasAllBranches, allowedBranches]
  );

  const purchases = useMemo(
    () => allPurchases.filter((p) => !p.deletedAt && matchesBranch(p.branchId)),
    [allPurchases, branchFilter, hasAllBranches, allowedBranches]
  );

  const movements = useMemo(
    () => allMovements.filter((m) => matchesBranch(m.branchId)),
    [allMovements, branchFilter, hasAllBranches, allowedBranches]
  );

  const requisitions = useMemo(
    () => allRequisitions.filter((r) => matchesBranch(r.branchId)),
    [allRequisitions, branchFilter, hasAllBranches, allowedBranches]
  );

  const purchaseRequests = useMemo(
    () => allPurchaseRequests.filter((pr) => !pr.deletedAt && matchesBranch(pr.branchId)),
    [allPurchaseRequests, branchFilter, hasAllBranches, allowedBranches]
  );

  const productions = useMemo(
    () => allProductions.filter((rec) => matchesBranch(rec.branchId)),
    [allProductions, branchFilter, hasAllBranches, allowedBranches]
  );

  const scopedAllocations = useMemo(
    () =>
      allAllocations.filter((a) => {
        if (!matchesBranch(a.branchId)) return false;
        const prod = products.find((p) => p.id === a.productId && !p.deletedAt);
        return Boolean(prod && hasProductInBranch(prod, a.branchId));
      }),
    [allAllocations, products, branchFilter, hasAllBranches, allowedBranches]
  );

  const varianceSummary = useMemo(() => {
    let lossCount = 0;
    let lossAmount = 0;
    let moreCount = 0;
    let moreAmount = 0;
    let normalSettledCount = 0;
    let normalAllCount = 0;
    let activeCount = 0;
    for (const a of scopedAllocations) {
      if (a.status === 'REVERSED') continue;
      if (a.status === 'ACTIVE') activeCount++;
      if (a.varianceStatus === 'LOSS') {
        lossCount++;
        lossAmount += a.varianceAmount || 0;
      } else if (a.varianceStatus === 'MORE') {
        moreCount++;
        moreAmount += a.varianceAmount || 0;
      } else {
        normalAllCount++;
        if (a.status === 'CLOSED') {
          normalSettledCount++;
        }
      }
    }
    return {
      totalCount: lossCount + normalAllCount + moreCount,
      lossCount,
      lossAmount: Number(lossAmount.toFixed(2)),
      moreCount,
      moreAmount: Number(moreAmount.toFixed(2)),
      normalCount: normalSettledCount,
      normalAllCount,
      activeCount,
    };
  }, [scopedAllocations]);

  const branchScopedQty = (p: (typeof products)[number]) => {
    if (branchFilter !== 'ALL') {
      return p.branchStocks?.[branchFilter] ?? 0;
    }
    if (hasAllBranches) return p.currentQty;
    return allowedBranches.reduce((sum, b) => sum + (p.branchStocks?.[b.id] ?? 0), 0);
  };

  const scopedProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          !p.deletedAt &&
          (branchFilter !== 'ALL'
            ? hasProductInBranch(p, branchFilter)
            : hasAllBranches || allowedBranches.some((b) => hasProductInBranch(p, b.id)))
      ),
    [products, branchFilter, hasAllBranches, allowedBranches]
  );

  const scopedAlerts = useMemo(
    () =>
      alerts.filter(
        (a) =>
          (hasFullDashboardPrivilege || isAlertVisibleForHooks(a.type, can, canSpecial)) &&
          matchesAlertBranchScope({
            alert: a,
            branchFilter,
            hasAllBranches,
            effectiveAllowedBranchIds,
            branches: data?.branches || [],
            products,
            users: data?.users || [],
          })
      ),
    [
      alerts,
      hasFullDashboardPrivilege,
      can,
      canSpecial,
      branchFilter,
      hasAllBranches,
      effectiveAllowedBranchIds,
      data?.branches,
      products,
      data?.users,
    ]
  );

  const scopedAuditLogs = useMemo(() => {
    const userById = new Map((data?.users || []).map((u) => [u.id, u]));
    return auditLogs.filter((log) =>
      matchesAuditLogBranchScope({
        log,
        branchFilter,
        hasAllBranches,
        effectiveAllowedBranchIds,
        branches: data?.branches || [],
        userById,
      })
    );
  }, [auditLogs, branchFilter, hasAllBranches, effectiveAllowedBranchIds, data?.branches, data?.users]);

  const getPurchaseReceivedValue = (p: Purchase): number => {
    const st = p.status || 'RECEIVED';
    if (st === 'RECEIVED') return Number(p.totalAmount || 0);
    if (st === 'PARTIALLY_RECEIVED') {
      return p.items.reduce(
        (s, it) => s + Number(it.receivedQuantity ?? 0) * Number(it.unitCost || 0),
        0
      );
    }
    return 0;
  };

  const receiptCounters = useMemo(() => {
    return {
      pending: purchases.filter((p) => (p.status || 'RECEIVED') === 'PENDING_VERIFICATION').length,
      verified: purchases.filter(
        (p) => p.status === 'VERIFIED' || p.status === 'PARTIALLY_RECEIVED'
      ).length,
      received: purchases.filter((p) => (p.status || 'RECEIVED') === 'RECEIVED').length,
      rejected: purchases.filter((p) => p.status === 'REJECTED').length,
    };
  }, [purchases]);

  const metrics = useMemo(() => {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const yesterdayStr = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
    const monthStr = todayStr.slice(0, 7);
    const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevMonthStr = prevMonthDate.toISOString().slice(0, 7);
    const recent30Cutoff = now.getTime() - 30 * 86400000;

    const totalProducts = scopedProducts.length;
    const prevProductsCount = scopedProducts.filter(
      (p) => new Date(p.createdAt).getTime() < recent30Cutoff
    ).length;
    const rawMaterialsCount = scopedProducts.filter((p) => !p.isFinishedGood).length;
    const finishedCount = scopedProducts.filter((p) => p.isFinishedGood).length;

    const totalStockUnits = scopedProducts.reduce((s, p) => s + branchScopedQty(p), 0);
    const totalValuation = scopedProducts.reduce(
      (s, p) => s + branchScopedQty(p) * p.costPrice,
      0
    );
    const lowStockItems = scopedProducts.filter(
      (p) => branchScopedQty(p) <= p.reorderLevel
    ).length;

    const todaySalesList = sales.filter((s) => s.createdAt.slice(0, 10) === todayStr);
    const todaySales = todaySalesList.reduce((sum, s) => sum + s.totalAmount, 0);
    const yesterdaySales = sales
      .filter((s) => s.createdAt.slice(0, 10) === yesterdayStr)
      .reduce((sum, s) => sum + s.totalAmount, 0);

    const monthSalesList = sales.filter((s) => s.createdAt.slice(0, 7) === monthStr);
    const monthlySales = monthSalesList.reduce((sum, s) => sum + s.totalAmount, 0);
    const monthlyCogs = monthSalesList.reduce((sum, s) => sum + (s.totalCogs || 0), 0);
    const prevMonthSales = sales
      .filter((s) => s.createdAt.slice(0, 7) === prevMonthStr)
      .reduce((sum, s) => sum + s.totalAmount, 0);

    const avgTicket =
      monthSalesList.length > 0 ? monthlySales / monthSalesList.length : 0;
    const grossMarginPct =
      monthlySales > 0 ? ((monthlySales - monthlyCogs) / monthlySales) * 100 : 0;
    const returnsCount = sales.reduce((sum, s) => sum + (s.returns?.length || 0), 0);

    const receivedPurchases = purchases.filter((p) => {
      const st = p.status || 'RECEIVED';
      return st === 'RECEIVED' || st === 'PARTIALLY_RECEIVED';
    });
    const totalPurchases = receivedPurchases.reduce(
      (sum, p) => sum + getPurchaseReceivedValue(p),
      0
    );
    const thisMonthPurchases = receivedPurchases
      .filter((p) => p.createdAt.slice(0, 7) === monthStr)
      .reduce((sum, p) => sum + getPurchaseReceivedValue(p), 0);
    const prevMonthPurchases = receivedPurchases
      .filter((p) => p.createdAt.slice(0, 7) === prevMonthStr)
      .reduce((sum, p) => sum + getPurchaseReceivedValue(p), 0);

    const pendingRequisitionsCount = requisitions.filter((r) => r.status === 'PENDING').length;
    const openPurchaseRequestsCount = purchaseRequests.filter(
      (pr) => pr.status === 'PENDING' || pr.status === 'ACCEPTED'
    ).length;
    const recentProductionCount = productions.filter(
      (rec) => new Date(rec.createdAt).getTime() >= recent30Cutoff
    ).length;
    const prevProductionCount = productions.filter((rec) => {
      const t = new Date(rec.createdAt).getTime();
      return t < recent30Cutoff && t >= recent30Cutoff - 30 * 86400000;
    }).length;
    const manualOverrideCount = productions.filter((rec) => rec.manualOverride).length;

    const unreadAlertsCount = scopedAlerts.filter((a) => !a.isRead).length;

    return {
      totalProducts,
      productsDelta: pctDelta(totalProducts, prevProductsCount),
      rawMaterialsCount,
      finishedCount,
      totalStockUnits,
      totalValuation,
      lowStockItems,
      lowStockPct:
        totalProducts > 0 ? Number(((lowStockItems / totalProducts) * 100).toFixed(1)) : 0,
      todaySales,
      todaySalesCount: todaySalesList.length,
      todaySalesDelta: pctDelta(todaySales, yesterdaySales),
      monthlySales,
      monthlySalesCount: monthSalesList.length,
      monthlySalesDelta: pctDelta(monthlySales, prevMonthSales),
      avgTicket,
      grossMarginPct,
      returnsCount,
      totalPurchases,
      purchasesDelta: pctDelta(thisMonthPurchases, prevMonthPurchases),
      receivedPurchaseCount: receivedPurchases.length,
      pendingRequisitionsCount,
      openPurchaseRequestsCount,
      recentProductionCount,
      productionDelta: pctDelta(recentProductionCount, prevProductionCount),
      manualOverrideCount,
      unreadAlertsCount,
    };
  }, [
    scopedProducts,
    sales,
    purchases,
    requisitions,
    purchaseRequests,
    productions,
    scopedAlerts,
    branchFilter,
    hasAllBranches,
    allowedBranches,
  ]);

  // 7-day Sparklines & Historical Deltas
  const sparklines = useMemo(() => {
    const now = new Date();
    const days: string[] = [];
    for (let i = 6; i >= 0; i--) {
      days.push(new Date(now.getTime() - i * 86400000).toISOString().slice(0, 10));
    }

    const productMap = new Map(products.map((p) => [p.id, p]));
    const dailySalesSeries = days.map((d) =>
      Math.round(
        sales
          .filter((s) => s.createdAt.slice(0, 10) === d)
          .reduce((sum, s) => sum + s.totalAmount, 0)
      )
    );

    const dailyPurchasesSeries = days.map((d) =>
      Math.round(
        purchases
          .filter((p) => {
            const st = p.status || 'RECEIVED';
            return (st === 'RECEIVED' || st === 'PARTIALLY_RECEIVED') && p.createdAt.slice(0, 10) === d;
          })
          .reduce((sum, p) => sum + getPurchaseReceivedValue(p), 0)
      )
    );

    const dailyMovementInSeries = days.map((d) =>
      Number(
        movements
          .filter((m) => m.createdAt.slice(0, 10) === d && m.quantity > 0)
          .reduce((s, m) => s + m.quantity, 0)
          .toFixed(1)
      )
    );

    // Step backward from current valuation using net movement values
    const invSeries: number[] = new Array(days.length).fill(0);
    let runningVal = metrics.totalValuation;
    for (let i = days.length - 1; i >= 0; i--) {
      invSeries[i] = Math.max(0, Math.round(runningVal));
      const dayNetVal = movements
        .filter((m) => m.createdAt.slice(0, 10) === days[i])
        .reduce((sum, m) => {
          const cost = productMap.get(m.productId)?.costPrice || 0;
          return sum + m.quantity * cost;
        }, 0);
      runningVal = Math.max(0, runningVal - dayNetVal);
    }
    const valuationDelta = pctDelta(invSeries[invSeries.length - 1], invSeries[0]);

    const dailyLowStockSeries = days.map((d) =>
      scopedAlerts.filter(
        (a) =>
          (a.type === 'LOW_STOCK' || a.type === 'OUT_OF_STOCK') &&
          a.createdAt.slice(0, 10) <= d &&
          !a.isRead
      ).length
    );

    const dailyPendingSeries = days.map((d) =>
      purchases.filter(
        (p) =>
          p.createdAt.slice(0, 10) === d &&
          ((p.status || 'RECEIVED') === 'PENDING_VERIFICATION' ||
            p.status === 'VERIFIED' ||
            p.status === 'PARTIALLY_RECEIVED')
      ).length
    );

    const dailyRequisitionSeries = days.map(
      (d) => requisitions.filter((r) => r.createdAt.slice(0, 10) === d).length
    );

    const dailyProductionSeries = days.map((d) =>
      productions
        .filter((rec) => rec.createdAt.slice(0, 10) === d)
        .reduce((sum, rec) => sum + rec.unitsProduced, 0)
    );

    return {
      dailySalesSeries,
      dailyPurchasesSeries,
      dailyMovementInSeries,
      invSeries,
      valuationDelta,
      dailyLowStockSeries,
      dailyPendingSeries,
      dailyRequisitionSeries,
      dailyProductionSeries,
    };
  }, [
    sales,
    purchases,
    movements,
    products,
    metrics.totalValuation,
    scopedAlerts,
    requisitions,
    productions,
  ]);

  // 1. Sales vs Purchases Chart Data
  const salesChartData = useMemo(() => {
    const now = new Date();
    const receivedPurchases = purchases.filter((p) => {
      const st = p.status || 'RECEIVED';
      return st === 'RECEIVED' || st === 'PARTIALLY_RECEIVED';
    });

    if (period === 'daily') {
      const days: Array<{label: string; key: string}> = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 86400000);
        days.push({
          key: d.toISOString().slice(0, 10),
          label: d.toLocaleDateString('en-US', {weekday: 'short'}),
        });
      }
      return days.map((d) => {
        const sVal = Math.round(
          sales
            .filter((s) => s.createdAt.slice(0, 10) === d.key)
            .reduce((sum, s) => sum + s.totalAmount, 0)
        );
        const pVal = Math.round(
          receivedPurchases
            .filter((p) => p.createdAt.slice(0, 10) === d.key)
            .reduce((sum, p) => sum + getPurchaseReceivedValue(p), 0)
        );
        if (showSales && showPurchases) return {label: d.label, primary: sVal, secondary: pVal};
        return {label: d.label, primary: showSales ? sVal : pVal};
      });
    }

    if (period === 'weekly') {
      return [3, 2, 1, 0].map((wIdx) => {
        const end = now.getTime() - wIdx * 7 * 86400000;
        const start = end - 7 * 86400000;
        const inRange = (iso: string) => {
          const t = new Date(iso).getTime();
          return t >= start && t <= end;
        };
        const sVal = Math.round(
          sales.filter((s) => inRange(s.createdAt)).reduce((a, b) => a + b.totalAmount, 0)
        );
        const pVal = Math.round(
          receivedPurchases
            .filter((p) => inRange(p.createdAt))
            .reduce((a, b) => a + getPurchaseReceivedValue(b), 0)
        );
        const label = wIdx === 0 ? 'This Wk' : `Wk -${wIdx}`;
        if (showSales && showPurchases) return {label, primary: sVal, secondary: pVal};
        return {label, primary: showSales ? sVal : pVal};
      });
    }

    if (period === 'monthly') {
      const months: Array<{key: string; label: string}> = [];
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        months.push({
          key: d.toISOString().slice(0, 7),
          label: d.toLocaleDateString('en-US', {month: 'short'}),
        });
      }
      return months.map((m) => {
        const sVal = Math.round(
          sales
            .filter((s) => s.createdAt.slice(0, 7) === m.key)
            .reduce((sum, s) => sum + s.totalAmount, 0)
        );
        const pVal = Math.round(
          receivedPurchases
            .filter((p) => p.createdAt.slice(0, 7) === m.key)
            .reduce((sum, p) => sum + getPurchaseReceivedValue(p), 0)
        );
        if (showSales && showPurchases) return {label: m.label, primary: sVal, secondary: pVal};
        return {label: m.label, primary: showSales ? sVal : pVal};
      });
    }

    const startMs = new Date(customStart).getTime();
    const endMs = new Date(customEnd).getTime() + 86400000;
    const grouped = new Map<string, {sales: number; pur: number}>();
    if (showSales) {
      for (const s of sales) {
        const t = new Date(s.createdAt).getTime();
        if (t >= startMs && t <= endMs) {
          const k = s.createdAt.slice(5, 10);
          const cur = grouped.get(k) || {sales: 0, pur: 0};
          cur.sales += s.totalAmount;
          grouped.set(k, cur);
        }
      }
    }
    if (showPurchases) {
      for (const p of receivedPurchases) {
        const t = new Date(p.createdAt).getTime();
        if (t >= startMs && t <= endMs) {
          const k = p.createdAt.slice(5, 10);
          const cur = grouped.get(k) || {sales: 0, pur: 0};
          cur.pur += getPurchaseReceivedValue(p);
          grouped.set(k, cur);
        }
      }
    }
    return Array.from(grouped.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, v]) =>
        showSales && showPurchases
          ? {label, primary: Math.round(v.sales), secondary: Math.round(v.pur)}
          : {label, primary: Math.round(showSales ? v.sales : v.pur)}
      );
  }, [period, sales, purchases, customStart, customEnd, showSales, showPurchases]);

  // 2. Inventory Movement Trends (Stock In vs Stock Out)
  const movementChartData = useMemo(() => {
    const now = new Date();
    const days: Array<{label: string; key: string}> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000);
      days.push({
        key: d.toISOString().slice(0, 10),
        label: d.toLocaleDateString('en-US', {weekday: 'short'}),
      });
    }
    return days.map((d) => {
      const dayMovs = movements.filter((m) => m.createdAt.slice(0, 10) === d.key);
      const stockIn = dayMovs
        .filter((m) => m.quantity > 0)
        .reduce((s, m) => s + m.quantity, 0);
      const stockOut = dayMovs
        .filter((m) => m.quantity < 0)
        .reduce((s, m) => s + Math.abs(m.quantity), 0);
      return {
        label: d.label,
        primary: Number(stockIn.toFixed(1)),
        secondary: Number(stockOut.toFixed(1)),
      };
    });
  }, [movements]);

  // 3. Monthly Revenue Trend (6-Month Revenue vs COGS)
  const monthlyRevenueTrend = useMemo(() => {
    const now = new Date();
    const months: Array<{key: string; label: string}> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({
        key: d.toISOString().slice(0, 7),
        label: d.toLocaleDateString('en-US', {month: 'short', year: '2-digit'}),
      });
    }
    return months.map((m) => {
      const mSales = sales.filter((s) => s.createdAt.slice(0, 7) === m.key);
      const rev = mSales.reduce((sum, s) => sum + s.totalAmount, 0);
      const cogs = mSales.reduce((sum, s) => sum + (s.totalCogs || 0), 0);
      return {
        label: m.label,
        primary: Math.round(rev),
        secondary: Math.round(cogs),
      };
    });
  }, [sales]);

  // 4. Top 10 Selling Products
  const topSelling = useMemo(() => {
    const map = new Map<string, {qty: number; rev: number}>();
    for (const s of sales) {
      for (const item of s.items) {
        const cur = map.get(item.productId) || {qty: 0, rev: 0};
        cur.qty += item.quantity;
        cur.rev += item.quantity * item.unitPrice;
        map.set(item.productId, cur);
      }
    }
    return Array.from(map.entries())
      .map(([productId, stats]) => {
        const prod = products.find((p) => p.id === productId);
        return {
          label: prod?.name || productId,
          value: Math.round(stats.rev),
          meta: `${stats.qty} ${prod?.unit || 'units'}`,
        };
      })
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
  }, [sales, products]);

  // 5. Top 10 Consumed Raw Materials
  const topConsumedMaterials = useMemo(() => {
    const map = new Map<string, {qty: number; cost: number}>();
    const rawIds = new Set(products.filter((p) => !p.isFinishedGood).map((p) => p.id));

    for (const m of movements) {
      if (
        m.quantity < 0 &&
        (m.type === 'RECIPE_CONSUMPTION' ||
          m.type === 'ALLOCATION_OUT' ||
          m.type === 'INTERNAL_CONSUMPTION' ||
          m.type === 'DAMAGE' ||
          m.type === 'EXPIRED' ||
          rawIds.has(m.productId))
      ) {
        const prod = products.find((p) => p.id === m.productId);
        if (!prod || prod.isFinishedGood) continue;
        const absQ = Math.abs(m.quantity);
        const cur = map.get(m.productId) || {qty: 0, cost: 0};
        cur.qty += absQ;
        cur.cost += absQ * (prod.costPrice || 0);
        map.set(m.productId, cur);
      }
    }

    if (map.size === 0) {
      for (const a of scopedAllocations) {
        if (a.usedQty <= 0) continue;
        const cur = map.get(a.productId) || {qty: 0, cost: 0};
        cur.qty += a.usedQty;
        cur.cost += a.usedQty * (a.unitCost || 0);
        map.set(a.productId, cur);
      }
    }

    return Array.from(map.entries())
      .map(([productId, stats]) => {
        const prod = products.find((p) => p.id === productId);
        return {
          label: prod?.name || productId,
          value: Number(stats.qty.toFixed(2)),
          meta: `${Math.round(stats.cost).toLocaleString()} ${currency}`,
          unit: prod?.unit || 'units',
        };
      })
      .sort((a, b) => b.value - a.value)
      .slice(0, 10)
      .map((x) => ({
        label: x.label,
        value: x.value,
        meta: `${x.unit} · ${x.meta}`,
      }));
  }, [movements, products, scopedAllocations, currency]);

  // 6. Category Valuation Breakdown (useful for Inventory/Catalog/Procurement views)
  const stockByCategory = useMemo(() => {
    const catMap = new Map(categories.map((c) => [c.id, c.name]));
    const map = new Map<string, {val: number; units: number}>();
    for (const p of scopedProducts) {
      const qty = branchScopedQty(p);
      const val = qty * p.costPrice;
      const catName = catMap.get(p.categoryId) || 'Uncategorized';
      const cur = map.get(catName) || {val: 0, units: 0};
      cur.val += val;
      cur.units += qty;
      map.set(catName, cur);
    }
    return Array.from(map.entries())
      .map(([label, stats]) => ({
        label,
        value: Math.round(stats.val),
        meta: `${Math.round(stats.units).toLocaleString()} units`,
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [scopedProducts, categories, branchFilter, hasAllBranches, allowedBranches]);

  const lowStockList = useMemo(
    () => scopedProducts.filter((p) => branchScopedQty(p) <= p.reorderLevel).slice(0, 6),
    [scopedProducts, branchFilter, hasAllBranches, allowedBranches]
  );

  const selectedBranchObj = allowedBranches.find((b) => b.id === branchFilter);
  const branchScopeLabel =
    branchFilter !== 'ALL' && selectedBranchObj
      ? formatBranchOptionLabel(selectedBranchObj)
      : hasAllBranches
      ? 'All Branches'
      : allowedBranches.map((b) => b.name).join(', ') || user?.branchName || 'Assigned Branch';

  // Dynamic Role-Based Title & Subtitle
  const dashboardIdentity = useMemo(() => {
    if (isFullEnterpriseAccess || hasFullDashboardPrivilege) {
      return {
        title: 'Enterprise SMS Dashboard',
        badge: isFullEnterpriseAccess
          ? `All Modules · ${grantedPrivileges}/${TOTAL_PRIVILEGE_COUNT} Privileges`
          : `Full Dashboard Privilege · ${grantedPrivileges}/${TOTAL_PRIVILEGE_COUNT} Privileges`,
        subtitle: `Executive operations center across inventory, procurement, production, sales, and governance (${branchScopeLabel}).`,
      };
    }

    let title = `${user?.roleName || 'Operational'} Operations Dashboard`;
    if (showSales && !showPurchases && !showInventory && !showRecipes) {
      title = 'Sales & POS Performance Dashboard';
    } else if (showPurchases && !showSales && !showInventory) {
      title = 'Procurement & Purchasing Dashboard';
    } else if ((showInventory || showProducts || showRequisitions) && showRecipes && !showSales && !showPurchases) {
      title = 'Inventory & Production Control Dashboard';
    } else if ((showInventory || showProducts || showRequisitions) && !showSales && !showPurchases) {
      title = 'Inventory & Stock Control Dashboard';
    } else if (showRecipes && !showSales && !showInventory) {
      title = 'Production & Recipe Costing Dashboard';
    } else if ((showReports || showAudit || showGovernance) && !showSales && !showInventory && !showPurchases) {
      title = 'Governance & Audit Control Dashboard';
    }

    return {
      title,
      badge: `${user?.roleName || 'Role View'} · ${grantedPrivileges}/${TOTAL_PRIVILEGE_COUNT} Privileges`,
      subtitle: `Role-scoped operational KPIs, analytics, alerts, and actions for ${user?.roleName || 'your assigned workspace'} (${branchScopeLabel}).`,
    };
  }, [
    isFullEnterpriseAccess,
    hasFullDashboardPrivilege,
    grantedPrivileges,
    branchScopeLabel,
    user?.roleName,
    showSales,
    showPurchases,
    showInventory,
    showProducts,
    showRequisitions,
    showRecipes,
    showReports,
    showAudit,
    showGovernance,
  ]);

  // Row 1: Strictly up to 6 Critical KPI Cards (prominent Revenue & Inventory Value, warning Low Stock & Pending Receipts)
  const primaryKpis = useMemo<DashboardKpiItem[]>(() => {
    const cards: DashboardKpiItem[] = [];

    if (showSales) {
      cards.push({
        key: 'monthly-revenue',
        label: 'Monthly Revenue',
        value: `${Math.round(metrics.monthlySales).toLocaleString()} ${currency}`,
        icon: Receipt,
        tone: 'success',
        prominent: true,
        trendPercent: metrics.monthlySalesDelta,
        trendLabel: 'vs prior mo',
        subtitle: `${metrics.monthlySalesCount} invoices · ${metrics.grossMarginPct.toFixed(1)}% margin`,
        sparkline: monthlyRevenueTrend.map((m) => m.primary),
        onClick: () => navigate('/sales'),
      });
    }

    if (showInventory || showProducts) {
      cards.push({
        key: 'inventory-value',
        label: 'Inventory Value',
        value: `${Math.round(metrics.totalValuation).toLocaleString()} ${currency}`,
        icon: Wallet,
        tone: 'primary',
        prominent: true,
        trendPercent: sparklines.valuationDelta,
        trendLabel: '7d valuation',
        subtitle: `${Math.round(metrics.totalStockUnits).toLocaleString()} units across ${metrics.totalProducts} SKUs`,
        sparkline: sparklines.invSeries,
        onClick: () => navigate(showInventory ? '/inventory' : '/products'),
      });
    }

    if (showSales) {
      cards.push({
        key: 'today-sales',
        label: "Today's Sales",
        value: `${Math.round(metrics.todaySales).toLocaleString()} ${currency}`,
        icon: TrendingUp,
        tone: 'primary',
        trendPercent: metrics.todaySalesDelta,
        trendLabel: 'vs yest.',
        subtitle: `${metrics.todaySalesCount} orders today`,
        sparkline: sparklines.dailySalesSeries,
        onClick: () => navigate('/sales'),
      });
    }

    if (showPurchases) {
      cards.push({
        key: 'received-purchases',
        label: 'Received Purchases',
        value: `${Math.round(metrics.totalPurchases).toLocaleString()} ${currency}`,
        icon: ShoppingCart,
        tone: 'primary',
        trendPercent: metrics.purchasesDelta,
        trendLabel: 'vs prior mo',
        subtitle: `${metrics.receivedPurchaseCount} GRNs · ${metrics.openPurchaseRequestsCount} open PROs`,
        sparkline: sparklines.dailyPurchasesSeries,
        onClick: () => navigate('/purchases'),
      });
    }

    if (showAlerts || showInventory || showProducts) {
      cards.push({
        key: 'low-stock',
        label: 'Low Stock Items',
        value: metrics.lowStockItems,
        icon: AlertTriangle,
        tone: 'warning',
        trendPercent: metrics.lowStockPct,
        trendLabel: 'of catalog',
        subtitle: `${metrics.unreadAlertsCount} unread alerts`,
        sparkline: sparklines.dailyLowStockSeries,
        onClick: () => navigate(showAlerts ? '/alerts' : '/inventory'),
      });
    }

    if (showPurchases || showInventory) {
      cards.push({
        key: 'pending-receipts',
        label: 'Pending Receipts',
        value: receiptCounters.pending,
        icon: Clock,
        tone: 'warning',
        subtitle:
          receiptCounters.pending > 0
            ? 'Awaiting Inventory Verification'
            : `${receiptCounters.verified} verified · ${receiptCounters.received} received`,
        sparkline: sparklines.dailyPendingSeries,
        onClick: () => navigate(showInventory ? '/inventory?tab=receiveQueue' : '/purchases'),
      });
    }

    // Role-specific fillers when fewer than 6 core KPIs apply (keeps Row 1 balanced with 6 high-signal KPIs)
    if (cards.length < 6 && showInventory && !cards.some((c) => c.key === 'available-stock')) {
      cards.push({
        key: 'available-stock',
        label: 'Available Stock',
        value: Math.round(metrics.totalStockUnits).toLocaleString(),
        icon: Boxes,
        tone: 'success',
        subtitle: `${metrics.rawMaterialsCount} raw · ${metrics.finishedCount} finished`,
        sparkline: sparklines.dailyMovementInSeries,
        onClick: () => navigate('/inventory'),
      });
    }

    if (cards.length < 6 && (showProducts || showCategories) && !cards.some((c) => c.key === 'total-products')) {
      cards.push({
        key: 'total-products',
        label: 'Catalog Products',
        value: metrics.totalProducts,
        icon: Package,
        tone: 'primary',
        trendPercent: metrics.productsDelta,
        trendLabel: 'vs 30d',
        subtitle: branchScopeLabel,
        sparkline: sparklines.dailyMovementInSeries,
        onClick: () => navigate('/products'),
      });
    }

    if (cards.length < 6 && showRequisitions) {
      cards.push({
        key: 'allocations',
        label: 'Active Allocations',
        value: varianceSummary.activeCount,
        icon: Layers,
        tone: 'primary',
        subtitle: `${metrics.pendingRequisitionsCount} pending requisitions`,
        sparkline: sparklines.dailyRequisitionSeries,
        onClick: () => navigate('/raw-materials?tab=requests'),
      });
    }

    if (cards.length < 6 && showRecipes) {
      cards.push({
        key: 'recipe-batches',
        label: 'Recipe Batches (30d)',
        value: metrics.recentProductionCount,
        icon: ChefHat,
        tone: 'success',
        trendPercent: metrics.productionDelta,
        trendLabel: 'vs prior 30d',
        subtitle: `${recipes.filter((r) => !r.deletedAt && r.isActive).length} active recipes`,
        sparkline: sparklines.dailyProductionSeries,
        onClick: () => navigate('/recipes'),
      });
    }

    if (cards.length < 6 && showSales) {
      cards.push({
        key: 'avg-ticket',
        label: 'Avg Order Value',
        value: `${Math.round(metrics.avgTicket).toLocaleString()} ${currency}`,
        icon: CheckCircle2,
        tone: 'primary',
        subtitle: `${metrics.returnsCount} sales returns recorded`,
        sparkline: sparklines.dailySalesSeries,
        onClick: () => navigate('/sales'),
      });
    }

    if (cards.length < 6 && (hasFullDashboardPrivilege || can('users', 'view'))) {
      const activeUsersCount = (data?.users || []).filter(
        (u) => !u.deletedAt && u.status === 'ACTIVE'
      ).length;
      cards.push({
        key: 'active-users',
        label: 'Active Users',
        value: activeUsersCount,
        icon: Users,
        tone: 'success',
        subtitle: 'Enabled ERP user accounts',
        onClick: () => navigate('/users'),
      });
    }

    if (cards.length < 6 && showAudit) {
      cards.push({
        key: 'audit-events',
        label: 'Audit Events',
        value: scopedAuditLogs.length,
        icon: ShieldCheck,
        tone: 'primary',
        subtitle: `${branchScopeLabel} audit trail`,
        onClick: () => navigate('/audit-logs'),
      });
    }

    return cards.slice(0, 6);
  }, [
    showSales,
    showInventory,
    showProducts,
    showPurchases,
    showAlerts,
    showCategories,
    showRequisitions,
    showRecipes,
    showAudit,
    hasFullDashboardPrivilege,
    can,
    data?.users,
    scopedAuditLogs.length,
    metrics,
    currency,
    monthlyRevenueTrend,
    sparklines,
    receiptCounters,
    branchScopeLabel,
    varianceSummary.activeCount,
    recipes,
    navigate,
  ]);

  // Role-Scoped Quick Actions
  const quickActions = useMemo(() => {
    const list: Array<{
      key: string;
      label: string;
      to: string;
      icon: React.ComponentType<{className?: string}>;
      tone: 'primary' | 'neutral';
    }> = [];

    if (can('sales', 'create')) {
      list.push({
        key: 'new-sale',
        label: 'New Sale / POS',
        to: '/sales',
        icon: PlusCircle,
        tone: 'primary',
      });
    }
    if (can('purchases', 'create')) {
      list.push({
        key: 'new-purchase',
        label: 'Record Purchase (GRN)',
        to: '/purchases',
        icon: ShoppingCart,
        tone: 'primary',
      });
    }
    if (can('inventory', 'create') || can('inventory', 'update')) {
      list.push({
        key: 'create-pro',
        label: 'Create Purchase Request',
        to: '/inventory?tab=purchaseRequests',
        icon: ClipboardList,
        tone: 'neutral',
      });
    }
    if (showInventory && receiptCounters.pending > 0) {
      list.push({
        key: 'verify-grn',
        label: `Verify Receipts (${receiptCounters.pending})`,
        to: '/inventory?tab=receiveQueue',
        icon: ClipboardCheck,
        tone: 'primary',
      });
    }
    if (can('requisitions', 'create')) {
      list.push({
        key: 'req-raw',
        label: 'Request Raw Materials',
        to: '/raw-materials?tab=requests',
        icon: Layers,
        tone: 'neutral',
      });
    }
    if (can('recipes', 'create')) {
      list.push({
        key: 'prep-recipe',
        label: 'Prepare Recipe Batch',
        to: '/recipes',
        icon: ChefHat,
        tone: 'neutral',
      });
    }
    if (showReports) {
      list.push({
        key: 'view-reports',
        label: 'Analytics & Reports',
        to: '/reports',
        icon: FileBarChart2,
        tone: 'neutral',
      });
    }

    return list.slice(0, 6);
  }, [can, showInventory, showReports, receiptCounters.pending]);

  // Role-Scoped Report Shortcuts
  const reportShortcuts = useMemo(() => {
    if (!showReports) return [];
    const items: Array<{label: string; desc: string; to: string}> = [];
    if (showInventory || showProducts) {
      items.push({
        label: 'Stock Valuation & Aging',
        desc: 'Current branch stock value & reorder coverage',
        to: '/reports?tab=stock',
      });
      items.push({
        label: 'Stock Movement Ledger',
        desc: 'Inflows, transfers, recipe deductions & adjustments',
        to: '/reports?tab=movements',
      });
    }
    if (showSales) {
      items.push({
        label: 'Sales Revenue & Profit Margin',
        desc: 'Invoices, COGS, discounts & returns breakdown',
        to: '/reports?tab=sales',
      });
    }
    if (showPurchases) {
      items.push({
        label: 'Purchase & GRN Fulfillment',
        desc: 'Supplier spend, PRO/RFQ conversion & receipts',
        to: '/reports?tab=purchases',
      });
    }
    if (showAllocations) {
      items.push({
        label: 'Allocation Variance Report',
        desc: 'Loss vs normal vs excess consumption variance',
        to: '/reports?tab=variance',
      });
    }
    if (showRecipes) {
      items.push({
        label: 'Recipe Production & Override Log',
        desc: 'Batch yields and manual empty-stock overrides',
        to: '/recipes',
      });
    }
    return items.slice(0, 6);
  }, [showReports, showInventory, showProducts, showSales, showPurchases, showAllocations, showRecipes]);

  // Dynamic Balanced Charts List (zero orphaned half-empty cards)
  const chartCards = useMemo(() => {
    const list: Array<{key: string; node: React.ReactNode}> = [];

    if (showSales || showPurchases) {
      list.push({
        key: 'sales-vs-purchases',
        node: (
          <TrendBarChart
            title={
              showSales && showPurchases
                ? 'Sales vs Purchases'
                : showSales
                ? 'Sales Revenue Performance'
                : 'Procurement Spend Performance'
            }
            subtitle={`Financial comparison (${branchScopeLabel})`}
            data={salesChartData}
            primaryLabel={showSales ? 'Sales' : 'Purchases'}
            secondaryLabel={showSales && showPurchases ? 'Purchases' : undefined}
            unitPrefix={`${currency} `}
            primaryColor="#2563EB"
            secondaryColor="#10B981"
            rightSlot={
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
                {(['daily', 'weekly', 'monthly', 'custom'] as PeriodMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPeriod(mode)}
                    style={
                      period === mode
                        ? {backgroundColor: 'var(--brand-primary)', color: '#ffffff'}
                        : undefined
                    }
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md capitalize ${
                      period === mode
                        ? 'shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            }
          />
        ),
      });
    }

    if (showInventory) {
      list.push({
        key: 'inventory-movements',
        node: (
          <TrendBarChart
            title="Inventory Movement Trends"
            subtitle={`7-day stock inflows vs consumption (${branchScopeLabel})`}
            data={movementChartData}
            primaryLabel="Stock In"
            secondaryLabel="Stock Out"
            primaryColor="#2563EB"
            secondaryColor="#F59E0B"
          />
        ),
      });
    }

    if (showSales) {
      list.push({
        key: 'monthly-revenue',
        node: (
          <AreaLineChart
            title="Monthly Revenue Trend"
            subtitle={`6-month gross revenue vs cost of goods sold (${branchScopeLabel})`}
            data={monthlyRevenueTrend}
            primaryLabel="Revenue"
            secondaryLabel="COGS"
            unitPrefix={`${currency} `}
            primaryColor="#2563EB"
            secondaryColor="#F59E0B"
          />
        ),
      });
    }

    if (showAllocations) {
      list.push({
        key: 'allocation-variance',
        node: (
          <div className="erp-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">
                  Allocation Variance &amp; Balances
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {varianceSummary.totalCount} tracked batches in {branchScopeLabel} · Click slice to
                  drill down
                </p>
              </div>
              <div className="flex items-center gap-3">
                {showReports && (
                  <Link
                    to="/reports?tab=variance"
                    className="text-xs font-medium inline-flex items-center gap-0.5 hover:underline"
                    style={{color: 'var(--brand-primary)'}}
                  >
                    Variance Report <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                )}
                {showRequisitions && (
                  <Link
                    to="/raw-materials?tab=usage"
                    className="text-xs font-medium inline-flex items-center gap-0.5 hover:underline"
                    style={{color: 'var(--brand-primary)'}}
                  >
                    Raw Materials <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                )}
              </div>
            </div>

            <AllocationVariancePieChart
              activeKey="ALL"
              onSelectSlice={(key) => {
                if (showReports) {
                  navigate(`/reports?tab=variance&status=${key}`);
                } else {
                  navigate('/raw-materials?tab=usage');
                }
              }}
              slices={[
                {
                  key: 'LOSS',
                  label: 'Loss',
                  value: varianceSummary.lossCount,
                  color: '#EF4444',
                  detailText: `-${varianceSummary.lossAmount.toLocaleString()} ${currency}`,
                },
                {
                  key: 'NORMAL',
                  label: 'Normal',
                  value: varianceSummary.normalAllCount,
                  color: systemColor,
                  detailText: `${varianceSummary.normalCount} settled · ${varianceSummary.activeCount} active`,
                },
                {
                  key: 'MORE',
                  label: 'More',
                  value: varianceSummary.moreCount,
                  color: '#10B981',
                  detailText: `+${varianceSummary.moreAmount.toLocaleString()} ${currency}`,
                },
              ]}
            />
          </div>
        ),
      });
    }

    if (showSales) {
      list.push({
        key: 'top-selling',
        node: (
          <HorizontalBreakdownChart
            title="Top 10 Selling Products"
            subtitle={`Ranked by sales revenue (${currency} · ${branchScopeLabel})`}
            items={topSelling}
            valueSuffix={` ${currency}`}
            barColor="#2563EB"
          />
        ),
      });
    }

    if (showInventory || showRecipes || showRequisitions) {
      list.push({
        key: 'top-consumed-materials',
        node: (
          <HorizontalBreakdownChart
            title="Top 10 Consumed Raw Materials"
            subtitle={`Production & kitchen consumption volume (${branchScopeLabel})`}
            items={topConsumedMaterials}
            barColor="#10B981"
          />
        ),
      });
    }

    if (!showSales && (showInventory || showProducts || showCategories)) {
      list.push({
        key: 'stock-by-category',
        node: (
          <HorizontalBreakdownChart
            title="Inventory Value by Category"
            subtitle={`Capital allocation across product categories (${currency} · ${branchScopeLabel})`}
            items={stockByCategory}
            valueSuffix={` ${currency}`}
            barColor="#2563EB"
          />
        ),
      });
    }

    return list;
  }, [
    showSales,
    showPurchases,
    showInventory,
    showAllocations,
    showReports,
    showRequisitions,
    showRecipes,
    showProducts,
    showCategories,
    branchScopeLabel,
    salesChartData,
    currency,
    period,
    movementChartData,
    monthlyRevenueTrend,
    varianceSummary,
    systemColor,
    topSelling,
    topConsumedMaterials,
    stockByCategory,
    navigate,
  ]);

  // Dynamic Bottom Operational Panels (Watchlists, Alerts, PRO Queue, Reports, Audit)
  const bottomPanels = useMemo(() => {
    const panels: Array<{key: string; node: React.ReactNode}> = [];

    if (showInventory || showProducts) {
      panels.push({
        key: 'low-stock-watchlist',
        node: (
          <div className="erp-card p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">
                  Low Stock Reorder Triggers
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Items at or below reorder threshold ({branchScopeLabel})
                </p>
              </div>
              <Link
                to={showInventory ? '/inventory' : '/products'}
                className="text-xs font-medium inline-flex items-center gap-0.5 hover:underline"
                style={{color: 'var(--brand-primary)'}}
              >
                Manage <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            {lowStockList.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                All products are above reorder levels.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {lowStockList.map((p) => {
                  const qty = branchScopedQty(p);
                  return (
                    <div key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {p.name}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          {p.sku} · Reorder at {p.reorderLevel} {p.unit}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-mono font-semibold tabular-nums shrink-0 ${
                          qty <= 0 ? 'text-[#EF4444]' : 'text-[#F59E0B]'
                        }`}
                      >
                        {qty} {p.unit}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ),
      });
    }

    if (showAlerts || showInventory) {
      panels.push({
        key: 'priority-alerts',
        node: (
          <div className="erp-card p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#F59E0B]" />
                <div>
                  <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">
                    Priority Operational Alerts
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {metrics.unreadAlertsCount} unread notifications ({branchScopeLabel})
                  </p>
                </div>
              </div>
              {showAlerts && (
                <Link
                  to="/alerts"
                  className="text-xs font-medium inline-flex items-center gap-0.5 hover:underline"
                  style={{color: 'var(--brand-primary)'}}
                >
                  All Alerts <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              )}
            </div>
            {scopedAlerts.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No active alerts in selected branch scope.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {scopedAlerts.slice(0, 6).map((a) => (
                  <div key={a.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {a.title}
                        </p>
                        {!a.isRead && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-1">
                        {a.message}
                      </p>
                    </div>
                    <ErpStatusBadge
                      label={a.severity}
                      tone={
                        a.severity === 'CRITICAL'
                          ? 'danger'
                          : a.severity === 'WARNING'
                          ? 'warning'
                          : 'primary'
                      }
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        ),
      });
    }

    if (showPurchases && purchaseRequests.length > 0) {
      panels.push({
        key: 'purchase-requests-queue',
        node: (
          <div className="erp-card p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">
                  Purchase Request Pipeline (PRO / RFQ)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {metrics.openPurchaseRequestsCount} open requests awaiting review or fulfillment
                </p>
              </div>
              <Link
                to="/purchases"
                className="text-xs font-medium inline-flex items-center gap-0.5 hover:underline"
                style={{color: 'var(--brand-primary)'}}
              >
                Procurement <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {purchaseRequests.slice(0, 5).map((pr) => (
                <div key={pr.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate font-mono">
                      {pr.requestCode} · <span className="font-sans">{pr.materialName}</span>
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Requested by {pr.requestedByName} · {pr.items?.length || 1} item(s)
                    </p>
                  </div>
                  <ErpStatusBadge
                    label={pr.status}
                    tone={
                      pr.status === 'PURCHASED'
                        ? 'success'
                        : pr.status === 'ACCEPTED'
                        ? 'primary'
                        : pr.status === 'REJECTED'
                        ? 'danger'
                        : 'warning'
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        ),
      });
    }

    if (reportShortcuts.length > 0) {
      panels.push({
        key: 'role-reports',
        node: (
          <div className="erp-card p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">
                  Role-Relevant Reports
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Direct shortcuts to analytics authorized for your role
                </p>
              </div>
              <Link
                to="/reports"
                className="text-xs font-medium inline-flex items-center gap-0.5 hover:underline"
                style={{color: 'var(--brand-primary)'}}
              >
                Reports Center <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {reportShortcuts.map((rep) => (
                <Link
                  key={rep.label}
                  to={rep.to}
                  className="p-3 rounded-[10px] border border-slate-200 dark:border-slate-800 hover:border-[var(--brand-primary)] bg-slate-50/70 dark:bg-slate-800/40 transition-colors flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {rep.label}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                      {rep.desc}
                    </p>
                  </div>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                </Link>
              ))}
            </div>
          </div>
        ),
      });
    }

    if (showAudit) {
      panels.push({
        key: 'recent-audit-activities',
        node: (
          <div className="erp-card p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white">
                  Recent Activities
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Latest system &amp; stock audit events
                </p>
              </div>
              <Link
                to="/audit-logs"
                className="text-xs font-medium inline-flex items-center gap-0.5 hover:underline"
                style={{color: 'var(--brand-primary)'}}
              >
                Audit Log <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {scopedAuditLogs.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No recent activities in selected branch scope.
                </div>
              ) : (
                scopedAuditLogs.slice(0, 6).map((log) => (
                  <div key={log.id} className="py-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-white truncate">
                        {log.eventName}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono shrink-0">
                        {new Date(log.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-1">
                      {log.description}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        ),
      });
    }

    return panels;
  }, [
    showInventory,
    showProducts,
    showAlerts,
    showPurchases,
    showAudit,
    branchScopeLabel,
    lowStockList,
    scopedAlerts,
    metrics.unreadAlertsCount,
    metrics.openPurchaseRequestsCount,
    purchaseRequests,
    reportShortcuts,
    scopedAuditLogs,
    branchFilter,
    hasAllBranches,
    allowedBranches,
  ]);

  return (
    <div className="space-y-6">
      <ErpPageHeader
        title={dashboardIdentity.title}
        subtitle={dashboardIdentity.subtitle}
        badge={dashboardIdentity.badge}
        actions={
          <BranchFilterSelect
            value={branchFilter}
            onChange={setBranchFilter}
            ariaLabel="Filter dashboard by branch"
          />
        }
      />

      {/* Row 1: Strictly Up to 6 Critical KPI Cards (Prominent Revenue/Inventory Value + Warning Alerts/Receipts + Sparklines) */}
      {primaryKpis.length > 0 && (
        <div className={`grid ${getRow1GridClass(primaryKpis.length)} gap-4`}>
          {primaryKpis.map((kpi) => (
            <ErpKpiCard
              key={kpi.key}
              label={kpi.label}
              value={kpi.value}
              icon={kpi.icon}
              tone={kpi.tone}
              prominent={kpi.prominent}
              trendPercent={kpi.trendPercent}
              trendLabel={kpi.trendLabel}
              subtitle={kpi.subtitle}
              sparkline={kpi.sparkline}
              onClick={kpi.onClick}
            />
          ))}
        </div>
      )}

      {/* Role-Scoped Quick Actions Bar */}
      {quickActions.length > 0 && (
        <div className="erp-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Quick Role Actions
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {quickActions.map((act) => {
              const Icon = act.icon;
              const isPrimary = act.tone === 'primary';
              return (
                <button
                  key={act.key}
                  type="button"
                  onClick={() => navigate(act.to)}
                  style={isPrimary ? {backgroundColor: 'var(--brand-button)'} : undefined}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    isPrimary
                      ? 'text-white shadow-xs hover:opacity-95'
                      : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-[var(--brand-primary)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{act.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Row 2: Receipt Verification Pipeline (Only shown when role handles Purchases or Inventory) */}
      {(showPurchases || showInventory) && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <ErpKpiCard
            label="Pending Verification"
            value={receiptCounters.pending}
            icon={Clock}
            tone="warning"
            subtitle="Awaiting Inventory Verification"
            onClick={() => navigate(showInventory ? '/inventory?tab=receiveQueue' : '/purchases')}
          />
          <ErpKpiCard
            label="Verified Receipts"
            value={receiptCounters.verified}
            icon={ClipboardCheck}
            tone="primary"
            subtitle="Ready to Post to Stock"
            onClick={() => navigate(showInventory ? '/inventory?tab=receiveQueue' : '/purchases')}
          />
          <ErpKpiCard
            label="Received Stock"
            value={receiptCounters.received}
            icon={CheckCircle2}
            tone="success"
            subtitle="Confirmed in Branch Inventory"
            onClick={() => navigate(showInventory ? '/inventory?tab=receiveQueue' : '/purchases')}
          />
          <ErpKpiCard
            label="Rejected Receipts"
            value={receiptCounters.rejected}
            icon={XCircle}
            tone="danger"
            subtitle="Returned to Purchasing"
            onClick={() => navigate(showInventory ? '/inventory?tab=receiveQueue' : '/purchases')}
          />
        </div>
      )}

      {period === 'custom' && (showSales || showPurchases) && (
        <div className="erp-card p-4 flex flex-wrap items-center gap-4">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Custom Chart Date Range:
          </span>
          <input
            type="date"
            value={customStart}
            onChange={(e) => setCustomStart(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
          <span className="text-xs text-slate-500">to</span>
          <input
            type="date"
            value={customEnd}
            onChange={(e) => setCustomEnd(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
          />
        </div>
      )}

      {/* Balanced Dynamic Charts Grid (Zero Half-Empty Orphaned Slots) */}
      {chartCards.length > 0 && (
        <div
          className={`grid grid-cols-1 ${chartCards.length > 1 ? 'xl:grid-cols-2' : ''} gap-6`}
        >
          {chartCards.map((chart, idx) => {
            const isOddLast =
              chartCards.length > 1 &&
              chartCards.length % 2 === 1 &&
              idx === chartCards.length - 1;
            return (
              <div key={chart.key} className={isOddLast ? 'xl:col-span-2' : undefined}>
                {chart.node}
              </div>
            );
          })}
        </div>
      )}

      {/* Role-Relevant Watchlists, Alerts, Reports & Activity Feeds */}
      {bottomPanels.length > 0 && (
        <div className="space-y-4">
          <ErpSectionHeader
            title="Operational Watchlists & Intelligence"
            subtitle="Live alerts, reorder triggers, procurement queue, and role-relevant reports"
          />
          <div
            className={`grid grid-cols-1 ${
              bottomPanels.length > 1 ? 'lg:grid-cols-2' : ''
            } gap-6`}
          >
            {bottomPanels.map((panel, idx) => {
              const isOddLast =
                bottomPanels.length > 1 &&
                bottomPanels.length % 2 === 1 &&
                idx === bottomPanels.length - 1;
              return (
                <div key={panel.key} className={isOddLast ? 'lg:col-span-2' : undefined}>
                  {panel.node}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {primaryKpis.length === 0 &&
        quickActions.length === 0 &&
        chartCards.length === 0 &&
        bottomPanels.length === 0 && (
          <div className="erp-card p-8 text-center max-w-xl mx-auto">
            <ShieldCheck className="w-8 h-8 text-[#2563EB] mx-auto mb-2" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Role-Scoped Workspace Active
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
              Your dashboard automatically displays KPIs, charts, and alerts for modules assigned to your role ({user?.roleName || 'Assigned Role'}). Contact your Super Admin if you need additional operational modules enabled.
            </p>
          </div>
        )}
    </div>
  );
};
