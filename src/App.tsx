/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import { AssistantManagerDashboard } from './components/AssistantManagerDashboard';
import { CashierRegister } from './components/CashierRegister';
import { LoginScreen } from './components/LoginScreen';
import { ManagerDashboard } from './components/ManagerDashboard';
import {
  ManagerSetupScreen,
  ManagerSignupPayload,
} from './components/ManagerSetupScreen';
import {
  applySaleToStoreWorkspace,
  areSameStaffMember,
  buildNewStoreWorkspace,
  createDemoStore,
  createUniqueId,
  extractReceiptSequence,
  resolveLinkedWorker,
  sortSalesNewestFirst,
} from './utils/posStoreHelpers';
import {
  AppFont,
  AppScreen,
  AppTheme,
  AssistantManager,
  CartItem,
  ExpenseRecord,
  HeldCart,
  PaymentMethod,
  Product,
  SaleRecord,
  StoreWorkspace,
  Worker,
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
  stores: StoreWorkspace[];
  lastRegisteredStoreId: string | null;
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
  };
}

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (Array.isArray(parsed.stores) && parsed.stores.length > 0) {
        const normalizedStores = parsed.stores.map(normalizeLoadedStore);
        return {
          stores: normalizedStores,
          lastRegisteredStoreId: parsed.lastRegisteredStoreId ?? normalizedStores[0].id,
        };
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

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    } catch {
      // Ignore storage quota errors
    }
  }, [persisted]);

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
    setActiveStoreId(storeId);
    setActiveBranchId(branch1Id);
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setScreen('manager');
  };

  const handleGoToSignIn = () => {
    setRegisteringUnderManager(false);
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
    amountTendered,
  }: {
    items: CartItem[];
    paymentMethod: PaymentMethod;
    mobileMoneyProvider?: string;
    amountTendered: number;
    changeDue: number;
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
          }
        : null) ??
      (managerOnTill
        ? {
            id: activeStore.manager.id,
            fullName: activeStore.manager.fullName,
          }
        : null) ??
      activeStore.workers[0] ?? {
        id: activeStore.manager.id,
        fullName: activeStore.manager.fullName,
      };

    const saleInput = {
      branch: activeBranch,
      worker,
      items,
      paymentMethod,
      mobileMoneyProvider,
      amountTendered,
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
          return {
            ...s,
            products: [newProduct, ...s.products],
          };
        }

        if (!ownedIds.has(s.id) && s.id !== activeStore.id) {
          return s;
        }

        const stockByBranch: Record<string, number> = {};
        let hasScopeForStore = false;
        for (const branch of s.branches) {
          const scopeKey = `${s.id}:${branch.id}`;
          if (scopeKey in initialStockByScope) {
            stockByBranch[branch.id] = initialStockByScope[scopeKey];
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

          return {
            ...store,
            products: [clonedProduct, ...store.products],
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

  const handleUpdateManagerSecurity = (patch: {
    email?: string;
    pin?: string;
    allowCashierDiscounts?: boolean;
    requireManagerPinToVoid?: boolean;
  }) => {
    const currentMgrContact = activeStore.manager.contact.trim().toLowerCase();
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((st) => {
        if (st.manager.contact.trim().toLowerCase() !== currentMgrContact) {
          return st;
        }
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
          storeConfig: {
            ...st.storeConfig,
            ...(patch.allowCashierDiscounts !== undefined
              ? { allowCashierDiscounts: patch.allowCashierDiscounts }
              : {}),
            ...(patch.requireManagerPinToVoid !== undefined
              ? { requireManagerPinToVoid: patch.requireManagerPinToVoid }
              : {}),
          },
        };
      }),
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

  if (screen === 'signup') {
    return (
      <ManagerSetupScreen
        existingManager={registeringUnderManager ? activeStore.manager : null}
        existingManagerStores={registeringUnderManager ? managerOwnedStores : []}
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
    );
  }

  if (screen === 'worker' && activeWorker) {
    return (
      <CashierRegister
        branch={activeBranch}
        worker={activeWorker}
        products={activeStore.products}
        heldCarts={activeStore.heldCarts}
        sales={activeStore.sales}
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
        theme={preferences.theme}
        onChangeTheme={(theme) => setPreferences((p) => ({ ...p, theme }))}
        onLockTerminal={handleSignOut}
        onHoldCart={handleHoldCart}
        onDiscardHeldCart={handleDiscardHeldCart}
        onCompleteSale={handleCompleteSale}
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
          roleSubtitle="Assistant Mgr"
          headerCenter={assistantHeaderSwitcher}
          theme={preferences.theme}
          onChangeTheme={(theme) => setPreferences((p) => ({ ...p, theme }))}
          onLockTerminal={handleSignOut}
          onHoldCart={handleHoldCart}
          onDiscardHeldCart={handleDiscardHeldCart}
          onCompleteSale={handleCompleteSale}
        />
      );
    }

    return (
      <AssistantManagerDashboard
        assistant={activeAssistant}
        branch={activeBranch}
        products={activeStore.products}
        sales={activeStore.sales}
        workers={activeStore.workers}
        assistantManagers={activeStore.assistantManagers}
        currency={activeStore.storeConfig.currency}
        headerCenter={assistantHeaderSwitcher}
        theme={preferences.theme}
        onChangeTheme={(theme) => setPreferences((p) => ({ ...p, theme }))}
        onSignOut={handleSignOut}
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
          roleSubtitle="Manager"
          exitLabel="Back to Dashboard"
          theme={preferences.theme}
          onChangeTheme={(theme) => setPreferences((p) => ({ ...p, theme }))}
          onLockTerminal={() => setManagerOnTill(false)}
          onHoldCart={handleHoldCart}
          onDiscardHeldCart={handleDiscardHeldCart}
          onCompleteSale={handleCompleteSale}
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
        onUpdateManagerSecurity={handleUpdateManagerSecurity}
        onRegisterNewStore={handleRegisterNewStoreFromDashboard}
        onAssignAssistantManagers={handleAssignAssistantManagers}
        onUpdateStoreTarget={handleUpdateStoreTarget}
      />
    );
  }

  return (
    <LoginScreen
      stores={persisted.stores}
      initialTab={loginRoleTab}
      onUnlockWorker={handleUnlockWorker}
      onUnlockManager={handleUnlockManager}
      onGoToSignup={() => {
        setRegisteringUnderManager(false);
        setScreen('signup');
      }}
    />
  );
}
