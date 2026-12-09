import {
  AssistantManager,
  Branch,
  CartItem,
  HeldCart,
  ImportedProductSeed,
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
  SEED_BRANCHES,
  SEED_MANAGER,
  SEED_PRODUCTS,
  SEED_STORE_CONFIG,
  SEED_WORKERS,
  createSeedHeldCarts,
  createSeedSales,
} from '../data/seedData';

let idSequence = 0;

export function createUniqueId(prefix: string): string {
  idSequence = (idSequence + 1) % 100000;
  const rand =
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${idSequence}-${rand}`;
}

export function sortSalesNewestFirst<T extends { createdAt: string; receiptNumber?: string }>(
  list: T[]
): T[] {
  return [...list].sort((a, b) => {
    const tA = new Date(a.createdAt).getTime();
    const tB = new Date(b.createdAt).getTime();
    const safeA = Number.isFinite(tA) ? tA : 0;
    const safeB = Number.isFinite(tB) ? tB : 0;
    if (safeB !== safeA) return safeB - safeA;
    return (b.receiptNumber ?? '').localeCompare(a.receiptNumber ?? '');
  });
}

export function extractReceiptSequence(receiptNumber: string): number {
  const match = /(\d+)$/.exec(receiptNumber.trim());
  if (!match) return 0;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function getNextReceiptNumber(store: StoreWorkspace): {
  receiptNumber: string;
  nextCounter: number;
} {
  const maxExisting = store.sales.reduce(
    (max, sale) => Math.max(max, extractReceiptSequence(sale.receiptNumber)),
    0
  );
  const currentNum = Math.max(1001, store.receiptCounter || 1001, maxExisting + 1);
  return {
    receiptNumber: `POS-${currentNum}`,
    nextCounter: currentNum + 1,
  };
}

export function areSameStaffMember(
  worker: Pick<Worker, 'id' | 'branchId' | 'fullName' | 'pin'>,
  assistant: Pick<AssistantManager, 'id' | 'workerId' | 'branchId' | 'fullName' | 'pin'>
): boolean {
  if (assistant.workerId && assistant.workerId === worker.id) return true;
  if (assistant.id === worker.id) return true;
  const sameBranch = !assistant.branchId || assistant.branchId === worker.branchId;
  return (
    sameBranch &&
    assistant.fullName.trim().toLowerCase() === worker.fullName.trim().toLowerCase() &&
    assistant.pin === worker.pin
  );
}

export function resolveLinkedWorker(
  assistant: AssistantManager,
  workers: Worker[],
  branchId?: string
): Worker | null {
  return (
    workers.find((w) =>
      assistant.workerId
        ? w.id === assistant.workerId
        : areSameStaffMember(w, {
            ...assistant,
            branchId: assistant.branchId || branchId || w.branchId,
          })
    ) ?? null
  );
}

export function resolveCanonicalStaffId(
  rawStaffId: string,
  workers: Worker[],
  assistantManagers: AssistantManager[] = []
): string {
  const directWorker = workers.find((w) => w.id === rawStaffId);
  if (directWorker) return directWorker.id;

  const matchedAssistant = assistantManagers.find(
    (am) => am.id === rawStaffId || am.workerId === rawStaffId
  );
  if (matchedAssistant) {
    const linked = resolveLinkedWorker(matchedAssistant, workers);
    if (linked) return linked.id;
    return matchedAssistant.id;
  }

  return rawStaffId;
}

export function isSaleAttributedToWorker(
  sale: Pick<SaleRecord, 'workerId'>,
  worker: Pick<Worker, 'id' | 'branchId' | 'fullName' | 'pin'>,
  assistantManagers: AssistantManager[] = []
): boolean {
  if (sale.workerId === worker.id) return true;

  for (const am of assistantManagers) {
    if (areSameStaffMember(worker, am)) {
      if (sale.workerId === am.id) return true;
      if (am.workerId && sale.workerId === am.workerId) return true;
    }
  }
  return false;
}

export function validateCartStockForBranch(
  items: CartItem[],
  products: Product[],
  branchId: string
): { ok: true } | { ok: false; error: string } {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: 'Cart is empty.' };
  }

  const requiredByProductId = new Map<string, { name: string; qty: number }>();
  for (const item of items) {
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      return { ok: false, error: `Invalid quantity for ${item.name}.` };
    }
    if (!Number.isFinite(item.unitPrice) || item.unitPrice <= 0) {
      return { ok: false, error: `Invalid price for ${item.name}.` };
    }
    if (item.productId) {
      const prev = requiredByProductId.get(item.productId) ?? {
        name: item.name,
        qty: 0,
      };
      prev.qty += item.quantity;
      requiredByProductId.set(item.productId, prev);
    }
  }

  for (const [productId, req] of requiredByProductId.entries()) {
    const product = products.find((p) => p.id === productId);
    const available = product ? Math.max(0, product.stockByBranch[branchId] ?? 0) : 0;
    if (req.qty > available) {
      return {
        ok: false,
        error:
          available <= 0
            ? `${req.name} is out of stock.`
            : `Only ${available} ${available === 1 ? 'unit' : 'units'} of ${req.name} available.`,
      };
    }
  }

  return { ok: true };
}

export function computeVerifiedTotals(
  items: CartItem[],
  amountTendered: number
): { totalAmount: number; safeTendered: number; changeDue: number } {
  const totalAmount = items.reduce(
    (sum, item) => sum + Math.round(item.unitPrice) * Math.floor(item.quantity),
    0
  );
  const safeTendered = Math.max(0, Math.round(amountTendered));
  const changeDue = Math.max(0, safeTendered - totalAmount);
  return { totalAmount, safeTendered, changeDue };
}

export function applySaleToStoreWorkspace(
  store: StoreWorkspace,
  params: {
    branch: Branch;
    worker: { id: string; fullName: string };
    items: CartItem[];
    paymentMethod: PaymentMethod;
    mobileMoneyProvider?: string;
    amountTendered: number;
    createdAt?: string;
  }
): { updatedStore: StoreWorkspace; sale: SaleRecord } {
  const stockCheck = validateCartStockForBranch(
    params.items,
    store.products,
    params.branch.id
  );
  if (!stockCheck.ok) {
    throw new Error(stockCheck.error);
  }

  const { totalAmount, safeTendered, changeDue } = computeVerifiedTotals(
    params.items,
    params.amountTendered
  );

  if (totalAmount <= 0) {
    throw new Error('Sale total must be greater than zero.');
  }
  if (safeTendered < totalAmount) {
    throw new Error('Amount paid cannot be less than the total amount.');
  }

  const canonicalWorkerId = resolveCanonicalStaffId(
    params.worker.id,
    store.workers,
    store.assistantManagers ?? []
  );

  const { receiptNumber, nextCounter } = getNextReceiptNumber(store);

  const sale: SaleRecord = {
    id: createUniqueId('sale'),
    receiptNumber,
    branchId: params.branch.id,
    branchName: params.branch.name,
    workerId: canonicalWorkerId,
    workerName: params.worker.fullName,
    items: params.items.map((i) => {
      const unitPrice = Math.round(i.unitPrice);
      const quantity = Math.floor(i.quantity);
      return {
        productId: i.productId,
        name: i.name,
        unitPrice,
        quantity,
        subtotal: unitPrice * quantity,
        isUnlisted: i.isUnlisted,
      };
    }),
    totalAmount,
    paymentMethod: params.paymentMethod,
    ...(params.paymentMethod === 'Mobile Money' && params.mobileMoneyProvider
      ? { mobileMoneyProvider: params.mobileMoneyProvider }
      : {}),
    amountTendered: safeTendered,
    changeDue,
    createdAt: params.createdAt ?? new Date().toISOString(),
  };

  const qtyByProductId: Record<string, number> = {};
  for (const item of sale.items) {
    if (item.productId) {
      qtyByProductId[item.productId] =
        (qtyByProductId[item.productId] ?? 0) + item.quantity;
    }
  }

  const updatedStore: StoreWorkspace = {
    ...store,
    receiptCounter: nextCounter,
    sales: sortSalesNewestFirst([sale, ...store.sales]),
    products: store.products.map((product) => {
      const soldQty = qtyByProductId[product.id];
      if (!soldQty) return product;
      const currentStock = Math.max(0, product.stockByBranch[params.branch.id] ?? 0);
      return {
        ...product,
        stockByBranch: {
          ...product.stockByBranch,
          [params.branch.id]: Math.max(0, currentStock - soldQty),
        },
      };
    }),
  };

  return { updatedStore, sale };
}

export function createDemoStore(): StoreWorkspace {
  const primaryBranch = SEED_BRANCHES[0];
  const branchWorkers = SEED_WORKERS.filter((w) => w.branchId === primaryBranch.id);
  const demoSales = sortSalesNewestFirst(
    createSeedSales()
      .filter((s) => s.branchId === primaryBranch.id)
      .map((s, idx, arr) => ({
        ...s,
        receiptNumber: `POS-${1000 + (arr.length - idx)}`,
      }))
  );
  const nextCounter = 1001 + demoSales.length;

  return {
    id: 'store-demo',
    storeConfig: {
      ...SEED_STORE_CONFIG,
      storeName: primaryBranch.name,
      location: primaryBranch.address,
      employeeCount: branchWorkers.length,
    },
    manager: SEED_MANAGER,
    assistantManagers: [],
    branches: [primaryBranch],
    workers: branchWorkers,
    products: SEED_PRODUCTS.map((p) => ({
      ...p,
      stockByBranch: {
        [primaryBranch.id]: p.stockByBranch[primaryBranch.id] ?? 20,
      },
    })),
    sales: demoSales,
    expenses: [],
    heldCarts: createSeedHeldCarts().filter((h) => h.branchId === primaryBranch.id),
    receiptCounter: nextCounter,
  };
}

export interface NewStoreRegistrationInput {
  managerName: string;
  contact: string;
  managerPhone?: string;
  pin: string;
  storeName: string;
  location: string;
  businessType?: string;
  phone: string;
  employeeCount: number;
  estimatedGoodsCount: number;
  currency: string;
  weeklyTarget?: number;
  acceptedPaymentMethods: PaymentMethod[];
  acceptedMobileMoneyProviders?: ('MTN MoMo' | 'Airtel Money')[];
  inventoryStartMode: 'sample' | 'manual' | 'import';
  importedProducts?: ImportedProductSeed[];
  hardwareSetup: {
    cameraBarcodeScanner: boolean;
    thermalPrinter: boolean;
  };
  includeSampleData: boolean;
  extraBranches?: Array<{
    name: string;
    location: string;
    phone: string;
    businessType?: string;
    employeeCount: number;
    estimatedGoodsCount: number;
    weeklyTarget?: number;
    acceptedPaymentMethods: PaymentMethod[];
    acceptedMobileMoneyProviders?: ('MTN MoMo' | 'Airtel Money')[];
    inventoryStartMode?: 'sample' | 'manual' | 'import';
    importedProducts?: ImportedProductSeed[];
    hardwareSetup?: {
      cameraBarcodeScanner: boolean;
      thermalPrinter: boolean;
    };
  }>;
  workers?: Array<{
    fullName: string;
    branchIndex: number;
    role: WorkerRole;
    pin: string;
  }>;
  assistantAssignments?: Array<{
    storeId: string;
    branchId: string;
    branchIndex?: number;
    mode: 'existing_worker' | 'new';
    workerId?: string;
    fullName: string;
    contact: string;
    pin: string;
  }>;
}

export function buildNewStoreWorkspace(
  payload: NewStoreRegistrationInput,
  storeId: string = createUniqueId('store')
): StoreWorkspace {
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
    ...(payload.phone ? { storePhone: payload.phone } : {}),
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
  if (payload.workers !== undefined) {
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

  const productMap = new Map<string, Product>();
  let prodSeq = 1;

  branches.forEach((b, bIdx) => {
    const branchMode = b.inventoryStartMode ?? payload.inventoryStartMode;
    const branchImported =
      bIdx === 0
        ? payload.importedProducts
        : payload.extraBranches?.[bIdx - 1]?.importedProducts;

    if (branchMode === 'import' && branchImported && branchImported.length > 0) {
      for (const item of branchImported) {
        const key = item.name.trim().toLowerCase();
        const existing = productMap.get(key);
        if (existing) {
          existing.stockByBranch[b.id] =
            (existing.stockByBranch[b.id] ?? 0) + item.stock;
        } else {
          productMap.set(key, {
            id: `${storeId}-prod-${prodSeq++}`,
            name: item.name.trim(),
            category: item.category.trim() || 'General',
            costPrice: item.costPrice,
            sellingPrice: item.sellingPrice,
            isQuickPick: item.isQuickPick,
            lowStockThreshold: item.lowStockThreshold,
            stockByBranch: {
              [b.id]: item.stock,
            },
          });
        }
      }
    } else if (branchMode === 'sample' || (payload.includeSampleData && branchMode !== 'manual' && branchMode !== 'import')) {
      for (const p of SEED_PRODUCTS) {
        const key = p.name.trim().toLowerCase();
        const sampleQty =
          bIdx === 0
            ? p.stockByBranch['branch-downtown'] ?? 20
            : p.stockByBranch['branch-kisementi'] ?? 15;
        const existing = productMap.get(key);
        if (existing) {
          existing.stockByBranch[b.id] = sampleQty;
        } else {
          productMap.set(key, {
            ...p,
            id: `${storeId}-prod-${prodSeq++}`,
            stockByBranch: {
              [b.id]: sampleQty,
            },
          });
        }
      }
    }
  });

  const products: Product[] = Array.from(productMap.values()).map((product) => {
    const completeStock: Record<string, number> = {};
    for (const b of branches) {
      completeStock[b.id] = product.stockByBranch[b.id] ?? 0;
    }
    return {
      ...product,
      stockByBranch: completeStock,
    };
  });

  // Brand-new registered stores MUST always start with zero sales, zero held carts,
  // and receiptCounter at 1001. Never inject fake sales or held carts into new stores.
  const sales: SaleRecord[] = [];
  const heldCarts: HeldCart[] = [];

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

  return {
    id: storeId,
    storeConfig,
    manager,
    assistantManagers: newStoreAssistants,
    branches,
    workers,
    products,
    sales,
    expenses: [],
    heldCarts,
    receiptCounter: 1001,
  };
}
