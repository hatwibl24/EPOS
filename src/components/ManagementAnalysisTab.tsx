import React, { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { StoreWorkspace } from '../types/pos';
import { formatCurrency, isSameDay } from '../utils/format';

interface StoreAnalysisRow {
  storeId: string;
  storeName: string;
  location: string;
  currency: string;
  todayRevenue: number;
  allTimeRevenue: number;
  estimatedProfit: number;
  marginPercent: number;
  dailyTarget: number;
  targetAttainmentPercent: number;
  todaySalesCount: number;
  avgBasket: number;
  cashToday: number;
  momoToday: number;
  lowStockCount: number;
  activeWorkersCount: number;
  stockValueRetail: number;
  assistantManagerName: string | null;
}

interface ManagementAnalysisTabProps {
  stores: StoreWorkspace[];
  defaultCurrency: string;
  onUpdateStoreTarget: (storeId: string, dailyTarget: number) => void;
}

export const ManagementAnalysisTab: React.FC<ManagementAnalysisTabProps> = ({
  stores,
  defaultCurrency,
  onUpdateStoreTarget,
}) => {
  const [targetDrafts, setTargetDrafts] = useState<Record<string, string>>({});
  const [savedStoreId, setSavedStoreId] = useState<string | null>(null);

  const isMultiStore = stores.length > 1;

  // Compute analytics for 1 or N owned stores
  const storeRows = useMemo<StoreAnalysisRow[]>(() => {
    return stores.map((st) => {
      const todaySales = st.sales.filter((s) => isSameDay(s.createdAt));
      const todayRevenue = todaySales.reduce((sum, s) => sum + s.totalAmount, 0);
      const allTimeRevenue = st.sales.reduce((sum, s) => sum + s.totalAmount, 0);
      const cashToday = todaySales
        .filter((s) => s.paymentMethod === 'Cash')
        .reduce((sum, s) => sum + s.totalAmount, 0);
      const momoToday = todaySales
        .filter((s) => s.paymentMethod === 'Mobile Money')
        .reduce((sum, s) => sum + s.totalAmount, 0);

      const productById = new Map(st.products.map((p) => [p.id, p]));
      const productByName = new Map(
        st.products.map((p) => [p.name.trim().toLowerCase(), p])
      );

      let totalCostOfSales = 0;
      let totalTrackedRevenue = 0;

      for (const sale of st.sales) {
        for (const item of sale.items) {
          const prod =
            (item.productId ? productById.get(item.productId) : undefined) ??
            productByName.get(item.name.trim().toLowerCase());
          const estimatedUnitCost = prod
            ? prod.costPrice
            : Math.round(item.unitPrice * 0.78);
          totalCostOfSales += estimatedUnitCost * item.quantity;
          totalTrackedRevenue += item.subtotal;
        }
      }

      const estimatedProfit = Math.max(0, totalTrackedRevenue - totalCostOfSales);
      const marginPercent =
        totalTrackedRevenue > 0
          ? Math.round((estimatedProfit / totalTrackedRevenue) * 100)
          : 0;

      const lowStockProducts = st.products.filter((p) => {
        const stock = st.branches.reduce(
          (sum, b) => sum + (p.stockByBranch[b.id] ?? 0),
          0
        );
        return stock <= p.lowStockThreshold;
      });

      const stockValueRetail = st.products.reduce((sum, p) => {
        const units = st.branches.reduce(
          (bSum, b) => bSum + (p.stockByBranch[b.id] ?? 0),
          0
        );
        return sum + units * p.sellingPrice;
      }, 0);

      const defaultSuggestedTarget =
        todayRevenue > 0
          ? Math.ceil((todayRevenue * 1.2) / 50000) * 50000
          : 500000;
      const dailyTarget =
        typeof st.storeConfig.dailyTarget === 'number'
          ? st.storeConfig.dailyTarget
          : defaultSuggestedTarget;

      const targetAttainmentPercent =
        dailyTarget > 0 ? Math.round((todayRevenue / dailyTarget) * 100) : 0;

      const avgBasket =
        todaySales.length > 0 ? Math.round(todayRevenue / todaySales.length) : 0;

      return {
        storeId: st.id,
        storeName: st.storeConfig.storeName,
        location: st.storeConfig.location,
        currency: st.storeConfig.currency,
        todayRevenue,
        allTimeRevenue,
        estimatedProfit,
        marginPercent,
        dailyTarget,
        targetAttainmentPercent,
        todaySalesCount: todaySales.length,
        avgBasket,
        cashToday,
        momoToday,
        lowStockCount: lowStockProducts.length,
        activeWorkersCount: st.workers.filter((w) => w.status === 'Active')
          .length,
        stockValueRetail,
        assistantManagerName: st.assistantManagers?.[0]?.fullName ?? null,
      };
    });
  }, [stores]);

  useEffect(() => {
    setTargetDrafts((prev) => {
      const next = { ...prev };
      for (const row of storeRows) {
        if (!(row.storeId in next)) {
          next[row.storeId] = String(row.dailyTarget);
        }
      }
      return next;
    });
  }, [storeRows]);

  const summaryMetrics = useMemo(() => {
    const todayRevenue = storeRows.reduce((s, r) => s + r.todayRevenue, 0);
    const allTimeRevenue = storeRows.reduce((s, r) => s + r.allTimeRevenue, 0);
    const estimatedProfit = storeRows.reduce((s, r) => s + r.estimatedProfit, 0);
    const combinedTarget = storeRows.reduce((s, r) => s + r.dailyTarget, 0);
    const lowStockCount = storeRows.reduce((s, r) => s + r.lowStockCount, 0);
    const totalSalesCount = storeRows.reduce(
      (s, r) => s + r.todaySalesCount,
      0
    );
    const stockValueRetail = storeRows.reduce(
      (s, r) => s + r.stockValueRetail,
      0
    );
    const attainmentPct =
      combinedTarget > 0 ? Math.round((todayRevenue / combinedTarget) * 100) : 0;
    const marginPct =
      allTimeRevenue > 0
        ? Math.round((estimatedProfit / allTimeRevenue) * 100)
        : 0;
    const topStore =
      [...storeRows].sort((a, b) => b.todayRevenue - a.todayRevenue)[0] ?? null;

    return {
      todayRevenue,
      allTimeRevenue,
      estimatedProfit,
      combinedTarget,
      lowStockCount,
      totalSalesCount,
      stockValueRetail,
      attainmentPct,
      marginPct,
      topStore,
    };
  }, [storeRows]);

  // Payment breakdown across owned stores today
  const paymentBreakdown = useMemo(() => {
    let cash = 0;
    let mtn = 0;
    let airtel = 0;
    for (const st of stores) {
      for (const sale of st.sales) {
        if (!isSameDay(sale.createdAt)) continue;
        if (sale.paymentMethod === 'Cash') {
          cash += sale.totalAmount;
        } else if (sale.mobileMoneyProvider === 'MTN MoMo') {
          mtn += sale.totalAmount;
        } else if (sale.mobileMoneyProvider === 'Airtel Money') {
          airtel += sale.totalAmount;
        }
      }
    }
    return { cash, mtn, airtel };
  }, [stores]);

  // Top product categories across owned stores
  const categoryBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { category: string; units: number; revenue: number }
    >();
    for (const st of stores) {
      const catById = new Map(st.products.map((p) => [p.id, p.category]));
      const catByName = new Map(
        st.products.map((p) => [p.name.trim().toLowerCase(), p.category])
      );
      for (const sale of st.sales) {
        for (const item of sale.items) {
          const cat =
            (item.productId ? catById.get(item.productId) : undefined) ??
            catByName.get(item.name.trim().toLowerCase()) ??
            'Unlisted / General';
          const prev = map.get(cat) ?? { category: cat, units: 0, revenue: 0 };
          prev.units += item.quantity;
          prev.revenue += item.subtotal;
          map.set(cat, prev);
        }
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 6);
  }, [stores]);

  // Staff revenue performance today across owned store(s)
  const staffPerformanceToday = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; storeName: string; sales: number; revenue: number }
    >();
    for (const st of stores) {
      for (const sale of st.sales) {
        if (!isSameDay(sale.createdAt)) continue;
        const k = `${st.id}:${sale.workerId}`;
        const prev = map.get(k) ?? {
          key: k,
          name: sale.workerName,
          storeName: st.storeConfig.storeName,
          sales: 0,
          revenue: 0,
        };
        prev.sales += 1;
        prev.revenue += sale.totalAmount;
        map.set(k, prev);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [stores]);

  const handleSaveTarget = (storeId: string) => {
    const raw = Number(targetDrafts[storeId]);
    const clean = Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : 0;
    onUpdateStoreTarget(storeId, clean);
    setTargetDrafts((prev) => ({ ...prev, [storeId]: String(clean) }));
    setSavedStoreId(storeId);
    setTimeout(() => {
      setSavedStoreId((curr) => (curr === storeId ? null : curr));
    }, 2000);
  };

  const singleStoreName = stores[0]?.storeConfig.storeName ?? 'your store';

  return (
    <section className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-display font-semibold tracking-[-0.025em] text-white">
            M&amp;A — Management &amp; Analysis
          </h1>
          <p className="text-xs text-[#86868B] mt-1">
            {isMultiStore
              ? `Performance analysis, daily targets per store, and financial breakdown across ${stores.length} stores`
              : `Performance analysis, daily revenue target, and profit breakdown for ${singleStoreName}`}
          </p>
        </div>

        {isMultiStore && summaryMetrics.topStore && (
          <div className="text-xs text-[#86868B] tabular-nums">
            Leading today:{' '}
            <span className="text-white font-medium">
              {summaryMetrics.topStore.storeName}
            </span>{' '}
            <span aria-hidden="true">·</span>{' '}
            <span className="font-mono text-[#30D158]">
              {formatCurrency(
                summaryMetrics.topStore.todayRevenue,
                summaryMetrics.topStore.currency
              )}
            </span>
          </div>
        )}
      </div>

      {/* Summary KPIs (adapts cleanly for 1 store or N stores) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5">
          <p className="text-xs font-medium text-[#86868B]">
            {isMultiStore ? 'Combined Revenue Today' : "Today's Revenue"}
          </p>
          <p className="text-2xl font-display font-semibold text-white tabular-nums mt-2">
            {formatCurrency(summaryMetrics.todayRevenue, defaultCurrency)}
          </p>
          <p className="text-xs text-[#86868B] tabular-nums mt-1.5">
            {summaryMetrics.totalSalesCount}{' '}
            {summaryMetrics.totalSalesCount === 1 ? 'sale' : 'sales'}
            {isMultiStore ? ` across ${stores.length} stores` : ' today'}
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5">
          <p className="text-xs font-medium text-[#86868B]">
            {isMultiStore ? 'Combined Target Progress' : 'Daily Target Progress'}
          </p>
          <p
            className={`text-2xl font-display font-semibold tabular-nums mt-2 ${
              summaryMetrics.attainmentPct >= 100
                ? 'text-[#30D158]'
                : summaryMetrics.attainmentPct >= 50
                ? 'text-white'
                : 'text-[#FF9F0A]'
            }`}
          >
            {summaryMetrics.attainmentPct}%
          </p>
          <p className="text-xs text-[#86868B] tabular-nums mt-1.5">
            Goal: {formatCurrency(summaryMetrics.combinedTarget, defaultCurrency)}
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5">
          <p className="text-xs font-medium text-[#86868B]">
            Est. Gross Profit (All-Time)
          </p>
          <p className="text-2xl font-display font-semibold text-[#30D158] tabular-nums mt-2">
            {formatCurrency(summaryMetrics.estimatedProfit, defaultCurrency)}
          </p>
          <p className="text-xs text-[#86868B] tabular-nums mt-1.5">
            {summaryMetrics.marginPct}% average gross margin
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5">
          <p className="text-xs font-medium text-[#86868B]">
            Retail Inventory Value
          </p>
          <p className="text-2xl font-display font-semibold text-white tabular-nums mt-2">
            {formatCurrency(summaryMetrics.stockValueRetail, defaultCurrency)}
          </p>
          <p
            className={`text-xs tabular-nums mt-1.5 ${
              summaryMetrics.lowStockCount > 0
                ? 'text-[#FF9F0A]'
                : 'text-[#30D158]'
            }`}
          >
            {summaryMetrics.lowStockCount} low-stock alerts
          </p>
        </div>
      </div>

      {/* Store Performance & Target Setting Table */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
        <div className="px-6 py-4 border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-display font-semibold text-white">
              {isMultiStore
                ? 'Store Performance & Target Setting'
                : 'Store Target & Financial Summary'}
            </h2>
            <p className="text-xs text-[#86868B] mt-0.5">
              {isMultiStore
                ? 'Compare every store and set a daily revenue target for each branch'
                : `Set your daily revenue target for ${singleStoreName} and monitor attainment`}
            </p>
          </div>
          <span className="text-xs text-[#86868B]">
            Saved directly to store settings
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                <th className="py-3.5 px-6">Store</th>
                <th className="py-3.5 px-3 text-right">Today</th>
                <th className="py-3.5 px-3 text-right">All-Time</th>
                <th className="py-3.5 px-3 text-right">Profit / Margin</th>
                <th className="py-3.5 px-3 text-right">Low Stock</th>
                <th className="py-3.5 px-3">Daily Target</th>
                <th className="py-3.5 px-6 text-right">Target Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {storeRows.map((row) => {
                const draftVal =
                  targetDrafts[row.storeId] ?? String(row.dailyTarget);
                const isSaved = savedStoreId === row.storeId;
                const remaining = Math.max(0, row.dailyTarget - row.todayRevenue);
                const isMet =
                  row.dailyTarget > 0 && row.todayRevenue >= row.dailyTarget;

                return (
                  <tr key={row.storeId} className="hover:bg-white/[0.02]">
                    <td className="py-4 px-6">
                      <div className="font-medium text-white">
                        {row.storeName}
                      </div>
                      <div className="text-xs text-[#86868B]">
                        {row.location}
                        {row.assistantManagerName
                          ? ` · Asst: ${row.assistantManagerName}`
                          : ''}
                      </div>
                    </td>
                    <td className="py-4 px-3 text-right whitespace-nowrap">
                      <div className="font-mono font-medium text-white tabular-nums">
                        {formatCurrency(row.todayRevenue, row.currency)}
                      </div>
                      <div className="text-[11px] text-[#86868B] tabular-nums">
                        {row.todaySalesCount}{' '}
                        {row.todaySalesCount === 1 ? 'sale' : 'sales'}
                      </div>
                    </td>
                    <td className="py-4 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                      {formatCurrency(row.allTimeRevenue, row.currency)}
                    </td>
                    <td className="py-4 px-3 text-right whitespace-nowrap">
                      <div className="font-mono text-xs text-[#30D158] tabular-nums">
                        {formatCurrency(row.estimatedProfit, row.currency)}
                      </div>
                      <div className="text-[11px] text-[#86868B] tabular-nums">
                        {row.marginPercent}% margin
                      </div>
                    </td>
                    <td className="py-4 px-3 text-right font-mono text-xs tabular-nums">
                      <span
                        className={
                          row.lowStockCount > 0
                            ? 'text-[#FF9F0A]'
                            : 'text-[#30D158]'
                        }
                      >
                        {row.lowStockCount}
                      </span>
                    </td>
                    <td className="py-4 px-3">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          step={1000}
                          aria-label={`Daily target for ${row.storeName}`}
                          value={draftVal}
                          onChange={(e) =>
                            setTargetDrafts((prev) => ({
                              ...prev,
                              [row.storeId]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveTarget(row.storeId);
                            }
                          }}
                          className="w-32 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-xs font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveTarget(row.storeId)}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.05] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/[0.1] transition-colors whitespace-nowrap"
                        >
                          {isSaved ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[#30D158]" />
                              <span className="text-[#30D158]">Saved</span>
                            </>
                          ) : (
                            'Set'
                          )}
                        </button>
                      </div>
                    </td>
                    <td className="py-4 px-6 text-right whitespace-nowrap">
                      {row.dailyTarget <= 0 ? (
                        <span className="text-xs text-[#6E6E73]">
                          No target set
                        </span>
                      ) : isMet ? (
                        <span className="font-mono text-xs font-semibold text-[#30D158] tabular-nums">
                          {row.targetAttainmentPercent}% · Target met
                        </span>
                      ) : (
                        <div>
                          <span className="font-mono text-xs font-medium text-white tabular-nums">
                            {row.targetAttainmentPercent}%
                          </span>
                          <span className="block text-[11px] text-[#86868B] tabular-nums">
                            {formatCurrency(remaining, row.currency)} left
                          </span>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Payment Mix, Category Breakdown & Staff Sales Contribution */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="rounded-2xl border border-white/[0.08] bg-[#141416] p-6 space-y-4">
          <div>
            <h2 className="text-sm font-display font-semibold text-white">
              Payment Channels Today
            </h2>
            <p className="text-xs text-[#86868B] mt-0.5">
              {isMultiStore
                ? 'Cash vs mobile money across all stores'
                : `Cash vs mobile money at ${singleStoreName}`}
            </p>
          </div>
          <div className="space-y-3 pt-1">
            <div className="rounded-xl border border-white/[0.06] bg-black/40 px-4 py-3 flex items-center justify-between">
              <span className="text-xs text-[#86868B]">Cash</span>
              <span className="font-mono text-sm font-semibold text-white tabular-nums">
                {formatCurrency(paymentBreakdown.cash, defaultCurrency)}
              </span>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-black/40 px-4 py-3 flex items-center justify-between">
              <span className="text-xs text-[#86868B]">MTN MoMo</span>
              <span className="font-mono text-sm font-semibold text-white tabular-nums">
                {formatCurrency(paymentBreakdown.mtn, defaultCurrency)}
              </span>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-black/40 px-4 py-3 flex items-center justify-between">
              <span className="text-xs text-[#86868B]">Airtel Money</span>
              <span className="font-mono text-sm font-semibold text-white tabular-nums">
                {formatCurrency(paymentBreakdown.airtel, defaultCurrency)}
              </span>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-white/[0.08] bg-[#141416] p-6 space-y-4">
          <div>
            <h2 className="text-sm font-display font-semibold text-white">
              {isMultiStore ? 'Top Categories (All Stores)' : 'Top Categories'}
            </h2>
            <p className="text-xs text-[#86868B] mt-0.5">
              Revenue contribution by category
            </p>
          </div>
          {categoryBreakdown.length === 0 ? (
            <p className="text-xs text-[#86868B] py-4">
              No sales recorded yet to analyze categories.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {categoryBreakdown.map((cat) => (
                <div
                  key={cat.category}
                  className="py-2.5 flex items-center justify-between text-xs"
                >
                  <div>
                    <span className="font-medium text-white">
                      {cat.category}
                    </span>
                    <span className="text-[#86868B] ml-2 tabular-nums">
                      {cat.units} units
                    </span>
                  </div>
                  <span className="font-mono font-medium text-white tabular-nums">
                    {formatCurrency(cat.revenue, defaultCurrency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-white/[0.08] bg-[#141416] p-6 space-y-4">
          <div>
            <h2 className="text-sm font-display font-semibold text-white">
              Staff Performance Today
            </h2>
            <p className="text-xs text-[#86868B] mt-0.5">
              {isMultiStore
                ? 'Top cashiers across all stores'
                : `Sales brought in by staff at ${singleStoreName}`}
            </p>
          </div>
          {staffPerformanceToday.length === 0 ? (
            <p className="text-xs text-[#86868B] py-4">
              No staff sales recorded today yet.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {staffPerformanceToday.slice(0, 6).map((sp) => (
                <div
                  key={sp.key}
                  className="py-2.5 flex items-center justify-between text-xs gap-3"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-white block truncate">
                      {sp.name}
                    </span>
                    <span className="text-[#86868B] tabular-nums">
                      {sp.sales} {sp.sales === 1 ? 'sale' : 'sales'}
                      {isMultiStore ? ` · ${sp.storeName}` : ''}
                    </span>
                  </div>
                  <span className="font-mono font-medium text-[#30D158] tabular-nums shrink-0">
                    {formatCurrency(sp.revenue, defaultCurrency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </section>
  );
};
