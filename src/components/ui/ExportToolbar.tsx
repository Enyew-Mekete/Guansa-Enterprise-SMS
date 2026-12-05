import React, {useEffect, useRef, useState} from 'react';
import {
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  Table2,
} from 'lucide-react';
import {
  type ExportColumn,
  exportToCSV,
  exportToExcel,
  exportToPDF,
  triggerPrint,
} from '../../lib/exportUtils.ts';
import {useAuth} from '../../context/AuthContext.tsx';

interface ExportToolbarProps {
  filename: string;
  title: string;
  subtitle?: string;
  columns: ExportColumn[];
  rows: Array<Record<string, unknown>>;
  label?: string;
}

export const ExportToolbar: React.FC<ExportToolbarProps> = ({
  filename,
  title,
  subtitle,
  columns,
  rows,
  label = 'Export',
}) => {
  const {data} = useAuth();
  const companyName = data?.config?.company?.name || "Guansa Ma'ed";
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block no-print">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-[10px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:border-[var(--brand-primary)] hover:bg-slate-50 dark:hover:bg-slate-800 shadow-2xs whitespace-nowrap"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Download className="w-3.5 h-3.5" style={{color: 'var(--brand-primary)'}} />
        <span>{label}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-500 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-1.5 w-44 rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl z-40 p-1.5 space-y-0.5"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              exportToPDF({filename, title, subtitle, companyName, columns, rows});
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
          >
            <FileText className="w-4 h-4 text-[#EF4444] shrink-0" />
            <span>As PDF</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              exportToExcel(filename, title, columns, rows);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#10B981] shrink-0" />
            <span>As Excel</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              exportToCSV(filename, columns, rows);
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
          >
            <Table2 className="w-4 h-4 text-[#2563EB] shrink-0" />
            <span>As CSV</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              triggerPrint();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
          >
            <Printer className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" />
            <span>Print</span>
          </button>
        </div>
      )}
    </div>
  );
};
