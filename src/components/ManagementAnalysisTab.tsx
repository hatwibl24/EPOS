import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
} from 'lucide-react';
import { SaleRecord, StoreWorkspace } from '../types/pos';
import {
  formatCurrency,
  formatDateTime,
  isSameDay,
} from '../utils/format';
import { ReceiptModal } from './ReceiptModal';
import {
  resolveCanonicalStaffId,
  sortSalesNewestFirst,
} from '../utils/posStoreHelpers';

interface StoreAnalysisRow {
  storeId: string;
  storeName: string;
  location: string;
  currency: string;
  todayRevenue: number;
  allTimeRevenue: number;
  estimatedProfit: number;
  marginPercent: number;
  todaySalesCount: number;
  cashToday: number;
  momoToday: number;
  lowStockCount: number;
  stockValueRetail: number;
  booksBalanced: boolean;
  mismatchCount: number;
  assistantManagerName: string | null;
}

interface ManagementAnalysisTabProps {
  stores: StoreWorkspace[];
  defaultCurrency: string;
}

export const ManagementAnalysisTab: React.FC<ManagementAnalysisTabProps> = ({
  stores,
  defaultCurrency,
}) => {
  const [auditStoreId, setAuditStoreId] = useState<string | null>(null);
  const [auditPeriod, setAuditPeriod] = useState<'today' | 'all'>('today');
  const [auditPaymentFilter, setAuditPaymentFilter] = useState<
    'all' | 'Cash' | 'Mobile Money' | 'Card' | 'Credit'
  >('all');
  const [inspectedReceipt, setInspectedReceipt] = useState<SaleRecord | null>(
    null
  );

  const isMultiStore = stores.length > 1;

  // Overview analytics for 1 or N owned stores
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
      let mismatchCount = 0;

      for (const sale of st.sales) {
        const expectedChange = Math.max(0, sale.amountTendered - sale.totalAmount);
        if (Math.abs(expectedChange - sale.changeDue) > 1) {
          mismatchCount += 1;
        }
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

      return {
        storeId: st.id,
        storeName: st.storeConfig.storeName,
        location: st.storeConfig.location,
        currency: st.storeConfig.currency,
        todayRevenue,
        allTimeRevenue,
        estimatedProfit,
        marginPercent,
        todaySalesCount: todaySales.length,
        cashToday,
        momoToday,
        lowStockCount: lowStockProducts.length,
        stockValueRetail,
        booksBalanced: mismatchCount === 0,
        mismatchCount,
        assistantManagerName: st.assistantManagers?.[0]?.fullName ?? null,
      };
    });
  }, [stores]);

  const summaryMetrics = useMemo(() => {
    const todayRevenue = storeRows.reduce((s, r) => s + r.todayRevenue, 0);
    const allTimeRevenue = storeRows.reduce((s, r) => s + r.allTimeRevenue, 0);
    const estimatedProfit = storeRows.reduce((s, r) => s + r.estimatedProfit, 0);
    const cashToday = storeRows.reduce((s, r) => s + r.cashToday, 0);
    const lowStockCount = storeRows.reduce((s, r) => s + r.lowStockCount, 0);
    const totalSalesCount = storeRows.reduce(
      (s, r) => s + r.todaySalesCount,
      0
    );
    const stockValueRetail = storeRows.reduce(
      (s, r) => s + r.stockValueRetail,
      0
    );
    const mismatchCount = storeRows.reduce((s, r) => s + r.mismatchCount, 0);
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
      cashToday,
      lowStockCount,
      totalSalesCount,
      stockValueRetail,
      mismatchCount,
      marginPct,
      topStore,
    };
  }, [storeRows]);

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

  const staffPerformanceToday = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; storeName: string; sales: number; revenue: number }
    >();
    for (const st of stores) {
      for (const sale of st.sales) {
        if (!isSameDay(sale.createdAt)) continue;
        const canonicalId = resolveCanonicalStaffId(
          sale.workerId,
          st.workers,
          st.assistantManagers ?? []
        );
        const matchedWorker = st.workers.find((w) => w.id === canonicalId);
        const k = `${st.id}:${canonicalId}`;
        const prev = map.get(k) ?? {
          key: k,
          name: matchedWorker?.fullName ?? sale.workerName,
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

  // Active store selected for full Store Audit Page
  const auditedStore = useMemo(
    () => stores.find((s) => s.id === auditStoreId) ?? null,
    [stores, auditStoreId]
  );

  // Full store audit calculations when auditStoreId is active
  const auditDetails = useMemo(() => {
    if (!auditedStore) return null;

    const currency = auditedStore.storeConfig.currency;
    const periodSales = sortSalesNewestFirst(
      auditPeriod === 'today'
        ? auditedStore.sales.filter((s) => isSameDay(s.createdAt))
        : auditedStore.sales
    );

    const filteredLedgerSales = periodSales.filter((s) => {
      if (
        auditPaymentFilter !== 'all' &&
        s.paymentMethod !== auditPaymentFilter
      ) {
        return false;
      }
      return true;
    });

    const prodById = new Map(auditedStore.products.map((p) => [p.id, p]));
    const prodByName = new Map(
      auditedStore.products.map((p) => [p.name.trim().toLowerCase(), p])
    );

    let cashSalesTotal = 0;
    let cashTenderedSum = 0;
    let changeGivenSum = 0;
    let mtnTotal = 0;
    let airtelTotal = 0;
    let otherMomoTotal = 0;
    let totalCostOfGoods = 0;
    let mismatchCount = 0;

    const unlistedItems: Array<{
      id: string;
      receiptNumber: string;
      name: string;
      qty: number;
      unitPrice: number;
      subtotal: number;
      workerName: string;
      createdAt: string;
    }> = [];

    const staffMap = new Map<
      string,
      {
        workerId: string;
        name: string;
        role: string;
        status: string;
        receiptCount: number;
        cashTendered: number;
        changeGiven: number;
        netCashInDrawer: number;
        momoCollected: number;
        totalRevenue: number;
      }
    >();

    for (const w of auditedStore.workers) {
      staffMap.set(w.id, {
        workerId: w.id,
        name: w.fullName,
        role: w.role,
        status: w.status,
        receiptCount: 0,
        cashTendered: 0,
        changeGiven: 0,
        netCashInDrawer: 0,
        momoCollected: 0,
        totalRevenue: 0,
      });
    }

    const ledgerRows = filteredLedgerSales.map((sale) => {
      const expectedChange = Math.max(0, sale.amountTendered - sale.totalAmount);
      const isBalanced =
        sale.amountTendered >= sale.totalAmount &&
        Math.abs(expectedChange - sale.changeDue) <= 1;

      return {
        sale,
        isBalanced,
        cashTenderedCol:
          sale.paymentMethod === 'Cash' ? sale.amountTendered : 0,
        changeGivenCol: sale.paymentMethod === 'Cash' ? sale.changeDue : 0,
        netCashCol: sale.paymentMethod === 'Cash' ? sale.totalAmount : 0,
        momoCol: sale.paymentMethod === 'Mobile Money' ? sale.totalAmount : 0,
      };
    });

    for (const sale of periodSales) {
      const expectedChange = Math.max(0, sale.amountTendered - sale.totalAmount);
      if (
        sale.amountTendered < sale.totalAmount ||
        Math.abs(expectedChange - sale.changeDue) > 1
      ) {
        mismatchCount += 1;
      }

      if (sale.paymentMethod === 'Cash') {
        cashSalesTotal += sale.totalAmount;
        cashTenderedSum += sale.amountTendered;
        changeGivenSum += sale.changeDue;
      } else if (sale.paymentMethod === 'Mobile Money') {
        if (sale.mobileMoneyProvider === 'MTN MoMo') {
          mtnTotal += sale.totalAmount;
        } else if (sale.mobileMoneyProvider === 'Airtel Money') {
          airtelTotal += sale.totalAmount;
        } else {
          otherMomoTotal += sale.totalAmount;
        }
      }

      const canonicalId = resolveCanonicalStaffId(
        sale.workerId,
        auditedStore.workers,
        auditedStore.assistantManagers ?? []
      );
      const matchedWorker = auditedStore.workers.find((w) => w.id === canonicalId);
      const workerEntry = staffMap.get(canonicalId) ?? {
        workerId: canonicalId,
        name: matchedWorker?.fullName ?? sale.workerName,
        role: 'Staff',
        status: 'Active',
        receiptCount: 0,
        cashTendered: 0,
        changeGiven: 0,
        netCashInDrawer: 0,
        momoCollected: 0,
        totalRevenue: 0,
      };

      workerEntry.receiptCount += 1;
      workerEntry.totalRevenue += sale.totalAmount;
      if (sale.paymentMethod === 'Cash') {
        workerEntry.cashTendered += sale.amountTendered;
        workerEntry.changeGiven += sale.changeDue;
        workerEntry.netCashInDrawer += sale.totalAmount;
      } else if (sale.paymentMethod === 'Mobile Money') {
        workerEntry.momoCollected += sale.totalAmount;
      }
      staffMap.set(canonicalId, workerEntry);

      sale.items.forEach((item, idx) => {
        if (item.isUnlisted) {
          unlistedItems.push({
            id: `${sale.id}-unlisted-${idx}`,
            receiptNumber: sale.receiptNumber,
            name: item.name,
            qty: item.quantity,
            unitPrice: item.unitPrice,
            subtotal: item.subtotal,
            workerName: sale.workerName,
            createdAt: sale.createdAt,
          });
        }
        const prod =
          (item.productId ? prodById.get(item.productId) : undefined) ??
          prodByName.get(item.name.trim().toLowerCase());
        const unitCost = prod
          ? prod.costPrice
          : Math.round(item.unitPrice * 0.78);
        totalCostOfGoods += unitCost * item.quantity;
      });
    }

    const totalRevenue = periodSales.reduce((sum, s) => sum + s.totalAmount, 0);
    const grossProfit = Math.max(0, totalRevenue - totalCostOfGoods);
    const momoTotal = mtnTotal + airtelTotal + otherMomoTotal;

    const ledgerTotals = ledgerRows.reduce(
      (acc, r) => ({
        cashTendered: acc.cashTendered + r.cashTenderedCol,
        changeGiven: acc.changeGiven + r.changeGivenCol,
        netCash: acc.netCash + r.netCashCol,
        momo: acc.momo + r.momoCol,
        total: acc.total + r.sale.totalAmount,
      }),
      { cashTendered: 0, changeGiven: 0, netCash: 0, momo: 0, total: 0 }
    );

    const inventoryRows = auditedStore.products
      .map((p) => {
        const stock = auditedStore.branches.reduce(
          (sum, b) => sum + (p.stockByBranch[b.id] ?? 0),
          0
        );
        const costVal = stock * p.costPrice;
        const retailVal = stock * p.sellingPrice;
        return {
          product: p,
          stock,
          costVal,
          retailVal,
          profitPerUnit: p.sellingPrice - p.costPrice,
          status:
            stock <= 0
              ? ('Out' as const)
              : stock <= p.lowStockThreshold
              ? ('Low' as const)
              : ('OK' as const),
        };
      })
      .sort((a, b) => a.stock - b.stock);

    const totalStockUnits = inventoryRows.reduce((s, r) => s + r.stock, 0);
    const totalInventoryCostVal = inventoryRows.reduce(
      (s, r) => s + r.costVal,
      0
    );
    const totalInventoryRetailVal = inventoryRows.reduce(
      (s, r) => s + r.retailVal,
      0
    );

    return {
      currency,
      periodSalesCount: periodSales.length,
      totalRevenue,
      totalCostOfGoods,
      grossProfit,
      cashSalesTotal,
      cashTenderedSum,
      changeGivenSum,
      mtnTotal,
      airtelTotal,
      momoTotal,
      mismatchCount,
      booksBalanced: mismatchCount === 0,
      ledgerRows,
      ledgerTotals,
      staffAuditRows: Array.from(staffMap.values()).sort(
        (a, b) => b.totalRevenue - a.totalRevenue
      ),
      inventoryRows,
      totalStockUnits,
      totalInventoryCostVal,
      totalInventoryRetailVal,
      unlistedItems,
    };
  }, [auditedStore, auditPeriod, auditPaymentFilter]);

  // FULL STORE AUDIT PAGE
  if (auditedStore && auditDetails) {
    const branchForModal = auditedStore.branches[0];

    return (
      <section className="space-y-5 sm:space-y-8">
        {/* Audit Page Top Navigation */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
          <div className="space-y-1.5 sm:space-y-2">
            <button
              type="button"
              onClick={() => setAuditStoreId(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to M&amp;A
            </button>
            <div>
              <h1 className="text-xl sm:text-3xl font-display font-semibold tracking-[-0.025em] text-white">
                {auditedStore.storeConfig.storeName} — Full Audit
              </h1>
              <p className="text-[11px] sm:text-xs text-[#86868B] mt-1">
                {auditedStore.storeConfig.location}{' '}
                <span aria-hidden="true">·</span> Cash drawer,
                receipts, staff accountability &amp; inventory audit
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 self-start lg:self-auto">
            {isMultiStore && (
              <select
                aria-label="Switch store to audit"
                value={auditedStore.id}
                onChange={(e) => setAuditStoreId(e.target.value)}
                className="rounded-xl bg-[#141416] border border-white/[0.1] px-3 py-2 text-xs font-medium text-white focus:outline-none focus:border-[#0A84FF]"
              >
                {stores.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.storeConfig.storeName}
                  </option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.06]">
              <button
                type="button"
                onClick={() => setAuditPeriod('today')}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  auditPeriod === 'today'
                    ? 'bg-[#2C2C2E] text-white'
                    : 'text-[#86868B] hover:text-white'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setAuditPeriod('all')}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  auditPeriod === 'all'
                    ? 'bg-[#2C2C2E] text-white'
                    : 'text-[#86868B] hover:text-white'
                }`}
              >
                All Time
              </button>
            </div>
          </div>
        </div>

        {/* Audit Status Banner + Key Audit Totals — 2x2 side-by-side on mobile */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                Books Verification
              </span>
              {auditDetails.booksBalanced ? (
                <CheckCircle2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#30D158] shrink-0" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#FF453A] shrink-0" />
              )}
            </div>
            <p
              className={`text-base sm:text-xl font-display font-semibold mt-1.5 sm:mt-2 ${
                auditDetails.booksBalanced
                  ? 'text-[#30D158]'
                  : 'text-[#FF453A]'
              }`}
            >
              {auditDetails.booksBalanced
                ? 'Balanced'
                : `${auditDetails.mismatchCount} Mismatch`}
            </p>
            <p className="text-[10px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
              {auditDetails.periodSalesCount}{' '}
              {auditDetails.periodSalesCount === 1 ? 'receipt' : 'receipts'}{' '}
              checked
            </p>
          </div>

          <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
            <span className="text-[11px] sm:text-xs font-medium text-[#86868B] block truncate">
              Cash in Drawer
            </span>
            <p className="text-base sm:text-xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2 truncate">
              {formatCurrency(auditDetails.cashSalesTotal, auditDetails.currency)}
            </p>
            <p className="text-[10px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
              In: {formatCurrency(auditDetails.cashTenderedSum, auditDetails.currency)}{' '}
              · Chg:{' '}
              {formatCurrency(auditDetails.changeGivenSum, auditDetails.currency)}
            </p>
          </div>

          <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
            <span className="text-[11px] sm:text-xs font-medium text-[#86868B] block truncate">
              Mobile Money
            </span>
            <p className="text-base sm:text-xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2 truncate">
              {formatCurrency(auditDetails.momoTotal, auditDetails.currency)}
            </p>
            <p className="text-[10px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
              MTN {formatCurrency(auditDetails.mtnTotal, auditDetails.currency)}{' '}
              · Airtel{' '}
              {formatCurrency(auditDetails.airtelTotal, auditDetails.currency)}
            </p>
          </div>

          <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
            <span className="text-[11px] sm:text-xs font-medium text-[#86868B] block truncate">
              Gross Profit ({auditPeriod === 'today' ? 'Today' : 'All'})
            </span>
            <p className="text-base sm:text-xl font-display font-semibold text-[#30D158] tabular-nums mt-1.5 sm:mt-2 truncate">
              {formatCurrency(auditDetails.grossProfit, auditDetails.currency)}
            </p>
            <p className="text-[10px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
              Sales {formatCurrency(auditDetails.totalRevenue, auditDetails.currency)}{' '}
              · Cost{' '}
              {formatCurrency(auditDetails.totalCostOfGoods, auditDetails.currency)}
            </p>
          </div>
        </div>

        {/* 1. CASH & RECEIPT AUDIT LEDGER (with explicit Cash In, Change Out, Net Cash, Mobile Money columns) */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
          <div className="px-6 py-4 border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-display font-semibold text-white">
                Cash &amp; Receipt Audit Ledger
              </h2>
              <p className="text-xs text-[#86868B] mt-0.5">
                Every sale audited with cash tendered, change given, net drawer
                cash, and mobile money columns
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.06] self-start sm:self-auto">
              {(['all', 'Cash', 'Mobile Money', 'Card', 'Credit'] as const).map((pm) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => setAuditPaymentFilter(pm)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    auditPaymentFilter === pm
                      ? 'bg-[#2C2C2E] text-white'
                      : 'text-[#86868B] hover:text-white'
                  }`}
                >
                  {pm === 'all' ? 'All' : pm}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                  <th className="py-3 px-6">Receipt #</th>
                  <th className="py-3 px-3">Date &amp; Time</th>
                  <th className="py-3 px-3">Cashier</th>
                  <th className="py-3 px-3">Payment</th>
                  <th className="py-3 px-3 text-right">Cash Given</th>
                  <th className="py-3 px-3 text-right">Change Out</th>
                  <th className="py-3 px-3 text-right">Net Cash</th>
                  <th className="py-3 px-3 text-right">MoMo</th>
                  <th className="py-3 px-3 text-right">Total Sale</th>
                  <th className="py-3 px-6 text-right">Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-sm">
                {auditDetails.ledgerRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={10}
                      className="py-10 text-center text-xs text-[#86868B]"
                    >
                      No receipts found for this period and filter.
                    </td>
                  </tr>
                ) : (
                  auditDetails.ledgerRows.map((row) => (
                    <tr
                      key={row.sale.id}
                      onClick={() => setInspectedReceipt(row.sale)}
                      className="hover:bg-white/[0.03] cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-6 font-mono text-xs font-medium text-white tabular-nums whitespace-nowrap">
                        {row.sale.receiptNumber}
                      </td>
                      <td className="py-3 px-3 text-xs text-[#86868B] tabular-nums whitespace-nowrap">
                        {formatDateTime(row.sale.createdAt)}
                      </td>
                      <td className="py-3 px-3 text-xs text-white whitespace-nowrap">
                        {row.sale.workerName}
                      </td>
                      <td className="py-3 px-3 text-xs text-[#A1A1A6] whitespace-nowrap">
                        {row.sale.paymentMethod === 'Mobile Money' &&
                        row.sale.mobileMoneyProvider
                          ? row.sale.mobileMoneyProvider
                          : row.sale.paymentMethod}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                        {row.cashTenderedCol > 0
                          ? formatCurrency(
                              row.cashTenderedCol,
                              auditDetails.currency
                            )
                          : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                        {row.changeGivenCol > 0
                          ? formatCurrency(
                              row.changeGivenCol,
                              auditDetails.currency
                            )
                          : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-white tabular-nums whitespace-nowrap">
                        {row.netCashCol > 0
                          ? formatCurrency(row.netCashCol, auditDetails.currency)
                          : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-white tabular-nums whitespace-nowrap">
                        {row.momoCol > 0
                          ? formatCurrency(row.momoCol, auditDetails.currency)
                          : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs font-medium text-white tabular-nums whitespace-nowrap">
                        {formatCurrency(
                          row.sale.totalAmount,
                          auditDetails.currency
                        )}
                      </td>
                      <td className="py-3 px-6 text-right text-xs font-medium whitespace-nowrap">
                        <span
                          className={
                            row.isBalanced
                              ? 'text-[#30D158]'
                              : 'text-[#FF453A]'
                          }
                        >
                          {row.isBalanced ? 'Balanced' : 'Mismatch'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {auditDetails.ledgerRows.length > 0 && (
                <tfoot>
                  <tr className="border-t border-white/[0.12] bg-black/40 text-xs font-semibold text-white">
                    <td colSpan={4} className="py-3.5 px-6">
                      Audit Totals ({auditDetails.ledgerRows.length} receipts)
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(
                        auditDetails.ledgerTotals.cashTendered,
                        auditDetails.currency
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(
                        auditDetails.ledgerTotals.changeGiven,
                        auditDetails.currency
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono text-[#30D158] tabular-nums whitespace-nowrap">
                      {formatCurrency(
                        auditDetails.ledgerTotals.netCash,
                        auditDetails.currency
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(
                        auditDetails.ledgerTotals.momo,
                        auditDetails.currency
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {formatCurrency(
                        auditDetails.ledgerTotals.total,
                        auditDetails.currency
                      )}
                    </td>
                    <td className="py-3.5 px-6 text-right text-[#30D158]">
                      Verified
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

        {/* 2. STAFF CASH DRAWER ACCOUNTABILITY */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
          <div className="px-6 py-4 border-b border-white/[0.06]">
            <h2 className="text-sm font-display font-semibold text-white">
              Staff Cash Drawer Accountability
            </h2>
            <p className="text-xs text-[#86868B] mt-0.5">
              Cash to collect and mobile money handled per staff member
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                  <th className="py-3 px-6">Staff Member</th>
                  <th className="py-3 px-3 text-right">Receipts</th>
                  <th className="py-3 px-3 text-right">Cash Tendered</th>
                  <th className="py-3 px-3 text-right">Change Given</th>
                  <th className="py-3 px-3 text-right">Cash Expected</th>
                  <th className="py-3 px-3 text-right">Mobile Money</th>
                  <th className="py-3 px-6 text-right">Total Accounted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-sm">
                {auditDetails.staffAuditRows.map((stRow) => (
                  <tr key={stRow.workerId} className="hover:bg-white/[0.02]">
                    <td className="py-3 px-6">
                      <div className="font-medium text-white">{stRow.name}</div>
                      <div className="text-xs text-[#86868B]">
                        {stRow.role} · {stRow.status}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums">
                      {stRow.receiptCount}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                      {formatCurrency(stRow.cashTendered, auditDetails.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                      {formatCurrency(stRow.changeGiven, auditDetails.currency)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs font-medium text-[#30D158] tabular-nums whitespace-nowrap">
                      {formatCurrency(
                        stRow.netCashInDrawer,
                        auditDetails.currency
                      )}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs text-white tabular-nums whitespace-nowrap">
                      {formatCurrency(
                        stRow.momoCollected,
                        auditDetails.currency
                      )}
                    </td>
                    <td className="py-3 px-6 text-right font-mono text-xs font-semibold text-white tabular-nums whitespace-nowrap">
                      {formatCurrency(stRow.totalRevenue, auditDetails.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 3. INVENTORY & UNLISTED ITEMS AUDIT */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <section className="xl:col-span-8 rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
            <div className="px-6 py-4 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-display font-semibold text-white">
                  Inventory Stock &amp; Valuation Audit
                </h2>
                <p className="text-xs text-[#86868B] mt-0.5">
                  {auditDetails.totalStockUnits} total units · Cost value{' '}
                  <span className="font-mono text-white">
                    {formatCurrency(
                      auditDetails.totalInventoryCostVal,
                      auditDetails.currency
                    )}
                  </span>{' '}
                  · Retail value{' '}
                  <span className="font-mono text-white">
                    {formatCurrency(
                      auditDetails.totalInventoryRetailVal,
                      auditDetails.currency
                    )}
                  </span>
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                    <th className="py-3 px-6">Item</th>
                    <th className="py-3 px-3 text-right">Stock</th>
                    <th className="py-3 px-3 text-right">Cost Price</th>
                    <th className="py-3 px-3 text-right">Sell Price</th>
                    <th className="py-3 px-3 text-right">Cost Value</th>
                    <th className="py-3 px-3 text-right">Retail Value</th>
                    <th className="py-3 px-6 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-sm">
                  {auditDetails.inventoryRows.map((inv) => (
                    <tr key={inv.product.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-6">
                        <div className="font-medium text-white">
                          {inv.product.name}
                        </div>
                        <div className="text-xs text-[#86868B]">
                          {inv.product.category}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs font-medium text-white tabular-nums">
                        {inv.stock}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-[#86868B] tabular-nums whitespace-nowrap">
                        {formatCurrency(
                          inv.product.costPrice,
                          auditDetails.currency
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                        {formatCurrency(
                          inv.product.sellingPrice,
                          auditDetails.currency
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                        {formatCurrency(inv.costVal, auditDetails.currency)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-white tabular-nums whitespace-nowrap">
                        {formatCurrency(inv.retailVal, auditDetails.currency)}
                      </td>
                      <td className="py-3 px-6 text-right text-xs font-medium whitespace-nowrap">
                        <span
                          className={
                            inv.status === 'Out'
                              ? 'text-[#FF453A]'
                              : inv.status === 'Low'
                              ? 'text-[#FF9F0A]'
                              : 'text-[#30D158]'
                          }
                        >
                          {inv.status === 'Out'
                            ? 'Out of stock'
                            : inv.status === 'Low'
                            ? 'Low stock'
                            : 'Healthy'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="xl:col-span-4 rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
            <div className="px-6 py-4 border-b border-white/[0.06]">
              <h2 className="text-sm font-display font-semibold text-white">
                Unlisted Items Sold Audit
              </h2>
              <p className="text-xs text-[#86868B] mt-0.5">
                Items keyed in manually without stock records
              </p>
            </div>
            {auditDetails.unlistedItems.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-[#30D158]">
                No unlisted items sold during this period.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {auditDetails.unlistedItems.map((item) => (
                  <div
                    key={item.id}
                    className="px-6 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-white truncate">
                        {item.name} ×{item.qty}
                      </p>
                      <p className="text-[#86868B] tabular-nums">
                        {item.receiptNumber} · {item.workerName}
                      </p>
                    </div>
                    <span className="font-mono font-medium text-[#FF9F0A] tabular-nums shrink-0">
                      {formatCurrency(item.subtotal, auditDetails.currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <ReceiptModal
          sale={inspectedReceipt}
          branch={branchForModal}
          currency={auditDetails.currency}
          primaryButtonLabel="Close"
          onClose={() => setInspectedReceipt(null)}
        />
      </section>
    );
  }

  const singleStoreName = stores[0]?.storeConfig.storeName ?? 'your store';

  return (
    <section className="space-y-5 sm:space-y-7">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 sm:gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-[-0.025em] text-white">
            M&amp;A — Management &amp; Analysis
          </h1>
          <p className="text-[11px] sm:text-xs text-[#86868B] mt-1">
            {isMultiStore
              ? `Performance analysis, books verification, and store audits across ${stores.length} stores`
              : `Performance analysis, books verification, and full store audit for ${singleStoreName}`}
          </p>
        </div>

        {isMultiStore && summaryMetrics.topStore && (
          <div className="text-[11px] sm:text-xs text-[#86868B] tabular-nums">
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

      {/* Summary KPIs — 2x2 side-by-side on mobile, 4-col on PC */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
            {isMultiStore ? 'Revenue Today' : "Today's Revenue"}
          </p>
          <p className="text-base sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2 truncate">
            {formatCurrency(summaryMetrics.todayRevenue, defaultCurrency)}
          </p>
          <p className="text-[10px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
            {summaryMetrics.totalSalesCount}{' '}
            {summaryMetrics.totalSalesCount === 1 ? 'sale' : 'sales'}
            {isMultiStore ? ` · ${stores.length} stores` : ' today'}
          </p>
        </div>

        <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
            Cash &amp; Books Audit
          </p>
          <p
            className={`text-base sm:text-2xl font-display font-semibold tabular-nums mt-1.5 sm:mt-2 ${
              summaryMetrics.mismatchCount === 0
                ? 'text-[#30D158]'
                : 'text-[#FF453A]'
            }`}
          >
            {summaryMetrics.mismatchCount === 0
              ? 'Balanced'
              : `${summaryMetrics.mismatchCount} Issues`}
          </p>
          <p className="text-[10px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
            Cash:{' '}
            {formatCurrency(summaryMetrics.cashToday, defaultCurrency)}
          </p>
        </div>

        <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
            Est. Gross Profit
          </p>
          <p className="text-base sm:text-2xl font-display font-semibold text-[#30D158] tabular-nums mt-1.5 sm:mt-2 truncate">
            {formatCurrency(summaryMetrics.estimatedProfit, defaultCurrency)}
          </p>
          <p className="text-[10px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
            {summaryMetrics.marginPct}% avg margin
          </p>
        </div>

        <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
            Inventory Value
          </p>
          <p className="text-base sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2 truncate">
            {formatCurrency(summaryMetrics.stockValueRetail, defaultCurrency)}
          </p>
          <p
            className={`text-[10px] sm:text-xs tabular-nums mt-1 sm:mt-1.5 truncate ${
              summaryMetrics.lowStockCount > 0
                ? 'text-[#FF9F0A]'
                : 'text-[#30D158]'
            }`}
          >
            {summaryMetrics.lowStockCount} low-stock alerts
          </p>
        </div>
      </div>

      {/* Compact Store Performance & Audits Card */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-display font-semibold text-white">
              {isMultiStore ? 'Store Performance & Audits' : 'Store Audit'}
            </h2>
            <p className="text-[11px] text-[#86868B]">
              {isMultiStore
                ? 'Tap Audit on any store to inspect cash, receipts, staff & stock'
                : `Open full audit for ${singleStoreName} to check cash columns & stock`}
            </p>
          </div>
        </div>

        {/* Mobile Compact Side-by-Side Store Audit Cards */}
        <div
          className={`md:hidden grid ${
            isMultiStore ? 'grid-cols-2' : 'grid-cols-1'
          } gap-2.5 p-3`}
        >
          {storeRows.map((row) => (
            <div
              key={row.storeId}
              className="rounded-xl border border-white/[0.08] bg-black/30 p-3 flex flex-col justify-between gap-2.5"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  {row.storeName}
                </p>
                <p className="text-[10px] text-[#86868B] truncate">
                  {row.location}
                </p>
              </div>

              <div>
                <p className="font-mono text-sm font-semibold text-white tabular-nums truncate">
                  {formatCurrency(row.todayRevenue, row.currency)}
                </p>
                <p className="text-[10px] text-[#86868B] tabular-nums">
                  {row.todaySalesCount}{' '}
                  {row.todaySalesCount === 1 ? 'sale' : 'sales'} today
                </p>
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-white/[0.06] text-[10px]">
                <div className="min-w-0">
                  <span className="text-[#86868B] block">Profit</span>
                  <span className="font-mono text-[#30D158] tabular-nums truncate block">
                    {formatCurrency(row.estimatedProfit, row.currency)}
                  </span>
                </div>
                <div>
                  <span className="text-[#86868B] block">Books</span>
                  <span
                    className={`font-medium ${
                      row.booksBalanced ? 'text-[#30D158]' : 'text-[#FF453A]'
                    }`}
                  >
                    {row.booksBalanced ? 'Balanced' : 'Check'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setAuditPeriod('today');
                  setAuditPaymentFilter('all');
                  setAuditStoreId(row.storeId);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#0A84FF] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0077ED] transition-colors"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                Audit
              </button>
            </div>
          ))}
        </div>

        {/* Desktop & Tablet Store Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.06] text-[11px] font-medium text-[#86868B]">
                <th className="py-2.5 px-5">Store</th>
                <th className="py-2.5 px-3 text-right">Today</th>
                <th className="py-2.5 px-3 text-right">Cash Today</th>
                <th className="py-2.5 px-3 text-right">Est. Profit</th>
                <th className="py-2.5 px-3 text-right">Low Stock</th>
                <th className="py-2.5 px-3 text-right">Books</th>
                <th className="py-2.5 px-5 text-right">Audit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              {storeRows.map((row) => (
                <tr key={row.storeId} className="hover:bg-white/[0.02]">
                  <td className="py-2.5 px-5">
                    <div className="font-medium text-white text-sm">
                      {row.storeName}
                    </div>
                    <div className="text-[11px] text-[#86868B]">
                      {row.location}
                      {row.assistantManagerName
                        ? ` · Asst: ${row.assistantManagerName}`
                        : ''}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <span className="font-mono font-medium text-white tabular-nums">
                      {formatCurrency(row.todayRevenue, row.currency)}
                    </span>
                    <span className="block text-[11px] text-[#86868B] tabular-nums">
                      {row.todaySalesCount}{' '}
                      {row.todaySalesCount === 1 ? 'sale' : 'sales'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-[#A1A1A6] tabular-nums whitespace-nowrap">
                    {formatCurrency(row.cashToday, row.currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <span className="font-mono text-[#30D158] tabular-nums">
                      {formatCurrency(row.estimatedProfit, row.currency)}
                    </span>
                    <span className="block text-[11px] text-[#86868B] tabular-nums">
                      {row.marginPercent}% margin
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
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
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <span
                      className={`font-medium ${
                        row.booksBalanced
                          ? 'text-[#30D158]'
                          : 'text-[#FF453A]'
                      }`}
                    >
                      {row.booksBalanced ? 'Balanced' : 'Check'}
                    </span>
                  </td>
                  <td className="py-2.5 px-5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => {
                        setAuditPeriod('today');
                        setAuditPaymentFilter('all');
                        setAuditStoreId(row.storeId);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A84FF] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0077ED] transition-colors"
                    >
                      <ClipboardCheck className="h-3.5 w-3.5" />
                      Audit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Payment Mix, Category Breakdown & Staff Sales Contribution — compact side-by-side on mobile */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-6">
        <section className="col-span-2 lg:col-span-1 rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-6 space-y-2.5 sm:space-y-4">
          <div>
            <h2 className="text-xs sm:text-sm font-display font-semibold text-white">
              Payment Channels Today
            </h2>
            <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
              {isMultiStore
                ? 'Cash vs mobile money across all stores'
                : `Cash vs mobile money at ${singleStoreName}`}
            </p>
          </div>
          <div className="grid grid-cols-3 lg:grid-cols-1 gap-2 sm:gap-3 pt-0.5">
            <div className="rounded-xl border border-white/[0.06] bg-black/40 p-2.5 sm:px-4 sm:py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-0.5">
              <span className="text-[10px] sm:text-xs text-[#86868B]">Cash</span>
              <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums truncate">
                {formatCurrency(paymentBreakdown.cash, defaultCurrency)}
              </span>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-black/40 p-2.5 sm:px-4 sm:py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-0.5">
              <span className="text-[10px] sm:text-xs text-[#86868B]">MTN MoMo</span>
              <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums truncate">
                {formatCurrency(paymentBreakdown.mtn, defaultCurrency)}
              </span>
            </div>
            <div className="rounded-xl border border-white/[0.06] bg-black/40 p-2.5 sm:px-4 sm:py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-0.5">
              <span className="text-[10px] sm:text-xs text-[#86868B]">Airtel</span>
              <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums truncate">
                {formatCurrency(paymentBreakdown.airtel, defaultCurrency)}
              </span>
            </div>
          </div>
        </section>

        <section className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-6 space-y-2.5 sm:space-y-4">
          <div>
            <h2 className="text-xs sm:text-sm font-display font-semibold text-white truncate">
              {isMultiStore ? 'Top Categories' : 'Top Categories'}
            </h2>
            <p className="text-[10px] sm:text-xs text-[#86868B] mt-0.5 truncate">
              Revenue by category
            </p>
          </div>
          {categoryBreakdown.length === 0 ? (
            <p className="text-[11px] sm:text-xs text-[#86868B] py-3">
              No sales yet.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {categoryBreakdown.map((cat) => (
                <div
                  key={cat.category}
                  className="py-2 flex items-center justify-between gap-1.5 text-[11px] sm:text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-white truncate block">
                      {cat.category}
                    </span>
                    <span className="text-[10px] sm:text-[11px] text-[#86868B] tabular-nums">
                      {cat.units} units
                    </span>
                  </div>
                  <span className="font-mono font-medium text-white tabular-nums shrink-0">
                    {formatCurrency(cat.revenue, defaultCurrency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-6 space-y-2.5 sm:space-y-4">
          <div>
            <h2 className="text-xs sm:text-sm font-display font-semibold text-white truncate">
              Staff Performance
            </h2>
            <p className="text-[10px] sm:text-xs text-[#86868B] mt-0.5 truncate">
              {isMultiStore
                ? 'Top cashiers today'
                : `Today at ${singleStoreName}`}
            </p>
          </div>
          {staffPerformanceToday.length === 0 ? (
            <p className="text-[11px] sm:text-xs text-[#86868B] py-3">
              No staff sales today.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {staffPerformanceToday.slice(0, 6).map((sp) => (
                <div
                  key={sp.key}
                  className="py-2 flex items-center justify-between text-[11px] sm:text-xs gap-1.5"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-white block truncate">
                      {sp.name}
                    </span>
                    <span className="text-[10px] sm:text-[11px] text-[#86868B] tabular-nums truncate block">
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
