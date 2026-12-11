/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { AssistantManagerDashboard } from './components/AssistantManagerDashboard';
import { CashierRegister } from './components/CashierRegister';
import { CloudManagerPortal } from './components/CloudManagerPortal';
import { LoginScreen } from './components/LoginScreen';
import { ManagerDashboard } from './components/ManagerDashboard';
import { useAuth } from './contexts/AuthContext';
import {
  ManagerSetupScreen,
  ManagerSignupPayload,
} from './components/ManagerSetupScreen';
import {
  applySaleToStoreWorkspace,
  applyVoidOrRefundToStoreWorkspace,
  areSameStaffMember,
  buildNewStoreWorkspace,
  computeDenominationsTotal,
  computeShiftLiveSummary,
  createActivityEntry,
  createDemoStore,
  createUniqueId,
  extractReceiptSequence,
  resolveLinkedWorker,
  sortSalesNewestFirst,
  validateUniqueBarcode,
} from './utils/posStoreHelpers';
import {
  createSeedActivityLog,
  createSeedApprovals,
  createSeedCreditEntries,
  createSeedCreditRepayments,
  createSeedCustomers,
  createSeedHandoverNotes,
  createSeedItemRequests,
  createSeedRestockRequests,
  createSeedShifts,
  createSeedStockCounts,
} from './data/seedData';
import {
  AppFont,
  AppScreen,
  AppTheme,
  ApprovalRequest,
  AssistantManager,
  CartItem,
  CashDenominations,
  CreditRepayment,
  Customer,
  ExpenseRecord,
  HandoverNote,
  HeldCart,
  ItemRequest,
  PaymentMethod,
  Product,
  RefundLineItem,
  RestockRequest,
  SalePaymentSplit,
  SaleRecord,
  Shift,
  StockCount,
  StockCountLine,
  StoreWorkspace,
  Worker,
  WorkerRole,
} from './types/pos';

const STORAGE_KEY = 'pos_multi_store_state_v3';
const PREFERENCES_KEY = 'pos_app_preferences_v1';

interface AppPreferences {
  theme: AppTheme;
  font: AppFont;
}

function loadPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(PREFERENCES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppPreferences>;
      const theme: AppTheme =
        parsed.theme === 'light' || parsed.theme === 'midnight' || parsed.theme === 'dark'
          ? parsed.theme
          : 'dark';
      const font: AppFont =
        parsed.font === 'inter' ||
        parsed.font === 'poppins' ||
        parsed.font === 'mono' ||
        parsed.font === 'dm-sans'
          ? parsed.font
          : 'dm-sans';
      return { theme, font };
    }
  } catch {
    // Ignore preference storage errors
  }
  return { theme: 'dark', font: 'dm-sans' };
}

interface PersistedState {
  authoritative?: false;
  stores: StoreWorkspace[];
  lastRegisteredStoreId: string | null;
}

function markMatchingItemRequestsStocked(
  requests: ItemRequest[],
  itemNames: string[],
  branchId?: string
): ItemRequest[] {
  const normalizedTargets = itemNames
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  if (normalizedTargets.length === 0 || requests.length === 0) return requests;
  const nowIso = new Date().toISOString();
  return requests.map((ir) => {
    if (ir.status === 'Stocked') return ir;
    if (branchId && ir.branchId && ir.branchId !== branchId) return ir;
    const reqName = ir.itemName.trim().toLowerCase();
    const matched = normalizedTargets.some(
      (t) => reqName === t || reqName.includes(t) || t.includes(reqName)
    );
    return matched ? { ...ir, status: 'Stocked', updatedAt: nowIso } : ir;
  });
}

function normalizeLoadedStore(store: StoreWorkspace): StoreWorkspace {
  if (
    store.id === 'store-demo' &&
    store.branches.length > 1 &&
    store.branches.some((b) => b.id === 'branch-kisementi')
  ) {
    return createDemoStore();
  }
  const sortedSales = sortSalesNewestFirst(store.sales ?? []);
  const maxSeq = sortedSales.reduce(
    (max, sale) => Math.max(max, extractReceiptSequence(sale.receiptNumber)),
    0
  );
  const normalizedCounter = Math.max(
    1001,
    store.receiptCounter || 1001,
    maxSeq + 1
  );
  const isLegacyDemo = store.id === 'store-demo';
  return {
    ...store,
    workers: (store.workers ?? []).map((w) => ({
      ...w,
      role: (w.role as string) === 'Supervisor' ? 'Cashier' : w.role,
    })),
    sales: sortedSales,
    expenses: store.expenses ?? [],
    heldCarts: store.heldCarts ?? [],
    receiptCounter: normalizedCounter,
    shifts: store.shifts ?? (isLegacyDemo ? createSeedShifts() : []),
    approvals: store.approvals ?? (isLegacyDemo ? createSeedApprovals() : []),
    customers: store.customers ?? (isLegacyDemo ? createSeedCustomers() : []),
    creditEntries: store.creditEntries ?? (isLegacyDemo ? createSeedCreditEntries() : []),
    creditRepayments: store.creditRepayments ?? (isLegacyDemo ? createSeedCreditRepayments() : []),
    restockRequests: store.restockRequests ?? (isLegacyDemo ? createSeedRestockRequests() : []),
    itemRequests: store.itemRequests ?? (isLegacyDemo ? createSeedItemRequests() : []),
    stockCounts: store.stockCounts ?? (isLegacyDemo ? createSeedStockCounts() : []),
    handoverNotes: store.handoverNotes ?? (isLegacyDemo ? createSeedHandoverNotes() : []),
    activityLog: store.activityLog ?? (isLegacyDemo ? createSeedActivityLog() : []),
    offlineQueue: store.offlineQueue ?? [],
  };
}

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (Array.isArray(parsed.stores) && parsed.stores.length > 0) {
        const validStores = parsed.stores.filter(
          (item): item is StoreWorkspace =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            Boolean(item.storeConfig) &&
            typeof item.storeConfig.storeName === 'string' &&
            Boolean(item.manager) &&
            typeof item.manager.contact === 'string' &&
            Array.isArray(item.branches) &&
            item.branches.length > 0
        );
        if (validStores.length > 0) {
          const normalizedStores = validStores.map(normalizeLoadedStore);
          return {
            stores: normalizedStores,
            lastRegisteredStoreId: parsed.lastRegisteredStoreId ?? normalizedStores[0].id,
          };
        }
      }
    }
  } catch {
    // Fall back to default state with demo store available
  }

  const demo = createDemoStore();
  return {
    stores: [demo],
    lastRegisteredStoreId: null,
  };
}

export default function App() {
  const auth = useAuth();
  const [localPreviewOptIn, setLocalPreviewOptIn] = useState(false);
  const previousCloudUserIdRef = useRef<string | null>(null);

  const cloudUserId = auth.user?.id ?? null;
  useEffect(() => {
    if (cloudUserId && previousCloudUserIdRef.current !== cloudUserId) {
      setLocalPreviewOptIn(false);
    }
    previousCloudUserIdRef.current = cloudUserId;
  }, [cloudUserId]);

  const isCloudAuthoritativeView = auth.isConfigured && !localPreviewOptIn;

  useEffect(() => {
    document.documentElement.dataset.workspaceAuthority = isCloudAuthoritativeView
      ? 'cloud-authoritative'
      : 'local-non-authoritative';
  }, [isCloudAuthoritativeView]);

  if (isCloudAuthoritativeView) {
    return (
      <CloudManagerPortal onOpenLocalPreview={() => setLocalPreviewOptIn(true)} />
    );
  }

  return (
    <LocalPosApp
      showCloudReturnBar={auth.isConfigured && localPreviewOptIn}
      onReturnToCloud={() => setLocalPreviewOptIn(false)}
    />
  );
}

function LocalPosApp({
  showCloudReturnBar,
  onReturnToCloud,
}: {
  showCloudReturnBar: boolean;
  onReturnToCloud: () => void;
}) {
  const auth = useAuth();
  const [persisted, setPersisted] = useState<PersistedState>(() => loadInitialState());
  const [preferences, setPreferences] = useState<AppPreferences>(() =>
    loadPreferences()
  );
  const [screen, setScreen] = useState<AppScreen>(() =>
    persisted.lastRegisteredStoreId ? 'lock' : 'signup'
  );
  const [loginRoleTab, setLoginRoleTab] = useState<'worker' | 'manager'>('worker');
  const [activeStoreId, setActiveStoreId] = useState<string | null>(null);
  const [activeBranchId, setActiveBranchId] = useState<string | null>(null);
  const [activeWorkerId, setActiveWorkerId] = useState<string | null>(null);
  const [activeAssistant, setActiveAssistant] = useState<AssistantManager | null>(null);
  const [assistantPage, setAssistantPage] = useState<'checkout' | 'dashboard'>('checkout');
  const [managerOnTill, setManagerOnTill] = useState(false);
  const [registeringUnderManager, setRegisteringUnderManager] = useState(false);
  const [signupGoogleEmail, setSignupGoogleEmail] = useState<string | undefined>(
    undefined
  );

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...persisted, authoritative: false })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [persisted]);

  useEffect(() => {
    const syncOfflineSales = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      setPersisted((prev) => {
        const hasAnyQueued = prev.stores.some(
          (s) => (s.offlineQueue?.length ?? 0) > 0 || s.sales.some((sa) => sa.offlineQueued)
        );
        if (!hasAnyQueued) return prev;
        return {
          ...prev,
          stores: prev.stores.map((s) => ({
            ...s,
            sales: s.sales.map((sa) =>
              sa.offlineQueued ? { ...sa, offlineQueued: false } : sa
            ),
            offlineQueue: [],
          })),
        };
      });
    };
    window.addEventListener('online', syncOfflineSales);
    syncOfflineSales();
    return () => window.removeEventListener('online', syncOfflineSales);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
    } catch {
      // Ignore storage quota errors
    }

    const root = document.documentElement;
    root.dataset.theme = preferences.theme;
    root.dataset.font = preferences.font;
    root.classList.toggle('dark', preferences.theme !== 'light');

    const fontStacks: Record<AppFont, { sans: string; display: string }> = {
      'dm-sans': {
        sans: "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
        display: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
      },
      inter: {
        sans: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
        display: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      },
      poppins: {
        sans: "'Poppins', -apple-system, BlinkMacSystemFont, sans-serif",
        display: "'Poppins', -apple-system, BlinkMacSystemFont, sans-serif",
      },
      mono: {
        sans: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
        display: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
      },
    };
    const activeFonts = fontStacks[preferences.font];
    root.style.setProperty('--font-sans', activeFonts.sans);
    root.style.setProperty('--font-display', activeFonts.display);
  }, [preferences]);

  const activeStore =
    persisted.stores.find((s) => s.id === activeStoreId) ?? persisted.stores[0];

  const activeBranch =
    activeStore.branches.find((b) => b.id === activeBranchId) ??
    activeStore.branches[0];

  const activeWorker =
    activeStore.workers.find((w) => w.id === activeWorkerId) ?? null;

  const managerOwnedStores = useMemo(() => {
    const mgrContact = activeStore.manager.contact.trim().toLowerCase();
    return persisted.stores.filter(
      (s) => s.manager.contact.trim().toLowerCase() === mgrContact
    );
  }, [persisted.stores, activeStore.manager.contact]);

  const updateActiveStore = (updater: (store: StoreWorkspace) => StoreWorkspace) => {
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((s) =>
        s.id === activeStore.id ? updater(s) : s
      ),
    }));
  };

  const handleCompleteSignup = (payload: ManagerSignupPayload) => {
    const storeId = createUniqueId('store');
    const newStore = buildNewStoreWorkspace(payload, storeId);
    const branch1Id = newStore.branches[0]?.id ?? `${storeId}-branch-1`;

    setPersisted((prev) => {
      const updatedExisting = prev.stores.map((st) => {
        const assignment = payload.assistantAssignments?.find(
          (a) => a.storeId === st.id
        );
        if (!assignment) return st;
        const asstRecord: AssistantManager = {
          id: createUniqueId(`${st.id}-asst`),
          ...(assignment.workerId ? { workerId: assignment.workerId } : {}),
          fullName: assignment.fullName,
          contact: assignment.contact,
          pin: assignment.pin,
          branchId: assignment.branchId || st.branches[0]?.id || '',
        };
        return {
          ...st,
          assistantManagers: [asstRecord],
        };
      });

      return {
        stores: [...updatedExisting, newStore],
        lastRegisteredStoreId: storeId,
      };
    });

    if (registeringUnderManager) {
      setRegisteringUnderManager(false);
    }
    setSignupGoogleEmail(undefined);
    setActiveStoreId(storeId);
    setActiveBranchId(branch1Id);
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setScreen('manager');
  };

  const handleGoToSignIn = () => {
    setRegisteringUnderManager(false);
    setSignupGoogleEmail(undefined);
    setLoginRoleTab('worker');
    setScreen('lock');
  };

  const handleUnlockWorker = (storeId: string, worker: Worker, branchId: string) => {
    const matchedStore = persisted.stores.find((s) => s.id === storeId);
    const matchedAssistant =
      matchedStore?.assistantManagers?.find((am) =>
        areSameStaffMember(worker, { ...am, branchId: am.branchId || branchId })
      ) ?? null;

    const canonicalWorker =
      matchedStore?.workers.find((w) => w.id === worker.id) ??
      (matchedAssistant && matchedStore
        ? resolveLinkedWorker(matchedAssistant, matchedStore.workers, branchId)
        : null);

    setActiveStoreId(storeId);
    setActiveBranchId(branchId);
    setActiveWorkerId(canonicalWorker?.id ?? worker.id);
    if (matchedAssistant) {
      setActiveAssistant(matchedAssistant);
      setAssistantPage('checkout');
      setScreen('assistant');
    } else {
      setActiveAssistant(null);
      setScreen('worker');
    }
  };

  const handleUnlockManager = (
    storeId: string,
    branchId: string,
    assistantManager?: AssistantManager | null
  ) => {
    setActiveStoreId(storeId);
    setActiveBranchId(branchId);
    if (assistantManager) {
      const matchedStore = persisted.stores.find((s) => s.id === storeId);
      const linkedWorker = matchedStore
        ? resolveLinkedWorker(assistantManager, matchedStore.workers, branchId)
        : null;
      setActiveWorkerId(linkedWorker?.id ?? null);
      setActiveAssistant(assistantManager);
      setAssistantPage('dashboard');
      setScreen('assistant');
    } else {
      setActiveWorkerId(null);
      setActiveAssistant(null);
      setScreen('manager');
    }
  };

  const handleSignOut = () => {
    setRegisteringUnderManager(false);
    setManagerOnTill(false);
    setActiveStoreId(null);
    setActiveBranchId(null);
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setAssistantPage('checkout');
    setLoginRoleTab('worker');
    setScreen('lock');
    if (auth.session) {
      void auth.signOut().catch(() => {
        // Error state is captured inside AuthContext when returning to cloud portal.
      });
    }
  };

  const handleHoldCart = (items: CartItem[], note: string) => {
    const cashier =
      activeWorker ??
      (activeAssistant
        ? resolveLinkedWorker(activeAssistant, activeStore.workers, activeBranch.id) ?? {
            id: activeAssistant.id,
            fullName: activeAssistant.fullName,
          }
        : null);
    if (!cashier || items.length === 0) return;
    const newHeld: HeldCart = {
      id: createUniqueId('held'),
      branchId: activeBranch.id,
      cashierName: cashier.fullName,
      note,
      items: items.map((i) => ({ ...i })),
      heldAt: new Date().toISOString(),
    };
    updateActiveStore((store) => ({
      ...store,
      heldCarts: [newHeld, ...store.heldCarts],
    }));
  };

  const handleDiscardHeldCart = (heldCartId: string) => {
    updateActiveStore((store) => ({
      ...store,
      heldCarts: store.heldCarts.filter((h) => h.id !== heldCartId),
    }));
  };

  const handleCompleteSale = ({
    items,
    paymentMethod,
    mobileMoneyProvider,
    splitPayments,
    amountTendered,
    customer,
    shiftId,
  }: {
    items: CartItem[];
    paymentMethod: PaymentMethod;
    mobileMoneyProvider?: string;
    splitPayments?: SalePaymentSplit[];
    amountTendered: number;
    changeDue: number;
    customer?: { id: string; name: string } | null;
    shiftId?: string;
  }): SaleRecord => {
    const linkedAssistantWorker = activeAssistant
      ? resolveLinkedWorker(activeAssistant, activeStore.workers, activeBranch.id)
      : null;

    const worker =
      activeWorker ??
      linkedAssistantWorker ??
      (activeAssistant
        ? {
            id: activeAssistant.workerId ?? activeAssistant.id,
            fullName: activeAssistant.fullName,
            role: 'Assistant Manager' as WorkerRole,
          }
        : null) ??
      (managerOnTill
        ? {
            id: activeStore.manager.id,
            fullName: activeStore.manager.fullName,
            role: 'Manager' as WorkerRole,
          }
        : null) ??
      activeStore.workers[0] ?? {
        id: activeStore.manager.id,
        fullName: activeStore.manager.fullName,
        role: 'Manager' as WorkerRole,
      };

    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;

    const saleInput = {
      branch: activeBranch,
      worker,
      items,
      paymentMethod,
      mobileMoneyProvider,
      splitPayments,
      amountTendered,
      customer,
      shiftId,
      offlineQueued: isOffline,
    };

    // Validate and compute immediate receipt preview synchronously
    const { sale } = applySaleToStoreWorkspace(activeStore, saleInput);

    updateActiveStore(
      (store) =>
        applySaleToStoreWorkspace(store, {
          ...saleInput,
          createdAt: sale.createdAt,
        }).updatedStore
    );

    return sale;
  };

  // Manager handlers
  const handleAddWorker = (
    workerData: Omit<Worker, 'id'>,
    targetStoreId?: string
  ) => {
    const storeIdToUpdate = targetStoreId || activeStore.id;
    const normalizedName = workerData.fullName.trim().toLowerCase();
    const newWorker: Worker = {
      ...workerData,
      fullName: workerData.fullName.trim(),
      id: createUniqueId('wrk'),
    };
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((s) => {
        if (s.id !== storeIdToUpdate) return s;
        const duplicateInBranch = s.workers.some(
          (w) =>
            w.branchId === newWorker.branchId &&
            (w.pin === newWorker.pin ||
              w.fullName.trim().toLowerCase() === normalizedName)
        );
        if (duplicateInBranch) return s;
        return { ...s, workers: [...s.workers, newWorker] };
      }),
    }));
  };

  const handleUpdateWorker = (
    workerId: string,
    patch: Partial<Worker>,
    targetStoreId?: string
  ) => {
    const storeIdToUpdate = targetStoreId || activeStore.id;
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((s) => {
        if (s.id !== storeIdToUpdate) return s;
        const updatedWorkers = s.workers.map((w) =>
          w.id === workerId ? { ...w, ...patch } : w
        );
        const updatedAssistants = (s.assistantManagers ?? []).map((am) => {
          if (am.workerId !== workerId) return am;
          return {
            ...am,
            ...(patch.fullName !== undefined ? { fullName: patch.fullName } : {}),
            ...(patch.pin !== undefined ? { pin: patch.pin } : {}),
            ...(patch.branchId !== undefined ? { branchId: patch.branchId } : {}),
          };
        });
        return {
          ...s,
          workers: updatedWorkers,
          assistantManagers: updatedAssistants,
        };
      }),
    }));
  };

  const handleAddProduct = (
    productData: Omit<Product, 'id'>,
    initialStockByScope?: Record<string, number>
  ) => {
    const ownedIds = new Set(managerOwnedStores.map((s) => s.id));

    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((s) => {
        if (!initialStockByScope) {
          if (s.id !== activeStore.id) return s;
          const newProduct: Product = {
            ...productData,
            id: createUniqueId('prod'),
          };
          const stockedBranchIds = Object.entries(productData.stockByBranch ?? {})
            .filter(([, qty]) => qty > 0)
            .map(([bId]) => bId);
          return {
            ...s,
            products: [newProduct, ...s.products],
            itemRequests:
              stockedBranchIds.length > 0
                ? markMatchingItemRequestsStocked(
                    s.itemRequests ?? [],
                    [productData.name]
                  )
                : s.itemRequests,
          };
        }

        if (!ownedIds.has(s.id) && s.id !== activeStore.id) {
          return s;
        }

        const stockByBranch: Record<string, number> = {};
        let hasScopeForStore = false;
        let positiveStockBranchId: string | undefined;
        for (const branch of s.branches) {
          const scopeKey = `${s.id}:${branch.id}`;
          if (scopeKey in initialStockByScope) {
            stockByBranch[branch.id] = initialStockByScope[scopeKey];
            if (initialStockByScope[scopeKey] > 0) {
              positiveStockBranchId = branch.id;
            }
            hasScopeForStore = true;
          }
        }

        if (!hasScopeForStore) {
          return s;
        }

        const newProduct: Product = {
          ...productData,
          id: createUniqueId('prod'),
          stockByBranch:
            Object.keys(stockByBranch).length > 0
              ? stockByBranch
              : productData.stockByBranch,
        };

        return {
          ...s,
          products: [newProduct, ...s.products],
          itemRequests: positiveStockBranchId
            ? markMatchingItemRequestsStocked(
                s.itemRequests ?? [],
                [productData.name],
                positiveStockBranchId
              )
            : s.itemRequests,
        };
      }),
    }));
  };

  const handleUpdateProduct = (productId: string, patch: Partial<Product>) => {
    const ownedIds = new Set(managerOwnedStores.map((s) => s.id));
    let matchedNameLower = '';
    for (const st of managerOwnedStores) {
      const found = st.products.find((p) => p.id === productId);
      if (found) {
        matchedNameLower = found.name.trim().toLowerCase();
        break;
      }
    }

    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((s) => {
        if (!ownedIds.has(s.id) && s.id !== activeStore.id) return s;
        return {
          ...s,
          products: s.products.map((p) => {
            const isMatch =
              p.id === productId ||
              (matchedNameLower !== '' &&
                p.name.trim().toLowerCase() === matchedNameLower);
            return isMatch ? { ...p, ...patch } : p;
          }),
        };
      }),
    }));
  };

  const handleRestockProduct = (
    productName: string,
    productId: string,
    targetStoreId: string,
    branchId: string,
    quantityToAdd: number
  ) => {
    const normalizedName = productName.trim().toLowerCase();

    setPersisted((prev) => {
      let templateProduct: Product | null = null;
      for (const st of prev.stores) {
        const found =
          st.products.find((p) => p.id === productId) ??
          st.products.find(
            (p) => p.name.trim().toLowerCase() === normalizedName
          );
        if (found) {
          templateProduct = found;
          break;
        }
      }

      return {
        ...prev,
        stores: prev.stores.map((store) => {
          if (store.id !== targetStoreId) return store;

          const existingIdx = store.products.findIndex(
            (p) =>
              p.id === productId ||
              p.name.trim().toLowerCase() === normalizedName
          );

          if (existingIdx >= 0) {
            const brName =
              store.branches.find((b) => b.id === branchId)?.name ?? 'Store';
            const act = createActivityEntry({
              type: 'stock',
              branchId,
              branchName: brName,
              actorId: store.manager.id,
              actorName: store.manager.fullName,
              actorRole: 'Manager',
              summary: `Restocked +${quantityToAdd} ${productName}`,
            });
            return {
              ...store,
              products: store.products.map((p, idx) => {
                if (idx !== existingIdx) return p;
                const current = p.stockByBranch[branchId] ?? 0;
                return {
                  ...p,
                  stockByBranch: {
                    ...p.stockByBranch,
                    [branchId]: current + quantityToAdd,
                  },
                };
              }),
              itemRequests:
                quantityToAdd > 0
                  ? markMatchingItemRequestsStocked(
                      store.itemRequests ?? [],
                      [productName],
                      branchId
                    )
                  : store.itemRequests,
              activityLog: [act, ...(store.activityLog ?? [])].slice(0, 250),
            };
          }

          if (!templateProduct) return store;

          const clonedProduct: Product = {
            ...templateProduct,
            id: `prod-${Date.now()}-${store.id}`,
            stockByBranch: {
              [branchId]: quantityToAdd,
            },
          };

          const brName =
            store.branches.find((b) => b.id === branchId)?.name ?? 'Store';
          const act = createActivityEntry({
            type: 'stock',
            branchId,
            branchName: brName,
            actorId: store.manager.id,
            actorName: store.manager.fullName,
            actorRole: 'Manager',
            summary: `Restocked +${quantityToAdd} ${productName}`,
          });

          return {
            ...store,
            products: [clonedProduct, ...store.products],
            itemRequests:
              quantityToAdd > 0
                ? markMatchingItemRequestsStocked(
                    store.itemRequests ?? [],
                    [productName],
                    branchId
                  )
                : store.itemRequests,
            activityLog: [act, ...(store.activityLog ?? [])].slice(0, 250),
          };
        }),
      };
    });
  };

  const handleResetDemoData = () => {
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((s) => {
        if (s.id !== activeStore.id) return s;
        if (s.id === 'store-demo') {
          return createDemoStore();
        }
        return {
          ...s,
          sales: [],
          expenses: [],
          heldCarts: [],
          receiptCounter: 1001,
          shifts: [],
          approvals: [],
          customers: [],
          creditEntries: [],
          creditRepayments: [],
          restockRequests: [],
          itemRequests: [],
          stockCounts: [],
          handoverNotes: [],
          activityLog: [],
          offlineQueue: [],
        };
      }),
    }));
  };

  const handleAddExpense = (
    expenseData: Omit<ExpenseRecord, 'id' | 'createdAt'>,
    targetStoreId?: string
  ) => {
    const storeIdToUpdate = targetStoreId || activeStore.id;
    const newExpense: ExpenseRecord = {
      ...expenseData,
      id: createUniqueId('exp'),
      createdAt: new Date().toISOString(),
    };
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((s) =>
        s.id === storeIdToUpdate
          ? { ...s, expenses: [newExpense, ...(s.expenses ?? [])] }
          : s
      ),
    }));
  };

  const handleRegisterNewStoreFromDashboard = () => {
    setManagerOnTill(false);
    setRegisteringUnderManager(true);
    setSignupGoogleEmail(undefined);
    setScreen('signup');
  };

  const handleAssignAssistantManagers = (
    assignments: Array<{
      storeId: string;
      branchId: string;
      workerId?: string;
      fullName: string;
      contact: string;
      pin: string;
    }>
  ) => {
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((st) => {
        const match = assignments.find((a) => a.storeId === st.id);
        if (!match) return st;
        const linkedWorker =
          st.workers.find((w) => w.id === match.workerId) ??
          st.workers.find(
            (w) =>
              w.branchId === (match.branchId || st.branches[0]?.id || '') &&
              w.fullName.trim().toLowerCase() === match.fullName.trim().toLowerCase() &&
              w.pin === match.pin
          );
        const asstRecord: AssistantManager = {
          id: createUniqueId(`${st.id}-asst`),
          ...(linkedWorker
            ? { workerId: linkedWorker.id }
            : match.workerId
            ? { workerId: match.workerId }
            : {}),
          fullName: match.fullName,
          contact: match.contact,
          pin: match.pin,
          branchId: match.branchId || st.branches[0]?.id || '',
        };
        return {
          ...st,
          assistantManagers: [asstRecord],
        };
      }),
    }));
  };

  const handleUpdateStoreTarget = (storeId: string, dailyTarget: number) => {
    const cleanTarget = Math.max(0, Math.round(dailyTarget));
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((st) =>
        st.id === storeId
          ? {
              ...st,
              storeConfig: {
                ...st.storeConfig,
                dailyTarget: cleanTarget,
              },
            }
          : st
      ),
    }));
  };

  const handleUpdateStorePaymentMethods = (
    storeId: string,
    acceptedPaymentMethods: PaymentMethod[],
    acceptedMobileMoneyProviders?: ('MTN MoMo' | 'Airtel Money')[]
  ) => {
    const methods =
      acceptedPaymentMethods.length > 0 ? acceptedPaymentMethods : (['Cash'] as PaymentMethod[]);
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((st) =>
        st.id === storeId
          ? {
              ...st,
              storeConfig: {
                ...st.storeConfig,
                acceptedPaymentMethods: methods,
                ...(acceptedMobileMoneyProviders
                  ? { acceptedMobileMoneyProviders }
                  : {}),
              },
              branches: st.branches.map((br) => ({
                ...br,
                acceptedPaymentMethods: methods,
                ...(acceptedMobileMoneyProviders
                  ? { acceptedMobileMoneyProviders }
                  : {}),
              })),
            }
          : st
      ),
    }));
  };

  const handleUpdateStoreDetails = (
    storeId: string,
    patch: {
      storeName?: string;
      storePhone?: string;
      location?: string;
      receiptFooterMessage?: string;
      autoPrintReceipt?: boolean;
      showStoreContactOnReceipt?: boolean;
    }
  ) => {
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((st) => {
        if (st.id !== storeId) return st;
        const nextName =
          patch.storeName !== undefined && patch.storeName.trim()
            ? patch.storeName.trim()
            : st.storeConfig.storeName;
        const nextLocation =
          patch.location !== undefined && patch.location.trim()
            ? patch.location.trim()
            : st.storeConfig.location;
        const nextPhone =
          patch.storePhone !== undefined
            ? patch.storePhone.trim()
            : st.storeConfig.storePhone ?? st.branches[0]?.phone ?? '';

        return {
          ...st,
          storeConfig: {
            ...st.storeConfig,
            storeName: nextName,
            location: nextLocation,
            storePhone: nextPhone,
            ...(patch.receiptFooterMessage !== undefined
              ? { receiptFooterMessage: patch.receiptFooterMessage }
              : {}),
            ...(patch.autoPrintReceipt !== undefined
              ? { autoPrintReceipt: patch.autoPrintReceipt }
              : {}),
            ...(patch.showStoreContactOnReceipt !== undefined
              ? { showStoreContactOnReceipt: patch.showStoreContactOnReceipt }
              : {}),
          },
          branches: st.branches.map((br, idx) =>
            idx === 0
              ? {
                  ...br,
                  name: st.branches.length === 1 ? nextName : br.name,
                  address: nextLocation,
                  phone: nextPhone,
                }
              : br
          ),
        };
      }),
    }));
  };

  const handleUpdateStoreCheckoutRules = (
    storeId: string,
    patch: {
      dailyTarget?: number;
      lowStockThresholdDefault?: number;
      vatEnabled?: boolean;
      vatRate?: number;
    }
  ) => {
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((st) => {
        if (st.id !== storeId) return st;
        const nextThreshold =
          patch.lowStockThresholdDefault !== undefined
            ? Math.max(0, Math.round(patch.lowStockThresholdDefault))
            : st.storeConfig.lowStockThresholdDefault;
        const nextDailyTarget =
          patch.dailyTarget !== undefined
            ? Math.max(0, Math.round(patch.dailyTarget))
            : st.storeConfig.dailyTarget;
        const nextVatRate =
          patch.vatRate !== undefined
            ? Math.min(100, Math.max(0, Number(patch.vatRate) || 0))
            : st.storeConfig.vatRate;

        return {
          ...st,
          storeConfig: {
            ...st.storeConfig,
            ...(nextDailyTarget !== undefined ? { dailyTarget: nextDailyTarget } : {}),
            ...(nextThreshold !== undefined
              ? { lowStockThresholdDefault: nextThreshold }
              : {}),
            ...(patch.vatEnabled !== undefined ? { vatEnabled: patch.vatEnabled } : {}),
            ...(nextVatRate !== undefined ? { vatRate: nextVatRate } : {}),
          },
          ...(nextThreshold !== undefined
            ? {
                products: st.products.map((p) => ({
                  ...p,
                  lowStockThreshold: nextThreshold,
                })),
              }
            : {}),
        };
      }),
    }));
  };

  const handleUpdateStoreHardwareSetup = (
    storeId: string,
    patch: {
      cameraBarcodeScanner?: boolean;
      barcodeReader?: boolean;
      thermalPrinter?: boolean;
    }
  ) => {
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((st) => {
        if (st.id !== storeId) return st;
        const current = st.storeConfig.hardwareSetup ?? {
          cameraBarcodeScanner: true,
          barcodeReader: true,
          thermalPrinter: true,
        };
        const nextHw = { ...current, ...patch };
        return {
          ...st,
          storeConfig: {
            ...st.storeConfig,
            hardwareSetup: nextHw,
          },
          branches: st.branches.map((br) => ({
            ...br,
            hardwareSetup: {
              ...(br.hardwareSetup ?? nextHw),
              ...patch,
            },
          })),
        };
      }),
    }));
  };

  const handleUpdateManagerSecurity = (patch: {
    email?: string;
    pin?: string;
  }) => {
    const currentMgrContact = activeStore.manager.contact.trim().toLowerCase();
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((st) => {
        if (st.manager.contact.trim().toLowerCase() !== currentMgrContact) {
          return st;
        }
        const act = createActivityEntry({
          branchId: st.branches[0]?.id ?? '',
          branchName: st.storeConfig.storeName,
          type: 'security',
          actorId: st.manager.id,
          actorName: st.manager.fullName,
          actorRole: 'Manager',
          summary: patch.pin
            ? 'Updated manager override PIN'
            : 'Updated manager security email',
        });
        return {
          ...st,
          manager: {
            ...st.manager,
            ...(patch.email !== undefined && patch.email.trim()
              ? { contact: patch.email.trim() }
              : {}),
            ...(patch.pin !== undefined && /^\d{4}$/.test(patch.pin)
              ? { pin: patch.pin }
              : {}),
          },
          activityLog: [act, ...(st.activityLog ?? [])].slice(0, 250),
        };
      }),
    }));
  };

  // --- Shift, Cash Movement, Void/Refund, Credit, Stock & Handover handlers ---
  const verifyAuthorizerPin = (
    pin: string,
    requesterId: string,
    requesterRole: WorkerRole = 'Cashier'
  ):
    | { ok: true; approver: { id: string; name: string; role: WorkerRole } }
    | { ok: false; error: string } => {
    const clean = pin.trim();
    if (!/^\d{4}$/.test(clean)) {
      return { ok: false, error: 'Enter a valid 4-digit PIN.' };
    }
    if (activeStore.manager.pin === clean) {
      return {
        ok: true,
        approver: {
          id: activeStore.manager.id,
          name: activeStore.manager.fullName,
          role: 'Manager',
        },
      };
    }
    const matchedAsst = (activeStore.assistantManagers ?? []).find(
      (am) =>
        am.pin === clean &&
        (!am.branchId || am.branchId === activeBranch.id)
    );
    if (matchedAsst) {
      if (
        requesterRole === 'Cashier' &&
        (matchedAsst.id === requesterId ||
          (matchedAsst.workerId && matchedAsst.workerId === requesterId))
      ) {
        return {
          ok: false,
          error: 'Cashiers cannot approve their own void or refund.',
        };
      }
      return {
        ok: true,
        approver: {
          id: matchedAsst.workerId ?? matchedAsst.id,
          name: matchedAsst.fullName,
          role: 'Assistant Manager',
        },
      };
    }
    const matchedSelfCashier = activeStore.workers.find(
      (w) => w.id === requesterId && w.pin === clean && w.role === 'Cashier'
    );
    if (matchedSelfCashier) {
      return {
        ok: false,
        error: 'Cashiers cannot approve voids or refunds. Manager or Assistant Manager PIN required.',
      };
    }
    return {
      ok: false,
      error: 'Incorrect Manager or Assistant Manager PIN.',
    };
  };

  const handleOpenShift = (
    branchId: string,
    worker: { id: string; fullName: string; role?: WorkerRole },
    openingFloat: number
  ): Shift => {
    const targetBranch =
      activeStore.branches.find((b) => b.id === branchId) ?? activeBranch;
    const cleanFloat = Math.max(0, Math.round(openingFloat));
    const newShift: Shift = {
      id: createUniqueId('shift'),
      branchId: targetBranch.id,
      branchName: targetBranch.name,
      workerId: worker.id,
      workerName: worker.fullName,
      openedAt: new Date().toISOString(),
      openingFloat: cleanFloat,
      status: 'Open',
      cashSales: 0,
      momoSales: 0,
      cardSales: 0,
      creditSales: 0,
      cashRefunds: 0,
      cashExpenses: 0,
      expectedCash: cleanFloat,
    };
    updateActiveStore((store) => ({
      ...store,
      shifts: [newShift, ...(store.shifts ?? [])],
      activityLog: [
        createActivityEntry({
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          type: 'shift',
          actorId: worker.id,
          actorName: worker.fullName,
          actorRole: worker.role ?? 'Cashier',
          summary: `Opened shift with float ${cleanFloat.toLocaleString()}`,
        }),
        ...(store.activityLog ?? []),
      ].slice(0, 250),
    }));
    return newShift;
  };

  const handleCloseShift = (payload: {
    shiftId: string;
    denominations: CashDenominations;
    countedCash?: number;
    note?: string;
    worker: { id: string; fullName: string; role?: WorkerRole };
  }): Shift | null => {
    let closedShiftResult: Shift | null = null;
    updateActiveStore((store) => {
      const target = (store.shifts ?? []).find((sh) => sh.id === payload.shiftId);
      if (!target || target.status !== 'Open') return store;
      const live = computeShiftLiveSummary(target, store);
      const counted =
        payload.countedCash !== undefined
          ? Math.max(0, Math.round(payload.countedCash))
          : computeDenominationsTotal(payload.denominations);
      const variance = counted - live.expectedCash;
      const updatedShift: Shift = {
        ...target,
        closedAt: new Date().toISOString(),
        status: 'Closed',
        cashSales: live.cashSales,
        momoSales: live.momoSales,
        cardSales: live.cardSales,
        creditSales: live.creditSales,
        cashRefunds: live.cashRefunds,
        cashExpenses: live.cashExpenses,
        expectedCash: live.expectedCash,
        countedCash: counted,
        denominations: payload.denominations,
        variance,
        ...(payload.note?.trim() ? { closeNote: payload.note.trim() } : {}),
      };
      closedShiftResult = updatedShift;
      return {
        ...store,
        shifts: (store.shifts ?? []).map((sh) =>
          sh.id === updatedShift.id ? updatedShift : sh
        ),
        activityLog: [
          createActivityEntry({
            branchId: target.branchId,
            branchName: target.branchName,
            type: 'shift',
            actorId: payload.worker.id,
            actorName: payload.worker.fullName,
            actorRole: payload.worker.role ?? 'Cashier',
            summary: `Closed shift (Counted ${counted.toLocaleString()} vs Expected ${live.expectedCash.toLocaleString()})`,
            details:
              variance === 0
                ? 'Balanced'
                : `Variance: ${variance > 0 ? '+' : ''}${variance.toLocaleString()}`,
          }),
          ...(store.activityLog ?? []),
        ].slice(0, 250),
      };
    });
    return closedShiftResult;
  };

  const handleReviewShift = (
    shiftId: string,
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => {
    updateActiveStore((store) => {
      const target = (store.shifts ?? []).find((sh) => sh.id === shiftId);
      if (!target) return store;
      return {
        ...store,
        shifts: (store.shifts ?? []).map((sh) =>
          sh.id === shiftId
            ? {
                ...sh,
                status: 'Reviewed',
                reviewedBy: reviewer.name,
                reviewedAt: new Date().toISOString(),
                ...(reviewNote?.trim() ? { reviewNote: reviewNote.trim() } : {}),
              }
            : sh
        ),
        activityLog: [
          createActivityEntry({
            branchId: target.branchId,
            branchName: target.branchName,
            type: 'shift',
            actorId: reviewer.id,
            actorName: reviewer.name,
            actorRole: reviewer.role,
            summary: `Reviewed shift for ${target.workerName}`,
            details: reviewNote?.trim() || undefined,
          }),
          ...(store.activityLog ?? []),
        ].slice(0, 250),
      };
    });
  };

  const handleProcessVoidOrRefund = (params: {
    saleId: string;
    type: 'void' | 'refund';
    items: RefundLineItem[];
    method: PaymentMethod;
    reason: string;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
    approvedBy: { id: string; name: string; role: WorkerRole };
  }) => {
    updateActiveStore((store) => applyVoidOrRefundToStoreWorkspace(store, params));
  };

  const handleSubmitApprovalRequest = (params: {
    type: 'void' | 'refund';
    saleId: string;
    receiptNumber: string;
    branchId: string;
    branchName: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
    reason: string;
    note?: string;
    refundMethod: PaymentMethod;
    items: RefundLineItem[];
    amount: number;
  }) => {
    const req: ApprovalRequest = {
      id: createUniqueId('apr'),
      type: params.type,
      saleId: params.saleId,
      receiptNumber: params.receiptNumber,
      branchId: params.branchId,
      branchName: params.branchName,
      requestedById: params.requestedBy.id,
      requestedByName: params.requestedBy.name,
      requestedAt: new Date().toISOString(),
      reason: params.reason,
      ...(params.note?.trim() ? { note: params.note.trim() } : {}),
      refundMethod: params.refundMethod,
      items: params.items,
      amount: params.amount,
      status: 'Pending',
    };
    updateActiveStore((store) => ({
      ...store,
      approvals: [req, ...(store.approvals ?? [])],
      activityLog: [
        createActivityEntry({
          branchId: params.branchId,
          branchName: params.branchName,
          type: params.type,
          actorId: params.requestedBy.id,
          actorName: params.requestedBy.name,
          actorRole: params.requestedBy.role,
          summary: `Sent ${params.type} approval request for ${params.receiptNumber}`,
          details: params.reason,
        }),
        ...(store.activityLog ?? []),
      ].slice(0, 250),
    }));
  };

  const handleResolveApprovalRequest = (
    requestId: string,
    decision: 'Approved' | 'Rejected',
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => {
    updateActiveStore((store) => {
      const target = (store.approvals ?? []).find((a) => a.id === requestId);
      if (!target || target.status !== 'Pending') return store;

      let nextStore = store;
      if (decision === 'Approved') {
        nextStore = applyVoidOrRefundToStoreWorkspace(store, {
          saleId: target.saleId,
          type: target.type,
          items: target.items,
          method: target.refundMethod ?? 'Cash',
          reason: target.reason,
          note: target.note,
          requestedBy: {
            id: target.requestedById,
            name: target.requestedByName,
            role: 'Cashier',
          },
          approvedBy: reviewer,
        });
      } else {
        nextStore = {
          ...store,
          activityLog: [
            createActivityEntry({
              branchId: target.branchId,
              branchName: target.branchName,
              type: target.type,
              actorId: reviewer.id,
              actorName: reviewer.name,
              actorRole: reviewer.role,
              summary: `Rejected ${target.type} request for ${target.receiptNumber}`,
              details: reviewNote?.trim() || undefined,
            }),
            ...(store.activityLog ?? []),
          ].slice(0, 250),
        };
      }

      return {
        ...nextStore,
        approvals: (nextStore.approvals ?? []).map((a) =>
          a.id === requestId
            ? {
                ...a,
                status: decision,
                reviewedById: reviewer.id,
                reviewedByName: reviewer.name,
                reviewedAt: new Date().toISOString(),
                ...(reviewNote?.trim() ? { reviewNote: reviewNote.trim() } : {}),
              }
            : a
        ),
      };
    });
  };

  const handleAddCustomer = (params: {
    branchId: string;
    name: string;
    phone: string;
    note?: string;
  }): Customer => {
    const newCustomer: Customer = {
      id: createUniqueId('cust'),
      branchId: params.branchId,
      name: params.name.trim(),
      phone: params.phone.trim(),
      ...(params.note?.trim() ? { note: params.note.trim() } : {}),
      createdAt: new Date().toISOString(),
    };
    updateActiveStore((store) => ({
      ...store,
      customers: [newCustomer, ...(store.customers ?? [])],
    }));
    return newCustomer;
  };

  const handleRecordCreditRepayment = (params: {
    customerId: string;
    customerName: string;
    branchId: string;
    shiftId?: string;
    amount: number;
    method: 'Cash' | 'Mobile Money' | 'Card';
    mobileMoneyProvider?: string;
    collectedBy: { id: string; name: string; role: WorkerRole };
    note?: string;
  }): CreditRepayment => {
    const cleanAmt = Math.max(0, Math.round(params.amount));
    const receiptNo = `PAY-${Math.floor(100 + Math.random() * 900)}`;
    const rep: CreditRepayment = {
      id: createUniqueId('repay'),
      customerId: params.customerId,
      customerName: params.customerName,
      branchId: params.branchId,
      ...(params.shiftId ? { shiftId: params.shiftId } : {}),
      amount: cleanAmt,
      method: params.method,
      ...(params.method === 'Mobile Money' && params.mobileMoneyProvider
        ? { mobileMoneyProvider: params.mobileMoneyProvider }
        : {}),
      collectedById: params.collectedBy.id,
      collectedByName: params.collectedBy.name,
      receiptNumber: receiptNo,
      ...(params.note?.trim() ? { note: params.note.trim() } : {}),
      createdAt: new Date().toISOString(),
    };

    const brName =
      activeStore.branches.find((b) => b.id === params.branchId)?.name ??
      activeBranch.name;

    updateActiveStore((store) => {
      let remainingToApply = cleanAmt;
      const nowIso = new Date().toISOString();
      const nextEntries = (store.creditEntries ?? []).map((ce) => {
        if (ce.customerId !== params.customerId || ce.balance <= 0 || remainingToApply <= 0) {
          return ce;
        }
        const applied = Math.min(ce.balance, remainingToApply);
        remainingToApply -= applied;
        const nextBalance = ce.balance - applied;
        return {
          ...ce,
          paidAmount: ce.paidAmount + applied,
          balance: nextBalance,
          ...(nextBalance === 0 ? { settledAt: nowIso } : {}),
        };
      });

      return {
        ...store,
        creditEntries: nextEntries,
        creditRepayments: [rep, ...(store.creditRepayments ?? [])],
        activityLog: [
          createActivityEntry({
            branchId: params.branchId,
            branchName: brName,
            type: 'credit',
            actorId: params.collectedBy.id,
            actorName: params.collectedBy.name,
            actorRole: params.collectedBy.role,
            summary: `Collected credit payment ${cleanAmt.toLocaleString()} from ${params.customerName}`,
            details: `${params.method} · ${receiptNo}`,
          }),
          ...(store.activityLog ?? []),
        ].slice(0, 250),
      };
    });

    return rep;
  };

  const handleLinkProductBarcode = (
    productId: string,
    rawBarcode: string
  ): { ok: true } | { ok: false; error: string } => {
    const check = validateUniqueBarcode(activeStore.products, rawBarcode, productId);
    if (!check.ok) return check;
    updateActiveStore((store) => ({
      ...store,
      products: store.products.map((p) =>
        p.id === productId ? { ...p, barcode: check.normalized } : p
      ),
    }));
    return { ok: true };
  };

  const handleSubmitRestockRequest = (params: {
    branchId: string;
    branchName: string;
    productId: string;
    productName: string;
    currentStock: number;
    requestedQty: number;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
  }) => {
    const req: RestockRequest = {
      id: createUniqueId('rreq'),
      branchId: params.branchId,
      branchName: params.branchName,
      productId: params.productId,
      productName: params.productName,
      currentStock: params.currentStock,
      requestedQty: Math.max(1, Math.round(params.requestedQty)),
      ...(params.note?.trim() ? { note: params.note.trim() } : {}),
      requestedById: params.requestedBy.id,
      requestedByName: params.requestedBy.name,
      requestedAt: new Date().toISOString(),
      status: 'Pending',
    };
    updateActiveStore((store) => ({
      ...store,
      restockRequests: [req, ...(store.restockRequests ?? [])],
      activityLog: [
        createActivityEntry({
          branchId: params.branchId,
          branchName: params.branchName,
          type: 'stock',
          actorId: params.requestedBy.id,
          actorName: params.requestedBy.name,
          actorRole: params.requestedBy.role,
          summary: `Requested restock +${req.requestedQty} ${req.productName}`,
        }),
        ...(store.activityLog ?? []),
      ].slice(0, 250),
    }));
  };

  const handleResolveRestockRequest = (
    requestId: string,
    status: 'Approved' | 'Declined',
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => {
    updateActiveStore((store) => {
      const target = (store.restockRequests ?? []).find((r) => r.id === requestId);
      if (!target || target.status !== 'Pending') return store;

      const updatedProducts =
        status === 'Approved'
          ? store.products.map((p) =>
              p.id === target.productId
                ? {
                    ...p,
                    stockByBranch: {
                      ...p.stockByBranch,
                      [target.branchId]:
                        (p.stockByBranch[target.branchId] ?? 0) +
                        target.requestedQty,
                    },
                  }
                : p
            )
          : store.products;

      return {
        ...store,
        products: updatedProducts,
        restockRequests: (store.restockRequests ?? []).map((r) =>
          r.id === requestId
            ? {
                ...r,
                status,
                reviewedByName: reviewer.name,
                reviewedAt: new Date().toISOString(),
                ...(reviewNote?.trim() ? { reviewNote: reviewNote.trim() } : {}),
              }
            : r
        ),
        itemRequests:
          status === 'Approved'
            ? markMatchingItemRequestsStocked(
                store.itemRequests ?? [],
                [target.productName],
                target.branchId
              )
            : store.itemRequests,
        activityLog: [
          createActivityEntry({
            branchId: target.branchId,
            branchName: target.branchName,
            type: 'stock',
            actorId: reviewer.id,
            actorName: reviewer.name,
            actorRole: reviewer.role,
            summary: `${status} restock for ${target.productName} (+${target.requestedQty})`,
          }),
          ...(store.activityLog ?? []),
        ].slice(0, 250),
      };
    });
  };

  const handleCreateItemRequest = (params: {
    branchId: string;
    itemName: string;
    customerPhone?: string;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
  }) => {
    const req: ItemRequest = {
      id: createUniqueId('ireq'),
      branchId: params.branchId,
      itemName: params.itemName.trim(),
      ...(params.customerPhone?.trim()
        ? { customerPhone: params.customerPhone.trim() }
        : {}),
      ...(params.note?.trim() ? { note: params.note.trim() } : {}),
      requestedById: params.requestedBy.id,
      requestedByName: params.requestedBy.name,
      createdAt: new Date().toISOString(),
      status: 'Open',
    };
    updateActiveStore((store) => ({
      ...store,
      itemRequests: [req, ...(store.itemRequests ?? [])],
    }));
  };

  const handleUpdateItemRequestStatus = (
    requestId: string,
    status: 'Open' | 'Ordered' | 'Stocked'
  ) => {
    updateActiveStore((store) => ({
      ...store,
      itemRequests: (store.itemRequests ?? []).map((r) =>
        r.id === requestId
          ? { ...r, status, updatedAt: new Date().toISOString() }
          : r
      ),
    }));
  };

  const handleSubmitStockCount = (params: {
    branchId: string;
    branchName: string;
    category: string;
    lines: StockCountLine[];
    countedBy: { id: string; name: string; role: WorkerRole };
  }) => {
    const count: StockCount = {
      id: createUniqueId('sc'),
      branchId: params.branchId,
      branchName: params.branchName,
      category: params.category,
      countedById: params.countedBy.id,
      countedByName: params.countedBy.name,
      createdAt: new Date().toISOString(),
      lines: params.lines,
      status: 'Submitted',
    };
    const diffLines = params.lines.filter((l) => l.variance !== 0).length;
    updateActiveStore((store) => ({
      ...store,
      stockCounts: [count, ...(store.stockCounts ?? [])],
      activityLog: [
        createActivityEntry({
          branchId: params.branchId,
          branchName: params.branchName,
          type: 'stock',
          actorId: params.countedBy.id,
          actorName: params.countedBy.name,
          actorRole: params.countedBy.role,
          summary: `Submitted ${params.category} stock count (${diffLines} ${
            diffLines === 1 ? 'variance' : 'variances'
          })`,
        }),
        ...(store.activityLog ?? []),
      ].slice(0, 250),
    }));
  };

  const handleResolveStockCount = (
    countId: string,
    decision: 'Accepted' | 'Rejected',
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => {
    updateActiveStore((store) => {
      const target = (store.stockCounts ?? []).find((sc) => sc.id === countId);
      if (!target || target.status !== 'Submitted') return store;

      const updatedProducts =
        decision === 'Accepted'
          ? store.products.map((p) => {
              const line = target.lines.find((l) => l.productId === p.id);
              if (!line) return p;
              return {
                ...p,
                stockByBranch: {
                  ...p.stockByBranch,
                  [target.branchId]: line.countedStock,
                },
              };
            })
          : store.products;

      return {
        ...store,
        products: updatedProducts,
        stockCounts: (store.stockCounts ?? []).map((sc) =>
          sc.id === countId
            ? {
                ...sc,
                status: decision,
                reviewedByName: reviewer.name,
                reviewedAt: new Date().toISOString(),
                ...(reviewNote?.trim() ? { reviewNote: reviewNote.trim() } : {}),
              }
            : sc
        ),
        activityLog: [
          createActivityEntry({
            branchId: target.branchId,
            branchName: target.branchName,
            type: 'stock',
            actorId: reviewer.id,
            actorName: reviewer.name,
            actorRole: reviewer.role,
            summary: `${decision} ${target.category} stock count`,
          }),
          ...(store.activityLog ?? []),
        ].slice(0, 250),
      };
    });
  };

  const handleAddHandoverNote = (params: {
    branchId: string;
    author: { id: string; name: string; role: WorkerRole };
    note: string;
  }) => {
    const clean = params.note.trim();
    if (!clean) return;
    const item: HandoverNote = {
      id: createUniqueId('hn'),
      branchId: params.branchId,
      authorId: params.author.id,
      authorName: params.author.name,
      authorRole: params.author.role,
      note: clean,
      createdAt: new Date().toISOString(),
    };
    updateActiveStore((store) => ({
      ...store,
      handoverNotes: [item, ...(store.handoverNotes ?? [])],
    }));
  };

  const handleDeleteStore = (storeId: string) => {
    const target = persisted.stores.find((s) => s.id === storeId);
    if (!target) return;
    const mgrContact = target.manager.contact.trim().toLowerCase();
    const remainingAll = persisted.stores.filter((s) => s.id !== storeId);
    const remainingOwned = remainingAll.filter(
      (s) => s.manager.contact.trim().toLowerCase() === mgrContact
    );

    if (remainingOwned.length > 0) {
      const nextStore = remainingOwned[0];
      setPersisted({
        stores: remainingAll,
        lastRegisteredStoreId: nextStore.id,
      });
      if (activeStoreId === storeId || !activeStoreId) {
        setActiveStoreId(nextStore.id);
        setActiveBranchId(nextStore.branches[0]?.id ?? null);
      }
      return;
    }

    if (remainingAll.length > 0) {
      setPersisted({
        stores: remainingAll,
        lastRegisteredStoreId: remainingAll[0].id,
      });
      handleSignOut();
      return;
    }

    const demo = createDemoStore();
    setPersisted({
      stores: [demo],
      lastRegisteredStoreId: null,
    });
    setManagerOnTill(false);
    setRegisteringUnderManager(false);
    setActiveStoreId(null);
    setActiveBranchId(null);
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setScreen('signup');
  };

  const cameraScannerEnabled =
    activeBranch.hardwareSetup?.cameraBarcodeScanner ??
    activeStore.storeConfig.hardwareSetup?.cameraBarcodeScanner ??
    true;
  const barcodeReaderEnabled =
    activeBranch.hardwareSetup?.barcodeReader ??
    activeStore.storeConfig.hardwareSetup?.barcodeReader ??
    true;
  const offlineQueuedCount = (activeStore.sales ?? []).filter(
    (s) => s.offlineQueued
  ).length;

  const localPreviewBar = showCloudReturnBar ? (
    <div
      role="region"
      aria-label="Local demo workspace notice"
      data-testid="local-preview-banner"
      className="no-print sticky top-0 z-40 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#141416] px-4 py-2 text-xs text-[#E5E5EA]"
    >
      <span>
        Local demo preview &mdash; stored only in this browser and not authoritative.
      </span>
      <button
        type="button"
        onClick={onReturnToCloud}
        className="rounded-lg bg-[#0A84FF] px-3 py-1 font-semibold text-white transition hover:bg-[#0077ED]"
      >
        Return to Manager Account
      </button>
    </div>
  ) : null;

  if (screen === 'signup') {
    return (
      <>
        {localPreviewBar}
        <ManagerSetupScreen
        existingManager={registeringUnderManager ? activeStore.manager : null}
        existingManagerStores={registeringUnderManager ? managerOwnedStores : []}
        initialGoogleEmail={registeringUnderManager ? undefined : signupGoogleEmail}
        onCompleteSignup={handleCompleteSignup}
        onGoToSignIn={handleGoToSignIn}
        onCancelToDashboard={
          registeringUnderManager
            ? () => {
                setRegisteringUnderManager(false);
                setScreen('manager');
              }
            : undefined
        }
      />
      </>
    );
  }

  if (screen === 'worker' && activeWorker) {
    return (
      <CashierRegister
        branch={activeBranch}
        worker={activeWorker}
        assistantManagers={activeStore.assistantManagers}
        products={activeStore.products}
        heldCarts={activeStore.heldCarts}
        sales={activeStore.sales}
        shifts={activeStore.shifts ?? []}
        approvals={activeStore.approvals ?? []}
        customers={activeStore.customers ?? []}
        creditEntries={activeStore.creditEntries ?? []}
        creditRepayments={activeStore.creditRepayments ?? []}
        itemRequests={activeStore.itemRequests ?? []}
        handoverNotes={activeStore.handoverNotes ?? []}
        currency={activeStore.storeConfig.currency}
        acceptedPaymentMethods={
          activeBranch.acceptedPaymentMethods ??
          activeStore.storeConfig.acceptedPaymentMethods
        }
        acceptedMomoProviders={
          activeBranch.acceptedMobileMoneyProviders ??
          activeStore.storeConfig.acceptedMobileMoneyProviders
        }
        receiptFooterMessage={activeStore.storeConfig.receiptFooterMessage}
        autoPrintReceipt={activeStore.storeConfig.autoPrintReceipt}
        showStoreContactOnReceipt={activeStore.storeConfig.showStoreContactOnReceipt}
        vatEnabled={activeStore.storeConfig.vatEnabled}
        vatRate={activeStore.storeConfig.vatRate}
        cameraScannerEnabled={cameraScannerEnabled}
        barcodeReaderEnabled={barcodeReaderEnabled}
        offlineQueuedCount={offlineQueuedCount}
        theme={preferences.theme}
        onChangeTheme={(theme) => setPreferences((p) => ({ ...p, theme }))}
        onLockTerminal={handleSignOut}
        onHoldCart={handleHoldCart}
        onDiscardHeldCart={handleDiscardHeldCart}
        onCompleteSale={handleCompleteSale}
        onVerifyAuthorizerPin={verifyAuthorizerPin}
        onOpenShift={handleOpenShift}
        onCloseShift={handleCloseShift}
        onProcessVoidOrRefund={handleProcessVoidOrRefund}
        onSubmitApprovalRequest={handleSubmitApprovalRequest}
        onAddCustomer={handleAddCustomer}
        onRecordCreditRepayment={handleRecordCreditRepayment}
        onLinkProductBarcode={handleLinkProductBarcode}
        onAddProduct={handleAddProduct}
        onCreateItemRequest={handleCreateItemRequest}
        onAddHandoverNote={handleAddHandoverNote}
      />
    );
  }

  if (screen === 'assistant' && activeAssistant) {
    const linkedAssistantWorker = resolveLinkedWorker(
      activeAssistant,
      activeStore.workers,
      activeBranch.id
    );
    const assistantWorkerProfile: Worker =
      activeWorker ??
      linkedAssistantWorker ?? {
        id: activeAssistant.workerId ?? activeAssistant.id,
        fullName: activeAssistant.fullName,
        branchId: activeBranch.id,
        role: 'Assistant Manager',
        pin: activeAssistant.pin,
        status: 'Active',
      };

    const assistantHeaderSwitcher = (
      <div
        role="tablist"
        aria-label="Assistant manager pages"
        className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.06] w-full sm:w-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={assistantPage === 'checkout'}
          onClick={() => setAssistantPage('checkout')}
          className={`flex-1 sm:flex-initial rounded-lg px-3.5 py-1.5 sm:py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            assistantPage === 'checkout'
              ? 'bg-[#2C2C2E] text-white'
              : 'text-[#86868B] hover:text-white'
          }`}
        >
          Checkout
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={assistantPage === 'dashboard'}
          onClick={() => setAssistantPage('dashboard')}
          className={`flex-1 sm:flex-initial rounded-lg px-3.5 py-1.5 sm:py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            assistantPage === 'dashboard'
              ? 'bg-[#2C2C2E] text-white'
              : 'text-[#86868B] hover:text-white'
          }`}
        >
          Store Dashboard
        </button>
      </div>
    );

    if (assistantPage === 'checkout') {
      return (
        <CashierRegister
          branch={activeBranch}
          worker={assistantWorkerProfile}
          assistantManagers={activeStore.assistantManagers}
          products={activeStore.products}
          heldCarts={activeStore.heldCarts}
          sales={activeStore.sales}
          shifts={activeStore.shifts ?? []}
          approvals={activeStore.approvals ?? []}
          customers={activeStore.customers ?? []}
          creditEntries={activeStore.creditEntries ?? []}
          creditRepayments={activeStore.creditRepayments ?? []}
          itemRequests={activeStore.itemRequests ?? []}
          handoverNotes={activeStore.handoverNotes ?? []}
          currency={activeStore.storeConfig.currency}
          acceptedPaymentMethods={
            activeBranch.acceptedPaymentMethods ??
            activeStore.storeConfig.acceptedPaymentMethods
          }
          acceptedMomoProviders={
            activeBranch.acceptedMobileMoneyProviders ??
            activeStore.storeConfig.acceptedMobileMoneyProviders
          }
          receiptFooterMessage={activeStore.storeConfig.receiptFooterMessage}
          autoPrintReceipt={activeStore.storeConfig.autoPrintReceipt}
          showStoreContactOnReceipt={activeStore.storeConfig.showStoreContactOnReceipt}
          vatEnabled={activeStore.storeConfig.vatEnabled}
          vatRate={activeStore.storeConfig.vatRate}
          cameraScannerEnabled={cameraScannerEnabled}
          barcodeReaderEnabled={barcodeReaderEnabled}
          offlineQueuedCount={offlineQueuedCount}
          roleSubtitle="Assistant Mgr"
          headerCenter={assistantHeaderSwitcher}
          theme={preferences.theme}
          onChangeTheme={(theme) => setPreferences((p) => ({ ...p, theme }))}
          onLockTerminal={handleSignOut}
          onHoldCart={handleHoldCart}
          onDiscardHeldCart={handleDiscardHeldCart}
          onCompleteSale={handleCompleteSale}
          onVerifyAuthorizerPin={verifyAuthorizerPin}
          onOpenShift={handleOpenShift}
          onCloseShift={handleCloseShift}
          onProcessVoidOrRefund={handleProcessVoidOrRefund}
          onSubmitApprovalRequest={handleSubmitApprovalRequest}
          onAddCustomer={handleAddCustomer}
          onRecordCreditRepayment={handleRecordCreditRepayment}
          onLinkProductBarcode={handleLinkProductBarcode}
          onAddProduct={handleAddProduct}
          onCreateItemRequest={handleCreateItemRequest}
          onAddHandoverNote={handleAddHandoverNote}
        />
      );
    }

    return (
      <AssistantManagerDashboard
        assistant={activeAssistant}
        branch={activeBranch}
        storeId={activeStore.id}
        products={activeStore.products}
        sales={activeStore.sales}
        workers={activeStore.workers}
        assistantManagers={activeStore.assistantManagers}
        shifts={activeStore.shifts ?? []}
        approvals={activeStore.approvals ?? []}
        customers={activeStore.customers ?? []}
        creditEntries={activeStore.creditEntries ?? []}
        creditRepayments={activeStore.creditRepayments ?? []}
        restockRequests={activeStore.restockRequests ?? []}
        itemRequests={activeStore.itemRequests ?? []}
        stockCounts={activeStore.stockCounts ?? []}
        handoverNotes={activeStore.handoverNotes ?? []}
        expenses={activeStore.expenses ?? []}
        currency={activeStore.storeConfig.currency}
        cameraScannerEnabled={cameraScannerEnabled}
        headerCenter={assistantHeaderSwitcher}
        theme={preferences.theme}
        onChangeTheme={(theme) => setPreferences((p) => ({ ...p, theme }))}
        onSignOut={handleSignOut}
        onVerifyAuthorizerPin={verifyAuthorizerPin}
        onResolveApprovalRequest={handleResolveApprovalRequest}
        onProcessVoidOrRefund={handleProcessVoidOrRefund}
        onReviewShift={handleReviewShift}
        onAddExpense={handleAddExpense}
        onRestockProduct={handleRestockProduct}
        onSubmitRestockRequest={handleSubmitRestockRequest}
        onSubmitStockCount={handleSubmitStockCount}
        onUpdateItemRequestStatus={handleUpdateItemRequestStatus}
        onAddCustomer={handleAddCustomer}
        onRecordCreditRepayment={handleRecordCreditRepayment}
        onUpdateWorker={handleUpdateWorker}
        onAddHandoverNote={handleAddHandoverNote}
      />
    );
  }

  if (screen === 'manager') {
    if (managerOnTill) {
      const managerWorkerProfile: Worker = {
        id: activeStore.manager.id,
        fullName: activeStore.manager.fullName,
        branchId: activeBranch.id,
        role: 'Manager',
        pin: activeStore.manager.pin,
        status: 'Active',
      };
      return (
        <CashierRegister
          branch={activeBranch}
          worker={managerWorkerProfile}
          assistantManagers={activeStore.assistantManagers}
          products={activeStore.products}
          heldCarts={activeStore.heldCarts}
          sales={activeStore.sales}
          shifts={activeStore.shifts ?? []}
          approvals={activeStore.approvals ?? []}
          customers={activeStore.customers ?? []}
          creditEntries={activeStore.creditEntries ?? []}
          creditRepayments={activeStore.creditRepayments ?? []}
          itemRequests={activeStore.itemRequests ?? []}
          handoverNotes={activeStore.handoverNotes ?? []}
          currency={activeStore.storeConfig.currency}
          acceptedPaymentMethods={
            activeBranch.acceptedPaymentMethods ??
            activeStore.storeConfig.acceptedPaymentMethods
          }
          acceptedMomoProviders={
            activeBranch.acceptedMobileMoneyProviders ??
            activeStore.storeConfig.acceptedMobileMoneyProviders
          }
          receiptFooterMessage={activeStore.storeConfig.receiptFooterMessage}
          autoPrintReceipt={activeStore.storeConfig.autoPrintReceipt}
          showStoreContactOnReceipt={activeStore.storeConfig.showStoreContactOnReceipt}
          vatEnabled={activeStore.storeConfig.vatEnabled}
          vatRate={activeStore.storeConfig.vatRate}
          cameraScannerEnabled={cameraScannerEnabled}
          barcodeReaderEnabled={barcodeReaderEnabled}
          offlineQueuedCount={offlineQueuedCount}
          roleSubtitle="Manager"
          exitLabel="Back to Dashboard"
          theme={preferences.theme}
          onChangeTheme={(theme) => setPreferences((p) => ({ ...p, theme }))}
          onLockTerminal={() => setManagerOnTill(false)}
          onHoldCart={handleHoldCart}
          onDiscardHeldCart={handleDiscardHeldCart}
          onCompleteSale={handleCompleteSale}
          onVerifyAuthorizerPin={verifyAuthorizerPin}
          onOpenShift={handleOpenShift}
          onCloseShift={handleCloseShift}
          onProcessVoidOrRefund={handleProcessVoidOrRefund}
          onSubmitApprovalRequest={handleSubmitApprovalRequest}
          onAddCustomer={handleAddCustomer}
          onRecordCreditRepayment={handleRecordCreditRepayment}
          onLinkProductBarcode={handleLinkProductBarcode}
          onAddProduct={handleAddProduct}
          onCreateItemRequest={handleCreateItemRequest}
          onAddHandoverNote={handleAddHandoverNote}
        />
      );
    }

    return (
      <ManagerDashboard
        manager={activeStore.manager}
        assistantManager={activeAssistant}
        managerBranchId={activeBranch.id}
        managerOwnedStores={managerOwnedStores}
        activeStoreId={activeStore.id}
        storeConfig={activeStore.storeConfig}
        branches={activeStore.branches}
        assistantManagers={activeStore.assistantManagers}
        workers={activeStore.workers}
        products={activeStore.products}
        sales={activeStore.sales}
        expenses={activeStore.expenses ?? []}
        shifts={activeStore.shifts ?? []}
        approvals={activeStore.approvals ?? []}
        restockRequests={activeStore.restockRequests ?? []}
        itemRequests={activeStore.itemRequests ?? []}
        stockCounts={activeStore.stockCounts ?? []}
        cameraScannerEnabled={cameraScannerEnabled}
        barcodeReaderEnabled={barcodeReaderEnabled}
        theme={preferences.theme}
        font={preferences.font}
        onChangeTheme={(theme) => setPreferences((p) => ({ ...p, theme }))}
        onChangeFont={(font) => setPreferences((p) => ({ ...p, font }))}
        onSelectOwnedStore={(storeId) => {
          const target = persisted.stores.find((s) => s.id === storeId);
          setActiveStoreId(storeId);
          setActiveBranchId(target?.branches[0]?.id ?? null);
        }}
        onExitToTerminal={handleSignOut}
        onOpenTill={() => setManagerOnTill(true)}
        onAddWorker={handleAddWorker}
        onUpdateWorker={handleUpdateWorker}
        onAddProduct={handleAddProduct}
        onUpdateProduct={handleUpdateProduct}
        onRestockProduct={handleRestockProduct}
        onAddExpense={handleAddExpense}
        onResetDemoData={handleResetDemoData}
        onDeleteStore={handleDeleteStore}
        onUpdateStorePaymentMethods={handleUpdateStorePaymentMethods}
        onUpdateStoreDetails={handleUpdateStoreDetails}
        onUpdateStoreCheckoutRules={handleUpdateStoreCheckoutRules}
        onUpdateStoreHardwareSetup={handleUpdateStoreHardwareSetup}
        onUpdateManagerSecurity={handleUpdateManagerSecurity}
        onRegisterNewStore={handleRegisterNewStoreFromDashboard}
        onAssignAssistantManagers={handleAssignAssistantManagers}
        onUpdateStoreTarget={handleUpdateStoreTarget}
        onVerifyAuthorizerPin={verifyAuthorizerPin}
        onResolveApprovalRequest={handleResolveApprovalRequest}
        onProcessVoidOrRefund={handleProcessVoidOrRefund}
        onResolveRestockRequest={handleResolveRestockRequest}
        onResolveStockCount={handleResolveStockCount}
        onUpdateItemRequestStatus={handleUpdateItemRequestStatus}
      />
    );
  }

  return (
    <>
      {localPreviewBar}
      <LoginScreen
        stores={persisted.stores}
        initialTab={loginRoleTab}
        onUnlockWorker={handleUnlockWorker}
        onUnlockManager={handleUnlockManager}
        onGoToSignup={(prefillGoogleEmail) => {
          setRegisteringUnderManager(false);
          setSignupGoogleEmail(prefillGoogleEmail);
          setScreen('signup');
        }}
      />
    </>
  );
}
