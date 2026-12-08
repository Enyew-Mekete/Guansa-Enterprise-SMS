import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Link, Outlet, useLocation, useNavigate} from 'react-router-dom';
import {
  Activity,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  BarChart3,
  Bell,
  BookOpen,
  Boxes,
  ChefHat,
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CloudOff,
  FileText,
  FolderTree,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sun,
  Users,
  X,
} from 'lucide-react';
import {useAuth} from '../../context/AuthContext.tsx';
import {useTheme} from '../../context/ThemeContext.tsx';
import {useToast} from '../../context/ToastContext.tsx';
import {isAlertVisibleForHooks} from '../../lib/alertAccess.ts';
import {api, getErrorMessage} from '../../lib/api.ts';
import {findProductByScanCode} from '../../lib/codeGenerators.ts';
import type {ModuleKey} from '../../types/index.ts';
import {matchesAlertBranchScope} from '../ui/BranchFilterSelect.tsx';
import {Modal} from '../ui/Modal.tsx';
import {PWAInstallButton} from '../ui/PWAInstallButton.tsx';

interface NavItem {
  label: string;
  to: string;
  module: ModuleKey;
  icon: React.ComponentType<{className?: string}>;
}

const NAV_ITEMS: NavItem[] = [
  {label: 'Dashboard', to: '/', module: 'dashboard', icon: LayoutDashboard},
  {label: 'Products', to: '/products', module: 'products', icon: Package},
  {label: 'Categories', to: '/categories', module: 'categories', icon: FolderTree},
  {label: 'Inventory', to: '/inventory', module: 'inventory', icon: Boxes},
  {label: 'Raw Materials', to: '/raw-materials', module: 'requisitions', icon: ClipboardList},
  {label: 'Recipes', to: '/recipes', module: 'recipes', icon: ChefHat},
  {label: 'Purchases', to: '/purchases', module: 'purchases', icon: ShoppingCart},
  {label: 'Sales & POS', to: '/sales', module: 'sales', icon: Receipt},
  {label: 'Reports', to: '/reports', module: 'reports', icon: BarChart3},
  {label: 'Alerts', to: '/alerts', module: 'alerts', icon: Bell},
  {label: 'Roles', to: '/roles', module: 'roles', icon: ShieldCheck},
  {label: 'Users', to: '/users', module: 'users', icon: Users},
  {label: 'Audit Logs', to: '/audit-logs', module: 'auditLogs', icon: Activity},
  {label: 'Settings', to: '/settings', module: 'settings', icon: Settings},
];

const SEARCH_HISTORY_KEY = 'guansa_maed_search_history';

interface SearchResult {
  id: string;
  entityType: string;
  title: string;
  subtitle: string;
  route: string;
}

export const AppLayout: React.FC = () => {
  const {
    user,
    data,
    isOnline,
    pendingSyncCount,
    logout,
    refreshData,
    updateLocalSnapshot,
    syncNow,
    can,
    canSpecial,
    hasAllBranches,
    allowedBranches,
  } = useAuth();
  const {theme, toggleMode} = useTheme();
  const {toast} = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(() => location.pathname === '/categories');
  const [inventoryOpen, setInventoryOpen] = useState(() => location.pathname === '/inventory');
  const [rawMaterialsOpen, setRawMaterialsOpen] = useState(
    () => location.pathname === '/raw-materials' || location.pathname === '/stock-requests'
  );
  const [purchasesOpen, setPurchasesOpen] = useState(() => location.pathname === '/purchases');
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const clearedPanelStorageKey = `guansa_maed_notif_panel_cleared_${user?.id || 'anon'}`;
  const [clearedPanelAlertIds, setClearedPanelAlertIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(
        `guansa_maed_notif_panel_cleared_${user?.id || 'anon'}`
      );
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(clearedPanelStorageKey);
      setClearedPanelAlertIds(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      setClearedPanelAlertIds([]);
    }
  }, [clearedPanelStorageKey]);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchHistory, setSearchHistory] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const guideRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);

  useEffect(() => {
    if (user?.mustChangePassword) {
      setPwModalOpen(true);
    }
  }, [user?.mustChangePassword]);

  useEffect(() => {
    if (location.pathname === '/categories') setCategoriesOpen(true);
    if (location.pathname === '/inventory') setInventoryOpen(true);
    if (location.pathname === '/raw-materials' || location.pathname === '/stock-requests') {
      setRawMaterialsOpen(true);
    }
    if (location.pathname === '/purchases') {
      setPurchasesOpen(true);
    }
  }, [location.pathname]);

  useEffect(() => {
    setGuideOpen(false);
    setNotifOpen(false);
    setProfileOpen(false);
    setSearchFocused(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGuideOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setGuideOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
        setSearchFocused(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const handleOutsidePointer = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (searchBoxRef.current && !searchBoxRef.current.contains(target)) {
        setSearchFocused(false);
      }
      if (guideRef.current && !guideRef.current.contains(target)) {
        setGuideOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsidePointer, true);
    document.addEventListener('touchstart', handleOutsidePointer, true);
    return () => {
      document.removeEventListener('mousedown', handleOutsidePointer, true);
      document.removeEventListener('touchstart', handleOutsidePointer, true);
    };
  }, []);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      if (isOnline) {
        try {
          const res = await api.get<{results: SearchResult[]}>('/search', {params: {q}});
          setSearchResults(res.data.results);
          return;
        } catch {
          // fallback to offline search
        }
      }
      if (!data) return;
      const ql = q.toLowerCase();
      const local: SearchResult[] = [];
      for (const p of data.products) {
        if (
          p.name.toLowerCase().includes(ql) ||
          p.sku.toLowerCase().includes(ql) ||
          p.barcode.toLowerCase().includes(ql)
        ) {
          local.push({
            id: p.id,
            entityType: 'Product',
            title: p.name,
            subtitle: `${p.sku} · ${p.currentQty} ${p.unit}`,
            route: '/products',
          });
        }
      }
      for (const c of data.categories) {
        if (c.name.toLowerCase().includes(ql)) {
          local.push({
            id: c.id,
            entityType: 'Category',
            title: c.name,
            subtitle: c.description || 'Category',
            route: '/categories',
          });
        }
      }
      for (const r of data.recipes) {
        if (r.name.toLowerCase().includes(ql)) {
          local.push({
            id: r.id,
            entityType: 'Recipe',
            title: r.name,
            subtitle: `Yield: ${r.outputYieldQty} ${r.outputUnit}`,
            route: '/recipes',
          });
        }
      }
      for (const s of data.sales) {
        if (
          s.invoiceNumber.toLowerCase().includes(ql) ||
          s.customerName.toLowerCase().includes(ql)
        ) {
          local.push({
            id: s.id,
            entityType: 'Sale',
            title: `${s.invoiceNumber} — ${s.customerName}`,
            subtitle: `${s.totalAmount.toLocaleString()} ETB`,
            route: '/sales',
          });
        }
      }
      for (const pur of data.purchases) {
        if (
          pur.grnNumber.toLowerCase().includes(ql) ||
          pur.supplierName.toLowerCase().includes(ql)
        ) {
          local.push({
            id: pur.id,
            entityType: 'Purchase',
            title: `${pur.grnNumber} — ${pur.supplierName}`,
            subtitle: `${pur.totalAmount.toLocaleString()} ETB`,
            route: '/purchases',
          });
        }
      }
      for (const reqItem of data.requisitions || []) {
        if (
          reqItem.requestCode.toLowerCase().includes(ql) ||
          reqItem.requestedByName.toLowerCase().includes(ql)
        ) {
          local.push({
            id: reqItem.id,
            entityType: 'Raw Material Request',
            title: `${reqItem.requestCode} — ${reqItem.requestedByName}`,
            subtitle: `${reqItem.requestedQty} ${reqItem.unit} · ${reqItem.status}`,
            route: can('inventory', 'view')
              ? '/inventory?tab=rawMaterialQueue'
              : '/raw-materials?tab=requests',
          });
        }
      }
      for (const pr of data.purchaseRequests || []) {
        const itemsMatch = (pr.items || []).some(
          (it) =>
            it.materialName.toLowerCase().includes(ql) ||
            (it.sku || '').toLowerCase().includes(ql)
        );
        if (
          !pr.deletedAt &&
          (pr.requestCode.toLowerCase().includes(ql) ||
            pr.materialName.toLowerCase().includes(ql) ||
            pr.sku.toLowerCase().includes(ql) ||
            (pr.requestedByName || '').toLowerCase().includes(ql) ||
            itemsMatch)
        ) {
          local.push({
            id: pr.id,
            entityType: 'Purchase Request',
            title: `${pr.requestCode} — ${pr.materialName}`,
            subtitle: `${pr.requestedQty} ${pr.unit} · ${pr.requestedByName} · ${pr.status}`,
            route: can('purchases', 'view') ? '/purchases?tab=requests' : '/inventory?tab=purchaseRequests',
          });
        }
      }
      setSearchResults(local.slice(0, 15));
    }, 180);

    return () => window.clearTimeout(timer);
  }, [searchQuery, isOnline, data]);

  const recordSearchHistory = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    const next = [clean, ...searchHistory.filter((h) => h !== clean)].slice(0, 6);
    setSearchHistory(next);
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
  };

  const handleSelectSearchResult = (item: SearchResult) => {
    recordSearchHistory(searchQuery);
    setSearchFocused(false);
    navigate(item.route);
  };

  const visibleNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => item.module === 'dashboard' || can(item.module, 'view')),
    [can]
  );

  const visibleAlerts = useMemo(() => {
    const allowedSet = new Set(allowedBranches.map((b) => b.id));
    return (data?.alerts || []).filter((a) => {
      if (!isAlertVisibleForHooks(a.type, can, canSpecial)) return false;
      return matchesAlertBranchScope({
        alert: a,
        branchFilter: 'ALL',
        hasAllBranches,
        effectiveAllowedBranchIds: allowedSet,
        branches: data?.branches || [],
        products: data?.products || [],
        users: data?.users || [],
      });
    });
  }, [
    data?.alerts,
    data?.branches,
    data?.products,
    data?.users,
    allowedBranches,
    hasAllBranches,
    can,
    canSpecial,
  ]);

  const clearedPanelIdSet = useMemo(
    () => new Set(clearedPanelAlertIds),
    [clearedPanelAlertIds]
  );

  const panelAlerts = useMemo(
    () => visibleAlerts.filter((a) => !clearedPanelIdSet.has(a.id)),
    [visibleAlerts, clearedPanelIdSet]
  );

  const unreadAlerts = useMemo(
    () => visibleAlerts.filter((a) => !a.isRead),
    [visibleAlerts]
  );

  const pendingReqsCount = useMemo(() => {
    const allowedSet = new Set(allowedBranches.map((b) => b.id));
    return (data?.requisitions || []).filter(
      (r) =>
        !r.deletedAt &&
        r.status === 'PENDING' &&
        (hasAllBranches || allowedSet.has(r.branchId))
    ).length;
  }, [data?.requisitions, allowedBranches, hasAllBranches]);

  const pendingPurchasesCount = useMemo(
    () =>
      (data?.purchases || []).filter(
        (p) =>
          !p.deletedAt &&
          (p.status === 'PENDING_VERIFICATION' ||
            p.status === 'VERIFIED' ||
            p.status === 'PARTIALLY_RECEIVED')
      ).length,
    [data?.purchases]
  );

  const pendingPurchaseRequestsCount = useMemo(
    () =>
      (data?.purchaseRequests || []).filter((r) => !r.deletedAt && r.status === 'PENDING')
        .length,
    [data?.purchaseRequests]
  );

  const handleMarkAllRead = async () => {
    const visibleIds = new Set(visibleAlerts.map((a) => a.id));
    updateLocalSnapshot((prev) => ({
      ...prev,
      alerts: prev.alerts.map((a) =>
        visibleIds.has(a.id) ? {...a, isRead: true} : a
      ),
    }));
    try {
      await api.post('/alerts/read-all');
      toast('All Alerts Marked Read', 'All visible notifications marked as read.', 'success');
      await refreshData();
    } catch (err) {
      await refreshData();
      toast('Error', getErrorMessage(err), 'error');
    }
  };

  const handleClearNotifPanel = () => {
    const nextIds = Array.from(
      new Set([...clearedPanelAlertIds, ...visibleAlerts.map((a) => a.id)])
    ).slice(-500);
    setClearedPanelAlertIds(nextIds);
    try {
      localStorage.setItem(clearedPanelStorageKey, JSON.stringify(nextIds));
    } catch {
      // ignore storage quota errors
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwSaving(true);
    try {
      await api.post('/auth/change-password', {
        oldPassword,
        newPassword,
        confirmPassword,
      });
      toast('Password Updated', 'Your password has been updated securely.', 'success');
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwModalOpen(false);
      await refreshData();
    } catch (err) {
      toast('Password Update Failed', getErrorMessage(err), 'error');
    } finally {
      setPwSaving(false);
    }
  };

  const currentNav = NAV_ITEMS.find(
    (n) =>
      n.to === location.pathname ||
      (n.module === 'requisitions' && location.pathname === '/stock-requests')
  );
  const currentSearchParams = new URLSearchParams(location.search);
  const currentActionParam = currentSearchParams.get('action');
  const currentTabParam = currentSearchParams.get('tab');
  const currentTypeParam = currentSearchParams.get('type');

  const hasCustomSidebarBg = Boolean(theme.sidebarBgColor);
  const hasCustomSidebarText = Boolean(theme.sidebarTextColor);
  const sidebarStyle: React.CSSProperties = {
    ...(hasCustomSidebarBg ? {backgroundColor: theme.sidebarBgColor} : {}),
    ...(hasCustomSidebarText ? {color: theme.sidebarTextColor} : {}),
  };

  const sidebarContent = (
    <div
      style={sidebarStyle}
      className={`flex flex-col h-full border-r border-slate-200 dark:border-slate-800 ${
        hasCustomSidebarBg ? '' : 'bg-white dark:bg-slate-900'
      }`}
    >
      {/* Brand Lockup */}
      <div className="h-14 px-4 flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <img
          src="/logo.png"
          alt="Guansa Ma'ed Logo"
          className="w-8 h-8 rounded-lg object-contain shrink-0"
        />
        <div className="min-w-0">
          <p
            style={
              hasCustomSidebarText
                ? {color: theme.sidebarTextColor}
                : {color: 'var(--brand-primary)'}
            }
            className="text-sm font-bold tracking-tight truncate"
          >
            {data?.config?.company?.name || "Guansa Ma'ed"}
          </p>
          <p
            style={
              hasCustomSidebarText
                ? {color: theme.sidebarTextColor, opacity: 0.8}
                : undefined
            }
            className={`text-[10.5px] font-medium truncate ${
              hasCustomSidebarText ? '' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Enterprise ERP Suite
          </p>
        </div>
      </div>

      {/* Scrollable Compact Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const active = location.pathname === item.to;

          if (item.module === 'categories') {
            const catSubItems = [
              {
                label: 'All Categories',
                to: '/categories',
                icon: FolderTree,
                isActive: location.pathname === '/categories' && !currentTypeParam,
              },
              {
                label: 'Product Category',
                to: '/categories?type=PRODUCT',
                icon: Package,
                isActive:
                  location.pathname === '/categories' && currentTypeParam === 'PRODUCT',
              },
              {
                label: 'Raw Material Category',
                to: '/categories?type=RAW_MATERIAL',
                icon: Boxes,
                isActive:
                  location.pathname === '/categories' && currentTypeParam === 'RAW_MATERIAL',
              },
            ];

            return (
              <div key={item.to} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    if (location.pathname !== '/categories') {
                      navigate('/categories');
                      setCategoriesOpen(true);
                      setMobileNavOpen(false);
                    } else {
                      setCategoriesOpen((prev) => !prev);
                    }
                  }}
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--brand-primary-soft)',
                          color: 'var(--brand-primary)',
                        }
                      : hasCustomSidebarText
                      ? {color: theme.sidebarTextColor}
                      : undefined
                  }
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'font-semibold'
                      : hasCustomSidebarText
                      ? 'hover:bg-black/5 dark:hover:bg-white/10'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                      categoriesOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {categoriesOpen && (
                  <div className="pl-3.5 ml-3 border-l border-slate-200 dark:border-slate-700 space-y-0.5">
                    {catSubItems.map((sub) => {
                      const SubIcon = sub.icon;
                      return (
                        <Link
                          key={sub.to}
                          to={sub.to}
                          onClick={() => setMobileNavOpen(false)}
                          style={
                            sub.isActive
                              ? {
                                  backgroundColor: 'var(--brand-primary-soft)',
                                  color: 'var(--brand-primary)',
                                }
                              : hasCustomSidebarText
                              ? {color: theme.sidebarTextColor, opacity: 0.85}
                              : undefined
                          }
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                            sub.isActive
                              ? 'font-semibold'
                              : hasCustomSidebarText
                              ? 'hover:bg-black/5 dark:hover:bg-white/10'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <SubIcon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate flex-1">{sub.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          if (item.module === 'inventory') {
            const subItems = [
              {
                label: 'Stock Overview',
                to: '/inventory',
                icon: Boxes,
                visible: true,
                isActive:
                  location.pathname === '/inventory' &&
                  !currentActionParam &&
                  currentTabParam !== 'receiveQueue' &&
                  currentTabParam !== 'rawMaterialQueue' &&
                  currentTabParam !== 'purchaseRequests',
              },
              {
                label: 'Purchase Requests',
                to: '/inventory?tab=purchaseRequests',
                icon: FileText,
                visible: true,
                isActive:
                  location.pathname === '/inventory' &&
                  currentTabParam === 'purchaseRequests',
              },
              {
                label: 'Stock Receive Queue',
                to: '/inventory?tab=receiveQueue',
                icon: ClipboardCheck,
                visible: true,
                isActive:
                  location.pathname === '/inventory' && currentTabParam === 'receiveQueue',
              },
              {
                label: 'Raw Material Queue',
                to: '/inventory?tab=rawMaterialQueue',
                icon: ClipboardList,
                visible: true,
                badge: pendingReqsCount > 0 ? pendingReqsCount : undefined,
                isActive:
                  location.pathname === '/inventory' &&
                  currentTabParam === 'rawMaterialQueue',
              },
              {
                label: 'Receive Stock',
                to: '/inventory?action=receive',
                icon: ArrowDownToLine,
                visible: can('inventory', 'create'),
                isActive:
                  location.pathname === '/inventory' && currentActionParam === 'receive',
              },
              {
                label: 'Stock Transfer',
                to: '/inventory?action=transfer',
                icon: ArrowLeftRight,
                visible: can('inventory', 'update'),
                isActive:
                  location.pathname === '/inventory' && currentActionParam === 'transfer',
              },
              {
                label: 'Stock Out / Adjustment',
                to: '/inventory?action=out',
                icon: ArrowUpFromLine,
                visible: can('inventory', 'update'),
                isActive:
                  location.pathname === '/inventory' && currentActionParam === 'out',
              },
            ].filter((s) => s.visible);

            return (
              <div key={item.to} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => setInventoryOpen((prev) => !prev)}
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--brand-primary-soft)',
                          color: 'var(--brand-primary)',
                        }
                      : hasCustomSidebarText
                      ? {color: theme.sidebarTextColor}
                      : undefined
                  }
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'font-semibold'
                      : hasCustomSidebarText
                      ? 'hover:bg-black/5 dark:hover:bg-white/10'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                      inventoryOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {inventoryOpen && (
                  <div className="pl-3.5 ml-3 border-l border-slate-200 dark:border-slate-700 space-y-0.5">
                    {subItems.map((sub) => {
                      const SubIcon = sub.icon;
                      return (
                        <Link
                          key={sub.to}
                          to={sub.to}
                          onClick={() => setMobileNavOpen(false)}
                          style={
                            sub.isActive
                              ? {
                                  backgroundColor: 'var(--brand-primary-soft)',
                                  color: 'var(--brand-primary)',
                                }
                              : hasCustomSidebarText
                              ? {color: theme.sidebarTextColor, opacity: 0.85}
                              : undefined
                          }
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                            sub.isActive
                              ? 'font-semibold'
                              : hasCustomSidebarText
                              ? 'hover:bg-black/5 dark:hover:bg-white/10'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <SubIcon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate flex-1">{sub.label}</span>
                          {sub.to === '/inventory?tab=purchaseRequests' &&
                            pendingPurchaseRequestsCount > 0 && (
                              <span className="text-[11px] font-mono font-bold text-[#F59E0B]">
                                {pendingPurchaseRequestsCount}
                              </span>
                            )}
                          {sub.to === '/inventory?tab=receiveQueue' && pendingPurchasesCount > 0 && (
                            <span className="text-[11px] font-mono font-bold text-[#F59E0B]">
                              {pendingPurchasesCount}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          if (item.module === 'requisitions') {
            const isReqRoute =
              location.pathname === '/raw-materials' || location.pathname === '/stock-requests';
            const reqSubItems = [
              {
                label: 'Available Raw Material',
                to: '/raw-materials?tab=available',
                icon: Boxes,
                isActive: isReqRoute && (!currentTabParam || currentTabParam === 'available'),
              },
              {
                label: 'My Usage',
                to: '/raw-materials?tab=usage',
                icon: ClipboardCheck,
                isActive:
                  isReqRoute &&
                  (currentTabParam === 'usage' || currentTabParam === 'allocations'),
              },
              {
                label: 'Requisition Queue',
                to: '/raw-materials?tab=requests',
                icon: ClipboardList,
                isActive: isReqRoute && currentTabParam === 'requests',
                badge: pendingReqsCount,
              },
            ];

            return (
              <div key={item.to} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    if (!isReqRoute || (currentTabParam && currentTabParam !== 'available')) {
                      navigate('/raw-materials?tab=available');
                      setRawMaterialsOpen(true);
                      setMobileNavOpen(false);
                    } else {
                      setRawMaterialsOpen((prev) => !prev);
                    }
                  }}
                  style={
                    isReqRoute
                      ? {
                          backgroundColor: 'var(--brand-primary-soft)',
                          color: 'var(--brand-primary)',
                        }
                      : hasCustomSidebarText
                      ? {color: theme.sidebarTextColor}
                      : undefined
                  }
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                    isReqRoute
                      ? 'font-semibold'
                      : hasCustomSidebarText
                      ? 'hover:bg-black/5 dark:hover:bg-white/10'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {pendingReqsCount > 0 && (
                      <span className="text-xs font-mono font-semibold text-[#F59E0B]">
                        {pendingReqsCount}
                      </span>
                    )}
                    <ChevronDown
                      className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                        rawMaterialsOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>

                {rawMaterialsOpen && (
                  <div className="pl-3.5 ml-3 border-l border-slate-200 dark:border-slate-700 space-y-0.5">
                    {reqSubItems.map((sub) => {
                      const SubIcon = sub.icon;
                      return (
                        <Link
                          key={sub.to}
                          to={sub.to}
                          onClick={() => setMobileNavOpen(false)}
                          style={
                            sub.isActive
                              ? {
                                  backgroundColor: 'var(--brand-primary-soft)',
                                  color: 'var(--brand-primary)',
                                }
                              : hasCustomSidebarText
                              ? {color: theme.sidebarTextColor, opacity: 0.85}
                              : undefined
                          }
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            sub.isActive
                              ? 'font-semibold'
                              : hasCustomSidebarText
                              ? 'hover:bg-black/5 dark:hover:bg-white/10'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <SubIcon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate flex-1">{sub.label}</span>
                          {Boolean(sub.badge && sub.badge > 0) && (
                            <span className="text-[11px] font-mono font-bold text-[#F59E0B]">
                              {sub.badge}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          if (item.module === 'purchases') {
            const isPurchasesRoute = location.pathname === '/purchases';
            const purchasesSubItems = [
              {
                label: 'Recorded Purchases',
                to: '/purchases?tab=recorded',
                icon: ShoppingCart,
                isActive: isPurchasesRoute && currentTabParam !== 'requests',
                badge: 0,
              },
              {
                label: 'Purchase Requests',
                to: '/purchases?tab=requests',
                icon: ClipboardList,
                isActive: isPurchasesRoute && currentTabParam === 'requests',
                badge: pendingPurchaseRequestsCount,
              },
            ];

            return (
              <div key={item.to} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    if (!isPurchasesRoute) {
                      navigate('/purchases?tab=recorded');
                      setPurchasesOpen(true);
                      setMobileNavOpen(false);
                    } else {
                      setPurchasesOpen((prev) => !prev);
                    }
                  }}
                  style={
                    isPurchasesRoute
                      ? {
                          backgroundColor: 'var(--brand-primary-soft)',
                          color: 'var(--brand-primary)',
                        }
                      : hasCustomSidebarText
                      ? {color: theme.sidebarTextColor}
                      : undefined
                  }
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                    isPurchasesRoute
                      ? 'font-semibold'
                      : hasCustomSidebarText
                      ? 'hover:bg-black/5 dark:hover:bg-white/10'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    {pendingPurchaseRequestsCount > 0 && (
                      <span className="text-xs font-mono font-semibold text-[#F59E0B]">
                        {pendingPurchaseRequestsCount}
                      </span>
                    )}
                    <ChevronDown
                      className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                        purchasesOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </button>

                {purchasesOpen && (
                  <div className="pl-3.5 ml-3 border-l border-slate-200 dark:border-slate-700 space-y-0.5">
                    {purchasesSubItems.map((sub) => {
                      const SubIcon = sub.icon;
                      return (
                        <Link
                          key={sub.to}
                          to={sub.to}
                          onClick={() => setMobileNavOpen(false)}
                          style={
                            sub.isActive
                              ? {
                                  backgroundColor: 'var(--brand-primary-soft)',
                                  color: 'var(--brand-primary)',
                                }
                              : hasCustomSidebarText
                              ? {color: theme.sidebarTextColor, opacity: 0.85}
                              : undefined
                          }
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                            sub.isActive
                              ? 'font-semibold'
                              : hasCustomSidebarText
                              ? 'hover:bg-black/5 dark:hover:bg-white/10'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <SubIcon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate flex-1">{sub.label}</span>
                          {sub.badge > 0 && (
                            <span className="text-[11px] font-mono font-bold text-[#F59E0B]">
                              {sub.badge}
                            </span>
                          )}
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          return (
            <Link
              key={item.to}
              to={item.to}
              onClick={() => setMobileNavOpen(false)}
              style={
                active
                  ? {
                      backgroundColor: 'var(--brand-primary-soft)',
                      color: 'var(--brand-primary)',
                    }
                  : hasCustomSidebarText
                  ? {color: theme.sidebarTextColor}
                  : undefined
              }
              className={`flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'font-semibold'
                  : hasCustomSidebarText
                  ? 'hover:bg-black/5 dark:hover:bg-white/10'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.module === 'alerts' && unreadAlerts.length > 0 && (
                <span className="text-xs font-mono font-bold text-[#EF4444]">
                  {unreadAlerts.length}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Bottom User Summary */}
      <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 shrink-0">
        <div
          className={`px-2.5 py-2 rounded-[10px] border border-slate-200 dark:border-slate-800 flex items-center gap-2.5 ${
            hasCustomSidebarBg ? 'bg-black/5 dark:bg-white/10' : 'bg-slate-50 dark:bg-slate-800/60'
          }`}
        >
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-bold text-white shrink-0"
            style={{backgroundColor: 'var(--brand-primary)'}}
          >
            {(user?.fullName || 'GM').slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p
              style={hasCustomSidebarText ? {color: theme.sidebarTextColor} : undefined}
              className={`text-xs font-semibold truncate ${
                hasCustomSidebarText ? '' : 'text-slate-900 dark:text-white'
              }`}
            >
              {user?.fullName}
            </p>
            <p
              style={
                hasCustomSidebarText
                  ? {color: theme.sidebarTextColor, opacity: 0.8}
                  : undefined
              }
              className={`text-[10.5px] truncate ${
                hasCustomSidebarText ? '' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {user?.roleName} · {user?.branchName?.split(' - ')[0]}
            </p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Fixed Desktop Sidebar */}
      <aside className="hidden lg:block fixed inset-y-0 left-0 w-60 z-30 no-print">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-60 max-w-[80vw] h-full z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="lg:pl-60 flex flex-col min-h-screen">
        {/* Sticky Top Navigation */}
        <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 px-4 sm:px-5 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              aria-label="Open navigation menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div
              className="hidden sm:flex items-center gap-1.5 text-xs min-w-0"
              style={{color: 'var(--brand-heading)'}}
            >
              <span className="truncate font-semibold opacity-80">
                {data?.config?.company?.name || "Guansa Ma'ed"}
              </span>
              <span className="opacity-60">/</span>
              <span className="font-bold truncate">
                {currentNav?.label || 'Workspace'}
              </span>
            </div>
          </div>

          {/* Global Search Engine */}
          <div ref={searchBoxRef} className="relative flex-1 max-w-md">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const scanned = data?.products
                      ? findProductByScanCode(data.products, searchQuery)
                      : undefined;
                    if (scanned && can('products', 'view')) {
                      recordSearchHistory(searchQuery);
                      setSearchFocused(false);
                      toast(
                        'Product Scanned',
                        `${scanned.name} (${scanned.sku} · ${scanned.barcode})`,
                        'success'
                      );
                      navigate('/products');
                      return;
                    }
                    if (searchResults[0]) {
                      handleSelectSearchResult(searchResults[0]);
                    }
                  }
                }}
                placeholder="Search products, SKU, barcode, recipes, sales... (Ctrl+K)"
                className="w-full pl-8 pr-8 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {searchFocused && (searchQuery.trim() || searchHistory.length > 0) && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl max-h-96 overflow-y-auto z-50">
                {!searchQuery.trim() && searchHistory.length > 0 && (
                  <div className="p-2">
                    <div className="flex items-center justify-between px-2 py-1">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <History className="w-3 h-3" /> Recent Searches
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchHistory([]);
                          localStorage.removeItem(SEARCH_HISTORY_KEY);
                        }}
                        className="text-[11px] text-slate-500 hover:underline"
                      >
                        Clear
                      </button>
                    </div>
                    {searchHistory.map((term) => (
                      <button
                        key={term}
                        type="button"
                        onClick={() => setSearchQuery(term)}
                        className="w-full text-left px-3 py-1.5 text-xs rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-800 dark:text-slate-200"
                      >
                        <Clock className="w-3 h-3 text-slate-400" />
                        {term}
                      </button>
                    ))}
                  </div>
                )}

                {searchQuery.trim() && searchResults.length === 0 && (
                  <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    No matching records for "{searchQuery}".
                  </div>
                )}

                {searchResults.length > 0 && (
                  <div className="p-1.5 divide-y divide-slate-100 dark:divide-slate-800">
                    {searchResults.map((res) => (
                      <button
                        key={`${res.entityType}-${res.id}`}
                        type="button"
                        onClick={() => handleSelectSearchResult(res)}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p
                            className="text-xs font-semibold truncate"
                            style={{color: 'var(--brand-primary)'}}
                          >
                            {res.title}
                          </p>
                          <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                            {res.subtitle}
                          </p>
                        </div>
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                          {res.entityType}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Action Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <div ref={guideRef} className="relative">
              <button
                type="button"
                aria-expanded={guideOpen}
                onClick={() => {
                  setGuideOpen((o) => !o);
                  setNotifOpen(false);
                  setProfileOpen(false);
                  setSearchFocused(false);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[var(--brand-primary)] whitespace-nowrap cursor-pointer"
                title="Download System User Manual (Word & PDF)"
              >
                <BookOpen
                  className="w-3.5 h-3.5 shrink-0"
                  style={{color: 'var(--brand-primary)'}}
                />
                <span className="hidden md:inline">User Guide</span>
              </button>

              {guideOpen && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl z-50 p-2">
                  <div className="px-2.5 py-1.5 border-b border-slate-200 dark:border-slate-800 mb-1">
                    <p
                      className="text-xs font-bold"
                      style={{color: 'var(--brand-primary)'}}
                    >
                      System User Manual
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Complete ERP reference & workflow guide
                    </p>
                  </div>
                  <a
                    href="/docs/Guansa-Maed-User-Manual.docx"
                    download="Guansa-Maed-User-Manual.docx"
                    onClick={() => setGuideOpen(false)}
                    className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100"
                  >
                    <FileText
                      className="w-3.5 h-3.5 shrink-0"
                      style={{color: 'var(--brand-primary)'}}
                    />
                    Download Word (.docx)
                  </a>
                  <a
                    href="/docs/Guansa-Maed-User-Manual.pdf"
                    download="Guansa-Maed-User-Manual.pdf"
                    onClick={() => setGuideOpen(false)}
                    className="w-full flex items-center gap-2 px-2.5 py-2 text-xs font-medium rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100"
                  >
                    <FileText
                      className="w-3.5 h-3.5 shrink-0"
                      style={{color: 'var(--brand-primary)'}}
                    />
                    Download PDF (.pdf)
                  </a>
                </div>
              )}
            </div>

            <PWAInstallButton />
            {(!isOnline || pendingSyncCount > 0) && (
              <button
                type="button"
                onClick={() => {
                  setGuideOpen(false);
                  setNotifOpen(false);
                  setProfileOpen(false);
                  void syncNow();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 whitespace-nowrap"
                title="Offline synchronization queue"
              >
                {isOnline ? (
                  <RefreshCw className="w-3.5 h-3.5" />
                ) : (
                  <CloudOff className="w-3.5 h-3.5" />
                )}
                <span>
                  {isOnline ? `Sync (${pendingSyncCount})` : `Offline (${pendingSyncCount})`}
                </span>
              </button>
            )}

            {/* Notification Bell */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                aria-expanded={notifOpen}
                onClick={() => {
                  setNotifOpen((o) => !o);
                  setProfileOpen(false);
                  setGuideOpen(false);
                  setSearchFocused(false);
                }}
                className="relative p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-[var(--brand-primary)] cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadAlerts.length > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-[#EF4444] text-[10px] font-mono font-bold text-white flex items-center justify-center">
                    {unreadAlerts.length > 9 ? '9+' : unreadAlerts.length}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-1.5 w-80 rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">
                      Alerts ({unreadAlerts.length} unread)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleMarkAllRead()}
                      disabled={unreadAlerts.length === 0}
                      className="text-xs font-medium hover:underline disabled:opacity-45 disabled:no-underline cursor-pointer"
                      style={{color: 'var(--brand-primary)'}}
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {panelAlerts.slice(0, 6).map((a) => (
                      <div
                        key={a.id}
                        className={`px-4 py-2.5 text-xs ${
                          a.isRead
                            ? 'opacity-65 bg-slate-50/60 dark:bg-slate-900/60'
                            : 'bg-blue-50/40 dark:bg-blue-950/20'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-semibold text-slate-900 dark:text-white">
                            {a.title}
                          </p>
                          {!a.isRead && (
                            <span
                              className="w-2 h-2 rounded-full bg-[#2563EB] shrink-0 mt-1"
                              title="Unread"
                            />
                          )}
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                          {a.message}
                        </p>
                      </div>
                    ))}
                    {panelAlerts.length === 0 && (
                      <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                        {visibleAlerts.length > 0
                          ? 'Notification panel cleared. Click "View all alerts" to view full alert history.'
                          : 'No alerts at this time.'}
                      </div>
                    )}
                  </div>
                  <div className="border-t border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40">
                    <Link
                      to="/alerts"
                      onClick={() => setNotifOpen(false)}
                      className="flex-1 text-center py-1.5 px-2.5 text-xs font-semibold rounded-lg hover:bg-white dark:hover:bg-slate-800 transition-colors"
                      style={{color: 'var(--brand-primary)'}}
                    >
                      View all alerts
                    </Link>
                    <button
                      type="button"
                      onClick={handleClearNotifPanel}
                      disabled={panelAlerts.length === 0}
                      className="py-1.5 px-3 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      title="Remove notifications from this notification panel only"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={() => {
                setGuideOpen(false);
                setNotifOpen(false);
                setProfileOpen(false);
                toggleMode();
              }}
              className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-[var(--brand-primary)] cursor-pointer"
              aria-label="Toggle light or dark mode"
              title={`Switch to ${theme.mode === 'dark' ? 'light' : 'dark'} mode`}
            >
              {theme.mode === 'dark' ? (
                <Sun className="w-4 h-4 text-[#F59E0B]" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            {/* Profile Dropdown */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                aria-expanded={profileOpen}
                onClick={() => {
                  setProfileOpen((o) => !o);
                  setNotifOpen(false);
                  setGuideOpen(false);
                  setSearchFocused(false);
                }}
                className="flex items-center gap-2 px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[var(--brand-primary)] cursor-pointer"
              >
                <span
                  className="w-6 h-6 rounded-md text-[11px] font-bold text-white flex items-center justify-center"
                  style={{backgroundColor: 'var(--brand-primary)'}}
                >
                  {(user?.fullName || 'U').slice(0, 2).toUpperCase()}
                </span>
                <span className="hidden md:inline text-xs font-medium text-slate-800 dark:text-slate-100 whitespace-nowrap">
                  {user?.username}
                </span>
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-1.5 w-56 rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl z-50 p-1.5">
                  <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800">
                    <p className="text-xs font-semibold truncate text-slate-900 dark:text-white">
                      {user?.fullName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {user?.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      setPwModalOpen(true);
                    }}
                    className="w-full text-left px-3 py-2 text-xs rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-800 dark:text-slate-100 mt-1"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    Change Password
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileOpen(false);
                      void logout();
                    }}
                    className="w-full text-left px-3 py-2 text-xs rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2 text-[#EF4444]"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Maximum Content Width Workspace */}
        <main className="flex-1 p-4 sm:p-5 w-full max-w-[1800px] mx-auto">
          <Outlet />
        </main>
      </div>

      {/* Password Change Modal */}
      <Modal
        open={pwModalOpen}
        onClose={() => {
          if (!user?.mustChangePassword) setPwModalOpen(false);
        }}
        title={
          user?.mustChangePassword
            ? 'Password Change Required'
            : 'Change Account Password'
        }
        subtitle={
          user?.mustChangePassword
            ? 'Your administrator reset your password. Set a new permanent password to continue.'
            : 'Provide your current password and choose a strong replacement.'
        }
        size="sm"
      >
        <form id="change-password-form" onSubmit={handlePasswordChange} className="space-y-4">
          {!user?.mustChangePassword && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Old Password
              </label>
              <input
                type="password"
                required
                value={oldPassword}
                onChange={(e) => setOldPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:border-[var(--brand-primary)]"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              New Password
            </label>
            <input
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:border-[var(--brand-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Confirm Password
            </label>
            <input
              type="password"
              required
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:border-[var(--brand-primary)]"
            />
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Policy: Min {data?.config?.security?.passwordPolicy?.minLength || 8} chars, uppercase, number, and special character.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            {!user?.mustChangePassword && (
              <button
                type="button"
                onClick={() => setPwModalOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={pwSaving}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-4 py-2 text-sm font-semibold rounded-lg text-white hover:opacity-95 disabled:opacity-50"
            >
              {pwSaving ? 'Updating...' : 'Update Password'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
