import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock,
  LogOut,
  MessageSquarePlus,
  PackagePlus,
  PackageSearch,
  Search,
  Settings,
  ShieldAlert,
  UserCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  AppTheme,
  ApprovalRequest,
  AssistantManager,
  Branch,
  CashMovement,
  CreditEntry,
  CreditRepayment,
  Customer,
  ExpenseCategory,
  ExpenseRecord,
  HandoverNote,
  ItemRequest,
  PaymentMethod,
  Product,
  RefundLineItem,
  RestockRequest,
  SaleRecord,
  Shift,
  StockCount,
  StockCountLine,
  Worker,
  WorkerRole,
} from '../types/pos';
import {
  formatCurrency,
  formatShortDayDateTime,
  formatTime,
  isSameDay,
} from '../utils/format';
import { ReceiptModal } from './ReceiptModal';
import { BrandMark } from './BrandMark';
import { SalesTimelineSection } from './SalesTimelineSection';
import { PinModal } from './PinModal';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { VoidRefundModal } from './VoidRefundModal';
import { ShiftReportModal } from './ShiftViews';
import { CreditLedgerPanel } from './CreditCustomersView';
import {
  areSameStaffMember,
  computeShiftLiveSummary,
  getSaleNetTotal,
  getSalePaymentAllocations,
  resolveCanonicalStaffId,
  sortSalesNewestFirst,
} from '../utils/posStoreHelpers';

type AssistantDashboardTab =
  | 'progress'
  | 'approvals'
  | 'inventory'
  | 'cash'
  | 'sales'
  | 'settings';

type InventorySubView =
  | 'levels'
  | 'receive'
  | 'request-restock'
  | 'stock-count'
  | 'item-requests';

interface AssistantManagerDashboardProps {
  assistant: AssistantManager;
  branch: Branch;
  storeId?: string;
  products: Product[];
  sales: SaleRecord[];
  workers: Worker[];
  assistantManagers?: AssistantManager[];
  shifts?: Shift[];
  cashMovements?: CashMovement[];
  approvals?: ApprovalRequest[];
  customers?: Customer[];
  creditEntries?: CreditEntry[];
  creditRepayments?: CreditRepayment[];
  restockRequests?: RestockRequest[];
  itemRequests?: ItemRequest[];
  stockCounts?: StockCount[];
  handoverNotes?: HandoverNote[];
  expenses?: ExpenseRecord[];
  currency?: string;
  cameraScannerEnabled?: boolean;
  headerCenter?: React.ReactNode;
  theme?: AppTheme;
  onChangeTheme?: (theme: AppTheme) => void;
  onSignOut: () => void;
  onVerifyAuthorizerPin?: (
    pin: string,
    requesterId: string,
    requesterRole?: WorkerRole
  ) =>
    | { ok: true; approver: { id: string; name: string; role: WorkerRole } }
    | { ok: false; error: string };
  onResolveApprovalRequest?: (
    requestId: string,
    decision: 'Approved' | 'Rejected',
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => void;
  onProcessVoidOrRefund?: (params: {
    saleId: string;
    type: 'void' | 'refund';
    items: RefundLineItem[];
    method: PaymentMethod;
    reason: string;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
    approvedBy: { id: string; name: string; role: WorkerRole };
  }) => void;
  onReviewShift?: (
    shiftId: string,
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => void;
  onAddExpense?: (
    expense: Omit<ExpenseRecord, 'id' | 'createdAt'>,
    targetStoreId?: string
  ) => void;
  onRestockProduct?: (
    productName: string,
    productId: string,
    targetStoreId: string,
    branchId: string,
    quantityToAdd: number
  ) => void;
  onSubmitRestockRequest?: (params: {
    branchId: string;
    branchName: string;
    productId: string;
    productName: string;
    currentStock: number;
    requestedQty: number;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
  }) => void;
  onSubmitStockCount?: (params: {
    branchId: string;
    branchName: string;
    category: string;
    lines: StockCountLine[];
    countedBy: { id: string; name: string; role: WorkerRole };
  }) => void;
  onUpdateItemRequestStatus?: (
    requestId: string,
    status: 'Open' | 'Ordered' | 'Stocked'
  ) => void;
  onAddCustomer?: (params: {
    branchId: string;
    name: string;
    phone: string;
    note?: string;
  }) => Customer;
  onRecordCreditRepayment?: (params: {
    customerId: string;
    customerName: string;
    branchId: string;
    shiftId?: string;
    amount: number;
    method: 'Cash' | 'Mobile Money' | 'Card';
    mobileMoneyProvider?: string;
    collectedBy: { id: string; name: string; role: WorkerRole };
    note?: string;
  }) => CreditRepayment;
  onUpdateWorker?: (
    workerId: string,
    patch: Partial<Worker>,
    targetStoreId?: string
  ) => void;
  onAddHandoverNote?: (params: {
    branchId: string;
    author: { id: string; name: string; role: WorkerRole };
    note: string;
  }) => void;
}

export const AssistantManagerDashboard: React.FC<
  AssistantManagerDashboardProps
> = ({
  assistant,
  branch,
  storeId = '',
  products,
  sales,
  workers,
  assistantManagers = [],
  shifts = [],
  cashMovements = [],
  approvals = [],
  customers = [],
  creditEntries = [],
  creditRepayments = [],
  restockRequests = [],
  itemRequests = [],
  stockCounts = [],
  handoverNotes = [],
  expenses = [],
  currency = 'UGX',
  cameraScannerEnabled = true,
  headerCenter,
  theme = 'dark',
  onChangeTheme,
  onSignOut,
  onVerifyAuthorizerPin,
  onResolveApprovalRequest,
  onProcessVoidOrRefund,
  onReviewShift,
  onAddExpense,
  onRestockProduct,
  onSubmitRestockRequest,
  onSubmitStockCount,
  onUpdateItemRequestStatus,
  onAddCustomer,
  onRecordCreditRepayment,
  onUpdateWorker,
  onAddHandoverNote,
}) => {
  const [activeTab, setActiveTab] = useState<AssistantDashboardTab>('progress');
  const [inventorySubView, setInventorySubView] =
    useState<InventorySubView>('levels');
  const [inventorySearch, setInventorySearch] = useState('');
  const [inventoryFilter, setInventoryFilter] = useState<'all' | 'low'>('all');

  const [salesSearch, setSalesSearch] = useState('');
  const [salesWorkerFilter, setSalesWorkerFilter] = useState<string>('all');
  const [salesPaymentFilter, setSalesPaymentFilter] = useState<string>('all');
  const [selectedReceipt, setSelectedReceipt] = useState<SaleRecord | null>(
    null
  );
  const [voidTargetSale, setVoidTargetSale] = useState<SaleRecord | null>(null);

  // Approvals state
  const [approvalPinTarget, setApprovalPinTarget] =
    useState<ApprovalRequest | null>(null);

  // Receive Stock state
  const [receiveProductId, setReceiveProductId] = useState(
    () => products[0]?.id ?? ''
  );
  const [receiveQtyStr, setReceiveQtyStr] = useState('12');
  const [showReceiveScanner, setShowReceiveScanner] = useState(false);
  const [stockBanner, setStockBanner] = useState('');

  // Request Restock state
  const [reqProductId, setReqProductId] = useState(
    () => products[0]?.id ?? ''
  );
  const [reqQtyStr, setReqQtyStr] = useState('20');
  const [reqNote, setReqNote] = useState('');

  // Stock Count state
  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category))).sort(),
    [products]
  );
  const [countCategory, setCountCategory] = useState<string>(
    () => categories[0] ?? 'Beverages'
  );
  const [countedDrafts, setCountedDrafts] = useState<Record<string, string>>(
    {}
  );

  // Cash & Expense state
  const [inspectedShift, setInspectedShift] = useState<Shift | null>(null);
  const [expCategory, setExpCategory] =
    useState<ExpenseCategory>('Delivery / Boda');
  const [expAmountStr, setExpAmountStr] = useState('');
  const [expNote, setExpNote] = useState('');

  // Handover note input
  const [handoverNoteText, setHandoverNoteText] = useState('');

  // Staff PIN Reset state
  const [editingWorkerPinId, setEditingWorkerPinId] = useState<string | null>(
    null
  );
  const [newWorkerPin, setNewWorkerPin] = useState('');
  const [staffNotice, setStaffNotice] = useState('');

  const actorInfo = useMemo(
    () => ({
      id: assistant.workerId ?? assistant.id,
      name: assistant.fullName,
      role: 'Assistant Manager' as WorkerRole,
    }),
    [assistant]
  );

  // Branch scoped lists
  const branchSales = useMemo(
    () => sortSalesNewestFirst(sales.filter((s) => s.branchId === branch.id)),
    [sales, branch.id]
  );

  const branchApprovals = useMemo(
    () => approvals.filter((a) => a.branchId === branch.id),
    [approvals, branch.id]
  );
  const pendingApprovals = useMemo(
    () => branchApprovals.filter((a) => a.status === 'Pending'),
    [branchApprovals]
  );

  const branchShifts = useMemo(
    () =>
      [...shifts]
        .filter((s) => s.branchId === branch.id)
        .sort(
          (a, b) =>
            new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
        ),
    [shifts, branch.id]
  );

  const branchCustomers = useMemo(
    () => customers.filter((c) => c.branchId === branch.id),
    [customers, branch.id]
  );
  const branchCreditEntries = useMemo(
    () => creditEntries.filter((c) => c.branchId === branch.id),
    [creditEntries, branch.id]
  );
  const branchCreditRepayments = useMemo(
    () => creditRepayments.filter((r) => r.branchId === branch.id),
    [creditRepayments, branch.id]
  );

  const branchRestockRequests = useMemo(
    () => restockRequests.filter((r) => r.branchId === branch.id),
    [restockRequests, branch.id]
  );
  const branchItemRequests = useMemo(
    () => itemRequests.filter((ir) => ir.branchId === branch.id),
    [itemRequests, branch.id]
  );
  const branchStockCounts = useMemo(
    () => stockCounts.filter((sc) => sc.branchId === branch.id),
    [stockCounts, branch.id]
  );
  const branchHandoverNotes = useMemo(
    () => handoverNotes.filter((hn) => hn.branchId === branch.id),
    [handoverNotes, branch.id]
  );

  const allAssistants = useMemo(() => {
    const list = [...assistantManagers];
    if (!list.some((am) => am.id === assistant.id)) {
      list.push(assistant);
    }
    return list;
  }, [assistantManagers, assistant]);

  const todaysSales = useMemo(
    () => branchSales.filter((s) => isSameDay(s.createdAt)),
    [branchSales]
  );

  const branchWorkers = useMemo(
    () => workers.filter((w) => w.branchId === branch.id),
    [workers, branch.id]
  );

  const todaysMetrics = useMemo(() => {
    let revenue = 0;
    let cash = 0;
    let momo = 0;
    let units = 0;
    for (const s of todaysSales) {
      revenue += getSaleNetTotal(s);
      for (const sp of getSalePaymentAllocations(s)) {
        if (sp.method === 'Cash') cash += sp.amount;
        else if (sp.method === 'Mobile Money') momo += sp.amount;
      }
      if (s.status !== 'Voided') {
        units += s.items.reduce((sum, i) => sum + i.quantity, 0);
      }
    }
    return { revenue, cash, momo, units };
  }, [todaysSales]);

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

  // Staff progress ("Sales from who") for today using net totals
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

    for (const w of branchWorkers) {
      const isAsst = areSameStaffMember(w, {
        ...assistant,
        branchId: assistant.branchId || branch.id,
      });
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
      const canonicalId = resolveCanonicalStaffId(
        s.workerId,
        branchWorkers,
        allAssistants
      );
      const matchedWorker = branchWorkers.find((w) => w.id === canonicalId);
      const existing = map.get(canonicalId) ?? {
        workerId: canonicalId,
        workerName: matchedWorker?.fullName ?? s.workerName,
        roleLabel:
          canonicalId === assistant.id || canonicalId === assistant.workerId
            ? 'Assistant Manager'
            : 'Staff',
        receiptCount: 0,
        unitsSold: 0,
        cashTotal: 0,
        momoTotal: 0,
        totalRevenue: 0,
      };

      const net = getSaleNetTotal(s);
      let cashAlloc = 0;
      let momoAlloc = 0;
      for (const sp of getSalePaymentAllocations(s)) {
        if (sp.method === 'Cash') cashAlloc += sp.amount;
        else if (sp.method === 'Mobile Money') momoAlloc += sp.amount;
      }
      const units =
        s.status === 'Voided'
          ? 0
          : s.items.reduce((sum, i) => sum + i.quantity, 0);
      existing.receiptCount += 1;
      existing.unitsSold += units;
      existing.cashTotal += cashAlloc;
      existing.momoTotal += momoAlloc;
      existing.totalRevenue += net;
      map.set(canonicalId, existing);
    }

    return Array.from(map.values()).sort(
      (a, b) => b.totalRevenue - a.totalRevenue
    );
  }, [branchWorkers, todaysSales, assistant, branch.id, allAssistants]);

  const activeSellersToday = useMemo(
    () => staffProgress.filter((sp) => sp.receiptCount > 0),
    [staffProgress]
  );

  // Top sold items today (excluding voided)
  const topItemsToday = useMemo(() => {
    const itemMap = new Map<
      string,
      { name: string; quantity: number; revenue: number }
    >();

    for (const s of todaysSales) {
      if (s.status === 'Voided') continue;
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
        p.category.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
      );
    });
  }, [products, branch.id, inventorySearch, inventoryFilter]);

  const countCategoryProducts = useMemo(
    () =>
      products.filter((p) =>
        countCategory ? p.category === countCategory : true
      ),
    [products, countCategory]
  );

  const salesSellerOptions = useMemo(() => {
    const sellerMap = new Map<string, string>();
    for (const w of branchWorkers) {
      sellerMap.set(w.id, w.fullName);
    }
    for (const s of branchSales) {
      const canonicalId = resolveCanonicalStaffId(
        s.workerId,
        branchWorkers,
        allAssistants
      );
      if (!sellerMap.has(canonicalId)) {
        sellerMap.set(canonicalId, s.workerName);
      }
    }
    return Array.from(sellerMap.entries()).map(([id, name]) => ({ id, name }));
  }, [branchWorkers, branchSales, allAssistants]);

  const filteredSales = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    return branchSales.filter((s) => {
      if (salesWorkerFilter !== 'all') {
        const canonicalId = resolveCanonicalStaffId(
          s.workerId,
          branchWorkers,
          allAssistants
        );
        if (
          canonicalId !== salesWorkerFilter &&
          s.workerId !== salesWorkerFilter
        ) {
          return false;
        }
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
  }, [
    branchSales,
    branchWorkers,
    allAssistants,
    salesSearch,
    salesWorkerFilter,
    salesPaymentFilter,
  ]);

  const filteredSalesTotal = useMemo(
    () => filteredSales.reduce((sum, s) => sum + getSaleNetTotal(s), 0),
    [filteredSales]
  );

  const inspectWorkerSales = (workerId: string) => {
    setSalesWorkerFilter(workerId);
    setActiveTab('sales');
  };

  return (
    <div className="min-h-dvh bg-black text-[#F5F5F7] flex flex-col">
      {/* Unified Header */}
      <header className="border-b border-white/[0.08] bg-black/90 backdrop-blur-xl sticky top-0 z-30 shrink-0">
        <div className="w-full px-4 sm:px-6 h-12 flex items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center gap-2 text-sm font-display font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
              <BrandMark className="h-4 w-4 text-white shrink-0" />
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

          {headerCenter && (
            <div className="hidden sm:flex items-center justify-center shrink-0">
              {headerCenter}
            </div>
          )}

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      {/* Mobile Context & Checkout/Dashboard Switcher */}
      <div className="sm:hidden border-b border-white/[0.08] bg-[#080809] px-4 py-2 space-y-2 shrink-0">
        <p className="text-xs text-[#86868B] truncate">
          <span className="text-white font-medium">{branch.name}</span>
          <span className="mx-1.5" aria-hidden="true">
            ·
          </span>
          {assistant.fullName} (Assistant Mgr)
        </p>
        {headerCenter}
      </div>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-3.5 sm:px-6 py-4 sm:py-8 space-y-5 sm:space-y-8">
        {/* Store Header + Sub-Tabs */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
          <div>
            <h1 className="text-xl sm:text-3xl font-display font-semibold tracking-[-0.025em] text-white">
              {branch.name}
            </h1>
            <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5 sm:mt-1">
              {branch.address} <span aria-hidden="true">·</span> Branch Operations &amp; Approvals <span aria-hidden="true">·</span> {currency}
            </p>
          </div>

          {activeTab !== 'settings' && (
            <nav
              aria-label="Assistant manager dashboard sections"
              className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.06] w-full lg:w-auto overflow-x-auto no-scrollbar"
            >
              {(
                [
                  { id: 'progress', label: 'Store Progress' },
                  {
                    id: 'approvals',
                    label:
                      pendingApprovals.length > 0
                        ? `Approvals (${pendingApprovals.length})`
                        : 'Approvals',
                  },
                  { id: 'inventory', label: 'Inventory' },
                  { id: 'cash', label: 'Cash & Credit' },
                  { id: 'sales', label: 'Sales & Staff' },
                ] as const
              ).map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`rounded-lg px-3 py-2 sm:py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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
          )}
        </div>

        {/* TAB 1: STORE PROGRESS (No previous period comparisons) */}
        {activeTab === 'progress' && (
          <div className="space-y-5 sm:space-y-8">
            {pendingApprovals.length > 0 && (
              <div className="rounded-2xl border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-[#FF9F0A]">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>
                    {pendingApprovals.length} pending void/refund{' '}
                    {pendingApprovals.length === 1 ? 'request' : 'requests'} awaiting review
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('approvals')}
                  className="rounded-lg bg-[#FF9F0A] px-3 py-1.5 text-xs font-semibold text-black hover:bg-[#FFB340]"
                >
                  Review Approvals
                </button>
              </div>
            )}

            {/* 4 Clean Summary KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
              <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
                <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                  Today&apos;s Revenue
                </p>
                <p className="text-base sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2 truncate">
                  {formatCurrency(todaysMetrics.revenue, currency)}
                </p>
                <p className="text-[10px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
                  Cash {formatCurrency(todaysMetrics.cash, currency)} · MoMo{' '}
                  {formatCurrency(todaysMetrics.momo, currency)}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setActiveTab('sales')}
                className="text-left rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5 hover:bg-[#1C1C1E] hover:border-white/[0.16] transition-colors"
              >
                <div className="flex items-center justify-between gap-1">
                  <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                    Sales Today
                  </p>
                  <ChevronRight className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#6E6E73] shrink-0" />
                </div>
                <p className="text-base sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2">
                  {todaysSales.length}
                </p>
                <p className="text-[10px] sm:text-xs text-[#86868B] tabular-nums mt-1 sm:mt-1.5 truncate">
                  {todaysMetrics.units} items sold today
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setInventorySubView('levels');
                  setInventoryFilter(
                    lowStockProducts.length > 0 ? 'low' : 'all'
                  );
                  setActiveTab('inventory');
                }}
                className="text-left rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5 hover:bg-[#1C1C1E] hover:border-white/[0.16] transition-colors"
              >
                <div className="flex items-center justify-between gap-1">
                  <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                    Store Inventory
                  </p>
                  <ChevronRight className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#6E6E73] shrink-0" />
                </div>
                <p className="text-base sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2 truncate">
                  {totalStockUnits} units
                </p>
                <p
                  className={`text-[10px] sm:text-xs mt-1 sm:mt-1.5 tabular-nums truncate ${
                    lowStockProducts.length > 0
                      ? 'text-[#FF9F0A]'
                      : 'text-[#30D158]'
                  }`}
                >
                  {lowStockProducts.length > 0
                    ? `${lowStockProducts.length} low-stock`
                    : 'All stock healthy'}
                </p>
              </button>

              <div className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] p-3.5 sm:p-5">
                <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                  Sales From Staff
                </p>
                <p className="text-base sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2">
                  {activeSellersToday.length} / {staffProgress.length}
                </p>
                <p className="text-[10px] sm:text-xs text-[#86868B] mt-1 sm:mt-1.5 truncate">
                  {activeSellersToday[0]
                    ? `Top: ${activeSellersToday[0].workerName}`
                    : 'No sales yet'}
                </p>
              </div>
            </div>

            {/* Sales From Who */}
            <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-white/[0.06] flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-display font-semibold text-white">
                    Sales by Staff (From Who)
                  </h2>
                  <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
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

              <div className="sm:hidden p-3">
                {staffProgress.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#86868B]">
                    No staff activity recorded at {branch.name} today.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    {staffProgress.map((sp) => (
                      <button
                        key={sp.workerId}
                        type="button"
                        onClick={() => inspectWorkerSales(sp.workerId)}
                        className="text-left rounded-xl border border-white/[0.06] bg-black/30 p-3 hover:bg-white/[0.04] transition-colors space-y-1.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-white truncate">
                            {sp.workerName}
                          </p>
                          <p className="text-[10px] text-[#86868B] truncate">
                            {sp.roleLabel}
                          </p>
                        </div>
                        <p className="font-mono text-sm font-semibold text-[#30D158] tabular-nums truncate">
                          {formatCurrency(sp.totalRevenue, currency)}
                        </p>
                        <p className="text-[10px] text-[#86868B] tabular-nums">
                          {sp.receiptCount} {sp.receiptCount === 1 ? 'sale' : 'sales'} · {sp.unitsSold} items
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="hidden sm:block overflow-x-auto">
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

            {/* Items Sold Today + Low Stock */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-6">
              <section className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                <div className="px-3 sm:px-6 py-3 sm:py-4 border-b border-white/[0.06] flex items-center justify-between gap-1">
                  <div className="min-w-0">
                    <h2 className="text-xs sm:text-sm font-display font-semibold text-white truncate">
                      Items Sold Today
                    </h2>
                    <p className="text-[10px] sm:text-xs text-[#86868B] mt-0.5 truncate">
                      Moving at {branch.name}
                    </p>
                  </div>
                  <span className="text-[10px] sm:text-xs text-[#86868B] tabular-nums shrink-0">
                    {topItemsToday.length}
                  </span>
                </div>

                {topItemsToday.length === 0 ? (
                  <div className="px-3 sm:px-6 py-6 sm:py-10 text-center text-[11px] sm:text-xs text-[#86868B]">
                    No items sold yet.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {topItemsToday.slice(0, 6).map((item) => (
                      <div
                        key={item.name}
                        className="px-3 sm:px-6 py-2 sm:py-3 flex items-center justify-between gap-1.5 text-[11px] sm:text-sm"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-white truncate">
                            {item.name}
                          </p>
                          <p className="text-[10px] sm:text-xs text-[#86868B] tabular-nums">
                            {item.quantity}{' '}
                            {item.quantity === 1 ? 'unit' : 'units'}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] sm:text-sm font-medium text-white tabular-nums shrink-0">
                          {formatCurrency(item.revenue, currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-xl sm:rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                <div className="px-3 sm:px-6 py-3 sm:py-4 border-b border-white/[0.06] flex items-center justify-between gap-1">
                  <div className="min-w-0">
                    <h2 className="text-xs sm:text-sm font-display font-semibold text-white truncate">
                      Low Stock
                    </h2>
                    <p className="text-[10px] sm:text-xs text-[#86868B] mt-0.5 truncate">
                      Needs attention
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setInventorySubView('levels');
                      setInventoryFilter('all');
                      setActiveTab('inventory');
                    }}
                    className="text-[10px] sm:text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] shrink-0"
                  >
                    Stock
                  </button>
                </div>

                {lowStockProducts.length === 0 ? (
                  <div className="px-3 sm:px-6 py-6 sm:py-10 text-center text-[11px] sm:text-xs text-[#30D158]">
                    All stock healthy.
                  </div>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {lowStockProducts.slice(0, 6).map((product) => {
                      const stock = product.stockByBranch[branch.id] ?? 0;
                      const isOut = stock <= 0;
                      return (
                        <div
                          key={product.id}
                          className="px-3 sm:px-6 py-2 sm:py-3 flex items-center justify-between gap-1.5 text-[11px] sm:text-sm"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-white truncate">
                              {product.name}
                            </p>
                            <p className="text-[10px] sm:text-xs text-[#86868B] truncate">
                              {product.category}
                            </p>
                          </div>
                          <span
                            className={`font-mono text-[10px] sm:text-xs font-semibold tabular-nums shrink-0 ${
                              isOut ? 'text-[#FF453A]' : 'text-[#FF9F0A]'
                            }`}
                          >
                            {isOut ? 'Out' : `${stock} left`}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            {/* Handover Notes Card */}
            {onAddHandoverNote && (
              <section className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4 sm:p-5 space-y-3">
                <h2 className="text-sm font-display font-semibold text-white flex items-center gap-2">
                  <MessageSquarePlus className="h-4 w-4 text-[#0A84FF]" />
                  Shift Handover Notes
                </h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!handoverNoteText.trim()) return;
                    onAddHandoverNote({
                      branchId: branch.id,
                      author: actorInfo,
                      note: handoverNoteText.trim(),
                    });
                    setHandoverNoteText('');
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={handoverNoteText}
                    onChange={(e) => setHandoverNoteText(e.target.value)}
                    placeholder="Add handover note for branch staff or manager..."
                    className="flex-1 min-h-[40px] rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2 text-xs text-white focus:outline-none focus:border-[#0A84FF]"
                  />
                  <button
                    type="submit"
                    className="min-h-[40px] rounded-xl bg-[#0A84FF] px-4 text-xs font-semibold text-white hover:bg-[#0077ED] whitespace-nowrap"
                  >
                    Post Note
                  </button>
                </form>
                {branchHandoverNotes.length > 0 && (
                  <div className="divide-y divide-white/[0.06] pt-1">
                    {branchHandoverNotes.slice(0, 4).map((hn) => (
                      <div key={hn.id} className="py-2 text-xs">
                        <p className="text-white">{hn.note}</p>
                        <p className="text-[11px] text-[#86868B] mt-0.5">
                          {hn.authorName} · {formatShortDayDateTime(hn.createdAt)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Recent Sales Preview */}
            <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-display font-semibold text-white">
                    Recent Sales
                  </h2>
                  <p className="text-xs text-[#86868B] mt-0.5">
                    Tap any sale to view or print its receipt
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
                          {formatCurrency(getSaleNetTotal(sale), currency)}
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

        {/* TAB 2: APPROVALS */}
        {activeTab === 'approvals' && (
          <section className="space-y-5">
            <div className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.06]">
                <h2 className="text-sm font-display font-semibold text-white">
                  Pending Void &amp; Refund Requests ({pendingApprovals.length})
                </h2>
                <p className="text-xs text-[#86868B] mt-0.5">
                  Approving requires entering your Manager or Assistant Manager PIN.
                </p>
              </div>
              {pendingApprovals.length === 0 ? (
                <p className="px-5 py-10 text-center text-xs text-[#86868B]">
                  No pending requests at {branch.name}.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {pendingApprovals.map((req) => (
                    <div
                      key={req.id}
                      className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="rounded px-2 py-0.5 font-semibold uppercase bg-[#FF9F0A]/20 text-[#FF9F0A]">
                            {req.type}
                          </span>
                          <span className="font-mono font-semibold text-white">
                            {req.receiptNumber}
                          </span>
                          <span className="text-[#86868B]">
                            by {req.requestedByName} ·{' '}
                            {formatShortDayDateTime(req.requestedAt)}
                          </span>
                        </div>
                        <p className="text-xs text-[#A1A1A6]">
                          Reason: {req.reason}
                          {req.note ? ` — "${req.note}"` : ''}
                        </p>
                        <p className="text-xs text-[#86868B]">
                          Items:{' '}
                          {req.items
                            .map((i) => `${i.name} ×${i.quantity}`)
                            .join(', ')}{' '}
                          ·{' '}
                          <span className="font-mono text-white font-semibold">
                            {formatCurrency(req.amount, currency)}
                          </span>
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {onResolveApprovalRequest && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onResolveApprovalRequest(
                                  req.id,
                                  'Rejected',
                                  actorInfo
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-xl border border-white/[0.12] px-3 py-2 text-xs font-medium text-[#A1A1A6] hover:text-[#FF453A]"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => setApprovalPinTarget(req)}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#30D158] px-3.5 py-2 text-xs font-semibold text-black hover:bg-[#30D158]/90"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Approve
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {branchApprovals.filter((a) => a.status !== 'Pending').length > 0 && (
              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.06]">
                  <h3 className="text-xs font-semibold text-[#86868B] uppercase tracking-wider">
                    Resolved History
                  </h3>
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {branchApprovals
                    .filter((a) => a.status !== 'Pending')
                    .slice(0, 8)
                    .map((req) => (
                      <div
                        key={req.id}
                        className="px-5 py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <span className="font-mono text-white">
                            {req.receiptNumber}
                          </span>{' '}
                          <span className="text-[#86868B]">
                            · {req.type} ({formatCurrency(req.amount, currency)})
                          </span>
                        </div>
                        <span
                          className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                            req.status === 'Approved'
                              ? 'bg-[#30D158]/15 text-[#30D158]'
                              : 'bg-[#FF453A]/15 text-[#FF453A]'
                          }`}
                        >
                          {req.status} by {req.reviewedByName ?? 'Manager'}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 3: INVENTORY (Levels, Receive Stock, Request Restock, Stock Count, Item Requests) */}
        {activeTab === 'inventory' && (
          <section className="space-y-4 sm:space-y-5">
            {/* Inventory Sub-Nav */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
              {(
                [
                  { id: 'levels', label: 'Stock Levels' },
                  ...(onRestockProduct
                    ? [{ id: 'receive' as const, label: 'Receive Stock' }]
                    : []),
                  ...(onSubmitRestockRequest
                    ? [
                        {
                          id: 'request-restock' as const,
                          label: 'Request Restock',
                        },
                      ]
                    : []),
                  ...(onSubmitStockCount
                    ? [{ id: 'stock-count' as const, label: 'Stock Count' }]
                    : []),
                  {
                    id: 'item-requests',
                    label: `Item Requests (${
                      branchItemRequests.filter((i) => i.status === 'Open').length
                    })`,
                  },
                ] as const
              ).map((sv) => (
                <button
                  key={sv.id}
                  type="button"
                  onClick={() => {
                    setInventorySubView(sv.id);
                    setStockBanner('');
                  }}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    inventorySubView === sv.id
                      ? 'border-[#0A84FF] bg-[#0A84FF]/15 text-white'
                      : 'border-white/[0.08] bg-[#141416] text-[#86868B] hover:text-white'
                  }`}
                >
                  {sv.label}
                </button>
              ))}
            </div>

            {stockBanner && (
              <div className="rounded-xl border border-[#30D158]/30 bg-[#30D158]/10 px-4 py-2.5 text-xs font-medium text-[#30D158]">
                {stockBanner}
              </div>
            )}

            {inventorySubView === 'levels' && (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                  <div className="flex flex-wrap items-center gap-2 sm:gap-3 flex-1">
                    <div className="relative flex-1 min-w-[180px] max-w-md">
                      <Search className="h-4 w-4 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={inventorySearch}
                        onChange={(e) => setInventorySearch(e.target.value)}
                        placeholder="Search item, category, or barcode..."
                        className="w-full rounded-xl bg-[#141416] border border-white/[0.08] pl-9 pr-3 py-2 text-xs sm:text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                      />
                    </div>

                    <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => setInventoryFilter('all')}
                        className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-medium transition-colors ${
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
                        className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-medium transition-colors ${
                          inventoryFilter === 'low'
                            ? 'bg-[#2C2C2E] text-white'
                            : 'text-[#86868B] hover:text-white'
                        }`}
                      >
                        Low ({lowStockProducts.length})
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

                {/* Compact Mobile Cards */}
                <div className="md:hidden">
                  {filteredProducts.length === 0 ? (
                    <div className="rounded-2xl border border-white/[0.08] bg-[#141416] py-10 px-4 text-center text-xs text-[#86868B]">
                      No inventory items match your filter.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5">
                      {filteredProducts.map((product) => {
                        const stock = product.stockByBranch[branch.id] ?? 0;
                        const isOut = stock <= 0;
                        const isLow =
                          stock > 0 && stock <= product.lowStockThreshold;
                        return (
                          <div
                            key={product.id}
                            className="rounded-xl border border-white/[0.08] bg-[#141416] p-3 flex flex-col justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-white truncate">
                                {product.name}
                              </p>
                              <p className="text-[10px] text-[#86868B] truncate">
                                {product.category}
                              </p>
                            </div>

                            <div className="flex items-baseline justify-between gap-1">
                              <span className="font-mono text-xs font-semibold text-white tabular-nums truncate">
                                {formatCurrency(product.sellingPrice, currency)}
                              </span>
                              <span
                                className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                                  isOut
                                    ? 'text-[#FF453A]'
                                    : isLow
                                    ? 'text-[#FF9F0A]'
                                    : 'text-[#30D158]'
                                }`}
                              >
                                {stock} left
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                          <th className="py-3.5 px-6">Product</th>
                          <th className="py-3.5 px-3">Category</th>
                          <th className="py-3.5 px-3 text-right">
                            Selling Price
                          </th>
                          <th className="py-3.5 px-3 text-right">In Stock</th>
                          <th className="py-3.5 px-3">Status</th>
                          <th className="py-3.5 px-6 text-right">Stock Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06] text-sm">
                        {filteredProducts.map((product) => {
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
                                {product.barcode && (
                                  <span className="block font-mono text-[11px] text-[#86868B]">
                                    {product.barcode}
                                  </span>
                                )}
                              </td>
                              <td className="py-3.5 px-3 text-xs text-[#86868B]">
                                {product.category}
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums">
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
                              <td className="py-3.5 px-6 text-right font-mono text-xs text-white tabular-nums">
                                {formatCurrency(
                                  stock * product.sellingPrice,
                                  currency
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {inventorySubView === 'receive' && onRestockProduct && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const prod = products.find((p) => p.id === receiveProductId);
                  const qty = Math.max(1, Math.round(Number(receiveQtyStr) || 0));
                  if (!prod || qty <= 0) return;
                  onRestockProduct(
                    prod.name,
                    prod.id,
                    storeId,
                    branch.id,
                    qty
                  );
                  setStockBanner(`Added +${qty} ${prod.name} to ${branch.name}.`);
                }}
                className="max-w-lg rounded-2xl border border-white/[0.08] bg-[#141416] p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                    <PackagePlus className="h-4 w-4 text-[#30D158]" />
                    Receive Delivery Stock
                  </h2>
                  {cameraScannerEnabled && (
                    <button
                      type="button"
                      onClick={() => setShowReceiveScanner(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] px-2.5 py-1 text-xs text-[#0A84FF]"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      Scan Barcode
                    </button>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="receive-prod-select"
                    className="block text-xs text-[#A1A1A6] mb-1"
                  >
                    Product
                  </label>
                  <select
                    id="receive-prod-select"
                    value={receiveProductId}
                    onChange={(e) => setReceiveProductId(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-sm text-white"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (Now: {p.stockByBranch[branch.id] ?? 0})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="receive-qty-input"
                    className="block text-xs text-[#A1A1A6] mb-1"
                  >
                    Units Received
                  </label>
                  <input
                    id="receive-qty-input"
                    type="number"
                    min={1}
                    value={receiveQtyStr}
                    onChange={(e) => setReceiveQtyStr(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-sm font-mono text-white"
                  />
                </div>

                <button
                  type="submit"
                  className="rounded-xl bg-[#30D158] px-4 py-2.5 text-xs font-semibold text-black hover:bg-[#30D158]/90"
                >
                  Confirm Stock Received
                </button>
              </form>
            )}

            {inventorySubView === 'request-restock' && onSubmitRestockRequest && (
              <div className="space-y-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const prod = products.find((p) => p.id === reqProductId);
                    const qty = Math.max(1, Math.round(Number(reqQtyStr) || 0));
                    if (!prod || qty <= 0) return;
                    onSubmitRestockRequest({
                      branchId: branch.id,
                      branchName: branch.name,
                      productId: prod.id,
                      productName: prod.name,
                      currentStock: prod.stockByBranch[branch.id] ?? 0,
                      requestedQty: qty,
                      note: reqNote.trim() || undefined,
                      requestedBy: actorInfo,
                    });
                    setReqNote('');
                    setStockBanner(
                      `Submitted restock request for +${qty} ${prod.name}.`
                    );
                  }}
                  className="max-w-lg rounded-2xl border border-white/[0.08] bg-[#141416] p-5 space-y-3.5"
                >
                  <h2 className="text-sm font-semibold text-white">
                    Send Restock Request to Manager
                  </h2>
                  <select
                    aria-label="Product to request"
                    value={reqProductId}
                    onChange={(e) => setReqProductId(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-sm text-white"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.stockByBranch[branch.id] ?? 0} in stock)
                      </option>
                    ))}
                  </select>
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="number"
                      min={1}
                      aria-label="Requested quantity"
                      value={reqQtyStr}
                      onChange={(e) => setReqQtyStr(e.target.value)}
                      placeholder="Qty"
                      className="rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-sm font-mono text-white"
                    />
                    <input
                      type="text"
                      value={reqNote}
                      onChange={(e) => setReqNote(e.target.value)}
                      placeholder="Optional note"
                      className="rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
                  >
                    Submit Restock Request
                  </button>
                </form>

                {branchRestockRequests.length > 0 && (
                  <div className="rounded-2xl border border-white/[0.08] bg-[#141416] divide-y divide-white/[0.06]">
                    {branchRestockRequests.map((rr) => (
                      <div
                        key={rr.id}
                        className="px-4 py-3 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-medium text-white">
                            {rr.productName} (+{rr.requestedQty})
                          </p>
                          <p className="text-[#86868B]">
                            {formatShortDayDateTime(rr.requestedAt)}
                          </p>
                        </div>
                        <span
                          className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                            rr.status === 'Approved'
                              ? 'bg-[#30D158]/15 text-[#30D158]'
                              : rr.status === 'Declined'
                              ? 'bg-[#FF453A]/15 text-[#FF453A]'
                              : 'bg-[#FF9F0A]/15 text-[#FF9F0A]'
                          }`}
                        >
                          {rr.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {inventorySubView === 'stock-count' && onSubmitStockCount && (
              <div className="space-y-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const lines: StockCountLine[] = countCategoryProducts.map(
                      (p) => {
                        const expected = p.stockByBranch[branch.id] ?? 0;
                        const counted =
                          p.id in countedDrafts && countedDrafts[p.id] !== ''
                            ? Math.max(0, Math.round(Number(countedDrafts[p.id]) || 0))
                            : expected;
                        return {
                          productId: p.id,
                          productName: p.name,
                          category: p.category || countCategory,
                          systemStock: expected,
                          countedStock: counted,
                          variance: counted - expected,
                        };
                      }
                    );
                    onSubmitStockCount({
                      branchId: branch.id,
                      branchName: branch.name,
                      category: countCategory,
                      lines,
                      countedBy: actorInfo,
                    });
                    setCountedDrafts({});
                    setStockBanner(
                      `Submitted ${countCategory} stock count to manager.`
                    );
                  }}
                  className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                        <ClipboardCheck className="h-4 w-4 text-[#0A84FF]" />
                        Category Physical Stock Count
                      </h2>
                      <p className="text-xs text-[#86868B] mt-0.5">
                        Count shelf units and submit variance for manager review.
                      </p>
                    </div>
                    <select
                      aria-label="Category to count"
                      value={countCategory}
                      onChange={(e) => {
                        setCountCategory(e.target.value);
                        setCountedDrafts({});
                      }}
                      className="rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-xs text-white"
                    >
                      {categories.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-black/40">
                    {countCategoryProducts.map((p) => {
                      const expected = p.stockByBranch[branch.id] ?? 0;
                      const draftVal =
                        p.id in countedDrafts
                          ? countedDrafts[p.id]
                          : String(expected);
                      const countedNum =
                        draftVal === ''
                          ? expected
                          : Math.max(0, Math.round(Number(draftVal) || 0));
                      const variance = countedNum - expected;
                      return (
                        <div
                          key={p.id}
                          className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-white truncate">
                              {p.name}
                            </p>
                            <p className="text-[#86868B]">
                              Expected: {expected}
                            </p>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <input
                              type="number"
                              min={0}
                              aria-label={`Counted stock for ${p.name}`}
                              value={draftVal}
                              onChange={(e) =>
                                setCountedDrafts((prev) => ({
                                  ...prev,
                                  [p.id]: e.target.value,
                                }))
                              }
                              className="w-20 rounded-lg bg-[#141416] border border-white/[0.12] px-2.5 py-1.5 text-right font-mono text-white"
                            />
                            <span
                              className={`w-12 text-right font-mono font-semibold tabular-nums ${
                                variance === 0
                                  ? 'text-[#30D158]'
                                  : variance > 0
                                  ? 'text-[#0A84FF]'
                                  : 'text-[#FF453A]'
                              }`}
                            >
                              {variance > 0 ? `+${variance}` : variance}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <button
                    type="submit"
                    className="rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
                  >
                    Submit Stock Count
                  </button>
                </form>

                {branchStockCounts.length > 0 && (
                  <div className="rounded-2xl border border-white/[0.08] bg-[#141416] divide-y divide-white/[0.06]">
                    {branchStockCounts.slice(0, 6).map((sc) => (
                      <div
                        key={sc.id}
                        className="px-4 py-3 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-medium text-white">
                            {sc.category} ({sc.lines.length} items)
                          </p>
                          <p className="text-[#86868B]">
                            {sc.countedByName} · {formatShortDayDateTime(sc.createdAt)}
                          </p>
                        </div>
                        <span
                          className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                            sc.status === 'Accepted'
                              ? 'bg-[#30D158]/15 text-[#30D158]'
                              : sc.status === 'Rejected'
                              ? 'bg-[#FF453A]/15 text-[#FF453A]'
                              : 'bg-[#FF9F0A]/15 text-[#FF9F0A]'
                          }`}
                        >
                          {sc.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {inventorySubView === 'item-requests' && (
              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                <div className="px-5 py-3.5 border-b border-white/[0.06]">
                  <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                    <PackageSearch className="h-4 w-4 text-[#0A84FF]" />
                    Customer Item Requests ({branchItemRequests.length})
                  </h2>
                </div>
                {branchItemRequests.length === 0 ? (
                  <p className="p-6 text-xs text-[#86868B]">
                    No customer item requests logged yet.
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.06]">
                    {branchItemRequests.map((ir) => (
                      <div
                        key={ir.id}
                        className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <p className="font-medium text-white">{ir.itemName}</p>
                          <p className="text-[#86868B]">
                            Logged by {ir.requestedByName} ·{' '}
                            {formatShortDayDateTime(ir.createdAt)}
                          </p>
                        </div>
                        {onUpdateItemRequestStatus && (
                          <div className="flex items-center gap-1.5">
                            {(['Open', 'Ordered', 'Stocked'] as const).map(
                              (st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() =>
                                    onUpdateItemRequestStatus(ir.id, st)
                                  }
                                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium border ${
                                    ir.status === st
                                      ? 'border-[#0A84FF] bg-[#0A84FF]/15 text-white'
                                      : 'border-white/[0.08] text-[#86868B] hover:text-white'
                                  }`}
                                >
                                  {st}
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* TAB 4: CASH & CREDIT */}
        {activeTab === 'cash' && (
          <div className="space-y-6">
            {/* Shift Cash-Ups */}
            <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.06]">
                <h2 className="text-sm font-display font-semibold text-white flex items-center gap-2">
                  <Clock className="h-4 w-4 text-[#0A84FF]" />
                  Shift Cash-Ups &amp; Register Reconciliation
                </h2>
              </div>
              {branchShifts.length === 0 ? (
                <p className="p-6 text-xs text-[#86868B]">
                  No shifts recorded yet at {branch.name}.
                </p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {branchShifts.slice(0, 10).map((sh) => {
                    const live =
                      sh.status === 'Open'
                        ? computeShiftLiveSummary(sh, {
                            sales,
                            cashMovements,
                            creditRepayments,
                            expenses,
                          })
                        : null;
                    const expected = live ? live.expectedCash : sh.expectedCash;
                    const variance = sh.variance ?? 0;

                    return (
                      <div
                        key={sh.id}
                        className="p-4 sm:px-5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-white">
                              {sh.workerName}
                            </span>
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                                sh.status === 'Open'
                                  ? 'bg-[#30D158]/15 text-[#30D158]'
                                  : sh.status === 'Closed'
                                  ? 'bg-[#FF9F0A]/20 text-[#FF9F0A]'
                                  : 'bg-[#0A84FF]/15 text-[#0A84FF]'
                              }`}
                            >
                              {sh.status}
                            </span>
                          </div>
                          <p className="text-[#86868B] mt-0.5">
                            Expected Cash: {formatCurrency(expected, currency)}
                            {sh.countedCash !== undefined &&
                              ` · Counted: ${formatCurrency(
                                sh.countedCash,
                                currency
                              )}`}
                            {sh.status !== 'Open' && (
                              <span
                                className={
                                  variance === 0
                                    ? ' text-[#30D158]'
                                    : variance > 0
                                    ? ' text-[#0A84FF]'
                                    : ' text-[#FF453A]'
                                }
                              >
                                {' '}
                                ·{' '}
                                {variance === 0
                                  ? 'Balanced'
                                  : `Variance ${
                                      variance > 0 ? '+' : ''
                                    }${formatCurrency(variance, currency)}`}
                              </span>
                            )}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setInspectedShift(sh)}
                            className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-[#0A84FF]"
                          >
                            Report
                          </button>
                          {sh.status === 'Closed' && onReviewShift && (
                            <button
                              type="button"
                              onClick={() => onReviewShift(sh.id, actorInfo)}
                              className="rounded-lg bg-[#30D158] px-3 py-1.5 text-xs font-semibold text-black hover:bg-[#30D158]/90"
                            >
                              Mark Reviewed
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Quick Expense Logger */}
            {onAddExpense && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const amt = Math.round(Number(expAmountStr) || 0);
                  if (amt <= 0) return;
                  onAddExpense(
                    {
                      branchId: branch.id,
                      branchName: branch.name,
                      category: expCategory,
                      amount: amt,
                      description: expNote.trim() || expCategory,
                      paidFrom: 'Cash Drawer',
                      recordedBy: assistant.fullName,
                    },
                    storeId
                  );
                  setExpAmountStr('');
                  setExpNote('');
                }}
                className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5 space-y-3"
              >
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Wallet className="h-4 w-4 text-[#FF9F0A]" />
                  Record Drawer Expense
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    aria-label="Expense category"
                    value={expCategory}
                    onChange={(e) =>
                      setExpCategory(e.target.value as ExpenseCategory)
                    }
                    className="rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-xs text-white"
                  >
                    {(
                      [
                        'Delivery / Boda',
                        'Utilities / Yaka',
                        'Staff / Lunch',
                        'Supplies',
                        'Other',
                      ] as ExpenseCategory[]
                    ).map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    aria-label="Expense amount"
                    value={expAmountStr}
                    onChange={(e) => setExpAmountStr(e.target.value)}
                    placeholder={`Amount (${currency})`}
                    className="rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-xs font-mono text-white"
                  />
                  <input
                    type="text"
                    value={expNote}
                    onChange={(e) => setExpNote(e.target.value)}
                    placeholder="Reason / receipt note"
                    className="rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-xs text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
                >
                  Save Drawer Expense
                </button>
              </form>
            )}

            {/* Credit Debtors */}
            <CreditLedgerPanel
              branchName={branch.name}
              customers={branchCustomers}
              creditEntries={branchCreditEntries}
              creditRepayments={branchCreditRepayments}
              currency={currency}
              readOnly={!onAddCustomer && !onRecordCreditRepayment}
              onAddCustomer={
                onAddCustomer
                  ? (payload) =>
                      onAddCustomer({ branchId: branch.id, ...payload })
                  : undefined
              }
              onRecordRepayment={
                onRecordCreditRepayment
                  ? (payload) =>
                      onRecordCreditRepayment({
                        ...payload,
                        branchId: branch.id,
                        collectedBy: actorInfo,
                      })
                  : undefined
              }
            />
          </div>
        )}

        {/* TAB 5: SALES & BRANCH STAFF */}
        {activeTab === 'sales' && (
          <div className="space-y-6">
            {/* Branch Staff Management (Reset PIN / Suspend) */}
            {onUpdateWorker && branchWorkers.length > 0 && (
              <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-display font-semibold text-white flex items-center gap-2">
                      <UserCheck className="h-4 w-4 text-[#0A84FF]" />
                      Branch Staff Access ({branchWorkers.length})
                    </h2>
                    {staffNotice && (
                      <p className="text-xs text-[#30D158] mt-0.5">
                        {staffNotice}
                      </p>
                    )}
                  </div>
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {branchWorkers.map((w) => {
                    const isSelf =
                      w.id === assistant.workerId ||
                      w.fullName.trim().toLowerCase() ===
                        assistant.fullName.trim().toLowerCase();
                    return (
                      <div
                        key={w.id}
                        className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <p className="font-medium text-white">
                            {w.fullName}{' '}
                            <span className="text-[#86868B] font-normal">
                              · {w.role}
                            </span>
                          </p>
                          <p className="text-[11px] text-[#86868B]">
                            PIN: •••• ·{' '}
                            <span
                              className={
                                w.status === 'Suspended'
                                  ? 'text-[#FF453A]'
                                  : 'text-[#30D158]'
                              }
                            >
                              {w.status}
                            </span>
                          </p>
                        </div>

                        {!isSelf && (
                          <div className="flex flex-wrap items-center gap-2">
                            {editingWorkerPinId === w.id ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  if (!/^\d{4}$/.test(newWorkerPin.trim()))
                                    return;
                                  onUpdateWorker(
                                    w.id,
                                    { pin: newWorkerPin.trim() },
                                    storeId
                                  );
                                  setEditingWorkerPinId(null);
                                  setNewWorkerPin('');
                                  setStaffNotice(
                                    `Reset PIN for ${w.fullName}.`
                                  );
                                }}
                                className="flex items-center gap-1.5"
                              >
                                <input
                                  type="password"
                                  inputMode="numeric"
                                  maxLength={4}
                                  value={newWorkerPin}
                                  onChange={(e) =>
                                    setNewWorkerPin(
                                      e.target.value.replace(/\D/g, '')
                                    )
                                  }
                                  placeholder="4 digits"
                                  className="w-20 rounded-lg bg-black border border-white/[0.15] px-2 py-1 text-xs text-white"
                                />
                                <button
                                  type="submit"
                                  className="rounded-lg bg-[#0A84FF] px-2.5 py-1 text-xs font-semibold text-white"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingWorkerPinId(null);
                                    setNewWorkerPin('');
                                  }}
                                  className="text-xs text-[#86868B]"
                                >
                                  Cancel
                                </button>
                              </form>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingWorkerPinId(w.id);
                                    setNewWorkerPin('');
                                  }}
                                  className="rounded-lg border border-white/[0.12] px-2.5 py-1 text-xs font-medium text-white hover:bg-white/[0.06]"
                                >
                                  Reset PIN
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateWorker(
                                      w.id,
                                      {
                                        status:
                                          w.status === 'Active'
                                            ? 'Suspended'
                                            : 'Active',
                                      },
                                      storeId
                                    )
                                  }
                                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                                    w.status === 'Active'
                                      ? 'border-[#FF453A]/30 text-[#FF453A]'
                                      : 'border-[#30D158]/30 text-[#30D158]'
                                  }`}
                                >
                                  {w.status === 'Active'
                                    ? 'Suspend'
                                    : 'Activate'}
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Branch Sales Filters & Timeline */}
            <section className="space-y-4 sm:space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 flex-1">
                  <div className="relative col-span-2 sm:col-span-1">
                    <Search className="h-4 w-4 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={salesSearch}
                      onChange={(e) => setSalesSearch(e.target.value)}
                      placeholder="Receipt #, item, or staff..."
                      className="w-full rounded-xl bg-[#141416] border border-white/[0.08] pl-9 pr-3 py-2 text-xs sm:text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                    />
                  </div>

                  <select
                    aria-label="Filter sales by staff member"
                    value={salesWorkerFilter}
                    onChange={(e) => setSalesWorkerFilter(e.target.value)}
                    className="rounded-xl bg-[#141416] border border-white/[0.08] px-3 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                  >
                    <option value="all">All Staff</option>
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
                    className="rounded-xl bg-[#141416] border border-white/[0.08] px-3 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                  >
                    <option value="all">All Payments</option>
                    <option value="Cash">Cash</option>
                    <option value="Mobile Money">Mobile Money</option>
                    <option value="Card">Card</option>
                    <option value="Credit">Credit</option>
                  </select>
                </div>

                <div className="text-xs text-[#86868B] tabular-nums whitespace-nowrap">
                  {filteredSales.length} receipts <span aria-hidden="true">·</span>{' '}
                  <span className="font-mono font-medium text-white">
                    {formatCurrency(filteredSalesTotal, currency)}
                  </span>
                </div>
              </div>

              <SalesTimelineSection
                items={filteredSales.map((sale) => ({ sale }))}
                currency={currency}
                showStoreColumn={false}
                emptyMessage="No sales match those filters."
                onSelectReceipt={setSelectedReceipt}
              />
            </section>
          </div>
        )}

        {/* TAB 6: SETTINGS (Theme Only for Assistant Manager) */}
        {activeTab === 'settings' && (
          <section className="max-w-2xl space-y-5">
            <div>
              <button
                type="button"
                onClick={() => setActiveTab('progress')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors mb-2 py-1"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Store Progress
              </button>
              <h2 className="text-lg sm:text-xl font-display font-semibold text-white">
                Settings
              </h2>
              <p className="text-xs text-[#86868B] mt-0.5">
                Customize your display theme for this dashboard.
              </p>
            </div>

            <div
              role="region"
              aria-label="Appearance settings"
              className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5 space-y-4"
            >
              <div>
                <h3 className="text-sm font-display font-semibold text-white">
                  Theme
                </h3>
                <p className="text-xs text-[#86868B] mt-0.5">
                  Choose the colour mode that works best in your store
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {(
                  [
                    { id: 'dark', label: 'Dark' },
                    { id: 'midnight', label: 'Midnight' },
                    { id: 'light', label: 'Light' },
                  ] as const
                ).map((opt) => {
                  const active = theme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onChangeTheme?.(opt.id)}
                      className={`min-h-[44px] rounded-xl border px-3 py-2.5 text-xs font-medium transition-colors ${
                        active
                          ? 'border-[#0A84FF] bg-[#0A84FF]/15 text-white'
                          : 'border-white/[0.08] bg-black/40 text-[#A1A1A6] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        <footer className="pt-5 pb-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-xs text-[#86868B]">
          <span>{branch.name}</span>
          <button
            type="button"
            onClick={() => {
              setActiveTab('settings');
              window.scrollTo(0, 0);
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1A6] hover:text-white transition-colors whitespace-nowrap py-1"
          >
            <Settings className="h-3.5 w-3.5" />
            Settings
          </button>
        </footer>
      </main>

      {/* Receipt Modal with optional Void / Refund button if active */}
      <ReceiptModal
        sale={selectedReceipt}
        branch={branch}
        currency={currency}
        primaryButtonLabel="Close"
        onClose={() => setSelectedReceipt(null)}
      />

      {/* PIN Modal for Approving Pending Void/Refund Request */}
      {approvalPinTarget && onVerifyAuthorizerPin && onResolveApprovalRequest && (
        <PinModal
          isOpen={Boolean(approvalPinTarget)}
          title="Approve Void / Refund"
          subtitle={`Enter Manager or Assistant Manager PIN to approve ${approvalPinTarget.receiptNumber}`}
          onValidatePin={(pin) => {
            const res = onVerifyAuthorizerPin(
              pin,
              approvalPinTarget.requestedById,
              'Cashier'
            );
            if (!res.ok) return { ok: false, error: res.error };
            onResolveApprovalRequest(
              approvalPinTarget.id,
              'Approved',
              res.approver
            );
            setApprovalPinTarget(null);
            return { ok: true };
          }}
          onClose={() => setApprovalPinTarget(null)}
        />
      )}

      {onVerifyAuthorizerPin && (
        <VoidRefundModal
          isOpen={Boolean(voidTargetSale)}
          sale={voidTargetSale}
          currency={currency}
          requester={actorInfo}
          onVerifyPin={onVerifyAuthorizerPin}
          onApproveNow={(payload) => {
            onProcessVoidOrRefund?.({
              ...payload,
              requestedBy: actorInfo,
            });
            setVoidTargetSale(null);
          }}
          onSendForApproval={() => {}}
          onClose={() => setVoidTargetSale(null)}
        />
      )}

      <ShiftReportModal
        shift={inspectedShift}
        movements={
          inspectedShift
            ? cashMovements.filter((cm) => cm.shiftId === inspectedShift.id)
            : []
        }
        currency={currency}
        onClose={() => setInspectedShift(null)}
      />

      {cameraScannerEnabled && (
        <BarcodeScannerModal
          isOpen={showReceiveScanner}
          onDetected={(code) => {
            const matched = products.find(
              (p) =>
                p.barcode &&
                p.barcode.trim().toLowerCase() === code.trim().toLowerCase()
            );
            if (matched) {
              setReceiveProductId(matched.id);
              setStockBanner(`Scanned: ${matched.name}`);
            } else {
              setStockBanner(`No product linked to barcode ${code}.`);
            }
            setShowReceiveScanner(false);
          }}
          onClose={() => setShowReceiveScanner(false)}
        />
      )}
    </div>
  );
};
