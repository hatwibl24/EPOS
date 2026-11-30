import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  LogOut,
  Search,
} from 'lucide-react';
import {
  AssistantManager,
  Branch,
  Product,
  SaleRecord,
  Worker,
} from '../types/pos';
import {
  formatCurrency,
  formatDateTime,
  formatTime,
  isSameDay,
} from '../utils/format';
import { ReceiptModal } from './ReceiptModal';

type AssistantDashboardTab = 'progress' | 'inventory' | 'sales';

interface AssistantManagerDashboardProps {
  assistant: AssistantManager;
  branch: Branch;
  products: Product[];
  sales: SaleRecord[];
  workers: Worker[];
  currency?: string;
  headerCenter?: React.ReactNode;
  onSignOut: () => void;
}

export const AssistantManagerDashboard: React.FC<
  AssistantManagerDashboardProps
> = ({
  assistant,
  branch,
  products,
  sales,
  workers,
  currency = 'UGX',
  headerCenter,
  onSignOut,
}) => {
  const [activeTab, setActiveTab] = useState<AssistantDashboardTab>('progress');
  const [inventorySearch, setInventorySearch] = useState('');
  const [inventoryFilter, setInventoryFilter] = useState<'all' | 'low'>('all');

  const [salesSearch, setSalesSearch] = useState('');
  const [salesWorkerFilter, setSalesWorkerFilter] = useState<string>('all');
  const [salesPaymentFilter, setSalesPaymentFilter] = useState<string>('all');
  const [selectedReceipt, setSelectedReceipt] = useState<SaleRecord | null>(
    null
  );

  // Scope strictly to this assistant manager's single store/branch
  const branchSales = useMemo(
    () => sales.filter((s) => s.branchId === branch.id),
    [sales, branch.id]
  );

  const todaysSales = useMemo(
    () => branchSales.filter((s) => isSameDay(s.createdAt)),
    [branchSales]
  );

  const branchWorkers = useMemo(
    () => workers.filter((w) => w.branchId === branch.id),
    [workers, branch.id]
  );

  const todaysRevenue = useMemo(
    () => todaysSales.reduce((sum, s) => sum + s.totalAmount, 0),
    [todaysSales]
  );

  const todaysCash = useMemo(
    () =>
      todaysSales
        .filter((s) => s.paymentMethod === 'Cash')
        .reduce((sum, s) => sum + s.totalAmount, 0),
    [todaysSales]
  );

  const todaysMomo = useMemo(
    () =>
      todaysSales
        .filter((s) => s.paymentMethod === 'Mobile Money')
        .reduce((sum, s) => sum + s.totalAmount, 0),
    [todaysSales]
  );

  const todaysUnitsSold = useMemo(
    () =>
      todaysSales.reduce(
        (sum, s) =>
          sum + s.items.reduce((itemSum, item) => itemSum + item.quantity, 0),
        0
      ),
    [todaysSales]
  );

  const totalStockUnits = useMemo(
    () =>
      products.reduce((sum, p) => sum + (p.stockByBranch[branch.id] ?? 0), 0),
    [products, branch.id]
  );

  const totalStockValue = useMemo(
    () =>
      products.reduce(
        (sum, p) =>
          sum + (p.stockByBranch[branch.id] ?? 0) * p.sellingPrice,
        0
      ),
    [products, branch.id]
  );

  const lowStockProducts = useMemo(
    () =>
      products
        .filter((p) => (p.stockByBranch[branch.id] ?? 0) <= p.lowStockThreshold)
        .sort(
          (a, b) =>
            (a.stockByBranch[branch.id] ?? 0) - (b.stockByBranch[branch.id] ?? 0)
        ),
    [products, branch.id]
  );

  // Staff progress ("Sales from who") for today
  const staffProgress = useMemo(() => {
    const map = new Map<
      string,
      {
        workerId: string;
        workerName: string;
        roleLabel: string;
        receiptCount: number;
        unitsSold: number;
        cashTotal: number;
        momoTotal: number;
        totalRevenue: number;
      }
    >();

    // Seed active workers in this branch so even workers with 0 sales appear clearly
    for (const w of branchWorkers) {
      const isAsst =
        assistant.workerId === w.id ||
        (assistant.pin === w.pin &&
          assistant.fullName.trim().toLowerCase() ===
            w.fullName.trim().toLowerCase());
      map.set(w.id, {
        workerId: w.id,
        workerName: w.fullName,
        roleLabel: isAsst ? `${w.role} · Assistant Mgr` : w.role,
        receiptCount: 0,
        unitsSold: 0,
        cashTotal: 0,
        momoTotal: 0,
        totalRevenue: 0,
      });
    }

    for (const s of todaysSales) {
      const existing = map.get(s.workerId) ?? {
        workerId: s.workerId,
        workerName: s.workerName,
        roleLabel:
          s.workerId === assistant.id ? 'Assistant Manager' : 'Staff',
        receiptCount: 0,
        unitsSold: 0,
        cashTotal: 0,
        momoTotal: 0,
        totalRevenue: 0,
      };

      const units = s.items.reduce((sum, i) => sum + i.quantity, 0);
      existing.receiptCount += 1;
      existing.unitsSold += units;
      if (s.paymentMethod === 'Cash') {
        existing.cashTotal += s.totalAmount;
      } else {
        existing.momoTotal += s.totalAmount;
      }
      existing.totalRevenue += s.totalAmount;
      map.set(s.workerId, existing);
    }

    return Array.from(map.values()).sort(
      (a, b) => b.totalRevenue - a.totalRevenue
    );
  }, [branchWorkers, todaysSales, assistant]);

  const activeSellersToday = useMemo(
    () => staffProgress.filter((sp) => sp.receiptCount > 0),
    [staffProgress]
  );

  // Top sold items today
  const topItemsToday = useMemo(() => {
    const itemMap = new Map<
      string,
      { name: string; quantity: number; revenue: number }
    >();

    for (const s of todaysSales) {
      for (const item of s.items) {
        const key = item.name.trim().toLowerCase();
        const prev = itemMap.get(key) ?? {
          name: item.name,
          quantity: 0,
          revenue: 0,
        };
        prev.quantity += item.quantity;
        prev.revenue += item.subtotal;
        itemMap.set(key, prev);
      }
    }

    return Array.from(itemMap.values()).sort(
      (a, b) => b.revenue - a.revenue
    );
  }, [todaysSales]);

  // Filtered inventory
  const filteredProducts = useMemo(() => {
    const q = inventorySearch.trim().toLowerCase();
    return products.filter((p) => {
      const stock = p.stockByBranch[branch.id] ?? 0;
      if (inventoryFilter === 'low' && stock > p.lowStockThreshold) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [products, branch.id, inventorySearch, inventoryFilter]);

  // All distinct sellers across branch sales for the "From Who" filter dropdown
  const salesSellerOptions = useMemo(() => {
    const sellerMap = new Map<string, string>();
    for (const w of branchWorkers) {
      sellerMap.set(w.id, w.fullName);
    }
    for (const s of branchSales) {
      if (!sellerMap.has(s.workerId)) {
        sellerMap.set(s.workerId, s.workerName);
      }
    }
    return Array.from(sellerMap.entries()).map(([id, name]) => ({ id, name }));
  }, [branchWorkers, branchSales]);

  // Filtered sales
  const filteredSales = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    return branchSales.filter((s) => {
      if (salesWorkerFilter !== 'all' && s.workerId !== salesWorkerFilter) {
        return false;
      }
      if (
        salesPaymentFilter !== 'all' &&
        s.paymentMethod !== salesPaymentFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        s.receiptNumber.toLowerCase().includes(q) ||
        s.workerName.toLowerCase().includes(q) ||
        s.items.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [branchSales, salesSearch, salesWorkerFilter, salesPaymentFilter]);

  const filteredSalesTotal = useMemo(
    () => filteredSales.reduce((sum, s) => sum + s.totalAmount, 0),
    [filteredSales]
  );

  const inspectWorkerSales = (workerId: string) => {
    setSalesWorkerFilter(workerId);
    setActiveTab('sales');
  };

  return (
    <div className="min-h-screen bg-black text-[#F5F5F7] flex flex-col">
      {/* Unified Header */}
      <header className="border-b border-white/[0.08] bg-black/90 backdrop-blur-xl sticky top-0 z-30 shrink-0">
        <div className="w-full px-6 h-12 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-sm font-display font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
              Point of Sale
            </span>
            <span className="text-white/20 hidden sm:inline" aria-hidden="true">
              /
            </span>
            <span className="hidden sm:inline text-xs text-[#86868B] truncate">
              <span className="text-[#F5F5F7] font-medium">{branch.name}</span>
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
              {assistant.fullName} (Assistant Mgr)
            </span>
          </div>

          {headerCenter}

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-6 py-8 space-y-8">
        {/* Store Header + Simple Dashboard Sub-Tabs */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-[-0.025em] text-white">
              {branch.name}
            </h1>
            <p className="text-xs text-[#86868B] mt-1">
              {branch.address} <span aria-hidden="true">·</span> Store
              Progress, Inventory & Sales <span aria-hidden="true">·</span>{' '}
              {currency}
            </p>
          </div>

          <nav
            aria-label="Assistant manager dashboard sections"
            className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.06] self-start sm:self-auto"
          >
            {(
              [
                { id: 'progress', label: 'Store Progress' },
                { id: 'inventory', label: 'Inventory' },
                { id: 'sales', label: 'Sales & Staff' },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#2C2C2E] text-white'
                      : 'text-[#86868B] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* TAB 1: STORE PROGRESS */}
        {activeTab === 'progress' && (
          <div className="space-y-8">
            {/* 4 Clean Summary KPIs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5">
                <p className="text-xs font-medium text-[#86868B]">
                  Today&apos;s Revenue
                </p>
                <p className="text-2xl font-display font-semibold text-white tabular-nums mt-2">
                  {formatCurrency(todaysRevenue, currency)}
                </p>
                <p className="text-xs text-[#86868B] tabular-nums mt-1.5">
                  Cash {formatCurrency(todaysCash, currency)} · MoMo{' '}
                  {formatCurrency(todaysMomo, currency)}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setActiveTab('sales')}
                className="text-left rounded-2xl border border-white/[0.08] bg-[#141416] p-5 hover:bg-[#1C1C1E] hover:border-white/[0.16] transition-colors"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-[#86868B]">
                    Sales Today
                  </p>
                  <ChevronRight className="h-4 w-4 text-[#6E6E73]" />
                </div>
                <p className="text-2xl font-display font-semibold text-white tabular-nums mt-2">
                  {todaysSales.length}
                </p>
                <p className="text-xs text-[#86868B] tabular-nums mt-1.5">
                  {todaysUnitsSold} items sold today
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setInventoryFilter(
                    lowStockProducts.length > 0 ? 'low' : 'all'
                  );
                  setActiveTab('inventory');
                }}
                className="text-left rounded-2xl border border-white/[0.08] bg-[#141416] p-5 hover:bg-[#1C1C1E] hover:border-white/[0.16] transition-colors"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-[#86868B]">
                    Store Inventory
                  </p>
                  <ChevronRight className="h-4 w-4 text-[#6E6E73]" />
                </div>
                <p className="text-2xl font-display font-semibold text-white tabular-nums mt-2">
                  {totalStockUnits} units
                </p>
                <p
                  className={`text-xs mt-1.5 tabular-nums ${
                    lowStockProducts.length > 0
                      ? 'text-[#FF9F0A]'
                      : 'text-[#30D158]'
                  }`}
                >
                  {lowStockProducts.length > 0
                    ? `${lowStockProducts.length} low-stock alerts`
                    : 'All stock levels healthy'}
                </p>
              </button>

              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5">
                <p className="text-xs font-medium text-[#86868B]">
                  Sales From Staff
                </p>
                <p className="text-2xl font-display font-semibold text-white tabular-nums mt-2">
                  {activeSellersToday.length} / {staffProgress.length}
                </p>
                <p className="text-xs text-[#86868B] mt-1.5 truncate">
                  {activeSellersToday[0]
                    ? `Top: ${activeSellersToday[0].workerName}`
                    : 'No sales recorded today yet'}
                </p>
              </div>
            </div>

            {/* Sales From Who (Worker Attribution Breakdown) */}
            <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-display font-semibold text-white">
                    Sales by Staff (From Who)
                  </h2>
                  <p className="text-xs text-[#86868B] mt-0.5">
                    Revenue and receipts handled by each team member today
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSalesWorkerFilter('all');
                    setActiveTab('sales');
                  }}
                  className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] whitespace-nowrap"
                >
                  All Sales
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                      <th className="py-3 px-6">Staff Member</th>
                      <th className="py-3 px-3 text-right">Sales</th>
                      <th className="py-3 px-3 text-right">Items</th>
                      <th className="py-3 px-3 text-right">Cash</th>
                      <th className="py-3 px-3 text-right">Mobile Money</th>
                      <th className="py-3 px-4 text-right">Total Made</th>
                      <th className="py-3 pr-6 text-right">
                        <span className="sr-only">Inspect</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {staffProgress.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="py-10 text-center text-[#86868B]"
                        >
                          No staff activity recorded at {branch.name} today.
                        </td>
                      </tr>
                    ) : (
                      staffProgress.map((sp) => (
                        <tr
                          key={sp.workerId}
                          className="hover:bg-white/[0.02] transition-colors"
                        >
                          <td className="py-3.5 px-6">
                            <div className="font-medium text-white">
                              {sp.workerName}
                            </div>
                            <div className="text-xs text-[#86868B]">
                              {sp.roleLabel}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums">
                            {sp.receiptCount}
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums">
                            {sp.unitsSold}
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                            {formatCurrency(sp.cashTotal, currency)}
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                            {formatCurrency(sp.momoTotal, currency)}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-medium text-white tabular-nums whitespace-nowrap">
                            {formatCurrency(sp.totalRevenue, currency)}
                          </td>
                          <td className="py-3.5 pr-6 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => inspectWorkerSales(sp.workerId)}
                              className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                            >
                              View
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* What Sold Today + Low-Stock Alerts */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Top Sold Items Today */}
              <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-display font-semibold text-white">
                      Items Sold Today
                    </h2>
                    <p className="text-xs text-[#86868B] mt-0.5">
                      Top products moving at {branch.name}
                    </p>
                  </div>
                  <span className="text-xs text-[#86868B] tabular-nums">
                    {topItemsToday.length} items
                  </span>
                </div>

                {topItemsToday.length === 0 ? (
                  <div className="px-6 py-10 text-center text-xs text-[#86868B]">
                    No items sold yet today.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {topItemsToday.slice(0, 6).map((item) => (
                      <div
                        key={item.name}
                        className="px-6 py-3 flex items-center justify-between gap-4 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-white truncate">
                            {item.name}
                          </p>
                          <p className="text-xs text-[#86868B] tabular-nums">
                            {item.quantity}{' '}
                            {item.quantity === 1 ? 'unit' : 'units'} sold
                          </p>
                        </div>
                        <span className="font-mono text-sm font-medium text-white tabular-nums shrink-0">
                          {formatCurrency(item.revenue, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Low-Stock Alerts */}
              <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-display font-semibold text-white">
                      Low-Stock Alerts
                    </h2>
                    <p className="text-xs text-[#86868B] mt-0.5">
                      Items needing attention at {branch.name}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setInventoryFilter('all');
                      setActiveTab('inventory');
                    }}
                    className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                  >
                    Full Inventory
                  </button>
                </div>

                {lowStockProducts.length === 0 ? (
                  <div className="px-6 py-10 text-center text-xs text-[#30D158]">
                    All products are above their low-stock thresholds.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {lowStockProducts.slice(0, 6).map((product) => {
                      const stock = product.stockByBranch[branch.id] ?? 0;
                      const isOut = stock <= 0;
                      return (
                        <div
                          key={product.id}
                          className="px-6 py-3 flex items-center justify-between gap-4 text-sm"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-white truncate">
                              {product.name}
                            </p>
                            <p className="text-xs text-[#86868B]">
                              {product.category}
                            </p>
                          </div>
                          <span
                            className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                              isOut ? 'text-[#FF453A]' : 'text-[#FF9F0A]'
                            }`}
                          >
                            {isOut ? 'Out of stock' : `${stock} left`}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            {/* Latest Sales Preview */}
            <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-display font-semibold text-white">
                    Recent Sales
                  </h2>
                  <p className="text-xs text-[#86868B] mt-0.5">
                    Click any sale to view or print its receipt
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('sales')}
                  className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                >
                  See All ({branchSales.length})
                </button>
              </div>

              {branchSales.length === 0 ? (
                <div className="px-6 py-10 text-center text-xs text-[#86868B]">
                  No sales recorded yet at {branch.name}.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {branchSales.slice(0, 5).map((sale) => (
                    <button
                      key={sale.id}
                      type="button"
                      onClick={() => setSelectedReceipt(sale)}
                      className="w-full px-6 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-white/[0.03] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2.5 text-sm">
                          <span className="font-mono font-medium text-white tabular-nums">
                            {sale.receiptNumber}
                          </span>
                          <span className="text-xs text-[#86868B] tabular-nums">
                            {formatTime(sale.createdAt)}
                          </span>
                          <span className="text-xs text-[#A1A1A6]">
                            by{' '}
                            <span className="text-white font-medium">
                              {sale.workerName}
                            </span>
                          </span>
                        </div>
                        <p className="text-xs text-[#86868B] truncate mt-0.5">
                          {sale.items
                            .map((i) => `${i.name} ×${i.quantity}`)
                            .join(', ')}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono text-sm font-medium text-white tabular-nums">
                          {formatCurrency(sale.totalAmount, currency)}
                        </p>
                        <p className="text-[11px] text-[#86868B]">
                          {sale.paymentMethod === 'Mobile Money' &&
                          sale.mobileMoneyProvider
                            ? sale.mobileMoneyProvider
                            : sale.paymentMethod}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 2: INVENTORY */}
        {activeTab === 'inventory' && (
          <section className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 flex-1">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <Search className="h-4 w-4 text-[#86868B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={inventorySearch}
                    onChange={(e) => setInventorySearch(e.target.value)}
                    placeholder="Search item or category..."
                    className="w-full rounded-xl bg-[#141416] border border-white/[0.08] pl-10 pr-3.5 py-2 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => setInventoryFilter('all')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      inventoryFilter === 'all'
                        ? 'bg-[#2C2C2E] text-white'
                        : 'text-[#86868B] hover:text-white'
                    }`}
                  >
                    All ({products.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setInventoryFilter('low')}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                      inventoryFilter === 'low'
                        ? 'bg-[#2C2C2E] text-white'
                        : 'text-[#86868B] hover:text-white'
                    }`}
                  >
                    Low Stock ({lowStockProducts.length})
                  </button>
                </div>
              </div>

              <div className="text-xs text-[#86868B] tabular-nums">
                Stock Value:{' '}
                <span className="font-mono font-medium text-white">
                  {formatCurrency(totalStockValue, currency)}
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                      <th className="py-3.5 px-6">Product</th>
                      <th className="py-3.5 px-3">Category</th>
                      <th className="py-3.5 px-3 text-right">Selling Price</th>
                      <th className="py-3.5 px-3 text-right">In Stock</th>
                      <th className="py-3.5 px-3">Status</th>
                      <th className="py-3.5 px-6 text-right">Stock Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {filteredProducts.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="py-12 text-center text-[#86868B]"
                        >
                          No inventory items match your filter.
                        </td>
                      </tr>
                    ) : (
                      filteredProducts.map((product) => {
                        const stock = product.stockByBranch[branch.id] ?? 0;
                        const isOut = stock <= 0;
                        const isLow =
                          stock > 0 && stock <= product.lowStockThreshold;
                        return (
                          <tr
                            key={product.id}
                            className="hover:bg-white/[0.02] transition-colors"
                          >
                            <td className="py-3.5 px-6 font-medium text-white">
                              {product.name}
                            </td>
                            <td className="py-3.5 px-3 text-xs text-[#86868B]">
                              {product.category}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                              {formatCurrency(product.sellingPrice, currency)}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono font-medium text-white tabular-nums">
                              {stock}
                            </td>
                            <td className="py-3.5 px-3">
                              <span
                                className={`text-xs font-medium ${
                                  isOut
                                    ? 'text-[#FF453A]'
                                    : isLow
                                    ? 'text-[#FF9F0A]'
                                    : 'text-[#30D158]'
                                }`}
                              >
                                {isOut
                                  ? 'Out of stock'
                                  : isLow
                                  ? 'Low stock'
                                  : 'In stock'}
                              </span>
                            </td>
                            <td className="py-3.5 px-6 text-right font-mono text-xs text-white tabular-nums whitespace-nowrap">
                              {formatCurrency(
                                stock * product.sellingPrice,
                                currency
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* TAB 3: SALES & FROM WHO */}
        {activeTab === 'sales' && (
          <section className="space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
                <div className="relative">
                  <Search className="h-4 w-4 text-[#86868B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={salesSearch}
                    onChange={(e) => setSalesSearch(e.target.value)}
                    placeholder="Receipt #, item, or staff..."
                    className="w-full rounded-xl bg-[#141416] border border-white/[0.08] pl-10 pr-3 py-2 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                <select
                  aria-label="Filter sales by staff member"
                  value={salesWorkerFilter}
                  onChange={(e) => setSalesWorkerFilter(e.target.value)}
                  className="rounded-xl bg-[#141416] border border-white/[0.08] px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                >
                  <option value="all">All Staff (From Who)</option>
                  {salesSellerOptions.map((seller) => (
                    <option key={seller.id} value={seller.id}>
                      {seller.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter sales by payment method"
                  value={salesPaymentFilter}
                  onChange={(e) => setSalesPaymentFilter(e.target.value)}
                  className="rounded-xl bg-[#141416] border border-white/[0.08] px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                >
                  <option value="all">All Payment Methods</option>
                  <option value="Cash">Cash</option>
                  <option value="Mobile Money">Mobile Money</option>
                </select>
              </div>

              <div className="text-xs text-[#86868B] tabular-nums whitespace-nowrap">
                {filteredSales.length} receipts <span aria-hidden="true">·</span>{' '}
                <span className="font-mono font-medium text-white">
                  {formatCurrency(filteredSalesTotal, currency)}
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                      <th className="py-3.5 px-6">Receipt #</th>
                      <th className="py-3.5 px-3">Time</th>
                      <th className="py-3.5 px-3">Sold By (From Who)</th>
                      <th className="py-3.5 px-3">Items</th>
                      <th className="py-3.5 px-3">Payment</th>
                      <th className="py-3.5 px-6 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {filteredSales.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="py-12 text-center text-[#86868B]"
                        >
                          No sales match those filters.
                        </td>
                      </tr>
                    ) : (
                      filteredSales.map((sale) => (
                        <tr
                          key={sale.id}
                          onClick={() => setSelectedReceipt(sale)}
                          className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                        >
                          <td className="py-3.5 px-6 font-mono text-xs font-medium text-white tabular-nums whitespace-nowrap">
                            {sale.receiptNumber}
                          </td>
                          <td className="py-3.5 px-3 text-xs text-[#86868B] tabular-nums whitespace-nowrap">
                            {formatDateTime(sale.createdAt)}
                          </td>
                          <td className="py-3.5 px-3 text-sm font-medium text-white whitespace-nowrap">
                            {sale.workerName}
                          </td>
                          <td className="py-3.5 px-3 text-xs text-[#A1A1A6] max-w-xs truncate">
                            {sale.items
                              .map((i) => `${i.name} ×${i.quantity}`)
                              .join(', ')}
                          </td>
                          <td className="py-3.5 px-3 text-xs text-[#A1A1A6] whitespace-nowrap">
                            {sale.paymentMethod === 'Mobile Money' &&
                            sale.mobileMoneyProvider
                              ? sale.mobileMoneyProvider
                              : sale.paymentMethod}
                          </td>
                          <td className="py-3.5 px-6 text-right font-mono font-medium text-white tabular-nums whitespace-nowrap">
                            {formatCurrency(sale.totalAmount, currency)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}
      </main>

      <ReceiptModal
        sale={selectedReceipt}
        branch={branch}
        currency={currency}
        primaryButtonLabel="Close"
        onClose={() => setSelectedReceipt(null)}
      />
    </div>
  );
};
