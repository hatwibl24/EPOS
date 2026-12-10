import {
  ActivityLogEntry,
  ActivityLogType,
  AssistantManager,
  Branch,
  CartItem,
  CashDenominations,
  CreditEntry,
  HeldCart,
  ImportedProductSeed,
  ManagerProfile,
  PaymentMethod,
  Product,
  RefundLineItem,
  SalePaymentSplit,
  SaleRecord,
  SaleRefundRecord,
  Shift,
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
  createSeedActivityLog,
  createSeedApprovals,
  createSeedCashMovements,
  createSeedCreditEntries,
  createSeedCreditRepayments,
  createSeedCustomers,
  createSeedHandoverNotes,
  createSeedHeldCarts,
  createSeedItemRequests,
  createSeedRestockRequests,
  createSeedSales,
  createSeedShifts,
  createSeedStockCounts,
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

export function getSaleRefundedTotal(sale: Pick<SaleRecord, 'refunds'>): number {
  return (sale.refunds ?? []).reduce((sum, r) => sum + r.totalRefunded, 0);
}

export function getSaleNetTotal(
  sale: Pick<SaleRecord, 'totalAmount' | 'status' | 'refunds'>
): number {
  if (sale.status === 'Voided') return 0;
  return Math.max(0, sale.totalAmount - getSaleRefundedTotal(sale));
}

export function getSalePaymentAllocations(
  sale: Pick<
    SaleRecord,
    'totalAmount' | 'paymentMethod' | 'mobileMoneyProvider' | 'splitPayments' | 'status' | 'refunds'
  >
): SalePaymentSplit[] {
  if (sale.status === 'Voided') return [];
  const netTotal = getSaleNetTotal(sale);
  if (netTotal <= 0) return [];

  if (sale.splitPayments && sale.splitPayments.length > 0) {
    const rawSum = sale.splitPayments.reduce((sum, p) => sum + p.amount, 0);
    if (rawSum <= 0) return [];
    const ratio = netTotal / rawSum;
    return sale.splitPayments.map((p) => ({
      ...p,
      amount: Math.round(p.amount * ratio),
    }));
  }

  return [
    {
      method: sale.paymentMethod,
      ...(sale.mobileMoneyProvider ? { mobileMoneyProvider: sale.mobileMoneyProvider } : {}),
      amount: netTotal,
    },
  ];
}

export function getSaleCostTotal(
  sale: Pick<SaleRecord, 'items' | 'status' | 'refunds'>,
  productsById: Map<string, Product>
): number {
  if (sale.status === 'Voided') return 0;
  const refundedQtyByKey = new Map<string, number>();
  for (const rf of sale.refunds ?? []) {
    for (const item of rf.items) {
      const key = item.productId ?? `name:${item.name}`;
      refundedQtyByKey.set(key, (refundedQtyByKey.get(key) ?? 0) + item.quantity);
    }
  }
  return sale.items.reduce((sum, item) => {
    const key = item.productId ?? `name:${item.name}`;
    const refundedQty = refundedQtyByKey.get(key) ?? 0;
    const netQty = Math.max(0, item.quantity - refundedQty);
    if (refundedQty > 0) {
      refundedQtyByKey.set(key, Math.max(0, refundedQty - item.quantity));
    }
    const prod = item.productId ? productsById.get(item.productId) : undefined;
    const unitCost = prod ? prod.costPrice : Math.round(item.unitPrice * 0.72);
    return sum + unitCost * netQty;
  }, 0);
}

export function validateUniqueBarcode(
  products: Product[],
  rawBarcode: string | undefined,
  excludeProductId?: string
): { ok: true; normalized?: string } | { ok: false; error: string } {
  const clean = (rawBarcode ?? '').trim();
  if (!clean) return { ok: true, normalized: undefined };
  const duplicate = products.find(
    (p) =>
      p.id !== excludeProductId &&
      (p.barcode ?? '').trim().toLowerCase() === clean.toLowerCase()
  );
  if (duplicate) {
    return {
      ok: false,
      error: `Barcode ${clean} is already assigned to ${duplicate.name}.`,
    };
  }
  return { ok: true, normalized: clean };
}

export function computeDenominationsTotal(d: CashDenominations): number {
  return (
    Math.max(0, Math.floor(d.n50000 || 0)) * 50000 +
    Math.max(0, Math.floor(d.n20000 || 0)) * 20000 +
    Math.max(0, Math.floor(d.n10000 || 0)) * 10000 +
    Math.max(0, Math.floor(d.n5000 || 0)) * 5000 +
    Math.max(0, Math.floor(d.n2000 || 0)) * 2000 +
    Math.max(0, Math.floor(d.n1000 || 0)) * 1000 +
    Math.max(0, Math.round(d.coins || 0))
  );
}

export function computeShiftLiveSummary(
  shift: Shift,
  store: Pick<
    StoreWorkspace,
    'sales' | 'cashMovements' | 'creditRepayments' | 'expenses'
  >
): {
  cashSales: number;
  momoSales: number;
  cardSales: number;
  creditSales: number;
  cashRefunds: number;
  cashDrops: number;
  pettyCash: number;
  cashRepayments: number;
  cashExpenses: number;
  expectedCash: number;
} {
  if (shift.status !== 'Open') {
    return {
      cashSales: shift.cashSales,
      momoSales: shift.momoSales,
      cardSales: shift.cardSales,
      creditSales: shift.creditSales,
      cashRefunds: shift.cashRefunds,
      cashDrops: shift.cashDrops,
      pettyCash: shift.pettyCash,
      cashRepayments: 0,
      cashExpenses: 0,
      expectedCash: shift.expectedCash,
    };
  }

  const startMs = new Date(shift.openedAt).getTime();
  const endMs = shift.closedAt ? new Date(shift.closedAt).getTime() : Date.now() + 60000;

  let cashSales = 0;
  let momoSales = 0;
  let cardSales = 0;
  let creditSales = 0;
  let cashRefunds = 0;

  for (const sale of store.sales) {
    if (sale.branchId !== shift.branchId) continue;
    const tMs = new Date(sale.createdAt).getTime();
    const belongsToShift =
      sale.shiftId === shift.id ||
      (!sale.shiftId && tMs >= startMs && tMs <= endMs && sale.workerId === shift.workerId);
    if (!belongsToShift) continue;

    if (sale.status !== 'Voided') {
      if (sale.splitPayments && sale.splitPayments.length > 0) {
        for (const sp of sale.splitPayments) {
          if (sp.method === 'Cash') cashSales += sp.amount;
          else if (sp.method === 'Mobile Money') momoSales += sp.amount;
          else if (sp.method === 'Card') cardSales += sp.amount;
          else if (sp.method === 'Credit') creditSales += sp.amount;
        }
      } else {
        if (sale.paymentMethod === 'Cash') cashSales += sale.totalAmount;
        else if (sale.paymentMethod === 'Mobile Money') momoSales += sale.totalAmount;
        else if (sale.paymentMethod === 'Card') cardSales += sale.totalAmount;
        else if (sale.paymentMethod === 'Credit') creditSales += sale.totalAmount;
      }
    }

    for (const rf of sale.refunds ?? []) {
      const rfMs = new Date(rf.createdAt).getTime();
      if (rf.method === 'Cash' && rfMs >= startMs && rfMs <= endMs) {
        cashRefunds += rf.totalRefunded;
      }
    }
  }

  let cashDrops = 0;
  let pettyCash = 0;
  for (const mv of store.cashMovements ?? []) {
    if (mv.shiftId !== shift.id) continue;
    if (mv.type === 'Cash Drop') cashDrops += mv.amount;
    else pettyCash += mv.amount;
  }

  let cashRepayments = 0;
  for (const rep of store.creditRepayments ?? []) {
    if (rep.branchId !== shift.branchId) continue;
    const rMs = new Date(rep.createdAt).getTime();
    if ((rep.shiftId === shift.id || (!rep.shiftId && rMs >= startMs && rMs <= endMs)) && rep.method === 'Cash') {
      cashRepayments += rep.amount;
    }
  }

  let cashExpenses = 0;
  for (const exp of store.expenses ?? []) {
    if (exp.branchId !== shift.branchId || exp.paidFrom !== 'Cash Drawer') continue;
    const eMs = new Date(exp.createdAt).getTime();
    if (eMs >= startMs && eMs <= endMs) {
      cashExpenses += exp.amount;
    }
  }

  const expectedCash = Math.max(
    0,
    shift.openingFloat +
      cashSales +
      cashRepayments -
      cashRefunds -
      cashDrops -
      pettyCash -
      cashExpenses
  );

  return {
    cashSales,
    momoSales,
    cardSales,
    creditSales,
    cashRefunds,
    cashDrops,
    pettyCash,
    cashRepayments,
    cashExpenses,
    expectedCash,
  };
}

export function createActivityEntry(params: {
  branchId: string;
  branchName?: string;
  type: ActivityLogType;
  actorId: string;
  actorName: string;
  actorRole: WorkerRole;
  summary: string;
  details?: string;
}): ActivityLogEntry {
  return {
    id: createUniqueId('act'),
    ...params,
    createdAt: new Date().toISOString(),
  };
}

export function applySaleToStoreWorkspace(
  store: StoreWorkspace,
  params: {
    branch: Branch;
    worker: { id: string; fullName: string; role?: WorkerRole };
    items: CartItem[];
    paymentMethod: PaymentMethod;
    mobileMoneyProvider?: string;
    splitPayments?: SalePaymentSplit[];
    amountTendered: number;
    customer?: { id: string; name: string } | null;
    shiftId?: string;
    offlineQueued?: boolean;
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

  const cleanSplits = (params.splitPayments ?? []).filter((sp) => sp.amount > 0);
  if (cleanSplits.length > 0) {
    const splitSum = cleanSplits.reduce((s, p) => s + Math.round(p.amount), 0);
    if (splitSum < totalAmount) {
      throw new Error('Split payments must cover the grand total.');
    }
  }

  const creditAmount =
    cleanSplits.length > 0
      ? cleanSplits
          .filter((sp) => sp.method === 'Credit')
          .reduce((s, p) => s + Math.round(p.amount), 0)
      : params.paymentMethod === 'Credit'
      ? totalAmount
      : 0;

  if (creditAmount > 0 && !params.customer) {
    throw new Error('Select or add a customer for credit sales.');
  }

  const canonicalWorkerId = resolveCanonicalStaffId(
    params.worker.id,
    store.workers,
    store.assistantManagers ?? []
  );

  const { receiptNumber, nextCounter } = getNextReceiptNumber(store);
  const nowIso = params.createdAt ?? new Date().toISOString();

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
    paymentMethod: cleanSplits[0]?.method ?? params.paymentMethod,
    ...(cleanSplits.length === 0 && params.paymentMethod === 'Mobile Money' && params.mobileMoneyProvider
      ? { mobileMoneyProvider: params.mobileMoneyProvider }
      : {}),
    ...(cleanSplits.length > 0 ? { splitPayments: cleanSplits } : {}),
    amountTendered: safeTendered,
    changeDue,
    createdAt: nowIso,
    status: 'Completed',
    ...(params.customer
      ? { customerId: params.customer.id, customerName: params.customer.name }
      : {}),
    ...(params.shiftId ? { shiftId: params.shiftId } : {}),
    ...(params.offlineQueued ? { offlineQueued: true } : {}),
  };

  const qtyByProductId: Record<string, number> = {};
  for (const item of sale.items) {
    if (item.productId) {
      qtyByProductId[item.productId] =
        (qtyByProductId[item.productId] ?? 0) + item.quantity;
    }
  }

  const nextCreditEntries = [...(store.creditEntries ?? [])];
  if (creditAmount > 0 && params.customer) {
    const newCredit: CreditEntry = {
      id: createUniqueId('cred'),
      customerId: params.customer.id,
      customerName: params.customer.name,
      branchId: params.branch.id,
      saleId: sale.id,
      receiptNumber: sale.receiptNumber,
      amount: creditAmount,
      paidAmount: 0,
      balance: creditAmount,
      createdAt: nowIso,
    };
    nextCreditEntries.unshift(newCredit);
  }

  const actEntry = createActivityEntry({
    branchId: params.branch.id,
    branchName: params.branch.name,
    type: 'sale',
    actorId: canonicalWorkerId,
    actorName: params.worker.fullName,
    actorRole: params.worker.role ?? 'Cashier',
    summary: `Completed sale ${sale.receiptNumber} (${totalAmount.toLocaleString()} via ${
      cleanSplits.length > 1
        ? cleanSplits.map((s) => s.method).join(' + ')
        : sale.mobileMoneyProvider ?? sale.paymentMethod
    })`,
    details: params.offlineQueued ? 'Queued offline' : undefined,
  });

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
    creditEntries: nextCreditEntries,
    activityLog: [actEntry, ...(store.activityLog ?? [])].slice(0, 250),
    ...(params.offlineQueued
      ? { offlineQueue: [sale, ...(store.offlineQueue ?? [])] }
      : {}),
  };

  return { updatedStore, sale };
}

export function applyVoidOrRefundToStoreWorkspace(
  store: StoreWorkspace,
  params: {
    saleId: string;
    type: 'void' | 'refund';
    items: RefundLineItem[];
    method: PaymentMethod;
    reason: string;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
    approvedBy: { id: string; name: string; role: WorkerRole };
  }
): StoreWorkspace {
  if (
    params.approvedBy.role !== 'Manager' &&
    params.approvedBy.role !== 'Assistant Manager'
  ) {
    throw new Error('Manager or Assistant Manager approval is required.');
  }
  const canonicalRequester = resolveCanonicalStaffId(
    params.requestedBy.id,
    store.workers,
    store.assistantManagers ?? []
  );
  const canonicalApprover = resolveCanonicalStaffId(
    params.approvedBy.id,
    store.workers,
    store.assistantManagers ?? []
  );
  if (
    params.requestedBy.role === 'Cashier' &&
    (canonicalRequester === canonicalApprover ||
      params.requestedBy.id === params.approvedBy.id)
  ) {
    throw new Error('Cashiers cannot approve their own void or refund.');
  }

  const targetSale = store.sales.find((s) => s.id === params.saleId);
  if (!targetSale) {
    throw new Error('Sale not found.');
  }
  if (targetSale.status === 'Voided') {
    throw new Error('This sale is already voided.');
  }

  const refundTotal =
    params.type === 'void'
      ? getSaleNetTotal(targetSale)
      : params.items.reduce((sum, i) => sum + i.subtotal, 0);

  if (refundTotal <= 0) {
    throw new Error('Select at least one item to refund or void.');
  }

  const nowIso = new Date().toISOString();
  const restoreByProductId: Record<string, number> = {};
  const itemsToRestore =
    params.type === 'void'
      ? targetSale.items.map((item) => {
          const alreadyRefunded = (targetSale.refunds ?? []).reduce(
            (s, rf) =>
              s +
              rf.items
                .filter(
                  (ri) =>
                    ri.productId === item.productId && ri.name === item.name
                )
                .reduce((rs, ri) => rs + ri.quantity, 0),
            0
          );
          const rem = Math.max(0, item.quantity - alreadyRefunded);
          return { ...item, quantity: rem, subtotal: rem * item.unitPrice };
        })
      : params.items;

  for (const item of itemsToRestore) {
    if (item.productId && item.quantity > 0) {
      restoreByProductId[item.productId] =
        (restoreByProductId[item.productId] ?? 0) + item.quantity;
    }
  }

  const refundRecord: SaleRefundRecord = {
    id: createUniqueId('ref'),
    receiptNumber: targetSale.receiptNumber,
    items: itemsToRestore.filter((i) => i.quantity > 0),
    totalRefunded: refundTotal,
    method: params.method,
    reason: params.reason,
    ...(params.note ? { note: params.note } : {}),
    requestedById: params.requestedBy.id,
    requestedByName: params.requestedBy.name,
    approvedById: params.approvedBy.id,
    approvedByName: params.approvedBy.name,
    createdAt: nowIso,
  };

  const nextRefunds = [...(targetSale.refunds ?? []), refundRecord];
  const totalRefundedAfter = nextRefunds.reduce(
    (sum, r) => sum + r.totalRefunded,
    0
  );
  const nextStatus =
    params.type === 'void' || totalRefundedAfter >= targetSale.totalAmount
      ? 'Voided'
      : 'Partially Refunded';

  const actEntry = createActivityEntry({
    branchId: targetSale.branchId,
    branchName: targetSale.branchName,
    type: nextStatus === 'Voided' ? 'void' : 'refund',
    actorId: params.approvedBy.id,
    actorName: params.approvedBy.name,
    actorRole: params.approvedBy.role,
    summary:
      nextStatus === 'Voided'
        ? `Voided sale ${targetSale.receiptNumber} (${refundTotal.toLocaleString()})`
        : `Refunded ${refundTotal.toLocaleString()} on ${targetSale.receiptNumber}`,
    details: `${params.reason} · Requested by ${params.requestedBy.name}`,
  });

  return {
    ...store,
    sales: store.sales.map((s) =>
      s.id !== targetSale.id
        ? s
        : {
            ...s,
            status: nextStatus,
            refunds: nextRefunds,
            ...(nextStatus === 'Voided'
              ? {
                  voidedAt: nowIso,
                  voidedBy: params.approvedBy.name,
                  voidReason: params.reason,
                  ...(params.note ? { voidNote: params.note } : {}),
                }
              : {}),
          }
    ),
    products: store.products.map((product) => {
      const addBack = restoreByProductId[product.id];
      if (!addBack) return product;
      return {
        ...product,
        stockByBranch: {
          ...product.stockByBranch,
          [targetSale.branchId]: Math.max(
            0,
            (product.stockByBranch[targetSale.branchId] ?? 0) + addBack
          ),
        },
      };
    }),
    creditEntries: (store.creditEntries ?? []).map((ce) => {
      if (ce.saleId !== targetSale.id) return ce;
      const nextBal = Math.max(0, ce.balance - refundTotal);
      return {
        ...ce,
        balance: nextBal,
        ...(nextBal === 0 ? { settledAt: nowIso } : {}),
      };
    }),
    activityLog: [actEntry, ...(store.activityLog ?? [])].slice(0, 250),
  };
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
      storePhone: primaryBranch.phone,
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
    shifts: createSeedShifts(),
    cashMovements: createSeedCashMovements(),
    approvals: createSeedApprovals(),
    customers: createSeedCustomers(),
    creditEntries: createSeedCreditEntries(),
    creditRepayments: createSeedCreditRepayments(),
    restockRequests: createSeedRestockRequests(),
    itemRequests: createSeedItemRequests(),
    stockCounts: createSeedStockCounts(),
    handoverNotes: createSeedHandoverNotes(),
    activityLog: createSeedActivityLog(),
    offlineQueue: [],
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
            ...(item.barcode ? { barcode: item.barcode } : {}),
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
    shifts: [],
    cashMovements: [],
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
}
