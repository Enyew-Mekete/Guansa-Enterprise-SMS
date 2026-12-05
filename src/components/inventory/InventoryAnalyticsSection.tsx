import React, {useMemo} from 'react';
import type {Product, StockMovement} from '../../types/index.ts';
import {ErpSectionHeader} from '../ui/ErpPrimitives.tsx';
import {
  AreaLineChart,
  HorizontalBreakdownChart,
  TrendBarChart,
} from '../charts/ThemeCharts.tsx';

export const InventoryAnalyticsSection: React.FC<{
  movements: StockMovement[];
  rawMaterials: Product[];
  rawMaterialById: Map<string, Product>;
  matchesBranchScope: (branchId: string) => boolean;
  getScopedProductQty: (product: Product) => number;
  totalCostVal: number;
  currency: string;
}> = ({
  movements,
  rawMaterials,
  rawMaterialById,
  matchesBranchScope,
  getScopedProductQty,
  totalCostVal,
  currency,
}) => {
  const analyticsData = useMemo(() => {
    const scopedMovs = movements.filter(
      (m) => matchesBranchScope(m.branchId) && rawMaterialById.has(m.productId)
    );
    const consumedCounts = new Map<string, number>();
    for (const m of scopedMovs) {
      if (m.quantity < 0 && m.type !== 'TRANSFER_OUT') {
        consumedCounts.set(
          m.productId,
          Number(((consumedCounts.get(m.productId) || 0) + Math.abs(m.quantity)).toFixed(2))
        );
      }
    }

    const days: Array<{
      key: string;
      label: string;
      stockIn: number;
      stockOut: number;
      consumed: number;
      netValDelta: number;
    }> = [];
    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(Date.now() - i * 86400000);
      days.push({
        key: d.toISOString().slice(0, 10),
        label: d.toLocaleDateString(undefined, {month: 'short', day: 'numeric'}),
        stockIn: 0,
        stockOut: 0,
        consumed: 0,
        netValDelta: 0,
      });
    }
    const dayMap = new Map(days.map((d) => [d.key, d]));
    for (const m of scopedMovs) {
      const k = m.createdAt.slice(0, 10);
      const bucket = dayMap.get(k);
      if (!bucket) continue;
      const prod = rawMaterialById.get(m.productId);
      const cost = prod?.costPrice || 0;
      if (m.quantity >= 0) {
        bucket.stockIn += m.quantity;
      } else {
        bucket.stockOut += Math.abs(m.quantity);
        if (m.type !== 'TRANSFER_OUT') {
          bucket.consumed += Math.abs(m.quantity);
        }
      }
      bucket.netValDelta += m.quantity * cost;
    }

    const stockInOutSeries = days.map((d) => ({
      label: d.label,
      primary: Number(d.stockIn.toFixed(1)),
      secondary: Number(d.stockOut.toFixed(1)),
    }));

    const consumptionSeries = days.map((d) => ({
      label: d.label,
      primary: Number(d.consumed.toFixed(1)),
    }));

    let runningVal = totalCostVal;
    const reversedValues: number[] = [];
    for (let i = days.length - 1; i >= 0; i -= 1) {
      reversedValues.unshift(Math.max(0, Math.round(runningVal)));
      runningVal -= days[i].netValDelta;
    }
    const valueTrendSeries = days.map((d, idx) => ({
      label: d.label,
      primary: reversedValues[idx] || 0,
    }));

    const fastItems = [...rawMaterials]
      .filter((p) => (consumedCounts.get(p.id) || 0) > 0)
      .sort((a, b) => (consumedCounts.get(b.id) || 0) - (consumedCounts.get(a.id) || 0))
      .slice(0, 8)
      .map((p) => ({
        label: p.name,
        value: Number((consumedCounts.get(p.id) || 0).toFixed(1)),
        meta: `${getScopedProductQty(p)} ${p.unit} left`,
      }));

    const slowItems = [...rawMaterials]
      .filter((p) => getScopedProductQty(p) > 0)
      .sort((a, b) => (consumedCounts.get(a.id) || 0) - (consumedCounts.get(b.id) || 0))
      .slice(0, 8)
      .map((p) => ({
        label: p.name,
        value: Number((consumedCounts.get(p.id) || 0).toFixed(1)),
        meta: `${getScopedProductQty(p)} ${p.unit} on hand`,
      }));

    return {
      stockInOutSeries,
      consumptionSeries,
      valueTrendSeries,
      fastItems,
      slowItems,
    };
  }, [movements, rawMaterials, rawMaterialById, matchesBranchScope, getScopedProductQty, totalCostVal]);

  return (
    <div className="space-y-5">
      <ErpSectionHeader
        title="Inventory Flow & Turnover Analytics"
        subtitle="14-day warehouse inflow/outflow, consumption velocity, valuation curve, and fast vs slow moving SKUs"
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <TrendBarChart
          title="Stock In vs Stock Out"
          subtitle="Daily warehouse receipts compared against outward issues & transfers (units)"
          data={analyticsData.stockInOutSeries}
          primaryLabel="Stock In"
          secondaryLabel="Stock Out"
          primaryColor="#10B981"
          secondaryColor="#EF4444"
        />
        <AreaLineChart
          title="Consumption Trends"
          subtitle="Daily production & operational raw material outflow (14 days)"
          data={analyticsData.consumptionSeries}
          primaryLabel="Consumed Qty"
          primaryColor="#F59E0B"
        />
      </div>

      <AreaLineChart
        title="Inventory Value Trend"
        subtitle={`Estimated warehouse holding value over the last 14 days (${currency})`}
        data={analyticsData.valueTrendSeries}
        primaryLabel="Stock Valuation"
        unitPrefix={`${currency} `}
        primaryColor="#2563EB"
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <HorizontalBreakdownChart
          title="Fast Moving Items"
          subtitle="Highest cumulative outflow & consumption volume"
          items={analyticsData.fastItems}
          valueSuffix=" units"
          barColor="#10B981"
        />
        <HorizontalBreakdownChart
          title="Slow Moving Items"
          subtitle="Lowest turnover materials currently holding stock"
          items={analyticsData.slowItems}
          valueSuffix=" units"
          barColor="#F59E0B"
        />
      </div>
    </div>
  );
};
