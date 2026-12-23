import type {
  ActivityLogEntry,
  ApprovalRequest,
  PaymentMethod,
  Product,
  SaleRecord,
  Shift,
  StoreWorkspace,
  WorkerRole,
} from '../types/pos';
import type { CloudOpsStoreOverlay } from './cloudWorkspaceAdapter';

/**
 * Store data lives in the database. The app keeps a copy to draw the screen:
 * - every change is sent as one operation with its own id (safe to resend);
 * - operations wait in an outbox on this device until the server confirms them;
 * - the copy is refreshed from the database, which always wins.
 */

export type OpAuth = { kind: 'manager'; userId: string } | { kind: 'worker'; workerId: string };

export interface StoreOp {
  opId: string;
  storeId: string;
  kind: string;
  data: Record<string, unknown>;
  auth: OpAuth;
  approvalToken?: string;
  queuedAt: string;
}

export interface SyncTransport {
  send(op: StoreOp): Promise<Record<string, unknown>>;
  snapshot(storeId: string, version: number | null): Promise<StoreSnapshot | { unchanged: true; version: number }>;
}

/** Error with an HTTP status; 0 / 408 / 429 / 5xx mean "try again later". */
export function isRetryable(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status !== 'number' || status === 0 || status === 408 || status === 429 || status >= 500;
}

// ---------------------------------------------------------------------------
// Outbox (localStorage; shared by every tab of this browser)
// ---------------------------------------------------------------------------
const OUTBOX_KEY = 'pos_outbox_v1';
const FAILED_KEY = 'pos_outbox_failed_v1';

function readList(key: string): StoreOp[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown;
    return Array.isArray(parsed) ? (parsed as StoreOp[]) : [];
  } catch {
    return [];
  }
}

export const readOutbox = () => readList(OUTBOX_KEY);
export const readFailedOps = () => readList(FAILED_KEY);

/** Throws when the device cannot store it, so nothing is lost silently. */
function writeOutbox(ops: StoreOp[]): void {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(ops));
}

function removeFromOutbox(opId: string): void {
  writeOutbox(readOutbox().filter((op) => op.opId !== opId));
}

function keepFailed(op: StoreOp): void {
  try {
    localStorage.setItem(FAILED_KEY, JSON.stringify([...readFailedOps(), op].slice(-200)));
  } catch {
    // The user is told about the failure either way.
  }
}

// ---------------------------------------------------------------------------
// Database snapshot -> app shapes
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
export interface StoreSnapshot {
  version: number;
  products: Row[];
  sales: Row[];
  shifts: Row[];
  approvals: Row[];
  customers: Row[];
  creditEntries: Row[];
  creditRepayments: Row[];
  expenses: Row[];
  activity: Row[];
}

const METHOD_OUT: Record<PaymentMethod, string> = {
  Cash: 'cash',
  'Mobile Money': 'mobile_money',
  Card: 'card',
  Credit: 'credit',
};
const METHOD_IN: Record<string, PaymentMethod> = {
  cash: 'Cash',
  mobile_money: 'Mobile Money',
  card: 'Card',
  credit: 'Credit',
};
const num = (v: unknown) => Number(v ?? 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const opt = <K extends string>(key: K, v: unknown) => (v === null || v === undefined || v === '' ? {} : { [key]: v });
const rows = (v: unknown) => (Array.isArray(v) ? (v as Row[]) : []);

export function snapshotToOverlay(
  snap: StoreSnapshot,
  branches: Array<{ id: string; name: string }>
): Partial<CloudOpsStoreOverlay> {
  const branchName = (id: unknown) => branches.find((b) => b.id === id)?.name ?? '';

  const products = snap.products.map((p) => {
    const stock = (p.stock ?? {}) as Record<string, unknown>;
    return {
      id: str(p.id),
      name: str(p.name),
      category: str(p.category),
      ...opt('barcode', p.barcode),
      costPrice: num(p.costPrice),
      sellingPrice: num(p.sellingPrice),
      isQuickPick: Boolean(p.isQuickPick),
      lowStockThreshold: num(p.lowStockThreshold),
      stockByBranch: Object.fromEntries(branches.map((b) => [b.id, num(stock[b.id])])),
    } as Product;
  });

  const sales = snap.sales.map((s) => {
    const payments = rows(s.payments).map((p) => ({
      method: METHOD_IN[str(p.method)] ?? 'Cash',
      mobileMoneyProvider: str(p.provider) || undefined,
      amount: num(p.amount),
    }));
    const refunds = rows(s.refunds).map((r) => ({
      id: str(r.id),
      receiptNumber: str(s.receiptNumber),
      items: rows(r.items).map((i) => ({
        productId: (i.productId as string | null) ?? null,
        name: str(i.name),
        unitPrice: num(i.unitPrice),
        quantity: num(i.quantity),
        subtotal: num(i.subtotal),
        isUnlisted: !i.productId,
      })),
      totalRefunded: num(r.total),
      creditApplied: num(r.creditApplied),
      method: METHOD_IN[str(r.method)] ?? 'Cash',
      reason: str(r.reason),
      note: str(r.note) || undefined,
      shiftId: (r.shiftId as string | null) ?? null,
      requestedById: str(r.requestedById),
      requestedByName: str(r.requestedByName),
      approvedById: str(r.approvedById),
      approvedByName: str(r.approvedByName),
      createdAt: str(r.createdAt),
    }));
    const last = refunds[refunds.length - 1];
    const voided = s.status === 'voided';
    return {
      id: str(s.id),
      receiptNumber: str(s.receiptNumber),
      branchId: str(s.branchId),
      branchName: branchName(s.branchId),
      workerId: str(s.workerId),
      workerName: str(s.workerName),
      items: rows(s.items).map((i) => ({
        productId: (i.productId as string | null) ?? null,
        name: str(i.name),
        unitPrice: num(i.unitPrice),
        quantity: num(i.quantity),
        subtotal: num(i.subtotal),
        isUnlisted: Boolean(i.isUnlisted),
        ...(i.unitCost === null || i.unitCost === undefined ? {} : { unitCost: num(i.unitCost) }),
      })),
      totalAmount: num(s.totalAmount),
      paymentMethod: payments[0]?.method ?? 'Cash',
      ...(payments.length === 1 ? opt('mobileMoneyProvider', payments[0].mobileMoneyProvider) : {}),
      ...(payments.length > 1 ? { splitPayments: payments } : {}),
      amountTendered: num(s.amountTendered),
      changeDue: num(s.changeDue),
      createdAt: str(s.createdAt),
      status: voided ? 'Voided' : s.status === 'partially_refunded' ? 'Partially Refunded' : 'Completed',
      ...(refunds.length > 0 ? { refunds } : {}),
      ...(voided && last
        ? { voidedAt: str(s.voidedAt), voidedBy: last.approvedByName, voidReason: last.reason, ...opt('voidNote', last.note) }
        : {}),
      ...opt('customerId', s.customerId),
      ...opt('customerName', s.customerName),
      ...opt('shiftId', s.shiftId),
    } as SaleRecord;
  });

  const shifts = snap.shifts.map(
    (h) =>
      ({
        id: str(h.id),
        branchId: str(h.branch_id),
        branchName: branchName(h.branch_id),
        workerId: str(h.opened_by_id),
        workerName: str(h.opened_by_name),
        openedAt: str(h.opened_at),
        ...opt('closedAt', h.closed_at),
        openingFloat: num(h.opening_float),
        status: h.status === 'open' ? 'Open' : h.status === 'closed' ? 'Closed' : 'Reviewed',
        cashSales: num(h.cash_sales),
        momoSales: num(h.momo_sales),
        cardSales: num(h.card_sales),
        creditSales: num(h.credit_sales),
        cashRefunds: num(h.cash_refunds),
        cashExpenses: num(h.cash_expenses),
        expectedCash: num(h.expected_cash),
        ...(h.counted_cash === null ? {} : { countedCash: num(h.counted_cash), variance: num(h.variance) }),
        ...opt('denominations', h.denominations),
        ...opt('closeNote', h.close_note),
        ...opt('reviewedBy', h.reviewed_by_name),
        ...opt('reviewedAt', h.reviewed_at),
        ...opt('reviewNote', h.review_note),
      }) as Shift
  );

  const approvals = snap.approvals
    .filter((a) => a.status !== 'cancelled')
    .map(
      (a) =>
        ({
          id: str(a.id),
          type: a.kind,
          saleId: str(a.sale_id),
          receiptNumber: str(a.receipt_number),
          branchId: str(a.branch_id),
          branchName: branchName(a.branch_id),
          requestedById: str(a.requested_by_id),
          requestedByName: str(a.requested_by_name),
          requestedAt: str(a.requested_at),
          reason: str(a.reason),
          ...opt('note', a.note),
          refundMethod: METHOD_IN[str(a.refund_method)] ?? 'Cash',
          items: a.items,
          amount: num(a.amount),
          status: a.status === 'pending' ? 'Pending' : a.status === 'approved' ? 'Approved' : 'Rejected',
          ...opt('reviewedById', a.reviewed_by_id),
          ...opt('reviewedByName', a.reviewed_by_name),
          ...opt('reviewedAt', a.reviewed_at),
          ...opt('reviewNote', a.review_note),
        }) as ApprovalRequest
    );

  const role = (t: unknown): WorkerRole =>
    t === 'manager' ? 'Manager' : t === 'assistant_manager' ? 'Assistant Manager' : 'Cashier';

  return {
    products,
    sales,
    shifts,
    approvals,
    customers: snap.customers.map((c) => ({
      id: str(c.id),
      branchId: str(c.branchId),
      name: str(c.name),
      phone: str(c.phone),
      ...opt('note', c.note),
      createdAt: str(c.createdAt),
    })),
    creditEntries: snap.creditEntries.map((e) => ({
      id: str(e.id),
      customerId: str(e.customerId),
      customerName: str(e.customerName),
      branchId: str(e.branchId),
      saleId: str(e.saleId),
      receiptNumber: str(e.receiptNumber),
      amount: num(e.amount),
      paidAmount: num(e.paidAmount),
      balance: num(e.balance),
      createdAt: str(e.createdAt),
      ...opt('settledAt', e.settledAt),
    })),
    creditRepayments: snap.creditRepayments.map((r) => ({
      id: str(r.id),
      customerId: str(r.customerId),
      customerName: str(r.customerName),
      branchId: str(r.branchId),
      ...opt('shiftId', r.shiftId),
      amount: num(r.amount),
      method: (METHOD_IN[str(r.method)] ?? 'Cash') as 'Cash' | 'Mobile Money' | 'Card',
      ...opt('mobileMoneyProvider', r.provider),
      collectedById: str(r.collectedById),
      collectedByName: str(r.collectedByName),
      receiptNumber: str(r.receiptNumber),
      ...opt('note', r.note),
      createdAt: str(r.createdAt),
    })),
    expenses: snap.expenses.map((x) => ({
      id: str(x.id),
      branchId: str(x.branchId),
      branchName: branchName(x.branchId),
      shiftId: (x.shiftId as string | null) ?? null,
      description: str(x.description),
      category: x.category as never,
      amount: num(x.amount),
      paidFrom: x.paidFrom as never,
      recordedBy: str(x.recordedBy),
      createdAt: str(x.createdAt),
    })),
    activityLog: snap.activity.map(
      (l) =>
        ({
          id: str(l.id),
          branchId: str(l.branchId),
          ...opt('branchName', branchName(l.branchId)),
          type: l.kind,
          actorId: str(l.actorId),
          actorName: str(l.actorName),
          actorRole: role(l.actorType),
          summary: str(l.summary),
          ...opt('details', l.details),
          createdAt: str(l.createdAt),
        }) as ActivityLogEntry
    ),
  };
}

/** Sales made offline stay visible (and out of stock) until the database has them. */
export function keepUnsentSales(
  fresh: Partial<CloudOpsStoreOverlay>,
  current: CloudOpsStoreOverlay | undefined,
  outbox: StoreOp[]
): Partial<CloudOpsStoreOverlay> {
  const waiting = new Set(outbox.filter((op) => op.kind === 'sale.create').map((op) => op.data.id));
  const known = new Set((fresh.sales ?? []).map((s) => s.id));
  const unsent = (current?.sales ?? []).filter((s) => waiting.has(s.id) && !known.has(s.id));
  if (unsent.length === 0) return fresh;
  const sold = new Map<string, number>();
  for (const sale of unsent) {
    for (const item of sale.items) {
      if (item.productId) {
        const key = `${item.productId}:${sale.branchId}`;
        sold.set(key, (sold.get(key) ?? 0) + item.quantity);
      }
    }
  }
  return {
    ...fresh,
    sales: [...unsent, ...(fresh.sales ?? [])],
    products: (fresh.products ?? []).map((p) => ({
      ...p,
      stockByBranch: Object.fromEntries(
        Object.entries(p.stockByBranch).map(([b, qty]) => [b, qty - (sold.get(`${p.id}:${b}`) ?? 0)])
      ),
    })),
  };
}

// ---------------------------------------------------------------------------
// What changed on screen -> operations
// ---------------------------------------------------------------------------
type Draft = Pick<StoreOp, 'kind' | 'data' | 'approvalToken'>;

export function saleToOp(sale: SaleRecord, offline: boolean): Draft {
  const payments =
    sale.splitPayments && sale.splitPayments.length > 0
      ? sale.splitPayments
      : [{ method: sale.paymentMethod, mobileMoneyProvider: sale.mobileMoneyProvider, amount: sale.totalAmount }];
  return {
    kind: 'sale.create',
    data: {
      id: sale.id,
      branchId: sale.branchId,
      shiftId: sale.shiftId ?? null,
      items: sale.items.map((i) => ({ productId: i.productId, name: i.name, unitPrice: i.unitPrice, quantity: i.quantity })),
      payments: payments.map((p) => ({
        method: METHOD_OUT[p.method],
        ...(p.method === 'Mobile Money' && p.mobileMoneyProvider ? { provider: p.mobileMoneyProvider } : {}),
        amount: p.amount,
      })),
      amountTendered: sale.amountTendered,
      customerId: sale.customerId ?? null,
      soldAt: sale.createdAt,
      ...(offline ? { offline: true, offlineReceiptNumber: sale.receiptNumber } : {}),
    },
  };
}

const PRODUCT_FIELDS = ['name', 'category', 'barcode', 'costPrice', 'sellingPrice', 'isQuickPick', 'lowStockThreshold'] as const;
const BARCODE = /^[A-Za-z0-9._-]{3,64}$/;

export function productToData(p: Product, branchIds: string[]): Record<string, unknown> {
  return {
    name: p.name,
    category: p.category,
    ...(p.barcode && BARCODE.test(p.barcode) ? { barcode: p.barcode } : {}),
    costPrice: p.costPrice,
    sellingPrice: p.sellingPrice,
    isQuickPick: p.isQuickPick,
    lowStockThreshold: p.lowStockThreshold,
    stock: Object.fromEntries(
      Object.entries(p.stockByBranch).filter(([b, qty]) => branchIds.includes(b) && qty > 0)
    ),
  };
}

/** Items that appear in `next` but not in `prev`, oldest first. */
function added<T extends { id: string }>(prev: T[] | undefined, next: T[] | undefined): T[] {
  const before = new Set((prev ?? []).map((x) => x.id));
  return (next ?? []).filter((x) => !before.has(x.id)).reverse();
}

export function diffStore(
  prev: StoreWorkspace,
  next: StoreWorkspace,
  approvalTokenFor: (approverId: string) => string | undefined
): Draft[] {
  const ops: Draft[] = [];
  const prevSales = new Map(prev.sales.map((s) => [s.id, s]));
  const answered = new Map<string, ApprovalRequest>();

  for (const customer of added(prev.customers, next.customers)) {
    ops.push({ kind: 'customer.create', data: { ...customer } });
  }
  for (const shift of added(prev.shifts, next.shifts)) {
    ops.push({ kind: 'shift.open', data: { id: shift.id, branchId: shift.branchId, openingFloat: shift.openingFloat } });
  }

  // Approval requests: sent, then answered (approving also does the refund)
  for (const a of added(prev.approvals, next.approvals)) {
    ops.push({
      kind: 'approval.submit',
      data: {
        id: a.id, saleId: a.saleId, type: a.type, items: a.items, amount: a.amount, reason: a.reason,
        note: a.note ?? null, method: METHOD_OUT[a.refundMethod ?? 'Cash'],
      },
    });
  }
  const prevApprovals = new Map((prev.approvals ?? []).map((a) => [a.id, a]));
  for (const a of next.approvals ?? []) {
    if (prevApprovals.get(a.id)?.status === 'Pending' && a.status !== 'Pending') {
      answered.set(a.saleId, a);
      ops.push({
        kind: 'approval.resolve',
        data: { requestId: a.id, decision: a.status === 'Approved' ? 'approved' : 'rejected', note: a.reviewNote ?? null },
        approvalToken: a.reviewedById ? approvalTokenFor(a.reviewedById) : undefined,
      });
    }
  }

  // Voids and refunds. New sales are sent by the checkout itself.
  let salesMoved = next.sales.some((s) => !prevSales.has(s.id));
  for (const sale of next.sales) {
    const before = prevSales.get(sale.id);
    if (!before) continue;
    const fresh = (sale.refunds ?? []).slice(before.refunds?.length ?? 0);
    if (fresh.length === 0) continue;
    salesMoved = true;
    if (answered.has(sale.id)) continue;
    for (const refund of fresh) {
      ops.push({
        kind: 'sale.refund',
        data: {
          refundId: refund.id, saleId: sale.id, type: sale.status === 'Voided' ? 'void' : 'refund', items: refund.items,
          method: METHOD_OUT[refund.method], reason: refund.reason, note: refund.note ?? null,
        },
        approvalToken: approvalTokenFor(refund.approvedById),
      });
    }
  }

  // Products and stock. A sale or refund already moves its own stock on the server.
  const prevProducts = new Map(prev.products.map((p) => [p.id, p]));
  const branchIds = next.branches.map((b) => b.id);
  const counted = (next.stockCounts ?? []).some(
    (c) => c.status === 'Accepted' && (prev.stockCounts ?? []).some((o) => o.id === c.id && o.status !== 'Accepted')
  );
  for (const p of added(prev.products, next.products)) {
    ops.push({ kind: 'product.create', data: { id: p.id, ...productToData(p, branchIds) } });
  }
  for (const p of next.products) {
    const before = prevProducts.get(p.id);
    if (!before || before === p) continue;
    const patch: Record<string, unknown> = {};
    for (const field of PRODUCT_FIELDS) {
      if ((before[field] ?? null) !== (p[field] ?? null)) patch[field] = p[field] ?? null;
    }
    if (Object.keys(patch).length > 0) ops.push({ kind: 'product.update', data: { productId: p.id, patch } });
    if (salesMoved) continue;
    for (const branchId of branchIds) {
      const delta = (p.stockByBranch[branchId] ?? 0) - (before.stockByBranch[branchId] ?? 0);
      if (delta !== 0) {
        ops.push({
          kind: 'stock.adjust',
          data: { productId: p.id, branchId, delta, ...(counted ? { reason: 'count_adjustment' } : {}) },
        });
      }
    }
  }

  for (const e of added(prev.expenses, next.expenses)) {
    ops.push({
      kind: 'expense.create',
      data: { id: e.id, branchId: e.branchId, description: e.description, category: e.category, amount: e.amount, paidFrom: e.paidFrom },
    });
  }
  for (const r of added(prev.creditRepayments, next.creditRepayments)) {
    ops.push({
      kind: 'credit.repay',
      data: {
        id: r.id, branchId: r.branchId, customerId: r.customerId, amount: r.amount, method: METHOD_OUT[r.method],
        ...(r.mobileMoneyProvider ? { provider: r.mobileMoneyProvider } : {}), note: r.note ?? null,
      },
    });
  }

  const prevShifts = new Map((prev.shifts ?? []).map((s) => [s.id, s]));
  for (const shift of next.shifts ?? []) {
    const before = prevShifts.get(shift.id);
    if (!before || before.status === shift.status) continue;
    if (shift.status === 'Closed') {
      ops.push({
        kind: 'shift.close',
        data: { shiftId: shift.id, countedCash: shift.countedCash ?? 0, denominations: shift.denominations ?? {}, note: shift.closeNote ?? null },
      });
    } else if (shift.status === 'Reviewed') {
      ops.push({ kind: 'shift.review', data: { shiftId: shift.id, note: shift.reviewNote ?? null } });
    }
  }
  return ops;
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------
export interface SyncEvents {
  /** Is this operation's owner signed in here right now? */
  canSend: (op: StoreOp) => boolean;
  /** The server said no: tell the user; the screen goes back to the database's truth. */
  onRejected: (op: StoreOp, message: string) => void;
  onSnapshot: (storeId: string, snapshot: StoreSnapshot) => void;
  onSnapshotError?: (storeId: string, error: unknown) => void;
}

export class StoreSync {
  private flushing: Promise<void> | null = null;
  private flushAgain = false;
  private versions = new Map<string, number>();
  private refreshing = new Map<string, Promise<void>>();
  private edits = 0;
  private signedOut = false;
  private waiters = new Map<string, { resolve: (r: Record<string, unknown>) => void; reject: (e: unknown) => void }>();
  private readonly transport: SyncTransport;
  events: SyncEvents;

  constructor(transport: SyncTransport, events: SyncEvents) {
    this.transport = transport;
    this.events = events;
  }

  enqueue(storeId: string, auth: OpAuth, drafts: Draft[]): void {
    if (drafts.length === 0) return;
    const queuedAt = new Date().toISOString();
    writeOutbox([...readOutbox(), ...drafts.map((d) => ({ ...d, opId: crypto.randomUUID(), storeId, auth, queuedAt }))]);
    this.edits += 1;
    void this.flush();
  }

  /**
   * Sells: resolves with the real receipt number, or {offline:true} when the
   * internet is down (the sale is safely kept here and sent later). Throws if
   * the database refuses it.
   */
  async sell(storeId: string, auth: OpAuth, sale: SaleRecord): Promise<{ offline: true } | { offline: false; receiptNumber: string; soldAt: string }> {
    const op: StoreOp = { ...saleToOp(sale, false), opId: crypto.randomUUID(), storeId, auth, queuedAt: new Date().toISOString() };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.keepOffline(op, sale);
      return { offline: true };
    }
    await this.flush(); // e.g. the shift this sale belongs to
    if (this.signedOut) throw new Error('Your session has ended. Sign in again to continue selling.');
    if (readOutbox().some((o) => o.storeId === storeId && this.events.canSend(o))) {
      this.keepOffline(op, sale);
      return { offline: true };
    }
    try {
      const result = await this.transport.send(op);
      this.edits += 1;
      void this.refresh(storeId);
      return { offline: false, receiptNumber: str(result.receiptNumber), soldAt: str(result.soldAt) };
    } catch (error) {
      if (!isRetryable(error)) {
        void this.refresh(storeId, true);
        throw error;
      }
      // Same id: if the server did record it, resending just returns that receipt.
      this.keepOffline(op, sale);
      return { offline: true };
    }
  }

  private keepOffline(op: StoreOp, sale: SaleRecord): void {
    writeOutbox([...readOutbox(), { ...op, ...saleToOp(sale, true) }]);
    this.edits += 1;
  }

  /** Resolves when the given operation is confirmed (used by the first-time import). */
  submit(storeId: string, auth: OpAuth, draft: Draft): Promise<Record<string, unknown>> {
    const opId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      this.waiters.set(opId, { resolve, reject });
      try {
        writeOutbox([...readOutbox(), { ...draft, opId, storeId, auth, queuedAt: new Date().toISOString() }]);
        this.edits += 1;
        void this.flush();
      } catch (error) {
        this.waiters.delete(opId);
        reject(error);
      }
    });
  }

  flush(): Promise<void> {
    if (this.flushing) {
      this.flushAgain = true; // something was added while the last send was finishing
      return this.flushing;
    }
    this.flushing = this.sendAll();
    return this.flushing;
  }

  private async sendAll(): Promise<void> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    try {
      do {
        this.flushAgain = false;
        // one tab sends at a time, in order
        await (locks ? locks.request('pos-outbox', () => this.drain()) : this.drain());
      } while (this.flushAgain);
    } finally {
      this.flushing = null;
    }
  }

  private async drain(): Promise<void> {
    this.signedOut = false;
    const touched = new Set<string>();
    const skipped = new Set<string>();
    for (;;) {
      const op = readOutbox().find((o) => !skipped.has(o.opId) && this.events.canSend(o));
      if (!op) break;
      try {
        const result = await this.transport.send(op);
        removeFromOutbox(op.opId);
        this.waiters.get(op.opId)?.resolve(result);
        this.waiters.delete(op.opId);
        touched.add(op.storeId);
      } catch (error) {
        if (isRetryable(error)) break;
        const { status, code } = error as { status?: number; code?: string };
        if (status === 401 || code === 'DEVICE_NOT_VERIFIED') {
          this.signedOut = true;
          skipped.add(op.opId); // signed out: keep it until that person is back
          continue;
        }
        removeFromOutbox(op.opId);
        keepFailed(op);
        touched.add(op.storeId);
        const waiter = this.waiters.get(op.opId);
        this.waiters.delete(op.opId);
        if (waiter) waiter.reject(error);
        else this.events.onRejected(op, error instanceof Error ? error.message : 'The change was not accepted.');
        this.versions.delete(op.storeId);
      }
    }
    for (const storeId of touched) void this.refresh(storeId);
  }

  refresh(storeId: string, force = false): Promise<void> {
    if (force) this.versions.delete(storeId);
    const running = this.refreshing.get(storeId);
    if (running) return force ? running.then(() => this.refresh(storeId)) : running;
    const task = this.read(storeId).finally(() => this.refreshing.delete(storeId));
    this.refreshing.set(storeId, task);
    return task;
  }

  private async read(storeId: string): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const edits = this.edits;
      try {
        const snap = await this.transport.snapshot(storeId, this.versions.get(storeId) ?? null);
        if ('unchanged' in snap) return;
        // Something changed here meanwhile: this answer is already old, ask again.
        const busy = readOutbox().some((o) => o.storeId === storeId && o.kind !== 'sale.create' && this.events.canSend(o));
        if (edits !== this.edits || busy) {
          if (busy) return; // flush() refreshes when it is done
          continue;
        }
        this.versions.set(storeId, snap.version);
        this.events.onSnapshot(storeId, snap);
        return;
      } catch (error) {
        this.events.onSnapshotError?.(storeId, error);
        return;
      }
    }
  }
}
