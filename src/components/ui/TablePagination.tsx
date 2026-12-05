import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';

export type PageSizeOption = '5' | '10' | '25' | '50' | '100' | 'ALL';

const PAGE_SIZE_STORAGE_KEY = 'gm_table_page_size_v2';
const PAGE_SIZE_EVENT = 'gm-page-size-changed';

const VALID_PAGE_SIZES: PageSizeOption[] = ['5', '10', '25', '50', '100', 'ALL'];

function readStoredPageSize(fallback: PageSizeOption): PageSizeOption {
  try {
    const raw = localStorage.getItem(PAGE_SIZE_STORAGE_KEY);
    if (raw && (VALID_PAGE_SIZES as string[]).includes(raw)) {
      return raw as PageSizeOption;
    }
  } catch {
    // ignore storage access issues
  }
  return fallback;
}

export interface TablePaginationState<T> {
  paginatedItems: T[];
  totalItems: number;
  startRecord: number;
  endRecord: number;
  currentPage: number;
  totalPages: number;
  pageSize: PageSizeOption;
  setPageSize: (next: PageSizeOption) => void;
  setCurrentPage: (page: number) => void;
}

export function useTablePagination<T>(
  items: T[],
  defaultSize: PageSizeOption = '5'
): TablePaginationState<T> {
  const [pageSize, setPageSizeState] = useState<PageSizeOption>(() =>
    readStoredPageSize(defaultSize)
  );
  const [currentPage, setCurrentPageState] = useState<number>(1);

  useEffect(() => {
    const onSizeSync = () => {
      setPageSizeState(readStoredPageSize(defaultSize));
      setCurrentPageState(1);
    };
    window.addEventListener(PAGE_SIZE_EVENT, onSizeSync);
    window.addEventListener('storage', onSizeSync);
    return () => {
      window.removeEventListener(PAGE_SIZE_EVENT, onSizeSync);
      window.removeEventListener('storage', onSizeSync);
    };
  }, [defaultSize]);

  const setPageSize = useCallback((next: PageSizeOption) => {
    setPageSizeState(next);
    setCurrentPageState(1);
    try {
      localStorage.setItem(PAGE_SIZE_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent(PAGE_SIZE_EVENT));
  }, []);

  const totalItems = items.length;
  const pageLimit = pageSize === 'ALL' ? Math.max(totalItems, 1) : Number(pageSize);
  const totalPages =
    totalItems === 0 ? 1 : pageSize === 'ALL' ? 1 : Math.max(1, Math.ceil(totalItems / pageLimit));

  const safePage = Math.min(Math.max(1, currentPage), totalPages);

  useEffect(() => {
    if (currentPage !== safePage) {
      setCurrentPageState(safePage);
    }
  }, [currentPage, safePage]);

  const setCurrentPage = useCallback(
    (page: number) => {
      const clamped = Math.min(Math.max(1, page), totalPages);
      setCurrentPageState(clamped);
    },
    [totalPages]
  );

  const paginatedItems = useMemo(() => {
    if (totalItems === 0 || pageSize === 'ALL') return items;
    const startIdx = (safePage - 1) * pageLimit;
    return items.slice(startIdx, startIdx + pageLimit);
  }, [items, totalItems, pageSize, safePage, pageLimit]);

  const startRecord = totalItems === 0 ? 0 : pageSize === 'ALL' ? 1 : (safePage - 1) * pageLimit + 1;
  const endRecord =
    totalItems === 0
      ? 0
      : pageSize === 'ALL'
      ? totalItems
      : Math.min(safePage * pageLimit, totalItems);

  return {
    paginatedItems,
    totalItems,
    startRecord,
    endRecord,
    currentPage: safePage,
    totalPages,
    pageSize,
    setPageSize,
    setCurrentPage,
  };
}

interface TablePaginationBarProps {
  totalItems: number;
  startRecord: number;
  endRecord: number;
  currentPage: number;
  totalPages: number;
  pageSize: PageSizeOption;
  onPageSizeChange: (size: PageSizeOption) => void;
  onPageChange: (page: number) => void;
  className?: string;
}

export const TablePaginationBar: React.FC<TablePaginationBarProps> = ({
  totalItems,
  startRecord,
  endRecord,
  currentPage,
  totalPages,
  pageSize,
  onPageSizeChange,
  onPageChange,
  className = '',
}) => {
  if (totalItems === 0) return null;

  const pageNumbers: Array<number | 'ellipsis'> = [];
  if (totalPages <= 5) {
    for (let i = 1; i <= totalPages; i++) pageNumbers.push(i);
  } else {
    pageNumbers.push(1);
    if (currentPage > 3) pageNumbers.push('ellipsis');
    const start = Math.max(2, currentPage - 1);
    const end = Math.min(totalPages - 1, currentPage + 1);
    for (let i = start; i <= end; i++) pageNumbers.push(i);
    if (currentPage < totalPages - 2) pageNumbers.push('ellipsis');
    pageNumbers.push(totalPages);
  }

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs text-slate-600 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 rounded-[10px] ${className}`}
    >
      <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
        Showing <strong>{startRecord}</strong>–<strong>{endRecord}</strong> of{' '}
        <strong>{totalItems}</strong> {totalItems === 1 ? 'record' : 'records'}
      </span>

      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
          <span>Rows:</span>
          <select
            aria-label="Rows per page"
            value={pageSize}
            onChange={(e) => onPageSizeChange(e.target.value as PageSizeOption)}
            className="px-2.5 py-1 text-xs font-semibold font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[var(--brand-primary)]/30 focus:border-[var(--brand-primary)]"
          >
            <option value="5">5</option>
            <option value="10">10</option>
            <option value="25">25</option>
            <option value="50">50</option>
            <option value="100">100</option>
            <option value="ALL">All</option>
          </select>
        </label>

        {pageSize !== 'ALL' && totalPages > 1 && (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => onPageChange(currentPage - 1)}
              aria-label="Previous page"
              className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:border-[var(--brand-primary)] hover:text-[var(--brand-primary)]"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            {pageNumbers.map((num, idx) =>
              num === 'ellipsis' ? (
                <span key={`ell-${idx}`} className="px-1.5 text-slate-500 dark:text-slate-400">
                  …
                </span>
              ) : (
                <button
                  key={num}
                  type="button"
                  onClick={() => onPageChange(num)}
                  style={
                    num === currentPage
                      ? {backgroundColor: 'var(--brand-btn)', borderColor: 'var(--brand-btn)'}
                      : undefined
                  }
                  className={`min-w-[28px] h-7 px-2 rounded-lg text-xs font-mono font-semibold border transition ${
                    num === currentPage
                      ? 'text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-[var(--brand-primary)]'
                  }`}
                >
                  {num}
                </button>
              )
            )}

            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => onPageChange(currentPage + 1)}
              aria-label="Next page"
              className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:border-[var(--brand-primary)] hover:text-[var(--brand-primary)]"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
