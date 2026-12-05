import React, {useMemo, useState} from 'react';
import {
  Activity,
  Archive,
  Clock,
  Edit3,
  LayoutList,
  LogIn,
  PlusCircle,
  Search,
  Trash2,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {api, getErrorMessage} from '../lib/api.ts';
import {HorizontalBreakdownChart} from '../components/charts/ThemeCharts.tsx';
import {
  BranchFilterSelect,
  matchesAuditLogBranchScope,
  useBranchFilter,
} from '../components/ui/BranchFilterSelect.tsx';
import {
  ErpEmptyState,
  ErpKpiCard,
  ErpPageHeader,
  ErpStatusBadge,
  type ErpTone,
  SortableTh,
  useSortableData,
} from '../components/ui/ErpPrimitives.tsx';
import {ExportToolbar} from '../components/ui/ExportToolbar.tsx';
import {Modal} from '../components/ui/Modal.tsx';
import {
  TablePaginationBar,
  useTablePagination,
} from '../components/ui/TablePagination.tsx';

const LEGACY_ACTION_MAP: Record<string, string> = {
  CREATE: 'Record Created',
  UPDATE: 'Record Updated',
  SOFT_DELETE: 'Record Deleted',
  CONFIG_UPDATE: 'System Configuration Updated',
  LOGIN: 'User Login',
  LOGOUT: 'User Logout',
  STOCK_RECEIVED: 'GRN Stock Received',
  STOCK_ISSUED: 'Stock Issued / Adjusted',
  TRANSFER: 'Branch Stock Transfer',
  PRODUCTION: 'Recipe Production Batch',
  IMPORT: 'Bulk Data Import',
  RETENTION_PRUNE: 'Audit Log Pruned',
  BACKUP_EXPORT: 'Backup Exported',
  BACKUP_RESTORE: 'Backup Restored',
};

const formatActionLabel = (action: string): string =>
  LEGACY_ACTION_MAP[action] || action;

const ACTION_CATEGORY = (action: string): 'LOGIN' | 'CREATE' | 'UPDATE' | 'DELETE' => {
  if (action === 'LOGIN' || action === 'LOGOUT') return 'LOGIN';
  if (action === 'CREATE' || action === 'STOCK_RECEIVED' || action === 'PRODUCTION' || action === 'IMPORT') {
    return 'CREATE';
  }
  if (action === 'SOFT_DELETE' || action === 'RETENTION_PRUNE') return 'DELETE';
  return 'UPDATE';
};

const ACTION_TONE: Record<'LOGIN' | 'CREATE' | 'UPDATE' | 'DELETE', ErpTone> = {
  LOGIN: 'primary',
  CREATE: 'success',
  UPDATE: 'warning',
  DELETE: 'danger',
};

export const AuditLogsPage: React.FC = () => {
  const {data, can, refreshData} = useAuth();
  const {toast} = useToast();
  const {branchFilter, setBranchFilter, hasAllBranches, effectiveAllowedBranchIds} =
    useBranchFilter();

  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [actionFilter, setActionFilter] = useState('ALL');
  const [kpiCategoryFilter, setKpiCategoryFilter] = useState<'ALL' | 'LOGIN' | 'CREATE' | 'UPDATE' | 'DELETE'>('ALL');
  const [viewMode, setViewMode] = useState<'table' | 'timeline'>('table');
  const [retentionModal, setRetentionModal] = useState(false);
  const [retentionDays, setRetentionDays] = useState(
    String(data?.config?.security?.auditRetentionDays || 365)
  );
  const [saving, setSaving] = useState(false);

  const logs = data?.auditLogs || [];
  const branches = data?.branches || [];
  const users = data?.users || [];

  const userById = useMemo(() => {
    const m = new Map<string, (typeof users)[number]>();
    for (const u of users) m.set(u.id, u);
    return m;
  }, [users]);

  const modules = useMemo(
    () => Array.from(new Set(logs.map((l) => l.module))).sort(),
    [logs]
  );
  const actions = useMemo(
    () => Array.from(new Set(logs.map((l) => formatActionLabel(l.action)))).sort(),
    [logs]
  );

  const branchScopedLogs = useMemo(() => {
    return logs.filter((l) =>
      matchesAuditLogBranchScope({
        log: l,
        branchFilter,
        hasAllBranches,
        effectiveAllowedBranchIds,
        branches,
        userById,
      })
    );
  }, [logs, branchFilter, hasAllBranches, effectiveAllowedBranchIds, branches, userById]);

  const kpiCounts = useMemo(() => {
    let login = 0;
    let create = 0;
    let update = 0;
    let del = 0;
    for (const l of branchScopedLogs) {
      const cat = ACTION_CATEGORY(l.action);
      if (cat === 'LOGIN') login++;
      else if (cat === 'CREATE') create++;
      else if (cat === 'UPDATE') update++;
      else del++;
    }
    return {login, create, update, del};
  }, [branchScopedLogs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branchScopedLogs.filter((l) => {
      if (kpiCategoryFilter !== 'ALL' && ACTION_CATEGORY(l.action) !== kpiCategoryFilter) {
        return false;
      }
      if (moduleFilter !== 'ALL' && l.module !== moduleFilter) return false;
      if (actionFilter !== 'ALL' && formatActionLabel(l.action) !== actionFilter)
        return false;
      if (!q) return true;
      return (
        l.eventId.toLowerCase().includes(q) ||
        l.eventName.toLowerCase().includes(q) ||
        formatActionLabel(l.action).toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q) ||
        l.actorName.toLowerCase().includes(q) ||
        l.impactedEntity.toLowerCase().includes(q) ||
        l.ipAddress.toLowerCase().includes(q)
      );
    });
  }, [
    branchScopedLogs,
    kpiCategoryFilter,
    search,
    moduleFilter,
    actionFilter,
  ]);

  const actorActivityChart = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of filtered) {
      counts.set(l.actorName, (counts.get(l.actorName) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([label, value]) => ({label, value}))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
  }, [filtered]);

  const moduleActivityChart = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of filtered) {
      counts.set(l.module, (counts.get(l.module) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([label, value]) => ({label, value}))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);
  }, [filtered]);

  const sortAccessors = useMemo(
    () => ({
      eventId: (l: (typeof logs)[number]) => l.eventId,
      eventName: (l: (typeof logs)[number]) => l.eventName,
      actorName: (l: (typeof logs)[number]) => l.actorName,
      module: (l: (typeof logs)[number]) => l.module,
      action: (l: (typeof logs)[number]) => formatActionLabel(l.action),
      impactedEntity: (l: (typeof logs)[number]) => l.impactedEntity,
      createdAt: (l: (typeof logs)[number]) => l.createdAt,
    }),
    []
  );

  const {sortedItems, sort, toggleSort} = useSortableData(filtered, sortAccessors);
  const pagination = useTablePagination(sortedItems);

  const handlePrune = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.post<{removed: number}>('/audit-logs/prune', {
        retentionDays: Number(retentionDays),
      });
      toast(
        'Retention Policy Applied',
        `Pruned ${res.data.removed} audit records older than ${retentionDays} days.`,
        'success'
      );
      setRetentionModal(false);
      await refreshData();
    } catch (err) {
      toast('Retention Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const exportRows = filtered.map((l) => ({
    eventId: l.eventId,
    eventName: l.eventName,
    description: l.description,
    actor: l.actorName,
    action: formatActionLabel(l.action),
    entity: l.impactedEntity,
    module: l.module,
    ip: l.ipAddress,
    device: `${l.deviceInfo} / ${l.browserInfo}`,
    location: l.location,
    timestamp: new Date(l.createdAt).toLocaleString(),
  }));

  return (
    <div className="space-y-5">
      <ErpPageHeader
        title="Enterprise Audit Trail & Activity"
        subtitle="Immutable operational and security telemetry across users, inventory, recipes, purchases, and system policies."
        badge={`${filtered.length} Events`}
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
                <LayoutList className="w-3.5 h-3.5" />
                Table View
              </button>
              <button
                type="button"
                onClick={() => setViewMode('timeline')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  viewMode === 'timeline'
                    ? 'bg-[#2563EB] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                Audit Timeline
              </button>
            </div>
            <ExportToolbar
              filename="guansa-audit-logs"
              title="System Audit Trail"
              columns={[
                {header: 'Event ID', key: 'eventId'},
                {header: 'Event', key: 'eventName'},
                {header: 'Description', key: 'description'},
                {header: 'Actor', key: 'actor'},
                {header: 'Action', key: 'action'},
                {header: 'Entity', key: 'entity'},
                {header: 'Module', key: 'module'},
                {header: 'IP', key: 'ip'},
                {header: 'Device / Browser', key: 'device'},
                {header: 'Timestamp', key: 'timestamp'},
              ]}
              rows={exportRows}
            />
            {can('auditLogs', 'delete') && (
              <button
                type="button"
                onClick={() => setRetentionModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Archive className="w-3.5 h-3.5" />
                Retention Policy
              </button>
            )}
          </>
        }
      />

      {/* 4 Summary Activity KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpKpiCard
          label="Login Activities"
          value={kpiCounts.login}
          icon={LogIn}
          tone="primary"
          subtitle="Auth, OTP & Session Events"
          active={kpiCategoryFilter === 'LOGIN'}
          onClick={() => setKpiCategoryFilter((prev) => (prev === 'LOGIN' ? 'ALL' : 'LOGIN'))}
        />
        <ErpKpiCard
          label="Create Actions"
          value={kpiCounts.create}
          icon={PlusCircle}
          tone="success"
          subtitle="Records, Receipts & Production"
          active={kpiCategoryFilter === 'CREATE'}
          onClick={() => setKpiCategoryFilter((prev) => (prev === 'CREATE' ? 'ALL' : 'CREATE'))}
        />
        <ErpKpiCard
          label="Update Actions"
          value={kpiCounts.update}
          icon={Edit3}
          tone="warning"
          subtitle="Edits, Transfers & Config"
          active={kpiCategoryFilter === 'UPDATE'}
          onClick={() => setKpiCategoryFilter((prev) => (prev === 'UPDATE' ? 'ALL' : 'UPDATE'))}
        />
        <ErpKpiCard
          label="Delete Actions"
          value={kpiCounts.del}
          icon={Trash2}
          tone="danger"
          subtitle="Archives & Retention Prunes"
          active={kpiCategoryFilter === 'DELETE'}
          onClick={() => setKpiCategoryFilter((prev) => (prev === 'DELETE' ? 'ALL' : 'DELETE'))}
        />
      </div>

      {/* User Activity Analysis Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <HorizontalBreakdownChart
          title="User Activity Analysis"
          subtitle="Top active personnel by audited system actions"
          items={actorActivityChart}
          valueSuffix=" events"
          barColor="#2563EB"
        />
        <HorizontalBreakdownChart
          title="Module Activity Distribution"
          subtitle="Audit event concentration by ERP module"
          items={moduleActivityChart}
          valueSuffix=" events"
          barColor="#10B981"
        />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-2xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search event ID, actor, entity, IP, description..."
            className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
          />
        </div>
        <BranchFilterSelect
          value={branchFilter}
          onChange={setBranchFilter}
          className="min-w-[190px]"
        />
        <select
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
        >
          <option value="ALL">All Modules</option>
          {modules.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
        >
          <option value="ALL">All Actions</option>
          {actions.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
        {kpiCategoryFilter !== 'ALL' && (
          <button
            type="button"
            onClick={() => setKpiCategoryFilter('ALL')}
            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Clear Category Filter
          </button>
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

      {viewMode === 'table' ? (
        <div className="erp-card">
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  <SortableTh label="Event ID" sortKey="eventId" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Event & Description" sortKey="eventName" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Actor" sortKey="actorName" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Module" sortKey="module" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Action" sortKey="action" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Entity" sortKey="impactedEntity" sort={sort} onSort={toggleSort} />
                  <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    IP / Device
                  </th>
                  <SortableTh label="Location & Time" sortKey="createdAt" sort={sort} onSort={toggleSort} />
                </tr>
              </thead>
              <tbody>
                {pagination.paginatedItems.map((l) => {
                  const cat = ACTION_CATEGORY(l.action);
                  return (
                    <tr key={l.id}>
                      <td className="font-mono font-semibold whitespace-nowrap text-slate-900 dark:text-white">
                        {l.eventId}
                      </td>
                      <td className="max-w-md">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {l.eventName}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                          {l.description}
                        </p>
                      </td>
                      <td className="font-medium whitespace-nowrap text-slate-900 dark:text-white">
                        {l.actorName}
                      </td>
                      <td className="whitespace-nowrap font-semibold text-[#2563EB] dark:text-blue-400">
                        {l.module}
                      </td>
                      <td className="whitespace-nowrap">
                        <ErpStatusBadge
                          label={formatActionLabel(l.action)}
                          tone={ACTION_TONE[cat]}
                        />
                      </td>
                      <td className="font-medium text-slate-800 dark:text-slate-200">
                        {l.impactedEntity}
                      </td>
                      <td className="text-xs text-slate-600 dark:text-slate-300">
                        <div className="font-mono">{l.ipAddress}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {l.deviceInfo} · {l.browserInfo}
                        </div>
                      </td>
                      <td className="whitespace-nowrap text-xs text-slate-700 dark:text-slate-300">
                        <div>{l.location}</div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {new Date(l.createdAt).toLocaleString()}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={8} className="p-0">
                      <ErpEmptyState
                        icon={Activity}
                        title="No audit events match your filters"
                        description="Try clearing the action category filter or adjusting your search query."
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="erp-card p-5">
          {filtered.length === 0 ? (
            <ErpEmptyState
              icon={Clock}
              title="No timeline events match your filters"
              description="Try clearing the action category filter or adjusting your search query."
            />
          ) : (
            <div className="relative pl-6 border-l border-slate-200 dark:border-slate-700 space-y-4">
              {pagination.paginatedItems.map((l) => {
                const cat = ACTION_CATEGORY(l.action);
                const dotColor =
                  cat === 'CREATE'
                    ? 'bg-[#10B981]'
                    : cat === 'DELETE'
                    ? 'bg-[#EF4444]'
                    : cat === 'UPDATE'
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#2563EB]';
                return (
                  <div
                    key={l.id}
                    className="relative rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-3.5"
                  >
                    <span
                      className={`w-3 h-3 rounded-full ring-4 ring-white dark:ring-slate-900 absolute -left-[31px] top-4 ${dotColor}`}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {l.eventId}
                        </span>
                        <ErpStatusBadge
                          label={formatActionLabel(l.action)}
                          tone={ACTION_TONE[cat]}
                        />
                        <span className="text-xs font-semibold text-[#2563EB] dark:text-blue-400">
                          {l.module}
                        </span>
                      </div>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {new Date(l.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white mt-1.5">
                      {l.eventName}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                      {l.description}
                    </p>
                    <div className="mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>
                        Actor: <strong className="text-slate-800 dark:text-slate-200">{l.actorName}</strong> · Entity:{' '}
                        <strong className="text-slate-800 dark:text-slate-200">{l.impactedEntity}</strong>
                      </span>
                      <span className="font-mono">
                        {l.ipAddress} · {l.deviceInfo} · {l.location}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Retention Policy Modal */}
      <Modal
        open={retentionModal}
        onClose={() => setRetentionModal(false)}
        title="Audit Log Retention Policy"
        subtitle="Purge audit log entries older than the specified retention window."
        size="sm"
      >
        <form onSubmit={handlePrune} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-black dark:text-white mb-1">
              Retention Window (Days)
            </label>
            <input
              type="number"
              min="7"
              required
              value={retentionDays}
              onChange={(e) => setRetentionDays(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRetentionModal(false)}
              className="px-4 py-2 text-sm rounded-xl border border-[var(--brand-primary)] text-black dark:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-4 py-2 text-sm font-semibold rounded-xl text-white"
            >
              {saving ? 'Applying...' : 'Apply Retention'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
