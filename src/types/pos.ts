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
  allowCashierDiscounts?: boolean;
  requireManagerPinToVoid?: boolean;
  acceptedPaymentMethods?: PaymentMethod[];
  acceptedMobileMoneyProviders?: ('MTN MoMo' | 'Airtel Money')[];
  inventoryStartMode?: InventoryStartMode;
  hardwareSetup?: {
    cameraBarcodeScanner: boolean;
    thermalPrinter: boolean;
  };
}

export interface Product {
  id: string;
  name: string;
  category: string;
  costPrice: number;
  sellingPrice: number;
  isQuickPick: boolean;
  lowStockThreshold: number;
  stockByBranch: Record<string, number>;
}

export interface ImportedProductSeed {
  name: string;
  category: string;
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
}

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
  amountTendered: number;
  changeDue: number;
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
}

export type AppTheme = 'dark' | 'midnight' | 'light';
export type AppFont = 'dm-sans' | 'inter' | 'poppins' | 'mono';

export type AppScreen = 'signup' | 'lock' | 'worker' | 'assistant' | 'manager';
