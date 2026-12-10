import {
  ActivityLogEntry,
  ApprovalRequest,
  Branch,
  CashMovement,
  CreditEntry,
  CreditRepayment,
  Customer,
  HandoverNote,
  HeldCart,
  ItemRequest,
  ManagerProfile,
  Product,
  RestockRequest,
  SaleRecord,
  Shift,
  StockCount,
  StoreConfig,
  Worker,
} from '../types/pos';

export const SEED_BRANCHES: Branch[] = [
  {
    id: 'branch-downtown',
    name: 'Downtown Supermarket',
    address: 'Plot 14 Kampala Road',
    phone: '+256 772 410 890',
    hardwareSetup: {
      cameraBarcodeScanner: true,
      thermalPrinter: true,
    },
  },
  {
    id: 'branch-kisementi',
    name: 'Kisementi Minimart',
    address: 'Acacia Avenue, Kisementi',
    phone: '+256 701 884 210',
    hardwareSetup: {
      cameraBarcodeScanner: true,
      thermalPrinter: true,
    },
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
  storePhone: '+256 772 410 890',
  employeeCount: 3,
  estimatedGoodsCount: 120,
  currency: 'UGX',
  acceptedPaymentMethods: ['Cash', 'Mobile Money', 'Card', 'Credit'],
  acceptedMobileMoneyProviders: ['MTN MoMo', 'Airtel Money'],
  hardwareSetup: {
    cameraBarcodeScanner: true,
    thermalPrinter: true,
  },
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
    role: 'Cashier',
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
    barcode: '6161101120014',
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
    barcode: '6161101120021',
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
    barcode: '6161101120038',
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
    barcode: '6161101120045',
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
    barcode: '6161101120052',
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
    barcode: '6161101120069',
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
    barcode: '6161101120076',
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
    barcode: '6161101120083',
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
    barcode: '6161101120090',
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
    barcode: '6161101120106',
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
    barcode: '6161101120113',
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
    barcode: '6161101120120',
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

function hoursAgoIso(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

export function createSeedSales(): SaleRecord[] {
  return [
    {
      id: 'sale-seed-5',
      receiptNumber: 'POS-1005',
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
      status: 'Completed',
    },
    {
      id: 'sale-seed-4',
      receiptNumber: 'POS-1004',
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
      status: 'Completed',
    },
    {
      id: 'sale-seed-3',
      receiptNumber: 'POS-1003',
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
      status: 'Completed',
    },
    {
      id: 'sale-seed-2',
      receiptNumber: 'POS-1002',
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
      status: 'Completed',
    },
    {
      id: 'sale-seed-1',
      receiptNumber: 'POS-1001',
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
      status: 'Completed',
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

export function createSeedShifts(): Shift[] {
  return [
    {
      id: 'shift-seed-closed',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      workerId: 'wrk-2',
      workerName: 'Grace Namukasa',
      openedAt: hoursAgoIso(29),
      closedAt: hoursAgoIso(21),
      openingFloat: 50000,
      status: 'Closed',
      cashSales: 145000,
      momoSales: 92000,
      cardSales: 0,
      creditSales: 18000,
      cashRefunds: 0,
      cashDrops: 50000,
      pettyCash: 8000,
      expectedCash: 137000,
      countedCash: 135000,
      denominations: {
        n50000: 1,
        n20000: 2,
        n10000: 3,
        n5000: 2,
        n2000: 2,
        n1000: 1,
        coins: 0,
      },
      variance: -2000,
      closeNote: 'UGX 2,000 change note missing at closing',
    },
    {
      id: 'shift-seed-reviewed',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      workerId: 'wrk-1',
      workerName: 'David Mukasa',
      openedAt: hoursAgoIso(53),
      closedAt: hoursAgoIso(45),
      openingFloat: 50000,
      status: 'Reviewed',
      cashSales: 184000,
      momoSales: 112000,
      cardSales: 25000,
      creditSales: 0,
      cashRefunds: 0,
      cashDrops: 80000,
      pettyCash: 5000,
      expectedCash: 149000,
      countedCash: 149000,
      denominations: {
        n50000: 2,
        n20000: 1,
        n10000: 2,
        n5000: 1,
        n2000: 2,
        n1000: 0,
        coins: 0,
      },
      variance: 0,
      reviewedBy: 'Sarah Nakato',
      reviewedAt: hoursAgoIso(44),
      reviewNote: 'Drawer balanced cleanly.',
    },
  ];
}

export function createSeedCashMovements(): CashMovement[] {
  return [
    {
      id: 'cm-seed-1',
      shiftId: 'shift-seed-closed',
      branchId: 'branch-downtown',
      type: 'Cash Drop',
      amount: 50000,
      reason: 'Midday safe drop',
      workerId: 'wrk-2',
      workerName: 'Grace Namukasa',
      createdAt: hoursAgoIso(25),
    },
    {
      id: 'cm-seed-2',
      shiftId: 'shift-seed-closed',
      branchId: 'branch-downtown',
      type: 'Petty Cash',
      amount: 8000,
      reason: 'Boda courier delivery for sugar bags',
      workerId: 'wrk-2',
      workerName: 'Grace Namukasa',
      createdAt: hoursAgoIso(23),
    },
  ];
}

export function createSeedApprovals(): ApprovalRequest[] {
  return [
    {
      id: 'apr-seed-1',
      type: 'refund',
      saleId: 'sale-seed-1',
      receiptNumber: 'POS-1001',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      requestedById: 'wrk-1',
      requestedByName: 'David Mukasa',
      requestedAt: minutesAgoIso(18),
      reason: 'Damaged or expired item',
      note: '1 milk carton had a torn seal',
      refundMethod: 'Cash',
      items: [
        {
          productId: 'prod-2',
          name: 'Whole Fresh Milk (500ml)',
          unitPrice: 3200,
          quantity: 1,
          subtotal: 3200,
          isUnlisted: false,
        },
      ],
      amount: 3200,
      status: 'Pending',
    },
  ];
}

export function createSeedCustomers(): Customer[] {
  return [
    {
      id: 'cust-seed-1',
      branchId: 'branch-downtown',
      name: 'Grace Akello',
      phone: '+256 772 310 445',
      note: 'Regular shop neighbor — settles Fridays',
      createdAt: hoursAgoIso(72),
    },
    {
      id: 'cust-seed-2',
      branchId: 'branch-downtown',
      name: 'Moses Mugisha',
      phone: '+256 701 552 918',
      note: 'Cafe supplies account',
      createdAt: hoursAgoIso(48),
    },
  ];
}

export function createSeedCreditEntries(): CreditEntry[] {
  return [
    {
      id: 'cred-seed-1',
      customerId: 'cust-seed-1',
      customerName: 'Grace Akello',
      branchId: 'branch-downtown',
      saleId: 'sale-credit-hist-1',
      receiptNumber: 'POS-0996',
      amount: 35000,
      paidAmount: 15000,
      balance: 20000,
      createdAt: hoursAgoIso(30),
    },
    {
      id: 'cred-seed-2',
      customerId: 'cust-seed-2',
      customerName: 'Moses Mugisha',
      branchId: 'branch-downtown',
      saleId: 'sale-credit-hist-2',
      receiptNumber: 'POS-0999',
      amount: 24000,
      paidAmount: 0,
      balance: 24000,
      createdAt: hoursAgoIso(19),
    },
  ];
}

export function createSeedCreditRepayments(): CreditRepayment[] {
  return [
    {
      id: 'repay-seed-1',
      customerId: 'cust-seed-1',
      customerName: 'Grace Akello',
      branchId: 'branch-downtown',
      amount: 15000,
      method: 'Cash',
      collectedById: 'wrk-1',
      collectedByName: 'David Mukasa',
      receiptNumber: 'PAY-101',
      note: 'Partial settlement',
      createdAt: hoursAgoIso(14),
    },
  ];
}

export function createSeedRestockRequests(): RestockRequest[] {
  return [
    {
      id: 'rreq-seed-1',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      productId: 'prod-9',
      productName: 'Farm Fresh Eggs (Tray of 30)',
      currentStock: 8,
      requestedQty: 25,
      note: 'Weekend demand running high',
      requestedById: 'wrk-2',
      requestedByName: 'Grace Namukasa',
      requestedAt: minutesAgoIso(42),
      status: 'Pending',
    },
  ];
}

export function createSeedItemRequests(): ItemRequest[] {
  return [
    {
      id: 'ireq-seed-1',
      branchId: 'branch-downtown',
      itemName: 'Nescafe Classic Instant Coffee (200g)',
      customerPhone: '+256 782 119 304',
      note: 'Customer asked at counter 1',
      requestedById: 'wrk-1',
      requestedByName: 'David Mukasa',
      createdAt: hoursAgoIso(3),
      status: 'Open',
    },
  ];
}

export function createSeedStockCounts(): StockCount[] {
  return [
    {
      id: 'sc-seed-1',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      category: 'Dairy',
      countedById: 'wrk-2',
      countedByName: 'Grace Namukasa',
      createdAt: hoursAgoIso(16),
      status: 'Submitted',
      lines: [
        {
          productId: 'prod-2',
          productName: 'Whole Fresh Milk (500ml)',
          category: 'Dairy',
          systemStock: 35,
          countedStock: 34,
          variance: -1,
        },
        {
          productId: 'prod-9',
          productName: 'Farm Fresh Eggs (Tray of 30)',
          category: 'Dairy',
          systemStock: 8,
          countedStock: 8,
          variance: 0,
        },
      ],
    },
  ];
}

export function createSeedHandoverNotes(): HandoverNote[] {
  return [
    {
      id: 'hn-seed-1',
      branchId: 'branch-downtown',
      authorId: 'wrk-2',
      authorName: 'Grace Namukasa',
      authorRole: 'Cashier',
      note: 'Eggs supplier confirmed morning delivery at 8am; check tray count on arrival.',
      createdAt: hoursAgoIso(5),
    },
  ];
}

export function createSeedActivityLog(): ActivityLogEntry[] {
  return [
    {
      id: 'act-seed-1',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      type: 'sale',
      actorId: 'wrk-1',
      actorName: 'David Mukasa',
      actorRole: 'Cashier',
      summary: 'Completed sale POS-1005 (UGX 38,000 via MTN MoMo)',
      createdAt: minutesAgoIso(24),
    },
    {
      id: 'act-seed-2',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      type: 'refund',
      actorId: 'wrk-1',
      actorName: 'David Mukasa',
      actorRole: 'Cashier',
      summary: 'Requested refund for POS-1001 (UGX 3,200)',
      details: 'Damaged or expired item',
      createdAt: minutesAgoIso(18),
    },
    {
      id: 'act-seed-3',
      branchId: 'branch-downtown',
      branchName: 'Downtown Supermarket',
      type: 'shift',
      actorId: 'wrk-2',
      actorName: 'Grace Namukasa',
      actorRole: 'Cashier',
      summary: 'Closed shift with variance -UGX 2,000',
      createdAt: hoursAgoIso(21),
    },
  ];
}

