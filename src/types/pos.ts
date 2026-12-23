export type WorkerRole = 'Cashier' | 'Assistant Manager' | 'Manager';
export type WorkerStatus = 'Active' | 'Suspended';
export type PaymentMethod = 'Cash' | 'Mobile Money' | 'Card' | 'Credit';

export interface Branch {
  id: string;
  name: string;
  address: string;
  phone: string;
  businessType?: string;
  employeeCount?: number;
  estimatedGoodsCount?: number;
  weeklyTarget?: number;
  acceptedPaymentMethods?: PaymentMethod[];
  acceptedMobileMoneyProviders?: ('MTN MoMo' | 'Airtel Money')[];
  inventoryStartMode?: InventoryStartMode;
  hardwareSetup?: {
    cameraBarcodeScanner: boolean;
    barcodeReader?: boolean;
    thermalPrinter: boolean;
  };
}

export interface Worker {
  id: string;
  fullName: string;
  branchId: string;
  role: WorkerRole;
  pin: string;
  status: WorkerStatus;
  /** Profile icon chosen at first sign-in (live site). */
  avatarKey?: string | null;
}

export interface ManagerProfile {
  id: string;
  fullName: string;
  contact: string;
  phone?: string;
  title: string;
  pin: string;
}

export interface AssistantManager {
  id: string;
  workerId?: string;
  fullName: string;
  contact: string;
  pin: string;
  branchId: string;
}

export type InventoryStartMode = 'sample' | 'manual' | 'import';

export interface StoreConfig {
  storeName: string;
  location: string;
  storePhone?: string;
  businessType?: string;
  employeeCount: number;
  estimatedGoodsCount: number;
  currency: string;
  dailyTarget?: number;
  weeklyTarget?: number;
  lowStockThresholdDefault?: number;
  vatEnabled?: boolean;
  vatRate?: number;
  receiptFooterMessage?: string;
  autoPrintReceipt?: boolean;
  showStoreContactOnReceipt?: boolean;
  acceptedPaymentMethods?: PaymentMethod[];
  acceptedMobileMoneyProviders?: ('MTN MoMo' | 'Airtel Money')[];
  inventoryStartMode?: InventoryStartMode;
  hardwareSetup?: {
    cameraBarcodeScanner: boolean;
    barcodeReader?: boolean;
    thermalPrinter: boolean;
  };
}

export interface Product {
  id: string;
  name: string;
  category: string;
  barcode?: string;
  costPrice: number;
  sellingPrice: number;
  isQuickPick: boolean;
  lowStockThreshold: number;
  stockByBranch: Record<string, number>;
}

export interface ImportedProductSeed {
  name: string;
  category: string;
  barcode?: string;
  costPrice: number;
  sellingPrice: number;
  stock: number;
  lowStockThreshold: number;
  isQuickPick: boolean;
}

export interface CartItem {
  id: string;
  productId: string | null;
  name: string;
  unitPrice: number;
  quantity: number;
  isUnlisted: boolean;
}

export interface HeldCart {
  id: string;
  branchId: string;
  cashierName: string;
  note: string;
  items: CartItem[];
  heldAt: string;
}

export interface SaleItem {
  productId: string | null;
  name: string;
  unitPrice: number;
  quantity: number;
  subtotal: number;
  isUnlisted: boolean;
  /** Cost at the moment of sale, so past profit never changes. */
  unitCost?: number;
}

export interface SalePaymentSplit {
  method: PaymentMethod;
  mobileMoneyProvider?: string;
  amount: number;
}

export interface RefundLineItem {
  productId: string | null;
  name: string;
  unitPrice: number;
  quantity: number;
  subtotal: number;
  isUnlisted: boolean;
}

export interface SaleRefundRecord {
  id: string;
  receiptNumber: string;
  items: RefundLineItem[];
  totalRefunded: number;
  /** Part that cancelled the customer's debt instead of being paid out. */
  creditApplied?: number;
  /** Drawer the money came out of (null = none was open). Unset on old records. */
  shiftId?: string | null;
  method: PaymentMethod;
  reason: string;
  note?: string;
  requestedById: string;
  requestedByName: string;
  approvedById: string;
  approvedByName: string;
  createdAt: string;
}

export type SaleStatus = 'Completed' | 'Voided' | 'Partially Refunded';

export interface SaleRecord {
  id: string;
  receiptNumber: string;
  branchId: string;
  branchName: string;
  workerId: string;
  workerName: string;
  items: SaleItem[];
  totalAmount: number;
  paymentMethod: PaymentMethod;
  mobileMoneyProvider?: string;
  splitPayments?: SalePaymentSplit[];
  amountTendered: number;
  changeDue: number;
  createdAt: string;
  status?: SaleStatus;
  refunds?: SaleRefundRecord[];
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  voidNote?: string;
  customerId?: string;
  customerName?: string;
  shiftId?: string;
  offlineQueued?: boolean;
}

export interface ApprovalRequest {
  id: string;
  type: 'void' | 'refund';
  saleId: string;
  receiptNumber: string;
  branchId: string;
  branchName: string;
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  reason: string;
  note?: string;
  refundMethod?: PaymentMethod;
  items: RefundLineItem[];
  amount: number;
  status: 'Pending' | 'Approved' | 'Rejected';
  reviewedById?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNote?: string;
}

export type ShiftStatus = 'Open' | 'Closed' | 'Reviewed';

export interface CashDenominations {
  n50000: number;
  n20000: number;
  n10000: number;
  n5000: number;
  n2000: number;
  n1000: number;
  coins: number;
}

export interface Shift {
  id: string;
  branchId: string;
  branchName: string;
  workerId: string;
  workerName: string;
  openedAt: string;
  closedAt?: string;
  openingFloat: number;
  status: ShiftStatus;
  cashSales: number;
  momoSales: number;
  cardSales: number;
  creditSales: number;
  cashRefunds: number;
  cashExpenses?: number;
  expectedCash: number;
  countedCash?: number;
  denominations?: CashDenominations;
  variance?: number;
  closeNote?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
}

export interface Customer {
  id: string;
  branchId: string;
  name: string;
  phone: string;
  note?: string;
  createdAt: string;
}

export interface CreditEntry {
  id: string;
  customerId: string;
  customerName: string;
  branchId: string;
  saleId: string;
  receiptNumber: string;
  amount: number;
  paidAmount: number;
  balance: number;
  createdAt: string;
  settledAt?: string;
}

export interface CreditRepayment {
  id: string;
  customerId: string;
  customerName: string;
  branchId: string;
  shiftId?: string;
  amount: number;
  method: 'Cash' | 'Mobile Money' | 'Card';
  mobileMoneyProvider?: string;
  collectedById: string;
  collectedByName: string;
  receiptNumber: string;
  note?: string;
  createdAt: string;
}

export interface RestockRequest {
  id: string;
  branchId: string;
  branchName: string;
  productId: string;
  productName: string;
  currentStock: number;
  requestedQty: number;
  note?: string;
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  status: 'Pending' | 'Approved' | 'Declined';
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNote?: string;
}

export interface ItemRequest {
  id: string;
  branchId: string;
  itemName: string;
  customerPhone?: string;
  note?: string;
  requestedById: string;
  requestedByName: string;
  createdAt: string;
  status: 'Open' | 'Ordered' | 'Stocked';
  updatedAt?: string;
}

export interface StockCountLine {
  productId: string;
  productName: string;
  category: string;
  systemStock: number;
  countedStock: number;
  variance: number;
}

export interface StockCount {
  id: string;
  branchId: string;
  branchName: string;
  category: string;
  countedById: string;
  countedByName: string;
  createdAt: string;
  lines: StockCountLine[];
  status: 'Submitted' | 'Accepted' | 'Rejected';
  reviewedByName?: string;
  reviewedAt?: string;
  reviewNote?: string;
}

export interface HandoverNote {
  id: string;
  branchId: string;
  authorId: string;
  authorName: string;
  authorRole: WorkerRole;
  note: string;
  createdAt: string;
}

export type ActivityLogType =
  | 'sale'
  | 'void'
  | 'refund'
  | 'shift'
  | 'stock'
  | 'credit'
  | 'expense'
  | 'staff'
  | 'settings'
  | 'security';

export interface ActivityLogEntry {
  id: string;
  branchId: string;
  branchName?: string;
  type: ActivityLogType;
  actorId: string;
  actorName: string;
  actorRole: WorkerRole;
  summary: string;
  details?: string;
  createdAt: string;
}

export type ExpenseSource = 'Cash Drawer' | 'Mobile Money' | 'Bank / Other';

export type ExpenseCategory =
  | 'Delivery / Boda'
  | 'Utilities / Yaka'
  | 'Staff / Lunch'
  | 'Stock Restock'
  | 'Supplies'
  | 'Other';

export interface ExpenseRecord {
  id: string;
  branchId: string;
  branchName: string;
  description: string;
  category: ExpenseCategory;
  amount: number;
  paidFrom: ExpenseSource;
  shiftId?: string | null;
  recordedBy: string;
  createdAt: string;
}

export interface StoreWorkspace {
  id: string;
  storeConfig: StoreConfig;
  manager: ManagerProfile;
  assistantManagers?: AssistantManager[];
  branches: Branch[];
  workers: Worker[];
  products: Product[];
  sales: SaleRecord[];
  expenses?: ExpenseRecord[];
  heldCarts: HeldCart[];
  receiptCounter: number;
  shifts?: Shift[];
  approvals?: ApprovalRequest[];
  customers?: Customer[];
  creditEntries?: CreditEntry[];
  creditRepayments?: CreditRepayment[];
  restockRequests?: RestockRequest[];
  itemRequests?: ItemRequest[];
  stockCounts?: StockCount[];
  handoverNotes?: HandoverNote[];
  activityLog?: ActivityLogEntry[];
  offlineQueue?: SaleRecord[];
}

export type AppTheme = 'dark' | 'midnight' | 'light';
export type AppFont = 'dm-sans' | 'inter' | 'poppins' | 'mono';

export type AppScreen = 'signup' | 'lock' | 'worker' | 'assistant' | 'manager';
