import React, {useMemo} from 'react';
import {
  AreaLineChart,
  HorizontalBreakdownChart,
  TrendBarChart,
} from '../charts/ThemeCharts.tsx';
import type {Branch, Purchase} from '../../types/index.ts';

interface Props {
  purchases: Purchase[];
  branches: Branch[];
  currency: string;
}

export const PurchasesAnalyticsSection: React.FC<Props> = ({
  purchases,
  branches,
  currency,
}) => {
  const {trendPoints, supplierItems, costByBranchPoints} = useMemo(() => {
    const active = purchases.filter((p) => !p.deletedAt);

    // 1. Purchase Trend (last 6 months)
    const now = new Date();
    const monthBuckets: Array<{key: string; label: string; spend: number; count: number}> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString(undefined, {month: 'short', year: '2-digit'});
      monthBuckets.push({key, label, spend: 0, count: 0});
    }
    const bucketMap = new Map(monthBuckets.map((b) => [b.key, b]));

    const supplierMap = new Map<string, {spend: number; orders: number; received: number}>();
    const branchSpendMap = new Map<string, {received: number; pending: number}>();

    for (const p of active) {
      const dStr = (p.purchaseDate || p.createdAt).slice(0, 7);
      const bucket = bucketMap.get(dStr);
      if (bucket && p.status !== 'REJECTED') {
        bucket.spend += Number(p.totalAmount || 0);
        bucket.count += 1;
      }

      const sup = (p.supplierName || 'Unspecified Supplier').trim();
      const sEntry = supplierMap.get(sup) || {spend: 0, orders: 0, received: 0};
      if (p.status !== 'REJECTED') {
        sEntry.spend += Number(p.totalAmount || 0);
      }
      sEntry.orders += 1;
      if ((p.status || 'RECEIVED') === 'RECEIVED') sEntry.received += 1;
      supplierMap.set(sup, sEntry);

      const brEntry = branchSpendMap.get(p.branchId) || {received: 0, pending: 0};
      if ((p.status || 'RECEIVED') === 'RECEIVED') {
        brEntry.received += Number(p.totalAmount || 0);
      } else if (p.status === 'PENDING_VERIFICATION' || p.status === 'VERIFIED') {
        brEntry.pending += Number(p.totalAmount || 0);
      }
      branchSpendMap.set(p.branchId, brEntry);
    }

    const trendPoints = monthBuckets.map((b) => ({
      label: b.label,
      primary: Math.round(b.spend),
      secondary: b.count > 0 ? Math.round(b.spend / b.count) : 0,
    }));

    const supplierItems = Array.from(supplierMap.entries())
      .map(([label, v]) => ({
        label,
        value: Math.round(v.spend),
        meta: `${v.orders} orders (${v.received} received)`,
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);

    const costByBranchPoints = Array.from(branchSpendMap.entries())
      .map(([bId, v]) => ({
        label: branches.find((b) => b.id === bId)?.code || bId,
        primary: Math.round(v.received),
        secondary: Math.round(v.pending),
      }))
      .sort((a, b) => b.primary - a.primary);

    return {trendPoints, supplierItems, costByBranchPoints};
  }, [purchases, branches]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      <AreaLineChart
        title="Purchase Trend"
        subtitle="Monthly procurement spend vs avg order value (6 months)"
        data={trendPoints}
        primaryLabel={`Spend (${currency})`}
        secondaryLabel={`Avg Order (${currency})`}
        unitSuffix={` ${currency}`}
        primaryColor="#2563EB"
        secondaryColor="#10B981"
      />
      <HorizontalBreakdownChart
        title="Supplier Performance"
        subtitle={`Top suppliers by confirmed & active spend (${currency})`}
        items={supplierItems}
        valueSuffix={` ${currency}`}
        barColor="#2563EB"
      />
      <TrendBarChart
        title="Purchase Cost Analysis"
        subtitle="Received vs pending intake spend by branch"
        data={costByBranchPoints}
        primaryLabel={`Received (${currency})`}
        secondaryLabel={`Pending (${currency})`}
        primaryColor="#10B981"
        secondaryColor="#F59E0B"
      />
    </div>
  );
};
