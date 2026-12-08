import React, {useMemo, useState} from 'react';
import {Link, useNavigate} from 'react-router-dom';
import {
  AlertOctagon,
  AlertTriangle,
  Bell,
  BellRing,
  CheckCheck,
  ClipboardPlus,
  Clock,
  LayoutGrid,
  List,
  PackageX,
  ShoppingCart,
  SlidersHorizontal,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {
  ALERT_FILTER_OPTIONS,
  isAlertVisibleForHooks,
} from '../lib/alertAccess.ts';
import {api, getErrorMessage} from '../lib/api.ts';
import type {AlertNotification} from '../types/index.ts';
import {
  BranchFilterSelect,
  matchesAlertBranchScope,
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
import {Modal} from '../components/ui/Modal.tsx';
import {
  TablePaginationBar,
  useTablePagination,
} from '../components/ui/TablePagination.tsx';

export const AlertsPage: React.FC = () => {
  const {data, can, canSpecial, allowedBranches, user, refreshData, updateLocalSnapshot} =
    useAuth();
  const {toast} = useToast();
  const navigate = useNavigate();
  const {
    branchFilter,
    setBranchFilter,
    hasAllBranches,
    effectiveAllowedBranchIds,
  } = useBranchFilter();

  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [kpiScope, setKpiScope] = useState<'ALL' | 'UNREAD' | 'CRITICAL' | 'STOCK' | 'EXPIRY'>('ALL');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [reorderAlert, setReorderAlert] = useState<AlertNotification | null>(null);
  const [supplierName, setSupplierName] = useState('Default Approved Supplier');
  const [reorderBranchId, setReorderBranchId] = useState('');
  const [reorderQty, setReorderQty] = useState('25');
  const [saving, setSaving] = useState(false);

  const alerts = data?.alerts || [];
  const products = data?.products || [];
  const branches = data?.branches || [];
  const users = data?.users || [];

  const visibleFilterOptions = useMemo(
    () =>
      ALERT_FILTER_OPTIONS.filter((opt) =>
        isAlertVisibleForHooks(opt.id, can, canSpecial)
      ),
    [can, canSpecial]
  );

  const scopedAlerts = useMemo(() => {
    return alerts.filter((a) => {
      if (!isAlertVisibleForHooks(a.type, can, canSpecial)) return false;
      return matchesAlertBranchScope({
        alert: a,
        branchFilter,
        hasAllBranches,
        effectiveAllowedBranchIds,
        branches,
        products,
        users,
      });
    });
  }, [alerts, can, canSpecial, branchFilter, hasAllBranches, effectiveAllowedBranchIds, branches, products, users]);

  const summary = useMemo(() => {
    const unread = scopedAlerts.filter((a) => !a.isRead).length;
    const critical = scopedAlerts.filter((a) => a.severity === 'CRITICAL').length;
    const stock = scopedAlerts.filter((a) =>
      ['LOW_STOCK', 'OUT_OF_STOCK', 'REORDER_TRIGGER'].includes(a.type)
    ).length;
    const expiryCompliance = scopedAlerts.filter((a) =>
      [
        'NEAR_EXPIRY',
        'HIGH_STOCK_EXPIRY_WARNING',
        'MANUAL_OVERRIDE_PRODUCTION',
        'VARIANCE_LOSS',
        'FAILED_LOGIN',
        'PASSWORD_EXPIRY',
      ].includes(a.type)
    ).length;
    return {unread, critical, stock, expiryCompliance};
  }, [scopedAlerts]);

  const filtered = useMemo(() => {
    return scopedAlerts.filter((a) => {
      if (typeFilter !== 'ALL' && a.type !== typeFilter) return false;
      if (kpiScope === 'UNREAD' && a.isRead) return false;
      if (kpiScope === 'CRITICAL' && a.severity !== 'CRITICAL') return false;
      if (
        kpiScope === 'STOCK' &&
        !['LOW_STOCK', 'OUT_OF_STOCK', 'REORDER_TRIGGER'].includes(a.type)
      ) {
        return false;
      }
      if (
        kpiScope === 'EXPIRY' &&
        ![
          'NEAR_EXPIRY',
          'HIGH_STOCK_EXPIRY_WARNING',
          'MANUAL_OVERRIDE_PRODUCTION',
          'VARIANCE_LOSS',
          'FAILED_LOGIN',
          'PASSWORD_EXPIRY',
        ].includes(a.type)
      ) {
        return false;
      }
      return true;
    });
  }, [scopedAlerts, typeFilter, kpiScope]);

  const sortAccessors = useMemo(
    () => ({
      severity: (a: AlertNotification) => a.severity,
      title: (a: AlertNotification) => a.title,
      type: (a: AlertNotification) => a.type,
      createdAt: (a: AlertNotification) => a.createdAt,
      status: (a: AlertNotification) => (a.isRead ? 'Read' : 'Unread'),
    }),
    []
  );

  const {sortedItems, sort, toggleSort} = useSortableData(filtered, sortAccessors);
  const pagination = useTablePagination(sortedItems);

  const markRead = async (id: string) => {
    updateLocalSnapshot((prev) => ({
      ...prev,
      alerts: prev.alerts.map((a) => (a.id === id ? {...a, isRead: true} : a)),
    }));
    try {
      await api.patch(`/alerts/${id}/read`);
      await refreshData();
    } catch {
      await refreshData();
    }
  };

  const markAllRead = async () => {
    const visibleIds = new Set(scopedAlerts.map((a) => a.id));
    updateLocalSnapshot((prev) => ({
      ...prev,
      alerts: prev.alerts.map((a) =>
        visibleIds.has(a.id) ? {...a, isRead: true} : a
      ),
    }));
    try {
      await api.post('/alerts/read-all');
      toast('All Alerts Marked Read', 'All notifications marked as read.', 'success');
      await refreshData();
    } catch (err) {
      await refreshData();
      toast('Error', getErrorMessage(err), 'error');
    }
  };

  const handleQuickReorder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reorderAlert?.productId) return;
    const prod = products.find((p) => p.id === reorderAlert.productId);
    if (!prod) return;
    const targetBranch =
      reorderBranchId || allowedBranches[0]?.id || user?.branchId || 'branch-bole';
    const targetBranchName =
      allowedBranches.find((b) => b.id === targetBranch)?.name ||
      allowedBranches[0]?.name ||
      'assigned branch';
    setSaving(true);
    try {
      await api.post('/purchases', {
        supplierName,
        branchId: targetBranch,
        status: 'PENDING_VERIFICATION',
        items: [
          {
            productId: prod.id,
            quantity: Number(reorderQty),
            unitCost: prod.costPrice,
            batchNumber: `REO-${Date.now().toString().slice(-5)}`,
          },
        ],
        notes: `Triggered from alert: ${reorderAlert.title}`,
      });
      await api.patch(`/alerts/${reorderAlert.id}/read`);
      toast(
        'Reorder Submitted for Verification',
        `Reorder purchase for ${reorderQty} ${prod.unit} of ${prod.name} (${targetBranchName}) submitted as Pending Verification in Inventory > Stock Receive Queue.`,
        'success'
      );
      setReorderAlert(null);
      await refreshData();
    } catch (err) {
      toast('Reorder Failed', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <ErpPageHeader
        title="Alerts & Automated Reorder Triggers"
        subtitle="Real-time low stock, out-of-stock, near-expiry, high-qty pre-expiry, manual override, variance loss, and security alerts."
        badge={`${summary.unread} Unread`}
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
            {can('settings', 'view') && (
              <Link
                to="/settings?tab=inventory"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#2563EB] dark:text-blue-400 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Configure Alert Rules
              </Link>
            )}
            <button
              type="button"
              onClick={() => void markAllRead()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <CheckCheck className="w-4 h-4" />
              Mark All Read
            </button>
          </>
        }
      />

      {/* 4 Summary Alert KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ErpKpiCard
          label="Unread Alerts"
          value={summary.unread}
          icon={BellRing}
          tone="primary"
          subtitle="Awaiting acknowledgment"
          active={kpiScope === 'UNREAD'}
          onClick={() => setKpiScope((prev) => (prev === 'UNREAD' ? 'ALL' : 'UNREAD'))}
        />
        <ErpKpiCard
          label="Critical Alerts"
          value={summary.critical}
          icon={AlertOctagon}
          tone="danger"
          subtitle="Immediate action required"
          active={kpiScope === 'CRITICAL'}
          onClick={() => setKpiScope((prev) => (prev === 'CRITICAL' ? 'ALL' : 'CRITICAL'))}
        />
        <ErpKpiCard
          label="Stock & Reorder"
          value={summary.stock}
          icon={PackageX}
          tone="warning"
          subtitle="Low stock & out-of-stock"
          active={kpiScope === 'STOCK'}
          onClick={() => setKpiScope((prev) => (prev === 'STOCK' ? 'ALL' : 'STOCK'))}
        />
        <ErpKpiCard
          label="Expiry & Governance"
          value={summary.expiryCompliance}
          icon={Clock}
          tone="neutral"
          subtitle="Expiry, overrides & security"
          active={kpiScope === 'EXPIRY'}
          onClick={() => setKpiScope((prev) => (prev === 'EXPIRY' ? 'ALL' : 'EXPIRY'))}
        />
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-2xs">
        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          {kpiScope !== 'ALL' && (
            <button
              type="button"
              onClick={() => setKpiScope('ALL')}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Reset KPI Filter ({kpiScope})
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter alert type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium min-w-[190px]"
          >
            <option value="ALL">All Alert Types</option>
            {visibleFilterOptions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>

          <BranchFilterSelect
            value={branchFilter}
            onChange={setBranchFilter}
            className="min-w-[200px]"
          />
        </div>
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

      {filtered.length === 0 ? (
        <div className="erp-card">
          <ErpEmptyState
            icon={Bell}
            title="No active alerts in this category"
            description="All alerts for the selected filter and branch scope have been cleared."
          />
        </div>
      ) : viewMode === 'table' ? (
        <div className="erp-card">
          <div className="erp-table-wrap">
            <table className="erp-table">
              <thead>
                <tr>
                  <SortableTh label="Severity" sortKey="severity" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Alert Title & Message" sortKey="title" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Category" sortKey="type" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Triggered At" sortKey="createdAt" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Status" sortKey="status" sort={sort} onSort={toggleSort} />
                  <th className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {pagination.paginatedItems.map((a) => (
                  <tr key={a.id} className={a.isRead ? 'opacity-70' : ''}>
                    <td className="whitespace-nowrap">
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
                    </td>
                    <td className="max-w-md">
                      <div className="font-semibold text-slate-900 dark:text-white">{a.title}</div>
                      <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                        {a.message}
                      </div>
                    </td>
                    <td className="font-mono text-xs whitespace-nowrap text-slate-700 dark:text-slate-300">
                      {a.type}
                    </td>
                    <td className="font-mono text-xs whitespace-nowrap text-slate-600 dark:text-slate-300">
                      {new Date(a.createdAt).toLocaleString()}
                    </td>
                    <td className="whitespace-nowrap">
                      <ErpStatusBadge
                        label={a.isRead ? 'Read' : 'Unread'}
                        tone={a.isRead ? 'neutral' : 'primary'}
                      />
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {a.productId &&
                          (can('inventory', 'create') || can('inventory', 'update')) &&
                          [
                            'LOW_STOCK',
                            'OUT_OF_STOCK',
                            'REORDER_TRIGGER',
                            'NEAR_EXPIRY',
                            'HIGH_STOCK_EXPIRY_WARNING',
                          ].includes(a.type) && (
                            <button
                              type="button"
                              onClick={() =>
                                navigate(
                                  `/inventory?tab=purchaseRequests&requestProductId=${encodeURIComponent(
                                    a.productId!
                                  )}${a.branchId ? `&branchId=${encodeURIComponent(a.branchId)}` : ''}`
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
                              title="Create Purchase Request in Inventory"
                            >
                              <ClipboardPlus className="w-3.5 h-3.5" />
                              Request Purchase
                            </button>
                          )}
                        {a.productId &&
                          can('purchases', 'create') &&
                          ['LOW_STOCK', 'OUT_OF_STOCK', 'REORDER_TRIGGER'].includes(a.type) && (
                          <button
                            type="button"
                            onClick={() => {
                              setReorderAlert(a);
                              setReorderBranchId(allowedBranches[0]?.id || user?.branchId || '');
                              setReorderQty('25');
                            }}
                            style={{backgroundColor: 'var(--brand-btn)'}}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white rounded-lg hover:opacity-95 whitespace-nowrap"
                            title="Quick Reorder"
                          >
                            <ShoppingCart className="w-3.5 h-3.5" />
                            Reorder
                          </button>
                        )}
                        {!a.isRead && (
                          <button
                            type="button"
                            onClick={() => void markRead(a.id)}
                            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            Dismiss
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {pagination.paginatedItems.map((a) => (
            <div
              key={a.id}
              className={`rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xs flex flex-col justify-between gap-4 ${
                a.isRead ? 'opacity-70' : ''
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertTriangle
                      className={`w-5 h-5 shrink-0 mt-0.5 ${
                        a.severity === 'CRITICAL'
                          ? 'text-[#EF4444]'
                          : a.severity === 'WARNING'
                          ? 'text-[#F59E0B]'
                          : 'text-[#2563EB]'
                      }`}
                    />
                    <h3 className="text-sm font-bold leading-snug text-slate-900 dark:text-white">
                      {a.title}
                    </h3>
                  </div>

                  <ErpStatusBadge
                    label={a.isRead ? 'Read' : a.severity}
                    tone={
                      a.isRead
                        ? 'neutral'
                        : a.severity === 'CRITICAL'
                        ? 'danger'
                        : a.severity === 'WARNING'
                        ? 'warning'
                        : 'primary'
                    }
                  />
                </div>

                <p className="mt-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {a.message}
                </p>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {a.type} · {new Date(a.createdAt).toLocaleString()}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {a.productId &&
                    (can('inventory', 'create') || can('inventory', 'update')) &&
                    [
                      'LOW_STOCK',
                      'OUT_OF_STOCK',
                      'REORDER_TRIGGER',
                      'NEAR_EXPIRY',
                      'HIGH_STOCK_EXPIRY_WARNING',
                    ].includes(a.type) && (
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            `/inventory?tab=purchaseRequests&requestProductId=${encodeURIComponent(
                              a.productId!
                            )}${a.branchId ? `&branchId=${encodeURIComponent(a.branchId)}` : ''}`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-lg border border-blue-200 dark:border-blue-800 text-[#2563EB] dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                      >
                        <ClipboardPlus className="w-3.5 h-3.5" />
                        Request
                      </button>
                    )}
                  {a.productId &&
                    can('purchases', 'create') &&
                    ['LOW_STOCK', 'OUT_OF_STOCK', 'REORDER_TRIGGER'].includes(a.type) && (
                    <button
                      type="button"
                      onClick={() => {
                        setReorderAlert(a);
                        setReorderBranchId(allowedBranches[0]?.id || user?.branchId || '');
                        setReorderQty('25');
                      }}
                      style={{backgroundColor: 'var(--brand-btn)'}}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-white rounded-lg hover:opacity-95"
                    >
                      <ShoppingCart className="w-3.5 h-3.5" />
                      Reorder
                    </button>
                  )}
                  {!a.isRead && (
                    <button
                      type="button"
                      onClick={() => void markRead(a.id)}
                      className="px-2 py-1 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Quick Reorder Modal */}
      <Modal
        open={Boolean(reorderAlert)}
        onClose={() => setReorderAlert(null)}
        title="Automated Reorder Purchase"
        subtitle={reorderAlert?.title}
        size="sm"
      >
        <form onSubmit={handleQuickReorder} className="space-y-4">
          {allowedBranches.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-black dark:text-white mb-1">
                Receiving Branch
              </label>
              <select
                value={reorderBranchId || allowedBranches[0]?.id || ''}
                onChange={(e) => setReorderBranchId(e.target.value)}
                disabled={allowedBranches.length <= 1}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white disabled:opacity-75"
              >
                {allowedBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-black dark:text-white mb-1">
              Supplier Name
            </label>
            <input
              type="text"
              required
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-black dark:text-white mb-1">
              Reorder Quantity
            </label>
            <input
              type="number"
              step="1"
              min="1"
              required
              value={reorderQty}
              onChange={(e) => setReorderQty(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono rounded-xl border border-[var(--brand-primary)] bg-white dark:bg-slate-800 text-black dark:text-white"
            />
          </div>
          <p className="text-[11px] text-black dark:text-white opacity-80">
            Submitted purchases enter Pending Verification in Inventory &gt; Stock Receive Queue before updating stock.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setReorderAlert(null)}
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
              {saving ? 'Submitting...' : 'Submit Reorder Purchase'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
