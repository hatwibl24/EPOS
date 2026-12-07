import React, { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Eye, EyeOff, Plus, Search, Star, X } from 'lucide-react';
import {
  AssistantManager,
  Branch,
  ManagerProfile,
  PaymentMethod,
  Product,
  SaleRecord,
  StoreConfig,
  StoreWorkspace,
  Worker,
  WorkerRole,
} from '../types/pos';
import {
  calculateMarginPercent,
  formatCurrency,
  formatDateTime,
  formatTime,
  isSameDay,
} from '../utils/format';
import { ReceiptModal } from './ReceiptModal';
import { ManagementAnalysisTab } from './ManagementAnalysisTab';
import { FloatingManagerAiChat } from './FloatingManagerAiChat';
import { BrandMark } from './BrandMark';

type ManagerTab = 'overview' | 'inventory' | 'team' | 'sales' | 'ma';
type OverviewCardDetail = 'revenue' | 'transactions' | 'lowStock' | 'staff' | null;

interface ComparisonScope {
  key: string;
  storeId: string;
  branchId: string;
  label: string;
  address: string;
  products: Product[];
  sales: SaleRecord[];
  workers: Worker[];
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
  onSelectOwnedStore: (storeId: string) => void;
  onExitToTerminal: () => void;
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
  onSelectOwnedStore,
  onExitToTerminal,
  onAddWorker,
  onUpdateWorker,
  onAddProduct,
  onUpdateProduct,
  onRestockProduct,
  onResetDemoData,
  onRegisterNewStore,
  onAssignAssistantManagers,
  onUpdateStoreTarget,
}) => {
  const [activeTab, setActiveTab] = useState<ManagerTab>('overview');
  const [selectedOverviewDetail, setSelectedOverviewDetail] =
    useState<OverviewCardDetail>(null);
  const [showBranchSaleSummary, setShowBranchSaleSummary] = useState(false);
  const [confirmResetDemo, setConfirmResetDemo] = useState(false);

  // Branch that this logged-in manager belongs to
  const managerBranch = useMemo(
    () => branches.find((b) => b.id === managerBranchId) ?? branches[0],
    [branches, managerBranchId]
  );

  // Dynamic scopes across all stores/branches the logged-in manager oversees
  const comparisonScopes = useMemo<ComparisonScope[]>(() => {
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
          workers,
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
          workers: st.workers,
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
    workers,
    storeConfig.currency,
    managerOwnedStores,
  ]);

  const isMultiStore = comparisonScopes.length > 1;

  // Inventory state
  const [inventorySearch, setInventorySearch] = useState('');
  const [showAddProductModal, setShowAddProductModal] = useState(false);
  const [newProdName, setNewProdName] = useState('');
  const [newProdCategory, setNewProdCategory] = useState('Pantry');
  const [newProdCost, setNewProdCost] = useState('');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [newProdThreshold, setNewProdThreshold] = useState('10');
  const [newProdQuickPick, setNewProdQuickPick] = useState(false);
  const [newProdStockByScope, setNewProdStockByScope] = useState<
    Record<string, string>
  >({});
  const [productFormError, setProductFormError] = useState('');

  // Restock modal state
  const [restockTarget, setRestockTarget] = useState<{
    product: Product;
    scopeKey: string;
  } | null>(null);
  const [restockQty, setRestockQty] = useState('20');

  // Edit price modal state
  const [editPriceTarget, setEditPriceTarget] = useState<Product | null>(null);
  const [editCostPrice, setEditCostPrice] = useState('');
  const [editSellingPrice, setEditSellingPrice] = useState('');

  // Team state
  const [workerName, setWorkerName] = useState('');
  const [workerScopeKey, setWorkerScopeKey] = useState(
    `${activeStoreId}:${managerBranch.id}`
  );
  const [workerRole, setWorkerRole] = useState<WorkerRole>('Cashier');
  const [workerPin, setWorkerPin] = useState('');
  const [workerFormError, setWorkerFormError] = useState('');
  const [revealedPins, setRevealedPins] = useState<Record<string, boolean>>({});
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
  const [dismissedAssistantPrompt, setDismissedAssistantPrompt] =
    useState(false);
  const [assistantDrafts, setAssistantDrafts] = useState<
    Record<string, AssistantDraft>
  >({});
  const [assistantFormError, setAssistantFormError] = useState('');
  const [revealedAssistantPins, setRevealedAssistantPins] = useState<
    Record<string, boolean>
  >({});

  // Sales log state
  const [salesSearch, setSalesSearch] = useState('');
  const [salesScopeFilter, setSalesScopeFilter] = useState<string>('all');
  const [salesPaymentFilter, setSalesPaymentFilter] = useState<string>('all');
  const [salesWorkerFilter, setSalesWorkerFilter] = useState<string>('all');
  const [selectedReceipt, setSelectedReceipt] = useState<SaleRecord | null>(null);

  const openAssistantManagerModal = () => {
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
        const slug = firstWorker.fullName.toLowerCase().replace(/\s+/g, '.');
        initial[st.id] = {
          mode: 'existing_worker',
          workerId: firstWorker.id,
          fullName: firstWorker.fullName,
          contact: `${slug}@store.com`,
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

  // Today's sales strictly for the manager's active branch
  const branchTodaysSales = useMemo(
    () =>
      sales.filter(
        (s) => s.branchId === managerBranch.id && isSameDay(s.createdAt)
      ),
    [sales, managerBranch.id]
  );

  const branchTodaysRevenue = useMemo(
    () => branchTodaysSales.reduce((sum, s) => sum + s.totalAmount, 0),
    [branchTodaysSales]
  );

  // Low stock alerts for the manager's branch
  const branchLowStockAlerts = useMemo(() => {
    const alerts: Array<{ product: Product; branch: Branch; stock: number }> = [];
    for (const product of products) {
      const stock = product.stockByBranch[managerBranch.id] ?? 0;
      if (stock <= product.lowStockThreshold) {
        alerts.push({ product, branch: managerBranch, stock });
      }
    }
    return alerts.sort((a, b) => a.stock - b.stock);
  }, [products, managerBranch]);

  // Workers assigned to the manager's branch
  const branchWorkers = useMemo(
    () => workers.filter((w) => w.branchId === managerBranch.id),
    [workers, managerBranch.id]
  );

  const activeBranchWorkerCount = useMemo(
    () => branchWorkers.filter((w) => w.status === 'Active').length,
    [branchWorkers]
  );

  // Detailed breakdowns for clickable Overview cards
  const revenueByWorker = useMemo(() => {
    const map = new Map<
      string,
      { workerId: string; workerName: string; revenue: number; txCount: number }
    >();
    for (const sale of branchTodaysSales) {
      const existing = map.get(sale.workerId);
      if (existing) {
        existing.revenue += sale.totalAmount;
        existing.txCount += 1;
      } else {
        map.set(sale.workerId, {
          workerId: sale.workerId,
          workerName: sale.workerName,
          revenue: sale.totalAmount,
          txCount: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [branchTodaysSales]);

  const itemizedTodaysRevenue = useMemo(() => {
    const rows: Array<{
      id: string;
      receiptNumber: string;
      itemName: string;
      quantity: number;
      subtotal: number;
      workerName: string;
      paymentMethod: PaymentMethod;
      createdAt: string;
    }> = [];

    for (const sale of branchTodaysSales) {
      sale.items.forEach((item, idx) => {
        rows.push({
          id: `${sale.id}-item-${idx}`,
          receiptNumber: sale.receiptNumber,
          itemName: item.name,
          quantity: item.quantity,
          subtotal: item.subtotal,
          workerName: sale.workerName,
          paymentMethod: sale.paymentMethod,
          createdAt: sale.createdAt,
        });
      });
    }

    return rows;
  }, [branchTodaysSales]);

  const branchSalesSummary = useMemo(() => {
    const revenue = branchTodaysRevenue;
    const count = branchTodaysSales.length;
    const avgBasket = count > 0 ? revenue / count : 0;
    const cashTotal = branchTodaysSales
      .filter((s) => s.paymentMethod === 'Cash')
      .reduce((sum, s) => sum + s.totalAmount, 0);
    const momoTotal = branchTodaysSales
      .filter((s) => s.paymentMethod === 'Mobile Money')
      .reduce((sum, s) => sum + s.totalAmount, 0);
    const mtnTotal = branchTodaysSales
      .filter(
        (s) =>
          s.paymentMethod === 'Mobile Money' &&
          s.mobileMoneyProvider === 'MTN MoMo'
      )
      .reduce((sum, s) => sum + s.totalAmount, 0);
    const airtelTotal = branchTodaysSales
      .filter(
        (s) =>
          s.paymentMethod === 'Mobile Money' &&
          s.mobileMoneyProvider === 'Airtel Money'
      )
      .reduce((sum, s) => sum + s.totalAmount, 0);
    const unitsSold = branchTodaysSales.reduce(
      (sum, s) => sum + s.items.reduce((iSum, it) => iSum + it.quantity, 0),
      0
    );

    const topItemMap = new Map<
      string,
      { name: string; quantity: number; revenue: number }
    >();
    for (const s of branchTodaysSales) {
      for (const item of s.items) {
        const k = item.name.trim().toLowerCase();
        const prev = topItemMap.get(k) ?? {
          name: item.name,
          quantity: 0,
          revenue: 0,
        };
        prev.quantity += item.quantity;
        prev.revenue += item.subtotal;
        topItemMap.set(k, prev);
      }
    }
    const topItems = Array.from(topItemMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    const assignedAssistant = assistantManagers.find(
      (am) => am.branchId === managerBranch.id
    );

    return {
      branch: managerBranch,
      revenue,
      count,
      avgBasket,
      cashTotal,
      momoTotal,
      mtnTotal,
      airtelTotal,
      unitsSold,
      topItems,
      assignedAssistant,
    };
  }, [branchTodaysRevenue, branchTodaysSales, managerBranch, assistantManagers]);

  // Multi-store Overview comparison (only when primary manager owns 2+ stores)
  const multiStoreOverview = useMemo(() => {
    if (!isPrimaryMultiStore) return null;

    const rows = managerOwnedStores.map((st) => {
      const primaryBranch = st.branches[0];
      const todays = st.sales.filter((s) => isSameDay(s.createdAt));
      const revenue = todays.reduce((sum, s) => sum + s.totalAmount, 0);
      const txCount = todays.length;
      const cash = todays
        .filter((s) => s.paymentMethod === 'Cash')
        .reduce((sum, s) => sum + s.totalAmount, 0);
      const momo = todays
        .filter((s) => s.paymentMethod === 'Mobile Money')
        .reduce((sum, s) => sum + s.totalAmount, 0);
      const lowStockCount = st.products.filter((p) => {
        const branchId = primaryBranch?.id ?? '';
        return (p.stockByBranch[branchId] ?? 0) <= p.lowStockThreshold;
      }).length;
      const activeWorkers = st.workers.filter((w) => w.status === 'Active').length;
      const assignedAssistant = st.assistantManagers?.[0] ?? null;

      return {
        storeId: st.id,
        storeName: st.storeConfig.storeName,
        location: st.storeConfig.location,
        currency: st.storeConfig.currency,
        revenue,
        txCount,
        cash,
        momo,
        lowStockCount,
        activeWorkers,
        assignedAssistant,
      };
    });

    const combinedRevenue = rows.reduce((sum, r) => sum + r.revenue, 0);
    const combinedTx = rows.reduce((sum, r) => sum + r.txCount, 0);
    const combinedLowStock = rows.reduce((sum, r) => sum + r.lowStockCount, 0);
    const maxRevenue = Math.max(1, ...rows.map((r) => r.revenue));

    return {
      rows,
      combinedRevenue,
      combinedTx,
      combinedLowStock,
      maxRevenue,
    };
  }, [isPrimaryMultiStore, managerOwnedStores]);

  // Dynamic Inventory rows across all scopes
  const unifiedProducts = useMemo(() => {
    // Primary products come from active store, plus any unique product names from other owned stores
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
  }, [products, isMultiStore, comparisonScopes]);

  const filteredProducts = useMemo(() => {
    const q = inventorySearch.trim().toLowerCase();
    if (!q) return unifiedProducts;
    return unifiedProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [unifiedProducts, inventorySearch]);

  // Dynamic Workers list across scopes
  const scopedWorkers = useMemo(() => {
    if (!isMultiStore) {
      return workers.map((w) => ({
        worker: w,
        storeId: activeStoreId,
        scopeKey: `${activeStoreId}:${w.branchId}`,
        storeLabel: managerBranch.name,
      }));
    }
    const list: Array<{
      worker: Worker;
      storeId: string;
      scopeKey: string;
      storeLabel: string;
    }> = [];
    for (const st of managerOwnedStores) {
      for (const w of st.workers) {
        const br = st.branches.find((b) => b.id === w.branchId) ?? st.branches[0];
        list.push({
          worker: w,
          storeId: st.id,
          scopeKey: `${st.id}:${w.branchId}`,
          storeLabel: st.branches.length > 1 ? br?.name ?? st.storeConfig.storeName : st.storeConfig.storeName,
        });
      }
    }
    return list;
  }, [isMultiStore, workers, activeStoreId, managerBranch.name, managerOwnedStores]);

  // Dynamic Sales History across all scopes
  const scopedSales = useMemo(() => {
    if (!isMultiStore) {
      return sales.map((s) => ({
        sale: s,
        scopeKey: `${activeStoreId}:${s.branchId}`,
        storeLabel: s.branchName,
      }));
    }
    const all: Array<{
      sale: SaleRecord;
      scopeKey: string;
      storeLabel: string;
    }> = [];
    for (const st of managerOwnedStores) {
      for (const s of st.sales) {
        all.push({
          sale: s,
          scopeKey: `${st.id}:${s.branchId}`,
          storeLabel: s.branchName,
        });
      }
    }
    return all.sort(
      (a, b) =>
        new Date(b.sale.createdAt).getTime() - new Date(a.sale.createdAt).getTime()
    );
  }, [isMultiStore, sales, activeStoreId, managerOwnedStores]);

  const filteredSales = useMemo(() => {
    const q = salesSearch.trim().toLowerCase();
    return scopedSales.filter(({ sale, scopeKey }) => {
      if (isMultiStore && salesScopeFilter !== 'all' && scopeKey !== salesScopeFilter) {
        return false;
      }
      if (salesPaymentFilter !== 'all' && sale.paymentMethod !== salesPaymentFilter) {
        return false;
      }
      if (salesWorkerFilter !== 'all' && sale.workerName !== salesWorkerFilter) {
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
    () => filteredSales.reduce((sum, item) => sum + item.sale.totalAmount, 0),
    [filteredSales]
  );

  const uniqueWorkerNamesInSales = useMemo(() => {
    const set = new Set<string>();
    for (const { worker } of scopedWorkers) {
      set.add(worker.fullName);
    }
    for (const { sale } of scopedSales) {
      set.add(sale.workerName);
    }
    return Array.from(set);
  }, [scopedWorkers, scopedSales]);

  const handleOpenAddProductModal = () => {
    const defaults: Record<string, string> = {};
    for (const sc of comparisonScopes) {
      defaults[sc.key] = '20';
    }
    setNewProdStockByScope(defaults);
    setProductFormError('');
    setShowAddProductModal(true);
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

    const stockByBranch: Record<string, number> = {};
    const initialStockByScope: Record<string, number> = {};
    for (const sc of comparisonScopes) {
      const val = Math.max(0, Math.floor(Number(newProdStockByScope[sc.key]) || 0));
      initialStockByScope[sc.key] = val;
      if (sc.storeId === activeStoreId) {
        stockByBranch[sc.branchId] = val;
      }
    }

    onAddProduct(
      {
        name,
        category,
        costPrice: Math.round(costPrice),
        sellingPrice: Math.round(sellingPrice),
        isQuickPick: newProdQuickPick,
        lowStockThreshold: threshold,
        stockByBranch,
      },
      initialStockByScope
    );

    setNewProdName('');
    setNewProdCost('');
    setNewProdPrice('');
    setNewProdThreshold('10');
    setNewProdQuickPick(false);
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
    if (!Number.isFinite(cost) || cost <= 0 || !Number.isFinite(sell) || sell <= 0) return;
    onUpdateProduct(editPriceTarget.id, {
      costPrice: cost,
      sellingPrice: sell,
    });
    setEditPriceTarget(null);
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
        role: workerRole,
        pin,
        status: 'Active',
      },
      targetScope.storeId
    );

    setWorkerName('');
    setWorkerPin('');
    setWorkerRole('Cashier');
    setWorkerFormError('');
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

    for (const st of managerOwnedStores) {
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
        if (!draft.contact.trim()) {
          setAssistantFormError(
            `Enter an email or phone for ${worker.fullName} (${st.storeConfig.storeName}).`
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

  const getProductStockInScope = (product: Product, scope: ComparisonScope): number => {
    const match =
      scope.products.find(
        (p) => p.name.trim().toLowerCase() === product.name.trim().toLowerCase()
      ) ?? null;
    if (!match) return 0;
    return match.stockByBranch[scope.branchId] ?? 0;
  };

  return (
    <div className="min-h-screen bg-black text-[#F5F5F7] flex flex-col">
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

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-3.5 sm:px-6 py-5 sm:py-10 space-y-6 sm:space-y-10">
        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <>
            <section>
              {/* Header with Bold Register New Store CTA */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 mb-5 sm:mb-8">
                <div>
                  <h1 className="text-2xl sm:text-4xl font-display font-semibold tracking-[-0.025em] text-white">
                    {managerBranch.name}
                  </h1>
                  <p className="text-[11px] sm:text-xs text-[#86868B] mt-1">
                    {managerBranch.address} <span aria-hidden="true">·</span>{' '}
                    {storeConfig.employeeCount} staff{' '}
                    <span aria-hidden="true">·</span> Est.{' '}
                    {storeConfig.estimatedGoodsCount} goods{' '}
                    <span aria-hidden="true">·</span> {storeConfig.currency}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
                  {!assistantManager && managerOwnedStores.length > 1 && (
                    <select
                      aria-label="Switch store"
                      value={activeStoreId}
                      onChange={(e) => {
                        setSelectedOverviewDetail(null);
                        onSelectOwnedStore(e.target.value);
                      }}
                      className="rounded-xl bg-[#141416] border border-white/[0.12] px-3 py-2 sm:px-3.5 sm:py-2.5 text-xs font-medium text-white focus:outline-none focus:border-[#0A84FF]"
                    >
                      {managerOwnedStores.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.storeConfig.storeName}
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

              {/* 4 Clickable Summary Cards — 2x2 side-by-side on mobile, 4-col on desktop */}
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
                      Today's Revenue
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
                    {formatCurrency(branchTodaysRevenue, storeConfig.currency)}
                  </p>
                  <p className="text-[10px] sm:text-xs text-[#86868B] mt-1 sm:mt-1.5 truncate">
                    Tap for items &amp; workers
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => toggleDetail('transactions')}
                  className={`text-left rounded-xl sm:rounded-2xl border p-3.5 sm:p-6 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] ${
                    selectedOverviewDetail === 'transactions'
                      ? 'bg-[#1C1C1E] border-[#0A84FF]'
                      : 'bg-[#141416] border-white/[0.08] hover:bg-[#1C1C1E] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                      Transactions
                    </p>
                    <ChevronRight
                      className={`h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 transition-transform ${
                        selectedOverviewDetail === 'transactions'
                          ? 'rotate-90 text-[#0A84FF]'
                          : 'text-[#6E6E73]'
                      }`}
                    />
                  </div>
                  <p className="text-base sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2">
                    {branchTodaysSales.length}
                  </p>
                  <p className="text-[10px] sm:text-xs text-[#86868B] mt-1 sm:mt-1.5 tabular-nums truncate">
                    Avg{' '}
                    {formatCurrency(
                      branchTodaysSales.length > 0
                        ? branchTodaysRevenue / branchTodaysSales.length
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
                      Low-Stock Alerts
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
                      branchLowStockAlerts.length > 0
                        ? 'text-[#FF9F0A]'
                        : 'text-[#30D158]'
                    }`}
                  >
                    {branchLowStockAlerts.length}
                  </p>
                  <p className="text-[10px] sm:text-xs text-[#86868B] mt-1 sm:mt-1.5 truncate">
                    {branchLowStockAlerts.length > 0
                      ? 'Tap to restock'
                      : 'All stocked'}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => toggleDetail('staff')}
                  className={`text-left rounded-xl sm:rounded-2xl border p-3.5 sm:p-6 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] ${
                    selectedOverviewDetail === 'staff'
                      ? 'bg-[#1C1C1E] border-[#0A84FF]'
                      : 'bg-[#141416] border-white/[0.08] hover:bg-[#1C1C1E] hover:border-white/[0.18]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <p className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                      Active Staff
                    </p>
                    <ChevronRight
                      className={`h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 transition-transform ${
                        selectedOverviewDetail === 'staff'
                          ? 'rotate-90 text-[#0A84FF]'
                          : 'text-[#6E6E73]'
                      }`}
                    />
                  </div>
                  <p className="text-base sm:text-2xl font-display font-semibold text-white tabular-nums mt-1.5 sm:mt-2">
                    {activeBranchWorkerCount} / {branchWorkers.length}
                  </p>
                  <p className="text-[10px] sm:text-xs text-[#86868B] mt-1 sm:mt-1.5 truncate">
                    Tap to manage staff
                  </p>
                </button>
              </div>

              {/* Drill-Down Detail Panel */}
              {selectedOverviewDetail === 'revenue' && (
                <div className="mt-4 rounded-2xl border border-white/[0.1] bg-[#141416] overflow-hidden">
                  <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-white/[0.06] flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-display font-semibold text-white truncate">
                        Today's Revenue —{' '}
                        {formatCurrency(branchTodaysRevenue, storeConfig.currency)}
                      </h2>
                      <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
                        Items sold and staff attribution at {managerBranch.name}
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

                  {revenueByWorker.length > 0 && (
                    <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-b border-white/[0.06] grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 bg-black/30">
                      {revenueByWorker.map((w) => (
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

                  {itemizedTodaysRevenue.length === 0 ? (
                    <div className="px-6 py-10 text-center text-sm text-[#86868B]">
                      No sales recorded today at {managerBranch.name}.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                            <th className="py-3 px-6">Item Sold</th>
                            <th className="py-3 px-3 text-center">Qty</th>
                            <th className="py-3 px-3">Sold By (Worker)</th>
                            <th className="py-3 px-3">Receipt</th>
                            <th className="py-3 px-3">Method</th>
                            <th className="py-3 px-3">Time</th>
                            <th className="py-3 px-6 text-right">Money Made</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {itemizedTodaysRevenue.map((row) => (
                            <tr key={row.id} className="hover:bg-white/[0.02]">
                              <td className="py-3 px-6 font-medium text-white">
                                {row.itemName}
                              </td>
                              <td className="py-3 px-3 text-center font-mono text-xs text-[#A1A1A6] tabular-nums">
                                {row.quantity}
                              </td>
                              <td className="py-3 px-3 text-white">{row.workerName}</td>
                              <td className="py-3 px-3 font-mono text-xs text-[#86868B]">
                                {row.receiptNumber}
                              </td>
                              <td className="py-3 px-3 text-xs text-[#A1A1A6]">
                                {row.paymentMethod}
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

              {selectedOverviewDetail === 'transactions' && (
                <div className="mt-4 rounded-2xl border border-white/[0.1] bg-[#141416] overflow-hidden">
                  <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-4">
                    <div>
                      <h2 className="text-base font-display font-semibold text-white">
                        Today's Transactions ({branchTodaysSales.length})
                      </h2>
                      <p className="text-xs text-[#86868B] mt-0.5">
                        Receipts completed today at {managerBranch.name}, who made each sale, and items sold
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedOverviewDetail(null)}
                      aria-label="Close transactions details"
                      className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {branchTodaysSales.length === 0 ? (
                    <div className="px-6 py-10 text-center text-sm text-[#86868B]">
                      No transactions completed today at {managerBranch.name}.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                            <th className="py-3 px-6">Receipt</th>
                            <th className="py-3 px-3">Time</th>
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
                          {branchTodaysSales.map((sale) => (
                            <tr key={sale.id} className="hover:bg-white/[0.02]">
                              <td className="py-3 px-6 font-mono text-xs font-medium text-white">
                                {sale.receiptNumber}
                              </td>
                              <td className="py-3 px-3 text-xs text-[#86868B] tabular-nums whitespace-nowrap">
                                {formatTime(sale.createdAt)}
                              </td>
                              <td className="py-3 px-3 text-white whitespace-nowrap">
                                {sale.workerName}
                              </td>
                              <td className="py-3 px-3 text-xs text-[#A1A1A6] max-w-[260px] truncate">
                                {sale.items
                                  .map((i) => `${i.quantity}× ${i.name}`)
                                  .join(', ')}
                              </td>
                              <td className="py-3 px-3 text-xs text-[#A1A1A6] whitespace-nowrap">
                                {sale.paymentMethod}
                              </td>
                              <td className="py-3 px-4 text-right font-mono font-medium text-white tabular-nums whitespace-nowrap">
                                {formatCurrency(sale.totalAmount, storeConfig.currency)}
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

              {selectedOverviewDetail === 'lowStock' && (
                <div className="mt-4 rounded-2xl border border-white/[0.1] bg-[#141416] overflow-hidden">
                  <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-4">
                    <div>
                      <h2 className="text-base font-display font-semibold text-white">
                        Low-Stock Alerts ({branchLowStockAlerts.length})
                      </h2>
                      <p className="text-xs text-[#86868B] mt-0.5">
                        Products at or below alert threshold in {managerBranch.name}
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

                  {branchLowStockAlerts.length === 0 ? (
                    <div className="px-6 py-10 text-center text-sm text-[#86868B]">
                      All products in {managerBranch.name} are well stocked.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                            <th className="py-3 px-6">Product</th>
                            <th className="py-3 px-3">Category</th>
                            <th className="py-3 px-3 text-right">Current Stock</th>
                            <th className="py-3 px-3 text-right">Threshold</th>
                            <th className="py-3 px-6 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {branchLowStockAlerts.map(({ product, branch, stock }) => (
                            <tr key={product.id} className="hover:bg-white/[0.02]">
                              <td className="py-3.5 px-6 font-medium text-white">
                                {product.name}
                              </td>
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
                                      scopeKey: `${activeStoreId}:${branch.id}`,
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

              {selectedOverviewDetail === 'staff' && (
                <div className="mt-4 rounded-2xl border border-white/[0.1] bg-[#141416] overflow-hidden">
                  <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-4">
                    <div>
                      <h2 className="text-base font-display font-semibold text-white">
                        Staff at {managerBranch.name} ({branchWorkers.length})
                      </h2>
                      <p className="text-xs text-[#86868B] mt-0.5">
                        Today's sales performance and access status per worker
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedOverviewDetail(null)}
                      aria-label="Close staff details"
                      className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {branchWorkers.length === 0 ? (
                    <div className="px-6 py-10 text-center text-sm text-[#86868B]">
                      No workers assigned to {managerBranch.name} yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                            <th className="py-3 px-6">Worker</th>
                            <th className="py-3 px-3">Role</th>
                            <th className="py-3 px-3 text-right">Sales Today</th>
                            <th className="py-3 px-3 text-right">Revenue Today</th>
                            <th className="py-3 px-3">Status</th>
                            <th className="py-3 px-6 text-right">Access</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {branchWorkers.map((w) => {
                            const workerSales = branchTodaysSales.filter(
                              (s) => s.workerId === w.id
                            );
                            const workerRev = workerSales.reduce(
                              (sum, s) => sum + s.totalAmount,
                              0
                            );
                            const isActive = w.status === 'Active';

                            return (
                              <tr key={w.id} className="hover:bg-white/[0.02]">
                                <td className="py-3.5 px-6 font-medium text-white">
                                  {w.fullName}
                                </td>
                                <td className="py-3.5 px-3 text-xs text-[#A1A1A6]">
                                  {w.role}
                                </td>
                                <td className="py-3.5 px-3 text-right font-mono text-xs text-white tabular-nums">
                                  {workerSales.length}
                                </td>
                                <td className="py-3.5 px-3 text-right font-mono text-xs text-[#30D158] tabular-nums">
                                  {formatCurrency(workerRev, storeConfig.currency)}
                                </td>
                                <td className="py-3.5 px-3">
                                  <span
                                    className={`text-xs font-medium ${
                                      isActive ? 'text-[#30D158]' : 'text-[#FF453A]'
                                    }`}
                                  >
                                    {w.status}
                                  </span>
                                </td>
                                <td className="py-3.5 px-6 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onUpdateWorker(w.id, {
                                        status: isActive ? 'Suspended' : 'Active',
                                      })
                                    }
                                    className={`text-xs font-medium ${
                                      isActive
                                        ? 'text-[#FF453A] hover:text-[#FF6961]'
                                        : 'text-[#30D158] hover:text-[#5DE37D]'
                                    }`}
                                  >
                                    {isActive ? 'Suspend' : 'Activate'}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Sales for the Branch in which the Manager belongs — Clickable Store Sales Summary */}
            <section className="space-y-3 sm:space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base sm:text-lg font-display font-semibold tracking-tight text-white">
                  Store Sales Summary
                </h2>
                <span className="text-xs text-[#86868B]">
                  {branchSalesSummary.branch.name}
                </span>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowBranchSaleSummary((prev) => !prev)}
                  className="w-full text-left p-4 sm:p-6 hover:bg-white/[0.02] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm sm:text-base font-medium text-white">
                        {branchSalesSummary.branch.name}
                      </h3>
                      <ChevronRight
                        className={`h-4 w-4 text-[#86868B] transition-transform ${
                          showBranchSaleSummary ? 'rotate-90 text-white' : ''
                        }`}
                      />
                    </div>
                    <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
                      {branchSalesSummary.branch.address}
                      {branchSalesSummary.assignedAssistant && (
                        <>
                          {' '}
                          <span aria-hidden="true">·</span> Assistant:{' '}
                          <span className="text-[#F5F5F7]">
                            {branchSalesSummary.assignedAssistant.fullName}
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex items-baseline justify-between sm:block sm:text-right">
                    <span className="font-display text-xl sm:text-3xl font-semibold text-white tabular-nums block">
                      {formatCurrency(
                        branchSalesSummary.revenue,
                        storeConfig.currency
                      )}
                    </span>
                    <span className="text-[11px] sm:text-xs text-[#86868B] tabular-nums sm:mt-0.5 block">
                      {branchSalesSummary.count}{' '}
                      {branchSalesSummary.count === 1 ? 'sale' : 'sales'} today ·{' '}
                      {showBranchSaleSummary ? 'Hide' : 'View details'}
                    </span>
                  </div>
                </button>

                {showBranchSaleSummary && (
                  <div className="border-t border-white/[0.08] bg-black/30 p-3.5 sm:p-6 space-y-4 sm:space-y-6">
                    {/* Payment & Basket Metrics */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4 text-xs">
                      <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 sm:p-3.5">
                        <span className="text-[11px] sm:text-xs text-[#86868B] block">Cash</span>
                        <span className="font-mono text-xs sm:text-sm font-medium text-white tabular-nums mt-1 block truncate">
                          {formatCurrency(
                            branchSalesSummary.cashTotal,
                            storeConfig.currency
                          )}
                        </span>
                      </div>
                      <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 sm:p-3.5">
                        <span className="text-[11px] sm:text-xs text-[#86868B] block">
                          Mobile Money
                        </span>
                        <span className="font-mono text-xs sm:text-sm font-medium text-white tabular-nums mt-1 block truncate">
                          {formatCurrency(
                            branchSalesSummary.momoTotal,
                            storeConfig.currency
                          )}
                        </span>
                        {(branchSalesSummary.mtnTotal > 0 ||
                          branchSalesSummary.airtelTotal > 0) && (
                          <span className="text-[10px] sm:text-[11px] text-[#6E6E73] tabular-nums mt-0.5 block truncate">
                            MTN {formatCurrency(branchSalesSummary.mtnTotal, storeConfig.currency)} · Airtel{' '}
                            {formatCurrency(branchSalesSummary.airtelTotal, storeConfig.currency)}
                          </span>
                        )}
                      </div>
                      <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 sm:p-3.5">
                        <span className="text-[11px] sm:text-xs text-[#86868B] block">
                          Avg Basket
                        </span>
                        <span className="font-mono text-xs sm:text-sm font-medium text-white tabular-nums mt-1 block truncate">
                          {formatCurrency(
                            branchSalesSummary.avgBasket,
                            storeConfig.currency
                          )}
                        </span>
                      </div>
                      <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 sm:p-3.5">
                        <span className="text-[11px] sm:text-xs text-[#86868B] block">
                          Units Sold Today
                        </span>
                        <span className="font-mono text-xs sm:text-sm font-medium text-white tabular-nums mt-1 block">
                          {branchSalesSummary.unitsSold}
                        </span>
                      </div>
                    </div>

                    {/* Top Sold Items + Staff Contribution — side-by-side even on mobile */}
                    <div className="grid grid-cols-2 gap-2.5 sm:gap-5">
                      <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 sm:p-4 space-y-2 sm:space-y-3">
                        <h4 className="text-[11px] sm:text-xs font-medium text-[#86868B]">
                          Top Items Today
                        </h4>
                        {branchSalesSummary.topItems.length === 0 ? (
                          <p className="text-[11px] sm:text-xs text-[#6E6E73]">
                            No items sold today.
                          </p>
                        ) : (
                          <div className="divide-y divide-white/[0.06]">
                            {branchSalesSummary.topItems.map((item) => (
                              <div
                                key={item.name}
                                className="py-1.5 sm:py-2 flex items-center justify-between gap-1.5 text-[11px] sm:text-xs"
                              >
                                <div className="min-w-0">
                                  <span className="text-white font-medium truncate block">
                                    {item.name}
                                  </span>
                                  <span className="text-[10px] sm:text-[11px] text-[#86868B] tabular-nums">
                                    ×{item.quantity}
                                  </span>
                                </div>
                                <span className="font-mono text-white tabular-nums shrink-0">
                                  {formatCurrency(
                                    item.revenue,
                                    storeConfig.currency
                                  )}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 sm:p-4 space-y-2 sm:space-y-3">
                        <div className="flex items-center justify-between gap-1">
                          <h4 className="text-[11px] sm:text-xs font-medium text-[#86868B] truncate">
                            Staff Sales
                          </h4>
                          <button
                            type="button"
                            onClick={() => setActiveTab('sales')}
                            className="text-[11px] sm:text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] shrink-0"
                          >
                            All
                          </button>
                        </div>
                        {revenueByWorker.length === 0 ? (
                          <p className="text-[11px] sm:text-xs text-[#6E6E73]">
                            No staff sales today.
                          </p>
                        ) : (
                          <div className="divide-y divide-white/[0.06]">
                            {revenueByWorker.map((rw) => (
                              <div
                                key={rw.workerId}
                                className="py-1.5 sm:py-2 flex items-center justify-between gap-1.5 text-[11px] sm:text-xs"
                              >
                                <div className="min-w-0">
                                  <span className="text-white font-medium truncate block">
                                    {rw.workerName}
                                  </span>
                                  <span className="text-[10px] sm:text-[11px] text-[#86868B] tabular-nums">
                                    {rw.txCount}{' '}
                                    {rw.txCount === 1 ? 'sale' : 'sales'}
                                  </span>
                                </div>
                                <span className="font-mono text-[#30D158] tabular-nums shrink-0">
                                  {formatCurrency(
                                    rw.revenue,
                                    storeConfig.currency
                                  )}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Multi-Store Overview Comparison (only when primary manager owns 2+ stores) */}
            {multiStoreOverview && (
              <section className="space-y-3 sm:space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 sm:gap-2">
                  <div>
                    <h2 className="text-base sm:text-lg font-display font-semibold tracking-tight text-white">
                      Multi-Store Comparison
                    </h2>
                    <p className="text-[11px] sm:text-xs text-[#86868B] mt-0.5">
                      Side-by-side overview across all {multiStoreOverview.rows.length} stores
                    </p>
                  </div>
                  <div className="text-[11px] sm:text-xs text-[#86868B] tabular-nums">
                    Combined:{' '}
                    <span className="font-mono text-white font-semibold">
                      {formatCurrency(
                        multiStoreOverview.combinedRevenue,
                        storeConfig.currency
                      )}
                    </span>{' '}
                    <span aria-hidden="true">·</span>{' '}
                    {multiStoreOverview.combinedTx} sales{' '}
                    <span aria-hidden="true">·</span>{' '}
                    {multiStoreOverview.combinedLowStock} low-stock
                  </div>
                </div>

                {/* Compact side-by-side 2-column grid even on mobile phones */}
                <div className="grid grid-cols-2 gap-2.5 sm:gap-4">
                  {multiStoreOverview.rows.map((row) => {
                    const isCurrent = row.storeId === activeStoreId;
                    return (
                      <div
                        key={row.storeId}
                        className={`rounded-xl sm:rounded-2xl border p-3.5 sm:p-6 space-y-2.5 sm:space-y-4 transition-colors ${
                          isCurrent
                            ? 'bg-[#1C1C1E] border-white/[0.16]'
                            : 'bg-[#141416] border-white/[0.08]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-1.5 sm:gap-3">
                          <div className="min-w-0">
                            <h3 className="text-xs sm:text-base font-medium text-white truncate">
                              {row.storeName}
                            </h3>
                            <p className="text-[10px] sm:text-xs text-[#86868B] mt-0.5 truncate">
                              {row.location}
                            </p>
                          </div>
                          {!isCurrent ? (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedOverviewDetail(null);
                                onSelectOwnedStore(row.storeId);
                              }}
                              className="text-[11px] sm:text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] whitespace-nowrap shrink-0"
                            >
                              Focus
                            </button>
                          ) : (
                            <span className="text-[10px] sm:text-[11px] font-medium text-[#A1A1A6] whitespace-nowrap shrink-0">
                              Viewing
                            </span>
                          )}
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-0.5">
                          <span className="font-display text-base sm:text-2xl font-semibold text-white tabular-nums truncate">
                            {formatCurrency(row.revenue, row.currency)}
                          </span>
                          <span className="text-[10px] sm:text-xs text-[#86868B] tabular-nums">
                            {row.txCount} {row.txCount === 1 ? 'sale' : 'sales'}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-2 gap-y-1.5 sm:gap-3 pt-2.5 sm:pt-3 border-t border-white/[0.06] text-[10px] sm:text-xs">
                          <div className="col-span-2 sm:col-span-1 min-w-0">
                            <span className="text-[#86868B] block">Assistant Mgr</span>
                            <span
                              className={`mt-0.5 block truncate font-medium ${
                                row.assignedAssistant ? 'text-white' : 'text-[#FF9F0A]'
                              }`}
                            >
                              {row.assignedAssistant
                                ? row.assignedAssistant.fullName
                                : 'Unassigned'}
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
                          <div>
                            <span className="text-[#86868B] block">Staff</span>
                            <span className="font-mono text-white tabular-nums mt-0.5 block">
                              {row.activeWorkers}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}

        {/* TAB 2: INVENTORY (Dynamically 1 column if 1 store, or N columns if N stores) */}
        {activeTab === 'inventory' && (
          <section className="space-y-4 sm:space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
              <div>
                <h1 className="text-2xl sm:text-3xl font-display font-semibold tracking-[-0.025em] text-white">
                  Inventory
                </h1>
                {isMultiStore && (
                  <p className="text-xs text-[#86868B] mt-0.5 sm:mt-1">
                    Comparing stock across {comparisonScopes.length} stores
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 sm:gap-3">
                <div className="relative flex-1 sm:flex-initial">
                  <Search className="h-4 w-4 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={inventorySearch}
                    onChange={(e) => setInventorySearch(e.target.value)}
                    placeholder="Search products..."
                    className="w-full sm:w-56 rounded-xl bg-[#141416] border border-white/[0.08] pl-9 pr-3 py-2 text-xs sm:text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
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

                        <div className="space-y-1 pt-1.5 border-t border-white/[0.06] text-[10px]">
                          {comparisonScopes.map((sc) => {
                            const qty = getProductStockInScope(product, sc);
                            const isLow = qty <= product.lowStockThreshold;
                            return (
                              <div
                                key={sc.key}
                                className="flex items-center justify-between gap-1"
                              >
                                <span className="text-[#86868B] truncate">
                                  {isMultiStore ? sc.label : 'Stock'}
                                </span>
                                <span
                                  className={`font-mono font-semibold tabular-nums shrink-0 ${
                                    qty <= 0
                                      ? 'text-[#FF453A]'
                                      : isLow
                                      ? 'text-[#FF9F0A]'
                                      : 'text-[#F5F5F7]'
                                  }`}
                                >
                                  {qty}
                                </span>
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
                            }}
                            className="font-medium text-[#A1A1A6] hover:text-white"
                          >
                            Price
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setRestockTarget({
                                product,
                                scopeKey: `${activeStoreId}:${managerBranch.id}`,
                              })
                            }
                            className="font-semibold text-[#0A84FF] hover:text-[#409CFF]"
                          >
                            + Restock
                          </button>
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
                      {isMultiStore ? (
                        comparisonScopes.map((sc) => (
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
                          colSpan={6 + comparisonScopes.length}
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
                            {comparisonScopes.map((sc) => {
                              const qty = getProductStockInScope(product, sc);
                              const isLow = qty <= product.lowStockThreshold;
                              return (
                                <td
                                  key={sc.key}
                                  className={`py-3.5 px-3 text-right font-mono font-medium tabular-nums ${
                                    qty <= 0
                                      ? 'text-[#FF453A]'
                                      : isLow
                                      ? 'text-[#FF9F0A]'
                                      : 'text-[#F5F5F7]'
                                  }`}
                                >
                                  {qty}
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
                                  }}
                                  className="text-xs font-medium text-[#A1A1A6] hover:text-white"
                                >
                                  Edit Price
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRestockTarget({
                                      product,
                                      scopeKey: `${activeStoreId}:${managerBranch.id}`,
                                    })
                                  }
                                  className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                                >
                                  + Restock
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
        )}

        {/* TAB 3: TEAM */}
        {activeTab === 'team' && (
          <section className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-3xl font-display font-semibold tracking-[-0.025em] text-white">
                  Team
                </h1>
                {isPrimaryMultiStore && (
                  <p className="text-xs text-[#86868B] mt-1">
                    Assign an assistant manager to control each store while you oversee all {managerOwnedStores.length} stores
                  </p>
                )}
              </div>

              {isPrimaryMultiStore && (
                <button
                  type="button"
                  onClick={openAssistantManagerModal}
                  className="rounded-xl bg-white/[0.08] border border-white/[0.12] px-4 py-2 text-xs font-semibold text-white hover:bg-white/[0.14] transition-colors whitespace-nowrap self-start sm:self-auto"
                >
                  {needsAssistantManagers
                    ? 'Choose Assistant Managers'
                    : 'Manage Assistant Managers'}
                </button>
              )}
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
                  onClick={openAssistantManagerModal}
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED] transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
                >
                  Assign Now
                </button>
              </div>
            )}

            {isPrimaryMultiStore && (
              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-display font-semibold text-white">
                      Assistant Managers by Store
                    </h2>
                    <p className="text-xs text-[#86868B] mt-0.5">
                      Each assistant manager signs in via Manager Sign In with their store name, contact, and 4-digit PIN
                    </p>
                  </div>
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {managerOwnedStores.map((st) => {
                    const asst = st.assistantManagers?.[0] ?? null;
                    const isPinShown = asst
                      ? Boolean(revealedAssistantPins[st.id])
                      : false;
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
                          <div className="flex flex-wrap items-center gap-5 text-xs">
                            <div>
                              <span className="text-white font-medium block">
                                {asst.fullName}
                              </span>
                              <span className="text-[#86868B]">{asst.contact}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedAssistantPins((prev) => ({
                                  ...prev,
                                  [st.id]: !prev[st.id],
                                }))
                              }
                              className="inline-flex items-center gap-1.5 font-mono text-xs text-[#A1A1A6] hover:text-white"
                            >
                              <span className="tabular-nums">
                                PIN: {isPinShown ? asst.pin : '••••'}
                              </span>
                              {isPinShown ? (
                                <EyeOff className="h-3.5 w-3.5 text-[#86868B]" />
                              ) : (
                                <Eye className="h-3.5 w-3.5 text-[#86868B]" />
                              )}
                            </button>
                            <span className="text-[#30D158] font-medium">
                              Controls 1 store
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-3">
                            <span className="text-xs font-medium text-[#FF9F0A]">
                              Not assigned yet
                            </span>
                            <button
                              type="button"
                              onClick={openAssistantManagerModal}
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

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Add Worker */}
              <div className="xl:col-span-4 rounded-2xl border border-white/[0.08] bg-[#141416] p-6">
                <h2 className="text-base font-display font-semibold text-white mb-4">
                  Add Worker
                </h2>

                <form onSubmit={handleAddWorkerSubmit} className="space-y-4">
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
                        Store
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

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="worker-role"
                        className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                      >
                        Role
                      </label>
                      <select
                        id="worker-role"
                        value={workerRole}
                        onChange={(e) => setWorkerRole(e.target.value as WorkerRole)}
                        className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                      >
                        <option value="Cashier">Cashier</option>
                        <option value="Supervisor">Supervisor</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="worker-pin"
                        className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                      >
                        4-Digit PIN
                      </label>
                      <input
                        id="worker-pin"
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        value={workerPin}
                        onChange={(e) =>
                          setWorkerPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                        }
                        placeholder="4567"
                        className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3 py-2.5 text-sm font-mono text-white tabular-nums placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                      />
                    </div>
                  </div>

                  {workerFormError && (
                    <p className="text-xs font-medium text-[#FF453A]">{workerFormError}</p>
                  )}

                  <button
                    type="submit"
                    className="w-full rounded-xl bg-[#0A84FF] py-2.5 px-4 text-sm font-semibold text-white hover:bg-[#0077ED] transition-colors"
                  >
                    Add Worker
                  </button>
                </form>
              </div>

              {/* Workers List — Compact 2-col Cards on Phone, Table on Tablet/Desktop */}
              <div className="xl:col-span-8">
                <div className="md:hidden">
                  {scopedWorkers.length === 0 ? (
                    <div className="rounded-2xl border border-white/[0.08] bg-[#141416] py-10 px-4 text-center text-xs text-[#86868B]">
                      No workers added yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5">
                      {scopedWorkers.map(({ worker: w, storeId, storeLabel }) => {
                        const isRevealed = Boolean(revealedPins[w.id]);
                        const isActive = w.status === 'Active';
                        const storeObj = managerOwnedStores.find(
                          (s) => s.id === storeId
                        );
                        const storeAssistant =
                          storeObj?.assistantManagers?.[0] ??
                          (storeId === activeStoreId
                            ? assistantManagers[0]
                            : undefined);
                        const isAssignedAssistant = Boolean(
                          storeAssistant &&
                            (storeAssistant.workerId === w.id ||
                              (storeAssistant.branchId === w.branchId &&
                                storeAssistant.pin === w.pin &&
                                storeAssistant.fullName
                                  .trim()
                                  .toLowerCase() ===
                                  w.fullName.trim().toLowerCase()))
                        );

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
                                {w.role}
                                {isAssignedAssistant ? ' · Asst Mgr' : ''}
                              </p>
                              {isMultiStore && (
                                <p className="text-[10px] text-[#A1A1A6] truncate">
                                  {storeLabel}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center justify-between gap-1 text-[10px]">
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedPins((prev) => ({
                                    ...prev,
                                    [w.id]: !prev[w.id],
                                  }))
                                }
                                className="inline-flex items-center gap-1 font-mono text-[#A1A1A6] hover:text-white"
                              >
                                <span className="tabular-nums">
                                  PIN: {isRevealed ? w.pin : '••••'}
                                </span>
                                {isRevealed ? (
                                  <EyeOff className="h-3 w-3" />
                                ) : (
                                  <Eye className="h-3 w-3" />
                                )}
                              </button>
                              <span
                                className={`font-medium ${
                                  isActive ? 'text-[#30D158]' : 'text-[#FF453A]'
                                }`}
                              >
                                {w.status}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1.5 border-t border-white/[0.06] text-[10px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setResetPinWorker({ worker: w, storeId });
                                  setNewWorkerPin('');
                                  setResetPinError('');
                                }}
                                className="font-medium text-[#A1A1A6] hover:text-white"
                              >
                                PIN
                              </button>
                              {!assistantManager && !isAssignedAssistant && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const slug = w.fullName
                                      .trim()
                                      .toLowerCase()
                                      .replace(/\s+/g, '.');
                                    onAssignAssistantManagers([
                                      {
                                        storeId,
                                        branchId: w.branchId,
                                        workerId: w.id,
                                        fullName: w.fullName,
                                        contact: `${slug}@store.com`,
                                        pin: w.pin,
                                      },
                                    ]);
                                  }}
                                  className="font-medium text-[#0A84FF]"
                                >
                                  Make Asst
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateWorker(
                                    w.id,
                                    { status: isActive ? 'Suspended' : 'Active' },
                                    storeId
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

                <div className="hidden md:block rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                          <th className="py-3.5 px-6">Worker</th>
                          {isMultiStore && <th className="py-3.5 px-3">Store</th>}
                          <th className="py-3.5 px-3">PIN</th>
                          <th className="py-3.5 px-3">Status</th>
                          <th className="py-3.5 px-6 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06] text-sm">
                        {scopedWorkers.length === 0 ? (
                          <tr>
                            <td
                              colSpan={isMultiStore ? 5 : 4}
                              className="py-12 text-center text-[#86868B]"
                            >
                              No workers added yet.
                            </td>
                          </tr>
                        ) : (
                          scopedWorkers.map(({ worker: w, storeId, storeLabel }) => {
                            const isRevealed = Boolean(revealedPins[w.id]);
                            const isActive = w.status === 'Active';
                            const storeObj = managerOwnedStores.find(
                              (s) => s.id === storeId
                            );
                            const storeAssistant =
                              storeObj?.assistantManagers?.[0] ??
                              (storeId === activeStoreId
                                ? assistantManagers[0]
                                : undefined);
                            const isAssignedAssistant = Boolean(
                              storeAssistant &&
                                (storeAssistant.workerId === w.id ||
                                  (storeAssistant.branchId === w.branchId &&
                                    storeAssistant.pin === w.pin &&
                                    storeAssistant.fullName
                                      .trim()
                                      .toLowerCase() ===
                                      w.fullName.trim().toLowerCase()))
                            );

                            return (
                              <tr key={w.id} className="hover:bg-white/[0.02]">
                                <td className="py-3.5 px-6">
                                  <div className="font-medium text-white">{w.fullName}</div>
                                  <div className="text-xs text-[#86868B] flex items-center gap-1.5">
                                    <span>{w.role}</span>
                                    {isAssignedAssistant && (
                                      <span className="text-[#0A84FF] font-medium">
                                        · Assistant Manager
                                      </span>
                                    )}
                                  </div>
                                </td>
                                {isMultiStore && (
                                  <td className="py-3.5 px-3 text-xs text-[#A1A1A6]">
                                    {storeLabel}
                                  </td>
                                )}
                                <td className="py-3.5 px-3">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRevealedPins((prev) => ({
                                        ...prev,
                                        [w.id]: !prev[w.id],
                                      }))
                                    }
                                    className="inline-flex items-center gap-1.5 font-mono text-xs text-[#A1A1A6] hover:text-white"
                                  >
                                    <span className="tabular-nums">
                                      {isRevealed ? w.pin : '••••'}
                                    </span>
                                    {isRevealed ? (
                                      <EyeOff className="h-3.5 w-3.5 text-[#86868B]" />
                                    ) : (
                                      <Eye className="h-3.5 w-3.5 text-[#86868B]" />
                                    )}
                                  </button>
                                </td>
                                <td className="py-3.5 px-3">
                                  <span
                                    className={`text-xs font-medium ${
                                      isActive ? 'text-[#30D158]' : 'text-[#FF453A]'
                                    }`}
                                  >
                                    {w.status}
                                  </span>
                                </td>
                                <td className="py-3.5 px-6 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-4">
                                    {!assistantManager && !isAssignedAssistant && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const slug = w.fullName
                                            .trim()
                                            .toLowerCase()
                                            .replace(/\s+/g, '.');
                                          onAssignAssistantManagers([
                                            {
                                              storeId,
                                              branchId: w.branchId,
                                              workerId: w.id,
                                              fullName: w.fullName,
                                              contact: `${slug}@store.com`,
                                              pin: w.pin,
                                            },
                                          ]);
                                        }}
                                        className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                                      >
                                        Make Assistant
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setResetPinWorker({ worker: w, storeId });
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
                                          storeId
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
              </div>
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
                {uniqueWorkerNamesInSales.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            {/* Compact 2-Column Receipt Cards on Phones */}
            <div className="md:hidden">
              {filteredSales.length === 0 ? (
                <div className="rounded-2xl border border-white/[0.08] bg-[#141416] py-10 px-4 text-center text-xs text-[#86868B]">
                  No receipts match the selected filters
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  {filteredSales.map(({ sale, storeLabel }) => {
                    const totalQty = sale.items.reduce(
                      (sum, i) => sum + i.quantity,
                      0
                    );
                    return (
                      <button
                        key={sale.id}
                        type="button"
                        onClick={() => setSelectedReceipt(sale)}
                        className="text-left rounded-xl border border-white/[0.08] bg-[#141416] p-3 hover:bg-[#1C1C1E] transition-colors flex flex-col justify-between gap-2"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[11px] font-medium text-[#0A84FF] tabular-nums truncate">
                            {sale.receiptNumber}
                          </span>
                          <span className="text-[10px] text-[#86868B] tabular-nums shrink-0">
                            {formatTime(sale.createdAt)}
                          </span>
                        </div>

                        <p className="font-mono text-sm font-semibold text-white tabular-nums truncate">
                          {formatCurrency(sale.totalAmount, storeConfig.currency)}
                        </p>

                        <p className="text-[11px] text-[#A1A1A6] truncate">
                          {totalQty} {totalQty === 1 ? 'item' : 'items'} ·{' '}
                          {sale.items.map((i) => i.name).join(', ')}
                        </p>

                        <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-white/[0.06] text-[10px] text-[#86868B]">
                          <span className="truncate">
                            {sale.workerName}
                            {isMultiStore ? ` · ${storeLabel}` : ''}
                          </span>
                          <span className="shrink-0 text-[#F5F5F7]">
                            {sale.paymentMethod === 'Mobile Money' &&
                            sale.mobileMoneyProvider
                              ? sale.mobileMoneyProvider.replace(' Money', '')
                              : sale.paymentMethod}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Desktop & Tablet Sales Table */}
            <div className="hidden md:block rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                      <th className="py-3.5 px-6">Receipt</th>
                      <th className="py-3.5 px-3">Date & Time</th>
                      {isMultiStore && <th className="py-3.5 px-3">Store</th>}
                      <th className="py-3.5 px-3">Cashier</th>
                      <th className="py-3.5 px-3">Items</th>
                      <th className="py-3.5 px-3">Payment</th>
                      <th className="py-3.5 px-4 text-right">Total</th>
                      <th className="py-3.5 px-6 text-right">
                        <span className="sr-only">View</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {filteredSales.length === 0 ? (
                      <tr>
                        <td
                          colSpan={isMultiStore ? 8 : 7}
                          className="py-12 text-center text-[#86868B]"
                        >
                          No receipts match the selected filters
                        </td>
                      </tr>
                    ) : (
                      filteredSales.map(({ sale, storeLabel }) => {
                        const totalQty = sale.items.reduce(
                          (sum, i) => sum + i.quantity,
                          0
                        );
                        return (
                          <tr key={sale.id} className="hover:bg-white/[0.02]">
                            <td className="py-3.5 px-6 font-mono text-xs font-medium text-white">
                              {sale.receiptNumber}
                            </td>
                            <td className="py-3.5 px-3 text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                              {formatDateTime(sale.createdAt)}
                            </td>
                            {isMultiStore && (
                              <td className="py-3.5 px-3 text-[#F5F5F7] whitespace-nowrap">
                                {storeLabel}
                              </td>
                            )}
                            <td className="py-3.5 px-3 text-[#A1A1A6] whitespace-nowrap">
                              {sale.workerName}
                            </td>
                            <td className="py-3.5 px-3 text-xs text-[#86868B] max-w-[200px] truncate">
                              {totalQty} items ({sale.items.map((i) => i.name).join(', ')})
                            </td>
                            <td className="py-3.5 px-3 text-xs text-[#A1A1A6] whitespace-nowrap">
                              {sale.paymentMethod === 'Mobile Money' &&
                              sale.mobileMoneyProvider
                                ? `Mobile Money (${sale.mobileMoneyProvider})`
                                : sale.paymentMethod}
                            </td>
                            <td className="py-3.5 px-4 text-right font-mono font-medium text-white tabular-nums whitespace-nowrap">
                              {formatCurrency(sale.totalAmount, storeConfig.currency)}
                            </td>
                            <td className="py-3.5 px-6 text-right">
                              <button
                                type="button"
                                onClick={() => setSelectedReceipt(sale)}
                                className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] whitespace-nowrap"
                              >
                                View
                              </button>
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

        {/* TAB 5: M&A — MANAGEMENT & ANALYSIS */}
        {activeTab === 'ma' && (
          <ManagementAnalysisTab
            stores={managerOwnedStores}
            defaultCurrency={storeConfig.currency}
          />
        )}

        {/* Quiet Footer */}
        <footer className="pt-6 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-4 text-xs text-[#6E6E73]">
          <span>Point of Sale</span>
          <div className="flex items-center gap-5">
            {confirmResetDemo ? (
              <div className="flex items-center gap-3">
                <span className="text-[#A1A1A6]">Restore sample data?</span>
                <button
                  type="button"
                  onClick={() => {
                    onResetDemoData();
                    setConfirmResetDemo(false);
                  }}
                  className="text-[#FF453A] hover:underline font-medium"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetDemo(false)}
                  className="text-[#86868B] hover:text-white"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetDemo(true)}
                className="hover:text-[#A1A1A6] transition-colors"
              >
                Reset sample data
              </button>
            )}
          </div>
        </footer>
      </main>

      {/* Add Product Modal */}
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

            <form onSubmit={handleAddProductSubmit} className="p-5 sm:p-6 space-y-4 overflow-y-auto">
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

              <div
                className={`grid ${
                  isMultiStore ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                } gap-3`}
              >
                {comparisonScopes.map((sc) => (
                  <div key={sc.key}>
                    <label
                      htmlFor={`stock-${sc.key}`}
                      className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                    >
                      {isMultiStore ? `${sc.label} Stock` : 'Initial Stock'}
                    </label>
                    <input
                      id={`stock-${sc.key}`}
                      type="number"
                      min={0}
                      value={newProdStockByScope[sc.key] ?? '20'}
                      onChange={(e) =>
                        setNewProdStockByScope((prev) => ({
                          ...prev,
                          [sc.key]: e.target.value,
                        }))
                      }
                      className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                    />
                  </div>
                ))}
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

              <div className="flex items-center justify-end gap-2.5 pt-2">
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
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED]"
                >
                  Save Product
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Restock Modal */}
      {restockTarget && (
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
                <p className="text-xs text-[#86868B] mt-0.5">{restockTarget.product.name}</p>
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
              {isMultiStore && (
                <div>
                  <label
                    htmlFor="restock-store"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Store
                  </label>
                  <select
                    id="restock-store"
                    value={restockTarget.scopeKey}
                    onChange={(e) =>
                      setRestockTarget((prev) =>
                        prev ? { ...prev, scopeKey: e.target.value } : null
                      )
                    }
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                  >
                    {comparisonScopes.map((sc) => (
                      <option key={sc.key} value={sc.key}>
                        {sc.label} (Current:{' '}
                        {getProductStockInScope(restockTarget.product, sc)})
                      </option>
                    ))}
                  </select>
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
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  value={newWorkerPin}
                  onChange={(e) =>
                    setNewWorkerPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                  }
                  placeholder="1234"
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

      {/* Choose Assistant Managers Popup Modal (when manager has >1 store) */}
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
                  You have more than one store
                </h2>
                <p className="text-xs text-[#86868B] mt-1">
                  Choose an assistant manager for each store for easy managing.
                  Each assistant manager controls only their store while you
                  oversee and compare all stores.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDismissedAssistantPrompt(true);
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
                {managerOwnedStores.map((st) => {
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
                              const slug = selected.fullName
                                .toLowerCase()
                                .replace(/\s+/g, '.');
                              updateDraft({
                                mode: 'existing_worker',
                                workerId: selected.id,
                                fullName: selected.fullName,
                                contact: draft.contact || `${slug}@store.com`,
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
                                const slug = w.fullName
                                  .toLowerCase()
                                  .replace(/\s+/g, '.');
                                updateDraft({
                                  workerId: w.id,
                                  fullName: w.fullName,
                                  contact: `${slug}@store.com`,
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
                              Email or Phone
                            </label>
                            <input
                              type="text"
                              value={draft.contact}
                              onChange={(e) =>
                                updateDraft({ contact: e.target.value })
                              }
                              placeholder="assistant@store.com"
                              className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-[#A1A1A6] mb-1">
                              4-Digit PIN
                            </label>
                            <input
                              type="text"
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
                              placeholder="1234"
                              className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3 py-2 text-xs font-mono text-white tabular-nums placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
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
                              placeholder="peter@store.com"
                              className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-[#A1A1A6] mb-1">
                              4-Digit PIN
                            </label>
                            <input
                              type="text"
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
                              placeholder="4321"
                              className="w-full rounded-xl bg-black/60 border border-white/[0.1] px-3 py-2 text-xs font-mono text-white tabular-nums placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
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

      <ReceiptModal
        sale={selectedReceipt}
        branch={
          managerOwnedStores
            .flatMap((s) => s.branches)
            .find((b) => b.id === selectedReceipt?.branchId) ?? managerBranch
        }
        currency={storeConfig.currency}
        primaryButtonLabel="Close"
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
