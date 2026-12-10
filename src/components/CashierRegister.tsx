import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  ChevronRight,
  Clock,
  LogOut,
  MessageSquarePlus,
  Minus,
  PackageSearch,
  Plus,
  Receipt,
  Search,
  Settings,
  ShieldAlert,
  SplitSquareHorizontal,
  Trash2,
  UserCheck,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  AppTheme,
  ApprovalRequest,
  AssistantManager,
  Branch,
  CartItem,
  CashDenominations,
  CashMovement,
  CreditEntry,
  CreditRepayment,
  Customer,
  HandoverNote,
  HeldCart,
  ItemRequest,
  PaymentMethod,
  Product,
  RefundLineItem,
  SalePaymentSplit,
  SaleRecord,
  Shift,
  Worker,
  WorkerRole,
} from '../types/pos';
import {
  formatCurrency,
  formatCurrencyDigits,
  formatDateTime,
  formatShortDayDateTime,
  formatTime,
  isSameDay,
  parseCurrencyInput,
  sanitizeCurrencyDigits,
} from '../utils/format';
import {
  computeShiftLiveSummary,
  createUniqueId,
  getSaleNetTotal,
  getSalePaymentAllocations,
  isSaleAttributedToWorker,
  sortSalesNewestFirst,
  validateCartStockForBranch,
} from '../utils/posStoreHelpers';
import { ReceiptModal } from './ReceiptModal';
import { BrandMark } from './BrandMark';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { VoidRefundModal } from './VoidRefundModal';
import {
  CashMovementModal,
  CloseShiftModal,
  OpenShiftModal,
  ShiftReportModal,
} from './ShiftViews';
import {
  CreditLedgerPanel,
  CustomerSelectorModal,
} from './CreditCustomersView';

interface CashierRegisterProps {
  branch: Branch;
  worker: Worker;
  assistantManagers?: AssistantManager[];
  products: Product[];
  heldCarts: HeldCart[];
  sales: SaleRecord[];
  shifts?: Shift[];
  cashMovements?: CashMovement[];
  approvals?: ApprovalRequest[];
  customers?: Customer[];
  creditEntries?: CreditEntry[];
  creditRepayments?: CreditRepayment[];
  itemRequests?: ItemRequest[];
  handoverNotes?: HandoverNote[];
  currency?: string;
  acceptedPaymentMethods?: PaymentMethod[];
  acceptedMomoProviders?: ('MTN MoMo' | 'Airtel Money')[];
  receiptFooterMessage?: string;
  autoPrintReceipt?: boolean;
  showStoreContactOnReceipt?: boolean;
  vatEnabled?: boolean;
  vatRate?: number;
  cameraScannerEnabled?: boolean;
  offlineQueuedCount?: number;
  roleSubtitle?: string;
  headerCenter?: React.ReactNode;
  exitLabel?: string;
  theme?: AppTheme;
  onChangeTheme?: (theme: AppTheme) => void;
  onLockTerminal: () => void;
  onHoldCart: (items: CartItem[], note: string) => void;
  onDiscardHeldCart: (heldCartId: string) => void;
  onCompleteSale: (payload: {
    items: CartItem[];
    paymentMethod: PaymentMethod;
    mobileMoneyProvider?: string;
    splitPayments?: SalePaymentSplit[];
    amountTendered: number;
    changeDue: number;
    customer?: { id: string; name: string };
    shiftId?: string;
  }) => SaleRecord;
  onVerifyAuthorizerPin?: (
    pin: string,
    requesterId: string,
    requesterRole?: WorkerRole
  ) =>
    | { ok: true; approver: { id: string; name: string; role: WorkerRole } }
    | { ok: false; error: string };
  onOpenShift?: (
    branchId: string,
    worker: { id: string; fullName: string; role?: WorkerRole },
    openingFloat: number
  ) => Shift;
  onAddCashMovement?: (payload: {
    shiftId: string;
    branchId: string;
    type: 'Cash Drop' | 'Petty Cash';
    amount: number;
    reason: string;
    worker: { id: string; fullName: string; role?: WorkerRole };
  }) => void;
  onCloseShift?: (payload: {
    shiftId: string;
    denominations: CashDenominations;
    countedCash?: number;
    note?: string;
    worker: { id: string; fullName: string; role?: WorkerRole };
  }) => Shift | null;
  onProcessVoidOrRefund?: (params: {
    saleId: string;
    type: 'void' | 'refund';
    items: RefundLineItem[];
    method: PaymentMethod;
    reason: string;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
    approvedBy: { id: string; name: string; role: WorkerRole };
  }) => void;
  onSubmitApprovalRequest?: (params: {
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
  }) => void;
  onAddCustomer?: (params: {
    branchId: string;
    name: string;
    phone: string;
    note?: string;
  }) => Customer;
  onRecordCreditRepayment?: (params: {
    customerId: string;
    customerName: string;
    branchId: string;
    shiftId?: string;
    amount: number;
    method: 'Cash' | 'Mobile Money' | 'Card';
    mobileMoneyProvider?: string;
    collectedBy: { id: string; name: string; role: WorkerRole };
    note?: string;
  }) => CreditRepayment;
  onLinkProductBarcode?: (
    productId: string,
    rawBarcode: string
  ) => { ok: true } | { ok: false; error: string };
  onAddProduct?: (
    productData: Omit<Product, 'id'>,
    initialStockByScope?: Record<string, number>
  ) => void;
  onCreateItemRequest?: (params: {
    branchId: string;
    itemName: string;
    customerPhone?: string;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
  }) => void;
  onAddHandoverNote?: (params: {
    branchId: string;
    author: { id: string; name: string; role: WorkerRole };
    note: string;
  }) => void;
}

type RegisterView =
  | 'register'
  | 'shift'
  | 'credit'
  | 'receipts'
  | 'request'
  | 'settings';
type ProviderPreset = 'MTN MoMo' | 'Airtel Money';

const MtnLogo: React.FC = () => (
  <svg
    viewBox="0 0 36 24"
    className="h-5 w-7 shrink-0 rounded-[5px]"
    aria-hidden="true"
  >
    <rect width="36" height="24" rx="5" fill="#FFCC00" />
    <ellipse
      cx="18"
      cy="12"
      rx="13.5"
      ry="7.5"
      fill="none"
      stroke="#141414"
      strokeWidth="1.5"
    />
    <text
      x="18"
      y="14.6"
      textAnchor="middle"
      fill="#141414"
      fontSize="7.4"
      fontWeight="900"
      fontFamily="system-ui, -apple-system, sans-serif"
      letterSpacing="-0.3"
    >
      MTN
    </text>
  </svg>
);

const AirtelLogo: React.FC = () => (
  <svg
    viewBox="0 0 28 24"
    className="h-5 w-6 shrink-0 rounded-[5px]"
    aria-hidden="true"
  >
    <rect width="28" height="24" rx="5" fill="#E60000" />
    <path
      d="M17.8 6.4c-3.9 0-7.7 3.1-8.1 6.7-.3 2.5 1.3 4.5 3.6 4.5 1.9 0 3.7-1.4 4.1-3.3.3-1.4-.5-2.6-1.8-2.6-1 0-1.9.7-2.2 1.7-.1.3.1.6.4.6.4 0 .7-.4 1-.4.4 0 .6.3.5.8-.2.9-1 1.6-1.9 1.6-1.3 0-2.1-1.1-1.9-2.6.4-2.5 3.1-4.8 6-4.8 1.4 0 2.3.7 2.5 1.7.2-1.9-.7-3.9-2.2-3.9z"
      fill="#FFFFFF"
    />
  </svg>
);

export const CashierRegister: React.FC<CashierRegisterProps> = ({
  branch,
  worker,
  assistantManagers = [],
  products,
  heldCarts,
  sales,
  shifts = [],
  cashMovements = [],
  approvals = [],
  customers = [],
  creditEntries = [],
  creditRepayments = [],
  itemRequests = [],
  handoverNotes = [],
  currency = 'UGX',
  acceptedPaymentMethods,
  acceptedMomoProviders,
  receiptFooterMessage,
  autoPrintReceipt = false,
  showStoreContactOnReceipt = true,
  vatEnabled = false,
  vatRate = 18,
  cameraScannerEnabled = true,
  offlineQueuedCount = 0,
  roleSubtitle,
  headerCenter,
  exitLabel = 'Sign Out',
  theme = 'dark',
  onChangeTheme,
  onLockTerminal,
  onHoldCart,
  onDiscardHeldCart,
  onCompleteSale,
  onVerifyAuthorizerPin,
  onOpenShift,
  onAddCashMovement,
  onCloseShift,
  onProcessVoidOrRefund,
  onSubmitApprovalRequest,
  onAddCustomer,
  onRecordCreditRepayment,
  onLinkProductBarcode,
  onAddProduct,
  onCreateItemRequest,
  onAddHandoverNote,
}) => {
  const availablePaymentMethods = useMemo<PaymentMethod[]>(() => {
    const allowed: PaymentMethod[] = ['Cash', 'Mobile Money', 'Card', 'Credit'];
    const filtered = (acceptedPaymentMethods ?? []).filter((m) =>
      allowed.includes(m)
    );
    return filtered.length > 0 ? filtered : ['Cash', 'Mobile Money', 'Card'];
  }, [acceptedPaymentMethods]);

  const availableMomoProviders = useMemo<ProviderPreset[]>(() => {
    const allowed: ProviderPreset[] = ['MTN MoMo', 'Airtel Money'];
    const filtered = (acceptedMomoProviders ?? []).filter(
      (p): p is ProviderPreset => allowed.includes(p)
    );
    return filtered.length > 0 ? filtered : allowed;
  }, [acceptedMomoProviders]);

  const [activeView, setActiveView] = useState<RegisterView>('register');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    () => availablePaymentMethods[0] ?? 'Cash'
  );
  const [cashTenderedStr, setCashTenderedStr] = useState('');
  const [momoProviderPreset, setMomoProviderPreset] = useState<ProviderPreset>(
    () => availableMomoProviders[0] ?? 'MTN MoMo'
  );
  const [momoAmountSentStr, setMomoAmountSentStr] = useState('');
  const [cardAmountStr, setCardAmountStr] = useState('');
  const [creditAmountStr, setCreditAmountStr] = useState('');

  // Split Payment & Credit Customer state
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitAmounts, setSplitAmounts] = useState<
    Record<PaymentMethod, string>
  >({
    Cash: '',
    'Mobile Money': '',
    Card: '',
    Credit: '',
  });
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(
    null
  );
  const [showCustomerModal, setShowCustomerModal] = useState(false);

  const [stockNotice, setStockNotice] = useState<string | null>(null);
  const [completedReceipt, setCompletedReceipt] = useState<SaleRecord | null>(
    null
  );
  const [inspectedShiftReceipt, setInspectedShiftReceipt] =
    useState<SaleRecord | null>(null);

  const [showUnlistedModal, setShowUnlistedModal] = useState(false);
  const [unlistedName, setUnlistedName] = useState('');
  const [unlistedPrice, setUnlistedPrice] = useState('');
  const [unlistedQty, setUnlistedQty] = useState('1');
  const [unlistedError, setUnlistedError] = useState('');

  const [showHoldModal, setShowHoldModal] = useState(false);
  const [holdNote, setHoldNote] = useState('');
  const [showAllHeldPopover, setShowAllHeldPopover] = useState(false);
  const [showMobileCheckoutSheet, setShowMobileCheckoutSheet] = useState(false);

  // Scanner & Unknown Barcode state
  const [showScannerModal, setShowScannerModal] = useState(false);
  const [continuousScan, setContinuousScan] = useState(false);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [linkTargetProductId, setLinkTargetProductId] = useState('');
  const [unknownBarcodeError, setUnknownBarcodeError] = useState('');
  const [newProdName, setNewProdName] = useState('');
  const [newProdCategory, setNewProdCategory] = useState('General');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [newProdCost, setNewProdCost] = useState('');
  const [newProdStock, setNewProdStock] = useState('10');

  // Shift modals & state
  const [showOpenShiftModal, setShowOpenShiftModal] = useState(false);
  const [showCashMovementModal, setShowCashMovementModal] = useState(false);
  const [showCloseShiftModal, setShowCloseShiftModal] = useState(false);
  const [closedShiftReport, setClosedShiftReport] = useState<Shift | null>(
    null
  );

  // Void / Refund state
  const [voidTargetSale, setVoidTargetSale] = useState<SaleRecord | null>(null);
  const [receiptFilter, setReceiptFilter] = useState<
    'today' | 'all' | 'voided'
  >('today');

  // Handover & Request Item state
  const [handoverText, setHandoverText] = useState('');
  const [reqItemName, setReqItemName] = useState('');
  const [reqPhone, setReqPhone] = useState('');
  const [reqNote, setReqNote] = useState('');
  const [reqSuccess, setReqSuccess] = useState('');

  // Online indicator state
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const unlistedNameRef = useRef<HTMLInputElement>(null);
  const holdNoteRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (
      activeView === 'register' &&
      !showUnlistedModal &&
      !showHoldModal &&
      !showMobileCheckoutSheet &&
      !completedReceipt &&
      !inspectedShiftReceipt &&
      !showScannerModal &&
      !unknownBarcode &&
      !showOpenShiftModal &&
      !showCashMovementModal &&
      !showCloseShiftModal &&
      !voidTargetSale &&
      !showCustomerModal
    ) {
      if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
        searchInputRef.current?.focus();
      }
    }
  }, [
    activeView,
    showUnlistedModal,
    showHoldModal,
    showMobileCheckoutSheet,
    completedReceipt,
    inspectedShiftReceipt,
    showScannerModal,
    unknownBarcode,
    showOpenShiftModal,
    showCashMovementModal,
    showCloseShiftModal,
    voidTargetSale,
    showCustomerModal,
  ]);

  useEffect(() => {
    if (cart.length === 0) {
      setShowMobileCheckoutSheet(false);
    }
  }, [cart.length]);

  useEffect(() => {
    if (!availablePaymentMethods.includes(paymentMethod)) {
      setPaymentMethod(availablePaymentMethods[0] ?? 'Cash');
    }
  }, [availablePaymentMethods, paymentMethod]);

  useEffect(() => {
    if (!availableMomoProviders.includes(momoProviderPreset)) {
      setMomoProviderPreset(availableMomoProviders[0] ?? 'MTN MoMo');
    }
  }, [availableMomoProviders, momoProviderPreset]);

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setIsSearchOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  useEffect(() => {
    if (showUnlistedModal) {
      setTimeout(() => unlistedNameRef.current?.focus(), 40);
    }
  }, [showUnlistedModal]);

  useEffect(() => {
    if (showHoldModal) {
      setTimeout(() => holdNoteRef.current?.focus(), 40);
    }
  }, [showHoldModal]);

  useEffect(() => {
    if (!stockNotice) return;
    const timer = setTimeout(() => setStockNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [stockNotice]);

  // Active shift for this staff member at this branch
  const activeOpenShift = useMemo(() => {
    return (
      shifts.find(
        (s) =>
          s.branchId === branch.id &&
          s.status === 'Open' &&
          (s.workerId === worker.id ||
            (worker.role === 'Assistant Manager' &&
              assistantManagers.some(
                (am) =>
                  (am.id === s.workerId || am.workerId === s.workerId) &&
                  am.fullName.trim().toLowerCase() ===
                    worker.fullName.trim().toLowerCase()
              )))
      ) ?? null
    );
  }, [shifts, branch.id, worker, assistantManagers]);

  const shiftGateBlocked = Boolean(onOpenShift) && !activeOpenShift;

  const liveShiftSummary = useMemo(() => {
    if (!activeOpenShift) {
      return {
        cashSales: 0,
        momoSales: 0,
        cardSales: 0,
        creditSales: 0,
        cashRefunds: 0,
        cashDrops: 0,
        pettyCash: 0,
        cashRepayments: 0,
        cashExpenses: 0,
        expectedCash: 0,
      };
    }
    return computeShiftLiveSummary(activeOpenShift, {
      sales,
      cashMovements,
      creditRepayments,
      expenses: [],
    });
  }, [activeOpenShift, sales, cashMovements, creditRepayments]);

  const branchShifts = useMemo(
    () =>
      [...shifts]
        .filter((s) => s.branchId === branch.id)
        .sort(
          (a, b) =>
            new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime()
        ),
    [shifts, branch.id]
  );

  const branchCashMovements = useMemo(
    () =>
      cashMovements.filter(
        (cm) =>
          cm.branchId === branch.id &&
          (!activeOpenShift || cm.shiftId === activeOpenShift.id)
      ),
    [cashMovements, branch.id, activeOpenShift]
  );

  const branchCustomers = useMemo(
    () => customers.filter((c) => c.branchId === branch.id),
    [customers, branch.id]
  );

  const branchCreditEntries = useMemo(
    () => creditEntries.filter((c) => c.branchId === branch.id),
    [creditEntries, branch.id]
  );

  const branchCreditRepayments = useMemo(
    () => creditRepayments.filter((r) => r.branchId === branch.id),
    [creditRepayments, branch.id]
  );

  const branchItemRequests = useMemo(
    () => itemRequests.filter((ir) => ir.branchId === branch.id),
    [itemRequests, branch.id]
  );

  const branchHandoverNotes = useMemo(
    () => handoverNotes.filter((hn) => hn.branchId === branch.id),
    [handoverNotes, branch.id]
  );

  const branchHeldCarts = useMemo(
    () => heldCarts.filter((hc) => hc.branchId === branch.id),
    [heldCarts, branch.id]
  );

  const workerBranchSales = useMemo(
    () =>
      sortSalesNewestFirst(
        sales.filter(
          (s) =>
            s.branchId === branch.id &&
            isSaleAttributedToWorker(s, worker, assistantManagers)
        )
      ),
    [sales, branch.id, worker, assistantManagers]
  );

  const shiftSales = useMemo(
    () => workerBranchSales.filter((s) => isSameDay(s.createdAt)),
    [workerBranchSales]
  );

  const displayedReceipts = useMemo(() => {
    if (receiptFilter === 'today') return shiftSales;
    if (receiptFilter === 'voided') {
      return workerBranchSales.filter(
        (s) => s.status === 'Voided' || s.status === 'Partially Refunded'
      );
    }
    return workerBranchSales;
  }, [receiptFilter, shiftSales, workerBranchSales]);

  const quickPickProducts = useMemo(
    () => products.filter((p) => p.isQuickPick),
    [products]
  );

  const shiftStats = useMemo(() => {
    let total = 0;
    let cash = 0;
    let momo = 0;
    for (const s of shiftSales) {
      total += getSaleNetTotal(s);
      for (const sp of getSalePaymentAllocations(s)) {
        if (sp.method === 'Cash') cash += sp.amount;
        else if (sp.method === 'Mobile Money') momo += sp.amount;
      }
    }
    return { total, cash, momo };
  }, [shiftSales]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
    );
  }, [products, searchQuery]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [searchQuery]);

  const grandTotal = useMemo(
    () => cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
    [cart]
  );

  const totalUnits = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  const activeAmountStr =
    paymentMethod === 'Cash'
      ? cashTenderedStr
      : paymentMethod === 'Mobile Money'
      ? momoAmountSentStr
      : paymentMethod === 'Card'
      ? cardAmountStr
      : creditAmountStr;

  const parsedSinglePaid = useMemo(
    () => parseCurrencyInput(activeAmountStr),
    [activeAmountStr]
  );

  const splitBreakdown = useMemo(() => {
    const list: SalePaymentSplit[] = [];
    let total = 0;
    let creditUsed = 0;
    for (const m of availablePaymentMethods) {
      const amt = parseCurrencyInput(splitAmounts[m] ?? '');
      if (amt > 0) {
        total += amt;
        if (m === 'Credit') creditUsed += amt;
        list.push({
          method: m,
          amount: amt,
          ...(m === 'Mobile Money'
            ? { mobileMoneyProvider: momoProviderPreset }
            : {}),
        });
      }
    }
    return { list, total, creditUsed };
  }, [availablePaymentMethods, splitAmounts, momoProviderPreset]);

  const parsedAmountPaid = splitEnabled
    ? splitBreakdown.total
    : parsedSinglePaid;
  const requiresCustomer = splitEnabled
    ? splitBreakdown.creditUsed > 0
    : paymentMethod === 'Credit';

  const balanceDelta = parsedAmountPaid - grandTotal;
  const isAmountShort = cart.length > 0 && parsedAmountPaid < grandTotal;
  const customerMissing = requiresCustomer && !selectedCustomer;

  const canCompleteSale =
    !shiftGateBlocked &&
    cart.length > 0 &&
    grandTotal > 0 &&
    parsedAmountPaid >= grandTotal &&
    !customerMissing;

  const getAvailableStock = (productId: string | null): number | null => {
    if (!productId) return null;
    const product = products.find((p) => p.id === productId);
    return product ? product.stockByBranch[branch.id] ?? 0 : 0;
  };

  const addProductToCart = (product: Product) => {
    const availableStock = product.stockByBranch[branch.id] ?? 0;
    const existing = cart.find((item) => item.productId === product.id);
    const currentQty = existing ? existing.quantity : 0;

    if (availableStock <= 0) {
      setStockNotice(`${product.name} is out of stock at ${branch.name}.`);
      return;
    }

    if (currentQty + 1 > availableStock) {
      setStockNotice(
        `Only ${availableStock} ${
          availableStock === 1 ? 'unit' : 'units'
        } of ${product.name} available.`
      );
      return;
    }

    setCart((prev) => {
      if (existing) {
        return prev.map((item) =>
          item.productId === product.id
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      return [
        ...prev,
        {
          id: createUniqueId('cart'),
          productId: product.id,
          name: product.name,
          unitPrice: product.sellingPrice,
          quantity: 1,
          isUnlisted: false,
        },
      ];
    });

    if (existing) {
      setQtyDrafts((prev) => {
        const next = { ...prev };
        delete next[existing.id];
        return next;
      });
    }

    setSearchQuery('');
    setIsSearchOpen(false);
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
      searchInputRef.current?.focus();
    }
  };

  const handleBarcodeMatchOrUnknown = (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;
    const matched = products.find(
      (p) => p.barcode && p.barcode.trim().toLowerCase() === code.toLowerCase()
    );
    if (matched) {
      addProductToCart(matched);
      setStockNotice(`Scanned: ${matched.name}`);
      if (!continuousScan) {
        setShowScannerModal(false);
      }
      return;
    }
    // Unknown barcode
    setShowScannerModal(false);
    setUnknownBarcode(code);
    setLinkTargetProductId(products[0]?.id ?? '');
    setUnknownBarcodeError('');
    setNewProdName('');
    setNewProdCategory('General');
    setNewProdPrice('');
    setNewProdCost('');
    setNewProdStock('10');
  };

  const updateCartQty = (cartItemId: string, delta: number) => {
    const target = cart.find((item) => item.id === cartItemId);
    if (!target) return;

    const nextQty = target.quantity + delta;
    if (nextQty <= 0) {
      setCart((prev) => prev.filter((item) => item.id !== cartItemId));
      setQtyDrafts((prev) => {
        const next = { ...prev };
        delete next[cartItemId];
        return next;
      });
      return;
    }

    if (target.productId && delta > 0) {
      const availableStock = getAvailableStock(target.productId) ?? 0;
      if (nextQty > availableStock) {
        setStockNotice(
          `Only ${availableStock} ${
            availableStock === 1 ? 'unit' : 'units'
          } of ${target.name} available.`
        );
        return;
      }
    }

    setQtyDrafts((prev) => {
      const next = { ...prev };
      delete next[cartItemId];
      return next;
    });

    setCart((prev) =>
      prev.map((item) =>
        item.id === cartItemId ? { ...item, quantity: nextQty } : item
      )
    );
  };

  const handleDirectQtyChange = (item: CartItem, rawValue: string) => {
    const digitsOnly = rawValue.replace(/\D/g, '');

    if (digitsOnly === '') {
      setQtyDrafts((prev) => ({ ...prev, [item.id]: '' }));
      return;
    }

    let parsed = parseInt(digitsOnly, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setQtyDrafts((prev) => ({ ...prev, [item.id]: '0' }));
      return;
    }

    const availableStock = getAvailableStock(item.productId);
    if (availableStock !== null) {
      if (availableStock <= 0) {
        setStockNotice(`${item.name} is out of stock.`);
        setCart((prev) => prev.filter((c) => c.id !== item.id));
        return;
      }
      if (parsed > availableStock) {
        setStockNotice(
          `Only ${availableStock} ${
            availableStock === 1 ? 'unit' : 'units'
          } of ${item.name} available.`
        );
        parsed = availableStock;
      }
    }

    setQtyDrafts((prev) => ({ ...prev, [item.id]: String(parsed) }));
    setCart((prev) =>
      prev.map((c) => (c.id === item.id ? { ...c, quantity: parsed } : c))
    );
  };

  const handleDirectQtyBlur = (item: CartItem) => {
    const draft = qtyDrafts[item.id];
    setQtyDrafts((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    const availableStock = getAvailableStock(item.productId);
    if (availableStock !== null && availableStock <= 0) {
      setStockNotice(`${item.name} is out of stock.`);
      setCart((prev) => prev.filter((c) => c.id !== item.id));
      return;
    }
    if (draft === '0' || item.quantity < 1) {
      setCart((prev) =>
        prev.map((c) => (c.id === item.id ? { ...c, quantity: 1 } : c))
      );
    } else if (availableStock !== null && item.quantity > availableStock) {
      setCart((prev) =>
        prev.map((c) => (c.id === item.id ? { ...c, quantity: availableStock } : c))
      );
    }
  };

  const removeCartItem = (cartItemId: string) => {
    setCart((prev) => prev.filter((item) => item.id !== cartItemId));
    setQtyDrafts((prev) => {
      const next = { ...prev };
      delete next[cartItemId];
      return next;
    });
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setSearchQuery('');
      setIsSearchOpen(false);
      return;
    }

    if (e.key === 'Enter') {
      const trimmed = searchQuery.trim();
      if (!trimmed) return;
      // 1. Exact barcode match takes precedence
      const exactBarcode = products.find(
        (p) =>
          p.barcode &&
          p.barcode.trim().toLowerCase() === trimmed.toLowerCase()
      );
      if (exactBarcode) {
        e.preventDefault();
        addProductToCart(exactBarcode);
        return;
      }

      // 2. If search has matching products, select highlighted
      if (filteredProducts.length > 0) {
        e.preventDefault();
        const chosen =
          filteredProducts[highlightedIndex] ?? filteredProducts[0];
        if (chosen) {
          addProductToCart(chosen);
        }
        return;
      }

      // 3. Barcode-like string with no product match -> Unknown Barcode dialog
      if (/^\d{6,14}$/.test(trimmed) || (/^[A-Za-z0-9-]{6,}$/.test(trimmed) && /\d{4,}/.test(trimmed))) {
        e.preventDefault();
        setIsSearchOpen(false);
        handleBarcodeMatchOrUnknown(trimmed);
      }
      return;
    }

    if (filteredProducts.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIsSearchOpen(true);
      setHighlightedIndex((prev) =>
        prev + 1 >= filteredProducts.length ? 0 : prev + 1
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIsSearchOpen(true);
      setHighlightedIndex((prev) =>
        prev - 1 < 0 ? filteredProducts.length - 1 : prev - 1
      );
    }
  };

  const handleAddUnlistedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = unlistedName.trim();
    const price = Number(unlistedPrice);
    const qty = Math.max(1, Math.floor(Number(unlistedQty) || 1));

    if (!trimmedName) {
      setUnlistedError('Enter an item name.');
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setUnlistedError('Enter a valid price.');
      return;
    }

    setCart((prev) => [
      ...prev,
      {
        id: `unlisted-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        productId: null,
        name: trimmedName,
        unitPrice: Math.round(price),
        quantity: qty,
        isUnlisted: true,
      },
    ]);

    setUnlistedName('');
    setUnlistedPrice('');
    setUnlistedQty('1');
    setUnlistedError('');
    setShowUnlistedModal(false);
  };

  const resetPaymentInputs = () => {
    setCashTenderedStr('');
    setMomoAmountSentStr('');
    setCardAmountStr('');
    setCreditAmountStr('');
    setSplitAmounts({
      Cash: '',
      'Mobile Money': '',
      Card: '',
      Credit: '',
    });
    setSplitEnabled(false);
    setSelectedCustomer(null);
  };

  const handleConfirmHoldCart = (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0) return;
    onHoldCart(cart, holdNote.trim() || `Cart (${totalUnits} items)`);
    setCart([]);
    setQtyDrafts({});
    resetPaymentInputs();
    setHoldNote('');
    setShowHoldModal(false);
    searchInputRef.current?.focus();
  };

  const handleRecallHeldCart = (held: HeldCart) => {
    if (cart.length > 0) {
      onHoldCart(cart, `Parked (${totalUnits} items)`);
    }

    const adjustedNames: string[] = [];
    const recalledItems: CartItem[] = [];

    for (const item of held.items) {
      const available = getAvailableStock(item.productId);
      if (available === null) {
        recalledItems.push({ ...item });
      } else if (available <= 0) {
        adjustedNames.push(`${item.name} (out of stock)`);
      } else if (item.quantity > available) {
        recalledItems.push({ ...item, quantity: available });
        adjustedNames.push(`${item.name} (adjusted to ${available})`);
      } else {
        recalledItems.push({ ...item });
      }
    }

    if (adjustedNames.length > 0) {
      setStockNotice(`Stock changed while held: ${adjustedNames.join(', ')}.`);
    }

    setCart(recalledItems);
    setQtyDrafts({});
    onDiscardHeldCart(held.id);
    resetPaymentInputs();
    setShowAllHeldPopover(false);
    searchInputRef.current?.focus();
  };

  const handleCompleteSaleClick = () => {
    if (!canCompleteSale) return;
    const stockCheck = validateCartStockForBranch(cart, products, branch.id);
    if (!stockCheck.ok) {
      setStockNotice(stockCheck.error);
      return;
    }

    const tendered = parsedAmountPaid;
    const change = Math.max(0, tendered - grandTotal);

    const primaryMethod: PaymentMethod = splitEnabled
      ? splitBreakdown.list[0]?.method ?? 'Cash'
      : paymentMethod;

    const momoSplit = splitBreakdown.list.find(
      (s) => s.method === 'Mobile Money'
    );

    try {
      const sale = onCompleteSale({
        items: cart,
        paymentMethod: primaryMethod,
        mobileMoneyProvider: splitEnabled
          ? momoSplit?.mobileMoneyProvider
          : paymentMethod === 'Mobile Money'
          ? momoProviderPreset
          : undefined,
        splitPayments: splitEnabled ? splitBreakdown.list : undefined,
        amountTendered: tendered,
        changeDue: change,
        customer:
          requiresCustomer && selectedCustomer
            ? { id: selectedCustomer.id, name: selectedCustomer.name }
            : undefined,
        shiftId: activeOpenShift?.id,
      });

      setCart([]);
      setQtyDrafts({});
      resetPaymentInputs();
      setPaymentMethod(availablePaymentMethods[0] ?? 'Cash');
      setShowMobileCheckoutSheet(false);
      setCompletedReceipt(sale);
    } catch (err) {
      setStockNotice(
        err instanceof Error ? err.message : 'Could not complete sale.'
      );
    }
  };

  const renderPaymentControls = (idPrefix: string, isMobileSheet = false) => (
    <div className="space-y-3.5">
      {/* Mode switch: Single vs Split */}
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-[#86868B]">Payment Method</p>
        {availablePaymentMethods.length > 1 && (
          <button
            type="button"
            onClick={() => setSplitEnabled((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              splitEnabled
                ? 'bg-[#0A84FF]/20 text-[#0A84FF]'
                : 'bg-white/[0.06] text-[#A1A1A6] hover:text-white'
            }`}
          >
            <SplitSquareHorizontal className="h-3 w-3" />
            {splitEnabled ? 'Single Payment' : 'Split Payment'}
          </button>
        )}
      </div>

      {!splitEnabled ? (
        <>
          <div
            className={`grid gap-1 p-1 rounded-xl bg-white/[0.06] ${
              availablePaymentMethods.length === 1
                ? 'grid-cols-1'
                : availablePaymentMethods.length === 2 ||
                  availablePaymentMethods.length === 4
                ? 'grid-cols-2'
                : 'grid-cols-3'
            }`}
          >
            {availablePaymentMethods.map((method) => {
              const active = paymentMethod === method;
              return (
                <button
                  key={method}
                  type="button"
                  onClick={() => setPaymentMethod(method)}
                  className={`${
                    isMobileSheet ? 'min-h-[44px]' : 'py-1.5'
                  } rounded-lg px-2 text-xs font-medium transition-all whitespace-nowrap ${
                    active
                      ? 'bg-[#2C2C2E] text-white shadow-sm'
                      : 'text-[#86868B] hover:text-white'
                  }`}
                >
                  {method}
                </button>
              );
            })}
          </div>

          {/* Customer picker if Credit */}
          {paymentMethod === 'Credit' && (
            <div className="rounded-xl border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#FF9F0A]">
                  Customer Account Required
                </span>
                <button
                  type="button"
                  onClick={() => setShowCustomerModal(true)}
                  className="text-xs font-semibold text-[#0A84FF] hover:text-[#409CFF] whitespace-nowrap"
                >
                  {selectedCustomer ? 'Change' : 'Select Customer'}
                </button>
              </div>
              {selectedCustomer ? (
                <p className="text-xs text-white font-medium flex items-center gap-1.5">
                  <UserCheck className="h-3.5 w-3.5 text-[#30D158] shrink-0" />
                  {selectedCustomer.name} · {selectedCustomer.phone}
                </p>
              ) : (
                <p className="text-[11px] text-[#A1A1A6]">
                  Choose or add a customer before recording a credit sale.
                </p>
              )}
            </div>
          )}

          {paymentMethod === 'Cash' ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-cash-tendered`}
                  className="text-xs font-medium text-[#86868B]"
                >
                  Amount Given ({currency})
                </label>
                <div className="flex items-center gap-2.5">
                  {grandTotal > 0 && (
                    <button
                      type="button"
                      onClick={() => setCashTenderedStr(String(grandTotal))}
                      className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] py-0.5"
                    >
                      Exact
                    </button>
                  )}
                  {cashTenderedStr && (
                    <button
                      type="button"
                      onClick={() => setCashTenderedStr('')}
                      className="text-xs text-[#86868B] hover:text-white py-0.5"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <input
                id={`${idPrefix}-cash-tendered`}
                type="text"
                inputMode="numeric"
                value={formatCurrencyDigits(cashTenderedStr)}
                onChange={(e) =>
                  setCashTenderedStr(sanitizeCurrencyDigits(e.target.value))
                }
                placeholder="0"
                className={`w-full ${
                  isMobileSheet ? 'min-h-[48px] text-xl' : 'text-lg'
                } rounded-xl bg-black border border-white/[0.12] px-3.5 py-2 font-mono font-medium text-white tabular-nums placeholder:text-[#3A3A3C] focus:outline-none focus:border-[#0A84FF] transition-colors`}
              />
            </div>
          ) : paymentMethod === 'Mobile Money' ? (
            <div className="space-y-3">
              <div>
                <p className="text-xs font-medium text-[#86868B] mb-1.5">
                  Service Provider
                </p>
                <div
                  className={`grid gap-2 ${
                    availableMomoProviders.length === 1
                      ? 'grid-cols-1'
                      : 'grid-cols-2'
                  }`}
                >
                  {availableMomoProviders.map((provider) => {
                    const active = momoProviderPreset === provider;
                    return (
                      <button
                        key={provider}
                        type="button"
                        onClick={() => setMomoProviderPreset(provider)}
                        className={`${
                          isMobileSheet ? 'min-h-[48px]' : 'py-2'
                        } rounded-xl border px-3 flex items-center justify-center gap-2 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#0A84FF]/15 border-[#0A84FF] text-white'
                            : 'bg-black border-white/[0.08] text-[#A1A1A6] hover:text-white hover:border-white/[0.16]'
                        }`}
                      >
                        {provider === 'MTN MoMo' ? (
                          <MtnLogo />
                        ) : (
                          <AirtelLogo />
                        )}
                        <span>{provider}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={`${idPrefix}-momo-amount`}
                    className="text-xs font-medium text-[#86868B]"
                  >
                    Money Sent ({currency})
                  </label>
                  <div className="flex items-center gap-2.5">
                    {grandTotal > 0 && (
                      <button
                        type="button"
                        onClick={() => setMomoAmountSentStr(String(grandTotal))}
                        className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] py-0.5"
                      >
                        Exact
                      </button>
                    )}
                    {momoAmountSentStr && (
                      <button
                        type="button"
                        onClick={() => setMomoAmountSentStr('')}
                        className="text-xs text-[#86868B] hover:text-white py-0.5"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
                <input
                  id={`${idPrefix}-momo-amount`}
                  type="text"
                  inputMode="numeric"
                  value={formatCurrencyDigits(momoAmountSentStr)}
                  onChange={(e) =>
                    setMomoAmountSentStr(sanitizeCurrencyDigits(e.target.value))
                  }
                  placeholder="0"
                  className={`w-full ${
                    isMobileSheet ? 'min-h-[48px] text-xl' : 'text-lg'
                  } rounded-xl bg-black border border-white/[0.12] px-3.5 py-2 font-mono font-medium text-white tabular-nums placeholder:text-[#3A3A3C] focus:outline-none focus:border-[#0A84FF] transition-colors`}
                />
              </div>
            </div>
          ) : paymentMethod === 'Card' ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-card-amount`}
                  className="text-xs font-medium text-[#86868B]"
                >
                  Card Charged ({currency})
                </label>
                <div className="flex items-center gap-2.5">
                  {grandTotal > 0 && (
                    <button
                      type="button"
                      onClick={() => setCardAmountStr(String(grandTotal))}
                      className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] py-0.5"
                    >
                      Exact
                    </button>
                  )}
                  {cardAmountStr && (
                    <button
                      type="button"
                      onClick={() => setCardAmountStr('')}
                      className="text-xs text-[#86868B] hover:text-white py-0.5"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <input
                id={`${idPrefix}-card-amount`}
                type="text"
                inputMode="numeric"
                value={formatCurrencyDigits(cardAmountStr)}
                onChange={(e) =>
                  setCardAmountStr(sanitizeCurrencyDigits(e.target.value))
                }
                placeholder="0"
                className={`w-full ${
                  isMobileSheet ? 'min-h-[48px] text-xl' : 'text-lg'
                } rounded-xl bg-black border border-white/[0.12] px-3.5 py-2 font-mono font-medium text-white tabular-nums placeholder:text-[#3A3A3C] focus:outline-none focus:border-[#0A84FF] transition-colors`}
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-credit-amount`}
                  className="text-xs font-medium text-[#86868B]"
                >
                  Credit Amount ({currency})
                </label>
                <div className="flex items-center gap-2.5">
                  {grandTotal > 0 && (
                    <button
                      type="button"
                      onClick={() => setCreditAmountStr(String(grandTotal))}
                      className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] py-0.5"
                    >
                      Exact
                    </button>
                  )}
                  {creditAmountStr && (
                    <button
                      type="button"
                      onClick={() => setCreditAmountStr('')}
                      className="text-xs text-[#86868B] hover:text-white py-0.5"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <input
                id={`${idPrefix}-credit-amount`}
                type="text"
                inputMode="numeric"
                value={formatCurrencyDigits(creditAmountStr)}
                onChange={(e) =>
                  setCreditAmountStr(sanitizeCurrencyDigits(e.target.value))
                }
                placeholder="0"
                className={`w-full ${
                  isMobileSheet ? 'min-h-[48px] text-xl' : 'text-lg'
                } rounded-xl bg-black border border-white/[0.12] px-3.5 py-2 font-mono font-medium text-white tabular-nums placeholder:text-[#3A3A3C] focus:outline-none focus:border-[#0A84FF] transition-colors`}
              />
            </div>
          )}
        </>
      ) : (
        /* Split Payment Editor */
        <div className="space-y-2.5">
          {availablePaymentMethods.map((method) => {
            const valStr = splitAmounts[method] ?? '';
            const otherSum =
              splitBreakdown.total - parseCurrencyInput(valStr);
            const remForMethod = Math.max(0, grandTotal - otherSum);
            return (
              <div
                key={method}
                className="rounded-xl border border-white/[0.08] bg-black/50 p-2.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-white">
                    {method === 'Mobile Money'
                      ? `${method} (${momoProviderPreset})`
                      : method}
                  </span>
                  {grandTotal > 0 && remForMethod > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSplitAmounts((prev) => ({
                          ...prev,
                          [method]: String(remForMethod),
                        }))
                      }
                      className="text-[11px] font-medium text-[#0A84FF] hover:text-[#409CFF]"
                    >
                      Fill ({formatCurrency(remForMethod, currency)})
                    </button>
                  )}
                </div>
                {method === 'Mobile Money' && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {availableMomoProviders.map((prov) => (
                      <button
                        key={prov}
                        type="button"
                        onClick={() => setMomoProviderPreset(prov)}
                        className={`rounded-lg py-1 px-2 text-[11px] font-medium border transition-colors ${
                          momoProviderPreset === prov
                            ? 'border-[#0A84FF] bg-[#0A84FF]/15 text-white'
                            : 'border-white/[0.08] bg-black text-[#86868B]'
                        }`}
                      >
                        {prov}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label={`Split ${method} amount`}
                  value={formatCurrencyDigits(valStr)}
                  onChange={(e) =>
                    setSplitAmounts((prev) => ({
                      ...prev,
                      [method]: sanitizeCurrencyDigits(e.target.value),
                    }))
                  }
                  placeholder="0"
                  className="w-full rounded-lg bg-[#0C0C0E] border border-white/[0.1] px-3 py-1.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
            );
          })}

          {splitBreakdown.creditUsed > 0 && (
            <div className="rounded-xl border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 p-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-[#FF9F0A]">
                  Credit Customer
                </p>
                <p className="text-xs text-white truncate">
                  {selectedCustomer
                    ? `${selectedCustomer.name} · ${selectedCustomer.phone}`
                    : 'Required for Credit portion'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomerModal(true)}
                className="text-xs font-semibold text-[#0A84FF] shrink-0"
              >
                {selectedCustomer ? 'Change' : 'Select'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const navTabs: { id: RegisterView; label: string; badge?: number }[] = [
    { id: 'register', label: 'Register' },
    ...(onOpenShift
      ? [{ id: 'shift' as const, label: 'Shift' }]
      : []),
    { id: 'credit', label: 'Credit' },
    {
      id: 'receipts',
      label: 'Receipts',
      badge: shiftSales.length,
    },
    ...(onCreateItemRequest
      ? [{ id: 'request' as const, label: 'Request Item' }]
      : []),
  ];

  return (
    <div className="min-h-dvh bg-black text-[#F5F5F7] flex flex-col">
      {/* Slim Minimalist Header */}
      <header className="border-b border-white/[0.08] bg-black/90 backdrop-blur-xl sticky top-0 z-30 shrink-0">
        <div className="w-full px-4 sm:px-6 h-12 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex items-center gap-2 text-sm font-display font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
              <BrandMark className="h-4 w-4 text-white shrink-0" />
              Point of Sale
            </span>
            <span className="text-white/20 hidden sm:inline" aria-hidden="true">
              /
            </span>
            <span className="hidden sm:inline text-xs text-[#86868B] truncate">
              <span className="text-[#F5F5F7] font-medium">{branch.name}</span>
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
              {worker.fullName}
              {roleSubtitle ? ` (${roleSubtitle})` : ''}
            </span>
          </div>

          {headerCenter && (
            <div className="hidden sm:flex items-center justify-center shrink-0">
              {headerCenter}
            </div>
          )}

          <div className="flex items-center gap-2 shrink-0">
            {/* Online/Offline Pill */}
            <span
              className={`hidden md:inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium border whitespace-nowrap ${
                isOnline
                  ? 'border-[#30D158]/25 bg-[#30D158]/10 text-[#30D158]'
                  : 'border-[#FF9F0A]/35 bg-[#FF9F0A]/15 text-[#FF9F0A]'
              }`}
            >
              {isOnline ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              {isOnline ? 'Online' : 'Offline'}
              {offlineQueuedCount > 0 ? ` · ${offlineQueuedCount} queued` : ''}
            </span>

            <button
              type="button"
              onClick={onLockTerminal}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <LogOut className="h-3.5 w-3.5" />
              {exitLabel}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Branch / Assistant Switcher Strip */}
      <div className="sm:hidden border-b border-white/[0.08] bg-[#080809] px-4 py-2 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2 text-xs text-[#86868B]">
          <span className="truncate">
            <span className="text-white font-medium">{branch.name}</span>
            <span className="mx-1.5" aria-hidden="true">
              ·
            </span>
            {worker.fullName}
            {roleSubtitle ? ` (${roleSubtitle})` : ''}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium shrink-0 ${
              isOnline
                ? 'bg-[#30D158]/10 text-[#30D158]'
                : 'bg-[#FF9F0A]/15 text-[#FF9F0A]'
            }`}
          >
            {isOnline ? 'Online' : 'Offline'}
            {offlineQueuedCount > 0 ? ` (${offlineQueuedCount})` : ''}
          </span>
        </div>
        {headerCenter}
      </div>

      {/* Navigation & Shift Status Sub-Bar */}
      <div className="border-b border-white/[0.08] bg-[#060608] px-4 sm:px-6 py-1.5 flex items-center justify-between gap-2 shrink-0">
        <nav
          aria-label="Register sections"
          className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5 min-w-0"
        >
          {navTabs.map((tab) => {
            const active = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveView(tab.id)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#2C2C2E] text-white'
                    : 'text-[#86868B] hover:text-white'
                }`}
              >
                {tab.label}
                {typeof tab.badge === 'number' ? ` (${tab.badge})` : ''}
              </button>
            );
          })}
        </nav>

        {onOpenShift && (
          <div className="shrink-0">
            {activeOpenShift ? (
              <button
                type="button"
                onClick={() => setActiveView('shift')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#30D158]/30 bg-[#30D158]/10 px-2.5 py-1 text-[11px] font-medium text-[#30D158] hover:bg-[#30D158]/15 whitespace-nowrap"
              >
                <Clock className="h-3 w-3" />
                <span>Shift Open · {formatTime(activeOpenShift.openedAt)}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowOpenShiftModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FF9F0A] px-2.5 py-1 text-[11px] font-semibold text-black hover:bg-[#FFB340] whitespace-nowrap"
              >
                Open Shift
              </button>
            )}
          </div>
        )}
      </div>

      {/* REGISTER VIEW */}
      {activeView === 'register' ? (
        <>
          {shiftGateBlocked && (
            <div className="border-b border-[#FF9F0A]/30 bg-[#FF9F0A]/10 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-[#FF9F0A] font-medium">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  Open Shift to Start Selling — enter your opening cash float before completing any sale.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowOpenShiftModal(true)}
                className="rounded-lg bg-[#FF9F0A] px-3 py-1.5 text-xs font-semibold text-black hover:bg-[#FFB340] whitespace-nowrap"
              >
                Open Shift to Start Selling
              </button>
            </div>
          )}

          <div className="flex-1 w-full grid grid-cols-1 lg:grid-cols-[1fr_360px] items-stretch pb-[68px] lg:pb-0">
            {/* Left Section: Search + Quick Picks + Held + Cart */}
            <div className="flex flex-col min-w-0">
              {/* Search + Scan + Unlisted */}
              <div className="px-4 sm:px-6 py-3 flex items-stretch gap-2">
                <div ref={searchContainerRef} className="relative flex-1 min-w-0">
                  <Search className="h-4 w-4 text-[#86868B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onFocus={() => setIsSearchOpen(true)}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setIsSearchOpen(true);
                    }}
                    onKeyDown={handleSearchKeyDown}
                    placeholder="Search name or scan barcode..."
                    aria-label="Search products manually"
                    className="w-full min-h-[44px] rounded-xl bg-[#111113] border border-white/[0.09] pl-10 pr-14 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        searchInputRef.current?.focus();
                      }}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-medium text-[#86868B] hover:text-white transition-colors"
                    >
                      Clear
                    </button>
                  )}

                  {/* Instant Search Results */}
                  {isSearchOpen && searchQuery.trim().length > 0 && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl border border-white/[0.1] bg-[#1C1C1E]/95 backdrop-blur-2xl shadow-2xl overflow-hidden max-h-80 overflow-y-auto">
                      {filteredProducts.length === 0 ? (
                        <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-white">
                              No match for "{searchQuery}"
                            </p>
                            <p className="text-xs text-[#86868B] mt-0.5">
                              Add as unlisted item or check unknown barcode
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {onLinkProductBarcode && (
                              <button
                                type="button"
                                onClick={() => {
                                  const q = searchQuery.trim();
                                  setIsSearchOpen(false);
                                  handleBarcodeMatchOrUnknown(q);
                                }}
                                className="rounded-lg border border-white/[0.14] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/[0.08] whitespace-nowrap"
                              >
                                Link Barcode
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setUnlistedName(searchQuery.trim());
                                setSearchQuery('');
                                setIsSearchOpen(false);
                                setShowUnlistedModal(true);
                              }}
                              className="rounded-lg bg-[#0A84FF] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0077ED] transition-colors whitespace-nowrap"
                            >
                              Add "{searchQuery.trim()}"
                            </button>
                          </div>
                        </div>
                      ) : (
                        <ul role="listbox" aria-label="Matching products">
                          {filteredProducts.map((product, idx) => {
                            const stock = product.stockByBranch[branch.id] ?? 0;
                            const isHighlighted = idx === highlightedIndex;
                            const isLow =
                              stock > 0 && stock <= product.lowStockThreshold;

                            return (
                              <li key={product.id}>
                                <button
                                  type="button"
                                  onMouseEnter={() => setHighlightedIndex(idx)}
                                  onClick={() => addProductToCart(product)}
                                  className={`w-full px-4 py-2.5 flex items-center justify-between gap-4 text-left border-b border-white/[0.06] last:border-b-0 transition-colors ${
                                    isHighlighted
                                      ? 'bg-white/[0.08]'
                                      : 'hover:bg-white/[0.04]'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <p className="text-sm font-medium text-white truncate">
                                      {product.name}
                                    </p>
                                    <p className="text-xs text-[#86868B] mt-0.5">
                                      {product.category}{' '}
                                      {product.barcode ? `· ${product.barcode} ` : ''}
                                      <span aria-hidden="true">·</span>{' '}
                                      <span
                                        className={
                                          stock <= 0
                                            ? 'text-[#FF453A]'
                                            : isLow
                                            ? 'text-[#FF9F0A]'
                                            : 'text-[#30D158]'
                                        }
                                      >
                                        {stock <= 0
                                          ? 'Out of stock'
                                          : `${stock} in stock`}
                                      </span>
                                    </p>
                                  </div>
                                  <span className="font-mono text-sm font-medium text-white tabular-nums shrink-0">
                                    {formatCurrency(
                                      product.sellingPrice,
                                      currency
                                    )}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                </div>

                {cameraScannerEnabled && (
                  <button
                    type="button"
                    onClick={() => setShowScannerModal(true)}
                    aria-label="Scan barcode with camera"
                    className="min-h-[44px] rounded-xl border border-white/[0.09] bg-[#111113] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white hover:bg-[#1C1C1E] hover:border-white/[0.16] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Camera className="h-4 w-4 text-[#0A84FF]" />
                    <span className="hidden sm:inline">Scan</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowUnlistedModal(true)}
                  className="min-h-[44px] rounded-xl border border-white/[0.09] bg-[#111113] px-3 sm:px-3.5 text-xs font-medium text-[#0A84FF] hover:bg-[#1C1C1E] hover:border-white/[0.16] transition-colors whitespace-nowrap shrink-0"
                >
                  <span className="sm:hidden">+ Unlisted</span>
                  <span className="hidden sm:inline">+ Unlisted Item</span>
                </button>
              </div>

              {stockNotice && (
                <div className="mx-4 sm:mx-6 mb-3 rounded-lg border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 px-3.5 py-2 flex items-center justify-between text-xs font-medium text-[#FF9F0A]">
                  <span>{stockNotice}</span>
                  <button
                    type="button"
                    onClick={() => setStockNotice(null)}
                    aria-label="Dismiss notice"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* Quick Picks Strip */}
              {quickPickProducts.length > 0 && (
                <section aria-label="Quick picks" className="px-4 sm:px-6 pb-3">
                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
                    <span className="text-[11px] font-medium text-[#86868B] whitespace-nowrap shrink-0">
                      Quick Picks:
                    </span>
                    {quickPickProducts.map((product) => {
                      const branchStock = product.stockByBranch[branch.id] ?? 0;
                      const inCartQty =
                        cart.find((item) => item.productId === product.id)
                          ?.quantity ?? 0;
                      const remaining = Math.max(0, branchStock - inCartQty);
                      const disabled = remaining <= 0;

                      return (
                        <button
                          key={product.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => addProductToCart(product)}
                          className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                            disabled
                              ? 'border-white/[0.04] bg-[#0C0C0E] text-[#6E6E73] cursor-not-allowed'
                              : 'border-white/[0.08] bg-[#111113] text-[#F5F5F7] hover:bg-[#1C1C1E] hover:border-white/[0.18] active:scale-[0.98]'
                          }`}
                        >
                          <span className="font-medium truncate max-w-[140px]">
                            {product.name}
                          </span>
                          <span className="font-mono text-[#A1A1A6] tabular-nums">
                            {formatCurrency(product.sellingPrice, currency)}
                          </span>
                          <span
                            className={`text-[10px] font-mono tabular-nums ${
                              remaining <= 0
                                ? 'text-[#FF453A]'
                                : remaining <= product.lowStockThreshold
                                ? 'text-[#FF9F0A]'
                                : 'text-[#30D158]'
                            }`}
                          >
                            {remaining <= 0 ? '0 left' : `${remaining}`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Held Carts Strip (capped at 3 visible chips + +N more popover) */}
              {branchHeldCarts.length > 0 && (
                <section
                  aria-label="Held carts"
                  className="px-4 sm:px-6 pb-3 relative flex flex-wrap items-center gap-2"
                >
                  <span className="text-xs font-medium text-[#FF9F0A] mr-1">
                    Held ({branchHeldCarts.length}):
                  </span>
                  {branchHeldCarts.slice(0, 3).map((hc) => {
                    const hcTotal = hc.items.reduce(
                      (s, i) => s + i.unitPrice * i.quantity,
                      0
                    );
                    const hcCount = hc.items.reduce(
                      (s, i) => s + i.quantity,
                      0
                    );

                    return (
                      <div
                        key={hc.id}
                        className="inline-flex items-center rounded-lg border border-[#FF9F0A]/25 bg-[#111113] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => handleRecallHeldCart(hc)}
                          className="inline-flex items-center gap-2 px-3 py-1.5 text-xs text-[#F5F5F7] hover:bg-white/[0.06] transition-colors"
                        >
                          <span className="font-medium truncate max-w-[120px]">
                            {hc.note}
                          </span>
                          <span className="text-[#86868B]" aria-hidden="true">
                            ·
                          </span>
                          <span className="tabular-nums text-[#A1A1A6]">
                            {hcCount}
                          </span>
                          <span className="font-mono tabular-nums text-[#FF9F0A]">
                            {formatCurrency(hcTotal, currency)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDiscardHeldCart(hc.id)}
                          aria-label={`Discard held cart ${hc.note}`}
                          className="px-2 py-1.5 text-[#86868B] hover:text-[#FF453A] border-l border-white/[0.06] transition-colors"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    );
                  })}

                  {branchHeldCarts.length > 3 && (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setShowAllHeldPopover((v) => !v)}
                        className="rounded-lg border border-white/[0.12] bg-[#1C1C1E] px-2.5 py-1.5 text-xs font-medium text-[#FF9F0A] hover:bg-white/[0.08]"
                      >
                        +{branchHeldCarts.length - 3} more
                      </button>
                      {showAllHeldPopover && (
                        <div className="absolute left-0 top-full mt-1.5 z-30 w-64 rounded-2xl border border-white/[0.12] bg-[#1C1C1E] shadow-2xl p-2 space-y-1.5">
                          {branchHeldCarts.slice(3).map((hc) => {
                            const hcTotal = hc.items.reduce(
                              (s, i) => s + i.unitPrice * i.quantity,
                              0
                            );
                            return (
                              <div
                                key={hc.id}
                                className="flex items-center justify-between gap-2 rounded-xl bg-black/50 px-2.5 py-2"
                              >
                                <button
                                  type="button"
                                  onClick={() => handleRecallHeldCart(hc)}
                                  className="text-left min-w-0 flex-1"
                                >
                                  <p className="text-xs font-medium text-white truncate">
                                    {hc.note}
                                  </p>
                                  <p className="text-[11px] font-mono text-[#FF9F0A]">
                                    {formatCurrency(hcTotal, currency)}
                                  </p>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDiscardHeldCart(hc.id)}
                                  aria-label={`Discard ${hc.note}`}
                                  className="p-1 text-[#86868B] hover:text-[#FF453A]"
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              {/* Cart Section */}
              <section className="flex-1 flex flex-col border-t border-white/[0.08]">
                <div className="px-4 sm:px-6 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-4 bg-[#080809]">
                  <div className="flex items-baseline gap-2.5">
                    <h2 className="text-sm font-display font-semibold text-white">
                      Cart
                    </h2>
                    <span className="text-xs text-[#86868B] tabular-nums">
                      {totalUnits} {totalUnits === 1 ? 'item' : 'items'}
                    </span>
                  </div>

                  {cart.length > 0 && (
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => setShowHoldModal(true)}
                        className="text-xs font-medium text-[#FF9F0A] hover:text-[#FFB340] transition-colors whitespace-nowrap py-1"
                      >
                        Hold Cart
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCart([]);
                          setQtyDrafts({});
                          resetPaymentInputs();
                          if (
                            typeof window !== 'undefined' &&
                            window.innerWidth >= 1024
                          ) {
                            searchInputRef.current?.focus();
                          }
                        }}
                        className="text-xs font-medium text-[#86868B] hover:text-[#FF453A] transition-colors whitespace-nowrap py-1"
                      >
                        Clear Cart
                      </button>
                    </div>
                  )}
                </div>

                {cart.length === 0 ? (
                  <div className="px-4 sm:px-6 py-12 lg:py-24 flex flex-col items-center justify-center text-center">
                    <p className="text-sm font-medium text-[#A1A1A6]">
                      Cart is empty
                    </p>
                    <p className="text-xs text-[#6E6E73] mt-1 max-w-xs">
                      Search a product, scan a barcode, or add an unlisted item
                      to begin
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Phone Cart Rows */}
                    <div className="md:hidden divide-y divide-white/[0.06]">
                      {cart.map((item) => {
                        const availableStock = getAvailableStock(
                          item.productId
                        );
                        const atMaxStock =
                          availableStock !== null &&
                          item.quantity >= availableStock;
                        const inputValue =
                          item.id in qtyDrafts
                            ? qtyDrafts[item.id]
                            : String(item.quantity);

                        return (
                          <div key={item.id} className="px-4 py-3.5 space-y-2.5">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-white leading-snug">
                                  {item.name}
                                </p>
                                <p className="text-xs text-[#86868B] tabular-nums mt-0.5">
                                  {formatCurrency(item.unitPrice, currency)} each
                                  <span className="mx-1.5" aria-hidden="true">
                                    ·
                                  </span>
                                  {item.isUnlisted
                                    ? 'Unlisted'
                                    : availableStock !== null
                                    ? `${availableStock} in stock`
                                    : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono text-sm font-semibold text-white tabular-nums">
                                  {formatCurrency(
                                    item.unitPrice * item.quantity,
                                    currency
                                  )}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => removeCartItem(item.id)}
                                  aria-label={`Remove ${item.name}`}
                                  className="h-10 w-10 min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-[#6E6E73] hover:text-[#FF453A] active:bg-white/[0.06] transition-colors"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </div>

                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => updateCartQty(item.id, -1)}
                                aria-label={`Decrease ${item.name} quantity`}
                                className="h-10 w-10 min-h-[40px] min-w-[40px] rounded-xl bg-white/[0.08] flex items-center justify-center text-white active:scale-95 transition-transform"
                              >
                                <Minus className="h-4 w-4" />
                              </button>
                              <input
                                type="text"
                                inputMode="numeric"
                                value={inputValue}
                                onChange={(e) =>
                                  handleDirectQtyChange(item, e.target.value)
                                }
                                onBlur={() => handleDirectQtyBlur(item)}
                                aria-label={`Quantity for ${item.name}`}
                                className="w-14 h-10 min-h-[40px] rounded-xl bg-black/60 border border-white/[0.12] text-center font-mono text-sm font-semibold text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                              />
                              <button
                                type="button"
                                onClick={() => updateCartQty(item.id, 1)}
                                aria-label={`Increase ${item.name} quantity`}
                                className={`h-10 w-10 min-h-[40px] min-w-[40px] rounded-xl bg-white/[0.08] flex items-center justify-center active:scale-95 transition-transform ${
                                  atMaxStock ? 'text-[#6E6E73]' : 'text-white'
                                }`}
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Tablet & Desktop Cart Table */}
                    <div className="hidden md:block flex-1 overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                            <th className="py-2 px-6">Item</th>
                            <th className="py-2 px-3 text-right">Price</th>
                            <th className="py-2 px-3 text-center">Quantity</th>
                            <th className="py-2 px-4 text-right">Subtotal</th>
                            <th className="py-2 pr-6 w-10 text-right">
                              <span className="sr-only">Remove</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06] text-sm">
                          {cart.map((item) => {
                            const availableStock = getAvailableStock(
                              item.productId
                            );
                            const atMaxStock =
                              availableStock !== null &&
                              item.quantity >= availableStock;
                            const inputValue =
                              item.id in qtyDrafts
                                ? qtyDrafts[item.id]
                                : String(item.quantity);

                            return (
                              <tr
                                key={item.id}
                                className="hover:bg-white/[0.02] transition-colors"
                              >
                                <td className="py-2.5 px-6">
                                  <div className="font-medium text-white">
                                    {item.name}
                                  </div>
                                  {item.isUnlisted ? (
                                    <span className="text-[11px] text-[#86868B]">
                                      Unlisted item
                                    </span>
                                  ) : (
                                    availableStock !== null && (
                                      <span className="text-[11px] text-[#6E6E73] tabular-nums">
                                        {availableStock} available
                                      </span>
                                    )
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                                  {formatCurrency(item.unitPrice, currency)}
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="flex items-center justify-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => updateCartQty(item.id, -1)}
                                      aria-label={`Decrease ${item.name} quantity`}
                                      className="h-7 w-7 rounded-lg bg-white/[0.07] flex items-center justify-center text-white hover:bg-white/[0.14] transition-colors shrink-0"
                                    >
                                      <Minus className="h-3.5 w-3.5" />
                                    </button>
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      value={inputValue}
                                      onChange={(e) =>
                                        handleDirectQtyChange(
                                          item,
                                          e.target.value
                                        )
                                      }
                                      onBlur={() => handleDirectQtyBlur(item)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                          e.currentTarget.blur();
                                        }
                                      }}
                                      aria-label={`Quantity for ${item.name}`}
                                      className="w-12 h-7 rounded-lg bg-black/50 border border-white/[0.1] text-center font-mono text-sm font-medium text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => updateCartQty(item.id, 1)}
                                      aria-label={`Increase ${item.name} quantity`}
                                      className={`h-7 w-7 rounded-lg bg-white/[0.07] flex items-center justify-center transition-colors shrink-0 ${
                                        atMaxStock
                                          ? 'text-[#6E6E73] hover:bg-white/[0.07]'
                                          : 'text-white hover:bg-white/[0.14]'
                                      }`}
                                    >
                                      <Plus className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </td>
                                <td className="py-2.5 px-4 text-right font-mono font-medium text-white tabular-nums whitespace-nowrap">
                                  {formatCurrency(
                                    item.unitPrice * item.quantity,
                                    currency
                                  )}
                                </td>
                                <td className="py-2.5 pr-6 text-right">
                                  <button
                                    type="button"
                                    onClick={() => removeCartItem(item.id)}
                                    aria-label={`Remove ${item.name}`}
                                    className="rounded-lg p-1.5 text-[#6E6E73] hover:text-[#FF453A] transition-colors"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>

              {/* Mobile Footer inside Register left pane */}
              <footer className="lg:hidden border-t border-white/[0.08] px-4 py-3 flex items-center justify-between gap-2 text-xs text-[#86868B]">
                <span>{branch.name}</span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveView('settings');
                    window.scrollTo(0, 0);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1A6] hover:text-white transition-colors whitespace-nowrap py-1"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Settings
                </button>
              </footer>
            </div>

            {/* Desktop Right Payout Section */}
            <aside className="hidden lg:flex border-l border-white/[0.08] bg-[#09090B] px-6 py-4 flex-col gap-3.5">
              <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-white/[0.07]">
                <span className="text-xs font-medium text-[#86868B]">
                  Grand Total
                </span>
                <span className="text-2xl font-display font-semibold text-white tabular-nums tracking-tight">
                  {formatCurrency(grandTotal, currency)}
                </span>
              </div>

              {renderPaymentControls('desktop', false)}

              {/* Balance Summary */}
              <div className="pt-3 border-t border-white/[0.07] space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#86868B]">
                    {cart.length === 0
                      ? 'Balance / Change'
                      : balanceDelta >= 0
                      ? 'Balance / Change'
                      : 'Amount Short'}
                  </span>
                  <span
                    className={`font-mono text-base font-semibold tabular-nums ${
                      cart.length === 0
                        ? 'text-[#6E6E73]'
                        : balanceDelta >= 0
                        ? 'text-[#30D158]'
                        : 'text-[#FF453A]'
                    }`}
                  >
                    {cart.length === 0
                      ? formatCurrency(0, currency)
                      : formatCurrency(Math.abs(balanceDelta), currency)}
                  </span>
                </div>
                {isAmountShort && (
                  <p className="text-[11px] text-[#FF453A]">
                    Amount entered is less than the grand total.
                  </p>
                )}
                {customerMissing && cart.length > 0 && (
                  <p className="text-[11px] text-[#FF9F0A]">
                    Select a customer account for Credit sales.
                  </p>
                )}
              </div>

              {shiftGateBlocked ? (
                <button
                  type="button"
                  onClick={() => setShowOpenShiftModal(true)}
                  className="w-full rounded-xl bg-[#FF9F0A] py-2.5 px-4 text-sm font-semibold text-black hover:bg-[#FFB340] transition-colors"
                >
                  Open Shift to Start Selling
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!canCompleteSale}
                  onClick={handleCompleteSaleClick}
                  className="w-full rounded-xl bg-[#0A84FF] py-2.5 px-4 text-sm font-semibold text-white hover:bg-[#0077ED] disabled:bg-white/[0.06] disabled:text-[#6E6E73] disabled:cursor-not-allowed transition-colors"
                >
                  Complete Sale & Show Receipt
                </button>
              )}
            </aside>
          </div>

          {/* Desktop Bottom Bar */}
          <footer className="hidden lg:block border-t border-white/[0.08] bg-[#080809] shrink-0">
            <div className="w-full px-6 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 text-xs text-[#86868B]">
                <Receipt className="h-3.5 w-3.5 text-[#0A84FF] shrink-0" />
                <span>
                  <span className="text-white font-medium">Shift Summary</span>
                  <span className="mx-2" aria-hidden="true">
                    ·
                  </span>
                  <span className="tabular-nums">
                    {shiftSales.length}{' '}
                    {shiftSales.length === 1 ? 'receipt' : 'receipts'}
                  </span>
                  <span className="mx-2" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono text-[#F5F5F7] tabular-nums">
                    Total Made: {formatCurrency(shiftStats.total, currency)}
                  </span>
                </span>
              </div>

              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => {
                    setActiveView('settings');
                    window.scrollTo(0, 0);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1A6] hover:text-white transition-colors whitespace-nowrap"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Settings
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('receipts')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors whitespace-nowrap"
                >
                  My Receipts ({shiftSales.length})
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </footer>

          {/* Mobile & Tablet Sticky Thumb Checkout Bar */}
          <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-white/[0.1] bg-[#0B0B0D]/95 backdrop-blur-xl px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
            {cart.length === 0 ? (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] text-[#86868B]">
                    Shift Total ({shiftSales.length}{' '}
                    {shiftSales.length === 1 ? 'receipt' : 'receipts'})
                  </p>
                  <p className="text-sm font-mono font-semibold text-white tabular-nums truncate">
                    {formatCurrency(shiftStats.total, currency)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveView('receipts')}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#1C1C1E] px-4 text-xs font-semibold text-white hover:bg-[#252528] transition-colors whitespace-nowrap shrink-0"
                >
                  <Receipt className="h-3.5 w-3.5 text-[#0A84FF]" />
                  My Receipts ({shiftSales.length})
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[11px] text-[#86868B]">
                    <span>
                      {totalUnits} {totalUnits === 1 ? 'item' : 'items'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => setActiveView('receipts')}
                      className="font-medium text-[#0A84FF]"
                    >
                      Receipts ({shiftSales.length})
                    </button>
                  </div>
                  <p className="text-lg font-display font-semibold text-white tabular-nums truncate leading-tight">
                    {formatCurrency(grandTotal, currency)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowMobileCheckoutSheet(true)}
                  className="min-h-[44px] rounded-xl bg-[#0A84FF] px-5 text-sm font-semibold text-white hover:bg-[#0077ED] active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
                >
                  Charge
                </button>
              </div>
            )}
          </div>

          {/* Mobile Payment Bottom Sheet */}
          {showMobileCheckoutSheet && (
            <div
              className="lg:hidden fixed inset-0 z-50 flex items-end bg-black/75 backdrop-blur-sm"
              role="dialog"
              aria-modal="true"
              aria-label="Mobile checkout payment"
            >
              <div className="w-full rounded-t-3xl border-t border-white/[0.12] bg-[#141416] max-h-[88dvh] flex flex-col overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom))]">
                <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                  <div className="w-10 h-1 rounded-full bg-white/20" />
                </div>

                <div className="px-5 pb-3.5 pt-1 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
                  <div>
                    <p className="text-xs font-medium text-[#86868B]">
                      Checkout ({totalUnits}{' '}
                      {totalUnits === 1 ? 'item' : 'items'})
                    </p>
                    <p className="text-2xl font-display font-semibold text-white tabular-nums mt-0.5">
                      {formatCurrency(grandTotal, currency)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMobileCheckoutSheet(false)}
                    aria-label="Close payment sheet"
                    className="h-10 w-10 min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center text-[#86868B] hover:text-white hover:bg-white/[0.08]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                  {renderPaymentControls('mobile', true)}

                  <div className="pt-3 border-t border-white/[0.08] space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[#86868B]">
                        {balanceDelta >= 0 ? 'Balance / Change' : 'Amount Short'}
                      </span>
                      <span
                        className={`font-mono text-lg font-semibold tabular-nums ${
                          balanceDelta >= 0
                            ? 'text-[#30D158]'
                            : 'text-[#FF453A]'
                        }`}
                      >
                        {formatCurrency(Math.abs(balanceDelta), currency)}
                      </span>
                    </div>
                    {isAmountShort && (
                      <p className="text-xs text-[#FF453A]">
                        Amount entered is less than the grand total.
                      </p>
                    )}
                    {customerMissing && (
                      <p className="text-xs text-[#FF9F0A]">
                        Select a customer account for Credit sales.
                      </p>
                    )}
                  </div>
                </div>

                <div className="px-5 pt-3 border-t border-white/[0.08] shrink-0">
                  {shiftGateBlocked ? (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMobileCheckoutSheet(false);
                        setShowOpenShiftModal(true);
                      }}
                      className="w-full h-12 rounded-xl bg-[#FF9F0A] px-4 text-sm font-semibold text-black hover:bg-[#FFB340] transition-colors"
                    >
                      Open Shift to Start Selling
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!canCompleteSale}
                      onClick={handleCompleteSaleClick}
                      className="w-full h-12 rounded-xl bg-[#0A84FF] px-4 text-sm font-semibold text-white hover:bg-[#0077ED] disabled:bg-white/[0.06] disabled:text-[#6E6E73] disabled:cursor-not-allowed transition-colors"
                    >
                      Complete Sale & Show Receipt
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      ) : activeView === 'shift' ? (
        /* SHIFT DRAWER & HANDOVER VIEW */
        <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <button
                type="button"
                onClick={() => setActiveView('register')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] mb-1.5"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Register
              </button>
              <h1 className="text-2xl font-display font-semibold text-white">
                Register Shift &amp; Cash Drawer
              </h1>
              <p className="text-xs text-[#86868B] mt-0.5">
                {branch.name} · {worker.fullName}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!activeOpenShift ? (
                onOpenShift && (
                  <button
                    type="button"
                    onClick={() => setShowOpenShiftModal(true)}
                    className="rounded-xl bg-[#30D158] px-4 py-2 text-xs font-semibold text-black hover:bg-[#30D158]/90"
                  >
                    Open Shift
                  </button>
                )
              ) : (
                <>
                  {onAddCashMovement && (
                    <button
                      type="button"
                      onClick={() => setShowCashMovementModal(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#141416] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1C1C1E]"
                    >
                      <Wallet className="h-3.5 w-3.5 text-[#FF9F0A]" />
                      Cash Drop / Petty Cash
                    </button>
                  )}
                  {onCloseShift && (
                    <button
                      type="button"
                      onClick={() => setShowCloseShiftModal(true)}
                      className="rounded-xl bg-[#FF453A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#FF453A]/90"
                    >
                      Close Shift
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {activeOpenShift ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4">
                <p className="text-xs text-[#86868B]">Opening Float</p>
                <p className="font-mono text-lg font-semibold text-white tabular-nums mt-1">
                  {formatCurrency(activeOpenShift.openingFloat, currency)}
                </p>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4">
                <p className="text-xs text-[#86868B]">Expected Drawer Cash</p>
                <p className="font-mono text-lg font-semibold text-[#30D158] tabular-nums mt-1">
                  {formatCurrency(liveShiftSummary.expectedCash, currency)}
                </p>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4">
                <p className="text-xs text-[#86868B]">MoMo + Card</p>
                <p className="font-mono text-lg font-semibold text-[#0A84FF] tabular-nums mt-1">
                  {formatCurrency(
                    liveShiftSummary.momoSales + liveShiftSummary.cardSales,
                    currency
                  )}
                </p>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4">
                <p className="text-xs text-[#86868B]">Drops &amp; Petty Cash</p>
                <p className="font-mono text-lg font-semibold text-[#FF9F0A] tabular-nums mt-1">
                  {formatCurrency(
                    liveShiftSummary.cashDrops + liveShiftSummary.pettyCash,
                    currency
                  )}
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-[#FF9F0A]/30 bg-[#FF9F0A]/10 p-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-white">
                  No open shift on this terminal
                </p>
                <p className="text-xs text-[#A1A1A6] mt-0.5">
                  Start your shift with the till’s opening cash float.
                </p>
              </div>
              {onOpenShift && (
                <button
                  type="button"
                  onClick={() => setShowOpenShiftModal(true)}
                  className="rounded-xl bg-[#FF9F0A] px-4 py-2 text-xs font-semibold text-black hover:bg-[#FFB340]"
                >
                  Open Shift
                </button>
              )}
            </div>
          )}

          {/* Cash Movements List */}
          {branchCashMovements.length > 0 && (
            <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06]">
                <h2 className="text-sm font-semibold text-white">
                  Drawer Cash Movements
                </h2>
              </div>
              <div className="divide-y divide-white/[0.06]">
                {branchCashMovements.map((mv) => (
                  <div
                    key={mv.id}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-medium text-white">
                        {mv.type} · {mv.reason}
                      </p>
                      <p className="text-[#86868B] mt-0.5">
                        {mv.workerName} · {formatDateTime(mv.createdAt)}
                      </p>
                    </div>
                    <span className="font-mono font-semibold text-[#FF9F0A] tabular-nums">
                      -{formatCurrency(mv.amount, currency)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Handover Notes */}
          {onAddHandoverNote && (
            <section className="rounded-2xl border border-white/[0.08] bg-[#141416] p-4 sm:p-5 space-y-3">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <MessageSquarePlus className="h-4 w-4 text-[#0A84FF]" />
                Shift Handover Notes
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!handoverText.trim()) return;
                  onAddHandoverNote({
                    branchId: branch.id,
                    author: {
                      id: worker.id,
                      name: worker.fullName,
                      role: worker.role,
                    },
                    note: handoverText.trim(),
                  });
                  setHandoverText('');
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={handoverText}
                  onChange={(e) => setHandoverText(e.target.value)}
                  placeholder="Leave a note for the next cashier or manager..."
                  className="flex-1 min-h-[40px] rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2 text-xs text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                />
                <button
                  type="submit"
                  className="min-h-[40px] rounded-xl bg-[#0A84FF] px-4 text-xs font-semibold text-white hover:bg-[#0077ED] whitespace-nowrap"
                >
                  Post Note
                </button>
              </form>
              {branchHandoverNotes.length > 0 && (
                <div className="divide-y divide-white/[0.06] pt-1">
                  {branchHandoverNotes.slice(0, 6).map((hn) => (
                    <div key={hn.id} className="py-2.5 text-xs">
                      <p className="text-white">{hn.note}</p>
                      <p className="text-[11px] text-[#86868B] mt-0.5">
                        {hn.authorName} ({hn.authorRole}) ·{' '}
                        {formatShortDayDateTime(hn.createdAt)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Recent Closed Shifts */}
          {branchShifts.filter((s) => s.status !== 'Open').length > 0 && (
            <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.06]">
                <h2 className="text-sm font-semibold text-white">
                  Recent Closed Shifts
                </h2>
              </div>
              <div className="divide-y divide-white/[0.06]">
                {branchShifts
                  .filter((s) => s.status !== 'Open')
                  .slice(0, 6)
                  .map((sh) => (
                    <div
                      key={sh.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <p className="font-medium text-white">
                          {sh.workerName} · {sh.status}
                        </p>
                        <p className="text-[#86868B] mt-0.5">
                          {formatShortDayDateTime(sh.openedAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setClosedShiftReport(sh)}
                        className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-xs font-medium text-[#0A84FF] hover:bg-white/[0.06]"
                      >
                        View Report
                      </button>
                    </div>
                  ))}
              </div>
            </section>
          )}
        </main>
      ) : activeView === 'credit' ? (
        /* CUSTOMER CREDIT LEDGER VIEW */
        <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
          <div>
            <button
              type="button"
              onClick={() => setActiveView('register')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] mb-1.5"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Register
            </button>
          </div>
          <CreditLedgerPanel
            branchName={branch.name}
            customers={branchCustomers}
            creditEntries={branchCreditEntries}
            creditRepayments={branchCreditRepayments}
            currency={currency}
            readOnly={!onAddCustomer && !onRecordCreditRepayment}
            onAddCustomer={
              onAddCustomer
                ? (payload) =>
                    onAddCustomer({
                      branchId: branch.id,
                      ...payload,
                    })
                : undefined
            }
            onRecordRepayment={
              onRecordCreditRepayment
                ? (payload) =>
                    onRecordCreditRepayment({
                      ...payload,
                      branchId: branch.id,
                      shiftId: activeOpenShift?.id,
                      collectedBy: {
                        id: worker.id,
                        name: worker.fullName,
                        role: worker.role,
                      },
                    })
                : undefined
            }
          />
        </main>
      ) : activeView === 'request' ? (
        /* CUSTOMER REQUESTED ITEMS VIEW */
        <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
          <div>
            <button
              type="button"
              onClick={() => setActiveView('register')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] mb-1.5"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Register
            </button>
            <h1 className="text-2xl font-display font-semibold text-white flex items-center gap-2">
              <PackageSearch className="h-5 w-5 text-[#0A84FF]" />
              Customer Item Requests
            </h1>
            <p className="text-xs text-[#86868B] mt-1">
              Log items customers asked for that are missing or out of stock.
            </p>
          </div>

          {onCreateItemRequest && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!reqItemName.trim()) return;
                onCreateItemRequest({
                  branchId: branch.id,
                  itemName: reqItemName.trim(),
                  customerPhone: reqPhone.trim() || undefined,
                  note: reqNote.trim() || undefined,
                  requestedBy: {
                    id: worker.id,
                    name: worker.fullName,
                    role: worker.role,
                  },
                });
                setReqItemName('');
                setReqPhone('');
                setReqNote('');
                setReqSuccess('Request logged for management.');
                setTimeout(() => setReqSuccess(''), 3000);
              }}
              className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5 space-y-3.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="req-item-name"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1"
                  >
                    Requested Item Name
                  </label>
                  <input
                    id="req-item-name"
                    type="text"
                    required
                    value={reqItemName}
                    onChange={(e) => setReqItemName(e.target.value)}
                    placeholder="e.g. Organic Honey 500g"
                    className="w-full min-h-[42px] rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="req-cust-phone"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1"
                  >
                    Customer Phone (Optional)
                  </label>
                  <input
                    id="req-cust-phone"
                    type="tel"
                    value={reqPhone}
                    onChange={(e) => setReqPhone(e.target.value)}
                    placeholder="0772..."
                    className="w-full min-h-[42px] rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
              </div>
              <div>
                <label
                  htmlFor="req-note"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1"
                >
                  Note (Optional)
                </label>
                <input
                  id="req-note"
                  type="text"
                  value={reqNote}
                  onChange={(e) => setReqNote(e.target.value)}
                  placeholder="Brand, pack size, or price expectation"
                  className="w-full min-h-[42px] rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
              <div className="flex items-center justify-between gap-3 pt-1">
                {reqSuccess ? (
                  <span className="text-xs font-medium text-[#30D158]">
                    {reqSuccess}
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
                >
                  Log Item Request
                </button>
              </div>
            </form>
          )}

          <section className="rounded-2xl border border-white/[0.08] bg-[#141416] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.06]">
              <h2 className="text-sm font-semibold text-white">
                Branch Requests ({branchItemRequests.length})
              </h2>
            </div>
            {branchItemRequests.length === 0 ? (
              <p className="p-5 text-xs text-[#86868B]">
                No customer item requests yet.
              </p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {branchItemRequests.map((ir) => (
                  <div
                    key={ir.id}
                    className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-medium text-white">{ir.itemName}</p>
                      <p className="text-[#86868B] mt-0.5">
                        By {ir.requestedByName} ·{' '}
                        {formatShortDayDateTime(ir.createdAt)}
                        {ir.customerPhone ? ` · ${ir.customerPhone}` : ''}
                      </p>
                    </div>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                        ir.status === 'Stocked'
                          ? 'bg-[#30D158]/15 text-[#30D158]'
                          : ir.status === 'Ordered'
                          ? 'bg-[#0A84FF]/15 text-[#0A84FF]'
                          : 'bg-[#FF9F0A]/15 text-[#FF9F0A]'
                      }`}
                    >
                      {ir.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </main>
      ) : activeView === 'receipts' ? (
        /* MY RECEIPTS VIEW (Net Calculations + Void / Refund Action) */
        <main className="flex-1 w-full flex flex-col">
          <div className="px-4 sm:px-6 py-5 sm:py-6 border-b border-white/[0.08] flex flex-wrap items-end justify-between gap-3">
            <div>
              <button
                type="button"
                onClick={() => setActiveView('register')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors mb-2 py-1"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Register
              </button>
              <h1 className="text-2xl font-display font-semibold tracking-tight text-white">
                My Receipts
              </h1>
              <p className="text-xs text-[#86868B] mt-1">
                Sales recorded by {worker.fullName} at {branch.name}. Tap any
                receipt to inspect, print, or void/refund.
              </p>
            </div>

            <div className="inline-flex items-center gap-1 rounded-xl bg-white/[0.06] p-1">
              {(
                [
                  { id: 'today', label: 'Today' },
                  { id: 'all', label: 'All Shifts' },
                  { id: 'voided', label: 'Voided / Refunded' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setReceiptFilter(f.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    receiptFilter === f.id
                      ? 'bg-[#2C2C2E] text-white'
                      : 'text-[#86868B] hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Flat Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.08] border-b border-white/[0.08] bg-[#080809]">
            <div className="px-4 sm:px-6 py-4">
              <p className="text-xs font-medium text-[#86868B]">
                Net Amount Today
              </p>
              <p className="text-lg sm:text-xl font-display font-semibold text-white tabular-nums mt-1">
                {formatCurrency(shiftStats.total, currency)}
              </p>
            </div>
            <div className="px-4 sm:px-6 py-4">
              <p className="text-xs font-medium text-[#86868B]">
                Receipts Issued
              </p>
              <p className="text-lg sm:text-xl font-display font-semibold text-white tabular-nums mt-1">
                {shiftSales.length}
              </p>
            </div>
            <div className="px-4 sm:px-6 py-4">
              <p className="text-xs font-medium text-[#86868B]">
                Net Cash Today
              </p>
              <p className="text-lg sm:text-xl font-display font-semibold text-[#30D158] tabular-nums mt-1">
                {formatCurrency(shiftStats.cash, currency)}
              </p>
            </div>
            <div className="px-4 sm:px-6 py-4">
              <p className="text-xs font-medium text-[#86868B]">
                Mobile Money Today
              </p>
              <p className="text-lg sm:text-xl font-display font-semibold text-[#0A84FF] tabular-nums mt-1">
                {formatCurrency(shiftStats.momo, currency)}
              </p>
            </div>
          </div>

          <section className="flex-1 overflow-x-auto">
            {displayedReceipts.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-medium text-[#A1A1A6]">
                  No receipts match this view
                </p>
              </div>
            ) : (
              <>
                {/* Phone Receipt List */}
                <div className="md:hidden divide-y divide-white/[0.06]">
                  {displayedReceipts.map((sale) => {
                    const itemCount = sale.items.reduce(
                      (sum, i) => sum + i.quantity,
                      0
                    );
                    const net = getSaleNetTotal(sale);
                    const isVoided = sale.status === 'Voided';
                    const isPartial = sale.status === 'Partially Refunded';
                    const hasPendingApproval = approvals.some(
                      (a) => a.saleId === sale.id && a.status === 'Pending'
                    );
                    const paymentText = sale.splitPayments?.length
                      ? 'Split'
                      : sale.paymentMethod === 'Mobile Money' &&
                        sale.mobileMoneyProvider
                      ? sale.mobileMoneyProvider
                      : sale.paymentMethod;
                    return (
                      <div
                        key={sale.id}
                        className="px-4 py-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => setInspectedShiftReceipt(sale)}
                            className="min-w-0 text-left flex-1"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="font-mono font-semibold text-white tabular-nums">
                                {sale.receiptNumber}
                              </span>
                              {isVoided && (
                                <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#FF453A]/20 text-[#FF453A]">
                                  VOIDED
                                </span>
                              )}
                              {isPartial && (
                                <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#FF9F0A]/20 text-[#FF9F0A]">
                                  PARTIAL REFUND
                                </span>
                              )}
                              {hasPendingApproval && (
                                <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#0A84FF]/20 text-[#0A84FF]">
                                  PENDING APPROVAL
                                </span>
                              )}
                              <span className="text-[#86868B] tabular-nums">
                                {formatShortDayDateTime(sale.createdAt)} · {paymentText}
                              </span>
                            </div>
                            <p className="text-xs text-[#A1A1A6] truncate mt-1">
                              {itemCount} {itemCount === 1 ? 'item' : 'items'} —{' '}
                              {sale.items
                                .map((i) => `${i.name} ×${i.quantity}`)
                                .join(', ')}
                            </p>
                          </button>
                          <div className="text-right shrink-0">
                            <p
                              className={`font-mono text-sm font-semibold tabular-nums ${
                                isVoided ? 'text-[#86868B] line-through' : 'text-white'
                              }`}
                            >
                              {formatCurrency(net, currency)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setInspectedShiftReceipt(sale)}
                            className="rounded-lg border border-white/[0.1] px-2.5 py-1 text-xs font-medium text-[#0A84FF]"
                          >
                            View Receipt
                          </button>
                          {!isVoided && onVerifyAuthorizerPin && (
                            <button
                              type="button"
                              onClick={() => setVoidTargetSale(sale)}
                              className="rounded-lg border border-[#FF453A]/30 px-2.5 py-1 text-xs font-medium text-[#FF453A]"
                            >
                              Void / Refund
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop & Tablet Receipts Table */}
                <table className="hidden md:table w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-xs font-medium text-[#86868B]">
                      <th className="py-3 px-6">Receipt #</th>
                      <th className="py-3 px-4">Day, Date &amp; Time</th>
                      <th className="py-3 px-4">Items</th>
                      <th className="py-3 px-4">Payment</th>
                      <th className="py-3 px-4 text-right">Net Total</th>
                      <th className="py-3 px-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-sm">
                    {displayedReceipts.map((sale) => {
                      const itemCount = sale.items.reduce(
                        (sum, i) => sum + i.quantity,
                        0
                      );
                      const net = getSaleNetTotal(sale);
                      const isVoided = sale.status === 'Voided';
                      const isPartial = sale.status === 'Partially Refunded';
                      const hasPendingApproval = approvals.some(
                        (a) => a.saleId === sale.id && a.status === 'Pending'
                      );
                      const paymentText = sale.splitPayments?.length
                        ? `Split (${sale.splitPayments
                            .map((sp) => sp.method)
                            .join(' + ')})`
                        : sale.paymentMethod === 'Mobile Money' &&
                          sale.mobileMoneyProvider
                        ? `Mobile Money (${sale.mobileMoneyProvider})`
                        : sale.paymentMethod;

                      return (
                        <tr
                          key={sale.id}
                          className="hover:bg-white/[0.04] transition-colors"
                        >
                          <td className="py-3 px-6 font-mono text-xs font-medium text-white tabular-nums whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span>{sale.receiptNumber}</span>
                              {isVoided && (
                                <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#FF453A]/20 text-[#FF453A]">
                                  VOIDED
                                </span>
                              )}
                              {isPartial && (
                                <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#FF9F0A]/20 text-[#FF9F0A]">
                                  PARTIAL REFUND
                                </span>
                              )}
                              {hasPendingApproval && (
                                <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-[#0A84FF]/20 text-[#0A84FF]">
                                  PENDING
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-[#A1A1A6] tabular-nums whitespace-nowrap">
                            {formatDateTime(sale.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-xs text-[#F5F5F7] max-w-xs truncate">
                            {itemCount} {itemCount === 1 ? 'item' : 'items'} —{' '}
                            {sale.items
                              .map((i) => `${i.name} ×${i.quantity}`)
                              .join(', ')}
                          </td>
                          <td className="py-3 px-4 text-xs text-[#A1A1A6] whitespace-nowrap">
                            {paymentText}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono text-xs font-medium tabular-nums whitespace-nowrap ${
                              isVoided ? 'text-[#86868B] line-through' : 'text-white'
                            }`}
                          >
                            {formatCurrency(net, currency)}
                          </td>
                          <td className="py-3 px-6 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => setInspectedShiftReceipt(sale)}
                                className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                              >
                                View Receipt
                              </button>
                              {!isVoided && onVerifyAuthorizerPin && (
                                <button
                                  type="button"
                                  onClick={() => setVoidTargetSale(sale)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-[#FF453A] hover:text-[#FF6961]"
                                >
                                  <ShieldAlert className="h-3.5 w-3.5" />
                                  Void / Refund
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </>
            )}
          </section>

          <footer className="border-t border-white/[0.08] px-4 sm:px-6 py-3 flex items-center justify-between gap-2 text-xs text-[#86868B]">
            <span>{branch.name}</span>
            <button
              type="button"
              onClick={() => {
                setActiveView('settings');
                window.scrollTo(0, 0);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#A1A1A6] hover:text-white transition-colors whitespace-nowrap py-1"
            >
              <Settings className="h-3.5 w-3.5" />
              Settings
            </button>
          </footer>
        </main>
      ) : (
        /* WORKER SETTINGS VIEW — Theme Only */
        <main className="flex-1 max-w-2xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
          <div>
            <button
              type="button"
              onClick={() => setActiveView('register')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors mb-2 py-1"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Register
            </button>
            <h1 className="text-2xl font-display font-semibold tracking-tight text-white">
              Settings
            </h1>
            <p className="text-xs text-[#86868B] mt-1">
              Customize your display theme for this terminal session.
            </p>
          </div>

          <section
            aria-label="Appearance settings"
            className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5 sm:p-6 space-y-4"
          >
            <div>
              <h2 className="text-sm font-display font-semibold text-white">
                Theme
              </h2>
              <p className="text-xs text-[#86868B] mt-0.5">
                Choose the colour mode that works best at your counter
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'dark', label: 'Dark' },
                  { id: 'midnight', label: 'Midnight' },
                  { id: 'light', label: 'Light' },
                ] as const
              ).map((opt) => {
                const active = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeTheme?.(opt.id)}
                    className={`min-h-[44px] rounded-xl border px-3 py-2.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[#0A84FF] bg-[#0A84FF]/15 text-white'
                        : 'border-white/[0.08] bg-black/40 text-[#A1A1A6] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </section>
        </main>
      )}

      {/* Unknown Barcode Modal */}
      {unknownBarcode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="unknown-barcode-title"
        >
          <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div>
                <h2
                  id="unknown-barcode-title"
                  className="text-base font-semibold text-white"
                >
                  Unknown Barcode
                </h2>
                <p className="font-mono text-xs text-[#FF9F0A] mt-0.5">
                  {unknownBarcode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUnknownBarcode(null)}
                aria-label="Close unknown barcode dialog"
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Option 1: Add as Unlisted */}
              <button
                type="button"
                onClick={() => {
                  const code = unknownBarcode;
                  setUnknownBarcode(null);
                  setUnlistedName(`Item ${code.slice(-4)}`);
                  setShowUnlistedModal(true);
                }}
                className="w-full rounded-xl border border-white/[0.12] bg-black/40 p-3 text-left hover:bg-white/[0.06] transition-colors"
              >
                <p className="text-xs font-semibold text-white">
                  1. Add as Unlisted Item
                </p>
                <p className="text-[11px] text-[#86868B] mt-0.5">
                  Ring up once without modifying catalog
                </p>
              </button>

              {/* Option 2: Link to Existing Product */}
              {onLinkProductBarcode && products.length > 0 && (
                <div className="rounded-xl border border-white/[0.12] bg-black/40 p-3.5 space-y-2.5">
                  <p className="text-xs font-semibold text-white">
                    2. Link to Existing Product
                  </p>
                  <select
                    aria-label="Select product to link barcode"
                    value={linkTargetProductId}
                    onChange={(e) => {
                      setLinkTargetProductId(e.target.value);
                      setUnknownBarcodeError('');
                    }}
                    className="w-full rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-xs text-white"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.barcode ? ` (Current: ${p.barcode})` : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const res = onLinkProductBarcode(
                        linkTargetProductId,
                        unknownBarcode
                      );
                      if (!res.ok) {
                        setUnknownBarcodeError(res.error);
                        return;
                      }
                      const linked = products.find(
                        (p) => p.id === linkTargetProductId
                      );
                      setUnknownBarcode(null);
                      if (linked) {
                        addProductToCart({ ...linked, barcode: unknownBarcode });
                      }
                    }}
                    className="w-full rounded-xl bg-[#0A84FF] py-2 text-xs font-semibold text-white hover:bg-[#0077ED]"
                  >
                    Link Barcode &amp; Add to Cart
                  </button>
                </div>
              )}

              {/* Option 3: Create New Product (Manager / Asst Manager only) */}
              {(worker.role === 'Manager' ||
                worker.role === 'Assistant Manager') &&
                onAddProduct && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const sp = Math.round(Number(newProdPrice) || 0);
                      const cp = Math.round(Number(newProdCost) || Math.round(sp * 0.75));
                      const st = Math.max(0, Math.round(Number(newProdStock) || 0));
                      if (!newProdName.trim() || sp <= 0) {
                        setUnknownBarcodeError(
                          'Enter product name and valid selling price.'
                        );
                        return;
                      }
                      onAddProduct({
                        name: newProdName.trim(),
                        category: newProdCategory.trim() || 'General',
                        costPrice: cp,
                        sellingPrice: sp,
                        lowStockThreshold: 5,
                        isQuickPick: false,
                        barcode: unknownBarcode,
                        stockByBranch: { [branch.id]: st },
                      });
                      setStockNotice(
                        `Created ${newProdName.trim()} (${unknownBarcode}).`
                      );
                      setUnknownBarcode(null);
                    }}
                    className="rounded-xl border border-white/[0.12] bg-black/40 p-3.5 space-y-2.5"
                  >
                    <p className="text-xs font-semibold text-white">
                      3. Create New Catalog Product
                    </p>
                    <input
                      type="text"
                      value={newProdName}
                      onChange={(e) => setNewProdName(e.target.value)}
                      placeholder="Product name"
                      className="w-full rounded-xl bg-black border border-white/[0.12] px-3 py-2 text-xs text-white"
                    />
                    <div className="grid grid-cols-3 gap-2">
                      <input
                        type="number"
                        min={1}
                        value={newProdPrice}
                        onChange={(e) => setNewProdPrice(e.target.value)}
                        placeholder={`Price (${currency})`}
                        className="rounded-xl bg-black border border-white/[0.12] px-2.5 py-2 text-xs text-white"
                      />
                      <input
                        type="number"
                        min={0}
                        value={newProdCost}
                        onChange={(e) => setNewProdCost(e.target.value)}
                        placeholder="Cost"
                        className="rounded-xl bg-black border border-white/[0.12] px-2.5 py-2 text-xs text-white"
                      />
                      <input
                        type="number"
                        min={0}
                        value={newProdStock}
                        onChange={(e) => setNewProdStock(e.target.value)}
                        placeholder="Qty"
                        className="rounded-xl bg-black border border-white/[0.12] px-2.5 py-2 text-xs text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full rounded-xl bg-[#30D158] py-2 text-xs font-semibold text-black hover:bg-[#30D158]/90"
                    >
                      Save Product
                    </button>
                  </form>
                )}

              {unknownBarcodeError && (
                <p className="text-xs font-medium text-[#FF453A]">
                  {unknownBarcodeError}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Unlisted Item Modal */}
      {showUnlistedModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="unlisted-modal-title"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
              <h2
                id="unlisted-modal-title"
                className="text-base font-semibold text-white"
              >
                Add Unlisted Item
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowUnlistedModal(false);
                  setUnlistedError('');
                }}
                aria-label="Close unlisted item dialog"
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAddUnlistedSubmit} className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="unlisted-name"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Item Name
                </label>
                <input
                  id="unlisted-name"
                  ref={unlistedNameRef}
                  type="text"
                  value={unlistedName}
                  onChange={(e) => setUnlistedName(e.target.value)}
                  placeholder="e.g. Fresh Tomatoes"
                  className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="unlisted-price"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Price ({currency})
                  </label>
                  <input
                    id="unlisted-price"
                    type="number"
                    min={1}
                    value={unlistedPrice}
                    onChange={(e) => setUnlistedPrice(e.target.value)}
                    placeholder="3000"
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="unlisted-qty"
                    className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                  >
                    Quantity
                  </label>
                  <input
                    id="unlisted-qty"
                    type="number"
                    min={1}
                    value={unlistedQty}
                    onChange={(e) => setUnlistedQty(e.target.value)}
                    className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white tabular-nums focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>
              </div>

              {unlistedError && (
                <p className="text-xs font-medium text-[#FF453A]">
                  {unlistedError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowUnlistedModal(false);
                    setUnlistedError('');
                  }}
                  className="rounded-xl px-4 py-2 text-sm font-medium text-[#A1A1A6] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0077ED]"
                >
                  Add Item
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Hold Cart Modal */}
      {showHoldModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="hold-modal-title"
        >
          <div className="w-full max-w-sm rounded-3xl bg-[#1C1C1E] border border-white/[0.1] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/[0.08]">
              <h2
                id="hold-modal-title"
                className="text-base font-semibold text-white"
              >
                Hold Cart
              </h2>
              <button
                type="button"
                onClick={() => setShowHoldModal(false)}
                aria-label="Close hold cart dialog"
                className="rounded-full p-1 text-[#86868B] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmHoldCart} className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="hold-note"
                  className="block text-xs font-medium text-[#A1A1A6] mb-1.5"
                >
                  Customer / Note (Optional)
                </label>
                <input
                  id="hold-note"
                  ref={holdNoteRef}
                  type="text"
                  value={holdNote}
                  onChange={(e) => setHoldNote(e.target.value)}
                  placeholder="e.g. Grabbing extra milk"
                  className="w-full rounded-xl bg-black/50 border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                />
              </div>
              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowHoldModal(false)}
                  className="rounded-xl px-4 py-2 text-sm font-medium text-[#A1A1A6] hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#FF9F0A] px-4 py-2 text-sm font-semibold text-black hover:bg-[#FFB340]"
                >
                  Put on Hold
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Barcode Scanner Modal */}
      {cameraScannerEnabled && (
        <BarcodeScannerModal
          isOpen={showScannerModal}
          continuous={continuousScan}
          onDetected={(code) => handleBarcodeMatchOrUnknown(code)}
          onClose={() => {
            setShowScannerModal(false);
            setContinuousScan(false);
          }}
        />
      )}

      {/* Customer Selector Modal for Credit */}
      <CustomerSelectorModal
        isOpen={showCustomerModal}
        customers={branchCustomers}
        creditEntries={branchCreditEntries}
        currency={currency}
        onSelectCustomer={(c) => {
          setSelectedCustomer(c);
          setShowCustomerModal(false);
        }}
        onCreateCustomer={(payload) => {
          if (onAddCustomer) {
            return onAddCustomer({ branchId: branch.id, ...payload });
          }
          return {
            id: createUniqueId('cust'),
            branchId: branch.id,
            name: payload.name,
            phone: payload.phone,
            note: payload.note,
            createdAt: new Date().toISOString(),
          };
        }}
        onClose={() => setShowCustomerModal(false)}
      />

      {/* Shift Modals */}
      {onOpenShift && (
        <OpenShiftModal
          isOpen={showOpenShiftModal}
          branchName={branch.name}
          workerName={worker.fullName}
          currency={currency}
          onStartShift={(openingFloat) => {
            onOpenShift(
              branch.id,
              { id: worker.id, fullName: worker.fullName, role: worker.role },
              openingFloat
            );
            setShowOpenShiftModal(false);
          }}
          onClose={() => setShowOpenShiftModal(false)}
        />
      )}

      {onAddCashMovement && activeOpenShift && (
        <CashMovementModal
          isOpen={showCashMovementModal}
          currency={currency}
          onSubmit={(payload) => {
            onAddCashMovement({
              shiftId: activeOpenShift.id,
              branchId: branch.id,
              type: payload.type,
              amount: payload.amount,
              reason: payload.reason,
              worker: {
                id: worker.id,
                fullName: worker.fullName,
                role: worker.role,
              },
            });
            setShowCashMovementModal(false);
          }}
          onClose={() => setShowCashMovementModal(false)}
        />
      )}

      {onCloseShift && activeOpenShift && (
        <CloseShiftModal
          isOpen={showCloseShiftModal}
          shift={activeOpenShift}
          liveSummary={liveShiftSummary}
          currency={currency}
          onConfirmClose={(payload) => {
            const closed = onCloseShift({
              shiftId: activeOpenShift.id,
              denominations: payload.denominations,
              countedCash: payload.countedCash,
              note: payload.note,
              worker: {
                id: worker.id,
                fullName: worker.fullName,
                role: worker.role,
              },
            });
            setShowCloseShiftModal(false);
            if (closed) {
              setClosedShiftReport(closed);
            }
          }}
          onClose={() => setShowCloseShiftModal(false)}
        />
      )}

      <ShiftReportModal
        shift={closedShiftReport}
        movements={
          closedShiftReport
            ? cashMovements.filter((cm) => cm.shiftId === closedShiftReport.id)
            : []
        }
        currency={currency}
        onClose={() => setClosedShiftReport(null)}
      />

      {/* Void / Refund Modal */}
      {onVerifyAuthorizerPin && (
        <VoidRefundModal
          isOpen={Boolean(voidTargetSale)}
          sale={voidTargetSale}
          currency={currency}
          requester={{
            id: worker.id,
            name: worker.fullName,
            role: worker.role,
          }}
          onVerifyPin={onVerifyAuthorizerPin}
          onApproveNow={(payload) => {
            onProcessVoidOrRefund?.({
              ...payload,
              requestedBy: {
                id: worker.id,
                name: worker.fullName,
                role: worker.role,
              },
            });
            setVoidTargetSale(null);
            setInspectedShiftReceipt(null);
          }}
          onSendForApproval={(payload) => {
            onSubmitApprovalRequest?.({
              ...payload,
              requestedBy: {
                id: worker.id,
                name: worker.fullName,
                role: worker.role,
              },
            });
            setVoidTargetSale(null);
            setStockNotice(`Sent ${payload.type} request for ${payload.receiptNumber} for approval.`);
          }}
          onClose={() => setVoidTargetSale(null)}
        />
      )}

      {/* Newly Completed Sale Receipt */}
      <ReceiptModal
        sale={completedReceipt}
        branch={branch}
        currency={currency}
        receiptFooterMessage={receiptFooterMessage}
        showStoreContactOnReceipt={showStoreContactOnReceipt}
        vatEnabled={vatEnabled}
        vatRate={vatRate}
        primaryButtonLabel={
          autoPrintReceipt ? 'New Sale (Auto-Print Ready)' : 'New Sale'
        }
        onClose={() => setCompletedReceipt(null)}
      />

      {/* Shift Receipt Inspector */}
      <ReceiptModal
        sale={inspectedShiftReceipt}
        branch={branch}
        currency={currency}
        receiptFooterMessage={receiptFooterMessage}
        showStoreContactOnReceipt={showStoreContactOnReceipt}
        vatEnabled={vatEnabled}
        vatRate={vatRate}
        primaryButtonLabel="Done"
        onClose={() => setInspectedShiftReceipt(null)}
      />
    </div>
  );
};
