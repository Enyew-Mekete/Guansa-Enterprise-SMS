import React, {useMemo} from 'react';
import {
  AreaLineChart,
  HorizontalBreakdownChart,
  TrendBarChart,
} from '../charts/ThemeCharts.tsx';
import type {Branch, Category, Product, Sale} from '../../types/index.ts';

interface Props {
  sales: Sale[];
  products: Product[];
  categories: Category[];
  branches: Branch[];
  currency: string;
}

export const SalesAnalyticsSection: React.FC<Props> = ({
  sales,
  products,
  categories,
  branches,
  currency,
}) => {
  const {dailyTrend, topProducts, byCategory, byBranch} = useMemo(() => {
    const active = sales.filter((s) => !s.deletedAt);

    // 1. Daily Sales Trend (last 14 days)
    const now = new Date();
    const dayBuckets: Array<{key: string; label: string; revenue: number; cogs: number}> = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
      dayBuckets.push({key, label, revenue: 0, cogs: 0});
    }
    const dayMap = new Map(dayBuckets.map((b) => [b.key, b]));

    const prodMap = new Map<string, {name: string; rev: number; qty: number}>();
    const catMap = new Map<string, {name: string; rev: number; count: number}>();
    const branchMap = new Map<string, {rev: number; cogs: number}>();

    for (const s of active) {
      const dKey = s.createdAt.slice(0, 10);
      const dBucket = dayMap.get(dKey);
      if (dBucket) {
        dBucket.revenue += Number(s.totalAmount || 0);
        dBucket.cogs += Number(s.totalCogs || 0);
      }

      const bEntry = branchMap.get(s.branchId) || {rev: 0, cogs: 0};
      bEntry.rev += Number(s.totalAmount || 0);
      bEntry.cogs += Number(s.totalCogs || 0);
      branchMap.set(s.branchId, bEntry);

      for (const it of s.items || []) {
        const prod = products.find((p) => p.id === it.productId);
        const lineRev = Number(it.quantity || 0) * Number(it.unitPrice || 0);
        const pName = prod?.name || it.productId;
        const pEntry = prodMap.get(it.productId) || {name: pName, rev: 0, qty: 0};
        pEntry.rev += lineRev;
        pEntry.qty += Number(it.quantity || 0);
        prodMap.set(it.productId, pEntry);

        const catId = prod?.categoryId || 'uncat';
        const catName =
          categories.find((c) => c.id === catId)?.name || 'Uncategorized';
        const cEntry = catMap.get(catId) || {name: catName, rev: 0, count: 0};
        cEntry.rev += lineRev;
        cEntry.count += Number(it.quantity || 0);
        catMap.set(catId, cEntry);
      }
    }

    const dailyTrend = dayBuckets.map((b) => ({
      label: b.label,
      primary: Math.round(b.revenue),
      secondary: Math.round(b.cogs),
    }));

    const topProducts = Array.from(prodMap.values())
      .map((p) => ({
        label: p.name,
        value: Math.round(p.rev),
        meta: `${p.qty} units`,
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);

    const byCategory = Array.from(catMap.values())
      .map((c) => ({
        label: c.name,
        value: Math.round(c.rev),
        meta: `${c.count} items`,
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);

    const byBranch = Array.from(branchMap.entries())
      .map(([bId, v]) => ({
        label: branches.find((b) => b.id === bId)?.code || bId,
        primary: Math.round(v.rev),
        secondary: Math.round(v.cogs),
      }))
      .sort((a, b) => b.primary - a.primary);

    return {dailyTrend, topProducts, byCategory, byBranch};
  }, [sales, products, categories, branches]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      <AreaLineChart
        title="Daily Sales Trend"
        subtitle="Revenue vs COGS over the last 14 days"
        data={dailyTrend}
        primaryLabel={`Revenue (${currency})`}
        secondaryLabel={`COGS (${currency})`}
        unitSuffix={` ${currency}`}
        primaryColor="#2563EB"
        secondaryColor="#F59E0B"
      />
      <TrendBarChart
        title="Sales By Branch"
        subtitle="Gross revenue vs cost of goods sold per outlet"
        data={byBranch}
        primaryLabel={`Revenue (${currency})`}
        secondaryLabel={`COGS (${currency})`}
        primaryColor="#2563EB"
        secondaryColor="#10B981"
      />
      <HorizontalBreakdownChart
        title="Top Selling Products"
        subtitle={`Highest-grossing items (${currency})`}
        items={topProducts}
        valueSuffix={` ${currency}`}
        barColor="#10B981"
      />
      <HorizontalBreakdownChart
        title="Sales By Category"
        subtitle={`Category revenue distribution (${currency})`}
        items={byCategory}
        valueSuffix={` ${currency}`}
        barColor="#2563EB"
      />
    </div>
  );
};
