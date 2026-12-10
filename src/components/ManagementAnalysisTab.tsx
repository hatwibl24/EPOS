import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Plus,
  X,
} from 'lucide-react';
import {
  ActivityLogType,
  ExpenseCategory,
  ExpenseRecord,
  ExpenseSource,
  SaleRecord,
  StoreWorkspace,
} from '../types/pos';
import {
  formatCurrency,
  formatDateTime,
  formatShortDayDateTime,
  isSameDay,
} from '../utils/format';
import { ReceiptModal } from './ReceiptModal';
import {
  getSaleCostTotal,
  getSaleNetTotal,
  getSalePaymentAllocations,
  resolveCanonicalStaffId,
  sortSalesNewestFirst,
} from '../utils/posStoreHelpers';

export type AnalysisDateRange = 'today' | '7d' | '30d' | 'all';

const DATE_RANGE_OPTIONS: Array<{
  id: AnalysisDateRange;
  label: string;
  shortLabel: string;
  periodDesc: string;
}> = [
  { id: 'today', label: 'Today', shortLabel: 'Today', periodDesc: 'today' },
  { id: '7d', label: '7 Days', shortLabel: '7 Days', periodDesc: 'last 7 days' },
  { id: '30d', label: '30 Days', shortLabel: '30 Days', periodDesc: 'last 30 days' },
  { id: 'all', label: 'All Time', shortLabel: 'All Time', periodDesc: 'all time' },
];

function isWithinAnalysisDateRange(
  isoString: string,
  range: AnalysisDateRange,
  now: Date = new Date()
): boolean {
  if (range === 'all') return true;
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return false;
  if (range === 'today') {
    return isSameDay(isoString, now);
  }
  const daysBack = range === '7d' ? 6 : 29;
  const start = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - daysBack,
    0,
    0,
    0,
    0
  );
  return d.getTime() >= start.getTime();
}

interface StoreAnalysisRow {
  storeId: string;
  storeName: string;
  location: string;
  currency: string;
  periodRevenue: number;
  estGrossProfit: number;
  periodExpenses: number;
  netProfit: number;
  marginPercent: number;
  periodSalesCount: number;
  cashInRange: number;
  momoInRange: number;
  lowStockCount: number;
  stockValueRetail: number;
  booksBalanced: boolean;
  mismatchCount: number;
  assistantManagerName: string | null;
}

interface ManagementAnalysisTabProps {
  stores: StoreWorkspace[];
  defaultCurrency: string;
  recorderName?: string;
  onAddExpense?: (
    expense: Omit<ExpenseRecord, 'id' | 'createdAt'>,
    targetStoreId?: string
  ) => void;
}

export const ManagementAnalysisTab: React.FC<ManagementAnalysisTabProps> = ({
  stores,
  defaultCurrency,
  recorderName = 'Manager',
  onAddExpense,
}) => {
  const [dateRange, setDateRange] = useState<AnalysisDateRange>('today');
  const [auditStoreId, setAuditStoreId] = useState<string | null>(null);
  const [auditPeriod, setAuditPeriod] = useState<'today' | 'all'>('today');
  const [auditPaymentFilter, setAuditPaymentFilter] = useState<
    'all' | 'Cash' | 'Mobile Money' | 'Card' | 'Credit'
  >('all');
  const [inspectedReceipt, setInspectedReceipt] = useState<SaleRecord | null>(
    null
  );
  const [activityTypeFilter, setActivityTypeFilter] = useState<
    'all' | ActivityLogType
  >('all');
  const [activitySearch, setActivitySearch] = useState('');

  // Fallback local expenses state when parent callback is not wired
  const [localExpensesByStore, setLocalExpensesByStore] = useState<
    Array<{ storeId: string; expense: ExpenseRecord }>
  >([]);

  // Quick "+ Log Expense" modal state
  const [showLogExpenseModal, setShowLogExpenseModal] = useState(false);
  const [expenseStoreId, setExpenseStoreId] = useState<string>(
    stores[0]?.id ?? ''
  );
  const [expenseCategory, setExpenseCategory] =
    useState<ExpenseCategory>('Utilities / Yaka');
  const [expenseDescription, setExpenseDescription] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expensePaidFrom, setExpensePaidFrom] =
    useState<ExpenseSource>('Cash Drawer');
  const [expenseFormError, setExpenseFormError] = useState('');

  const isMultiStore = stores.length > 1;
  const activeRangeMeta =
    DATE_RANGE_OPTIONS.find((opt) => opt.id === dateRange) ??
    DATE_RANGE_OPTIONS[0];

  // Unified expenses lookup per store (persisted store.expenses + local fallback)
  const getStoreExpensesForRange = (st: StoreWorkspace): ExpenseRecord[] => {
    const persisted = st.expenses ?? [];
    const fallback = localExpensesByStore
      .filter((entry) => entry.storeId === st.id)
      .map((entry) => entry.expense);
    return [...persisted, ...fallback].filter((exp) =>
      isWithinAnalysisDateRange(exp.createdAt, dateRange)
    );
  };

  // Overview analytics for 1 or N owned stores strictly filtered by dateRange
  const storeRows = useMemo<StoreAnalysisRow[]>(() => {
    return stores.map((st) => {
      const periodSales = st.sales.filter((s) =>
        isWithinAnalysisDateRange(s.createdAt, dateRange)
      );
      let periodRevenue = 0;
      let cashInRange = 0;
      let momoInRange = 0;

      const productById = new Map(st.products.map((p) => [p.id, p]));

      let totalCostOfSales = 0;
      let mismatchCount = 0;

      for (const sale of periodSales) {
        if (sale.status === 'Voided') continue;
        const net = getSaleNetTotal(sale);
        const allocs = getSalePaymentAllocations(sale);
        periodRevenue += net;
        for (const sp of allocs) {
          if (sp.method === 'Cash') cashInRange += sp.amount;
          else if (sp.method === 'Mobile Money') momoInRange += sp.amount;
        }

        const expectedChange = Math.max(
          0,
          sale.amountTendered - sale.totalAmount
        );
        if (
          sale.amountTendered < sale.totalAmount ||
          Math.abs(expectedChange - sale.changeDue) > 1
        ) {
          mismatchCount += 1;
        }
        totalCostOfSales += getSaleCostTotal(sale, productById);
      }

      const estGrossProfit = Math.max(
        0,
        periodRevenue - totalCostOfSales
      );
      const storeExpensesList = getStoreExpensesForRange(st);
      const periodExpenses = storeExpensesList.reduce(
        (sum, exp) => sum + exp.amount,
        0
      );
      const netProfit = estGrossProfit - periodExpenses;
      const marginPercent =
        periodRevenue > 0 ? Math.round((netProfit / periodRevenue) * 100) : 0;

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
        periodRevenue,
        estGrossProfit,
        periodExpenses,
        netProfit,
        marginPercent,
        periodSalesCount: periodSales.length,
        cashInRange,
        momoInRange,
        lowStockCount: lowStockProducts.length,
        stockValueRetail,
        booksBalanced: mismatchCount === 0,
        mismatchCount,
        assistantManagerName: st.assistantManagers?.[0]?.fullName ?? null,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stores, dateRange, localExpensesByStore]);

  const summaryMetrics = useMemo(() => {
    const totalRevenue = storeRows.reduce((s, r) => s + r.periodRevenue, 0);
    const totalExpenses = storeRows.reduce((s, r) => s + r.periodExpenses, 0);
    const estGrossProfit = storeRows.reduce((s, r) => s + r.estGrossProfit, 0);
    const netProfit = estGrossProfit - totalExpenses;
    const lowStockCount = storeRows.reduce((s, r) => s + r.lowStockCount, 0);
    const totalSalesCount = storeRows.reduce(
      (s, r) => s + r.periodSalesCount,
      0
    );
    const stockValueRetail = storeRows.reduce(
      (s, r) => s + r.stockValueRetail,
      0
    );
    const expensesCount = stores.reduce(
      (count, st) => count + getStoreExpensesForRange(st).length,
      0
    );
    const netMarginPct =
      totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 100) : 0;

    return {
      totalRevenue,
      totalExpenses,
      expensesCount,
      estGrossProfit,
      netProfit,
      netMarginPct,
      lowStockCount,
      totalSalesCount,
      stockValueRetail,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeRows, stores, dateRange, localExpensesByStore]);

  const paymentChannels = useMemo(() => {
    let cash = 0;
    let mtn = 0;
    let airtel = 0;
    let card = 0;
    let credit = 0;
    for (const st of stores) {
      for (const sale of st.sales) {
        if (!isWithinAnalysisDateRange(sale.createdAt, dateRange)) continue;
        const allocs = getSalePaymentAllocations(sale);
        for (const sp of allocs) {
          if (sp.method === 'Cash') cash += sp.amount;
          else if (sp.method === 'Card') card += sp.amount;
          else if (sp.method === 'Credit') credit += sp.amount;
          else if (sp.method === 'Mobile Money') {
            if (
              sp.mobileMoneyProvider === 'Airtel Money' ||
              (!sp.mobileMoneyProvider && sale.mobileMoneyProvider === 'Airtel Money')
            ) {
              airtel += sp.amount;
            } else {
              mtn += sp.amount;
            }
          }
        }
      }
    }
    const grandTotal = cash + mtn + airtel + card + credit;
    const rows = [
      { id: 'cash', label: 'Cash', amount: cash, color: '#30D158' },
      { id: 'mtn', label: 'MTN MoMo', amount: mtn, color: '#FFCC00' },
      { id: 'airtel', label: 'Airtel', amount: airtel, color: '#FF453A' },
      { id: 'card', label: 'Bank Card', amount: card, color: '#0A84FF' },
      ...(credit > 0
        ? [{ id: 'credit', label: 'Credit', amount: credit, color: '#FF9F0A' }]
        : []),
    ];
    return rows.map((row) => ({
      ...row,
      sharePct:
        grandTotal > 0 ? Math.round((row.amount / grandTotal) * 100) : 0,
    }));
  }, [stores, dateRange]);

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
        if (!isWithinAnalysisDateRange(sale.createdAt, dateRange)) continue;
        if (sale.status === 'Voided') continue;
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
  }, [stores, dateRange]);

  const staffPerformance = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        storeName: string;
        sales: number;
        revenue: number;
      }
    >();
    for (const st of stores) {
      for (const sale of st.sales) {
        if (!isWithinAnalysisDateRange(sale.createdAt, dateRange)) continue;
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
        prev.revenue += getSaleNetTotal(sale);
        map.set(k, prev);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [stores, dateRange]);

  const filteredActivityLogs = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return stores
      .flatMap((st) =>
        (st.activityLog ?? []).map((entry) => ({
          ...entry,
          storeName: st.storeConfig.storeName,
        }))
      )
      .filter((entry) => {
        if (!isWithinAnalysisDateRange(entry.createdAt, dateRange)) return false;
        if (
          activityTypeFilter !== 'all' &&
          entry.type !== activityTypeFilter
        ) {
          return false;
        }
        if (!q) return true;
        return (
          entry.summary.toLowerCase().includes(q) ||
          entry.actorName.toLowerCase().includes(q) ||
          (entry.branchName ?? '').toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }, [stores, dateRange, activityTypeFilter, activitySearch]);

  // Slow-Moving / Dead Stock: up to 5 in-stock products with lowest units sold in selected dateRange
  const slowMovingStock = useMemo(() => {
    const items: Array<{
      key: string;
      productName: string;
      storeName: string;
      currency: string;
      stockQty: number;
      unitsSold: number;
      tiedUpValue: number;
    }> = [];

    for (const st of stores) {
      const unitsByProductId = new Map<string, number>();
      const unitsByName = new Map<string, number>();

      for (const sale of st.sales) {
        if (!isWithinAnalysisDateRange(sale.createdAt, dateRange)) continue;
        if (sale.status === 'Voided') continue;
        for (const item of sale.items) {
          if (item.productId) {
            unitsByProductId.set(
              item.productId,
              (unitsByProductId.get(item.productId) ?? 0) + item.quantity
            );
          }
          const norm = item.name.trim().toLowerCase();
          unitsByName.set(norm, (unitsByName.get(norm) ?? 0) + item.quantity);
        }
      }

      for (const prod of st.products) {
        const stockQty = st.branches.reduce(
          (sum, b) => sum + (prod.stockByBranch[b.id] ?? 0),
          0
        );
        if (stockQty <= 0) continue;

        const unitsSold =
          unitsByProductId.get(prod.id) ??
          unitsByName.get(prod.name.trim().toLowerCase()) ??
          0;
        const unitValuation =
          prod.costPrice > 0 ? prod.costPrice : prod.sellingPrice;
        items.push({
          key: `${st.id}:${prod.id}`,
          productName: prod.name,
          storeName: st.storeConfig.storeName,
          currency: st.storeConfig.currency,
          stockQty,
          unitsSold,
          tiedUpValue: stockQty * unitValuation,
        });
      }
    }

    return items
      .sort((a, b) => {
        if (a.unitsSold !== b.unitsSold) return a.unitsSold - b.unitsSold;
        return b.tiedUpValue - a.tiedUpValue;
      })
      .slice(0, 5);
  }, [stores, dateRange]);

  const openLogExpenseModal = () => {
    setExpenseStoreId(stores[0]?.id ?? '');
    setExpenseCategory('Utilities / Yaka');
    setExpenseDescription('');
    setExpenseAmount('');
    setExpensePaidFrom('Cash Drawer');
    setExpenseFormError('');
    setShowLogExpenseModal(true);
  };

  const handleLogExpenseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetStore =
      stores.find((st) => st.id === expenseStoreId) ?? stores[0];
    if (!targetStore) {
      setExpenseFormError('No store available.');
      return;
    }
    const amt = Math.round(Number(expenseAmount));
    if (!Number.isFinite(amt) || amt <= 0) {
      setExpenseFormError('Enter a valid expense amount.');
      return;
    }
    const desc = expenseDescription.trim() || expenseCategory;
    const targetBranch = targetStore.branches[0];

    if (onAddExpense) {
      onAddExpense(
        {
          category: expenseCategory,
          description: desc,
          amount: amt,
          paidFrom: expensePaidFrom,
          branchId: targetBranch?.id ?? '',
          branchName: targetStore.storeConfig.storeName,
          recordedBy: recorderName,
        },
        targetStore.id
      );
    } else {
      const localRecord: ExpenseRecord = {
        id: `local-exp-${Date.now()}`,
        branchId: targetBranch?.id ?? '',
        branchName: targetStore.storeConfig.storeName,
        description: desc,
        category: expenseCategory,
        amount: amt,
        paidFrom: expensePaidFrom,
        recordedBy: recorderName,
        createdAt: new Date().toISOString(),
      };
      setLocalExpensesByStore((prev) => [
        { storeId: targetStore.id, expense: localRecord },
        ...prev,
      ]);
    }
    setShowLogExpenseModal(false);
  };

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
      const allocs = getSalePaymentAllocations(sale);
      const netCashCol = allocs
        .filter((sp) => sp.method === 'Cash')
        .reduce((s, sp) => s + sp.amount, 0);
      const momoCol = allocs
        .filter((sp) => sp.method === 'Mobile Money')
        .reduce((s, sp) => s + sp.amount, 0);

      return {
        sale,
        isBalanced,
        cashTenderedCol:
          netCashCol > 0 ? sale.amountTendered : 0,
        changeGivenCol: netCashCol > 0 ? sale.changeDue : 0,
        netCashCol,
        momoCol,
      };
    });

    for (const sale of periodSales) {
      if (sale.status === 'Voided') continue;
      const expectedChange = Math.max(0, sale.amountTendered - sale.totalAmount);
      if (
        sale.amountTendered < sale.totalAmount ||
        Math.abs(expectedChange - sale.changeDue) > 1
      ) {
        mismatchCount += 1;
      }

      const allocs = getSalePaymentAllocations(sale);
      let saleCash = 0;
      let saleMomo = 0;
      for (const sp of allocs) {
        if (sp.method === 'Cash') {
          cashSalesTotal += sp.amount;
          saleCash += sp.amount;
        } else if (sp.method === 'Mobile Money') {
          saleMomo += sp.amount;
          const prov = sp.mobileMoneyProvider ?? sale.mobileMoneyProvider;
          if (prov === 'MTN MoMo') mtnTotal += sp.amount;
          else if (prov === 'Airtel Money') airtelTotal += sp.amount;
          else otherMomoTotal += sp.amount;
        }
      }
      if (saleCash > 0) {
        cashTenderedSum += sale.amountTendered;
        changeGivenSum += sale.changeDue;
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
      workerEntry.totalRevenue += getSaleNetTotal(sale);
      if (saleCash > 0) {
        workerEntry.cashTendered += sale.amountTendered;
        workerEntry.changeGiven += sale.changeDue;
        workerEntry.netCashInDrawer += saleCash;
      }
      if (saleMomo > 0) {
        workerEntry.momoCollected += saleMomo;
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
      });
      totalCostOfGoods += getSaleCostTotal(sale, prodById);
    }

    const totalRevenue = periodSales.reduce(
      (sum, s) => sum + getSaleNetTotal(s),
      0
    );
    const grossProfit = Math.max(0, totalRevenue - totalCostOfGoods);
    const momoTotal = mtnTotal + airtelTotal + otherMomoTotal;

    const ledgerTotals = ledgerRows.reduce(
      (acc, r) => ({
        cashTendered: acc.cashTendered + r.cashTenderedCol,
        changeGiven: acc.changeGiven + r.changeGivenCol,
        netCash: acc.netCash + r.netCashCol,
        momo: acc.momo + r.momoCol,
        total: acc.total + getSaleNetTotal(r.sale),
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
      <section className="space-y-5 sm:space-y-8 pb-28">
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
    <section className="space-y-5 sm:space-y-7 pb-28">
      {/* Header + Segmented Date Filter */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 sm:gap-4">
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

        <div
          role="group"
          aria-label="Analysis date filter"
          className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#141416] border border-white/[0.08] self-start lg:self-auto"
        >
          {DATE_RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setDateRange(opt.id)}
              aria-pressed={dateRange === opt.id}
              className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                dateRange === opt.id
                  ? 'bg-[#2C2C2E] text-white shadow-sm'
                  : 'text-[#86868B] hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Top 4 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {/* 1. Total Revenue */}
        <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
            Total Revenue
          </p>
          <p className="text-lg sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2 truncate">
            {formatCurrency(summaryMetrics.totalRevenue, defaultCurrency)}
          </p>
          <p className="text-[11px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
            {formatCurrency(summaryMetrics.totalRevenue, defaultCurrency)} ·{' '}
            {summaryMetrics.totalSalesCount}{' '}
            {summaryMetrics.totalSalesCount === 1 ? 'sale' : 'sales'} ·{' '}
            {stores.length} {stores.length === 1 ? 'store' : 'stores'}
          </p>
        </div>

        {/* 2. Total Expenses */}
        <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
              Total Expenses
            </p>
            <button
              type="button"
              onClick={openLogExpenseModal}
              className="inline-flex items-center gap-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] px-2 py-1 text-[10px] sm:text-[11px] font-medium text-[#0A84FF] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3 w-3" />
              Log Expense
            </button>
          </div>
          <p className="text-lg sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2 truncate">
            {formatCurrency(summaryMetrics.totalExpenses, defaultCurrency)}
          </p>
          <p className="text-[11px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
            {summaryMetrics.expensesCount}{' '}
            {summaryMetrics.expensesCount === 1 ? 'entry' : 'entries'} ·{' '}
            {activeRangeMeta.shortLabel}
          </p>
        </div>

        {/* 3. Net Profit */}
        <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
            Net Profit
          </p>
          <p
            className="text-lg sm:text-2xl font-display font-semibold tabular-nums mt-1.5 sm:mt-2 truncate"
            style={{
              color: summaryMetrics.netProfit < 0 ? '#FF453A' : '#10B981',
            }}
          >
            {formatCurrency(summaryMetrics.netProfit, defaultCurrency)}
          </p>
          <p className="text-[11px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
            {summaryMetrics.netMarginPct}% net margin
          </p>
        </div>

        {/* 4. Inventory Value */}
        <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
          <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
            Inventory Value
          </p>
          <p className="text-lg sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2 truncate">
            {formatCurrency(summaryMetrics.stockValueRetail, defaultCurrency)}
          </p>
          <p
            className={`text-[11px] sm:text-xs tabular-nums mt-1 sm:mt-1.5 truncate ${
              summaryMetrics.lowStockCount > 0
                ? 'text-[#FF9F0A]'
                : 'text-[#30D158]'
            }`}
          >
            {summaryMetrics.lowStockCount} low-stock alerts
          </p>
        </div>
      </div>

      {/* Store Performance & Audits Table */}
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

        {/* Mobile Compact Store Audit Cards */}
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
                  {formatCurrency(row.periodRevenue, row.currency)}
                </p>
                <p className="text-[10px] text-[#86868B] tabular-nums">
                  {row.periodSalesCount}{' '}
                  {row.periodSalesCount === 1 ? 'sale' : 'sales'} ·{' '}
                  {activeRangeMeta.periodDesc}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-white/[0.06] text-[10px]">
                <div className="min-w-0">
                  <span className="text-[#86868B] block">Est. Profit</span>
                  <span className="font-mono text-[#30D158] tabular-nums truncate block">
                    {formatCurrency(row.estGrossProfit, row.currency)}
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
                  setAuditPeriod(dateRange === 'today' ? 'today' : 'all');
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
                <th className="py-2.5 px-3 text-right">
                  {activeRangeMeta.shortLabel}
                </th>
                <th className="py-2.5 px-3 text-right">Cash</th>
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
                      {formatCurrency(row.periodRevenue, row.currency)}
                    </span>
                    <span className="block text-[11px] text-[#86868B] tabular-nums">
                      {row.periodSalesCount}{' '}
                      {row.periodSalesCount === 1 ? 'sale' : 'sales'}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-[#A1A1A6] tabular-nums whitespace-nowrap">
                    {formatCurrency(row.cashInRange, row.currency)}
                  </td>
                  <td className="py-2.5 px-3 text-right whitespace-nowrap">
                    <span className="font-mono text-[#30D158] tabular-nums">
                      {formatCurrency(row.estGrossProfit, row.currency)}
                    </span>
                    <span className="block text-[11px] text-[#86868B] tabular-nums">
                      {row.marginPercent}% net margin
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
                        setAuditPeriod(dateRange === 'today' ? 'today' : 'all');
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

      {/* Payment Channels Card (with percentage shares & visual progress bars) */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4 sm:p-6 space-y-3 sm:space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-display font-semibold text-white">
              Payment Channels ({activeRangeMeta.shortLabel})
            </h2>
            <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
              {isMultiStore
                ? 'Channel split across all stores'
                : `Channel split at ${singleStoreName}`}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {paymentChannels.map((ch) => (
            <div
              key={ch.id}
              className="rounded-xl border border-white/[0.06] bg-black/40 p-3.5 space-y-2.5"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-medium text-[#A1A1A6]">
                  {ch.label}
                </span>
                <div className="flex items-baseline gap-1.5 text-right shrink-0">
                  <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums">
                    {formatCurrency(ch.amount, defaultCurrency)}
                  </span>
                  <span className="font-mono text-[11px] text-[#86868B] tabular-nums">
                    {ch.sharePct}%
                  </span>
                </div>
              </div>
              <div
                aria-label={`${ch.label} share ${ch.sharePct}%`}
                className="h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden"
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${ch.sharePct}%`,
                    backgroundColor: ch.color,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Bottom Grid: Top Categories, Staff Performance, and Slow-Moving / Dead Stock */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 sm:gap-6">
        <section className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4 sm:p-6 space-y-3 sm:space-y-4">
          <div>
            <h2 className="text-sm font-display font-semibold text-white truncate">
              Top Categories
            </h2>
            <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5 truncate">
              Revenue by category ({activeRangeMeta.periodDesc})
            </p>
          </div>
          {categoryBreakdown.length === 0 ? (
            <p className="text-xs text-[#86868B] py-3">
              No category sales in {activeRangeMeta.periodDesc}.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {categoryBreakdown.map((cat) => (
                <div
                  key={cat.category}
                  className="py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-white truncate block">
                      {cat.category}
                    </span>
                    <span className="text-[11px] text-[#86868B] tabular-nums">
                      {cat.units} {cat.units === 1 ? 'unit' : 'units'}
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

        <section className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4 sm:p-6 space-y-3 sm:space-y-4">
          <div>
            <h2 className="text-sm font-display font-semibold text-white truncate">
              Staff Performance
            </h2>
            <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5 truncate">
              {isMultiStore
                ? `Top cashiers (${activeRangeMeta.periodDesc})`
                : `${activeRangeMeta.shortLabel} at ${singleStoreName}`}
            </p>
          </div>
          {staffPerformance.length === 0 ? (
            <p className="text-xs text-[#86868B] py-3">
              No staff sales in {activeRangeMeta.periodDesc}.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {staffPerformance.slice(0, 6).map((sp) => (
                <div
                  key={sp.key}
                  className="py-2.5 flex items-center justify-between text-xs gap-2"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-white block truncate">
                      {sp.name}
                    </span>
                    <span className="text-[11px] text-[#86868B] tabular-nums truncate block">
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

        {/* Slow-Moving / Dead Stock */}
        <section
          aria-label="Slow-Moving / Dead Stock"
          className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4 sm:p-6 space-y-3 sm:space-y-4"
        >
          <div>
            <h2 className="text-sm font-display font-semibold text-white truncate">
              Slow-Moving / Dead Stock
            </h2>
            <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5 truncate">
              Lowest units sold ({activeRangeMeta.periodDesc}) · tied-up value
            </p>
          </div>
          {slowMovingStock.length === 0 ? (
            <p className="text-xs text-[#86868B] py-3">
              No in-stock products available.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {slowMovingStock.map((item) => (
                <div
                  key={item.key}
                  className="py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-white truncate block">
                      {item.productName}
                    </span>
                    <span className="text-[11px] text-[#86868B] tabular-nums truncate block">
                      <span
                        className={
                          item.unitsSold === 0
                            ? 'text-[#FF9F0A] font-medium'
                            : 'text-[#86868B]'
                        }
                      >
                        {item.unitsSold} sold
                      </span>{' '}
                      · {item.stockQty} left
                      {isMultiStore ? ` · ${item.storeName}` : ''}
                    </span>
                  </div>
                  <span className="font-mono font-medium text-[#FF9F0A] tabular-nums shrink-0">
                    {formatCurrency(item.tiedUpValue, item.currency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Filterable Activity Log */}
      <section
        aria-label="Store Activity Log"
        className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden"
      >
        <div className="px-4 sm:px-6 py-4 border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-display font-semibold text-white">
              Activity &amp; Audit Log
            </h2>
            <p className="text-xs text-[#86868B] mt-0.5">
              Voids, shifts, cash drops, stock counts, and credit collections
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={activitySearch}
              onChange={(e) => setActivitySearch(e.target.value)}
              placeholder="Search staff or summary..."
              aria-label="Search activity log"
              className="rounded-xl bg-black border border-white/[0.1] px-3 py-1.5 text-xs text-white placeholder:text-[#6E6E73]"
            />
            <select
              aria-label="Filter activity log by event type"
              value={activityTypeFilter}
              onChange={(e) =>
                setActivityTypeFilter(
                  e.target.value as 'all' | ActivityLogType
                )
              }
              className="rounded-xl bg-black border border-white/[0.1] px-3 py-1.5 text-xs text-white"
            >
              <option value="all">All Events</option>
              <option value="void">Voids</option>
              <option value="refund">Refunds</option>
              <option value="shift">Shifts</option>
              <option value="cash_movement">Cash Movements</option>
              <option value="stock">Stock</option>
              <option value="credit">Credit</option>
              <option value="sale">Sales</option>
            </select>
          </div>
        </div>
        {filteredActivityLogs.length === 0 ? (
          <p className="p-6 text-center text-xs text-[#86868B]">
            No activity matches the selected filters.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.06] max-h-96 overflow-y-auto">
            {filteredActivityLogs.slice(0, 30).map((entry) => (
              <div
                key={entry.id}
                className="px-4 sm:px-6 py-3 flex items-start justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase bg-white/[0.08] text-[#A1A1A6]">
                      {entry.type.replace('_', ' ')}
                    </span>
                    <span className="font-medium text-white">
                      {entry.summary}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#86868B] mt-0.5">
                    {entry.actorName} ({entry.actorRole}) · {entry.branchName}
                    {entry.details ? ` · ${entry.details}` : ''}
                  </p>
                </div>
                <span className="text-[11px] text-[#86868B] tabular-nums shrink-0">
                  {formatShortDayDateTime(entry.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Quick Log Expense Modal */}
      {showLogExpenseModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ma-log-expense-title"
        >
          <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/[0.08] shrink-0">
              <div>
                <h2
                  id="ma-log-expense-title"
                  className="text-base font-semibold text-white"
                >
                  Log Expense
                </h2>
                <p className="text-xs text-[#86868B] mt-0.5">
                  Record Yaka, transport, or stock restock expenses
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLogExpenseModal(false)}
                aria-label="Close log expense dialog"
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleLogExpenseSubmit}
              className="p-5 sm:p-6 space-y-4 overflow-y-auto"
            >
              {isMultiStore && (
                <div>
                  <label
                    htmlFor="ma-exp-store"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Store
                  </label>
                  <select
                    id="ma-exp-store"
                    value={expenseStoreId}
                    onChange={(e) => setExpenseStoreId(e.target.value)}
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                  >
                    {stores.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.storeConfig.storeName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <span className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
                  Category
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      'Utilities / Yaka',
                      'Delivery / Boda',
                      'Stock Restock',
                      'Staff / Lunch',
                      'Supplies',
                      'Other',
                    ] as ExpenseCategory[]
                  ).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setExpenseCategory(cat)}
                      className={`rounded-xl border px-3 py-2 text-xs font-medium text-left transition-colors ${
                        expenseCategory === cat
                          ? 'border-[#0A84FF] bg-[#0A84FF]/15 text-white'
                          : 'border-white/[0.08] bg-black/40 text-[#A1A1A6] hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="ma-exp-desc"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Description
                </label>
                <input
                  id="ma-exp-desc"
                  type="text"
                  value={expenseDescription}
                  onChange={(e) => setExpenseDescription(e.target.value)}
                  placeholder="e.g. Yaka electricity token or boda transport"
                  className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="ma-exp-amount"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Amount ({defaultCurrency})
                  </label>
                  <input
                    id="ma-exp-amount"
                    type="number"
                    min={1}
                    value={expenseAmount}
                    onChange={(e) => setExpenseAmount(e.target.value)}
                    placeholder="15000"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="ma-exp-source"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Paid From
                  </label>
                  <select
                    id="ma-exp-source"
                    value={expensePaidFrom}
                    onChange={(e) =>
                      setExpensePaidFrom(e.target.value as ExpenseSource)
                    }
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                  >
                    <option value="Cash Drawer">Cash Drawer</option>
                    <option value="Mobile Money">Mobile Money</option>
                    <option value="Bank / Other">Bank / Other</option>
                  </select>
                </div>
              </div>

              {expenseFormError && (
                <p className="text-xs font-medium text-[#FF453A]">
                  {expenseFormError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setShowLogExpenseModal(false)}
                  className="rounded-xl px-4 py-2 text-sm font-medium text-[#A1A1A6] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED]"
                >
                  Save Expense
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
