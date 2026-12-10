import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Camera,
  CheckCircle2,
  ChevronRight,
  PackagePlus,
  Plus,
  Receipt,
  Search,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Star,
  Wallet,
  X,
} from 'lucide-react';
import {
  AppFont,
  AppTheme,
  ApprovalRequest,
  AssistantManager,
  Branch,
  CashMovement,
  ExpenseCategory,
  ExpenseRecord,
  ExpenseSource,
  ItemRequest,
  ManagerProfile,
  PaymentMethod,
  Product,
  RefundLineItem,
  RestockRequest,
  SaleRecord,
  Shift,
  StockCount,
  StoreConfig,
  StoreWorkspace,
  Worker,
  WorkerRole,
} from '../types/pos';
import {
  calculateMarginPercent,
  DateRangeFilter,
  formatCurrency,
  formatShortDayDateTime,
  formatTime,
  isWithinDateRange,
} from '../utils/format';
import {
  areSameStaffMember,
  getSaleCostTotal,
  getSaleNetTotal,
  getSalePaymentAllocations,
  isSaleAttributedToWorker,
  resolveCanonicalStaffId,
  sortSalesNewestFirst,
  validateUniqueBarcode,
} from '../utils/posStoreHelpers';
import { ReceiptModal } from './ReceiptModal';
import { ManagementAnalysisTab } from './ManagementAnalysisTab';
import { FloatingManagerAiChat } from './FloatingManagerAiChat';
import { BrandMark } from './BrandMark';
import { SalesTimelineSection } from './SalesTimelineSection';
import { ManagerSettingsView } from './ManagerSettingsView';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { VoidRefundModal } from './VoidRefundModal';
import { ShiftReportModal } from './ShiftViews';

type ManagerTab = 'overview' | 'inventory' | 'team' | 'sales' | 'ma' | 'settings';
type OverviewCardDetail = 'revenue' | 'profit' | 'orders' | 'lowStock' | null;

interface ComparisonScope {
  key: string;
  storeId: string;
  branchId: string;
  label: string;
  address: string;
  products: Product[];
  sales: SaleRecord[];
  expenses: ExpenseRecord[];
  workers: Worker[];
  assistantManagers: AssistantManager[];
  acceptedPaymentMethods: PaymentMethod[];
  currency: string;
}

interface ManagerDashboardProps {
  manager: ManagerProfile;
  assistantManager?: AssistantManager | null;
  managerBranchId: string;
  managerOwnedStores: StoreWorkspace[];
  activeStoreId: string;
  storeConfig: StoreConfig;
  branches: Branch[];
  assistantManagers?: AssistantManager[];
  workers: Worker[];
  products: Product[];
  sales: SaleRecord[];
  expenses?: ExpenseRecord[];
  theme?: AppTheme;
  font?: AppFont;
  onChangeTheme?: (theme: AppTheme) => void;
  onChangeFont?: (font: AppFont) => void;
  onSelectOwnedStore: (storeId: string) => void;
  onExitToTerminal: () => void;
  onOpenTill?: () => void;
  onAddExpense?: (
    expense: Omit<ExpenseRecord, 'id' | 'createdAt'>,
    targetStoreId?: string
  ) => void;
  onAddWorker: (worker: Omit<Worker, 'id'>, targetStoreId?: string) => void;
  onUpdateWorker: (
    workerId: string,
    patch: Partial<Worker>,
    targetStoreId?: string
  ) => void;
  onAddProduct: (
    product: Omit<Product, 'id'>,
    initialStockByScope?: Record<string, number>
  ) => void;
  onUpdateProduct: (productId: string, patch: Partial<Product>) => void;
  onRestockProduct: (
    productName: string,
    productId: string,
    targetStoreId: string,
    branchId: string,
    quantityToAdd: number
  ) => void;
  onResetDemoData: () => void;
  onDeleteStore?: (storeId: string) => void;
  onUpdateStorePaymentMethods?: (
    storeId: string,
    methods: PaymentMethod[]
  ) => void;
  onUpdateStoreDetails?: (
    storeId: string,
    patch: {
      storeName?: string;
      storePhone?: string;
      location?: string;
      receiptFooterMessage?: string;
      autoPrintReceipt?: boolean;
      showStoreContactOnReceipt?: boolean;
    }
  ) => void;
  onUpdateStoreCheckoutRules?: (
    storeId: string,
    patch: {
      dailyTarget?: number;
      lowStockThresholdDefault?: number;
      vatEnabled?: boolean;
      vatRate?: number;
    }
  ) => void;
  onUpdateManagerSecurity?: (patch: {
    email?: string;
    pin?: string;
  }) => void;
  onUpdateStoreHardwareSetup?: (
    storeId: string,
    patch: {
      cameraBarcodeScanner?: boolean;
      thermalPrinter?: boolean;
    }
  ) => void;
  onRegisterNewStore: () => void;
  onAssignAssistantManagers: (
    assignments: Array<{
      storeId: string;
      branchId: string;
      workerId?: string;
      fullName: string;
      contact: string;
      pin: string;
    }>
  ) => void;
  onUpdateStoreTarget: (storeId: string, dailyTarget: number) => void;
  cameraScannerEnabled?: boolean;
  shifts?: Shift[];
  cashMovements?: CashMovement[];
  approvals?: ApprovalRequest[];
  restockRequests?: RestockRequest[];
  itemRequests?: ItemRequest[];
  stockCounts?: StockCount[];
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
  onResolveRestockRequest?: (
    requestId: string,
    status: 'Approved' | 'Declined',
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => void;
  onResolveStockCount?: (
    countId: string,
    decision: 'Accepted' | 'Rejected',
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => void;
  onUpdateItemRequestStatus?: (
    requestId: string,
    status: 'Open' | 'Ordered' | 'Stocked'
  ) => void;
}

interface AssistantDraft {
  mode: 'existing_worker' | 'new';
  workerId: string;
  fullName: string;
  contact: string;
  pin: string;
}

export const ManagerDashboard: React.FC<ManagerDashboardProps> = ({
  manager,
  assistantManager = null,
  managerBranchId,
  managerOwnedStores,
  activeStoreId,
  storeConfig,
  branches,
  assistantManagers = [],
  workers,
  products,
  sales,
  expenses = [],
  theme = 'dark',
  font = 'dm-sans',
  onChangeTheme,
  onChangeFont,
  onSelectOwnedStore,
  onExitToTerminal,
  onOpenTill,
  onAddExpense,
  onAddWorker,
  onUpdateWorker,
  onAddProduct,
  onUpdateProduct,
  onRestockProduct,
  onResetDemoData,
  onDeleteStore,
  onUpdateStorePaymentMethods,
  onUpdateStoreDetails,
  onUpdateStoreCheckoutRules,
  onUpdateManagerSecurity,
  onUpdateStoreHardwareSetup,
  onRegisterNewStore,
  onAssignAssistantManagers,
  onUpdateStoreTarget,
  cameraScannerEnabled = true,
  shifts = [],
  cashMovements = [],
  approvals = [],
  restockRequests = [],
  itemRequests = [],
  stockCounts = [],
  onVerifyAuthorizerPin,
  onResolveApprovalRequest,
  onProcessVoidOrRefund,
  onResolveRestockRequest,
  onResolveStockCount,
  onUpdateItemRequestStatus,
}) => {
  const [activeTab, setActiveTab] = useState<ManagerTab>('overview');
  const [selectedOverviewDetail, setSelectedOverviewDetail] =
    useState<OverviewCardDetail>(null);
  const [overviewScopeSelection, setOverviewScopeSelection] = useState<'all' | string>(
    () => activeStoreId
  );
  const [overviewDateRange, setOverviewDateRange] = useState<DateRangeFilter>('today');
  const [showDrawerCountInput, setShowDrawerCountInput] = useState(false);
  const [countedCashStr, setCountedCashStr] = useState('');

  // Quick Action Modals & Settings Page state
  const [showQuickRestockModal, setShowQuickRestockModal] = useState(false);
  const [quickRestockScopeKey, setQuickRestockScopeKey] = useState('');
  const [quickRestockProductId, setQuickRestockProductId] = useState('');
  const [quickRestockQty, setQuickRestockQty] = useState('10');
  const [quickRestockError, setQuickRestockError] = useState('');

  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [expenseCategory, setExpenseCategory] =
    useState<ExpenseCategory>('Delivery / Boda');
  const [expenseDescription, setExpenseDescription] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expensePaidFrom, setExpensePaidFrom] =
    useState<ExpenseSource>('Cash Drawer');
  const [expenseScopeKey, setExpenseScopeKey] = useState('');
  const [expenseError, setExpenseError] = useState('');

  useEffect(() => {
    setOverviewScopeSelection((prev) => (prev === 'all' ? 'all' : activeStoreId));
  }, [activeStoreId]);

  // Branch that this logged-in manager belongs to
  const managerBranch = useMemo(
    () => branches.find((b) => b.id === managerBranchId) ?? branches[0],
    [branches, managerBranchId]
  );

  // Dynamic scopes across all stores/branches the logged-in manager oversees
  const comparisonScopes = useMemo<ComparisonScope[]>(() => {
    const defaultMethods: PaymentMethod[] = ['Cash', 'Mobile Money', 'Card'];
    if (assistantManager) {
      return [
        {
          key: `${activeStoreId}:${managerBranch.id}`,
          storeId: activeStoreId,
          branchId: managerBranch.id,
          label: managerBranch.name,
          address: managerBranch.address,
          products,
          sales,
          expenses,
          workers,
          assistantManagers,
          acceptedPaymentMethods:
            managerBranch.acceptedPaymentMethods ??
            storeConfig.acceptedPaymentMethods ??
            defaultMethods,
          currency: storeConfig.currency,
        },
      ];
    }

    const list: ComparisonScope[] = [];
    for (const st of managerOwnedStores) {
      for (const br of st.branches) {
        list.push({
          key: `${st.id}:${br.id}`,
          storeId: st.id,
          branchId: br.id,
          label: st.branches.length > 1 ? br.name : st.storeConfig.storeName,
          address: br.address,
          products: st.products,
          sales: st.sales,
          expenses: st.expenses ?? [],
          workers: st.workers,
          assistantManagers: st.assistantManagers ?? [],
          acceptedPaymentMethods:
            br.acceptedPaymentMethods ??
            st.storeConfig.acceptedPaymentMethods ??
            defaultMethods,
          currency: st.storeConfig.currency,
        });
      }
    }
    return list;
  }, [
    assistantManager,
    activeStoreId,
    managerBranch,
    products,
    sales,
    expenses,
    workers,
    assistantManagers,
    storeConfig.acceptedPaymentMethods,
    storeConfig.currency,
    managerOwnedStores,
  ]);

  const isMultiStore = comparisonScopes.length > 1;

  // Inventory state
  const [inventorySearch, setInventorySearch] = useState('');
  const [inventoryScopeFilter, setInventoryScopeFilter] = useState<string>('all');
  const [showAddProductModal, setShowAddProductModal] = useState(false);
  const [newProdName, setNewProdName] = useState('');
  const [newProdCategory, setNewProdCategory] = useState('Pantry');
  const [newProdBarcode, setNewProdBarcode] = useState('');
  const [showAddProdScanner, setShowAddProdScanner] = useState(false);
  const [newProdCost, setNewProdCost] = useState('');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [newProdThreshold, setNewProdThreshold] = useState('10');
  const [newProdQuickPick, setNewProdQuickPick] = useState(false);
  const [newProdScopeKey, setNewProdScopeKey] = useState(
    `${activeStoreId}:${managerBranch.id}`
  );
  const [newProdInitialStock, setNewProdInitialStock] = useState('20');
  const [productFormError, setProductFormError] = useState('');

  // Restock modal state
  const [restockTarget, setRestockTarget] = useState<{
    product: Product;
    scopeKey: string;
  } | null>(null);
  const [restockQty, setRestockQty] = useState('20');

  // Edit price/barcode modal state
  const [editPriceTarget, setEditPriceTarget] = useState<Product | null>(null);
  const [editCostPrice, setEditCostPrice] = useState('');
  const [editSellingPrice, setEditSellingPrice] = useState('');
  const [editBarcode, setEditBarcode] = useState('');
  const [editPriceError, setEditPriceError] = useState('');
  const [showEditBarcodeScanner, setShowEditBarcodeScanner] = useState(false);

  // Worker report, shift inspection, and receipt void/refund modal states
  const [workerReportTarget, setWorkerReportTarget] = useState<{
    worker: Worker;
    storeId: string;
    branchId: string;
    storeLabel: string;
  } | null>(null);
  const [inspectedShiftReport, setInspectedShiftReport] = useState<Shift | null>(
    null
  );
  const [voidRefundTarget, setVoidRefundTarget] = useState<SaleRecord | null>(
    null
  );

  // Team state
  const [showAddWorkerModal, setShowAddWorkerModal] = useState(false);
  const [workerName, setWorkerName] = useState('');
  const [workerScopeKey, setWorkerScopeKey] = useState(
    `${activeStoreId}:${managerBranch.id}`
  );
  const [workerPin, setWorkerPin] = useState('');
  const [workerFormError, setWorkerFormError] = useState('');
  const [resetPinWorker, setResetPinWorker] = useState<{
    worker: Worker;
    storeId: string;
  } | null>(null);
  const [newWorkerPin, setNewWorkerPin] = useState('');
  const [resetPinError, setResetPinError] = useState('');

  // Assistant manager assignment popup state (when primary manager has > 1 store)
  const isPrimaryMultiStore = !assistantManager && managerOwnedStores.length > 1;
  const storesMissingAssistant = useMemo(
    () =>
      managerOwnedStores.filter(
        (st) => !(st.assistantManagers && st.assistantManagers.length > 0)
      ),
    [managerOwnedStores]
  );
  const needsAssistantManagers =
    isPrimaryMultiStore && storesMissingAssistant.length > 0;

  const [showAssistantModal, setShowAssistantModal] = useState(false);
  const [assistantModalStoreId, setAssistantModalStoreId] = useState<string | null>(
    null
  );
  const [dismissedAssistantPrompt, setDismissedAssistantPrompt] =
    useState(false);
  const [assistantDrafts, setAssistantDrafts] = useState<
    Record<string, AssistantDraft>
  >({});
  const [assistantFormError, setAssistantFormError] = useState('');

  // Sales log state
  const [salesSearch, setSalesSearch] = useState('');
  const [salesScopeFilter, setSalesScopeFilter] = useState<string>('all');
  const [salesPaymentFilter, setSalesPaymentFilter] = useState<string>('all');
  const [salesWorkerFilter, setSalesWorkerFilter] = useState<string>('all');
  const [selectedReceipt, setSelectedReceipt] = useState<SaleRecord | null>(null);

  useEffect(() => {
    if (!isMultiStore) {
      setInventoryScopeFilter('all');
      setSalesScopeFilter('all');
    } else {
      if (
        inventoryScopeFilter !== 'all' &&
        !comparisonScopes.some((sc) => sc.key === inventoryScopeFilter)
      ) {
        setInventoryScopeFilter('all');
      }
      if (
        salesScopeFilter !== 'all' &&
        !comparisonScopes.some((sc) => sc.key === salesScopeFilter)
      ) {
        setSalesScopeFilter('all');
      }
    }
  }, [isMultiStore, comparisonScopes, inventoryScopeFilter, salesScopeFilter]);

  const openAssistantManagerModal = (targetStoreId?: string) => {
    const initial: Record<string, AssistantDraft> = {};
    for (const st of managerOwnedStores) {
      const existing = st.assistantManagers?.[0];
      const firstWorker = st.workers[0];
      if (existing) {
        const linkedWorker = existing.workerId
          ? st.workers.find((w) => w.id === existing.workerId)
          : undefined;
        initial[st.id] = {
          mode: linkedWorker ? 'existing_worker' : 'new',
          workerId: linkedWorker?.id ?? firstWorker?.id ?? '',
          fullName: existing.fullName,
          contact: existing.contact,
          pin: existing.pin,
        };
      } else if (firstWorker) {
        initial[st.id] = {
          mode: 'existing_worker',
          workerId: firstWorker.id,
          fullName: firstWorker.fullName,
          contact: '',
          pin: firstWorker.pin,
        };
      } else {
        initial[st.id] = {
          mode: 'new',
          workerId: '',
          fullName: '',
          contact: '',
          pin: '',
        };
      }
    }
    setAssistantDrafts(initial);
    setAssistantFormError('');
    setAssistantModalStoreId(targetStoreId ?? null);
    setShowAssistantModal(true);
  };

  useEffect(() => {
    if (
      activeTab === 'team' &&
      needsAssistantManagers &&
      !dismissedAssistantPrompt &&
      !showAssistantModal
    ) {
      openAssistantManagerModal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, needsAssistantManagers, dismissedAssistantPrompt]);

  const canSwitchOverviewStore =
    !assistantManager && (managerOwnedStores.length > 1 || branches.length > 1);

  const overviewIncludedScopes = useMemo(() => {
    if (assistantManager || !canSwitchOverviewStore) {
      return comparisonScopes.filter(
        (sc) => sc.storeId === activeStoreId && sc.branchId === managerBranch.id
      );
    }
    if (overviewScopeSelection === 'all') {
      return comparisonScopes;
    }
    if (overviewScopeSelection.startsWith('branch:')) {
      const targetBranchId = overviewScopeSelection.slice('branch:'.length);
      const matched = comparisonScopes.filter(
        (sc) => sc.storeId === activeStoreId && sc.branchId === targetBranchId
      );
      return matched.length > 0 ? matched : comparisonScopes.slice(0, 1);
    }
    const matchedStore = comparisonScopes.filter(
      (sc) => sc.storeId === overviewScopeSelection
    );
    return matchedStore.length > 0
      ? matchedStore
      : comparisonScopes.filter((sc) => sc.storeId === activeStoreId);
  }, [
    assistantManager,
    canSwitchOverviewStore,
    comparisonScopes,
    overviewScopeSelection,
    activeStoreId,
    managerBranch.id,
  ]);

  const isViewingAllStores =
    canSwitchOverviewStore && overviewScopeSelection === 'all';

  const overviewHeaderInfo = useMemo(() => {
    if (isViewingAllStores) {
      const totalStaff = overviewIncludedScopes.reduce((sum, sc) => {
        const count = sc.workers.filter((w) => w.branchId === sc.branchId).length;
        return sum + count;
      }, 0);
      const totalGoods = Array.from(
        new Set(
          overviewIncludedScopes.flatMap((sc) =>
            sc.products.map((p) => p.name.trim().toLowerCase())
          )
        )
      ).length;
      const scopeDescriptor =
        managerOwnedStores.length > 1
          ? `${managerOwnedStores.length} stores · ${overviewIncludedScopes.length} branches`
          : `${overviewIncludedScopes.length} branches`;
      return {
        title: 'All Stores',
        subtitle: `${scopeDescriptor} · ${totalStaff} staff · ${totalGoods} products · ${storeConfig.currency}`,
      };
    }

    const firstScope = overviewIncludedScopes[0];
    const matchedStore = managerOwnedStores.find(
      (s) => s.id === (firstScope?.storeId ?? activeStoreId)
    );
    if (overviewIncludedScopes.length > 1 && matchedStore) {
      return {
        title: matchedStore.storeConfig.storeName,
        subtitle: `${overviewIncludedScopes.length} branches · ${matchedStore.workers.length} staff · ${matchedStore.storeConfig.currency}`,
      };
    }

    const singleLabel = firstScope?.label ?? managerBranch.name;
    const singleAddress = firstScope?.address ?? managerBranch.address;
    const branchStaffCount = firstScope
      ? firstScope.workers.filter((w) => w.branchId === firstScope.branchId).length
      : workers.filter((w) => w.branchId === managerBranch.id).length;
    const estGoods =
      matchedStore?.storeConfig.estimatedGoodsCount ??
      storeConfig.estimatedGoodsCount;
    const curr = matchedStore?.storeConfig.currency ?? storeConfig.currency;

    return {
      title: singleLabel,
      subtitle: `${singleAddress} · ${branchStaffCount} staff · Est. ${estGoods} goods · ${curr}`,
    };
  }, [
    isViewingAllStores,
    overviewIncludedScopes,
    managerOwnedStores,
    storeConfig.currency,
    storeConfig.estimatedGoodsCount,
    activeStoreId,
    managerBranch.name,
    managerBranch.address,
    managerBranch.id,
    workers,
  ]);

  const periodLabels = useMemo(() => {
    if (overviewDateRange === 'week') {
      return {
        revenueTitle: "This Week's Revenue",
        profitTitle: "Week's Profit",
        ordersTitle: "This Week's Orders",
        phrase: 'this week',
        emptyNetSub: 'Net profit this week',
      };
    }
    if (overviewDateRange === 'month') {
      return {
        revenueTitle: "This Month's Revenue",
        profitTitle: "Month's Profit",
        ordersTitle: "This Month's Orders",
        phrase: 'this month',
        emptyNetSub: 'Net profit this month',
      };
    }
    return {
      revenueTitle: "Today's Revenue",
      profitTitle: "Today's Profit",
      ordersTitle: "Today's Orders",
      phrase: 'today',
      emptyNetSub: 'Net profit today',
    };
  }, [overviewDateRange]);

  // Period sales across selected Overview scope(s), newest first
  const overviewTodaysSales = useMemo(() => {
    const seenSaleIds = new Set<string>();
    const combined: Array<{ sale: SaleRecord; scope: ComparisonScope }> = [];

    for (const sc of overviewIncludedScopes) {
      for (const s of sc.sales) {
        if (
          s.branchId === sc.branchId &&
          isWithinDateRange(s.createdAt, overviewDateRange) &&
          !seenSaleIds.has(s.id)
        ) {
          seenSaleIds.add(s.id);
          combined.push({ sale: s, scope: sc });
        }
      }
    }

    return combined.sort((a, b) => {
      const tA = new Date(a.sale.createdAt).getTime();
      const tB = new Date(b.sale.createdAt).getTime();
      if (tB !== tA) return tB - tA;
      return b.sale.receiptNumber.localeCompare(a.sale.receiptNumber);
    });
  }, [overviewIncludedScopes, overviewDateRange]);

  // Period expenses across selected Overview scope(s), newest first
  const overviewPeriodExpenses = useMemo(() => {
    const seenIds = new Set<string>();
    const combined: Array<{ expense: ExpenseRecord; scope: ComparisonScope }> = [];

    for (const sc of overviewIncludedScopes) {
      for (const exp of sc.expenses) {
        if (seenIds.has(exp.id)) continue;
        if (exp.branchId && exp.branchId !== sc.branchId) continue;
        if (isWithinDateRange(exp.createdAt, overviewDateRange)) {
          seenIds.add(exp.id);
          combined.push({ expense: exp, scope: sc });
        }
      }
    }

    return combined.sort(
      (a, b) =>
        new Date(b.expense.createdAt).getTime() -
        new Date(a.expense.createdAt).getTime()
    );
  }, [overviewIncludedScopes, overviewDateRange]);

  const overviewActiveOrders = useMemo(
    () => overviewTodaysSales.filter((entry) => entry.sale.status !== 'Voided'),
    [overviewTodaysSales]
  );

  const overviewTodaysRevenue = useMemo(
    () =>
      overviewTodaysSales.reduce(
        (sum, entry) => sum + getSaleNetTotal(entry.sale),
        0
      ),
    [overviewTodaysSales]
  );

  // Accepted payment methods configured by manager for the active Overview scope(s)
  const overviewAcceptedPaymentMethods = useMemo<PaymentMethod[]>(() => {
    const order: PaymentMethod[] = ['Cash', 'Mobile Money', 'Card', 'Credit'];
    const enabled = new Set<PaymentMethod>();
    for (const sc of overviewIncludedScopes) {
      for (const method of sc.acceptedPaymentMethods) {
        enabled.add(method);
      }
    }
    const list = order.filter((m) => enabled.has(m));
    return list.length > 0 ? list : ['Cash'];
  }, [overviewIncludedScopes]);

  // Payment breakdown (Cash vs Mobile Money vs Card vs Credit vs Expenses) — net & split-aware
  const overviewPaymentBreakdown = useMemo(() => {
    let cashTotal = 0;
    let cashCount = 0;
    let momoTotal = 0;
    let momoCount = 0;
    let mtnTotal = 0;
    let airtelTotal = 0;
    let cardTotal = 0;
    let cardCount = 0;
    let creditTotal = 0;
    let creditCount = 0;
    let unitsSold = 0;

    for (const { sale } of overviewTodaysSales) {
      if (sale.status === 'Voided') continue;
      for (const item of sale.items) {
        unitsSold += item.quantity;
      }
      const allocs = getSalePaymentAllocations(sale);
      let hasCash = false;
      let hasMomo = false;
      let hasCard = false;
      let hasCredit = false;
      for (const sp of allocs) {
        if (sp.method === 'Cash') {
          cashTotal += sp.amount;
          hasCash = true;
        } else if (sp.method === 'Mobile Money') {
          momoTotal += sp.amount;
          hasMomo = true;
          const prov = sp.mobileMoneyProvider ?? sale.mobileMoneyProvider;
          if (prov === 'MTN MoMo') mtnTotal += sp.amount;
          else if (prov === 'Airtel Money') airtelTotal += sp.amount;
        } else if (sp.method === 'Card') {
          cardTotal += sp.amount;
          hasCard = true;
        } else if (sp.method === 'Credit') {
          creditTotal += sp.amount;
          hasCredit = true;
        }
      }
      if (hasCash) cashCount += 1;
      if (hasMomo) momoCount += 1;
      if (hasCard) cardCount += 1;
      if (hasCredit) creditCount += 1;
    }

    let cashDrawerExpenses = 0;
    let momoExpenses = 0;
    let totalExpenses = 0;

    for (const { expense } of overviewPeriodExpenses) {
      totalExpenses += expense.amount;
      if (expense.paidFrom === 'Cash Drawer') {
        cashDrawerExpenses += expense.amount;
      } else if (expense.paidFrom === 'Mobile Money') {
        momoExpenses += expense.amount;
      }
    }

    const expectedCashInDrawer = cashTotal - cashDrawerExpenses;

    return {
      cashTotal,
      cashCount,
      momoTotal,
      momoCount,
      mtnTotal,
      airtelTotal,
      cardTotal,
      cardCount,
      creditTotal,
      creditCount,
      unitsSold,
      cashDrawerExpenses,
      momoExpenses,
      totalExpenses,
      expectedCashInDrawer,
    };
  }, [overviewTodaysSales, overviewPeriodExpenses]);

  // Period Profit & Item Margin breakdown (Net Revenue - Net COGS - Recorded Expenses)
  const overviewProfitMetrics = useMemo(() => {
    let totalRevenue = 0;
    let totalCost = 0;
    const byProductMap = new Map<
      string,
      {
        name: string;
        qty: number;
        revenue: number;
        cost: number;
        profit: number;
      }
    >();

    for (const { sale, scope } of overviewTodaysSales) {
      if (sale.status === 'Voided') continue;
      const productById = new Map(scope.products.map((p) => [p.id, p]));
      const productByName = new Map(
        scope.products.map((p) => [p.name.trim().toLowerCase(), p])
      );
      totalRevenue += getSaleNetTotal(sale);
      totalCost += getSaleCostTotal(sale, productById);

      const refundedQtyByKey = new Map<string, number>();
      for (const rf of sale.refunds ?? []) {
        for (const ri of rf.items) {
          const rKey = ri.productId ?? `name:${ri.name}`;
          refundedQtyByKey.set(rKey, (refundedQtyByKey.get(rKey) ?? 0) + ri.quantity);
        }
      }

      for (const item of sale.items) {
        const rKey = item.productId ?? `name:${item.name}`;
        const refQty = refundedQtyByKey.get(rKey) ?? 0;
        const netQty = Math.max(0, item.quantity - refQty);
        if (refQty > 0) {
          refundedQtyByKey.set(rKey, Math.max(0, refQty - item.quantity));
        }
        if (netQty <= 0) continue;

        const prod =
          (item.productId ? productById.get(item.productId) : undefined) ??
          productByName.get(item.name.trim().toLowerCase());
        const unitCost = prod
          ? prod.costPrice
          : Math.round(item.unitPrice * 0.78);
        const itemCost = unitCost * netQty;
        const itemRev = item.unitPrice * netQty;
        const itemProfit = itemRev - itemCost;

        const key = item.name.trim().toLowerCase();
        const prev = byProductMap.get(key) ?? {
          name: item.name,
          qty: 0,
          revenue: 0,
          cost: 0,
          profit: 0,
        };
        prev.qty += netQty;
        prev.revenue += itemRev;
        prev.cost += itemCost;
        prev.profit += itemProfit;
        byProductMap.set(key, prev);
      }
    }

    const totalExpenses = overviewPaymentBreakdown.totalExpenses;
    const grossProfit = totalRevenue - totalCost;
    const netProfit = grossProfit - totalExpenses;
    const marginPercent =
      totalRevenue > 0 ? Math.round((netProfit / totalRevenue) * 100) : 0;
    const topProfitItems = Array.from(byProductMap.values()).sort(
      (a, b) => b.profit - a.profit
    );

    return {
      totalRevenue,
      totalCost,
      totalExpenses,
      grossProfit,
      netProfit,
      marginPercent,
      topProfitItems,
    };
  }, [overviewTodaysSales, overviewPaymentBreakdown.totalExpenses]);

  // Low stock alerts across selected Overview scope(s)
  const overviewLowStockAlerts = useMemo(() => {
    const alerts: Array<{
      product: Product;
      scope: ComparisonScope;
      stock: number;
    }> = [];
    for (const scope of overviewIncludedScopes) {
      for (const product of scope.products) {
        const stock = product.stockByBranch[scope.branchId] ?? 0;
        if (stock <= product.lowStockThreshold) {
          alerts.push({ product, scope, stock });
        }
      }
    }
    return alerts.sort((a, b) => a.stock - b.stock);
  }, [overviewIncludedScopes]);

  // Staff revenue attribution across selected Overview scope(s)
  const overviewRevenueByWorker = useMemo(() => {
    const map = new Map<
      string,
      { workerId: string; workerName: string; revenue: number; txCount: number }
    >();
    for (const { sale, scope } of overviewTodaysSales) {
      if (sale.status === 'Voided') continue;
      const net = getSaleNetTotal(sale);
      const scopeWorkers = scope.workers.filter(
        (w) => w.branchId === scope.branchId
      );
      const canonicalId = resolveCanonicalStaffId(
        sale.workerId,
        scopeWorkers,
        scope.assistantManagers
      );
      const matchedWorker = scopeWorkers.find((w) => w.id === canonicalId);
      const mapKey = `${scope.storeId}:${canonicalId}`;
      const existing = map.get(mapKey);
      if (existing) {
        existing.revenue += net;
        existing.txCount += 1;
      } else {
        map.set(mapKey, {
          workerId: mapKey,
          workerName: matchedWorker?.fullName ?? sale.workerName,
          revenue: net,
          txCount: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [overviewTodaysSales]);

  // Itemized sales rows for Revenue expansion
  const overviewItemizedRevenue = useMemo(() => {
    const rows: Array<{
      id: string;
      receiptNumber: string;
      storeLabel: string;
      itemName: string;
      quantity: number;
      subtotal: number;
      workerName: string;
      paymentMethod: PaymentMethod;
      mobileMoneyProvider?: string;
      createdAt: string;
    }> = [];

    for (const { sale, scope } of overviewTodaysSales) {
      if (sale.status === 'Voided') continue;
      sale.items.forEach((item, idx) => {
        rows.push({
          id: `${sale.id}-item-${idx}`,
          receiptNumber: sale.receiptNumber,
          storeLabel: scope.label,
          itemName: item.name,
          quantity: item.quantity,
          subtotal: item.subtotal,
          workerName: sale.workerName,
          paymentMethod: sale.paymentMethod,
          mobileMoneyProvider: sale.mobileMoneyProvider,
          createdAt: sale.createdAt,
        });
      });
    }

    return rows;
  }, [overviewTodaysSales]);

  // Multi-store / multi-branch comparison rows with Best Performing Store leader badge
  const multiStoreBreakdownRows = useMemo(() => {
    if (!canSwitchOverviewStore || comparisonScopes.length <= 1) return [];

    const rows = comparisonScopes.map((sc) => {
      const periodSales = sc.sales.filter(
        (s) =>
          s.branchId === sc.branchId &&
          isWithinDateRange(s.createdAt, overviewDateRange) &&
          s.status !== 'Voided'
      );
      let revenue = 0;
      let cash = 0;
      let momo = 0;
      for (const s of periodSales) {
        revenue += getSaleNetTotal(s);
        for (const sp of getSalePaymentAllocations(s)) {
          if (sp.method === 'Cash') cash += sp.amount;
          else if (sp.method === 'Mobile Money') momo += sp.amount;
        }
      }
      const lowStockCount = sc.products.filter(
        (p) => (p.stockByBranch[sc.branchId] ?? 0) <= p.lowStockThreshold
      ).length;

      return {
        key: sc.key,
        label: sc.label,
        address: sc.address,
        currency: sc.currency,
        revenue,
        txCount: periodSales.length,
        cash,
        momo,
        lowStockCount,
      };
    });

    const maxRevenue = rows.reduce((max, r) => (r.revenue > max ? r.revenue : max), 0);
    const leaderKey =
      maxRevenue > 0 ? rows.find((r) => r.revenue === maxRevenue)?.key ?? null : null;

    return rows.map((r) => ({
      ...r,
      isLeader: leaderKey === r.key,
    }));
  }, [canSwitchOverviewStore, comparisonScopes, overviewDateRange]);

  // Dynamic Inventory rows across selected store scope or all stores
  const selectedInventoryScope = useMemo(() => {
    if (!isMultiStore) return comparisonScopes[0] ?? null;
    if (inventoryScopeFilter === 'all') return null;
    return comparisonScopes.find((sc) => sc.key === inventoryScopeFilter) ?? null;
  }, [isMultiStore, inventoryScopeFilter, comparisonScopes]);

  const inventoryVisibleScopes = useMemo(
    () => (selectedInventoryScope ? [selectedInventoryScope] : comparisonScopes),
    [selectedInventoryScope, comparisonScopes]
  );

  const unifiedProducts = useMemo(() => {
    if (selectedInventoryScope) {
      return [...selectedInventoryScope.products];
    }
    const byName = new Map<string, Product>();
    for (const p of products) {
      byName.set(p.name.trim().toLowerCase(), p);
    }
    if (isMultiStore) {
      for (const scope of comparisonScopes) {
        for (const p of scope.products) {
          const k = p.name.trim().toLowerCase();
          if (!byName.has(k)) {
            byName.set(k, p);
          }
        }
      }
    }
    return Array.from(byName.values());
  }, [selectedInventoryScope, products, isMultiStore, comparisonScopes]);

  const filteredProducts = useMemo(() => {
    const q = inventorySearch.trim().toLowerCase();
    if (!q) return unifiedProducts;
    return unifiedProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [unifiedProducts, inventorySearch]);

  // Workers arranged strictly by store (not alphabetically across stores)
  const workersByStore = useMemo(() => {
    return comparisonScopes.map((sc) => ({
      scopeKey: sc.key,
      storeId: sc.storeId,
      branchId: sc.branchId,
      storeLabel: sc.label,
      address: sc.address,
      workers: sc.workers.filter((w) => w.branchId === sc.branchId),
    }));
  }, [comparisonScopes]);

  const scopedWorkers = useMemo(() => {
    return workersByStore.flatMap((group) =>
      group.workers.map((w) => ({
        worker: w,
        storeId: group.storeId,
        scopeKey: group.scopeKey,
        storeLabel: group.storeLabel,
      }))
    );
  }, [workersByStore]);

  // Dynamic Sales History across all scopes (always newest first)
  const scopedSales = useMemo(() => {
    if (!isMultiStore) {
      return sortSalesNewestFirst(sales).map((s) => ({
        sale: s,
        scopeKey: `${activeStoreId}:${s.branchId}`,
        storeLabel: s.branchName,
        canonicalWorkerId: resolveCanonicalStaffId(
          s.workerId,
          workers,
          assistantManagers
        ),
      }));
    }
    const all: Array<{
      sale: SaleRecord;
      scopeKey: string;
      storeLabel: string;
      canonicalWorkerId: string;
    }> = [];
    for (const st of managerOwnedStores) {
      for (const s of st.sales) {
        all.push({
          sale: s,
          scopeKey: `${st.id}:${s.branchId}`,
          storeLabel: s.branchName,
          canonicalWorkerId: resolveCanonicalStaffId(
            s.workerId,
            st.workers,
            st.assistantManagers ?? []
          ),
        });
      }
    }
    return all.sort(
      (a, b) =>
        new Date(b.sale.createdAt).getTime() - new Date(a.sale.createdAt).getTime()
    );
  }, [isMultiStore, sales, activeStoreId, workers, assistantManagers, managerOwnedStores]);

  const filteredSales = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    return scopedSales.filter(({ sale, scopeKey, canonicalWorkerId }) => {
      if (isMultiStore && salesScopeFilter !== 'all' && scopeKey !== salesScopeFilter) {
        return false;
      }
      if (salesPaymentFilter !== 'all' && sale.paymentMethod !== salesPaymentFilter) {
        return false;
      }
      if (
        salesWorkerFilter !== 'all' &&
        canonicalWorkerId !== salesWorkerFilter &&
        sale.workerId !== salesWorkerFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        sale.receiptNumber.toLowerCase().includes(q) ||
        sale.workerName.toLowerCase().includes(q) ||
        sale.items.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [
    scopedSales,
    isMultiStore,
    salesScopeFilter,
    salesPaymentFilter,
    salesWorkerFilter,
    salesSearch,
  ]);

  const filteredSalesTotal = useMemo(
    () =>
      filteredSales.reduce(
        (sum, item) => sum + getSaleNetTotal(item.sale),
        0
      ),
    [filteredSales]
  );

  const uniqueWorkerOptionsInSales = useMemo(() => {
    const map = new Map<string, string>();
    for (const { worker } of scopedWorkers) {
      map.set(worker.id, worker.fullName);
    }
    for (const { sale, canonicalWorkerId } of scopedSales) {
      if (!map.has(canonicalWorkerId)) {
        map.set(canonicalWorkerId, sale.workerName);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [scopedWorkers, scopedSales]);

  const handleOpenAddProductModal = () => {
    const defaultScopeKey =
      inventoryScopeFilter !== 'all' &&
      comparisonScopes.some((sc) => sc.key === inventoryScopeFilter)
        ? inventoryScopeFilter
        : comparisonScopes.find(
            (sc) => sc.storeId === activeStoreId && sc.branchId === managerBranch.id
          )?.key ??
          comparisonScopes[0]?.key ??
          `${activeStoreId}:${managerBranch.id}`;
    setNewProdScopeKey(defaultScopeKey);
    setNewProdBarcode('');
    setNewProdInitialStock('20');
    setProductFormError('');
    setShowAddProductModal(true);
  };

  const handleOpenAddWorkerModal = () => {
    const defaultScopeKey =
      comparisonScopes.find(
        (sc) => sc.storeId === activeStoreId && sc.branchId === managerBranch.id
      )?.key ??
      comparisonScopes[0]?.key ??
      `${activeStoreId}:${managerBranch.id}`;
    setWorkerName('');
    setWorkerPin('');
    setWorkerScopeKey(defaultScopeKey);
    setWorkerFormError('');
    setShowAddWorkerModal(true);
  };

  const handleAddProductSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newProdName.trim();
    const category = newProdCategory.trim() || 'General';
    const costPrice = Number(newProdCost);
    const sellingPrice = Number(newProdPrice);
    const threshold = Math.max(1, Math.floor(Number(newProdThreshold) || 10));

    if (!name) {
      setProductFormError('Product name is required.');
      return;
    }
    if (!Number.isFinite(costPrice) || costPrice <= 0) {
      setProductFormError('Enter a valid cost price.');
      return;
    }
    if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) {
      setProductFormError('Enter a valid selling price.');
      return;
    }

    const targetScope =
      comparisonScopes.find((sc) => sc.key === newProdScopeKey) ??
      comparisonScopes[0];
    if (!targetScope) return;

    const barcodeCheck = validateUniqueBarcode(
      targetScope.products,
      newProdBarcode
    );
    if (!barcodeCheck.ok) {
      setProductFormError(barcodeCheck.error);
      return;
    }

    const initialStock = Math.max(0, Math.floor(Number(newProdInitialStock) || 0));
    const stockByBranch: Record<string, number> = {
      [targetScope.branchId]: initialStock,
    };
    const initialStockByScope: Record<string, number> = {
      [targetScope.key]: initialStock,
    };

    onAddProduct(
      {
        name,
        category,
        ...(barcodeCheck.normalized ? { barcode: barcodeCheck.normalized } : {}),
        costPrice: Math.round(costPrice),
        sellingPrice: Math.round(sellingPrice),
        isQuickPick: newProdQuickPick,
        lowStockThreshold: threshold,
        stockByBranch,
      },
      initialStockByScope
    );

    setNewProdName('');
    setNewProdBarcode('');
    setNewProdCost('');
    setNewProdPrice('');
    setNewProdThreshold('10');
    setNewProdQuickPick(false);
    setNewProdInitialStock('20');
    setProductFormError('');
    setShowAddProductModal(false);
  };

  const handleConfirmRestock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockTarget) return;
    const qty = Math.floor(Number(restockQty));
    if (!Number.isFinite(qty) || qty <= 0) return;

    const targetScope =
      comparisonScopes.find((sc) => sc.key === restockTarget.scopeKey) ??
      comparisonScopes[0];
    if (!targetScope) return;

    onRestockProduct(
      restockTarget.product.name,
      restockTarget.product.id,
      targetScope.storeId,
      targetScope.branchId,
      qty
    );
    setRestockTarget(null);
    setRestockQty('20');
  };

  const handleConfirmEditPrice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPriceTarget) return;
    const cost = Math.round(Number(editCostPrice));
    const sell = Math.round(Number(editSellingPrice));
    if (!Number.isFinite(cost) || cost <= 0 || !Number.isFinite(sell) || sell <= 0) {
      setEditPriceError('Enter valid cost and selling prices.');
      return;
    }
    const barcodeCheck = validateUniqueBarcode(
      products,
      editBarcode,
      editPriceTarget.id
    );
    if (!barcodeCheck.ok) {
      setEditPriceError(barcodeCheck.error);
      return;
    }
    onUpdateProduct(editPriceTarget.id, {
      costPrice: cost,
      sellingPrice: sell,
      barcode: barcodeCheck.normalized,
    });
    setEditPriceTarget(null);
    setEditPriceError('');
  };

  const handleAddWorkerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fullName = workerName.trim();
    const pin = workerPin.trim();

    const targetScope =
      comparisonScopes.find((sc) => sc.key === workerScopeKey) ??
      comparisonScopes[0];
    if (!targetScope) return;

    if (!fullName) {
      setWorkerFormError('Enter worker full name.');
      return;
    }
    if (
      targetScope.workers.some(
        (w) =>
          w.branchId === targetScope.branchId &&
          w.fullName.trim().toLowerCase() === fullName.toLowerCase()
      )
    ) {
      setWorkerFormError('A worker with that name already exists in this store.');
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      setWorkerFormError('PIN must be 4 digits.');
      return;
    }
    if (
      targetScope.workers.some(
        (w) => w.branchId === targetScope.branchId && w.pin === pin
      )
    ) {
      setWorkerFormError('Another worker in this store already uses that PIN.');
      return;
    }

    onAddWorker(
      {
        fullName,
        branchId: targetScope.branchId,
        role: 'Cashier',
        pin,
        status: 'Active',
      },
      targetScope.storeId
    );

    setWorkerName('');
    setWorkerPin('');
    setWorkerFormError('');
    setShowAddWorkerModal(false);
  };

  const handleConfirmPinReset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPinWorker) return;
    const trimmed = newWorkerPin.trim();
    if (!/^\d{4}$/.test(trimmed)) {
      setResetPinError('PIN must be 4 digits.');
      return;
    }

    const scope = comparisonScopes.find(
      (sc) =>
        sc.storeId === resetPinWorker.storeId &&
        sc.branchId === resetPinWorker.worker.branchId
    );
    if (
      scope &&
      scope.workers.some(
        (w) =>
          w.id !== resetPinWorker.worker.id &&
          w.branchId === resetPinWorker.worker.branchId &&
          w.pin === trimmed
      )
    ) {
      setResetPinError('Another worker in this store already uses that PIN.');
      return;
    }

    onUpdateWorker(
      resetPinWorker.worker.id,
      { pin: trimmed },
      resetPinWorker.storeId
    );
    setResetPinWorker(null);
    setNewWorkerPin('');
    setResetPinError('');
  };

  const handleSaveAssistantManagers = (e: React.FormEvent) => {
    e.preventDefault();
    const built: Array<{
      storeId: string;
      branchId: string;
      workerId?: string;
      fullName: string;
      contact: string;
      pin: string;
    }> = [];

    const storesToSave = assistantModalStoreId
      ? managerOwnedStores.filter((st) => st.id === assistantModalStoreId)
      : managerOwnedStores;

    for (const st of storesToSave) {
      const draft = assistantDrafts[st.id];
      const primaryBranchId = st.branches[0]?.id ?? '';
      if (!draft) {
        setAssistantFormError(
          `Choose an assistant manager for ${st.storeConfig.storeName}.`
        );
        return;
      }

      if (draft.mode === 'existing_worker') {
        const worker = st.workers.find((w) => w.id === draft.workerId);
        if (!worker) {
          setAssistantFormError(
            `Select a staff member for ${st.storeConfig.storeName}.`
          );
          return;
        }
        if (!/^\d{4}$/.test(draft.pin.trim())) {
          setAssistantFormError(
            `PIN for ${st.storeConfig.storeName} must be 4 digits.`
          );
          return;
        }
        built.push({
          storeId: st.id,
          branchId: worker.branchId || primaryBranchId,
          workerId: worker.id,
          fullName: worker.fullName,
          contact: draft.contact.trim(),
          pin: draft.pin.trim(),
        });
      } else {
        if (!draft.fullName.trim()) {
          setAssistantFormError(
            `Enter assistant manager name for ${st.storeConfig.storeName}.`
          );
          return;
        }
        if (!draft.contact.trim()) {
          setAssistantFormError(
            `Enter email or phone for ${st.storeConfig.storeName}.`
          );
          return;
        }
        if (!/^\d{4}$/.test(draft.pin.trim())) {
          setAssistantFormError(
            `PIN for ${st.storeConfig.storeName} must be 4 digits.`
          );
          return;
        }
        built.push({
          storeId: st.id,
          branchId: primaryBranchId,
          fullName: draft.fullName.trim(),
          contact: draft.contact.trim(),
          pin: draft.pin.trim(),
        });
      }
    }

    setAssistantFormError('');
    setDismissedAssistantPrompt(false);
    setAssistantModalStoreId(null);
    setShowAssistantModal(false);
    onAssignAssistantManagers(built);
  };

  const toggleDetail = (card: Exclude<OverviewCardDetail, null>) => {
    setSelectedOverviewDetail((prev) => (prev === card ? null : card));
  };

  const tabs: Array<{ id: ManagerTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'inventory', label: 'Inventory' },
    { id: 'team', label: 'Team' },
    { id: 'sales', label: 'Sales' },
    { id: 'ma', label: 'M&A' },
  ];

  const activePersonName = assistantManager?.fullName ?? manager.fullName;
  const activeActor: { id: string; name: string; role: WorkerRole } = assistantManager
    ? {
        id: assistantManager.workerId ?? assistantManager.id,
        name: assistantManager.fullName,
        role: 'Assistant Manager',
      }
    : {
        id: manager.id,
        name: manager.fullName,
        role: 'Manager',
      };

  const pendingApprovals = useMemo(
    () => approvals.filter((a) => a.status === 'Pending'),
    [approvals]
  );
  const pendingRestocks = useMemo(
    () => restockRequests.filter((r) => r.status === 'Pending'),
    [restockRequests]
  );
  const submittedCounts = useMemo(
    () => stockCounts.filter((c) => c.status === 'Submitted'),
    [stockCounts]
  );

  const openQuickRestockModal = () => {
    const defaultScope = overviewIncludedScopes[0] ?? comparisonScopes[0];
    if (!defaultScope) return;
    setQuickRestockScopeKey(defaultScope.key);
    setQuickRestockProductId(defaultScope.products[0]?.id ?? '');
    setQuickRestockQty('10');
    setQuickRestockError('');
    setShowQuickRestockModal(true);
  };

  const openExpenseModal = () => {
    const defaultScope = overviewIncludedScopes[0] ?? comparisonScopes[0];
    if (!defaultScope) return;
    setExpenseScopeKey(defaultScope.key);
    setExpenseCategory('Delivery / Boda');
    setExpenseDescription('');
    setExpenseAmount('');
    setExpensePaidFrom('Cash Drawer');
    setExpenseError('');
    setShowExpenseModal(true);
  };

  const handleQuickRestockSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetScope =
      comparisonScopes.find((sc) => sc.key === quickRestockScopeKey) ??
      comparisonScopes[0];
    const targetProduct = targetScope?.products.find(
      (p) => p.id === quickRestockProductId
    );
    const qty = Math.floor(Number(quickRestockQty));
    if (!targetScope || !targetProduct) {
      setQuickRestockError('Please select a product to restock.');
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setQuickRestockError('Enter a quantity greater than zero.');
      return;
    }
    onRestockProduct(
      targetProduct.name,
      targetProduct.id,
      targetScope.storeId,
      targetScope.branchId,
      qty
    );
    setShowQuickRestockModal(false);
  };

  const handleRecordExpenseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const targetScope =
      comparisonScopes.find((sc) => sc.key === expenseScopeKey) ??
      comparisonScopes[0];
    const amt = Math.round(Number(expenseAmount));
    const desc = expenseDescription.trim() || expenseCategory;
    if (!targetScope) {
      setExpenseError('No store selected.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setExpenseError('Enter a valid expense amount.');
      return;
    }
    onAddExpense?.(
      {
        category: expenseCategory,
        description: desc,
        amount: amt,
        paidFrom: expensePaidFrom,
        branchId: targetScope.branchId,
        branchName: targetScope.label,
        recordedBy: activePersonName,
      },
      targetScope.storeId
    );
    setShowExpenseModal(false);
  };

  const getProductInScope = (product: Product, scope: ComparisonScope): Product | null =>
    scope.products.find(
      (p) => p.name.trim().toLowerCase() === product.name.trim().toLowerCase()
    ) ?? null;

  const getProductStockInScope = (product: Product, scope: ComparisonScope): number => {
    const match = getProductInScope(product, scope);
    if (!match) return 0;
    return match.stockByBranch[scope.branchId] ?? 0;
  };

  return (
    <div className="min-h-dvh bg-black text-[#F5F5F7] flex flex-col">
      {/* Clean Apple Top Navigation */}
      <header className="border-b border-white/[0.08] bg-black/80 backdrop-blur-xl sticky top-0 z-30">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-12 sm:h-14 flex items-center justify-between gap-4 sm:gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex items-center gap-2 text-sm font-display font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
              <BrandMark className="h-4 w-4 text-white shrink-0" />
              Point of Sale
            </span>
            <span className="text-white/20 hidden sm:inline" aria-hidden="true">
              /
            </span>
            <span className="text-xs text-[#86868B] hidden sm:inline truncate">
              {activePersonName}
              {assistantManager ? ' (Assistant Manager)' : ''}
            </span>
          </div>

          <nav
            aria-label="Manager sections"
            className="hidden md:flex items-center gap-1 p-1 rounded-xl bg-white/[0.06]"
          >
            {tabs.map((tab) => {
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

          <button
            type="button"
            onClick={onExitToTerminal}
            className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors whitespace-nowrap shrink-0 py-2"
          >
            Sign Out
          </button>
        </div>
      </header>

      {/* Mobile & Portrait Tablet Navigation Strip */}
      <div className="md:hidden border-b border-white/[0.08] bg-[#080809] px-4 py-2 space-y-2">
        <p className="sm:hidden text-xs text-[#86868B] truncate">
          {activePersonName}
          {assistantManager ? ' (Assistant Manager)' : ''}
        </p>
        <nav
          aria-label="Manager sections mobile"
          className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.06] overflow-x-auto no-scrollbar"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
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

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-3.5 sm:px-6 pt-5 pb-6 sm:pt-8 sm:pb-8 space-y-6 sm:space-y-8">
        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <>
            <section>
              {/* Header with Unified Store Switcher (incl. All Stores) + Register New Store CTA */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 mb-4 sm:mb-5">
                <div className="min-w-0">
                  <h1 className="text-2xl sm:text-4xl font-display font-semibold tracking-[-0.025em] text-white truncate">
                    {overviewHeaderInfo.title}
                  </h1>
                  <p className="text-[11px] sm:text-xs text-[#86868B] mt-1">
                    {overviewHeaderInfo.subtitle}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
                  {canSwitchOverviewStore && (
                    <select
                      aria-label="Switch store"
                      value={
                        overviewScopeSelection === 'all'
                          ? 'all'
                          : managerOwnedStores.length === 1 && branches.length > 1
                          ? overviewScopeSelection.startsWith('branch:')
                            ? overviewScopeSelection
                            : `branch:${managerBranch.id}`
                          : overviewScopeSelection
                      }
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setSelectedOverviewDetail(null);
                        setOverviewScopeSelection(nextVal);
                        if (nextVal !== 'all' && !nextVal.startsWith('branch:')) {
                          onSelectOwnedStore(nextVal);
                        }
                      }}
                      className="rounded-xl bg-[#141416] border border-white/[0.12] px-3 py-2 sm:px-3.5 sm:py-2.5 text-xs font-medium text-white focus:outline-none focus:border-[#0A84FF]"
                    >
                      <option value="all">All Stores</option>
                      {managerOwnedStores.length > 1
                        ? managerOwnedStores.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.storeConfig.storeName}
                            </option>
                          ))
                        : branches.map((br) => (
                            <option key={br.id} value={`branch:${br.id}`}>
                              {br.name}
                            </option>
                          ))}
                    </select>
                  )}

                  {!assistantManager && (
                    <button
                      type="button"
                      onClick={onRegisterNewStore}
                      className="inline-flex items-center gap-1.5 sm:gap-2 rounded-xl bg-white px-3.5 py-2 sm:px-5 sm:py-2.5 text-xs sm:text-sm font-bold text-black hover:bg-neutral-200 transition-colors shadow-sm whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4 stroke-[2.5]" />
                      Register New Store
                    </button>
                  )}
                </div>
              </div>

              {/* Quick Actions & Date Filter Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 mb-5 sm:mb-7">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={openQuickRestockModal}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#141416] px-3 py-2 text-xs font-medium text-white hover:bg-[#1C1C1E] hover:border-white/[0.22] transition-colors whitespace-nowrap"
                  >
                    <PackagePlus className="h-3.5 w-3.5 text-[#30D158]" />
                    + Add Stock
                  </button>
                  {onAddExpense && (
                    <button
                      type="button"
                      onClick={openExpenseModal}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#141416] px-3 py-2 text-xs font-medium text-white hover:bg-[#1C1C1E] hover:border-white/[0.22] transition-colors whitespace-nowrap"
                    >
                      <Receipt className="h-3.5 w-3.5 text-[#FF9F0A]" />
                      Record Expense
                    </button>
                  )}
                  {onOpenTill && (
                    <button
                      type="button"
                      onClick={onOpenTill}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#0A84FF]/35 bg-[#0A84FF]/15 px-3 py-2 text-xs font-semibold text-[#5EB1FF] hover:bg-[#0A84FF]/25 hover:text-white transition-colors whitespace-nowrap"
                    >
                      <ShoppingBag className="h-3.5 w-3.5" />
                      Open Till / Sell
                    </button>
                  )}
                </div>

                <div
                  role="group"
                  aria-label="Date range filter"
                  className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#141416] border border-white/[0.08] self-start sm:self-auto"
                >
                  {(
                    [
                      { id: 'today', label: 'Today' },
                      { id: 'week', label: 'This Week' },
                      { id: 'month', label: 'This Month' },
                    ] as Array<{ id: DateRangeFilter; label: string }>
                  ).map((opt) => {
                    const active = overviewDateRange === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setOverviewDateRange(opt.id)}
                        className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#2C2C2E] text-white'
                            : 'text-[#86868B] hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Pending Approvals & Action Queue Strip */}
              {(pendingApprovals.length > 0 ||
                pendingRestocks.length > 0 ||
                submittedCounts.length > 0) && (
                <div className="mb-4 rounded-2xl border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 p-3.5 sm:p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-white">
                      <ShieldAlert className="h-4 w-4 text-[#FF9F0A] shrink-0" />
                      <span>
                        Action Needed:{' '}
                        {[
                          pendingApprovals.length > 0
                            ? `${pendingApprovals.length} void/refund`
                            : '',
                          pendingRestocks.length > 0
                            ? `${pendingRestocks.length} restock`
                            : '',
                          submittedCounts.length > 0
                            ? `${submittedCounts.length} stock count`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                    {(pendingRestocks.length > 0 || submittedCounts.length > 0) && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('inventory')}
                        className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                      >
                        Review in Inventory →
                      </button>
                    )}
                  </div>

                  {pendingApprovals.length > 0 && onResolveApprovalRequest && (
                    <div className="space-y-2 pt-1">
                      {pendingApprovals.map((req) => (
                        <div
                          key={req.id}
                          className="rounded-xl border border-white/[0.08] bg-black/40 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-semibold text-white uppercase text-[10px] mr-1.5 text-[#FF9F0A]">
                              {req.type}
                            </span>
                            <span className="font-medium text-white">
                              {req.receiptNumber} ·{' '}
                              {formatCurrency(req.amount, storeConfig.currency)}
                            </span>
                            <p className="text-[11px] text-[#86868B] mt-0.5 truncate">
                              By {req.requestedByName} ({req.branchName}) · {req.reason}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                onResolveApprovalRequest(
                                  req.id,
                                  'Approved',
                                  activeActor
                                )
                              }
                              className="rounded-lg bg-[#30D158] px-3 py-1.5 text-xs font-semibold text-black hover:opacity-90"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onResolveApprovalRequest(
                                  req.id,
                                  'Rejected',
                                  activeActor
                                )
                              }
                              className="rounded-lg border border-[#FF453A]/35 px-3 py-1.5 text-xs font-medium text-[#FF453A] hover:bg-[#FF453A]/15"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 4 Clickable Summary Cards: Revenue, Profit, Orders, Low Stock */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
                <button
                  type="button"
                  onClick={() => toggleDetail('revenue')}
                  className={`text-left rounded-xl sm:rounded-2xl border p-3.5 sm:p-6 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] ${
                    selectedOverviewDetail === 'revenue'
                      ? 'bg-[#1C1C1E] border-[#0A84FF]'
                      : 'bg-[#141416] border-white/[0.08] hover:bg-[#1C1C1E] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                      {periodLabels.revenueTitle}
                    </p>
                    <ChevronRight
                      className={`h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 transition-transform ${
                        selectedOverviewDetail === 'revenue'
                          ? 'rotate-90 text-[#0A84FF]'
                          : 'text-[#6E6E73]'
                      }`}
                    />
                  </div>
                  <p className="text-base sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2 truncate">
                    {formatCurrency(overviewTodaysRevenue, storeConfig.currency)}
                  </p>
                  <p className="text-[10px] sm:text-xs text-[#86868B] mt-1 sm:mt-1.5 truncate">
                    Tap for Cash &amp; MoMo split
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => toggleDetail('profit')}
                  className={`text-left rounded-xl sm:rounded-2xl border p-3.5 sm:p-6 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] ${
                    selectedOverviewDetail === 'profit'
                      ? 'bg-[#1C1C1E] border-[#0A84FF]'
                      : 'bg-[#141416] border-white/[0.08] hover:bg-[#1C1C1E] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                      {periodLabels.profitTitle}
                    </p>
                    <ChevronRight
                      className={`h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 transition-transform ${
                        selectedOverviewDetail === 'profit'
                          ? 'rotate-90 text-[#0A84FF]'
                          : 'text-[#6E6E73]'
                      }`}
                    />
                  </div>
                  <p
                    className={`text-base sm:text-2xl font-display font-semibold tabular-nums mt-1.5 sm:mt-2 truncate ${
                      overviewProfitMetrics.netProfit > 0
                        ? 'text-[#30D158]'
                        : overviewProfitMetrics.netProfit < 0
                        ? 'text-[#FF453A]'
                        : 'text-white'
                    }`}
                  >
                    {formatCurrency(
                      overviewProfitMetrics.netProfit,
                      storeConfig.currency
                    )}
                  </p>
                  <p className="text-[10px] sm:text-xs text-[#86868B] mt-1 sm:mt-1.5 tabular-nums truncate">
                    {overviewProfitMetrics.totalExpenses > 0
                      ? `After ${formatCurrency(
                          overviewProfitMetrics.totalExpenses,
                          storeConfig.currency
                        )} expenses`
                      : overviewProfitMetrics.totalRevenue > 0
                      ? `${overviewProfitMetrics.marginPercent}% margin`
                      : periodLabels.emptyNetSub}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => toggleDetail('orders')}
                  className={`text-left rounded-xl sm:rounded-2xl border p-3.5 sm:p-6 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] ${
                    selectedOverviewDetail === 'orders'
                      ? 'bg-[#1C1C1E] border-[#0A84FF]'
                      : 'bg-[#141416] border-white/[0.08] hover:bg-[#1C1C1E] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                      Orders
                    </p>
                    <ChevronRight
                      className={`h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 transition-transform ${
                        selectedOverviewDetail === 'orders'
                          ? 'rotate-90 text-[#0A84FF]'
                          : 'text-[#6E6E73]'
                      }`}
                    />
                  </div>
                  <p className="text-base sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2">
                    {overviewActiveOrders.length}
                  </p>
                  <p className="text-[10px] sm:text-xs text-[#86868B] mt-1 sm:mt-1.5 tabular-nums truncate">
                    Avg{' '}
                    {formatCurrency(
                      overviewActiveOrders.length > 0
                        ? overviewTodaysRevenue / overviewActiveOrders.length
                        : 0,
                      storeConfig.currency
                    )}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => toggleDetail('lowStock')}
                  className={`text-left rounded-xl sm:rounded-2xl border p-3.5 sm:p-6 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] ${
                    selectedOverviewDetail === 'lowStock'
                      ? 'bg-[#1C1C1E] border-[#0A84FF]'
                      : 'bg-[#141416] border-white/[0.08] hover:bg-[#1C1C1E] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                      Low Stock
                    </p>
                    <ChevronRight
                      className={`h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 transition-transform ${
                        selectedOverviewDetail === 'lowStock'
                          ? 'rotate-90 text-[#0A84FF]'
                          : 'text-[#6E6E73]'
                      }`}
                    />
                  </div>
                  <p
                    className={`text-base sm:text-2xl font-display font-semibold tabular-nums mt-1.5 sm:mt-2 ${
                      overviewLowStockAlerts.length > 0
                        ? 'text-[#FF9F0A]'
                        : 'text-[#30D158]'
                    }`}
                  >
                    {overviewLowStockAlerts.length}
                  </p>
                  <p className="text-[10px] sm:text-xs text-[#86868B] mt-1 sm:mt-1.5 truncate">
                    {overviewLowStockAlerts.length > 0
                      ? 'Tap to restock'
                      : 'All stocked'}
                  </p>
                </button>
              </div>

              {/* Drill-Down Detail Panel: Revenue (Cash vs Mobile Money + Staff + Items) */}
              {selectedOverviewDetail === 'revenue' && (
                <div className="mt-4 rounded-2xl border border-white/[0.1] bg-[#141416] overflow-hidden">
                  <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-white/[0.06] flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-display font-semibold text-white truncate">
                        {periodLabels.revenueTitle} —{' '}
                        {formatCurrency(overviewTodaysRevenue, storeConfig.currency)}
                      </h2>
                      <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
                        Cash vs. Mobile Money split, items sold and staff attribution ({overviewHeaderInfo.title})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedOverviewDetail(null)}
                      aria-label="Close revenue details"
                      className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white shrink-0"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Cash vs Mobile Money Breakdown */}
                  <div className="px-3.5 sm:px-6 py-3.5 sm:py-4 border-b border-white/[0.06] grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 bg-black/25">
                    <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 sm:p-3.5">
                      <span className="text-[11px] sm:text-xs text-[#86868B] block">
                        Cash
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums mt-1 block truncate">
                        {formatCurrency(
                          overviewPaymentBreakdown.cashTotal,
                          storeConfig.currency
                        )}
                      </span>
                      <span className="text-[10px] sm:text-[11px] text-[#6E6E73] tabular-nums mt-0.5 block">
                        {overviewPaymentBreakdown.cashCount}{' '}
                        {overviewPaymentBreakdown.cashCount === 1 ? 'order' : 'orders'}
                      </span>
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 sm:p-3.5">
                      <span className="text-[11px] sm:text-xs text-[#86868B] block">
                        Mobile Money
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums mt-1 block truncate">
                        {formatCurrency(
                          overviewPaymentBreakdown.momoTotal,
                          storeConfig.currency
                        )}
                      </span>
                      <span className="text-[10px] sm:text-[11px] text-[#6E6E73] tabular-nums mt-0.5 block truncate">
                        {overviewPaymentBreakdown.mtnTotal > 0 ||
                        overviewPaymentBreakdown.airtelTotal > 0
                          ? `MTN ${formatCurrency(overviewPaymentBreakdown.mtnTotal, storeConfig.currency)} · Airtel ${formatCurrency(overviewPaymentBreakdown.airtelTotal, storeConfig.currency)}`
                          : `${overviewPaymentBreakdown.momoCount} ${overviewPaymentBreakdown.momoCount === 1 ? 'order' : 'orders'}`}
                      </span>
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 sm:p-3.5">
                      <span className="text-[11px] sm:text-xs text-[#86868B] block">
                        Card &amp; Credit
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums mt-1 block truncate">
                        {formatCurrency(
                          overviewPaymentBreakdown.cardTotal +
                            overviewPaymentBreakdown.creditTotal,
                          storeConfig.currency
                        )}
                      </span>
                      <span className="text-[10px] sm:text-[11px] text-[#6E6E73] tabular-nums mt-0.5 block truncate">
                        Card {formatCurrency(overviewPaymentBreakdown.cardTotal, storeConfig.currency)} · Credit {formatCurrency(overviewPaymentBreakdown.creditTotal, storeConfig.currency)}
                      </span>
                    </div>

                    <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 sm:p-3.5">
                      <span className="text-[11px] sm:text-xs text-[#86868B] block">
                        Units Sold
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums mt-1 block">
                        {overviewPaymentBreakdown.unitsSold}
                      </span>
                      <span className="text-[10px] sm:text-[11px] text-[#6E6E73] tabular-nums mt-0.5 block truncate">
                        Avg{' '}
                        {formatCurrency(
                          overviewTodaysSales.length > 0
                            ? overviewTodaysRevenue / overviewTodaysSales.length
                            : 0,
                          storeConfig.currency
                        )}
                      </span>
                    </div>
                  </div>

                  {overviewRevenueByWorker.length > 0 && (
                    <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-b border-white/[0.06] grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 bg-black/30">
                      {overviewRevenueByWorker.map((w) => (
                        <div
                          key={w.workerId}
                          className="rounded-xl border border-white/[0.06] bg-[#141416] px-3 py-2.5 sm:px-4 sm:py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-white truncate">
                              {w.workerName}
                            </p>
                            <p className="text-[10px] sm:text-[11px] text-[#86868B] tabular-nums">
                              {w.txCount} {w.txCount === 1 ? 'sale' : 'sales'}
                            </p>
                          </div>
                          <span className="font-mono text-xs sm:text-sm font-semibold text-[#30D158] tabular-nums">
                            {formatCurrency(w.revenue, storeConfig.currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {overviewItemizedRevenue.length === 0 ? (
                    <div className="px-6 py-10 text-center text-sm text-[#86868B]">
                      No sales recorded {periodLabels.phrase} in {overviewHeaderInfo.title}.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                            <th className="py-3 px-6">Item Sold</th>
                            <th className="py-3 px-3 text-center">Qty</th>
                            {isViewingAllStores && (
                              <th className="py-3 px-3">Store</th>
                            )}
                            <th className="py-3 px-3">Sold By (Worker)</th>
                            <th className="py-3 px-3">Receipt</th>
                            <th className="py-3 px-3">Method</th>
                            <th className="py-3 px-3">Time</th>
                            <th className="py-3 px-6 text-right">Money Made</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {overviewItemizedRevenue.map((row) => (
                            <tr key={row.id} className="hover:bg-white/[0.02]">
                              <td className="py-3 px-6 font-medium text-white">
                                {row.itemName}
                              </td>
                              <td className="py-3 px-3 text-center font-mono text-xs text-[#A1A1A6] tabular-nums">
                                {row.quantity}
                              </td>
                              {isViewingAllStores && (
                                <td className="py-3 px-3 text-xs text-[#A1A1A6] whitespace-nowrap">
                                  {row.storeLabel}
                                </td>
                              )}
                              <td className="py-3 px-3 text-white">{row.workerName}</td>
                              <td className="py-3 px-3 font-mono text-xs text-[#86868B]">
                                {row.receiptNumber}
                              </td>
                              <td className="py-3 px-3 text-xs text-[#A1A1A6]">
                                {row.mobileMoneyProvider ?? row.paymentMethod}
                              </td>
                              <td className="py-3 px-3 text-xs text-[#86868B] tabular-nums whitespace-nowrap">
                                {formatTime(row.createdAt)}
                              </td>
                              <td className="py-3 px-6 text-right font-mono font-medium text-[#30D158] tabular-nums whitespace-nowrap">
                                {formatCurrency(row.subtotal, storeConfig.currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Drill-Down Detail Panel: Profit (Revenue - COGS - Expenses) */}
              {selectedOverviewDetail === 'profit' && (
                <div className="mt-4 rounded-2xl border border-white/[0.1] bg-[#141416] overflow-hidden">
                  <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-white/[0.06] flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-display font-semibold text-white truncate">
                        {periodLabels.profitTitle} —{' '}
                        {formatCurrency(
                          overviewProfitMetrics.netProfit,
                          storeConfig.currency
                        )}
                      </h2>
                      <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
                        Revenue minus cost of goods sold and recorded expenses ({overviewHeaderInfo.title})
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedOverviewDetail(null)}
                      aria-label="Close profit details"
                      className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white shrink-0"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="px-3.5 sm:px-6 py-3.5 sm:py-4 border-b border-white/[0.06] grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3 bg-black/25">
                    <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3">
                      <span className="text-[11px] text-[#86868B] block">Revenue</span>
                      <span className="font-mono text-xs sm:text-sm font-semibold text-white tabular-nums mt-1 block truncate">
                        {formatCurrency(
                          overviewProfitMetrics.totalRevenue,
                          storeConfig.currency
                        )}
                      </span>
                    </div>
                    <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3">
                      <span className="text-[11px] text-[#86868B] block">Cost (COGS)</span>
                      <span className="font-mono text-xs sm:text-sm font-semibold text-[#A1A1A6] tabular-nums mt-1 block truncate">
                        {formatCurrency(
                          overviewProfitMetrics.totalCost,
                          storeConfig.currency
                        )}
                      </span>
                    </div>
                    <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3">
                      <span className="text-[11px] text-[#86868B] block">Expenses</span>
                      <span className="font-mono text-xs sm:text-sm font-semibold text-[#FF9F0A] tabular-nums mt-1 block truncate">
                        {formatCurrency(
                          overviewProfitMetrics.totalExpenses,
                          storeConfig.currency
                        )}
                      </span>
                    </div>
                    <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3">
                      <span className="text-[11px] text-[#86868B] block">Margin</span>
                      <span className="font-mono text-xs sm:text-sm font-semibold text-[#30D158] tabular-nums mt-1 block">
                        {overviewProfitMetrics.marginPercent}%
                      </span>
                    </div>
                  </div>

                  {overviewPeriodExpenses.length > 0 && (
                    <div className="px-4 sm:px-6 py-3 border-b border-white/[0.06] bg-black/20">
                      <p className="text-[11px] font-medium text-[#86868B] mb-2">
                        Recorded Expenses ({overviewPeriodExpenses.length})
                      </p>
                      <div className="space-y-1.5">
                        {overviewPeriodExpenses.map(({ expense }) => (
                          <div
                            key={expense.id}
                            className="flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0 truncate">
                              <span className="text-white font-medium">
                                {expense.description}
                              </span>
                              <span className="text-[#86868B] ml-2">
                                · {expense.paidFrom} · {formatTime(expense.createdAt)}
                              </span>
                            </div>
                            <span className="font-mono text-[#FF9F0A] tabular-nums shrink-0">
                              -{formatCurrency(expense.amount, storeConfig.currency)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {overviewProfitMetrics.topProfitItems.length === 0 ? (
                    <div className="px-6 py-10 text-center text-sm text-[#86868B]">
                      No sales recorded {periodLabels.phrase} to calculate item profit.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                            <th className="py-3 px-6">Product</th>
                            <th className="py-3 px-3 text-center">Qty</th>
                            <th className="py-3 px-3 text-right">Revenue</th>
                            <th className="py-3 px-3 text-right">Cost</th>
                            <th className="py-3 px-6 text-right">Profit</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {overviewProfitMetrics.topProfitItems.map((item) => (
                            <tr key={item.name} className="hover:bg-white/[0.02]">
                              <td className="py-3 px-6 font-medium text-white">
                                {item.name}
                              </td>
                              <td className="py-3 px-3 text-center font-mono text-xs text-[#A1A1A6] tabular-nums">
                                {item.qty}
                              </td>
                              <td className="py-3 px-3 text-right font-mono text-xs text-white tabular-nums whitespace-nowrap">
                                {formatCurrency(item.revenue, storeConfig.currency)}
                              </td>
                              <td className="py-3 px-3 text-right font-mono text-xs text-[#86868B] tabular-nums whitespace-nowrap">
                                {formatCurrency(item.cost, storeConfig.currency)}
                              </td>
                              <td
                                className={`py-3 px-6 text-right font-mono font-medium tabular-nums whitespace-nowrap ${
                                  item.profit >= 0 ? 'text-[#30D158]' : 'text-[#FF453A]'
                                }`}
                              >
                                {formatCurrency(item.profit, storeConfig.currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Drill-Down Detail Panel: Orders */}
              {selectedOverviewDetail === 'orders' && (
                <div className="mt-4 rounded-2xl border border-white/[0.1] bg-[#141416] overflow-hidden">
                  <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-4">
                    <div>
                      <h2 className="text-base font-display font-semibold text-white">
                        {periodLabels.ordersTitle} ({overviewTodaysSales.length})
                      </h2>
                      <p className="text-xs text-[#86868B] mt-0.5">
                        Receipts completed {periodLabels.phrase} in {overviewHeaderInfo.title}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedOverviewDetail(null)}
                      aria-label="Close orders details"
                      className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {overviewTodaysSales.length === 0 ? (
                    <div className="px-6 py-10 text-center text-sm text-[#86868B]">
                      No orders completed {periodLabels.phrase} in {overviewHeaderInfo.title}.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                            <th className="py-3 px-6">Receipt</th>
                            <th className="py-3 px-3">Time</th>
                            {isViewingAllStores && (
                              <th className="py-3 px-3">Store</th>
                            )}
                            <th className="py-3 px-3">Worker</th>
                            <th className="py-3 px-3">Items Sold</th>
                            <th className="py-3 px-3">Payment</th>
                            <th className="py-3 px-4 text-right">Amount</th>
                            <th className="py-3 px-6 text-right">
                              <span className="sr-only">View</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {overviewTodaysSales.map(({ sale, scope }) => (
                            <tr key={sale.id} className="hover:bg-white/[0.02]">
                              <td className="py-3 px-6 font-mono text-xs font-medium text-white">
                                {sale.receiptNumber}
                              </td>
                              <td className="py-3 px-3 text-xs text-[#86868B] tabular-nums whitespace-nowrap">
                                {formatTime(sale.createdAt)}
                              </td>
                              {isViewingAllStores && (
                                <td className="py-3 px-3 text-xs text-[#A1A1A6] whitespace-nowrap">
                                  {scope.label}
                                </td>
                              )}
                              <td className="py-3 px-3 text-white whitespace-nowrap">
                                {sale.workerName}
                              </td>
                              <td className="py-3 px-3 text-xs text-[#A1A1A6] max-w-[260px] truncate">
                                {sale.items
                                  .map((i) => `${i.quantity}× ${i.name}`)
                                  .join(', ')}
                              </td>
                              <td className="py-3 px-3 text-xs text-[#A1A1A6] whitespace-nowrap">
                                {sale.mobileMoneyProvider ?? sale.paymentMethod}
                              </td>
                              <td className="py-3 px-4 text-right font-mono font-medium text-white tabular-nums whitespace-nowrap">
                                {sale.status === 'Voided' ? (
                                  <span className="text-[#FF453A] text-xs font-semibold">
                                    VOIDED
                                  </span>
                                ) : (
                                  formatCurrency(
                                    getSaleNetTotal(sale),
                                    scope.currency
                                  )
                                )}
                              </td>
                              <td className="py-3 px-6 text-right">
                                <button
                                  type="button"
                                  onClick={() => setSelectedReceipt(sale)}
                                  className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                                >
                                  Receipt
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Drill-Down Detail Panel: Low Stock */}
              {selectedOverviewDetail === 'lowStock' && (
                <div className="mt-4 rounded-2xl border border-white/[0.1] bg-[#141416] overflow-hidden">
                  <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-4">
                    <div>
                      <h2 className="text-base font-display font-semibold text-white">
                        Low Stock Alerts ({overviewLowStockAlerts.length})
                      </h2>
                      <p className="text-xs text-[#86868B] mt-0.5">
                        Products at or below alert threshold in {overviewHeaderInfo.title}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedOverviewDetail(null)}
                      aria-label="Close low stock details"
                      className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {overviewLowStockAlerts.length === 0 ? (
                    <div className="px-6 py-10 text-center text-sm text-[#86868B]">
                      All products in {overviewHeaderInfo.title} are well stocked.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                            <th className="py-3 px-6">Product</th>
                            {isViewingAllStores && (
                              <th className="py-3 px-3">Store</th>
                            )}
                            <th className="py-3 px-3">Category</th>
                            <th className="py-3 px-3 text-right">Current Stock</th>
                            <th className="py-3 px-3 text-right">Threshold</th>
                            <th className="py-3 px-6 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {overviewLowStockAlerts.map(({ product, scope, stock }) => (
                            <tr
                              key={`${scope.key}-${product.id}`}
                              className="hover:bg-white/[0.02]"
                            >
                              <td className="py-3.5 px-6 font-medium text-white">
                                {product.name}
                              </td>
                              {isViewingAllStores && (
                                <td className="py-3.5 px-3 text-xs text-[#A1A1A6] whitespace-nowrap">
                                  {scope.label}
                                </td>
                              )}
                              <td className="py-3.5 px-3 text-xs text-[#86868B]">
                                {product.category}
                              </td>
                              <td
                                className={`py-3.5 px-3 text-right font-mono font-semibold tabular-nums ${
                                  stock <= 0 ? 'text-[#FF453A]' : 'text-[#FF9F0A]'
                                }`}
                              >
                                {stock}
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono text-[#86868B] tabular-nums">
                                {product.lowStockThreshold}
                              </td>
                              <td className="py-3.5 px-6 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRestockTarget({
                                      product,
                                      scopeKey: scope.key,
                                    })
                                  }
                                  className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                                >
                                  + Restock
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Payment Breakdown Card (shows only manager-selected payment methods) */}
            <section
              aria-label="Payment breakdown"
              className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4 sm:p-6 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-8 w-8 rounded-xl bg-white/[0.06] flex items-center justify-center shrink-0">
                    <Wallet className="h-4 w-4 text-[#30D158]" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-base font-display font-semibold text-white truncate">
                      Payment Breakdown
                    </h2>
                    <p className="text-[11px] sm:text-xs text-[#86868B] truncate">
                      Expected totals for selected payment methods ({overviewHeaderInfo.title})
                    </p>
                  </div>
                </div>

                {overviewAcceptedPaymentMethods.includes('Cash') && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowDrawerCountInput((prev) => !prev);
                      if (showDrawerCountInput) setCountedCashStr('');
                    }}
                    className="rounded-xl border border-white/[0.12] bg-black/40 px-3 py-1.5 text-xs font-medium text-white hover:border-white/[0.25] transition-colors self-start sm:self-auto whitespace-nowrap"
                  >
                    {showDrawerCountInput ? 'Hide Drawer Count' : 'Count Drawer'}
                  </button>
                )}
              </div>

              <div
                className={`grid gap-3 ${
                  overviewAcceptedPaymentMethods.length === 1
                    ? 'grid-cols-1'
                    : overviewAcceptedPaymentMethods.length === 2
                    ? 'grid-cols-1 sm:grid-cols-2'
                    : overviewAcceptedPaymentMethods.length === 3
                    ? 'grid-cols-1 sm:grid-cols-3'
                    : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                }`}
              >
                {overviewAcceptedPaymentMethods.includes('Cash') && (
                  <div className="rounded-xl border border-white/[0.07] bg-black/30 p-3.5 sm:p-4">
                    <span className="text-[11px] sm:text-xs text-[#86868B] block">
                      Expected Cash
                    </span>
                    <span className="font-mono text-lg sm:text-xl font-semibold text-white tabular-nums mt-1 block truncate">
                      {formatCurrency(
                        overviewPaymentBreakdown.expectedCashInDrawer,
                        storeConfig.currency
                      )}
                    </span>
                    <span className="text-[11px] text-[#86868B] mt-1 block">
                      {overviewPaymentBreakdown.cashCount}{' '}
                      {overviewPaymentBreakdown.cashCount === 1 ? 'cash order' : 'cash orders'}
                      {overviewPaymentBreakdown.cashDrawerExpenses > 0
                        ? ` · -${formatCurrency(
                            overviewPaymentBreakdown.cashDrawerExpenses,
                            storeConfig.currency
                          )} drawer expenses`
                        : ''}
                    </span>
                  </div>
                )}

                {overviewAcceptedPaymentMethods.includes('Mobile Money') && (
                  <div className="rounded-xl border border-white/[0.07] bg-black/30 p-3.5 sm:p-4">
                    <span className="text-[11px] sm:text-xs text-[#86868B] block">
                      Mobile Money
                    </span>
                    <span className="font-mono text-lg sm:text-xl font-semibold text-white tabular-nums mt-1 block truncate">
                      {formatCurrency(
                        overviewPaymentBreakdown.momoTotal,
                        storeConfig.currency
                      )}
                    </span>
                    <span className="text-[11px] text-[#86868B] mt-1 block truncate">
                      {overviewPaymentBreakdown.mtnTotal > 0 ||
                      overviewPaymentBreakdown.airtelTotal > 0
                        ? `MTN ${formatCurrency(
                            overviewPaymentBreakdown.mtnTotal,
                            storeConfig.currency
                          )} · Airtel ${formatCurrency(
                            overviewPaymentBreakdown.airtelTotal,
                            storeConfig.currency
                          )}`
                        : `${overviewPaymentBreakdown.momoCount} ${
                            overviewPaymentBreakdown.momoCount === 1
                              ? 'MoMo order'
                              : 'MoMo orders'
                          }`}
                    </span>
                  </div>
                )}

                {overviewAcceptedPaymentMethods.includes('Card') && (
                  <div className="rounded-xl border border-white/[0.07] bg-black/30 p-3.5 sm:p-4">
                    <span className="text-[11px] sm:text-xs text-[#86868B] block">
                      Card
                    </span>
                    <span className="font-mono text-lg sm:text-xl font-semibold text-white tabular-nums mt-1 block truncate">
                      {formatCurrency(
                        overviewPaymentBreakdown.cardTotal,
                        storeConfig.currency
                      )}
                    </span>
                    <span className="text-[11px] text-[#86868B] mt-1 block">
                      {overviewPaymentBreakdown.cardCount}{' '}
                      {overviewPaymentBreakdown.cardCount === 1 ? 'card order' : 'card orders'}
                    </span>
                  </div>
                )}

                {overviewAcceptedPaymentMethods.includes('Credit') && (
                  <div className="rounded-xl border border-white/[0.07] bg-black/30 p-3.5 sm:p-4">
                    <span className="text-[11px] sm:text-xs text-[#86868B] block">
                      Credit
                    </span>
                    <span className="font-mono text-lg sm:text-xl font-semibold text-white tabular-nums mt-1 block truncate">
                      {formatCurrency(
                        overviewPaymentBreakdown.creditTotal,
                        storeConfig.currency
                      )}
                    </span>
                    <span className="text-[11px] text-[#86868B] mt-1 block">
                      {overviewPaymentBreakdown.creditCount}{' '}
                      {overviewPaymentBreakdown.creditCount === 1 ? 'credit order' : 'credit orders'}
                    </span>
                  </div>
                )}
              </div>

              {overviewAcceptedPaymentMethods.includes('Cash') && showDrawerCountInput && (
                <div className="pt-3 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 flex-1 max-w-sm">
                    <label
                      htmlFor="counted-cash-input"
                      className="text-xs text-[#A1A1A6] whitespace-nowrap"
                    >
                      Counted Cash ({storeConfig.currency}):
                    </label>
                    <input
                      id="counted-cash-input"
                      type="number"
                      min="0"
                      inputMode="numeric"
                      value={countedCashStr}
                      onChange={(e) => setCountedCashStr(e.target.value)}
                      placeholder="0"
                      className="w-full rounded-xl bg-black/60 border border-white/[0.12] px-3 py-2 text-xs font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                    />
                  </div>
                  {countedCashStr.trim() !== '' &&
                    Number.isFinite(Number(countedCashStr)) && (() => {
                      const diff =
                        Math.round(Number(countedCashStr)) -
                        overviewPaymentBreakdown.expectedCashInDrawer;
                      if (diff === 0) {
                        return (
                          <span className="inline-flex items-center rounded-lg border border-[#30D158]/30 bg-[#30D158]/10 px-3 py-1.5 text-xs font-semibold text-[#30D158] self-start sm:self-auto">
                            Drawer Balanced
                          </span>
                        );
                      }
                      if (diff < 0) {
                        return (
                          <span className="inline-flex items-center rounded-lg border border-[#FF453A]/30 bg-[#FF453A]/10 px-3 py-1.5 text-xs font-semibold text-[#FF453A] self-start sm:self-auto">
                            Short by{' '}
                            {formatCurrency(Math.abs(diff), storeConfig.currency)}
                          </span>
                        );
                      }
                      return (
                        <span className="inline-flex items-center rounded-lg border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 px-3 py-1.5 text-xs font-semibold text-[#FF9F0A] self-start sm:self-auto">
                          Over by {formatCurrency(diff, storeConfig.currency)}
                        </span>
                      );
                    })()}
                </div>
              )}
            </section>

            {/* Multi-Store Comparison (hidden for single store, Best Performing Store badge when 2+) */}
            {multiStoreBreakdownRows.length > 1 && (
              <section className="space-y-3 sm:space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 sm:gap-2">
                  <div>
                    <h2 className="text-base sm:text-lg font-display font-semibold tracking-tight text-white">
                      Breakdown by Branch
                    </h2>
                    <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
                      Comparing store performance {periodLabels.phrase}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-4">
                  {multiStoreBreakdownRows.map((row) => (
                    <div
                      key={row.key}
                      className={`rounded-xl sm:rounded-2xl border p-3.5 sm:p-6 space-y-2.5 sm:space-y-3 ${
                        row.isLeader
                          ? 'border-[#30D158]/40 bg-[#141416]'
                          : 'border-white/[0.08] bg-[#141416]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-xs sm:text-base font-medium text-white truncate">
                            {row.label}
                          </h3>
                          <p className="text-[10px] sm:text-xs text-[#86868B] mt-0.5 truncate">
                            {row.address}
                          </p>
                        </div>
                        {row.isLeader && (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-[#30D158]/35 bg-[#30D158]/15 px-2 py-0.5 text-[10px] font-semibold text-[#30D158] shrink-0">
                            <Award className="h-3 w-3" />
                            Best Performing Store
                          </span>
                        )}
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-0.5">
                        <span className="font-display text-base sm:text-2xl font-semibold text-white tabular-nums truncate">
                          {formatCurrency(row.revenue, row.currency)}
                        </span>
                        <span className="text-[10px] sm:text-xs text-[#86868B] tabular-nums">
                          {row.txCount} {row.txCount === 1 ? 'order' : 'orders'}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-white/[0.06] text-[10px] sm:text-xs">
                        <div>
                          <span className="text-[#86868B] block">Cash</span>
                          <span className="font-mono text-white tabular-nums mt-0.5 block truncate">
                            {formatCurrency(row.cash, row.currency)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#86868B] block">MoMo</span>
                          <span className="font-mono text-white tabular-nums mt-0.5 block truncate">
                            {formatCurrency(row.momo, row.currency)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[#86868B] block">Low Stock</span>
                          <span
                            className={`font-mono tabular-nums mt-0.5 block ${
                              row.lowStockCount > 0 ? 'text-[#FF9F0A]' : 'text-[#30D158]'
                            }`}
                          >
                            {row.lowStockCount}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {/* TAB 2: INVENTORY (Store filter dropdown only when multiple stores, defaulting to All Stores) */}
        {activeTab === 'inventory' && (
          <section className="space-y-4 sm:space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
              <div>
                <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-[-0.025em] text-white">
                  Inventory
                </h1>
                {isMultiStore && (
                  <p className="text-xs text-[#86868B] mt-0.5 sm:mt-1">
                    {selectedInventoryScope
                      ? `Showing stock for ${selectedInventoryScope.label}`
                      : `Comparing stock across ${comparisonScopes.length} stores`}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                {isMultiStore && (
                  <select
                    aria-label="Filter inventory by store"
                    value={inventoryScopeFilter}
                    onChange={(e) => setInventoryScopeFilter(e.target.value)}
                    className="rounded-xl bg-[#141416] border border-white/[0.12] px-3 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                  >
                    <option value="all">All Stores ({comparisonScopes.length})</option>
                    {comparisonScopes.map((sc) => (
                      <option key={sc.key} value={sc.key}>
                        {sc.label}
                      </option>
                    ))}
                  </select>
                )}

                <div className="relative flex-1 sm:flex-initial min-w-[140px]">
                  <Search className="h-4 w-4 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={inventorySearch}
                    onChange={(e) => setInventorySearch(e.target.value)}
                    placeholder="Search products..."
                    className="w-full sm:w-52 rounded-xl bg-[#141416] border border-white/[0.08] pl-9 pr-3 py-2 text-xs sm:text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleOpenAddProductModal}
                  className="rounded-xl bg-[#0A84FF] px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#0077ED] transition-colors whitespace-nowrap shrink-0"
                >
                  + Add Product
                </button>
              </div>
            </div>

            {/* Restock Requests, Submitted Stock Counts & Customer Item Requests */}
            {(pendingRestocks.length > 0 ||
              submittedCounts.length > 0 ||
              itemRequests.length > 0) && (
              <div className="space-y-3">
                {pendingRestocks.length > 0 && (
                  <div className="rounded-2xl border border-[#FF9F0A]/30 bg-[#141416] p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-display font-semibold text-white">
                        Pending Restock Requests ({pendingRestocks.length})
                      </h2>
                    </div>
                    <div className="space-y-2">
                      {pendingRestocks.map((req) => (
                        <div
                          key={req.id}
                          className="rounded-xl border border-white/[0.08] bg-black/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-white">
                              {req.productName} · +{req.requestedQty} units
                            </p>
                            <p className="text-[11px] text-[#86868B] mt-0.5">
                              {req.branchName} · Requested by {req.requestedByName} (Stock: {req.currentStock})
                              {req.note ? ` · ${req.note}` : ''}
                            </p>
                          </div>
                          {onResolveRestockRequest && (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  onResolveRestockRequest(
                                    req.id,
                                    'Approved',
                                    activeActor
                                  )
                                }
                                className="rounded-lg bg-[#30D158] px-3 py-1.5 text-xs font-semibold text-black hover:opacity-90"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onResolveRestockRequest(
                                    req.id,
                                    'Declined',
                                    activeActor
                                  )
                                }
                                className="rounded-lg border border-[#FF453A]/35 px-3 py-1.5 text-xs font-medium text-[#FF453A] hover:bg-[#FF453A]/15"
                              >
                                Decline
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {submittedCounts.length > 0 && (
                  <div className="rounded-2xl border border-[#0A84FF]/30 bg-[#141416] p-4 space-y-2.5">
                    <h2 className="text-sm font-display font-semibold text-white">
                      Submitted Stock Counts ({submittedCounts.length})
                    </h2>
                    <div className="space-y-2">
                      {submittedCounts.map((sc) => {
                        const variances = sc.lines.filter((l) => l.variance !== 0);
                        return (
                          <div
                            key={sc.id}
                            className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <p className="font-medium text-white">
                                  {sc.category} · {sc.branchName}
                                </p>
                                <p className="text-[11px] text-[#86868B] mt-0.5">
                                  Counted by {sc.countedByName} · {sc.lines.length} items · {variances.length} variances
                                </p>
                              </div>
                              {onResolveStockCount && (
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onResolveStockCount(
                                        sc.id,
                                        'Accepted',
                                        activeActor
                                      )
                                    }
                                    className="rounded-lg bg-[#30D158] px-3 py-1.5 text-xs font-semibold text-black hover:opacity-90"
                                  >
                                    Accept Count
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onResolveStockCount(
                                        sc.id,
                                        'Rejected',
                                        activeActor
                                      )
                                    }
                                    className="rounded-lg border border-[#FF453A]/35 px-3 py-1.5 text-xs font-medium text-[#FF453A] hover:bg-[#FF453A]/15"
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                            </div>
                            {variances.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-white/[0.06]">
                                {variances.map((line) => (
                                  <span
                                    key={line.productId}
                                    className="rounded-md bg-white/[0.05] px-2 py-0.5 text-[11px] text-[#A1A1A6] tabular-nums"
                                  >
                                    {line.productName}: {line.systemStock} →{' '}
                                    <strong className="text-white">
                                      {line.countedStock}
                                    </strong>{' '}
                                    ({line.variance > 0 ? `+${line.variance}` : line.variance})
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {itemRequests.length > 0 && (
                  <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4 space-y-2.5">
                    <h2 className="text-sm font-display font-semibold text-white">
                      Customer Item Requests ({itemRequests.length})
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {itemRequests.slice(0, 8).map((ir) => (
                        <div
                          key={ir.id}
                          className="rounded-xl border border-white/[0.08] bg-black/40 px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-white truncate">
                              {ir.itemName}
                            </p>
                            <p className="text-[11px] text-[#86868B] truncate">
                              By {ir.requestedByName}
                              {ir.customerPhone ? ` · ${ir.customerPhone}` : ''}
                            </p>
                          </div>
                          {onUpdateItemRequestStatus ? (
                            <select
                              aria-label={`Status for ${ir.itemName}`}
                              value={ir.status}
                              onChange={(e) =>
                                onUpdateItemRequestStatus(
                                  ir.id,
                                  e.target.value as 'Open' | 'Ordered' | 'Stocked'
                                )
                              }
                              className="rounded-lg bg-black border border-white/[0.12] px-2 py-1 text-[11px] text-white shrink-0"
                            >
                              <option value="Open">Open</option>
                              <option value="Ordered">Ordered</option>
                              <option value="Stocked">Stocked</option>
                            </select>
                          ) : (
                            <span className="text-[11px] font-medium text-[#A1A1A6]">
                              {ir.status}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Compact 2-column Inventory Cards on Phone */}
            <div className="md:hidden">
              {filteredProducts.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.08] bg-[#141416] py-10 px-4 text-center text-xs text-[#86868B]">
                  {unifiedProducts.length === 0
                    ? 'No products added yet.'
                    : `No products match "${inventorySearch}"`}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  {filteredProducts.map((product) => {
                    const marginPct = calculateMarginPercent(
                      product.costPrice,
                      product.sellingPrice
                    );
                    const singleScope = inventoryVisibleScopes[0];

                    return (
                      <div
                        key={product.id}
                        className="rounded-xl border border-white/[0.08] bg-[#141416] p-3 flex flex-col justify-between gap-2.5"
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {product.name}
                            </p>
                            <p className="text-[10px] text-[#86868B] truncate">
                              {product.category}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateProduct(product.id, {
                                isQuickPick: !product.isQuickPick,
                              })
                            }
                            aria-label={`Toggle Quick Pick for ${product.name}`}
                            className={`p-1 rounded-md shrink-0 ${
                              product.isQuickPick
                                ? 'text-[#0A84FF] bg-[#0A84FF]/15'
                                : 'text-[#6E6E73] hover:text-white'
                            }`}
                          >
                            <Star
                              className={`h-3 w-3 ${
                                product.isQuickPick ? 'fill-[#0A84FF]' : ''
                              }`}
                            />
                          </button>
                        </div>

                        <div className="flex items-baseline justify-between gap-1">
                          <span className="font-mono text-xs font-semibold text-white tabular-nums truncate">
                            {formatCurrency(product.sellingPrice, storeConfig.currency)}
                          </span>
                          <span className="font-mono text-[10px] text-[#30D158] tabular-nums shrink-0">
                            {marginPct.toFixed(0)}%
                          </span>
                        </div>

                        <div className="space-y-1.5 pt-1.5 border-t border-white/[0.06] text-[10px]">
                          {inventoryVisibleScopes.map((sc) => {
                            const hasItem = Boolean(getProductInScope(product, sc));
                            const qty = getProductStockInScope(product, sc);
                            const isLow = qty <= product.lowStockThreshold;
                            return (
                              <div
                                key={sc.key}
                                className="flex items-center justify-between gap-1"
                              >
                                <span className="text-[#86868B] truncate">
                                  {inventoryVisibleScopes.length > 1 ? sc.label : 'Stock'}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span
                                    className={`font-mono font-semibold tabular-nums ${
                                      !hasItem
                                        ? 'text-[#6E6E73]'
                                        : qty <= 0
                                        ? 'text-[#FF453A]'
                                        : isLow
                                        ? 'text-[#FF9F0A]'
                                        : 'text-[#F5F5F7]'
                                    }`}
                                  >
                                    {hasItem ? qty : '—'}
                                  </span>
                                  {inventoryVisibleScopes.length > 1 && (
                                    <button
                                      type="button"
                                      aria-label={`Restock ${product.name} at ${sc.label}`}
                                      onClick={() =>
                                        setRestockTarget({
                                          product: getProductInScope(product, sc) ?? product,
                                          scopeKey: sc.key,
                                        })
                                      }
                                      className="font-semibold text-[#0A84FF] hover:text-[#409CFF]"
                                    >
                                      +
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-white/[0.06] text-[11px]">
                          <button
                            type="button"
                            onClick={() => {
                              setEditPriceTarget(product);
                              setEditCostPrice(String(product.costPrice));
                              setEditSellingPrice(String(product.sellingPrice));
                              setEditBarcode(product.barcode ?? '');
                              setEditPriceError('');
                            }}
                            className="font-medium text-[#A1A1A6] hover:text-white"
                          >
                            Edit
                          </button>
                          {inventoryVisibleScopes.length === 1 && singleScope && (
                            <button
                              type="button"
                              aria-label={`Restock ${product.name} at ${singleScope.label}`}
                              onClick={() =>
                                setRestockTarget({
                                  product: getProductInScope(product, singleScope) ?? product,
                                  scopeKey: singleScope.key,
                                })
                              }
                              className="font-semibold text-[#0A84FF] hover:text-[#409CFF]"
                            >
                              + Restock
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Desktop & Tablet Inventory Table */}
            <div className="hidden md:block rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                      <th className="py-3.5 px-6">Product</th>
                      <th className="py-3.5 px-3 text-right">Cost</th>
                      <th className="py-3.5 px-3 text-right">Price</th>
                      <th className="py-3.5 px-3 text-right">Margin</th>
                      {inventoryVisibleScopes.length > 1 ? (
                        inventoryVisibleScopes.map((sc) => (
                          <th key={sc.key} className="py-3.5 px-3 text-right whitespace-nowrap">
                            {sc.label}
                          </th>
                        ))
                      ) : (
                        <th className="py-3.5 px-3 text-right">Stock</th>
                      )}
                      <th className="py-3.5 px-3 text-center">Quick Pick</th>
                      <th className="py-3.5 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {filteredProducts.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6 + inventoryVisibleScopes.length}
                          className="py-12 text-center text-[#86868B]"
                        >
                          {unifiedProducts.length === 0
                            ? 'No products added yet.'
                            : `No products match "${inventorySearch}"`}
                        </td>
                      </tr>
                    ) : (
                      filteredProducts.map((product) => {
                        const marginPct = calculateMarginPercent(
                          product.costPrice,
                          product.sellingPrice
                        );
                        const singleScope = inventoryVisibleScopes[0];

                        return (
                          <tr key={product.id} className="hover:bg-white/[0.02]">
                            <td className="py-3.5 px-6">
                              <div className="font-medium text-white">{product.name}</div>
                              <div className="text-xs text-[#86868B]">{product.category}</div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-xs text-[#86868B] tabular-nums whitespace-nowrap">
                              {formatCurrency(product.costPrice, storeConfig.currency)}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono font-medium text-white tabular-nums whitespace-nowrap">
                              {formatCurrency(product.sellingPrice, storeConfig.currency)}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-xs text-[#30D158] tabular-nums whitespace-nowrap">
                              {marginPct.toFixed(1)}%
                            </td>
                            {inventoryVisibleScopes.map((sc) => {
                              const hasItem = Boolean(getProductInScope(product, sc));
                              const qty = getProductStockInScope(product, sc);
                              const isLow = qty <= product.lowStockThreshold;
                              return (
                                <td
                                  key={sc.key}
                                  className="py-3.5 px-3 text-right whitespace-nowrap"
                                >
                                  <div className="inline-flex items-center justify-end gap-2">
                                    <span
                                      className={`font-mono font-medium tabular-nums ${
                                        !hasItem
                                          ? 'text-[#6E6E73]'
                                          : qty <= 0
                                          ? 'text-[#FF453A]'
                                          : isLow
                                          ? 'text-[#FF9F0A]'
                                          : 'text-[#F5F5F7]'
                                      }`}
                                    >
                                      {hasItem ? qty : '—'}
                                    </span>
                                    {inventoryVisibleScopes.length > 1 && (
                                      <button
                                        type="button"
                                        aria-label={`Restock ${product.name} at ${sc.label}`}
                                        onClick={() =>
                                          setRestockTarget({
                                            product: getProductInScope(product, sc) ?? product,
                                            scopeKey: sc.key,
                                          })
                                        }
                                        className="rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-[#0A84FF] hover:bg-white/[0.12] hover:text-[#409CFF] transition-colors"
                                      >
                                        + Restock
                                      </button>
                                    )}
                                  </div>
                                </td>
                              );
                            })}
                            <td className="py-3.5 px-3 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateProduct(product.id, {
                                    isQuickPick: !product.isQuickPick,
                                  })
                                }
                                aria-label={`Toggle Quick Pick for ${product.name}`}
                                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                                  product.isQuickPick
                                    ? 'text-[#0A84FF] bg-[#0A84FF]/10'
                                    : 'text-[#86868B] hover:text-white'
                                }`}
                              >
                                <Star
                                  className={`h-3.5 w-3.5 ${
                                    product.isQuickPick ? 'fill-[#0A84FF]' : ''
                                  }`}
                                />
                                {product.isQuickPick ? 'Pinned' : 'Pin'}
                              </button>
                            </td>
                            <td className="py-3.5 px-6 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-4">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditPriceTarget(product);
                                    setEditCostPrice(String(product.costPrice));
                                    setEditSellingPrice(String(product.sellingPrice));
                                    setEditBarcode(product.barcode ?? '');
                                    setEditPriceError('');
                                  }}
                                  className="text-xs font-medium text-[#A1A1A6] hover:text-white"
                                >
                                  Edit Price
                                </button>
                                {inventoryVisibleScopes.length === 1 && singleScope && (
                                  <button
                                    type="button"
                                    aria-label={`Restock ${product.name} at ${singleScope.label}`}
                                    onClick={() =>
                                      setRestockTarget({
                                        product: getProductInScope(product, singleScope) ?? product,
                                        scopeKey: singleScope.key,
                                      })
                                    }
                                    className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                                  >
                                    + Restock
                                  </button>
                                )}
                              </div>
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

        {/* TAB 3: TEAM */}
        {activeTab === 'team' && (
          <section className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-3xl font-display font-semibold tracking-[-0.025em] text-white">
                  Team
                </h1>
                {isPrimaryMultiStore ? (
                  <p className="text-xs text-[#86868B] mt-1">
                    Assign an assistant manager to control each store while you oversee all {managerOwnedStores.length} stores
                  </p>
                ) : (
                  <p className="text-xs text-[#86868B] mt-1">
                    Cashiers arranged by store ({scopedWorkers.length} active roster)
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                {isPrimaryMultiStore && (
                  <button
                    type="button"
                    onClick={() => openAssistantManagerModal()}
                    className="rounded-xl bg-white/[0.08] border border-white/[0.12] px-4 py-2 text-xs font-semibold text-white hover:bg-white/[0.14] transition-colors whitespace-nowrap"
                  >
                    {needsAssistantManagers
                      ? 'Choose Assistant Managers'
                      : 'Manage Assistant Managers'}
                  </button>
                )}
                {!assistantManager && (
                  <button
                    type="button"
                    onClick={handleOpenAddWorkerModal}
                    className="inline-flex items-center gap-1.5 sm:gap-2 rounded-xl bg-white px-3.5 py-2 sm:px-5 sm:py-2.5 text-xs sm:text-sm font-bold text-black hover:bg-neutral-200 transition-colors shadow-sm whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4 stroke-[2.5]" />
                    Add New Worker
                  </button>
                )}
              </div>
            </div>

            {isPrimaryMultiStore && needsAssistantManagers && (
              <div className="rounded-2xl border border-[#0A84FF]/30 bg-[#0A84FF]/10 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-white">
                    You have more than one store
                  </p>
                  <p className="text-xs text-[#A1A1A6] mt-0.5">
                    Choose an assistant manager for each store for easy managing. Assistant managers run one store while you oversee and compare all stores.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openAssistantManagerModal()}
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED] transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
                >
                  Assign Now
                </button>
              </div>
            )}

            {(isPrimaryMultiStore ||
              managerOwnedStores.some(
                (st) => (st.assistantManagers?.length ?? 0) > 0
              )) && (
              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-display font-semibold text-white">
                      Assistant Managers by Store
                    </h2>
                    <p className="text-xs text-[#86868B] mt-0.5">
                      Each assistant manager signs in with their store name, contact, and 4-digit PIN
                    </p>
                  </div>
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {managerOwnedStores.map((st) => {
                    const asst = st.assistantManagers?.[0] ?? null;
                    return (
                      <div
                        key={st.id}
                        className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div>
                          <div className="text-sm font-medium text-white">
                            {st.storeConfig.storeName}
                          </div>
                          <div className="text-xs text-[#86868B]">
                            {st.storeConfig.location}
                          </div>
                        </div>

                        {asst ? (
                          <div className="flex flex-wrap items-center gap-4 sm:gap-5 text-xs">
                            <div>
                              <span className="text-white font-medium block">
                                {asst.fullName}
                              </span>
                              <span className="text-[#86868B]">
                                {asst.contact || 'PIN sign-in'}
                              </span>
                            </div>
                            <span className="font-mono text-xs text-[#86868B] tabular-nums">
                              PIN: ••••
                            </span>
                            <span className="text-[#30D158] font-medium">
                              Controls 1 store
                            </span>
                            <button
                              type="button"
                              onClick={() => openAssistantManagerModal(st.id)}
                              aria-label={`Change assistant manager for ${st.storeConfig.storeName}`}
                              className="rounded-lg border border-white/[0.12] bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-[#0A84FF] hover:bg-white/[0.12] hover:text-white transition-colors whitespace-nowrap"
                            >
                              Change
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-3">
                            <span className="text-xs font-medium text-[#FF9F0A]">
                              Not assigned yet
                            </span>
                            <button
                              type="button"
                              onClick={() => openAssistantManagerModal(st.id)}
                              className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                            >
                              Assign
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Workers Arranged By Store (not alphabetically across stores) */}
            <div className="space-y-5">
              {workersByStore.map((group) => (
                <section
                  key={group.scopeKey}
                  aria-label={`Workers at ${group.storeLabel}`}
                  className="space-y-3"
                >
                  <div className="flex items-baseline justify-between gap-2 px-1">
                    <div className="min-w-0">
                      <h2 className="text-base font-display font-semibold text-white truncate">
                        {group.storeLabel}
                      </h2>
                      <p className="text-xs text-[#86868B] truncate">{group.address}</p>
                    </div>
                    <span className="text-xs text-[#86868B] tabular-nums shrink-0">
                      {group.workers.length}{' '}
                      {group.workers.length === 1 ? 'cashier' : 'cashiers'}
                    </span>
                  </div>

                  {/* Mobile 2-column worker cards */}
                  <div className="md:hidden">
                    {group.workers.length === 0 ? (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#141416] py-8 px-4 text-center text-xs text-[#86868B]">
                        No cashiers in {group.storeLabel} yet.
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        {group.workers.map((w) => {
                          const isActive = w.status === 'Active';
                          const storeObj = managerOwnedStores.find(
                            (s) => s.id === group.storeId
                          );
                          const storeAssistant =
                            storeObj?.assistantManagers?.[0] ??
                            (group.storeId === activeStoreId
                              ? assistantManagers[0]
                              : undefined);
                          const isAssignedAssistant = Boolean(
                            storeAssistant && areSameStaffMember(w, storeAssistant)
                          );
                          const storeSales = storeObj?.sales ?? sales;
                          const storeShifts =
                            group.storeId === activeStoreId ? shifts : [];
                          const workerVoidCount = storeSales.filter(
                            (s) =>
                              isSaleAttributedToWorker(
                                s,
                                w,
                                storeObj?.assistantManagers ?? assistantManagers
                              ) &&
                              (s.status === 'Voided' ||
                                (s.refunds?.length ?? 0) > 0)
                          ).length;
                          const workerClosedShifts = storeShifts.filter(
                            (sh) => sh.workerId === w.id && sh.status !== 'Open'
                          );
                          const latestVariance =
                            workerClosedShifts[0]?.variance ?? 0;

                          return (
                            <div
                              key={w.id}
                              className="rounded-xl border border-white/[0.08] bg-[#141416] p-3 flex flex-col justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white truncate">
                                  {w.fullName}
                                </p>
                                <p className="text-[10px] text-[#86868B] truncate">
                                  Cashier
                                  {isAssignedAssistant ? ' · Asst Mgr' : ''}
                                </p>
                              </div>

                              <div className="flex items-center justify-between gap-1 text-[10px]">
                                <span className="font-mono text-[#86868B] tabular-nums">
                                  {workerVoidCount} voids
                                </span>
                                <span
                                  className={`font-medium ${
                                    isActive ? 'text-[#30D158]' : 'text-[#FF453A]'
                                  }`}
                                >
                                  {w.status}
                                </span>
                              </div>
                              {latestVariance !== 0 && (
                                <p className="text-[10px] font-mono text-[#FF9F0A] tabular-nums">
                                  Last shift: {latestVariance > 0 ? '+' : ''}
                                  {formatCurrency(latestVariance, storeConfig.currency)}
                                </p>
                              )}

                              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-white/[0.06] text-[10px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setWorkerReportTarget({
                                      worker: w,
                                      storeId: group.storeId,
                                      branchId: group.branchId,
                                      storeLabel: group.storeLabel,
                                    })
                                  }
                                  className="font-medium text-[#0A84FF] hover:text-[#409CFF]"
                                >
                                  Report
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResetPinWorker({
                                      worker: w,
                                      storeId: group.storeId,
                                    });
                                    setNewWorkerPin('');
                                    setResetPinError('');
                                  }}
                                  className="font-medium text-[#A1A1A6] hover:text-white"
                                >
                                  Reset PIN
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateWorker(
                                      w.id,
                                      { status: isActive ? 'Suspended' : 'Active' },
                                      group.storeId
                                    )
                                  }
                                  className={`font-medium ${
                                    isActive ? 'text-[#FF453A]' : 'text-[#30D158]'
                                  }`}
                                >
                                  {isActive ? 'Suspend' : 'Activate'}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Desktop & Tablet Workers Table for this store */}
                  <div className="hidden md:block rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                            <th className="py-3.5 px-6">Worker</th>
                            <th className="py-3.5 px-3">PIN</th>
                            <th className="py-3.5 px-3">Status &amp; Risk</th>
                            <th className="py-3.5 px-6 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {group.workers.length === 0 ? (
                            <tr>
                              <td
                                colSpan={4}
                                className="py-10 text-center text-[#86868B]"
                              >
                                No cashiers in {group.storeLabel} yet.
                              </td>
                            </tr>
                          ) : (
                            group.workers.map((w) => {
                              const isActive = w.status === 'Active';
                              const storeObj = managerOwnedStores.find(
                                (s) => s.id === group.storeId
                              );
                              const storeAssistant =
                                storeObj?.assistantManagers?.[0] ??
                                (group.storeId === activeStoreId
                                  ? assistantManagers[0]
                                  : undefined);
                              const isAssignedAssistant = Boolean(
                                storeAssistant && areSameStaffMember(w, storeAssistant)
                              );
                              const storeSales = storeObj?.sales ?? sales;
                              const storeShifts =
                                group.storeId === activeStoreId ? shifts : [];
                              const workerVoidCount = storeSales.filter(
                                (s) =>
                                  isSaleAttributedToWorker(
                                    s,
                                    w,
                                    storeObj?.assistantManagers ?? assistantManagers
                                  ) &&
                                  (s.status === 'Voided' ||
                                    (s.refunds?.length ?? 0) > 0)
                              ).length;
                              const workerClosedShifts = storeShifts.filter(
                                (sh) => sh.workerId === w.id && sh.status !== 'Open'
                              );
                              const latestVariance =
                                workerClosedShifts[0]?.variance ?? 0;

                              return (
                                <tr key={w.id} className="hover:bg-white/[0.02]">
                                  <td className="py-3.5 px-6">
                                    <div className="font-medium text-white">{w.fullName}</div>
                                    <div className="text-xs text-[#86868B] flex items-center gap-1.5">
                                      <span>Cashier</span>
                                      {isAssignedAssistant && (
                                        <span className="text-[#0A84FF] font-medium">
                                          · Assistant Manager
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-3.5 px-3">
                                    <span className="font-mono text-xs text-[#86868B] tabular-nums">
                                      ••••
                                    </span>
                                  </td>
                                  <td className="py-3.5 px-3">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span
                                        className={`text-xs font-medium ${
                                          isActive ? 'text-[#30D158]' : 'text-[#FF453A]'
                                        }`}
                                      >
                                        {w.status}
                                      </span>
                                      {workerVoidCount > 0 && (
                                        <span className="rounded-md bg-[#FF9F0A]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#FF9F0A]">
                                          {workerVoidCount}{' '}
                                          {workerVoidCount === 1 ? 'void/refund' : 'voids/refunds'}
                                        </span>
                                      )}
                                      {latestVariance !== 0 && (
                                        <span className="rounded-md bg-[#FF453A]/15 px-1.5 py-0.5 text-[10px] font-mono text-[#FF453A] tabular-nums">
                                          Var {latestVariance > 0 ? '+' : ''}
                                          {formatCurrency(latestVariance, storeConfig.currency)}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-3.5 px-6 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-4">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setWorkerReportTarget({
                                            worker: w,
                                            storeId: group.storeId,
                                            branchId: group.branchId,
                                            storeLabel: group.storeLabel,
                                          })
                                        }
                                        className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                                      >
                                        View Report
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setResetPinWorker({
                                            worker: w,
                                            storeId: group.storeId,
                                          });
                                          setNewWorkerPin('');
                                          setResetPinError('');
                                        }}
                                        className="text-xs font-medium text-[#A1A1A6] hover:text-white"
                                      >
                                        Reset PIN
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onUpdateWorker(
                                            w.id,
                                            { status: isActive ? 'Suspended' : 'Active' },
                                            group.storeId
                                          )
                                        }
                                        className={`text-xs font-medium ${
                                          isActive
                                            ? 'text-[#FF453A] hover:text-[#FF6961]'
                                            : 'text-[#30D158] hover:text-[#5DE37D]'
                                        }`}
                                      >
                                        {isActive ? 'Suspend' : 'Activate'}
                                      </button>
                                    </div>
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
              ))}
            </div>
          </section>
        )}

        {/* TAB 4: SALES HISTORY (Dynamically hides store filter/column when only 1 store exists) */}
        {activeTab === 'sales' && (
          <section className="space-y-4 sm:space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 sm:gap-2">
              <div>
                <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-[-0.025em] text-white">
                  Sales History
                </h1>
                {isMultiStore && (
                  <p className="text-xs text-[#86868B] mt-0.5 sm:mt-1">
                    Comparing sales across {comparisonScopes.length} stores
                  </p>
                )}
              </div>
              <div className="text-xs text-[#86868B] tabular-nums">
                {filteredSales.length} receipts <span aria-hidden="true">·</span>{' '}
                <span className="font-mono text-white font-medium">
                  {formatCurrency(filteredSalesTotal, storeConfig.currency)}
                </span>
              </div>
            </div>

            <div
              className={`grid grid-cols-2 ${
                isMultiStore ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
              } gap-2 sm:gap-3`}
            >
              <div className={`relative ${isMultiStore ? 'col-span-2 lg:col-span-1' : 'col-span-2 sm:col-span-1'}`}>
                <Search className="h-4 w-4 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={salesSearch}
                  onChange={(e) => setSalesSearch(e.target.value)}
                  placeholder="Receipt # or item..."
                  className="w-full rounded-xl bg-[#141416] border border-white/[0.08] pl-9 pr-3 py-2 text-xs sm:text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                />
              </div>

              {isMultiStore && (
                <select
                  aria-label="Filter by store"
                  value={salesScopeFilter}
                  onChange={(e) => setSalesScopeFilter(e.target.value)}
                  className="rounded-xl bg-[#141416] border border-white/[0.08] px-3 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                >
                  <option value="all">All Stores ({comparisonScopes.length})</option>
                  {comparisonScopes.map((sc) => (
                    <option key={sc.key} value={sc.key}>
                      {sc.label}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Filter by payment method"
                value={salesPaymentFilter}
                onChange={(e) => setSalesPaymentFilter(e.target.value)}
                className="rounded-xl bg-[#141416] border border-white/[0.08] px-3 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-[#0A84FF]"
              >
                <option value="all">All Payments</option>
                {(['Cash', 'Mobile Money', 'Card', 'Credit'] as PaymentMethod[]).map((pm) => (
                  <option key={pm} value={pm}>
                    {pm}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by worker"
                value={salesWorkerFilter}
                onChange={(e) => setSalesWorkerFilter(e.target.value)}
                className={`rounded-xl bg-[#141416] border border-white/[0.08] px-3 py-2 text-xs sm:text-sm text-white focus:outline-none focus:border-[#0A84FF] ${
                  isMultiStore ? 'col-span-2 lg:col-span-1' : ''
                }`}
              >
                <option value="all">All Cashiers</option>
                {uniqueWorkerOptionsInSales.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.name}
                  </option>
                ))}
              </select>
            </div>

            <SalesTimelineSection
              items={filteredSales}
              currency={storeConfig.currency}
              showStoreColumn={isMultiStore}
              emptyMessage="No receipts match the selected filters"
              onSelectReceipt={setSelectedReceipt}
            />
          </section>
        )}

        {/* TAB 5: M&A — MANAGEMENT & ANALYSIS */}
        {activeTab === 'ma' && (
          <ManagementAnalysisTab
            stores={managerOwnedStores}
            defaultCurrency={storeConfig.currency}
            recorderName={activePersonName}
            onAddExpense={onAddExpense}
          />
        )}

        {/* TAB 6: MANAGER SETTINGS PAGE */}
        {activeTab === 'settings' && (
          <ManagerSettingsView
            manager={manager}
            managerOwnedStores={managerOwnedStores}
            activeStoreId={activeStoreId}
            storeConfig={storeConfig}
            primaryBranchPhone={branches[0]?.phone ?? manager.phone ?? ''}
            theme={theme}
            font={font}
            onBackToOverview={() => {
              setActiveTab('overview');
              window.scrollTo(0, 0);
            }}
            onSelectOwnedStore={onSelectOwnedStore}
            onChangeTheme={onChangeTheme}
            onChangeFont={onChangeFont}
            onUpdateStorePaymentMethods={onUpdateStorePaymentMethods}
            onUpdateStoreDetails={onUpdateStoreDetails}
            onUpdateStoreCheckoutRules={onUpdateStoreCheckoutRules}
            onUpdateStoreHardwareSetup={onUpdateStoreHardwareSetup}
            onUpdateManagerSecurity={onUpdateManagerSecurity}
            onResetDemoData={onResetDemoData}
            onDeleteStore={onDeleteStore}
          />
        )}

        {/* Clean Footer with discreet Settings page link cleared from floating AI bubble & nudge */}
        <footer className="pt-5 pb-2 pr-16 sm:pr-80 border-t border-white/[0.06] flex flex-wrap items-center justify-start gap-3 text-xs text-[#6E6E73]">
          <span>Point of Sale</span>
          <span aria-hidden="true">·</span>
          {activeTab !== 'settings' ? (
            <button
              type="button"
              onClick={() => {
                setActiveTab('settings');
                window.scrollTo(0, 0);
              }}
              className="inline-flex items-center gap-1.5 text-[#86868B] hover:text-white transition-colors"
            >
              <Settings className="h-3.5 w-3.5" />
              Settings
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setActiveTab('overview');
                window.scrollTo(0, 0);
              }}
              className="text-[#0A84FF] hover:text-[#409CFF] transition-colors font-medium"
            >
              Back to Overview
            </button>
          )}
        </footer>
      </main>

      {/* Add Product Modal (Store dropdown when multi-store) */}
      {showAddProductModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-product-title"
        >
          <div className="w-full max-w-lg max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/[0.08] shrink-0">
              <h2 id="add-product-title" className="text-base font-semibold text-white">
                Add Product
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowAddProductModal(false);
                  setProductFormError('');
                }}
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              id="manager-add-product-form"
              onSubmit={handleAddProductSubmit}
              className="flex-1 min-h-0 p-5 sm:p-6 space-y-4 overflow-y-auto"
            >
              {isMultiStore && (
                <div>
                  <label
                    htmlFor="prod-store"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Select Store
                  </label>
                  <select
                    id="prod-store"
                    value={newProdScopeKey}
                    onChange={(e) => setNewProdScopeKey(e.target.value)}
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                  >
                    {comparisonScopes.map((sc) => (
                      <option key={sc.key} value={sc.key}>
                        {sc.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="prod-name"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Product Name
                  </label>
                  <input
                    id="prod-name"
                    type="text"
                    value={newProdName}
                    onChange={(e) => setNewProdName(e.target.value)}
                    placeholder="e.g. Blue Band Margarine (500g)"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="prod-category"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Category
                  </label>
                  <input
                    id="prod-category"
                    type="text"
                    value={newProdCategory}
                    onChange={(e) => setNewProdCategory(e.target.value)}
                    placeholder="Dairy"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="prod-cost"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Cost ({storeConfig.currency})
                  </label>
                  <input
                    id="prod-cost"
                    type="number"
                    min={1}
                    value={newProdCost}
                    onChange={(e) => setNewProdCost(e.target.value)}
                    placeholder="5200"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="prod-sell"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Price ({storeConfig.currency})
                  </label>
                  <input
                    id="prod-sell"
                    type="number"
                    min={1}
                    value={newProdPrice}
                    onChange={(e) => setNewProdPrice(e.target.value)}
                    placeholder="7000"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="prod-threshold"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Low Alert
                  </label>
                  <input
                    id="prod-threshold"
                    type="number"
                    min={1}
                    value={newProdThreshold}
                    onChange={(e) => setNewProdThreshold(e.target.value)}
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="prod-barcode"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Barcode / SKU (optional)
                </label>
                <div className="flex gap-2">
                  <input
                    id="prod-barcode"
                    type="text"
                    value={newProdBarcode}
                    onChange={(e) => setNewProdBarcode(e.target.value)}
                    placeholder="e.g. 6001087342018"
                    className="flex-1 rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                  {cameraScannerEnabled && (
                    <button
                      type="button"
                      onClick={() => setShowAddProdScanner(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.06] px-3 py-2 text-xs font-medium text-white hover:bg-white/[0.12] shrink-0"
                    >
                      <Camera className="h-3.5 w-3.5 text-[#0A84FF]" />
                      Scan
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="prod-initial-stock"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Initial Stock
                </label>
                <input
                  id="prod-initial-stock"
                  type="number"
                  min={0}
                  value={newProdInitialStock}
                  onChange={(e) => setNewProdInitialStock(e.target.value)}
                  className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                />
              </div>

              <label className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-black/40 px-4 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newProdQuickPick}
                  onChange={(e) => setNewProdQuickPick(e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 bg-black text-[#0A84FF] focus:ring-[#0A84FF]"
                />
                <span className="text-sm font-medium text-white">
                  Pin to Quick Picks
                </span>
              </label>

              {productFormError && (
                <p className="text-xs font-medium text-[#FF453A]">{productFormError}</p>
              )}
            </form>

            <div className="shrink-0 flex items-center justify-end gap-2.5 px-5 sm:px-6 py-3.5 border-t border-white/[0.08] bg-[#1C1C1E]">
              <button
                type="button"
                onClick={() => {
                  setShowAddProductModal(false);
                  setProductFormError('');
                }}
                className="rounded-xl px-4 py-2 text-sm font-medium text-[#A1A1A6] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="manager-add-product-form"
                className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED]"
              >
                Save Product
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restock Modal (Strictly updates the clicked store) */}
      {restockTarget && (() => {
        const restockScope =
          comparisonScopes.find((sc) => sc.key === restockTarget.scopeKey) ??
          comparisonScopes[0];
        const currentStockInTarget = restockScope
          ? getProductStockInScope(restockTarget.product, restockScope)
          : 0;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="restock-modal-title"
          >
            <div className="w-full max-w-sm rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
                <div>
                  <h2 id="restock-modal-title" className="text-base font-semibold text-white">
                    Restock
                  </h2>
                  <p className="text-xs text-[#86868B] mt-0.5">
                    {restockTarget.product.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRestockTarget(null)}
                  className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <form onSubmit={handleConfirmRestock} className="p-6 space-y-4">
                {restockScope && (
                  <div className="rounded-xl border border-white/[0.08] bg-black/40 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#A1A1A6]">
                      Store:{' '}
                      <strong className="text-white font-semibold">
                        {restockScope.label}
                      </strong>
                    </span>
                    <span className="font-mono text-[#86868B] tabular-nums">
                      Current: {currentStockInTarget}
                    </span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="restock-qty"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Quantity to Add
                  </label>
                  <input
                    id="restock-qty"
                    type="number"
                    min={1}
                    value={restockQty}
                    onChange={(e) => setRestockQty(e.target.value)}
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-base font-mono font-medium text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                  />
                  <div className="grid grid-cols-4 gap-2 mt-2">
                    {[10, 24, 50, 100].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setRestockQty(String(preset))}
                        className="rounded-lg bg-white/[0.06] py-1.5 text-xs font-mono text-[#F5F5F7] hover:bg-white/[0.12]"
                      >
                        +{preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setRestockTarget(null)}
                    className="rounded-xl px-4 py-2 text-sm font-medium text-[#A1A1A6] hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED]"
                  >
                    Confirm
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* Add New Worker Modal */}
      {showAddWorkerModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-worker-modal-title"
        >
          <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/[0.08] shrink-0">
              <div>
                <h2 id="add-worker-modal-title" className="text-base font-semibold text-white">
                  Add New Worker
                </h2>
                <p className="text-xs text-[#86868B] mt-0.5">
                  Create a cashier account with a 4-digit sign-in PIN
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowAddWorkerModal(false);
                  setWorkerFormError('');
                }}
                aria-label="Close add worker dialog"
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAddWorkerSubmit} className="p-5 sm:p-6 space-y-4 overflow-y-auto">
              <div>
                <label
                  htmlFor="worker-fullname"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Full Name
                </label>
                <input
                  id="worker-fullname"
                  type="text"
                  value={workerName}
                  onChange={(e) => setWorkerName(e.target.value)}
                  placeholder="e.g. Esther Nabirye"
                  className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                />
              </div>

              {isMultiStore && (
                <div>
                  <label
                    htmlFor="worker-store"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Select Supermarket
                  </label>
                  <select
                    id="worker-store"
                    value={workerScopeKey}
                    onChange={(e) => setWorkerScopeKey(e.target.value)}
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                  >
                    {comparisonScopes.map((sc) => (
                      <option key={sc.key} value={sc.key}>
                        {sc.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label
                  htmlFor="worker-pin"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  4-Digit PIN
                </label>
                <input
                  id="worker-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={workerPin}
                  onChange={(e) =>
                    setWorkerPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  placeholder="••••"
                  className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono tracking-widest text-white tabular-nums placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                />
              </div>

              {workerFormError && (
                <p className="text-xs font-medium text-[#FF453A]">{workerFormError}</p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddWorkerModal(false);
                    setWorkerFormError('');
                  }}
                  className="rounded-xl px-4 py-2 text-sm font-medium text-[#A1A1A6] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED]"
                >
                  Add Worker
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Price Modal */}
      {editPriceTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-price-title"
        >
          <div className="w-full max-w-sm rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="edit-price-title" className="text-base font-semibold text-white">
                  Edit Price
                </h2>
                <p className="text-xs text-[#86868B] mt-0.5">{editPriceTarget.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditPriceTarget(null)}
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmEditPrice} className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="edit-cost"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Cost Price ({storeConfig.currency})
                </label>
                <input
                  id="edit-cost"
                  type="number"
                  min={1}
                  value={editCostPrice}
                  onChange={(e) => setEditCostPrice(e.target.value)}
                  className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-sell"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Selling Price ({storeConfig.currency})
                </label>
                <input
                  id="edit-sell"
                  type="number"
                  min={1}
                  value={editSellingPrice}
                  onChange={(e) => setEditSellingPrice(e.target.value)}
                  className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-barcode"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Barcode / SKU (optional)
                </label>
                <div className="flex gap-2">
                  <input
                    id="edit-barcode"
                    type="text"
                    value={editBarcode}
                    onChange={(e) => {
                      setEditBarcode(e.target.value);
                      setEditPriceError('');
                    }}
                    placeholder="e.g. 6001087342018"
                    className="flex-1 rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                  {cameraScannerEnabled && (
                    <button
                      type="button"
                      onClick={() => setShowEditBarcodeScanner(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.06] px-3 py-2 text-xs font-medium text-white hover:bg-white/[0.12] shrink-0"
                    >
                      <Camera className="h-3.5 w-3.5 text-[#0A84FF]" />
                      Scan
                    </button>
                  )}
                </div>
              </div>
              {editPriceError && (
                <p className="text-xs font-medium text-[#FF453A]">
                  {editPriceError}
                </p>
              )}
              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditPriceTarget(null)}
                  className="rounded-xl px-4 py-2 text-sm font-medium text-[#A1A1A6] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED]"
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset PIN Modal */}
      {resetPinWorker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-pin-title"
        >
          <div className="w-full max-w-xs rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
              <div>
                <h2 id="reset-pin-title" className="text-base font-semibold text-white">
                  Reset PIN
                </h2>
                <p className="text-xs text-[#86868B] mt-0.5">
                  {resetPinWorker.worker.fullName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setResetPinWorker(null)}
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmPinReset} className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="new-pin-input"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  New 4-Digit PIN
                </label>
                <input
                  id="new-pin-input"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={newWorkerPin}
                  onChange={(e) =>
                    setNewWorkerPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  placeholder="••••"
                  className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-center text-xl font-mono tracking-widest text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
              {resetPinError && (
                <p className="text-xs font-medium text-[#FF453A]">{resetPinError}</p>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetPinWorker(null)}
                  className="rounded-xl px-3.5 py-2 text-xs font-medium text-[#A1A1A6] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
                >
                  Update
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Choose / Change Assistant Managers Popup Modal */}
      {showAssistantModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assistant-modal-title"
        >
          <div className="w-full max-w-2xl rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-white/[0.08] shrink-0">
              <div>
                <h2
                  id="assistant-modal-title"
                  className="text-base font-semibold text-white"
                >
                  {assistantModalStoreId
                    ? `Change Assistant Manager · ${
                        managerOwnedStores.find((s) => s.id === assistantModalStoreId)
                          ?.storeConfig.storeName ?? 'Store'
                      }`
                    : 'You have more than one store'}
                </h2>
                <p className="text-xs text-[#86868B] mt-1">
                  Choose an assistant manager to control this store while you oversee the business.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDismissedAssistantPrompt(true);
                  setAssistantModalStoreId(null);
                  setShowAssistantModal(false);
                }}
                aria-label="Close assistant managers popup"
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveAssistantManagers}
              className="flex flex-col flex-1 overflow-hidden"
            >
              <div className="flex-1 overflow-y-auto p-6 space-y-4">
                {(assistantModalStoreId
                  ? managerOwnedStores.filter((st) => st.id === assistantModalStoreId)
                  : managerOwnedStores
                ).map((st) => {
                  const draft = assistantDrafts[st.id] ?? {
                    mode: 'new',
                    workerId: '',
                    fullName: '',
                    contact: '',
                    pin: '',
                  };
                  const hasWorkers = st.workers.length > 0;
                  const existingAssigned = st.assistantManagers?.[0];

                  const updateDraft = (patch: Partial<AssistantDraft>) => {
                    setAssistantDrafts((prev) => ({
                      ...prev,
                      [st.id]: { ...draft, ...patch },
                    }));
                  };

                  return (
                    <div
                      key={st.id}
                      className="rounded-2xl border border-white/[0.08] bg-black/40 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-medium text-white">
                            {st.storeConfig.storeName}
                          </div>
                          <div className="text-xs text-[#86868B]">
                            {st.storeConfig.location}
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-medium ${
                            existingAssigned
                              ? 'text-[#30D158]'
                              : 'text-[#FF9F0A]'
                          }`}
                        >
                          {existingAssigned
                            ? `Current: ${existingAssigned.fullName}`
                            : 'Needs assistant manager'}
                        </span>
                      </div>

                      {hasWorkers && (
                        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-white/[0.05]">
                          <button
                            type="button"
                              onClick={() => {
                                const selected =
                                  st.workers.find((w) => w.id === draft.workerId) ??
                                  st.workers[0];
                                updateDraft({
                                  mode: 'existing_worker',
                                  workerId: selected.id,
                                  fullName: selected.fullName,
                                  contact: draft.contact,
                                  pin: selected.pin,
                                });
                              }}
                              className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                                draft.mode === 'existing_worker'
                                  ? 'bg-[#2C2C2E] text-white'
                                  : 'text-[#86868B] hover:text-white'
                              }`}
                            >
                              Select Existing Staff
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft({
                                  mode: 'new',
                                })
                              }
                              className={`rounded-lg py-1.5 text-xs font-medium transition-colors ${
                                draft.mode === 'new'
                                  ? 'bg-[#2C2C2E] text-white'
                                  : 'text-[#86868B] hover:text-white'
                              }`}
                            >
                              New Assistant Manager
                            </button>
                          </div>
                        )}

                        {draft.mode === 'existing_worker' && hasWorkers ? (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-1">
                              <label className="block text-[11px] font-medium text-[#A1A1A6] mb-1">
                                Staff Member
                              </label>
                              <select
                                value={draft.workerId}
                                onChange={(e) => {
                                  const w = st.workers.find(
                                    (wk) => wk.id === e.target.value
                                  );
                                  if (!w) return;
                                  updateDraft({
                                    workerId: w.id,
                                    fullName: w.fullName,
                                    contact: '',
                                    pin: w.pin,
                                  });
                                }}
                                className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#0A84FF]"
                              >
                                {st.workers.map((w) => (
                                  <option key={w.id} value={w.id}>
                                    {w.fullName} ({w.role})
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-[#A1A1A6] mb-1">
                                Email or Phone (optional)
                              </label>
                              <input
                                type="text"
                                value={draft.contact}
                                onChange={(e) =>
                                  updateDraft({ contact: e.target.value })
                                }
                                placeholder="email or phone"
                                className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-[#A1A1A6] mb-1">
                                4-Digit PIN
                              </label>
                              <input
                                type="password"
                                inputMode="numeric"
                                maxLength={4}
                                value={draft.pin}
                                onChange={(e) =>
                                  updateDraft({
                                    pin: e.target.value
                                      .replace(/\D/g, '')
                                      .slice(0, 4),
                                  })
                                }
                                placeholder="••••"
                                className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3 py-2 text-xs font-mono tracking-widest text-white tabular-nums placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div>
                              <label className="block text-[11px] font-medium text-[#A1A1A6] mb-1">
                                Full Name
                              </label>
                              <input
                                type="text"
                                value={draft.fullName}
                                onChange={(e) =>
                                  updateDraft({ fullName: e.target.value })
                                }
                                placeholder="e.g. Peter Kato"
                                className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-[#A1A1A6] mb-1">
                                Email or Phone
                              </label>
                              <input
                                type="text"
                                value={draft.contact}
                                onChange={(e) =>
                                  updateDraft({ contact: e.target.value })
                                }
                                placeholder="email or phone"
                                className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-[#A1A1A6] mb-1">
                                4-Digit PIN
                              </label>
                              <input
                                type="password"
                                inputMode="numeric"
                                maxLength={4}
                                value={draft.pin}
                                onChange={(e) =>
                                  updateDraft({
                                    pin: e.target.value
                                      .replace(/\D/g, '')
                                      .slice(0, 4),
                                  })
                                }
                                placeholder="••••"
                                className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3 py-2 text-xs font-mono tracking-widest text-white tabular-nums placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                              />
                            </div>
                          </div>
                        )}
                    </div>
                  );
                })}

                {assistantFormError && (
                  <p className="text-xs font-medium text-[#FF453A]">
                    {assistantFormError}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 px-6 py-4 border-t border-white/[0.08] bg-[#1C1C1E] shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setDismissedAssistantPrompt(true);
                    setAssistantModalStoreId(null);
                    setShowAssistantModal(false);
                  }}
                  className="rounded-xl px-4 py-2 text-xs font-medium text-[#A1A1A6] hover:text-white"
                >
                  Not Now
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
                >
                  Save Assistant Managers
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Add Stock Modal */}
      {showQuickRestockModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-restock-title"
        >
          <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/[0.08] shrink-0">
              <h2
                id="quick-restock-title"
                className="text-base font-semibold text-white"
              >
                Add Stock
              </h2>
              <button
                type="button"
                onClick={() => setShowQuickRestockModal(false)}
                aria-label="Close Add Stock dialog"
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleQuickRestockSubmit}
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 sm:p-6 space-y-4 overflow-y-auto">
                {comparisonScopes.length > 1 && (
                  <div>
                    <label className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
                      Store / Branch
                    </label>
                    <select
                      value={quickRestockScopeKey}
                      onChange={(e) => {
                        const nextKey = e.target.value;
                        setQuickRestockScopeKey(nextKey);
                        const nextScope = comparisonScopes.find(
                          (sc) => sc.key === nextKey
                        );
                        setQuickRestockProductId(nextScope?.products[0]?.id ?? '');
                      }}
                      className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                    >
                      {comparisonScopes.map((sc) => (
                        <option key={sc.key} value={sc.key}>
                          {sc.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
                    Select Product
                  </label>
                  {(() => {
                    const activeQuickScope =
                      comparisonScopes.find(
                        (sc) => sc.key === quickRestockScopeKey
                      ) ?? comparisonScopes[0];
                    const scopeProducts = activeQuickScope?.products ?? [];
                    return (
                      <select
                        value={quickRestockProductId}
                        onChange={(e) => setQuickRestockProductId(e.target.value)}
                        className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                      >
                        {scopeProducts.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} (In stock:{' '}
                            {p.stockByBranch[activeQuickScope.branchId] ?? 0})
                          </option>
                        ))}
                      </select>
                    );
                  })()}
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
                    Quantity Added
                  </label>
                  <input
                    type="number"
                    min="1"
                    inputMode="numeric"
                    value={quickRestockQty}
                    onChange={(e) => setQuickRestockQty(e.target.value)}
                    className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                    required
                  />
                </div>

                {quickRestockError && (
                  <p className="text-xs font-medium text-[#FF453A]">
                    {quickRestockError}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowQuickRestockModal(false);
                    setShowAddProductModal(true);
                  }}
                  className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                >
                  + Add a brand new product instead
                </button>
              </div>

              <div className="flex items-center justify-end gap-2.5 px-5 sm:px-6 py-4 border-t border-white/[0.08] bg-[#1C1C1E] shrink-0">
                <button
                  type="button"
                  onClick={() => setShowQuickRestockModal(false)}
                  className="rounded-xl px-4 py-2 text-xs font-medium text-[#A1A1A6] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
                >
                  Update Stock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Expense Modal */}
      {showExpenseModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="record-expense-title"
        >
          <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-white/[0.08] shrink-0">
              <h2
                id="record-expense-title"
                className="text-base font-semibold text-white"
              >
                Record Expense
              </h2>
              <button
                type="button"
                onClick={() => setShowExpenseModal(false)}
                aria-label="Close Record Expense dialog"
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleRecordExpenseSubmit}
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 sm:p-6 space-y-4 overflow-y-auto">
                <div>
                  <span className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
                    Category
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        'Delivery / Boda',
                        'Utilities / Yaka',
                        'Staff / Lunch',
                        'Supplies',
                        'Other',
                      ] as ExpenseCategory[]
                    ).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setExpenseCategory(cat)}
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-medium border transition-colors ${
                          expenseCategory === cat
                            ? 'bg-[#0A84FF]/20 border-[#0A84FF] text-white'
                            : 'bg-black/40 border-white/[0.1] text-[#A1A1A6] hover:text-white'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                {comparisonScopes.length > 1 && (
                  <div>
                    <label className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
                      Store / Branch
                    </label>
                    <select
                      value={expenseScopeKey}
                      onChange={(e) => setExpenseScopeKey(e.target.value)}
                      className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                    >
                      {comparisonScopes.map((sc) => (
                        <option key={sc.key} value={sc.key}>
                          {sc.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
                    Description
                  </label>
                  <input
                    type="text"
                    value={expenseDescription}
                    onChange={(e) => setExpenseDescription(e.target.value)}
                    placeholder={`e.g. ${expenseCategory}`}
                    className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
                    Amount ({storeConfig.currency})
                  </label>
                  <input
                    type="number"
                    min="1"
                    inputMode="numeric"
                    value={expenseAmount}
                    onChange={(e) => setExpenseAmount(e.target.value)}
                    placeholder="e.g. 15000"
                    className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                    required
                  />
                </div>

                <div>
                  <span className="block text-xs font-medium text-[#A1A1A6] mb-1.5">
                    Paid From
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      ['Cash Drawer', 'Mobile Money', 'Bank / Other'] as ExpenseSource[]
                    ).map((src) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => setExpensePaidFrom(src)}
                        className={`rounded-xl py-2 px-2 text-xs font-medium border transition-colors ${
                          expensePaidFrom === src
                            ? 'bg-white text-black border-white font-semibold'
                            : 'bg-black/40 border-white/[0.1] text-[#A1A1A6] hover:text-white'
                        }`}
                      >
                        {src}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#86868B] mt-1.5">
                    Cash Drawer expenses automatically adjust Expected Cash in Drawer.
                  </p>
                </div>

                {expenseError && (
                  <p className="text-xs font-medium text-[#FF453A]">
                    {expenseError}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2.5 px-5 sm:px-6 py-4 border-t border-white/[0.08] bg-[#1C1C1E] shrink-0">
                <button
                  type="button"
                  onClick={() => setShowExpenseModal(false)}
                  className="rounded-xl px-4 py-2 text-xs font-medium text-[#A1A1A6] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
                >
                  Save Expense
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Worker Performance & Shift Report Modal */}
      {workerReportTarget && (() => {
        const w = workerReportTarget.worker;
        const matchedStore = managerOwnedStores.find(
          (st) => st.id === workerReportTarget.storeId
        );
        const wSales = (matchedStore?.sales ?? sales).filter((s) =>
          isSaleAttributedToWorker(
            s,
            w,
            matchedStore?.assistantManagers ?? assistantManagers
          )
        );
        const netSalesTotal = wSales.reduce(
          (sum, s) => sum + getSaleNetTotal(s),
          0
        );
        const wVoidsCount = wSales.filter(
          (s) => s.status === 'Voided' || (s.refunds?.length ?? 0) > 0
        ).length;
        const wShifts = (
          workerReportTarget.storeId === activeStoreId ? shifts : []
        ).filter((sh) => sh.workerId === w.id);

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="worker-report-title"
          >
            <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08] shrink-0">
                <div>
                  <h2
                    id="worker-report-title"
                    className="text-base font-semibold text-white"
                  >
                    {w.fullName}
                  </h2>
                  <p className="text-xs text-[#86868B] mt-0.5">
                    {workerReportTarget.storeLabel} · {w.role} ({w.status})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setWorkerReportTarget(null)}
                  aria-label="Close worker report"
                  className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="p-5 space-y-4 overflow-y-auto text-xs">
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3">
                    <span className="text-[11px] text-[#86868B] block">
                      Net Sales
                    </span>
                    <span className="font-mono text-sm font-semibold text-white tabular-nums mt-1 block truncate">
                      {formatCurrency(netSalesTotal, storeConfig.currency)}
                    </span>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3">
                    <span className="text-[11px] text-[#86868B] block">
                      Receipts
                    </span>
                    <span className="font-mono text-sm font-semibold text-white tabular-nums mt-1 block">
                      {wSales.length}
                    </span>
                  </div>
                  <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3">
                    <span className="text-[11px] text-[#86868B] block">
                      Voids / Refunds
                    </span>
                    <span
                      className={`font-mono text-sm font-semibold tabular-nums mt-1 block ${
                        wVoidsCount > 0 ? 'text-[#FF9F0A]' : 'text-[#30D158]'
                      }`}
                    >
                      {wVoidsCount}
                    </span>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-white mb-2">
                    Recent Shifts ({wShifts.length})
                  </h3>
                  {wShifts.length === 0 ? (
                    <p className="text-[#86868B] py-4 text-center rounded-xl border border-white/[0.06] bg-black/25">
                      No shifts logged yet for this cashier.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {wShifts.slice(0, 8).map((sh) => {
                        const variance = sh.variance ?? 0;
                        return (
                          <div
                            key={sh.id}
                            className="rounded-xl border border-white/[0.08] bg-black/40 px-3 py-2.5 flex items-center justify-between gap-2"
                          >
                            <div>
                              <p className="font-medium text-white">
                                {formatShortDayDateTime(sh.openedAt)} · {sh.status}
                              </p>
                              <p className="text-[11px] text-[#86868B]">
                                Expected {formatCurrency(sh.expectedCash, storeConfig.currency)}
                                {sh.countedCash !== undefined
                                  ? ` · Counted ${formatCurrency(sh.countedCash, storeConfig.currency)}`
                                  : ''}
                                {sh.status !== 'Open' && variance !== 0
                                  ? ` (${variance > 0 ? '+' : ''}${formatCurrency(variance, storeConfig.currency)})`
                                  : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setInspectedShiftReport(sh)}
                              className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] shrink-0"
                            >
                              Details
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      <ShiftReportModal
        shift={inspectedShiftReport}
        movements={
          inspectedShiftReport
            ? cashMovements.filter((m) => m.shiftId === inspectedShiftReport.id)
            : []
        }
        currency={storeConfig.currency}
        onClose={() => setInspectedShiftReport(null)}
      />

      {onVerifyAuthorizerPin && (
        <VoidRefundModal
          isOpen={Boolean(voidRefundTarget)}
          sale={voidRefundTarget}
          currency={storeConfig.currency}
          requester={activeActor}
          onVerifyPin={onVerifyAuthorizerPin}
          onApproveNow={(payload) => {
            onProcessVoidOrRefund?.({
              ...payload,
              requestedBy: activeActor,
            });
            setVoidRefundTarget(null);
          }}
          onSendForApproval={() => {}}
          onClose={() => setVoidRefundTarget(null)}
        />
      )}

      {cameraScannerEnabled && (
        <BarcodeScannerModal
          isOpen={showAddProdScanner || showEditBarcodeScanner}
          onDetected={(code) => {
            if (showAddProdScanner) {
              setNewProdBarcode(code);
              setShowAddProdScanner(false);
            } else {
              setEditBarcode(code);
              setShowEditBarcodeScanner(false);
            }
          }}
          onClose={() => {
            setShowAddProdScanner(false);
            setShowEditBarcodeScanner(false);
          }}
        />
      )}

      <ReceiptModal
        sale={selectedReceipt}
        branch={
          managerOwnedStores
            .flatMap((s) => s.branches)
            .find((b) => b.id === selectedReceipt?.branchId) ?? managerBranch
        }
        currency={storeConfig.currency}
        receiptFooterMessage={storeConfig.receiptFooterMessage}
        showStoreContactOnReceipt={storeConfig.showStoreContactOnReceipt}
        vatEnabled={storeConfig.vatEnabled}
        vatRate={storeConfig.vatRate}
        primaryButtonLabel="Close"
        onRequestVoidOrRefund={
          onVerifyAuthorizerPin && onProcessVoidOrRefund
            ? (saleToVoid) => {
                setSelectedReceipt(null);
                setVoidRefundTarget(saleToVoid);
              }
            : undefined
        }
        onClose={() => setSelectedReceipt(null)}
      />

      <FloatingManagerAiChat
        managerName={activePersonName}
        stores={managerOwnedStores}
        activeStoreId={activeStoreId}
        onAddWorker={onAddWorker}
        onUpdateWorker={onUpdateWorker}
        onAddProduct={onAddProduct}
        onUpdateProduct={onUpdateProduct}
        onRestockProduct={onRestockProduct}
        onUpdateStoreTarget={onUpdateStoreTarget}
        onAssignAssistantManagers={onAssignAssistantManagers}
      />
    </div>
  );
};
