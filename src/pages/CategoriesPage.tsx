import React, {useEffect, useMemo, useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import {
  Boxes,
  ChevronDown,
  ChevronRight,
  Edit2,
  FolderTree,
  GitBranch,
  Layers,
  List,
  Package,
  Plus,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import {useAuth} from '../context/AuthContext.tsx';
import {useToast} from '../context/ToastContext.tsx';
import {api, getErrorMessage} from '../lib/api.ts';
import type {Category, CategoryType} from '../types/index.ts';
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

export const CategoriesPage: React.FC = () => {
  const {data, can, refreshData} = useAuth();
  const {toast, confirm} = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlType = searchParams.get('type');
  const initialType: 'ALL' | CategoryType =
    urlType === 'RAW_MATERIAL' || urlType === 'PRODUCT' ? urlType : 'ALL';

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | CategoryType>(initialType);
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [viewMode, setViewMode] = useState<'TABLE' | 'TREE'>('TABLE');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const next: 'ALL' | CategoryType =
      urlType === 'RAW_MATERIAL' || urlType === 'PRODUCT' ? urlType : 'ALL';
    setTypeFilter(next);
  }, [urlType]);

  const handleTypeFilterChange = (next: 'ALL' | CategoryType) => {
    setTypeFilter(next);
    if (next === 'ALL') {
      setSearchParams({}, {replace: true});
    } else {
      setSearchParams({type: next}, {replace: true});
    }
  };

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [categoryType, setCategoryType] = useState<CategoryType>('PRODUCT');
  const [parentId, setParentId] = useState<string>('');
  const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');

  const categories = data?.categories || [];
  const products = data?.products || [];

  const resolveCategoryType = (cat: Category): CategoryType =>
    cat.categoryType === 'RAW_MATERIAL' ? 'RAW_MATERIAL' : 'PRODUCT';

  const summary = useMemo(() => {
    const total = categories.length;
    const productCats = categories.filter((c) => resolveCategoryType(c) === 'PRODUCT').length;
    const rawCats = categories.filter((c) => resolveCategoryType(c) === 'RAW_MATERIAL').length;
    const inactive = categories.filter((c) => c.status === 'INACTIVE').length;
    return {total, productCats, rawCats, inactive};
  }, [categories]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories.filter((c) => {
      if (typeFilter !== 'ALL' && resolveCategoryType(c) !== typeFilter) return false;
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q)
      );
    });
  }, [categories, search, typeFilter, statusFilter]);

  const sortAccessors = useMemo(
    () => ({
      name: (c: Category) => c.name,
      type: (c: Category) => resolveCategoryType(c),
      parent: (c: Category) => categories.find((p) => p.id === c.parentId)?.name || '',
      description: (c: Category) => c.description,
      items: (c: Category) => products.filter((p) => p.categoryId === c.id).length,
      status: (c: Category) => c.status,
      createdAt: (c: Category) => c.createdAt,
    }),
    [categories, products]
  );

  const {sortedItems, sort, toggleSort} = useSortableData(filtered, sortAccessors);
  const pagination = useTablePagination(sortedItems);

  // Build hierarchical tree for Tree View
  const filteredIdSet = useMemo(() => new Set(filtered.map((c) => c.id)), [filtered]);
  const childrenByParent = useMemo(() => {
    const map = new Map<string, Category[]>();
    for (const c of filtered) {
      const pid = c.parentId && filteredIdSet.has(c.parentId) ? c.parentId : '__ROOT__';
      const list = map.get(pid) || [];
      list.push(c);
      map.set(pid, list);
    }
    return map;
  }, [filtered, filteredIdSet]);

  const toggleNode = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => setCollapsedIds(new Set());
  const collapseAll = () => setCollapsedIds(new Set(filtered.map((c) => c.id)));

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setCategoryType(typeFilter === 'RAW_MATERIAL' ? 'RAW_MATERIAL' : 'PRODUCT');
    setParentId('');
    setStatus('ACTIVE');
    setModalOpen(true);
  };

  const openEdit = (cat: Category) => {
    setEditing(cat);
    setName(cat.name);
    setDescription(cat.description);
    setCategoryType(resolveCategoryType(cat));
    setParentId(cat.parentId || '');
    setStatus(cat.status);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await api.put(`/categories/${editing.id}`, {
          name,
          description,
          categoryType,
          parentId: parentId || null,
          status,
        });
        toast('Category Updated', `${name} has been updated.`, 'success');
      } else {
        await api.post('/categories', {
          name,
          description,
          categoryType,
          parentId: parentId || null,
          status,
        });
        toast('Category Created', `${name} added to taxonomy.`, 'success');
      }
      setModalOpen(false);
      await refreshData();
    } catch (err) {
      toast('Error', getErrorMessage(err), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSoftDelete = async (cat: Category) => {
    const ok = await confirm({
      title: 'Confirm Delete Category',
      message: `Are you sure you want to delete "${cat.name}"? Active items referencing it will retain their historical mapping.`,
      confirmLabel: 'Confirm Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/categories/${cat.id}`);
      toast('Category Deleted', `"${cat.name}" has been archived.`, 'success');
      await refreshData();
    } catch (err) {
      toast('Delete Failed', getErrorMessage(err), 'error');
    }
  };

  const exportRows = sortedItems.map((c) => ({
    name: c.name,
    categoryType: resolveCategoryType(c) === 'RAW_MATERIAL' ? 'Raw Material' : 'Product',
    parent: categories.find((p) => p.id === c.parentId)?.name || 'Root Category',
    productsCount: products.filter((p) => p.categoryId === c.id).length,
    status: c.status,
    createdAt: new Date(c.createdAt).toLocaleDateString(),
    description: c.description,
  }));

  const renderTreeNodes = (parentKey: string, depth = 0): React.ReactNode => {
    const nodes = childrenByParent.get(parentKey) || [];
    return nodes.map((cat) => {
      const kids = childrenByParent.get(cat.id) || [];
      const hasKids = kids.length > 0;
      const isCollapsed = collapsedIds.has(cat.id);
      const count = products.filter((p) => p.categoryId === cat.id).length;
      const catType = resolveCategoryType(cat);

      return (
        <div key={cat.id} className="space-y-1">
          <div
            style={{marginLeft: `${depth * 24}px`}}
            className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-[var(--brand-primary)] transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              {hasKids ? (
                <button
                  type="button"
                  onClick={() => toggleNode(cat.id)}
                  className="p-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                  aria-label={isCollapsed ? 'Expand category' : 'Collapse category'}
                >
                  {isCollapsed ? (
                    <ChevronRight className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              ) : (
                <span className="w-6 h-6 flex items-center justify-center text-slate-300 dark:text-slate-600">
                  •
                </span>
              )}
              <FolderTree className="w-4 h-4 text-[#2563EB] shrink-0" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    {cat.name}
                  </span>
                  <ErpStatusBadge
                    label={catType === 'RAW_MATERIAL' ? 'Raw Material' : 'Product'}
                    tone={catType === 'RAW_MATERIAL' ? 'warning' : 'primary'}
                  />
                  <ErpStatusBadge
                    label={cat.status}
                    tone={cat.status === 'ACTIVE' ? 'success' : 'neutral'}
                  />
                </div>
                {cat.description && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {cat.description}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-4 shrink-0">
              <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {count} {count === 1 ? 'item' : 'items'}
                {hasKids ? ` · ${kids.length} sub` : ''}
              </span>
              <div className="inline-flex items-center gap-1">
                {can('categories', 'update') && (
                  <button
                    type="button"
                    onClick={() => openEdit(cat)}
                    className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[#2563EB]"
                    title="Edit category"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                )}
                {can('categories', 'delete') && (
                  <button
                    type="button"
                    onClick={() => void handleSoftDelete(cat)}
                    className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                    title="Delete category"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {hasKids && !isCollapsed && (
            <div className="space-y-1">{renderTreeNodes(cat.id, depth + 1)}</div>
          )}
        </div>
      );
    });
  };

  return (
    <div className="space-y-5">
      <ErpPageHeader
        title="Category Management"
        subtitle={
          typeFilter === 'PRODUCT'
            ? 'Product Categories (Food, Soft Drink, Cold Drink, Pizza, Burger) across POS and Recipes.'
            : typeFilter === 'RAW_MATERIAL'
            ? 'Raw Material Categories governing purchase intake, warehouse storage, and recipe ingredients.'
            : 'Structured taxonomy separating sellable Product Categories from warehouse Raw Material Categories.'
        }
        actions={
          <>
            {can('categories', 'create') && (
              <button
                type="button"
                onClick={openCreate}
                style={{backgroundColor: 'var(--brand-btn)'}}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] text-xs sm:text-sm font-semibold text-white hover:opacity-95 whitespace-nowrap shadow-xs"
              >
                <Plus className="w-4 h-4" />
                Add Category
              </button>
            )}
            <ExportToolbar
              filename="guansa-categories"
              title="Category Directory"
              columns={[
                {header: 'Category Name', key: 'name'},
                {header: 'Type', key: 'categoryType'},
                {header: 'Parent', key: 'parent'},
                {header: 'Description', key: 'description'},
                {header: 'Items', key: 'productsCount'},
                {header: 'Status', key: 'status'},
                {header: 'Created Date', key: 'createdAt'},
              ]}
              rows={exportRows}
            />
          </>
        }
      />

      {/* 4 Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <ErpKpiCard
          label="Total Categories"
          value={summary.total}
          icon={Layers}
          tone="primary"
          active={typeFilter === 'ALL' && statusFilter === 'ALL'}
          onClick={() => {
            handleTypeFilterChange('ALL');
            setStatusFilter('ALL');
          }}
        />
        <ErpKpiCard
          label="Product Categories"
          value={summary.productCats}
          icon={Package}
          tone="primary"
          subtitle="POS & Menu taxonomy"
          active={typeFilter === 'PRODUCT'}
          onClick={() => {
            handleTypeFilterChange('PRODUCT');
            setStatusFilter('ALL');
          }}
        />
        <ErpKpiCard
          label="Raw Material Categories"
          value={summary.rawCats}
          icon={Boxes}
          tone="warning"
          subtitle="Procurement & Kitchen ingredients"
          active={typeFilter === 'RAW_MATERIAL'}
          onClick={() => {
            handleTypeFilterChange('RAW_MATERIAL');
            setStatusFilter('ALL');
          }}
        />
        <ErpKpiCard
          label="Inactive Categories"
          value={summary.inactive}
          icon={XCircle}
          tone="neutral"
          subtitle="Disabled in selectors"
          active={statusFilter === 'INACTIVE'}
          onClick={() => {
            handleTypeFilterChange('ALL');
            setStatusFilter('INACTIVE');
          }}
        />
      </div>

      {/* Filters & View Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search categories..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-[var(--brand-primary)]"
            />
          </div>
          <select
            aria-label="Filter by category type"
            value={typeFilter}
            onChange={(e) => handleTypeFilterChange(e.target.value as 'ALL' | CategoryType)}
            className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
          >
            <option value="ALL">All Category Types</option>
            <option value="PRODUCT">Product Categories</option>
            <option value="RAW_MATERIAL">Raw Material Categories</option>
          </select>
          <select
            aria-label="Filter by category status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
            className="px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-medium"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          {viewMode === 'TREE' && (
            <>
              <button
                type="button"
                onClick={expandAll}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[var(--brand-primary)]"
              >
                Expand All
              </button>
              <button
                type="button"
                onClick={collapseAll}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[var(--brand-primary)]"
              >
                Collapse All
              </button>
            </>
          )}
          <div className="inline-flex p-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('TABLE')}
              style={
                viewMode === 'TABLE'
                  ? {backgroundColor: 'var(--brand-primary)', color: '#ffffff'}
                  : undefined
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md ${
                viewMode === 'TABLE' ? 'shadow-xs' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Table View
            </button>
            <button
              type="button"
              onClick={() => setViewMode('TREE')}
              style={
                viewMode === 'TREE'
                  ? {backgroundColor: 'var(--brand-primary)', color: '#ffffff'}
                  : undefined
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md ${
                viewMode === 'TREE' ? 'shadow-xs' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              Tree View
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'TREE' ? (
        <div className="rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-2">
          {filtered.length === 0 ? (
            <ErpEmptyState
              icon={FolderTree}
              title="No categories match your filters"
              description="Adjust your search or category type filter to explore the hierarchy tree."
            />
          ) : (
            renderTreeNodes('__ROOT__')
          )}
        </div>
      ) : (
        <>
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

          <div className="erp-table-wrap overflow-x-auto max-h-[68vh]">
            <table className="erp-table">
              <thead>
                <tr>
                  <SortableTh label="Category Name" sortKey="name" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Type" sortKey="type" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Parent" sortKey="parent" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Description" sortKey="description" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Items" sortKey="items" sort={sort} onSort={toggleSort} align="right" />
                  <SortableTh label="Status" sortKey="status" sort={sort} onSort={toggleSort} />
                  <SortableTh label="Created Date" sortKey="createdAt" sort={sort} onSort={toggleSort} />
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagination.paginatedItems.map((cat) => {
                  const parent = categories.find((p) => p.id === cat.parentId);
                  const count = products.filter((p) => p.categoryId === cat.id).length;
                  const catType = resolveCategoryType(cat);
                  return (
                    <tr key={cat.id}>
                      <td className="font-semibold text-slate-900 dark:text-white">
                        <div className="flex items-center gap-2">
                          <FolderTree className="w-4 h-4 text-[#2563EB] shrink-0" />
                          <span>{cat.name}</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        <ErpStatusBadge
                          label={catType === 'RAW_MATERIAL' ? 'Raw Material' : 'Product'}
                          tone={catType === 'RAW_MATERIAL' ? 'warning' : 'primary'}
                        />
                      </td>
                      <td className="text-slate-600 dark:text-slate-300">
                        {parent ? `${parent.name} / ${cat.name}` : 'Root Category'}
                      </td>
                      <td className="text-slate-600 dark:text-slate-300 max-w-xs truncate">
                        {cat.description || '—'}
                      </td>
                      <td className="text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {count}
                      </td>
                      <td>
                        <ErpStatusBadge
                          label={cat.status === 'ACTIVE' ? 'Active' : 'Inactive'}
                          tone={cat.status === 'ACTIVE' ? 'success' : 'neutral'}
                        />
                      </td>
                      <td className="font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {new Date(cat.createdAt).toLocaleDateString()}
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {can('categories', 'update') && (
                            <button
                              type="button"
                              onClick={() => openEdit(cat)}
                              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[#2563EB]"
                              title="Edit category"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {can('categories', 'delete') && (
                            <button
                              type="button"
                              onClick={() => void handleSoftDelete(cat)}
                              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:text-[#EF4444] hover:bg-red-50 dark:hover:bg-red-950/40"
                              title="Delete category"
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
                    <td colSpan={8}>
                      <ErpEmptyState
                        icon={FolderTree}
                        title="No categories match your filters"
                        description="Create a new Product or Raw Material category or adjust search filters."
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Add / Edit Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Category' : 'Add New Category'}
        subtitle="Classify Raw Material categories separately from sellable Product categories."
        size="sm"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Category Type
            </label>
            <select
              value={categoryType}
              onChange={(e) => {
                const nextType = e.target.value as CategoryType;
                setCategoryType(nextType);
                const parentCat = categories.find((c) => c.id === parentId);
                if (parentCat && resolveCategoryType(parentCat) !== nextType) {
                  setParentId('');
                }
              }}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="PRODUCT">Product Category (Food, Soft Drink, Pizza, Burger)</option>
              <option value="RAW_MATERIAL">Raw Material Category (Purchases &amp; Ingredients)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Category Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={
                categoryType === 'RAW_MATERIAL'
                  ? 'e.g. Spices & Grains, Dairy & Eggs'
                  : 'e.g. Food, Soft Drink, Cold Drink, Pizza, Burger'
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Parent Category (Optional)
            </label>
            <select
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="">None (Top-Level Root Category)</option>
              {categories
                .filter(
                  (c) =>
                    c.id !== editing?.id &&
                    resolveCategoryType(c) === categoryType
                )
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Description
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Status
            </label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'INACTIVE')}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800"
            >
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-sm rounded-[10px] border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="px-4 py-2 text-sm font-semibold rounded-[10px] text-white hover:opacity-95 disabled:opacity-50"
            >
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Category'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
