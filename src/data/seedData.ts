import { Branch, HeldCart, ManagerProfile, Product, SaleRecord, StoreConfig, Worker } from '../types/pos';

export const SEED_BRANCHES: Branch[] = [
  {
    id: 'branch-downtown',
    name: 'Downtown Supermarket',
    address: 'Plot 14 Kampala Road',
    phone: '+256 700 412 800',
  },
  {
    id: 'branch-kisementi',
    name: 'Kisementi Minimart',
    address: 'Acacia Avenue, Kisementi',
    phone: '+256 700 412 805',
  },
];

export const SEED_MANAGER: ManagerProfile = {
  id: 'mgr-1',
  fullName: 'Sarah Nakato',
  contact: 'sarah@store.com',
  title: 'Manager',
  pin: '9999',
};

export const SEED_STORE_CONFIG: StoreConfig = {
  storeName: 'Downtown Supermarket',
  location: 'Plot 14 Kampala Road',
  employeeCount: 3,
  estimatedGoodsCount: 120,
  currency: 'UGX',
};

export const SEED_WORKERS: Worker[] = [
  {
    id: 'wrk-1',
    fullName: 'David Mukasa',
    branchId: 'branch-downtown',
    role: 'Cashier',
    pin: '1234',
    status: 'Active',
  },
  {
    id: 'wrk-2',
    fullName: 'Grace Namukasa',
    branchId: 'branch-downtown',
    role: 'Supervisor',
    pin: '2345',
    status: 'Active',
  },
  {
    id: 'wrk-3',
    fullName: 'Ivan Ssempijja',
    branchId: 'branch-kisementi',
    role: 'Cashier',
    pin: '3456',
    status: 'Active',
  },
];

export const SEED_PRODUCTS: Product[] = [
  {
    id: 'prod-1',
    name: 'Fresh Sliced Bread (500g)',
    category: 'Bakery',
    costPrice: 3400,
    sellingPrice: 4500,
    isQuickPick: true,
    lowStockThreshold: 10,
    stockByBranch: {
      'branch-downtown': 28,
      'branch-kisementi': 16,
    },
  },
  {
    id: 'prod-2',
    name: 'Whole Fresh Milk (500ml)',
    category: 'Dairy',
    costPrice: 2400,
    sellingPrice: 3200,
    isQuickPick: true,
    lowStockThreshold: 10,
    stockByBranch: {
      'branch-downtown': 35,
      'branch-kisementi': 8,
    },
  },
  {
    id: 'prod-3',
    name: 'Kinyara White Sugar (1kg)',
    category: 'Pantry',
    costPrice: 4300,
    sellingPrice: 5500,
    isQuickPick: true,
    lowStockThreshold: 12,
    stockByBranch: {
      'branch-downtown': 42,
      'branch-kisementi': 24,
    },
  },
  {
    id: 'prod-4',
    name: 'Sunseed Cooking Oil (1L)',
    category: 'Pantry',
    costPrice: 9500,
    sellingPrice: 12000,
    isQuickPick: true,
    lowStockThreshold: 10,
    stockByBranch: {
      'branch-downtown': 18,
      'branch-kisementi': 7,
    },
  },
  {
    id: 'prod-5',
    name: 'Rwenzori Mineral Water (500ml)',
    category: 'Beverages',
    costPrice: 900,
    sellingPrice: 1500,
    isQuickPick: true,
    lowStockThreshold: 15,
    stockByBranch: {
      'branch-downtown': 64,
      'branch-kisementi': 45,
    },
  },
  {
    id: 'prod-6',
    name: 'Geisha Bathing Soap (225g)',
    category: 'Personal Care',
    costPrice: 2900,
    sellingPrice: 4000,
    isQuickPick: true,
    lowStockThreshold: 10,
    stockByBranch: {
      'branch-downtown': 30,
      'branch-kisementi': 19,
    },
  },
  {
    id: 'prod-7',
    name: 'Super Basmati Rice (1kg)',
    category: 'Grains',
    costPrice: 6200,
    sellingPrice: 8000,
    isQuickPick: false,
    lowStockThreshold: 10,
    stockByBranch: {
      'branch-downtown': 26,
      'branch-kisementi': 14,
    },
  },
  {
    id: 'prod-8',
    name: 'Premium Maize Flour (2kg)',
    category: 'Grains',
    costPrice: 4800,
    sellingPrice: 6500,
    isQuickPick: false,
    lowStockThreshold: 10,
    stockByBranch: {
      'branch-downtown': 22,
      'branch-kisementi': 9,
    },
  },
  {
    id: 'prod-9',
    name: 'Farm Fresh Eggs (Tray of 30)',
    category: 'Dairy',
    costPrice: 11000,
    sellingPrice: 14500,
    isQuickPick: false,
    lowStockThreshold: 10,
    stockByBranch: {
      'branch-downtown': 8,
      'branch-kisementi': 12,
    },
  },
  {
    id: 'prod-10',
    name: 'Mountain Black Tea (250g)',
    category: 'Beverages',
    costPrice: 3600,
    sellingPrice: 5000,
    isQuickPick: false,
    lowStockThreshold: 8,
    stockByBranch: {
      'branch-downtown': 19,
      'branch-kisementi': 15,
    },
  },
  {
    id: 'prod-11',
    name: 'Herbal Mint Toothpaste (100ml)',
    category: 'Personal Care',
    costPrice: 4100,
    sellingPrice: 5500,
    isQuickPick: false,
    lowStockThreshold: 8,
    stockByBranch: {
      'branch-downtown': 24,
      'branch-kisementi': 13,
    },
  },
  {
    id: 'prod-12',
    name: 'Fine Iodized Salt (500g)',
    category: 'Pantry',
    costPrice: 1000,
    sellingPrice: 1500,
    isQuickPick: false,
    lowStockThreshold: 12,
    stockByBranch: {
      'branch-downtown': 40,
      'branch-kisementi': 28,
    },
  },
];

function minutesAgoIso(minutes: number): string {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString();
}

export function createSeedSales(): SaleRecord[] {
  return [
    {
      id: 'sale-seed-1',
      receiptNumber: 'POS-1041',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      workerId: 'wrk-1',
      workerName: 'David Mukasa',
      items: [
        { productId: 'prod-1', name: 'Fresh Sliced Bread (500g)', unitPrice: 4500, quantity: 2, subtotal: 9000, isUnlisted: false },
        { productId: 'prod-2', name: 'Whole Fresh Milk (500ml)', unitPrice: 3200, quantity: 2, subtotal: 6400, isUnlisted: false },
        { productId: 'prod-3', name: 'Kinyara White Sugar (1kg)', unitPrice: 5500, quantity: 1, subtotal: 5500, isUnlisted: false },
      ],
      totalAmount: 20900,
      paymentMethod: 'Cash',
      amountTendered: 25000,
      changeDue: 4100,
      createdAt: minutesAgoIso(185),
    },
    {
      id: 'sale-seed-2',
      receiptNumber: 'POS-1042',
      branchId: 'branch-kisementi',
      branchName: 'Kisementi Minimart',
      workerId: 'wrk-3',
      workerName: 'Ivan Ssempijja',
      items: [
        { productId: 'prod-4', name: 'Sunseed Cooking Oil (1L)', unitPrice: 12000, quantity: 1, subtotal: 12000, isUnlisted: false },
        { productId: 'prod-7', name: 'Super Basmati Rice (1kg)', unitPrice: 8000, quantity: 2, subtotal: 16000, isUnlisted: false },
        { productId: 'prod-5', name: 'Rwenzori Mineral Water (500ml)', unitPrice: 1500, quantity: 2, subtotal: 3000, isUnlisted: false },
      ],
      totalAmount: 31000,
      paymentMethod: 'Mobile Money',
      mobileMoneyProvider: 'MTN MoMo',
      amountTendered: 31000,
      changeDue: 0,
      createdAt: minutesAgoIso(140),
    },
    {
      id: 'sale-seed-3',
      receiptNumber: 'POS-1043',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      workerId: 'wrk-2',
      workerName: 'Grace Namukasa',
      items: [
        { productId: 'prod-9', name: 'Farm Fresh Eggs (Tray of 30)', unitPrice: 14500, quantity: 2, subtotal: 29000, isUnlisted: false },
        { productId: 'prod-8', name: 'Premium Maize Flour (2kg)', unitPrice: 6500, quantity: 2, subtotal: 13000, isUnlisted: false },
        { productId: 'prod-10', name: 'Mountain Black Tea (250g)', unitPrice: 5000, quantity: 1, subtotal: 5000, isUnlisted: false },
      ],
      totalAmount: 47000,
      paymentMethod: 'Mobile Money',
      mobileMoneyProvider: 'Airtel Money',
      amountTendered: 47000,
      changeDue: 0,
      createdAt: minutesAgoIso(95),
    },
    {
      id: 'sale-seed-4',
      receiptNumber: 'POS-1044',
      branchId: 'branch-kisementi',
      branchName: 'Kisementi Minimart',
      workerId: 'wrk-3',
      workerName: 'Ivan Ssempijja',
      items: [
        { productId: 'prod-6', name: 'Geisha Bathing Soap (225g)', unitPrice: 4000, quantity: 3, subtotal: 12000, isUnlisted: false },
        { productId: 'prod-11', name: 'Herbal Mint Toothpaste (100ml)', unitPrice: 5500, quantity: 1, subtotal: 5500, isUnlisted: false },
      ],
      totalAmount: 17500,
      paymentMethod: 'Cash',
      amountTendered: 20000,
      changeDue: 2500,
      createdAt: minutesAgoIso(52),
    },
    {
      id: 'sale-seed-5',
      receiptNumber: 'POS-1045',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      workerId: 'wrk-1',
      workerName: 'David Mukasa',
      items: [
        { productId: 'prod-4', name: 'Sunseed Cooking Oil (1L)', unitPrice: 12000, quantity: 2, subtotal: 24000, isUnlisted: false },
        { productId: 'prod-3', name: 'Kinyara White Sugar (1kg)', unitPrice: 5500, quantity: 2, subtotal: 11000, isUnlisted: false },
        { productId: 'prod-12', name: 'Fine Iodized Salt (500g)', unitPrice: 1500, quantity: 2, subtotal: 3000, isUnlisted: false },
      ],
      totalAmount: 38000,
      paymentMethod: 'Mobile Money',
      mobileMoneyProvider: 'MTN MoMo',
      amountTendered: 38000,
      changeDue: 0,
      createdAt: minutesAgoIso(24),
    },
  ];
}

export function createSeedHeldCarts(): HeldCart[] {
  return [
    {
      id: 'held-seed-1',
      branchId: 'branch-downtown',
      cashierName: 'David Mukasa',
      note: 'Grabbing extra bread',
      items: [
        {
          id: 'held-item-1',
          productId: 'prod-3',
          name: 'Kinyara White Sugar (1kg)',
          unitPrice: 5500,
          quantity: 1,
          isUnlisted: false,
        },
        {
          id: 'held-item-2',
          productId: 'prod-2',
          name: 'Whole Fresh Milk (500ml)',
          unitPrice: 3200,
          quantity: 2,
          isUnlisted: false,
        },
      ],
      heldAt: minutesAgoIso(6),
    },
  ];
}
