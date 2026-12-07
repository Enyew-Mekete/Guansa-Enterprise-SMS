import React, {useState} from 'react';
import {Link} from 'react-router-dom';
import {
  ChefHat,
  Mail,
  Palette,
  Receipt,
  RotateCcw,
  Save,
  ScrollText,
  ShoppingBag,
} from 'lucide-react';
import {useTheme} from '../../context/ThemeContext.tsx';
import {useToast} from '../../context/ToastContext.tsx';
import {api, getErrorMessage} from '../../lib/api.ts';
import type {SystemConfig} from '../../types/index.ts';
import {ErpSectionHeader} from '../ui/ErpPrimitives.tsx';

export const BRAND_PRESETS = [
  '#2563EB',
  '#0EA5E9',
  '#10B981',
  '#6366F1',
  '#D97706',
  '#E11D48',
];

interface ModuleTabProps {
  form: SystemConfig;
  setForm: React.Dispatch<React.SetStateAction<SystemConfig | null>>;
  canEdit: boolean;
  canExport?: boolean;
  saving: boolean;
  onSaveConfig: () => Promise<void>;
  onRefreshData: () => Promise<void>;
}

const inputCls =
  'w-full px-3 py-2 text-sm rounded-[10px] border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white disabled:opacity-70';
const cardCls = 'erp-card p-6';

/* -------------------------------------------------------------------------- */
/* 1. GENERAL SETTINGS (THEME & BRAND STUDIO)                                 */
/* -------------------------------------------------------------------------- */
export const GeneralThemeTab: React.FC<{canEdit: boolean; saving: boolean; onSaveConfig: () => Promise<void>}> = ({
  canEdit,
  saving,
  onSaveConfig,
}) => {
  const {theme, setMode, updateThemeColors, resetTheme} = useTheme();

  return (
    <div className={`${cardCls} space-y-6`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-[#2563EB] dark:text-blue-400 flex items-center justify-center shrink-0">
            <Palette className="w-4 h-4" />
          </div>
          <div>
            <h2
              style={{color: 'var(--brand-heading)'}}
              className="text-[20px] font-semibold"
            >
              Enterprise Theme &amp; Color Studio
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Default brand accent: <span className="font-mono font-semibold">#2563EB</span>. Changes apply live across Navigation, KPIs, Charts, Buttons, and Modals.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={resetTheme}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Default (#2563EB)
          </button>
          {canEdit && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void onSaveConfig()}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[10px] text-white hover:opacity-95 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" /> Save Theme
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Interface Mode
          </label>
          <div className="flex gap-1.5 p-1 rounded-[10px] border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setMode('light')}
              style={
                theme.mode === 'light'
                  ? {backgroundColor: 'var(--brand-primary)', color: '#ffffff'}
                  : undefined
              }
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg ${
                theme.mode === 'light' ? '' : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              Light Mode
            </button>
            <button
              type="button"
              onClick={() => setMode('dark')}
              style={
                theme.mode === 'dark'
                  ? {backgroundColor: 'var(--brand-primary)', color: '#ffffff'}
                  : undefined
              }
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg ${
                theme.mode === 'dark' ? '' : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              Dark Mode
            </button>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Primary Brand Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={theme.primaryColor}
              onChange={(e) => updateThemeColors({primaryColor: e.target.value})}
              className="w-10 h-9 rounded-lg cursor-pointer border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={theme.primaryColor}
              onChange={(e) => updateThemeColors({primaryColor: e.target.value})}
              className={`${inputCls} font-mono text-xs`}
            />
          </div>
          <div className="flex gap-1.5 mt-2">
            {BRAND_PRESETS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => updateThemeColors({primaryColor: hex, buttonColor: hex})}
                className="w-6 h-6 rounded-md border border-black/15 transition-transform hover:scale-105"
                style={{backgroundColor: hex}}
                title={hex}
              />
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Action Button Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={theme.buttonColor || theme.primaryColor}
              onChange={(e) => updateThemeColors({buttonColor: e.target.value})}
              className="w-10 h-9 rounded-lg cursor-pointer border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={theme.buttonColor}
              placeholder="Inherit Primary"
              onChange={(e) => updateThemeColors({buttonColor: e.target.value})}
              className={`${inputCls} font-mono text-xs`}
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Sidebar Background Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={
                theme.sidebarBgColor ||
                (theme.mode === 'dark' ? '#0f172a' : '#ffffff')
              }
              onChange={(e) => updateThemeColors({sidebarBgColor: e.target.value})}
              className="w-10 h-9 rounded-lg cursor-pointer border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={theme.sidebarBgColor}
              placeholder="Default Sidebar BG"
              onChange={(e) => updateThemeColors({sidebarBgColor: e.target.value})}
              className={`${inputCls} font-mono text-xs`}
            />
            {theme.sidebarBgColor && (
              <button
                type="button"
                onClick={() => updateThemeColors({sidebarBgColor: ''})}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Sidebar Text Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={
                theme.sidebarTextColor ||
                (theme.mode === 'dark' ? '#ffffff' : '#0f172a')
              }
              onChange={(e) => updateThemeColors({sidebarTextColor: e.target.value})}
              className="w-10 h-9 rounded-lg cursor-pointer border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={theme.sidebarTextColor}
              placeholder="Default Sidebar Text"
              onChange={(e) => updateThemeColors({sidebarTextColor: e.target.value})}
              className={`${inputCls} font-mono text-xs`}
            />
            {theme.sidebarTextColor && (
              <button
                type="button"
                onClick={() => updateThemeColors({sidebarTextColor: ''})}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Page Title &amp; Breadcrumb Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={theme.headingColor || theme.primaryColor || '#2563EB'}
              onChange={(e) => updateThemeColors({headingColor: e.target.value})}
              className="w-10 h-9 rounded-lg cursor-pointer border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={theme.headingColor}
              placeholder="Inherit Primary (#2563EB)"
              onChange={(e) => updateThemeColors({headingColor: e.target.value})}
              className={`${inputCls} font-mono text-xs`}
            />
            {theme.headingColor && (
              <button
                type="button"
                onClick={() => updateThemeColors({headingColor: ''})}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Clear
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Applies to all module headings &amp; topbar breadcrumb across the ERP.
          </p>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Card Border Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={
                theme.cardBorderColor ||
                (theme.mode === 'dark' ? '#1E293B' : '#CBD5E1')
              }
              onChange={(e) => updateThemeColors({cardBorderColor: e.target.value})}
              className="w-10 h-9 rounded-lg cursor-pointer border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={theme.cardBorderColor}
              placeholder="Default Border (#E2E8F0)"
              onChange={(e) => updateThemeColors({cardBorderColor: e.target.value})}
              className={`${inputCls} font-mono text-xs`}
            />
            {theme.cardBorderColor && (
              <button
                type="button"
                onClick={() => updateThemeColors({cardBorderColor: ''})}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Clear
              </button>
            )}
          </div>
          <div className="flex gap-1.5 mt-2">
            {['#E2E8F0', '#CBD5E1', '#93C5FD', '#2563EB', '#10B981', '#F59E0B'].map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => updateThemeColors({cardBorderColor: hex})}
                className="w-6 h-6 rounded-md border border-black/15 transition-transform hover:scale-105"
                style={{backgroundColor: hex}}
                title={`Card border ${hex}`}
              />
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Card Display Method
          </label>
          <select
            value={theme.cardBorderDisplay || 'hairline'}
            onChange={(e) =>
              updateThemeColors({
                cardBorderDisplay: e.target.value as 'hairline' | 'accent' | 'elevated',
              })
            }
            className={inputCls}
          >
            <option value="hairline">Subtle Hairline Border (1px Enterprise)</option>
            <option value="accent">Accent Border Display (1.5px Framed)</option>
            <option value="elevated">Soft Elevated Card Surface</option>
          </select>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Controls border framing weight across KPI, Settings, and analytics cards.
          </p>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Card Background Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={
                theme.cardBgColor ||
                (theme.mode === 'dark' ? '#0F172A' : '#FFFFFF')
              }
              onChange={(e) => updateThemeColors({cardBgColor: e.target.value})}
              className="w-10 h-9 rounded-lg cursor-pointer border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={theme.cardBgColor}
              placeholder="Default Surface (#FFFFFF)"
              onChange={(e) => updateThemeColors({cardBgColor: e.target.value})}
              className={`${inputCls} font-mono text-xs`}
            />
            {theme.cardBgColor && (
              <button
                type="button"
                onClick={() => updateThemeColors({cardBgColor: ''})}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Table Border Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={
                theme.tableBorderColor ||
                (theme.mode === 'dark' ? '#334155' : '#E2E8F0')
              }
              onChange={(e) => updateThemeColors({tableBorderColor: e.target.value})}
              className="w-10 h-9 rounded-lg cursor-pointer border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={theme.tableBorderColor}
              placeholder="Default Table Border"
              onChange={(e) => updateThemeColors({tableBorderColor: e.target.value})}
              className={`${inputCls} font-mono text-xs`}
            />
            {theme.tableBorderColor && (
              <button
                type="button"
                onClick={() => updateThemeColors({tableBorderColor: ''})}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Table Header Text Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={
                theme.tableHeaderTextColor ||
                (theme.mode === 'dark' ? '#CBD5E1' : '#475569')
              }
              onChange={(e) => updateThemeColors({tableHeaderTextColor: e.target.value})}
              className="w-10 h-9 rounded-lg cursor-pointer border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={theme.tableHeaderTextColor}
              placeholder="Default Slate (#475569)"
              onChange={(e) => updateThemeColors({tableHeaderTextColor: e.target.value})}
              className={`${inputCls} font-mono text-xs`}
            />
            {theme.tableHeaderTextColor && (
              <button
                type="button"
                onClick={() => updateThemeColors({tableHeaderTextColor: ''})}
                className="px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
            Workspace Background / Body Text
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={theme.backgroundColor}
              placeholder="BG hex (optional)"
              onChange={(e) => updateThemeColors({backgroundColor: e.target.value})}
              className={`${inputCls} w-1/2 font-mono text-xs`}
            />
            <input
              type="text"
              value={theme.textColor}
              placeholder="Text hex"
              onChange={(e) => updateThemeColors({textColor: e.target.value})}
              className={`${inputCls} w-1/2 font-mono text-xs`}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. SALES SETTINGS TAB                                                      */
/* -------------------------------------------------------------------------- */
export const SalesSettingsTab: React.FC<ModuleTabProps> = ({
  form,
  setForm,
  canEdit,
  saving,
  onSaveConfig,
}) => {
  const sales = form.sales ?? {
    defaultVatRate: 15,
    allowPosDiscount: true,
    maxDiscountPercent: 25,
    allowReturns: true,
    requireReturnReason: true,
    autoPrintReceipt: false,
  };

  const patchSales = (patch: Partial<NonNullable<SystemConfig['sales']>>) => {
    setForm((prev) =>
      prev
        ? {
            ...prev,
            sales: {
              defaultVatRate: sales.defaultVatRate,
              allowPosDiscount: sales.allowPosDiscount,
              maxDiscountPercent: sales.maxDiscountPercent,
              allowReturns: sales.allowReturns,
              requireReturnReason: sales.requireReturnReason,
              autoPrintReceipt: sales.autoPrintReceipt,
              ...patch,
            },
          }
        : prev
    );
  };

  return (
    <div className={`${cardCls} space-y-5`}>
      <ErpSectionHeader
        title="Sales & POS Billing Rules"
        subtitle="Configure default VAT calculation, POS discount caps, Bar/Product return controls, and receipt printing."
        actions={
          canEdit ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void onSaveConfig()}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[10px] text-white hover:opacity-95 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" /> Save Sales Settings
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Default VAT Rate (%)
          </label>
          <input
            type="number"
            min="0"
            max="50"
            step="0.5"
            disabled={!canEdit}
            value={sales.defaultVatRate}
            onChange={(e) => patchSales({defaultVatRate: Math.max(0, Number(e.target.value))})}
            className={`${inputCls} font-mono`}
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Applied automatically on POS checkout line totals (Ethiopia standard: 15%).
          </p>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Maximum POS Discount Cap (%)
          </label>
          <input
            type="number"
            min="0"
            max="100"
            disabled={!canEdit || !sales.allowPosDiscount}
            value={sales.maxDiscountPercent}
            onChange={(e) =>
              patchSales({maxDiscountPercent: Math.max(0, Math.min(100, Number(e.target.value)))})
            }
            className={`${inputCls} font-mono`}
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Upper limit for percentage discounts applied by POS cashiers.
          </p>
        </div>

        <div className="flex items-center p-3.5 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          <div className="flex items-center gap-3">
            <Receipt className="w-5 h-5 text-[#2563EB] shrink-0" />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                POS Policy Summary
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                VAT {sales.defaultVatRate}% · Max Discount {sales.allowPosDiscount ? `${sales.maxDiscountPercent}%` : 'Disabled'} · Returns {sales.allowReturns ? 'Enabled' : 'Disabled'}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        {[
          {
            key: 'allowPosDiscount' as const,
            title: 'Allow POS Discounts',
            desc: 'Permit Fixed & Percentage discounts during POS billing.',
          },
          {
            key: 'allowReturns' as const,
            title: 'Allow Bar / Product Returns',
            desc: 'Enable return workflows for direct-sale bar & finished items.',
          },
          {
            key: 'requireReturnReason' as const,
            title: 'Require Return Reason',
            desc: 'Enforce mandatory audit note when processing returned goods.',
          },
          {
            key: 'autoPrintReceipt' as const,
            title: 'Auto-Open Print Receipt',
            desc: 'Prompt print receipt dialog immediately after POS checkout.',
          },
        ].map((item) => (
          <label
            key={item.key}
            className="flex items-start gap-2.5 p-3.5 rounded-[10px] border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
          >
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={Boolean(sales[item.key])}
              onChange={(e) => patchSales({[item.key]: e.target.checked})}
              className="mt-0.5 rounded border-slate-300"
            />
            <div>
              <p className="font-semibold text-slate-900 dark:text-white">{item.title}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.desc}</p>
            </div>
          </label>
        ))}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. PURCHASE SETTINGS TAB                                                   */
/* -------------------------------------------------------------------------- */
export const PurchaseSettingsTab: React.FC<ModuleTabProps> = ({
  form,
  setForm,
  canEdit,
  saving,
  onSaveConfig,
}) => {
  const purchases = form.purchases ?? {
    requireApprovalForGrn: true,
    defaultLeadTimeDays: 3,
    autoSyncRecipeCostOnGrn: true,
    allowPartialPrApproval: true,
  };

  const patchPurchases = (patch: Partial<NonNullable<SystemConfig['purchases']>>) => {
    setForm((prev) =>
      prev
        ? {
            ...prev,
            purchases: {
              requireApprovalForGrn: purchases.requireApprovalForGrn,
              defaultLeadTimeDays: purchases.defaultLeadTimeDays,
              autoSyncRecipeCostOnGrn: purchases.autoSyncRecipeCostOnGrn,
              allowPartialPrApproval: purchases.allowPartialPrApproval,
              ...patch,
            },
          }
        : prev
    );
  };

  return (
    <div className={`${cardCls} space-y-5`}>
      <ErpSectionHeader
        title="Procurement, PRO/RFQ & GRN Governance"
        subtitle="Configure purchase request item acceptance rules, GRN receiving verification, and recipe cost synchronization."
        actions={
          canEdit ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void onSaveConfig()}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[10px] text-white hover:opacity-95 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" /> Save Purchase Settings
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Default Supplier Lead Time (Days)
          </label>
          <input
            type="number"
            min="0"
            max="90"
            disabled={!canEdit}
            value={purchases.defaultLeadTimeDays}
            onChange={(e) =>
              patchPurchases({defaultLeadTimeDays: Math.max(0, Number(e.target.value))})
            }
            className={`${inputCls} font-mono`}
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Used to estimate expected delivery dates on RFQ / Purchase Requests.
          </p>
        </div>

        <div className="sm:col-span-2 flex items-center p-3.5 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          <div className="flex items-center gap-3">
            <ShoppingBag className="w-5 h-5 text-[#10B981] shrink-0" />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                Two-Stage Procurement Verification
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                PRO/RFQ codes increment sequentially (RFQ00001+) and route through Purchase Officer acceptance before Store GRN receipt.
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        {[
          {
            key: 'requireApprovalForGrn' as const,
            title: 'Require Receive Queue Verification',
            desc: 'Hold received GRN batches in Pending status until verified by Store Controller.',
          },
          {
            key: 'autoSyncRecipeCostOnGrn' as const,
            title: 'Auto-Sync Recipe Cost on GRN',
            desc: 'Recalculate weighted average cost and recipe unit economics after GRN receipt.',
          },
          {
            key: 'allowPartialPrApproval' as const,
            title: 'Allow Selective Item PR Acceptance',
            desc: 'Let Purchase Officers accept selected items or adjusted quantities per RFQ.',
          },
        ].map((item) => (
          <label
            key={item.key}
            className="flex items-start gap-2.5 p-3.5 rounded-[10px] border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
          >
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={Boolean(purchases[item.key])}
              onChange={(e) => patchPurchases({[item.key]: e.target.checked})}
              className="mt-0.5 rounded border-slate-300"
            />
            <div>
              <p className="font-semibold text-slate-900 dark:text-white">{item.title}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.desc}</p>
            </div>
          </label>
        ))}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. RECIPE SETTINGS TAB                                                     */
/* -------------------------------------------------------------------------- */
export const RecipeSettingsTab: React.FC<ModuleTabProps> = ({
  form,
  setForm,
  canEdit,
  saving,
  onSaveConfig,
}) => {
  const recipes = form.recipes ?? {
    defaultMarkupPercent: 30,
    autoSuggestSellingPrice: true,
    allowManualOverrideAlert: true,
    defaultYieldUnit: 'Portion',
  };

  const patchRecipes = (patch: Partial<NonNullable<SystemConfig['recipes']>>) => {
    setForm((prev) =>
      prev
        ? {
            ...prev,
            recipes: {
              defaultMarkupPercent: recipes.defaultMarkupPercent,
              autoSuggestSellingPrice: recipes.autoSuggestSellingPrice,
              allowManualOverrideAlert: recipes.allowManualOverrideAlert,
              defaultYieldUnit: recipes.defaultYieldUnit,
              ...patch,
            },
          }
        : prev
    );
  };

  return (
    <div className={`${cardCls} space-y-5`}>
      <ErpSectionHeader
        title="Recipe Costing & Kitchen Production Rules"
        subtitle="Configure default selling price markup calculation, yield units, and Manual Override warnings."
        actions={
          canEdit ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void onSaveConfig()}
              style={{backgroundColor: 'var(--brand-btn)'}}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[10px] text-white hover:opacity-95 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" /> Save Recipe Settings
            </button>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Default Cost Markup (%)
          </label>
          <input
            type="number"
            min="0"
            max="500"
            disabled={!canEdit}
            value={recipes.defaultMarkupPercent}
            onChange={(e) =>
              patchRecipes({defaultMarkupPercent: Math.max(0, Number(e.target.value))})
            }
            className={`${inputCls} font-mono`}
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Default margin added on top of raw material cost (e.g. 10 ETB + 30% = 13 ETB).
          </p>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Default Recipe Yield Unit
          </label>
          <input
            type="text"
            disabled={!canEdit}
            value={recipes.defaultYieldUnit}
            onChange={(e) => patchRecipes({defaultYieldUnit: e.target.value})}
            placeholder="Portion"
            className={inputCls}
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Pre-selected unit when creating a new Kitchen Recipe / BOM.
          </p>
        </div>

        <div className="flex items-center p-3.5 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
          <div className="flex items-center gap-3">
            <ChefHat className="w-5 h-5 text-[#2563EB] shrink-0" />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                BOM Pricing Preview
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                100 {form.company.currency} raw cost →{' '}
                {(100 * (1 + recipes.defaultMarkupPercent / 100)).toFixed(2)} {form.company.currency} suggested price
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        {[
          {
            key: 'autoSuggestSellingPrice' as const,
            title: 'Auto-Suggest Selling Price from Raw Material Cost',
            desc: 'Calculate total ingredient BOM cost and pre-fill selling price using the default markup %.',
          },
          {
            key: 'allowManualOverrideAlert' as const,
            title: 'Log & Notify Manual Override Production',
            desc: 'Display explicit warning and write to Manual Override History when producing from empty raw materials.',
          },
        ].map((item) => (
          <label
            key={item.key}
            className="flex items-start gap-2.5 p-3.5 rounded-[10px] border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
          >
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={Boolean(recipes[item.key])}
              onChange={(e) => patchRecipes({[item.key]: e.target.checked})}
              className="mt-0.5 rounded border-slate-300"
            />
            <div>
              <p className="font-semibold text-slate-900 dark:text-white">{item.title}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.desc}</p>
            </div>
          </label>
        ))}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 5. AUDIT SETTINGS TAB                                                      */
/* -------------------------------------------------------------------------- */
export const AuditSettingsTab: React.FC<ModuleTabProps> = ({
  form,
  setForm,
  canEdit,
  saving,
  onSaveConfig,
}) => {
  const {toast} = useToast();
  const [testingSmtp, setTestingSmtp] = useState(false);

  const handleTestSmtp = async () => {
    setTestingSmtp(true);
    try {
      const res = await api.post<{success: boolean; message: string}>(
        '/settings/test-smtp',
        {smtp: form.smtp}
      );
      toast('SMTP Verified', res.data.message || 'SMTP connection succeeded.', 'success');
    } catch (err) {
      toast('SMTP Test Failed', getErrorMessage(err), 'error');
    } finally {
      setTestingSmtp(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
      <div className={`${cardCls} space-y-4`}>
        <ErpSectionHeader
          title="Audit Retention & Compliance Policy"
          subtitle="Control log retention horizons and compliance export rules."
          actions={
            canEdit ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void onSaveConfig()}
                style={{backgroundColor: 'var(--brand-btn)'}}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] text-white hover:opacity-95 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" /> Save Audit Policy
              </button>
            ) : undefined
          }
        />

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Audit Log Retention Window (Days)
          </label>
          <input
            type="number"
            min="30"
            max="3650"
            disabled={!canEdit}
            value={form.security.auditRetentionDays}
            onChange={(e) =>
              setForm({
                ...form,
                security: {
                  ...form.security,
                  auditRetentionDays: Math.max(30, Number(e.target.value)),
                },
              })
            }
            className={`${inputCls} max-w-[220px] font-mono`}
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Default compliance window: 365 days. Pruning older logs is executed manually from the Audit Trail module.
          </p>
        </div>

        <div className="p-4 rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <ScrollText className="w-5 h-5 text-[#2563EB] shrink-0" />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                Immutable Enterprise Activity Log
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Tracks all login, create, update, delete, PR acceptance, and settings events.
              </p>
            </div>
          </div>
          <Link
            to="/audit-logs"
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/30 shrink-0"
          >
            Open Audit Trail
          </Link>
        </div>
      </div>

      <div className={`${cardCls} space-y-4`}>
        <ErpSectionHeader
          title="SMTP Audit & Alert Mail Verification"
          subtitle="Verify outbound SMTP configuration used for OTP delivery and compliance email alerts."
          actions={
            canEdit ? (
              <button
                type="button"
                disabled={testingSmtp}
                onClick={() => void handleTestSmtp()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[10px] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Mail className="w-3.5 h-3.5" />
                {testingSmtp ? 'Verifying...' : 'Test SMTP'}
              </button>
            ) : undefined
          }
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              SMTP Host
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={form.smtp.host}
              onChange={(e) => setForm({...form, smtp: {...form.smtp, host: e.target.value}})}
              className={`${inputCls} font-mono`}
              placeholder="smtp.gmail.com"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              SMTP Port
            </label>
            <input
              type="number"
              disabled={!canEdit}
              value={form.smtp.port}
              onChange={(e) => setForm({...form, smtp: {...form.smtp, port: Number(e.target.value)}})}
              className={`${inputCls} font-mono`}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              SMTP Username
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={form.smtp.user}
              onChange={(e) => setForm({...form, smtp: {...form.smtp, user: e.target.value}})}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Sender / From Address
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={form.smtp.from}
              onChange={(e) => setForm({...form, smtp: {...form.smtp, from: e.target.value}})}
              className={inputCls}
            />
          </div>
        </div>
      </div>
    </div>
  );
};


