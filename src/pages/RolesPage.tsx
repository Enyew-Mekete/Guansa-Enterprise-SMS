import React, {useMemo, useState} from 'react';
import {
  Edit2,
  KeyRound,
  Layers,
  LayoutGrid,
  List,
  Lock,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {api, getErrorMessage} from '../lib/api.ts';
import type {ModuleKey, Role, RolePermissions} from '../types/index.ts';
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

const MODULES_META: Array<{key: ModuleKey; label: string}> = [
  {key: 'dashboard', label: 'Dashboard'},
  {key: 'products', label: 'Products'},
  {key: 'categories', label: 'Categories'},
  {key: 'inventory', label: 'Inventory Management'},
  {key: 'requisitions', label: 'Raw Materials Module (Requests & Allocations)'},
  {key: 'recipes', label: 'Recipe & Production'},
  {key: 'purchases', label: 'Purchase Management'},
  {key: 'sales', label: 'Sales & POS'},
  {key: 'reports', label: 'Reports & Analytics'},
  {key: 'alerts', label: 'Alerts & Notifications'},
  {key: 'roles', label: 'Role Management'},
  {key: 'users', label: 'User Management'},
  {key: 'auditLogs', label: 'Audit Logs'},
  {key: 'settings', label: 'System Configuration'},
];

const ACTION_KEYS = ['view', 'create', 'update', 'delete', 'export'] as const;
const SPECIAL_KEYS = [
  'resetPassword',
  'manageUsers',
  'manualRecipeOverride',
  'viewAllStockAllocations',
  'manageApprovedRequisitions',
] as const;
const TOTAL_PRIVILEGES = MODULES_META.length * ACTION_KEYS.length + SPECIAL_KEYS.length;

function emptyPermissions(): RolePermissions {
  const modules = {} as RolePermissions['modules'];
  for (const m of MODULES_META) {
    modules[m.key] = {
      view: false,
      create: false,
      update: false,
      delete: false,
      export: false,
    };
  }
  return {
    modules,
    special: {
      resetPassword: false,
      manageUsers: false,
      manualRecipeOverride: false,
      viewAllStockAllocations: false,
      manageApprovedRequisitions: false,
    },
  };
}

export const RolesPage: React.FC = () => {
  const {data, can, refreshData} = useAuth();
  const {toast, confirm} = useToast();

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'SYSTEM' | 'CUSTOM'>('ALL');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('cards');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Role | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [otpExpirationMinutes, setOtpExpirationMinutes] = useState('5');
  const [permissions, setPermissions] = useState<RolePermissions>(emptyPermissions);

  const roles = data?.roles || [];
  const users = data?.users || [];

  const getGrantedCount = (r: Role) => {
    const modCount = MODULES_META.reduce(
      (sum, m) =>
        sum + ACTION_KEYS.filter((act) => Boolean(r.permissions?.modules?.[m.key]?.[act])).length,
      0
    );
    const spCount = SPECIAL_KEYS.filter((sp) => Boolean(r.permissions?.special?.[sp])).length;
    return modCount + spCount;
  };

  const userCountByRole = useMemo(() => {
    const map = new Map<string, number>();
    for (const u of users) {
      if (u.deletedAt) continue;
      map.set(u.roleId, (map.get(u.roleId) || 0) + 1);
    }
    return map;
  }, [users]);

  const roleSummary = useMemo(() => {
    const systemCount = roles.filter((r) => r.isSystem).length;
    const customCount = roles.filter((r) => !r.isSystem).length;
    return {
      total: roles.length,
      systemCount,
      customCount,
      totalMatrix: TOTAL_PRIVILEGES,
    };
  }, [roles]);

  const filteredRoles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roles.filter((r) => {
      if (typeFilter === 'SYSTEM' && !r.isSystem) return false;
      if (typeFilter === 'CUSTOM' && r.isSystem) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q)
      );
    });
  }, [roles, typeFilter, search]);

  const sortAccessors = useMemo(
    () => ({
      name: (r: Role) => r.name,
      type: (r: Role) => (r.isSystem ? 'System' : 'Custom'),
      users: (r: Role) => userCountByRole.get(r.id) || 0,
      privileges: (r: Role) => getGrantedCount(r),
      otp: (r: Role) => r.otpExpirationMinutes ?? 5,
    }),
    [userCountByRole]
  );

  const {sortedItems, sort, toggleSort} = useSortableData(filteredRoles, sortAccessors);
  const pagination = useTablePagination(sortedItems);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setOtpExpirationMinutes('5');
    setPermissions(emptyPermissions());
    setModalOpen(true);
  };

  const openEdit = (r: Role) => {
    setEditing(r);
    setName(r.name);
    setDescription(r.description);
    setOtpExpirationMinutes(String(r.otpExpirationMinutes ?? 5));
    const base = emptyPermissions();
    const cloned = JSON.parse(JSON.stringify(r.permissions || {}));
    setPermissions({
      modules: {...base.modules, ...(cloned.modules || {})},
      special: {...base.special, ...(cloned.special || {})},
    });
    setModalOpen(true);
  };

  const toggleCell = (
    mod: ModuleKey,
    action: 'view' | 'create' | 'update' | 'delete' | 'export'
  ) => {
    setPermissions((prev) => ({
      ...prev,
      modules: {
        ...prev.modules,
        [mod]: {
          ...prev.modules[mod],
          [action]: !prev.modules[mod][action],
        },
      },
    }));
  };

  const toggleRowAll = (mod: ModuleKey) => {
    setPermissions((prev) => {
      const cur = prev.modules[mod];
      const allOn = cur.view && cur.create && cur.update && cur.delete && cur.export;
      const next = !allOn;
      return {
        ...prev,
        modules: {
          ...prev.modules,
          [mod]: {
            view: next,
            create: next,
            update: next,
            delete: next,
            export: next,
          },
        },
      };
    });
  };

  const selectAllPrivileges = () => {
    const allModules = {} as RolePermissions['modules'];
    for (const m of MODULES_META) {
      allModules[m.key] = {
        view: true,
        create: true,
        update: true,
        delete: true,
        export: true,
      };
    }
    setPermissions({
      modules: allModules,
      special: {
        resetPassword: true,
        manageUsers: true,
        manualRecipeOverride: true,
        viewAllStockAllocations: true,
        manageApprovedRequisitions: true,
      },
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const otpMins = Math.max(1, Math.min(120, Number(otpExpirationMinutes || 5)));
    try {
      if (editing) {
        await api.put(`/roles/${editing.id}`, {
          name,
          description,
          otpExpirationMinutes: otpMins,
          permissions,
        });
        toast('Role Updated', `Permissions for "${name}" updated.`, 'success');
      } else {
        await api.post('/roles', {
          name,
          description,
          otpExpirationMinutes: otpMins,
          permissions,
        });
        toast('Role Created', `New role "${name}" added.`, 'success');
      }
      setModalOpen(false);
      await refreshData();
    } catch (err) {
      toast('Save Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSoftDelete = async (r: Role) => {
    const ok = await confirm({
      title: 'Confirm Delete Role',
      message: `Are you sure you want to delete role "${r.name}"?`,
      confirmLabel: 'Confirm Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/roles/${r.id}`);
      toast('Role Deleted', `"${r.name}" archived.`, 'success');
      await refreshData();
    } catch (err) {
      toast('Delete Failed', getErrorMessage(err), 'error');
    }
  };

  return (
    <div className="space-y-5">
      <ErpPageHeader
        title="Dynamic Role & RBAC Matrix"
        subtitle="Control module visibility, action privileges, password resets, and manual recipe overrides per role."
        badge={`${roles.length} Roles · ${TOTAL_PRIVILEGES} Privileges`}
        actions={
          <>
            <div className="inline-flex rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  viewMode === 'table'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                Table
              </button>
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  viewMode === 'cards'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Cards
              </button>
            </div>
            {can('roles', 'create') && (
              <button
                type="button"
                onClick={openCreate}
                style={{backgroundColor: 'var(--brand-btn)'}}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] text-xs sm:text-sm font-semibold text-white hover:opacity-95 whitespace-nowrap shadow-2xs"
              >
                <Plus className="w-4 h-4" />
                Define New Role
              </button>
            )}
          </>
        }
      />

      {/* 4 Summary Role KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpKpiCard
          label="Total Roles"
          value={roleSummary.total}
          icon={Shield}
          tone="primary"
          subtitle="Active RBAC profiles"
          active={typeFilter === 'ALL'}
          onClick={() => setTypeFilter('ALL')}
        />
        <ErpKpiCard
          label="System Roles"
          value={roleSummary.systemCount}
          icon={Lock}
          tone="neutral"
          subtitle="Built-in ERP templates"
          active={typeFilter === 'SYSTEM'}
          onClick={() => setTypeFilter((prev) => (prev === 'SYSTEM' ? 'ALL' : 'SYSTEM'))}
        />
        <ErpKpiCard
          label="Custom Roles"
          value={roleSummary.customCount}
          icon={Layers}
          tone="success"
          subtitle="Organization-defined"
          active={typeFilter === 'CUSTOM'}
          onClick={() => setTypeFilter((prev) => (prev === 'CUSTOM' ? 'ALL' : 'CUSTOM'))}
        />
        <ErpKpiCard
          label="Permission Matrix"
          value={roleSummary.totalMatrix}
          icon={KeyRound}
          tone="warning"
          subtitle={`${MODULES_META.length} modules + ${SPECIAL_KEYS.length} special rules`}
        />
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-2xs">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search role name or description..."
            className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
          />
        </div>
        <select
          aria-label="Filter role type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'ALL' | 'SYSTEM' | 'CUSTOM')}
          className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
        >
          <option value="ALL">All Role Types</option>
          <option value="SYSTEM">System Roles</option>
          <option value="CUSTOM">Custom Roles</option>
        </select>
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

      {viewMode === 'table' ? (
        <div className="erp-card">
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  <SortableTh label="Role Name" sortKey="name" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Classification" sortKey="type" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Assigned Users" sortKey="users" sort={sort} onSort={toggleSort} align="right" />
                  <SortableTh label="Privileges" sortKey="privileges" sort={sort} onSort={toggleSort} />
                  <SortableTh label="OTP Window" sortKey="otp" sort={sort} onSort={toggleSort} align="right" />
                  <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Description
                  </th>
                  <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {pagination.paginatedItems.map((r) => {
                  const grantedPrivileges = getGrantedCount(r);
                  const pct = Math.round((grantedPrivileges / TOTAL_PRIVILEGES) * 100);
                  const userCount = userCountByRole.get(r.id) || 0;
                  return (
                    <tr key={r.id}>
                      <td>
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="w-4 h-4 text-[#2563EB] shrink-0" />
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {r.name}
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        <ErpStatusBadge
                          label={r.isSystem ? 'System Default' : 'Custom Role'}
                          tone={r.isSystem ? 'neutral' : 'primary'}
                        />
                      </td>
                      <td className="text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {userCount}
                      </td>
                      <td className="min-w-[170px]">
                        <div className="flex items-center justify-between text-xs font-mono tabular-nums mb-1">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {grantedPrivileges}/{TOTAL_PRIVILEGES}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">{pct}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#2563EB]"
                            style={{width: `${pct}%`}}
                          />
                        </div>
                      </td>
                      <td className="text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {r.otpExpirationMinutes ?? 5} min
                      </td>
                      <td className="text-xs text-slate-600 dark:text-slate-300 max-w-xs">
                        {r.description || 'Custom enterprise RBAC role.'}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {can('roles', 'update') && (
                            <button
                              type="button"
                              onClick={() => openEdit(r)}
                              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="Edit role matrix"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {can('roles', 'delete') && r.id !== 'role-super-admin' && (
                            <button
                              type="button"
                              onClick={() => void handleSoftDelete(r)}
                              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                              title="Delete role"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredRoles.length === 0 && (
                  <tr>
                    <td colSpan={7} className="p-0">
                      <ErpEmptyState
                        icon={Shield}
                        title="No roles match your filters"
                        description="Try clearing your search or switching role type."
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {pagination.paginatedItems.map((r) => {
            const grantedPrivileges = getGrantedCount(r);
            const userCount = userCountByRole.get(r.id) || 0;
            return (
              <div
                key={r.id}
                className="erp-card p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <ShieldCheck className="w-5 h-5 shrink-0" style={{color: 'var(--brand-primary)'}} />
                      <h3
                        className="text-base font-bold"
                        style={{color: 'var(--brand-heading)'}}
                      >
                        {r.name}
                      </h3>
                    </div>
                    <div className="flex items-center gap-1">
                      {can('roles', 'update') && (
                        <button
                          type="button"
                          onClick={() => openEdit(r)}
                          className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Edit role permissions"
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>
                      )}
                      {can('roles', 'delete') && r.id !== 'role-super-admin' && (
                        <button
                          type="button"
                          onClick={() => void handleSoftDelete(r)}
                          className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                          title="Delete role"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {r.description || 'Custom enterprise RBAC role.'}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-mono font-medium">
                    {grantedPrivileges}/{TOTAL_PRIVILEGES} · {userCount} users · OTP {r.otpExpirationMinutes ?? 5}m
                  </span>
                  <ErpStatusBadge
                    label={r.isSystem ? 'System Default' : 'Custom Role'}
                    tone={r.isSystem ? 'neutral' : 'primary'}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Define / Edit Role Matrix Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Role — ${editing.name}` : 'Define New Role'}
        subtitle="Turn each module and action privilege on or off for this role."
        size="xl"
      >
        <form onSubmit={handleSave} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Role Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Branch Supervisor"
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Description of the Role
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Summarize responsibilities and scope"
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                OTP Expiration (Minutes)
              </label>
              <input
                type="number"
                min={1}
                max={120}
                required
                value={otpExpirationMinutes}
                onChange={(e) => setOtpExpirationMinutes(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold" style={{color: 'var(--brand-primary)'}}>
                Privileges
              </h3>
              <p className="text-xs text-black dark:text-white">
                Turn each permission on or off for this role. Dashboard appears for all users scoped to their role; enabling all 5 Dashboard checkboxes (<strong>All</strong>) unlocks the Full Executive Dashboard.
              </p>
            </div>
            <button
              type="button"
              onClick={selectAllPrivileges}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-xl border border-[var(--brand-primary)] text-black dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Select all privileges
            </button>
          </div>

          <div className="rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--brand-primary)]/30 text-xs font-semibold text-black dark:text-white bg-white dark:bg-slate-900">
                  <th className="py-2.5 px-4">Section</th>
                  <th className="py-2.5 px-3 text-center">View</th>
                  <th className="py-2.5 px-3 text-center">Add</th>
                  <th className="py-2.5 px-3 text-center">Edit</th>
                  <th className="py-2.5 px-3 text-center">Delete</th>
                  <th className="py-2.5 px-3 text-center">Export</th>
                  <th className="py-2.5 px-3 text-center">All</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--brand-primary)]/20 text-xs">
                {MODULES_META.map((m) => {
                  const row = permissions.modules[m.key];
                  const rowAll =
                    row.view && row.create && row.update && row.delete && row.export;
                  return (
                    <tr
                      key={m.key}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td
                        className="py-2.5 px-4 font-semibold"
                        style={{color: 'var(--brand-primary)'}}
                      >
                        {m.label}
                      </td>
                      {(['view', 'create', 'update', 'delete', 'export'] as const).map(
                        (act) => (
                          <td key={act} className="py-2.5 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={row[act]}
                              onChange={() => toggleCell(m.key, act)}
                              className="w-4 h-4 rounded accent-[var(--brand-primary)] cursor-pointer"
                            />
                          </td>
                        )
                      )}
                      <td className="py-2.5 px-3 text-center">
                        <input
                          type="checkbox"
                          checked={rowAll}
                          onChange={() => toggleRowAll(m.key)}
                          className="w-4 h-4 rounded accent-[var(--brand-primary)] cursor-pointer"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-900 p-4 space-y-3">
            <div>
              <p className="text-xs font-semibold" style={{color: 'var(--brand-primary)'}}>
                Special Administrative Actions (5 Special Privileges)
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Toggle elevated workflow controls beyond standard module View/Add/Edit/Delete/Export checks.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-black dark:text-white">
              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <input
                  type="checkbox"
                  checked={permissions.special.resetPassword}
                  onChange={(e) =>
                    setPermissions((p) => ({
                      ...p,
                      special: {...p.special, resetPassword: e.target.checked},
                    }))
                  }
                  className="mt-0.5 w-4 h-4 accent-[var(--brand-primary)] shrink-0"
                />
                <span>
                  <span className="font-semibold block">Reset User Passwords</span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Allows issuing temporary password resets in Users Management and forcing a password change on next login.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <input
                  type="checkbox"
                  checked={permissions.special.manageUsers}
                  onChange={(e) =>
                    setPermissions((p) => ({
                      ...p,
                      special: {...p.special, manageUsers: e.target.checked},
                    }))
                  }
                  className="mt-0.5 w-4 h-4 accent-[var(--brand-primary)] shrink-0"
                />
                <span>
                  <span className="font-semibold block">Manage Users &amp; Lockout</span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Allows enabling/disabling user accounts, clearing failed-login lockouts, and updating branch scopes.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <input
                  type="checkbox"
                  checked={permissions.special.manualRecipeOverride}
                  onChange={(e) =>
                    setPermissions((p) => ({
                      ...p,
                      special: {...p.special, manualRecipeOverride: e.target.checked},
                    }))
                  }
                  className="mt-0.5 w-4 h-4 accent-[var(--brand-primary)] shrink-0"
                />
                <span>
                  <span className="font-semibold block">Manual Recipe Raw Material Override</span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Enables Manual Override in Recipe Preparation (clickable only when Available Raw Material is empty/short) &amp; POS Checkout without deducting warehouse store stock.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <input
                  type="checkbox"
                  checked={Boolean(permissions.special.viewAllStockAllocations)}
                  onChange={(e) =>
                    setPermissions((p) => ({
                      ...p,
                      special: {...p.special, viewAllStockAllocations: e.target.checked},
                    }))
                  }
                  className="mt-0.5 w-4 h-4 accent-[var(--brand-primary)] shrink-0"
                />
                <span>
                  <span className="font-semibold block">
                    View All Staff Raw Material Allocations &amp; Variance
                  </span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Allows viewing all staff ALC-* raw-material batches, My Usage tabs, and Loss/Normal/More variance across allowed branches.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 md:col-span-2">
                <input
                  type="checkbox"
                  checked={Boolean(permissions.special.manageApprovedRequisitions)}
                  onChange={(e) =>
                    setPermissions((p) => ({
                      ...p,
                      special: {...p.special, manageApprovedRequisitions: e.target.checked},
                    }))
                  }
                  className="mt-0.5 w-4 h-4 accent-[var(--brand-primary)] shrink-0"
                />
                <span>
                  <span className="font-semibold block">
                    Reverse &amp; Edit Approved Raw Material Requests
                  </span>
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Allows reversing approved raw material requests (returning unused stock back to warehouse) or editing approved quantities/branches in Inventory &gt; Raw Material Queue and Raw Materials &gt; Requisition Queue.
                  </span>
                </span>
              </label>
            </div>
          </div>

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
              className="px-5 py-2 text-sm font-semibold rounded-xl text-white"
            >
              {saving ? 'Saving...' : editing ? 'Save Role' : 'Create Role'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
