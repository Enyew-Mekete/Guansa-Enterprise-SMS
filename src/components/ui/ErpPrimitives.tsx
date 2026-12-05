import React, {useCallback, useId, useMemo, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';

export type ErpTone = 'primary' | 'success' | 'warning' | 'danger' | 'neutral';

const TONE_MAP: Record<
  ErpTone,
  {
    iconBg: string;
    iconText: string;
    badgeBg: string;
    badgeText: string;
    badgeBorder: string;
    strokeHex: string;
    prominentBg: string;
    warningTint: string;
    topRuleColor: string;
  }
> = {
  primary: {
    iconBg: 'bg-blue-100/80 dark:bg-blue-950/75 ring-1 ring-blue-200/80 dark:ring-blue-800/70',
    iconText: 'text-[#1D4ED8] dark:text-blue-300',
    badgeBg: 'bg-blue-50 dark:bg-blue-950/50',
    badgeText: 'text-[#2563EB] dark:text-blue-300',
    badgeBorder: 'border-blue-200 dark:border-blue-800',
    strokeHex: '#2563EB',
    prominentBg:
      'bg-gradient-to-br from-blue-50/60 via-white to-white dark:from-blue-950/35 dark:via-slate-900 dark:to-slate-900',
    warningTint: '',
    topRuleColor: '#2563EB',
  },
  success: {
    iconBg:
      'bg-emerald-100/80 dark:bg-emerald-950/75 ring-1 ring-emerald-200/80 dark:ring-emerald-800/70',
    iconText: 'text-[#059669] dark:text-emerald-300',
    badgeBg: 'bg-emerald-50 dark:bg-emerald-950/50',
    badgeText: 'text-emerald-700 dark:text-emerald-300',
    badgeBorder: 'border-emerald-200 dark:border-emerald-800',
    strokeHex: '#10B981',
    prominentBg:
      'bg-gradient-to-br from-emerald-50/60 via-white to-white dark:from-emerald-950/35 dark:via-slate-900 dark:to-slate-900',
    warningTint: '',
    topRuleColor: '#10B981',
  },
  warning: {
    iconBg:
      'bg-amber-100/90 dark:bg-amber-950/80 ring-1 ring-amber-300/80 dark:ring-amber-800/70',
    iconText: 'text-[#D97706] dark:text-amber-300',
    badgeBg: 'bg-amber-50 dark:bg-amber-950/50',
    badgeText: 'text-amber-700 dark:text-amber-300',
    badgeBorder: 'border-amber-200 dark:border-amber-800',
    strokeHex: '#F59E0B',
    prominentBg:
      'bg-gradient-to-br from-amber-50/65 via-white to-white dark:from-amber-950/35 dark:via-slate-900 dark:to-slate-900',
    warningTint:
      'bg-gradient-to-br from-amber-50/45 via-white to-white dark:from-amber-950/25 dark:via-slate-900 dark:to-slate-900 border-amber-300/85 dark:border-amber-800/70',
    topRuleColor: '#F59E0B',
  },
  danger: {
    iconBg: 'bg-red-100/85 dark:bg-red-950/80 ring-1 ring-red-200/80 dark:ring-red-800/70',
    iconText: 'text-[#DC2626] dark:text-red-300',
    badgeBg: 'bg-red-50 dark:bg-red-950/50',
    badgeText: 'text-red-700 dark:text-red-300',
    badgeBorder: 'border-red-200 dark:border-red-800',
    strokeHex: '#EF4444',
    prominentBg:
      'bg-gradient-to-br from-red-50/55 via-white to-white dark:from-red-950/30 dark:via-slate-900 dark:to-slate-900',
    warningTint: '',
    topRuleColor: '#EF4444',
  },
  neutral: {
    iconBg: 'bg-slate-100 dark:bg-slate-800 ring-1 ring-slate-200 dark:ring-slate-700',
    iconText: 'text-[#475569] dark:text-slate-300',
    badgeBg: 'bg-slate-100 dark:bg-slate-800',
    badgeText: 'text-slate-700 dark:text-slate-300',
    badgeBorder: 'border-slate-200 dark:border-slate-700',
    strokeHex: '#64748B',
    prominentBg: 'bg-white dark:bg-slate-900',
    warningTint: '',
    topRuleColor: '#64748B',
  },
};

const MiniSparkline: React.FC<{values: number[]; color: string}> = ({values, color}) => {
  const gradId = useId();
  const points = values.length >= 2 ? values : [values[0] || 0, values[0] || 0];
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const w = 96;
  const h = 28;
  const padY = 3;

  const coords = points.map((val, idx) => {
    const x = (idx / Math.max(1, points.length - 1)) * w;
    const y = h - padY - ((val - min) / span) * (h - padY * 2);
    return {x: Number(x.toFixed(1)), y: Number(y.toFixed(1))};
  });

  const linePath = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
  const areaPath = `${linePath} L ${w} ${h} L 0 ${h} Z`;
  const last = coords[coords.length - 1];

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-20 sm:w-24 h-7 shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last.x} cy={last.y} r="2.5" fill={color} />
    </svg>
  );
};

export const ErpPageHeader: React.FC<{
  title: string;
  subtitle?: string;
  badge?: string;
  actions?: React.ReactNode;
}> = ({title, subtitle, badge, actions}) => (
  <div className="flex flex-wrap items-start justify-between gap-4 pb-1">
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2.5">
        <h1
          style={{color: 'var(--brand-heading)'}}
          className="text-[32px] font-bold tracking-tight leading-tight"
        >
          {title}
        </h1>
        {badge && (
          <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-300">
            {badge}
          </span>
        )}
      </div>
      {subtitle && (
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
          {subtitle}
        </p>
      )}
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2.5 no-print">{actions}</div>
    )}
  </div>
);

export const ErpSectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}> = ({title, subtitle, actions}) => (
  <div className="flex flex-wrap items-center justify-between gap-3">
    <div>
      <h2
        style={{color: 'var(--brand-heading)'}}
        className="text-[20px] font-semibold tracking-tight"
      >
        {title}
      </h2>
      {subtitle && (
        <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
          {subtitle}
        </p>
      )}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

export const ErpKpiCard: React.FC<{
  label: string;
  value: string | number;
  icon: React.ComponentType<{className?: string}>;
  tone?: ErpTone;
  subtitle?: string;
  trendPercent?: number | null;
  trendLabel?: string;
  sparkline?: number[];
  prominent?: boolean;
  active?: boolean;
  onClick?: () => void;
}> = ({
  label,
  value,
  icon: Icon,
  tone = 'primary',
  subtitle,
  trendPercent,
  trendLabel,
  sparkline,
  prominent = false,
  active = false,
  onClick,
}) => {
  const palette = TONE_MAP[tone];
  const hasTrend = trendPercent !== undefined && trendPercent !== null && !Number.isNaN(trendPercent);
  const isPositive = (trendPercent ?? 0) >= 0;

  const content = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className={`text-[11px] font-bold uppercase tracking-wider ${palette.iconText} truncate`}>
            {label}
          </p>
          <p
            className={`${
              prominent ? 'text-[28px] font-extrabold' : 'text-[26px] sm:text-[28px] font-bold'
            } font-mono tabular-nums leading-tight ${palette.iconText} mt-2 truncate`}
          >
            {value}
          </p>
        </div>
        <div
          className={`w-11 h-11 rounded-[10px] flex items-center justify-center shrink-0 ${palette.iconBg} ${palette.iconText}`}
        >
          <Icon className="w-5 h-5" />
        </div>
      </div>

      {(hasTrend || subtitle || (sparkline && sparkline.length >= 2)) && (
        <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex items-end justify-between gap-2">
          <div className="min-w-0 space-y-0.5 text-xs">
            {hasTrend && (
              <div
                className={`inline-flex items-center gap-1 font-semibold font-mono tabular-nums ${
                  isPositive
                    ? 'text-[#10B981] dark:text-emerald-400'
                    : 'text-[#EF4444] dark:text-red-400'
                }`}
              >
                {isPositive ? (
                  <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {isPositive ? '+' : ''}
                  {trendPercent!.toFixed(1)}%
                </span>
                {trendLabel && (
                  <span className="font-sans font-normal text-[11px] text-slate-500 dark:text-slate-400">
                    {trendLabel}
                  </span>
                )}
              </div>
            )}
            {subtitle && (
              <p className="text-[11px] font-medium text-slate-600 dark:text-slate-400 truncate">
                {subtitle}
              </p>
            )}
          </div>
          {sparkline && sparkline.length >= 2 && (
            <MiniSparkline values={sparkline} color={palette.strokeHex} />
          )}
        </div>
      )}
    </>
  );

  const surfaceCls = prominent
    ? palette.prominentBg
    : tone === 'warning'
    ? palette.warningTint
    : 'bg-white dark:bg-slate-900';

  const baseCls = `rounded-[12px] border p-4 text-left transition-all shadow-[0_2px_8px_-2px_rgba(15,23,42,0.06),0_1px_3px_-1px_rgba(15,23,42,0.04)] dark:shadow-lg ${surfaceCls} ${
    active
      ? 'border-[var(--brand-primary)] ring-2 ring-[var(--brand-primary)]/20'
      : tone === 'warning'
      ? ''
      : 'border-[color:var(--brand-card-border,#E2E8F0)] dark:border-[color:var(--brand-card-border-dark,#1E293B)]'
  }`;

  const inlineAccentStyle: React.CSSProperties = {
    ...(prominent || tone === 'warning' ? {} : {backgroundColor: 'var(--brand-card-bg)'}),
    ...(active ? {} : {borderWidth: 'var(--erp-card-border-width, 1px)'}),
    ...(prominent ? {borderTopWidth: '3px', borderTopColor: palette.topRuleColor} : {}),
  };

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        style={inlineAccentStyle}
        className={`${baseCls} w-full hover:border-[var(--brand-primary)] hover:shadow-md hover:-translate-y-0.5 cursor-pointer`}
      >
        {content}
      </button>
    );
  }

  return (
    <div style={inlineAccentStyle} className={baseCls}>
      {content}
    </div>
  );
};

export const ErpStatusBadge: React.FC<{
  label: string;
  tone?: ErpTone;
  icon?: React.ComponentType<{className?: string}>;
}> = ({label, tone = 'neutral', icon: Icon}) => {
  const palette = TONE_MAP[tone];
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${palette.badgeBg} ${palette.badgeText} ${palette.badgeBorder}`}
    >
      {Icon && <Icon className="w-3 h-3 shrink-0" />}
      <span>{label}</span>
    </span>
  );
};

export const ErpEmptyState: React.FC<{
  icon: React.ComponentType<{className?: string}>;
  title: string;
  description?: string;
  action?: React.ReactNode;
}> = ({icon: Icon, title, description, action}) => (
  <div className="py-12 px-6 text-center flex flex-col items-center justify-center">
    <div className="w-11 h-11 rounded-[10px] bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-500 dark:text-slate-400 mb-3">
      <Icon className="w-5 h-5" />
    </div>
    <p className="text-sm font-semibold text-slate-900 dark:text-white">{title}</p>
    {description && (
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
        {description}
      </p>
    )}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export type SortDirection = 'asc' | 'desc';

export interface SortState {
  key: string;
  dir: SortDirection;
}

export function useSortableData<T>(
  items: T[],
  accessors: Record<string, (item: T) => string | number | boolean | null | undefined>,
  defaultSort?: SortState
) {
  const [sort, setSort] = useState<SortState | null>(defaultSort || null);

  const toggleSort = useCallback((key: string) => {
    setSort((prev) => {
      if (!prev || prev.key !== key) return {key, dir: 'asc'};
      if (prev.dir === 'asc') return {key, dir: 'desc'};
      return null;
    });
  }, []);

  const sortedItems = useMemo(() => {
    if (!sort) return items;
    const getter = accessors[sort.key];
    if (!getter) return items;
    const mul = sort.dir === 'asc' ? 1 : -1;
    return [...items].sort((a, b) => {
      const av = getter(a);
      const bv = getter(b);
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1 * mul;
      if (bv === null || bv === undefined) return -1 * mul;
      if (typeof av === 'number' && typeof bv === 'number') {
        return (av - bv) * mul;
      }
      if (typeof av === 'boolean' && typeof bv === 'boolean') {
        return (Number(av) - Number(bv)) * mul;
      }
      return String(av).localeCompare(String(bv), undefined, {
        numeric: true,
        sensitivity: 'base',
      }) * mul;
    });
  }, [items, accessors, sort]);

  return {sortedItems, sort, setSort, toggleSort};
}

export const SortableTh: React.FC<{
  label: string;
  sortKey: string;
  sort: SortState | null;
  onSort: (key: string) => void;
  align?: 'left' | 'right' | 'center';
  className?: string;
}> = ({label, sortKey, sort, onSort, align = 'left', className = ''}) => {
  const isActive = sort?.key === sortKey;
  const alignCls =
    align === 'right'
      ? 'text-right justify-end'
      : align === 'center'
      ? 'text-center justify-center'
      : 'text-left justify-start';

  return (
    <th
      style={{
        color: 'var(--brand-table-header-text)',
        borderColor: 'var(--brand-table-border)',
      }}
      className={`sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider select-none whitespace-nowrap ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`w-full inline-flex items-center gap-1 hover:text-[var(--brand-primary)] transition-colors ${alignCls}`}
      >
        <span>{label}</span>
        {isActive ? (
          sort.dir === 'asc' ? (
            <ArrowUp className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
          ) : (
            <ArrowDown className="w-3.5 h-3.5 text-[var(--brand-primary)] shrink-0" />
          )
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-40 shrink-0" />
        )}
      </button>
    </th>
  );
};
