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
  createSeedHeldCarts,
  createSeedSales,
  SEED_BRANCHES,
  SEED_MANAGER,
  SEED_PRODUCTS,
  SEED_STORE_CONFIG,
  SEED_WORKERS,
} from './data/seedData';
import {
  AppScreen,
  AssistantManager,
  Branch,
  CartItem,
  HeldCart,
  ManagerProfile,
  PaymentMethod,
  Product,
  SaleRecord,
  StoreConfig,
  StoreWorkspace,
  Worker,
} from './types/pos';

const STORAGE_KEY = 'pos_multi_store_state_v3';

interface PersistedState {
  stores: StoreWorkspace[];
  lastRegisteredStoreId: string | null;
}

function createDemoStore(): StoreWorkspace {
  const primaryBranch = SEED_BRANCHES[0];
  return {
    id: 'store-demo',
    storeConfig: {
      ...SEED_STORE_CONFIG,
      storeName: primaryBranch.name,
      location: primaryBranch.address,
      employeeCount: 2,
    },
    manager: SEED_MANAGER,
    assistantManagers: [],
    branches: [primaryBranch],
    workers: SEED_WORKERS.filter((w) => w.branchId === primaryBranch.id),
    products: SEED_PRODUCTS.map((p) => ({
      ...p,
      stockByBranch: {
        [primaryBranch.id]: p.stockByBranch[primaryBranch.id] ?? 20,
      },
    })),
    sales: createSeedSales().filter((s) => s.branchId === primaryBranch.id),
    heldCarts: createSeedHeldCarts().filter((h) => h.branchId === primaryBranch.id),
    receiptCounter: 1046,
  };
}

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (Array.isArray(parsed.stores) && parsed.stores.length > 0) {
        const normalizedStores = parsed.stores.map((s) =>
          s.id === 'store-demo' &&
          s.branches.length > 1 &&
          s.branches.some((b) => b.id === 'branch-kisementi')
            ? createDemoStore()
            : s
        );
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
  const [screen, setScreen] = useState<AppScreen>(() =>
    persisted.lastRegisteredStoreId ? 'lock' : 'signup'
  );
  const [loginRoleTab, setLoginRoleTab] = useState<'worker' | 'manager'>('worker');
  const [activeStoreId, setActiveStoreId] = useState<string | null>(null);
  const [activeBranchId, setActiveBranchId] = useState<string | null>(null);
  const [activeWorkerId, setActiveWorkerId] = useState<string | null>(null);
  const [activeAssistant, setActiveAssistant] = useState<AssistantManager | null>(null);
  const [assistantPage, setAssistantPage] = useState<'checkout' | 'dashboard'>('checkout');
  const [registeringUnderManager, setRegisteringUnderManager] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
    } catch {
      // Ignore storage quota errors
    }
  }, [persisted]);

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
    const storeId = `store-${Date.now()}`;
    const branch1Id = `${storeId}-branch-1`;
    const primaryBranch: Branch = {
      id: branch1Id,
      name: payload.storeName,
      address: payload.location,
      phone: payload.phone,
      ...(payload.businessType ? { businessType: payload.businessType } : {}),
      employeeCount: payload.employeeCount,
      estimatedGoodsCount: payload.estimatedGoodsCount,
      ...(payload.weeklyTarget ? { weeklyTarget: payload.weeklyTarget } : {}),
      acceptedPaymentMethods: payload.acceptedPaymentMethods,
      ...(payload.acceptedMobileMoneyProviders
        ? { acceptedMobileMoneyProviders: payload.acceptedMobileMoneyProviders }
        : {}),
      inventoryStartMode: payload.inventoryStartMode,
      hardwareSetup: payload.hardwareSetup,
    };

    const branches: Branch[] = [primaryBranch];
    (payload.extraBranches ?? []).forEach((extra, idx) => {
      if (extra.name.trim()) {
        branches.push({
          id: `${storeId}-branch-${idx + 2}`,
          name: extra.name.trim(),
          address: extra.location.trim(),
          phone: extra.phone.trim(),
          ...(extra.businessType ? { businessType: extra.businessType } : {}),
          employeeCount: extra.employeeCount,
          estimatedGoodsCount: extra.estimatedGoodsCount,
          ...(extra.weeklyTarget ? { weeklyTarget: extra.weeklyTarget } : {}),
          acceptedPaymentMethods:
            extra.acceptedPaymentMethods.length > 0
              ? extra.acceptedPaymentMethods
              : payload.acceptedPaymentMethods,
          ...(extra.acceptedMobileMoneyProviders
            ? { acceptedMobileMoneyProviders: extra.acceptedMobileMoneyProviders }
            : {}),
          ...(extra.inventoryStartMode
            ? { inventoryStartMode: extra.inventoryStartMode }
            : {}),
          ...(extra.hardwareSetup ? { hardwareSetup: extra.hardwareSetup } : {}),
        });
      }
    });

    const manager: ManagerProfile = {
      id: `${storeId}-mgr`,
      fullName: payload.managerName,
      contact: payload.contact,
      ...(payload.managerPhone ? { phone: payload.managerPhone } : {}),
      title: 'Manager',
      pin: payload.pin,
    };

    const storeConfig: StoreConfig = {
      storeName: payload.storeName,
      location: payload.location,
      ...(payload.businessType ? { businessType: payload.businessType } : {}),
      employeeCount: payload.employeeCount,
      estimatedGoodsCount: payload.estimatedGoodsCount,
      currency: payload.currency,
      ...(payload.weeklyTarget ? { weeklyTarget: payload.weeklyTarget } : {}),
      acceptedPaymentMethods: payload.acceptedPaymentMethods,
      ...(payload.acceptedMobileMoneyProviders
        ? { acceptedMobileMoneyProviders: payload.acceptedMobileMoneyProviders }
        : {}),
      inventoryStartMode: payload.inventoryStartMode,
      hardwareSetup: payload.hardwareSetup,
    };

    let workers: Worker[] = [];
    let products: Product[] = [];
    let sales: SaleRecord[] = [];
    let heldCarts: HeldCart[] = [];

    if (payload.workers && payload.workers.length > 0) {
      workers = payload.workers.map((w, idx) => ({
        id: `${storeId}-wrk-${idx + 1}`,
        fullName: w.fullName,
        branchId: branches[w.branchIndex]?.id ?? branch1Id,
        role: w.role,
        pin: w.pin,
        status: 'Active',
      }));
    } else if (payload.includeSampleData) {
      workers = SEED_WORKERS.map((w, idx) => ({
        ...w,
        id: `${storeId}-wrk-${idx + 1}`,
        branchId: branches[idx % branches.length]?.id ?? branches[0].id,
      }));
    }

    if (payload.includeSampleData) {
      products = SEED_PRODUCTS.map((p, idx) => {
        const stockByBranch: Record<string, number> = {};
        branches.forEach((b, bIdx) => {
          const branchWantsSample =
            (b.inventoryStartMode ?? payload.inventoryStartMode) === 'sample';
          if (branchWantsSample) {
            stockByBranch[b.id] =
              bIdx === 0
                ? p.stockByBranch['branch-downtown'] ?? 20
                : p.stockByBranch['branch-kisementi'] ?? 15;
          } else {
            stockByBranch[b.id] = 0;
          }
        });
        return {
          ...p,
          id: `${storeId}-prod-${idx + 1}`,
          stockByBranch,
        };
      });

      sales = createSeedSales().map((s, idx) => {
        const mappedBranch =
          branches.length > 1 && s.branchId === 'branch-kisementi'
            ? branches[1]
            : branches[0];
        const branchWorker = workers.find(
          (w) => w.branchId === mappedBranch.id
        );
        return {
          ...s,
          id: `${storeId}-sale-${idx + 1}`,
          branchId: mappedBranch.id,
          branchName: mappedBranch.name,
          ...(branchWorker
            ? { workerId: branchWorker.id, workerName: branchWorker.fullName }
            : {}),
        };
      });

      heldCarts = createSeedHeldCarts().map((hc, idx) => ({
        ...hc,
        id: `${storeId}-held-${idx + 1}`,
        branchId: branches[0].id,
      }));
    }

    const newStoreAssistants: AssistantManager[] = [];
    const newStoreAssignments = (payload.assistantAssignments ?? []).filter(
      (a) => a.storeId === 'NEW_STORE'
    );
    newStoreAssignments.forEach((assignment, idx) => {
      const targetBranchId =
        branches[assignment.branchIndex ?? 0]?.id ?? branch1Id;
      const matchedWorker = workers.find(
        (w) =>
          w.branchId === targetBranchId &&
          w.pin === assignment.pin &&
          w.fullName.trim().toLowerCase() ===
            assignment.fullName.trim().toLowerCase()
      );
      newStoreAssistants.push({
        id: `${storeId}-asst-${idx + 1}`,
        ...(matchedWorker
          ? { workerId: matchedWorker.id }
          : assignment.workerId
          ? { workerId: assignment.workerId }
          : {}),
        fullName: assignment.fullName,
        contact: assignment.contact,
        pin: assignment.pin,
        branchId: targetBranchId,
      });
    });

    const newStore: StoreWorkspace = {
      id: storeId,
      storeConfig,
      manager,
      assistantManagers: newStoreAssistants,
      branches,
      workers,
      products,
      sales,
      heldCarts,
      receiptCounter: 1046,
    };

    setPersisted((prev) => {
      const updatedExisting = prev.stores.map((st) => {
        const assignment = payload.assistantAssignments?.find(
          (a) => a.storeId === st.id
        );
        if (!assignment) return st;
        const asstRecord: AssistantManager = {
          id: `${st.id}-asst-${Date.now()}`,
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
      matchedStore?.assistantManagers?.find(
        (am) =>
          (am.workerId && am.workerId === worker.id) ||
          am.id === worker.id ||
          ((!am.branchId || am.branchId === branchId) &&
            am.pin === worker.pin &&
            am.fullName.trim().toLowerCase() ===
              worker.fullName.trim().toLowerCase())
      ) ?? null;

    setActiveStoreId(storeId);
    setActiveBranchId(branchId);
    setActiveWorkerId(worker.id);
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
      const linkedWorker = matchedStore?.workers.find(
        (w) =>
          w.id === assistantManager.workerId ||
          (w.branchId === branchId &&
            w.pin === assistantManager.pin &&
            w.fullName.trim().toLowerCase() ===
              assistantManager.fullName.trim().toLowerCase())
      );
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

  const handleLockTerminal = () => {
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setLoginRoleTab('worker');
    setScreen('lock');
  };

  const handleHoldCart = (items: CartItem[], note: string) => {
    const cashier =
      activeWorker ??
      (activeAssistant
        ? { id: activeAssistant.id, fullName: activeAssistant.fullName }
        : null);
    if (!cashier || items.length === 0) return;
    const newHeld: HeldCart = {
      id: `held-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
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
    changeDue,
  }: {
    items: CartItem[];
    paymentMethod: PaymentMethod;
    mobileMoneyProvider?: string;
    amountTendered: number;
    changeDue: number;
  }): SaleRecord => {
    const worker =
      activeWorker ??
      (activeAssistant
        ? {
            id: activeAssistant.id,
            fullName: activeAssistant.fullName,
          }
        : null) ??
      activeStore.workers[0] ?? {
        id: activeStore.manager.id,
        fullName: activeStore.manager.fullName,
      };

    const totalAmount = items.reduce(
      (sum, item) => sum + item.unitPrice * item.quantity,
      0
    );

    const receiptNumber = `POS-${activeStore.receiptCounter}`;
    const newSale: SaleRecord = {
      id: `sale-${Date.now()}`,
      receiptNumber,
      branchId: activeBranch.id,
      branchName: activeBranch.name,
      workerId: worker.id,
      workerName: worker.fullName,
      items: items.map((i) => ({
        productId: i.productId,
        name: i.name,
        unitPrice: i.unitPrice,
        quantity: i.quantity,
        subtotal: i.unitPrice * i.quantity,
        isUnlisted: i.isUnlisted,
      })),
      totalAmount,
      paymentMethod,
      ...(mobileMoneyProvider ? { mobileMoneyProvider } : {}),
      amountTendered,
      changeDue,
      createdAt: new Date().toISOString(),
    };

    const qtyByProductId: Record<string, number> = {};
    for (const item of items) {
      if (item.productId) {
        qtyByProductId[item.productId] =
          (qtyByProductId[item.productId] ?? 0) + item.quantity;
      }
    }

    updateActiveStore((store) => ({
      ...store,
      receiptCounter: store.receiptCounter + 1,
      sales: [newSale, ...store.sales],
      products: store.products.map((product) => {
        const soldQty = qtyByProductId[product.id];
        if (!soldQty) return product;
        const currentStock = product.stockByBranch[activeBranch.id] ?? 0;
        return {
          ...product,
          stockByBranch: {
            ...product.stockByBranch,
            [activeBranch.id]: Math.max(0, currentStock - soldQty),
          },
        };
      }),
    }));

    return newSale;
  };

  // Manager handlers
  const handleAddWorker = (
    workerData: Omit<Worker, 'id'>,
    targetStoreId?: string
  ) => {
    const storeIdToUpdate = targetStoreId || activeStore.id;
    const newWorker: Worker = {
      ...workerData,
      id: `wrk-${Date.now()}`,
    };
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((s) =>
        s.id === storeIdToUpdate
          ? { ...s, workers: [...s.workers, newWorker] }
          : s
      ),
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
      stores: prev.stores.map((s) =>
        s.id === storeIdToUpdate
          ? {
              ...s,
              workers: s.workers.map((w) =>
                w.id === workerId ? { ...w, ...patch } : w
              ),
            }
          : s
      ),
    }));
  };

  const handleAddProduct = (
    productData: Omit<Product, 'id'>,
    initialStockByScope?: Record<string, number>
  ) => {
    const baseTs = Date.now();
    const ownedIds = new Set(managerOwnedStores.map((s) => s.id));

    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((s) => {
        if (!initialStockByScope) {
          if (s.id !== activeStore.id) return s;
          const newProduct: Product = {
            ...productData,
            id: `prod-${baseTs}`,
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

        if (!hasScopeForStore && s.id !== activeStore.id) {
          return s;
        }

        const newProduct: Product = {
          ...productData,
          id:
            s.id === activeStore.id
              ? `prod-${baseTs}`
              : `prod-${baseTs}-${s.id}`,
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
    const freshDemo = createDemoStore();
    setPersisted((prev) => ({
      ...prev,
      stores: prev.stores.map((s) =>
        s.id === activeStore.id ? { ...freshDemo, id: activeStore.id } : s
      ),
    }));
  };

  const handleRegisterNewStoreFromDashboard = () => {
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
        const asstRecord: AssistantManager = {
          id: `${st.id}-asst-${Date.now()}`,
          ...(match.workerId ? { workerId: match.workerId } : {}),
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
        onLockTerminal={handleLockTerminal}
        onHoldCart={handleHoldCart}
        onDiscardHeldCart={handleDiscardHeldCart}
        onCompleteSale={handleCompleteSale}
      />
    );
  }

  if (screen === 'assistant' && activeAssistant) {
    const assistantWorkerProfile: Worker = activeWorker ?? {
      id: activeAssistant.id,
      fullName: activeAssistant.fullName,
      branchId: activeBranch.id,
      role: 'Supervisor',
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
          roleSubtitle="Assistant Mgr"
          headerCenter={assistantHeaderSwitcher}
          onLockTerminal={handleLockTerminal}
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
        currency={activeStore.storeConfig.currency}
        headerCenter={assistantHeaderSwitcher}
        onSignOut={handleLockTerminal}
      />
    );
  }

  if (screen === 'manager') {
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
        onSelectOwnedStore={(storeId) => {
          const target = persisted.stores.find((s) => s.id === storeId);
          setActiveStoreId(storeId);
          setActiveBranchId(target?.branches[0]?.id ?? null);
        }}
        onExitToTerminal={() => {
          setActiveAssistant(null);
          setLoginRoleTab('worker');
          setScreen('lock');
        }}
        onAddWorker={handleAddWorker}
        onUpdateWorker={handleUpdateWorker}
        onAddProduct={handleAddProduct}
        onUpdateProduct={handleUpdateProduct}
        onRestockProduct={handleRestockProduct}
        onResetDemoData={handleResetDemoData}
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
      hintStoreId={persisted.lastRegisteredStoreId}
      onUnlockWorker={handleUnlockWorker}
      onUnlockManager={handleUnlockManager}
      onGoToSignup={() => {
        setRegisteringUnderManager(false);
        setScreen('signup');
      }}
    />
  );
}
