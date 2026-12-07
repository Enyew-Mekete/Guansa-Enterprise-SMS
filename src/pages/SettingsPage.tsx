import React, {useEffect, useMemo, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {
  Activity,
  Boxes,
  Building2,
  ChefHat,
  Edit2,
  PackageCheck,
  Palette,
  Plus,
  Receipt,
  Save,
  ScrollText,
  Shield,
  ShoppingBag,
  Smartphone,
  Trash2,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useTheme} from '../context/ThemeContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {api, getErrorMessage} from '../lib/api.ts';
import type {Branch, DeviceSession, SystemConfig} from '../types/index.ts';
import {
  AuditSettingsTab,
  GeneralThemeTab,
  PurchaseSettingsTab,
  RecipeSettingsTab,
  SalesSettingsTab,
} from '../components/settings/SettingsModuleTabs.tsx';
import {
  ErpEmptyState,
  ErpPageHeader,
  ErpSectionHeader,
  ErpStatusBadge,
  SortableTh,
  useSortableData,
} from '../components/ui/ErpPrimitives.tsx';
import {Modal} from '../components/ui/Modal.tsx';
import {
  TablePaginationBar,
  useTablePagination,
} from '../components/ui/TablePagination.tsx';

type SettingsTab =
  | 'general'
  | 'company'
  | 'inventory'
  | 'sales'
  | 'purchases'
  | 'recipes'
  | 'security'
  | 'audit';

function resolveTabParam(raw: string | null): SettingsTab {
  if (raw === 'theme' || raw === 'general') return 'general';
  if (raw === 'alerts' || raw === 'inventory') return 'inventory';
  if (raw === 'comms' || raw === 'company') return 'company';
  if (
    raw === 'sales' ||
    raw === 'purchases' ||
    raw === 'recipes' ||
    raw === 'security' ||
    raw === 'audit'
  ) {
    return raw;
  }
  return 'company';
}

const inputCls =
  'w-full px-3 py-2 text-sm rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white disabled:opacity-70';
const cardCls = 'erp-card p-6';

export const SettingsPage: React.FC = () => {
  const {data, can, refreshData} = useAuth();
  const {theme} = useTheme();
  const {toast, confirm} = useToast();
  const [searchParams] = useSearchParams();

  const [tab, setTab] = useState<SettingsTab>(() =>
    resolveTabParam(searchParams.get('tab'))
  );
  const [form, setForm] = useState<SystemConfig | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t) {
      setTab(resolveTabParam(t));
    }
  }, [searchParams]);

  // Per-role OTP expiry state
  const [roleExpiries, setRoleExpiries] = useState<Record<string, number>>({});
  const [savingRoleId, setSavingRoleId] = useState<string | null>(null);

  // Branch Modal (Add & Edit)
  const [branchModal, setBranchModal] = useState(false);
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [bName, setBName] = useState('');
  const [bCode, setBCode] = useState('');
  const [bLocation, setBLocation] = useState('');
  const [bPhone, setBPhone] = useState('');
  const [bStatus, setBStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');

  useEffect(() => {
    if (data?.config) {
      setForm(JSON.parse(JSON.stringify(data.config)));
    }
  }, [data?.config]);

  useEffect(() => {
    if (data?.roles) {
      const map: Record<string, number> = {};
      for (const r of data.roles) {
        map[r.id] = r.otpExpirationMinutes ?? 5;
      }
      setRoleExpiries(map);
    }
  }, [data?.roles]);

  const branches = data?.branches || [];
  const roles = data?.roles || [];
  const deviceSessions = data?.deviceSessions || [];

  const branchSortAccessors = useMemo(
    () => ({
      name: (b: Branch) => b.name,
      code: (b: Branch) => b.code,
      location: (b: Branch) => b.location,
      status: (b: Branch) => b.status,
    }),
    []
  );
  const {
    sortedItems: sortedBranches,
    sort: branchSort,
    toggleSort: toggleBranchSort,
  } = useSortableData(branches, branchSortAccessors, {key: 'name', dir: 'asc'});
  const branchPagination = useTablePagination(sortedBranches);

  const deviceSortAccessors = useMemo(
    () => ({
      username: (d: DeviceSession) => d.username,
      ipAddress: (d: DeviceSession) => d.ipAddress,
      device: (d: DeviceSession) => d.device,
      browser: (d: DeviceSession) => d.browser,
      location: (d: DeviceSession) => d.location,
      status: (d: DeviceSession) => d.status,
      loginAt: (d: DeviceSession) => new Date(d.loginAt).getTime(),
    }),
    []
  );
  const {
    sortedItems: sortedDevices,
    sort: deviceSort,
    toggleSort: toggleDeviceSort,
  } = useSortableData(deviceSessions, deviceSortAccessors, {key: 'loginAt', dir: 'desc'});
  const devicePagination = useTablePagination(sortedDevices);

  if (!form) return null;

  const canEdit = can('settings', 'update');

  const handleSaveConfig = async () => {
    setSaving(true);
    try {
      const payload: SystemConfig = {
        ...form,
        theme: {
          mode: theme.mode,
          primaryColor: theme.primaryColor,
          backgroundColor: theme.backgroundColor,
          textColor: theme.textColor,
          buttonColor: theme.buttonColor,
          headingColor: theme.headingColor,
          cardBorderColor: theme.cardBorderColor,
          cardBorderDisplay: theme.cardBorderDisplay,
          cardBgColor: theme.cardBgColor,
          tableBorderColor: theme.tableBorderColor,
          tableHeaderTextColor: theme.tableHeaderTextColor,
          sidebarBgColor: theme.sidebarBgColor,
          sidebarTextColor: theme.sidebarTextColor,
        },
      };
      await api.put('/settings', payload);
      toast('Configuration Saved', 'System settings updated across the platform.', 'success');
      await refreshData();
    } catch (err) {
      toast('Save Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRoleOtpExpiry = async (roleId: string) => {
    const minutes = Math.max(1, Math.min(120, Number(roleExpiries[roleId] || 5)));
    setSavingRoleId(roleId);
    try {
      await api.put('/security/role-otp-expiry', {
        roleId,
        otpExpirationMinutes: minutes,
      });
      toast('Role OTP Expiry Updated', `OTP expiry set to ${minutes} minutes.`, 'success');
      await refreshData();
    } catch (err) {
      toast('Update Failed', getErrorMessage(err), 'error');
    } finally {
      setSavingRoleId(null);
    }
  };

  const openAddBranch = () => {
    setEditingBranch(null);
    setBName('');
    setBCode('');
    setBLocation('');
    setBPhone('');
    setBStatus('ACTIVE');
    setBranchModal(true);
  };

  const openEditBranch = (b: Branch) => {
    setEditingBranch(b);
    setBName(b.name);
    setBCode(b.code);
    setBLocation(b.location);
    setBPhone(b.phone);
    setBStatus(b.status);
    setBranchModal(true);
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingBranch) {
        await api.put(`/branches/${editingBranch.id}`, {
          name: bName,
          code: bCode,
          location: bLocation,
          phone: bPhone,
          status: bStatus,
        });
        toast('Branch Updated', `${bName} (${bCode.toUpperCase()}) updated.`, 'success');
      } else {
        await api.post('/branches', {
          name: bName,
          code: bCode,
          location: bLocation,
          phone: bPhone,
        });
        toast('Branch Added', `${bName} (${bCode.toUpperCase()}) created.`, 'success');
      }
      setBranchModal(false);
      await refreshData();
    } catch (err) {
      toast('Error', getErrorMessage(err), 'error');
    }
  };

  const handleDeleteBranch = async (b: Branch) => {
    const ok = await confirm({
      title: 'Confirm Delete Branch',
      message: `Are you sure you want to delete branch "${b.name}" (${b.code})?`,
      confirmLabel: 'Confirm Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/branches/${b.id}`);
      toast('Branch Deleted', `${b.name} archived.`, 'success');
      await refreshData();
    } catch (err) {
      toast('Error', getErrorMessage(err), 'error');
    }
  };

  const tabItems: Array<{
    id: SettingsTab;
    label: string;
    desc: string;
    icon: React.ComponentType<{className?: string}>;
  }> = [
    {
      id: 'company',
      label: 'Company & Branches',
      desc: 'Legal profile, SMS gateway & branch network',
      icon: Building2,
    },
    {
      id: 'general',
      label: 'Theme & Appearance',
      desc: 'Brand colors, heading & card border display',
      icon: Palette,
    },
    {
      id: 'inventory',
      label: 'Inventory & Alerts',
      desc: 'Stock health, low-stock & reorder thresholds',
      icon: Boxes,
    },
    {
      id: 'sales',
      label: 'Sales Settings',
      desc: 'VAT rate, POS discounts & bar returns',
      icon: Receipt,
    },
    {
      id: 'purchases',
      label: 'Purchase Settings',
      desc: 'PRO/RFQ acceptance & GRN verification',
      icon: ShoppingBag,
    },
    {
      id: 'recipes',
      label: 'Recipe Settings',
      desc: 'Default BOM markup % & override alerts',
      icon: ChefHat,
    },
    {
      id: 'security',
      label: 'Security Settings',
      desc: 'Dual OTP policy, lockout & password rules',
      icon: Shield,
    },
    {
      id: 'audit',
      label: 'Audit & Mail',
      desc: 'Compliance retention & SMTP verification',
      icon: ScrollText,
    },
  ];

  const handleSelectSettingsCard = (nextTab: SettingsTab) => {
    setTab(nextTab);
    window.setTimeout(() => {
      document
        .getElementById('settings-active-panel')
        ?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    }, 40);
  };

  return (
    <div className="space-y-6">
      <ErpPageHeader
        title="System Settings & Configuration Studio"
        subtitle="Click any configuration module card below to open and manage company profile, branch network, theme & card borders, inventory thresholds, POS, procurement, recipes, security, and audit policies."
        badge="Enterprise Config"
        actions={
          canEdit ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveConfig()}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] text-xs sm:text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save All Settings'}
            </button>
          ) : undefined
        }
      />

      {/* 8 Clickable Settings Studio Cards (Backup & Restore managed via PostgreSQL) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {tabItems.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => handleSelectSettingsCard(t.id)}
              style={
                active
                  ? {
                      borderColor: 'var(--brand-primary)',
                      boxShadow: '0 0 0 2px var(--brand-primary-soft)',
                    }
                  : undefined
              }
              className={`erp-card p-4 text-left transition-all flex items-start gap-3.5 cursor-pointer hover:border-[var(--brand-primary)] ${
                active ? 'bg-blue-50/40 dark:bg-blue-950/25' : ''
              }`}
            >
              <div
                style={
                  active
                    ? {backgroundColor: 'var(--brand-primary)', color: '#ffffff'}
                    : undefined
                }
                className={`w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 ${
                  active
                    ? ''
                    : 'bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-400'
                }`}
              >
                <Icon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p
                  style={active ? {color: 'var(--brand-primary)'} : undefined}
                  className={`text-sm font-bold truncate ${
                    active ? '' : 'text-[#2563EB] dark:text-blue-400'
                  }`}
                >
                  {t.label}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                  {t.desc}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      <div id="settings-active-panel" className="space-y-6">

      {/* TAB 1: GENERAL SETTINGS (THEME & BRAND STUDIO) */}
      {tab === 'general' && (
        <GeneralThemeTab
          canEdit={canEdit}
          saving={saving}
          onSaveConfig={handleSaveConfig}
        />
      )}

      {/* TAB 2: COMPANY, BRANCH MANAGEMENT & SMS GATEWAY */}
      {tab === 'company' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className={`${cardCls} space-y-4`}>
              <ErpSectionHeader
                title="Company Information"
                subtitle="Legal entity profile, tax ID, currency, and headquarters contact details."
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Company Name
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.company.name}
                    onChange={(e) =>
                      setForm({...form, company: {...form.company, name: e.target.value}})
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tagline
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.company.tagline}
                    onChange={(e) =>
                      setForm({...form, company: {...form.company, tagline: e.target.value}})
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phone
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.company.phone}
                    onChange={(e) =>
                      setForm({...form, company: {...form.company, phone: e.target.value}})
                    }
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Email
                  </label>
                  <input
                    type="email"
                    disabled={!canEdit}
                    value={form.company.email}
                    onChange={(e) =>
                      setForm({...form, company: {...form.company, email: e.target.value}})
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    TIN / Tax ID
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.company.tin}
                    onChange={(e) =>
                      setForm({...form, company: {...form.company, tin: e.target.value}})
                    }
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Currency
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.company.currency}
                    onChange={(e) =>
                      setForm({...form, company: {...form.company, currency: e.target.value}})
                    }
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Headquarters Address
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.company.address}
                    onChange={(e) =>
                      setForm({...form, company: {...form.company, address: e.target.value}})
                    }
                    className={inputCls}
                  />
                </div>
              </div>
            </div>

            {/* Ethiopian SMS Gateway */}
            <div className={`${cardCls} space-y-4`}>
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <h2
                    style={{color: 'var(--brand-heading)'}}
                    className="text-[20px] font-semibold"
                  >
                    Ethiopian SMS Gateway
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    OTP verification codes and critical stock notifications dispatch to Email &amp; SMS simultaneously.
                  </p>
                </div>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Provider Name
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.sms.providerName}
                    onChange={(e) =>
                      setForm({...form, sms: {...form.sms, providerName: e.target.value}})
                    }
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Gateway API Endpoint
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={form.sms.apiUrl}
                    onChange={(e) =>
                      setForm({...form, sms: {...form.sms, apiUrl: e.target.value}})
                    }
                    className={`${inputCls} font-mono`}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Sender ID
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={form.sms.senderId}
                      onChange={(e) =>
                        setForm({...form, sms: {...form.sms, senderId: e.target.value}})
                      }
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      API Token
                    </label>
                    <input
                      type="password"
                      disabled={!canEdit}
                      value={form.sms.apiKey}
                      placeholder="Enter SMS gateway API key"
                      onChange={(e) =>
                        setForm({...form, sms: {...form.sms, apiKey: e.target.value}})
                      }
                      className={`${inputCls} font-mono`}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Multi-Branch Stores Table */}
          <div className="space-y-3">
            <ErpSectionHeader
              title="Multi-Branch Store Locations"
              subtitle={`${branches.length} configured warehouse, bakery, and retail branch stores`}
              actions={
                canEdit ? (
                  <button
                    type="button"
                    onClick={openAddBranch}
                    style={{backgroundColor: 'var(--brand-btn)'}}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white rounded-[10px]"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Branch
                  </button>
                ) : undefined
              }
            />

            <TablePaginationBar
              totalItems={branchPagination.totalItems}
              startRecord={branchPagination.startRecord}
              endRecord={branchPagination.endRecord}
              currentPage={branchPagination.currentPage}
              totalPages={branchPagination.totalPages}
              pageSize={branchPagination.pageSize}
              onPageSizeChange={branchPagination.setPageSize}
              onPageChange={branchPagination.setCurrentPage}
            />

            <div className="erp-card">
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <SortableTh
                        label="Branch Name"
                        sortKey="name"
                        sort={branchSort}
                        onSort={toggleBranchSort}
                      />
                      <SortableTh
                        label="Code"
                        sortKey="code"
                        sort={branchSort}
                        onSort={toggleBranchSort}
                      />
                      <SortableTh
                        label="Location"
                        sortKey="location"
                        sort={branchSort}
                        onSort={toggleBranchSort}
                      />
                      <th>Phone</th>
                      <SortableTh
                        label="Status"
                        sortKey="status"
                        sort={branchSort}
                        onSort={toggleBranchSort}
                      />
                      {canEdit && <th className="text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {branchPagination.paginatedItems.map((b) => (
                      <tr key={b.id}>
                        <td className="font-semibold text-slate-900 dark:text-white">
                          {b.name}
                          {b.isMain && (
                            <span className="ml-2">
                              <ErpStatusBadge label="HQ Main" tone="primary" />
                            </span>
                          )}
                        </td>
                        <td className="font-mono font-semibold">{b.code}</td>
                        <td>{b.location || '—'}</td>
                        <td className="font-mono">{b.phone || '—'}</td>
                        <td>
                          <ErpStatusBadge
                            label={b.status}
                            tone={b.status === 'ACTIVE' ? 'success' : 'warning'}
                          />
                        </td>
                        {canEdit && (
                          <td className="text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditBranch(b)}
                                className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                title="Edit branch"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              {!b.isMain && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteBranch(b)}
                                  className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                                  title="Delete branch"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                    {sortedBranches.length === 0 && (
                      <tr>
                        <td colSpan={canEdit ? 6 : 5} className="p-0">
                          <ErpEmptyState
                            icon={Building2}
                            title="No branches configured"
                            description="Create a branch store to enable branch-scoped inventory and POS workflows."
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
      )}

      {/* TAB 3: INVENTORY SETTINGS & 3 SEPARATE THRESHOLD RULE CARDS */}
      {tab === 'inventory' &&
        (() => {
          const defReorder = form.notifications.defaultReorderLevel ?? 10;
          const nearExpDays = form.notifications.nearExpiryDays ?? 14;
          const highQtyThresh = form.notifications.highStockExpiryThreshold ?? 100;
          const highQtyInterval = form.notifications.highStockExpiryIntervalDays ?? 2;
          return (
            <div className="space-y-6">
              {/* 1. Stock Health Rules & Threshold Configuration */}
              <div className={`${cardCls} space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2
                    style={{color: 'var(--brand-heading)'}}
                    className="text-[20px] font-semibold flex items-center gap-2"
                  >
                    <Activity className="w-5 h-5 text-[#2563EB]" />
                    Stock Health Rules &amp; Threshold Configuration
                  </h2>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Evaluated per branch against batch expiry dates &amp; stock volume
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-[10px] border border-amber-200 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30 p-3.5 space-y-1">
                    <p className="font-bold text-amber-700 dark:text-amber-300">Near Expiry Window</p>
                    <p className="font-mono text-[11px] text-slate-900 dark:text-white">
                      0 &lt; Days Remaining &le; {nearExpDays} Days
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Batches expiring within {nearExpDays} days appear in Stock Health &amp; Near Expiry alerts.
                    </p>
                  </div>
                  <div className="rounded-[10px] border border-blue-200 bg-blue-50/70 dark:border-blue-800 dark:bg-blue-950/30 p-3.5 space-y-1">
                    <p className="font-bold text-[#2563EB] dark:text-blue-300">
                      High-Qty Pre-Expiry Repeat Alert
                    </p>
                    <p className="font-mono text-[11px] text-slate-900 dark:text-white">
                      Batch Qty &gt; {highQtyThresh} · Every {highQtyInterval} Day(s)
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Re-notifies every {highQtyInterval} day(s) before expiry until quantity drops below {highQtyThresh}.
                    </p>
                  </div>
                  <div className="rounded-[10px] border border-red-200 bg-red-50/70 dark:border-red-800 dark:bg-red-950/30 p-3.5 space-y-1">
                    <p className="font-bold text-red-700 dark:text-red-300">Expired Batch Guard</p>
                    <p className="font-mono text-[11px] text-slate-900 dark:text-white">
                      Expiry Date &le; Today
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Immediately flags expired batches in Inventory Stock Health Reports.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      Near Expiry Warning Window (Days)
                    </label>
                    <input
                      type="number"
                      min="1"
                      disabled={!canEdit}
                      value={nearExpDays}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          notifications: {
                            ...form.notifications,
                            nearExpiryDays: Math.max(1, Number(e.target.value)),
                          },
                        })
                      }
                      className={`${inputCls} max-w-[220px] font-mono`}
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      Days before expiry date to start warning notifications.
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      High-Qty Pre-Expiry Alert Threshold (Qty)
                    </label>
                    <input
                      type="number"
                      min="1"
                      disabled={!canEdit}
                      value={highQtyThresh}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          notifications: {
                            ...form.notifications,
                            highStockExpiryThreshold: Math.max(1, Number(e.target.value)),
                          },
                        })
                      }
                      className={`${inputCls} max-w-[220px] font-mono`}
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      Repeat alert while batch quantity exceeds this threshold (default: 100).
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      Pre-Expiry Repeat Notification Interval (Days)
                    </label>
                    <input
                      type="number"
                      min="1"
                      disabled={!canEdit}
                      value={highQtyInterval}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          notifications: {
                            ...form.notifications,
                            highStockExpiryIntervalDays: Math.max(1, Number(e.target.value)),
                          },
                        })
                      }
                      className={`${inputCls} max-w-[220px] font-mono`}
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      Re-notify every N days until qty falls below threshold (default: 2 days).
                    </p>
                  </div>
                </div>
              </div>

              {/* 2. Low Stock items Rules & Threshold Configuration */}
              <div className={`${cardCls} space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2
                    style={{color: 'var(--brand-heading)'}}
                    className="text-[20px] font-semibold flex items-center gap-2"
                  >
                    <Boxes className="w-5 h-5 text-[#2563EB]" />
                    Low Stock items Rules &amp; Threshold Configuration
                  </h2>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Evaluated per branch against each Product&apos;s Reorder Level
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-[10px] border border-emerald-200 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/30 p-3.5 space-y-1">
                    <p className="font-bold text-emerald-700 dark:text-emerald-300">Healthy Stock</p>
                    <p className="font-mono text-[11px] text-slate-900 dark:text-white">
                      Branch Qty &gt; Reorder Level
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Example: Reorder Level = {defReorder} → {defReorder + 1}+ units is Healthy (no alert).
                    </p>
                  </div>
                  <div className="rounded-[10px] border border-amber-200 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30 p-3.5 space-y-1">
                    <p className="font-bold text-amber-700 dark:text-amber-300">Low Stock / Reorder</p>
                    <p className="font-mono text-[11px] text-slate-900 dark:text-white">
                      0 &lt; Branch Qty &le; Reorder Level
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Example: Reorder Level = {defReorder} → 1–{defReorder} units triggers Low Stock &amp; Purchase Request.
                    </p>
                  </div>
                  <div className="rounded-[10px] border border-red-200 bg-red-50/70 dark:border-red-800 dark:bg-red-950/30 p-3.5 space-y-1">
                    <p className="font-bold text-red-700 dark:text-red-300">Out of Stock (Critical)</p>
                    <p className="font-mono text-[11px] text-slate-900 dark:text-white">
                      Branch Qty &le; 0
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Triggers immediate Critical Out-of-Stock notification for that branch.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-xs">
                  {[
                    {
                      key: 'lowStockAlerts' as const,
                      title: 'Low Stock Alerts',
                      desc: 'Trigger warning when branch qty drops to or below Reorder Level.',
                    },
                    {
                      key: 'outOfStockAlerts' as const,
                      title: 'Out of Stock Alerts',
                      desc: 'Trigger critical alert immediately when branch stock reaches 0.',
                    },
                    {
                      key: 'autoReorderTrigger' as const,
                      title: 'Auto Reorder Trigger',
                      desc: 'Enable one-click Purchase Request creation from low-stock alerts.',
                    },
                  ].map((ctrl) => (
                    <label
                      key={ctrl.key}
                      className="flex items-start gap-2.5 p-3 rounded-[10px] border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={form.notifications[ctrl.key] !== false}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            notifications: {
                              ...form.notifications,
                              [ctrl.key]: e.target.checked,
                            },
                          })
                        }
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">{ctrl.title}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{ctrl.desc}</p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              {/* 3. Default Reorder Level for New Products */}
              <div className={`${cardCls} space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2
                    style={{color: 'var(--brand-heading)'}}
                    className="text-[20px] font-semibold flex items-center gap-2"
                  >
                    <PackageCheck className="w-5 h-5 text-[#2563EB]" />
                    Default Reorder Level for New Products
                  </h2>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Baseline safety stock threshold for newly created items
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-[10px] border border-blue-200 bg-blue-50/70 dark:border-blue-800 dark:bg-blue-950/30 p-3.5 space-y-1">
                    <p className="font-bold text-[#2563EB] dark:text-blue-300">Catalog Pre-Fill</p>
                    <p className="font-mono text-[11px] text-slate-900 dark:text-white">
                      Default = {defReorder} Safety Qty
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Automatically pre-fills Reorder Level when registering new Products or Raw Materials.
                    </p>
                  </div>
                  <div className="rounded-[10px] border border-emerald-200 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/30 p-3.5 space-y-1">
                    <p className="font-bold text-emerald-700 dark:text-emerald-300">
                      Purchase Intake Inheritance
                    </p>
                    <p className="font-mono text-[11px] text-slate-900 dark:text-white">
                      New PR / GRN Material → {defReorder} Units
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      New raw materials confirmed via Purchase Receipt inherit this safety level automatically.
                    </p>
                  </div>
                  <div className="rounded-[10px] border border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/50 p-3.5 space-y-1">
                    <p className="font-bold text-slate-900 dark:text-white">Per-Product Flexibility</p>
                    <p className="font-mono text-[11px] text-slate-900 dark:text-white">
                      Overridable per SKU
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">
                      Can still be customized individually per product or raw material anytime.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-4 pt-1">
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                      Default Reorder Level for New Products (Safety Qty)
                    </label>
                    <input
                      type="number"
                      min="0"
                      disabled={!canEdit}
                      value={defReorder}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          notifications: {
                            ...form.notifications,
                            defaultReorderLevel: Math.max(0, Number(e.target.value)),
                          },
                        })
                      }
                      className={`${inputCls} max-w-[220px] font-mono`}
                    />
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 pb-2">
                    New items with branch stock &le; <strong className="font-mono">{defReorder}</strong> will be marked as Low Stock.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                {/* Per-Alert Rules */}
                <div className={`${cardCls} space-y-3`}>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Expiry, Variance &amp; Security Alert Controls
                  </h3>
                  <div className="space-y-3 text-xs">
                    {[
                      {
                        key: 'nearExpiryAlerts' as const,
                        title: 'Near Expiry Batch Alerts',
                        desc: 'Warn before perishable ingredient or finished batch expiry dates.',
                      },
                      {
                        key: 'highStockExpiryAlerts' as const,
                        title: 'High-Qty Pre-Expiry Recurring Alerts',
                        desc: 'Notify periodically before expiry when monitored stock quantity exceeds the configured threshold.',
                      },
                      {
                        key: 'lossVarianceAlerts' as const,
                        title: 'Raw Material Loss Variance Alerts',
                        desc: 'Warn when closing a salesperson allocation records a LOSS variance.',
                      },
                      {
                        key: 'failedLoginAlerts' as const,
                        title: 'Failed Login Security Alerts',
                        desc: 'Generate security notifications on failed sign-in attempts.',
                      },
                      {
                        key: 'passwordExpiryAlerts' as const,
                        title: 'Password Expiry Alerts',
                        desc: 'Notify when a user signs in with an expired password age.',
                      },
                    ].map((rule) => (
                      <label
                        key={rule.key}
                        className="flex items-start gap-3 p-3 rounded-[10px] border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={form.notifications[rule.key] !== false}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              notifications: {
                                ...form.notifications,
                                [rule.key]: e.target.checked,
                              },
                            })
                          }
                          className="mt-0.5 rounded border-slate-300"
                        />
                        <div>
                          <p className="font-semibold text-slate-900 dark:text-white">{rule.title}</p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">{rule.desc}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Delivery Channels */}
                <div className={`${cardCls} space-y-4 h-fit`}>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Notification Delivery Channels
                  </h3>
                  <div className="space-y-3 text-xs">
                    <label className="flex items-start gap-3 p-3 rounded-[10px] border border-slate-200 dark:border-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={form.notifications.dashboardAlerts}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            notifications: {
                              ...form.notifications,
                              dashboardAlerts: e.target.checked,
                            },
                          })
                        }
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          Dashboard &amp; Header Bell Real-Time Alerts
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Master switch for in-app notification inbox and dashboard alert feed.
                        </p>
                      </div>
                    </label>
                    <label className="flex items-start gap-3 p-3 rounded-[10px] border border-slate-200 dark:border-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={form.notifications.emailAlerts}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            notifications: {
                              ...form.notifications,
                              emailAlerts: e.target.checked,
                            },
                          })
                        }
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">Email Alerts (SMTP)</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Dispatch alert emails via configured SMTP gateway.
                        </p>
                      </div>
                    </label>
                    <label className="flex items-start gap-3 p-3 rounded-[10px] border border-slate-200 dark:border-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={form.notifications.smsAlerts}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            notifications: {
                              ...form.notifications,
                              smsAlerts: e.target.checked,
                            },
                          })
                        }
                        className="mt-0.5 rounded border-slate-300"
                      />
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          Ethiopian SMS Critical Alerts
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Send SMS notices via EthioTelecom / AfroMessage gateway.
                        </p>
                      </div>
                    </label>
                  </div>
                  {canEdit && (
                    <div className="pt-2 flex justify-end">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSaveConfig()}
                        style={{backgroundColor: 'var(--brand-btn)'}}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-[10px] text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {saving ? 'Saving...' : 'Save Inventory & Alert Rules'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

      {/* TAB 4: SALES SETTINGS */}
      {tab === 'sales' && (
        <SalesSettingsTab
          form={form}
          setForm={setForm}
          canEdit={canEdit}
          saving={saving}
          onSaveConfig={handleSaveConfig}
          onRefreshData={refreshData}
        />
      )}

      {/* TAB 5: PURCHASE SETTINGS */}
      {tab === 'purchases' && (
        <PurchaseSettingsTab
          form={form}
          setForm={setForm}
          canEdit={canEdit}
          saving={saving}
          onSaveConfig={handleSaveConfig}
          onRefreshData={refreshData}
        />
      )}

      {/* TAB 6: RECIPE SETTINGS */}
      {tab === 'recipes' && (
        <RecipeSettingsTab
          form={form}
          setForm={setForm}
          canEdit={canEdit}
          saving={saving}
          onSaveConfig={handleSaveConfig}
          onRefreshData={refreshData}
        />
      )}

      {/* TAB 7: SECURITY SETTINGS & DEVICE HISTORY */}
      {tab === 'security' && (
        <div className="space-y-6">
          <div className={`${cardCls} space-y-5`}>
            <ErpSectionHeader
              title="Authentication, OTP & Password Policies"
              subtitle="OTP codes are dispatched simultaneously via Email and Ethiopian SMS to registered contacts."
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Global OTP Verification
                </label>
                <select
                  disabled={!canEdit}
                  value={form.security.globalOtpEnabled ? 'ON' : 'OFF'}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      security: {
                        ...form.security,
                        globalOtpEnabled: e.target.value === 'ON',
                      },
                    })
                  }
                  className={inputCls}
                >
                  <option value="OFF">OFF (Per-User Setting)</option>
                  <option value="ON">ON (Enforce for All Users)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Default OTP Expiry (Minutes)
                </label>
                <input
                  type="number"
                  min="1"
                  max="120"
                  disabled={!canEdit}
                  value={form.security.otpExpirationMinutes ?? 5}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      security: {
                        ...form.security,
                        otpExpirationMinutes: Number(e.target.value),
                      },
                    })
                  }
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Session Timeout (Minutes)
                </label>
                <input
                  type="number"
                  min="5"
                  disabled={!canEdit}
                  value={form.security.sessionTimeoutMinutes}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      security: {
                        ...form.security,
                        sessionTimeoutMinutes: Number(e.target.value),
                      },
                    })
                  }
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  JWT Token Expiration (Hours)
                </label>
                <input
                  type="number"
                  min="1"
                  disabled={!canEdit}
                  value={form.security.jwtExpirationHours}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      security: {
                        ...form.security,
                        jwtExpirationHours: Number(e.target.value),
                      },
                    })
                  }
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Login Attempt Limit
                </label>
                <input
                  type="number"
                  min="2"
                  disabled={!canEdit}
                  value={form.security.maxLoginAttempts}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      security: {
                        ...form.security,
                        maxLoginAttempts: Number(e.target.value),
                      },
                    })
                  }
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Account Lockout (Minutes)
                </label>
                <input
                  type="number"
                  min="1"
                  disabled={!canEdit}
                  value={form.security.lockoutMinutes}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      security: {
                        ...form.security,
                        lockoutMinutes: Number(e.target.value),
                      },
                    })
                  }
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Min Password Length
                </label>
                <input
                  type="number"
                  min="6"
                  disabled={!canEdit}
                  value={form.security.passwordPolicy.minLength}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      security: {
                        ...form.security,
                        passwordPolicy: {
                          ...form.security.passwordPolicy,
                          minLength: Number(e.target.value),
                        },
                      },
                    })
                  }
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Password Expiry (Days)
                </label>
                <input
                  type="number"
                  min="15"
                  disabled={!canEdit}
                  value={form.security.passwordPolicy.expiryDays}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      security: {
                        ...form.security,
                        passwordPolicy: {
                          ...form.security.passwordPolicy,
                          expiryDays: Number(e.target.value),
                        },
                      },
                    })
                  }
                  className={`${inputCls} font-mono`}
                />
              </div>
            </div>
          </div>

          {/* Per-Role OTP Expiration Configuration */}
          {roles.length > 0 && (
            <div className={`${cardCls} space-y-4`}>
              <ErpSectionHeader
                title="Role-Based OTP Expiration (Minutes)"
                subtitle="Configure how long OTP verification codes remain valid for each role."
              />
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {roles.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-[#2563EB] dark:text-blue-400 truncate">
                        {r.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Current: {r.otpExpirationMinutes ?? 5} min
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        type="number"
                        min={1}
                        max={120}
                        disabled={!canEdit}
                        value={roleExpiries[r.id] ?? r.otpExpirationMinutes ?? 5}
                        onChange={(e) =>
                          setRoleExpiries((prev) => ({
                            ...prev,
                            [r.id]: Number(e.target.value),
                          }))
                        }
                        className="w-16 px-2 py-1 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-70"
                      />
                      {canEdit && (
                        <button
                          type="button"
                          disabled={savingRoleId === r.id}
                          onClick={() => void handleSaveRoleOtpExpiry(r.id)}
                          style={{backgroundColor: 'var(--brand-btn)'}}
                          className="px-2.5 py-1 text-xs font-semibold rounded-lg text-white hover:opacity-95 disabled:opacity-50"
                        >
                          {savingRoleId === r.id ? '...' : 'Set'}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Device Login History */}
          <div className="space-y-3">
            <ErpSectionHeader
              title="Device Login History"
              subtitle="Recent authentication sessions, IP addresses, devices, and OTP verification results"
            />
            <TablePaginationBar
              totalItems={devicePagination.totalItems}
              startRecord={devicePagination.startRecord}
              endRecord={devicePagination.endRecord}
              currentPage={devicePagination.currentPage}
              totalPages={devicePagination.totalPages}
              pageSize={devicePagination.pageSize}
              onPageSizeChange={devicePagination.setPageSize}
              onPageChange={devicePagination.setCurrentPage}
            />
            <div className="erp-card">
              <div className="erp-table-wrap">
                <table className="erp-table">
                  <thead>
                    <tr>
                      <SortableTh
                        label="Username"
                        sortKey="username"
                        sort={deviceSort}
                        onSort={toggleDeviceSort}
                      />
                      <SortableTh
                        label="IP Address"
                        sortKey="ipAddress"
                        sort={deviceSort}
                        onSort={toggleDeviceSort}
                      />
                      <SortableTh
                        label="Device"
                        sortKey="device"
                        sort={deviceSort}
                        onSort={toggleDeviceSort}
                      />
                      <SortableTh
                        label="Browser"
                        sortKey="browser"
                        sort={deviceSort}
                        onSort={toggleDeviceSort}
                      />
                      <SortableTh
                        label="Location"
                        sortKey="location"
                        sort={deviceSort}
                        onSort={toggleDeviceSort}
                      />
                      <SortableTh
                        label="Status"
                        sortKey="status"
                        sort={deviceSort}
                        onSort={toggleDeviceSort}
                      />
                      <SortableTh
                        label="Timestamp"
                        sortKey="loginAt"
                        sort={deviceSort}
                        onSort={toggleDeviceSort}
                      />
                    </tr>
                  </thead>
                  <tbody>
                    {devicePagination.paginatedItems.map((d) => (
                      <tr key={d.id}>
                        <td className="font-mono font-semibold">@{d.username}</td>
                        <td className="font-mono">{d.ipAddress}</td>
                        <td>{d.device}</td>
                        <td>{d.browser}</td>
                        <td>{d.location}</td>
                        <td>
                          <ErpStatusBadge
                            label={d.status}
                            tone={
                              d.status === 'SUCCESS'
                                ? 'success'
                                : d.status === 'FAILED'
                                ? 'danger'
                                : 'warning'
                            }
                          />
                        </td>
                        <td className="font-mono whitespace-nowrap">
                          {new Date(d.loginAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                    {sortedDevices.length === 0 && (
                      <tr>
                        <td colSpan={7} className="p-0">
                          <ErpEmptyState
                            icon={Shield}
                            title="No device sessions recorded"
                            description="Authentication attempts and trusted device sign-ins appear here."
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
      )}

      {/* TAB 8: AUDIT & MAIL SETTINGS */}
      {tab === 'audit' && (
        <AuditSettingsTab
          form={form}
          setForm={setForm}
          canEdit={canEdit}
          saving={saving}
          onSaveConfig={handleSaveConfig}
          onRefreshData={refreshData}
        />
      )}
      </div>

      {/* Add / Edit Branch Modal */}
      <Modal
        open={branchModal}
        onClose={() => setBranchModal(false)}
        title={editingBranch ? `Edit Branch — ${editingBranch.name}` : 'Add New Store Branch'}
        size="sm"
      >
        <form onSubmit={handleSaveBranch} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Branch Name
            </label>
            <input
              type="text"
              required
              value={bName}
              onChange={(e) => setBName(e.target.value)}
              placeholder="e.g. Sarbet Bakery Hub"
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Branch Code
            </label>
            <input
              type="text"
              required
              value={bCode}
              onChange={(e) => setBCode(e.target.value)}
              placeholder="GM-SARB"
              className={`${inputCls} font-mono`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Location
            </label>
            <input
              type="text"
              value={bLocation}
              onChange={(e) => setBLocation(e.target.value)}
              placeholder="e.g. Addis Ababa, Sarbet"
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Phone
            </label>
            <input
              type="text"
              value={bPhone}
              onChange={(e) => setBPhone(e.target.value)}
              placeholder="+25111..."
              className={`${inputCls} font-mono`}
            />
          </div>
          {editingBranch && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Status
              </label>
              <select
                value={bStatus}
                onChange={(e) => setBStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}
                className={inputCls}
              >
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setBranchModal(false)}
              className="px-4 py-2 text-sm rounded-[10px] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-4 py-2 text-sm font-semibold rounded-[10px] text-white"
            >
              {editingBranch ? 'Save Branch' : 'Create Branch'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
