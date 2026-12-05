import React, {useMemo} from 'react';
import {AlertTriangle, CheckCircle2, ChefHat, Play} from 'lucide-react';
import {Modal} from '../ui/Modal.tsx';
import {ErpStatusBadge} from '../ui/ErpPrimitives.tsx';
import {HorizontalBreakdownChart} from '../charts/ThemeCharts.tsx';
import type {Product, Recipe, SalesAllocation} from '../../types/index.ts';

interface Props {
  recipe: Recipe | null;
  onClose: () => void;
  products: Product[];
  allocations: SalesAllocation[];
  branchFilter: string;
  hasAllBranches: boolean;
  allowedBranchIds: Set<string>;
  currency: string;
  onPrepare?: (recipe: Recipe) => void;
}

export const RecipeBreakdownModal: React.FC<Props> = ({
  recipe,
  onClose,
  products,
  allocations,
  branchFilter,
  hasAllBranches,
  allowedBranchIds,
  currency,
  onPrepare,
}) => {
  const analysis = useMemo(() => {
    if (!recipe) return null;
    let totalBatchCost = 0;
    const rows = recipe.ingredients.map((ing) => {
      const prod = products.find((p) => p.id === ing.ingredientId);
      const unitCost = Number(prod?.costPrice || 0);
      const lineCost = Number((ing.quantity * unitCost).toFixed(2));
      totalBatchCost += lineCost;

      const scopedStore = prod
        ? branchFilter !== 'ALL'
          ? Number(prod.branchStocks?.[branchFilter] ?? 0)
          : hasAllBranches
          ? Number(prod.currentQty || 0)
          : Array.from(allowedBranchIds).reduce(
              (sum, bId) => sum + Number(prod.branchStocks?.[bId] ?? 0),
              0
            )
        : 0;

      const scopedAlloc = allocations
        .filter(
          (a) =>
            a.status === 'ACTIVE' &&
            a.productId === ing.ingredientId &&
            (branchFilter !== 'ALL'
              ? a.branchId === branchFilter
              : hasAllBranches || allowedBranchIds.has(a.branchId))
        )
        .reduce((sum, a) => sum + Number(a.remainingQty || 0), 0);

      const readyForBatch = scopedAlloc >= ing.quantity;

      return {
        ingredientId: ing.ingredientId,
        name: prod?.name || ing.ingredientId,
        sku: prod?.sku || '—',
        unit: ing.unit || prod?.unit || 'Unit',
        quantity: ing.quantity,
        unitCost,
        lineCost,
        scopedStore: Number(scopedStore.toFixed(3)),
        scopedAlloc: Number(scopedAlloc.toFixed(3)),
        readyForBatch,
      };
    });

    totalBatchCost = Number(totalBatchCost.toFixed(2));
    const unitCost =
      recipe.outputYieldQty > 0
        ? Number((totalBatchCost / recipe.outputYieldQty).toFixed(2))
        : 0;
    const finished = products.find((p) => p.id === recipe.finishedProductId);
    const sellingPrice =
      recipe.sellingPrice ?? finished?.sellingPrice ?? unitCost;
    const unitProfit = Number((sellingPrice - unitCost).toFixed(2));
    const marginPct =
      sellingPrice > 0 ? Number(((unitProfit / sellingPrice) * 100).toFixed(1)) : 0;

    const chartItems = rows
      .map((r) => ({
        label: r.name,
        value: r.lineCost,
        meta:
          totalBatchCost > 0
            ? `${Math.round((r.lineCost / totalBatchCost) * 100)}% of batch`
            : '0%',
      }))
      .sort((a, b) => b.value - a.value);

    return {
      rows,
      totalBatchCost,
      unitCost,
      sellingPrice,
      unitProfit,
      marginPct,
      finished,
      chartItems,
      allReady: rows.every((r) => r.readyForBatch),
    };
  }, [recipe, products, allocations, branchFilter, hasAllBranches, allowedBranchIds]);

  return (
    <Modal
      open={Boolean(recipe)}
      onClose={onClose}
      title={recipe ? `Recipe Cost Breakdown & Ingredient Analysis — ${recipe.name}` : ''}
      subtitle={
        recipe
          ? `Yield: ${recipe.outputYieldQty} ${recipe.outputUnit} per batch · Finished SKU: ${analysis?.finished?.sku || '—'}`
          : undefined
      }
      size="lg"
    >
      {recipe && analysis && (
        <div className="space-y-4">
          {/* Financial & Margin Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Batch Cost
              </p>
              <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {analysis.totalBatchCost.toLocaleString()} {currency}
              </p>
            </div>
            <div className="rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Unit Cost / {recipe.outputUnit}
              </p>
              <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                {analysis.unitCost.toFixed(2)} {currency}
              </p>
            </div>
            <div className="rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Selling Price
              </p>
              <p className="text-lg font-bold font-mono tabular-nums text-[#2563EB] dark:text-blue-400 mt-0.5">
                {analysis.sellingPrice.toFixed(2)} {currency}
              </p>
            </div>
            <div className="rounded-[10px] border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Profit Margin
              </p>
              <p
                className={`text-lg font-bold font-mono tabular-nums mt-0.5 ${
                  analysis.unitProfit >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]'
                }`}
              >
                {analysis.marginPct}% ({analysis.unitProfit >= 0 ? '+' : ''}
                {analysis.unitProfit.toFixed(2)})
              </p>
            </div>
          </div>

          <HorizontalBreakdownChart
            title="Ingredient Cost Contribution"
            subtitle={`Share of batch production cost (${analysis.totalBatchCost.toLocaleString()} ${currency} total)`}
            items={analysis.chartItems}
            valueSuffix={` ${currency}`}
            barColor="#2563EB"
          />

          <div className="erp-card overflow-hidden">
            <div className="erp-table-wrap">
              <table className="erp-table">
                <thead>
                  <tr>
                    <th>Ingredient</th>
                    <th className="text-right">Per Batch</th>
                    <th className="text-right">Unit Cost</th>
                    <th className="text-right">Batch Cost</th>
                    <th className="text-right">Allocated Rem.</th>
                    <th className="text-right">Warehouse Store</th>
                    <th>Batch Status</th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.rows.map((r) => (
                    <tr key={r.ingredientId}>
                      <td>
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {r.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {r.sku}
                        </div>
                      </td>
                      <td className="text-right font-mono tabular-nums">
                        {r.quantity} {r.unit}
                      </td>
                      <td className="text-right font-mono tabular-nums">
                        {r.unitCost.toLocaleString()} {currency}
                      </td>
                      <td className="text-right font-mono tabular-nums font-semibold">
                        {r.lineCost.toLocaleString()} {currency}
                      </td>
                      <td className="text-right font-mono tabular-nums">
                        {r.scopedAlloc} {r.unit}
                      </td>
                      <td className="text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {r.scopedStore} {r.unit}
                      </td>
                      <td>
                        {r.readyForBatch ? (
                          <ErpStatusBadge label="Sufficient" tone="success" icon={CheckCircle2} />
                        ) : (
                          <ErpStatusBadge label="Short / Override" tone="warning" icon={AlertTriangle} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <ChefHat className="w-4 h-4 text-[#2563EB]" />
              <span>
                {analysis.allReady
                  ? 'All ingredients have sufficient active allocation for standard preparation.'
                  : 'One or more ingredients are short in active allocation; use Manual Override if authorized.'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold rounded-[10px] border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Close
              </button>
              {onPrepare && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onPrepare(recipe);
                  }}
                  style={{backgroundColor: 'var(--brand-btn)'}}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[10px] text-white hover:opacity-95"
                >
                  <Play className="w-3.5 h-3.5" />
                  Prepare Batch
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};
