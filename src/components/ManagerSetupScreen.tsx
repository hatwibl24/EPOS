import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  Banknote,
  BookOpen,
  Camera,
  Check,
  CreditCard,
  FileSpreadsheet,
  Mail,
  PackagePlus,
  Plus,
  Printer,
  ShoppingBag,
  Smartphone,
  Trash2,
} from 'lucide-react';
import {
  InventoryStartMode,
  ManagerProfile,
  PaymentMethod,
  StoreWorkspace,
} from '../types/pos';
import { BrandMark } from './BrandMark';

export interface AssistantManagerAssignment {
  storeId: string; // 'NEW_STORE' for the store being created
  branchId: string; // 'NEW_BRANCH' for the new store's primary branch
  mode: 'existing_worker' | 'new';
  workerId?: string;
  fullName: string;
  contact: string;
  pin: string;
}

export interface ExtraBranchPayload {
  name: string;
  location: string;
  businessType?: string;
  phone: string;
  employeeCount: number;
  estimatedGoodsCount: number;
  weeklyTarget?: number;
  acceptedPaymentMethods: PaymentMethod[];
}

export interface ManagerSignupPayload {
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
  inventoryStartMode: InventoryStartMode;
  hardwareSetup: {
    cameraBarcodeScanner: boolean;
    thermalPrinter: boolean;
  };
  extraBranches?: ExtraBranchPayload[];
  includeSampleData: boolean;
  assistantAssignments?: AssistantManagerAssignment[];
}

interface StoreUnitDraft {
  id: string;
  name: string;
  location: string;
  businessType: string;
  phone: string;
  employeeCount: string;
  estimatedGoodsCount: string;
  weeklyTarget: string;
}

type CheckoutPaymentOption =
  | 'Cash'
  | 'MTN MoMo'
  | 'Airtel Money'
  | 'Bank Card'
  | 'Credit';

interface ManagerSetupScreenProps {
  existingManager?: ManagerProfile | null;
  existingManagerStores?: StoreWorkspace[];
  onCompleteSignup: (payload: ManagerSignupPayload) => void;
  onGoToSignIn: () => void;
  onCancelToDashboard?: () => void;
}

const DEFAULT_CURRENCY = 'UGX';

const BUSINESS_TYPES = [
  'General Retail',
  'Supermarket',
  'Pharmacy',
  'Boutique & Apparel',
  'Hardware',
  'Cafe & Bakery',
  'Electronics',
  'Wholesale',
];

const PHASE_LABELS = [
  'Manager Details',
  'Store Information',
  'Checkout & Launch',
  'Verify Email',
] as const;

const PAYMENT_OPTION_CARDS: {
  id: CheckoutPaymentOption;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'Cash', label: 'Cash', icon: Banknote },
  { id: 'MTN MoMo', label: 'MTN MoMo', icon: Smartphone },
  { id: 'Airtel Money', label: 'Airtel Money', icon: Smartphone },
  { id: 'Bank Card', label: 'Bank Card', icon: CreditCard },
  { id: 'Credit', label: 'Credit', icon: BookOpen },
];

const INVENTORY_START_OPTIONS: {
  id: InventoryStartMode;
  title: string;
  subtext: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'sample',
    title: 'Start with sample items',
    subtext: 'Explore the POS with pre-loaded demo products',
    icon: ShoppingBag,
  },
  {
    id: 'manual',
    title: 'Add products manually',
    subtext: 'Create items one by one after launch',
    icon: PackagePlus,
  },
  {
    id: 'import',
    title: 'Import from Excel',
    subtext: 'Bulk upload your existing product list via CSV/XLSX',
    icon: FileSpreadsheet,
  },
];

function createEmptyStoreDraft(id: string): StoreUnitDraft {
  return {
    id,
    name: '',
    location: '',
    businessType: 'General Retail',
    phone: '',
    employeeCount: '4',
    estimatedGoodsCount: '120',
    weeklyTarget: '',
  };
}

function generateSixDigitCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export const ManagerSetupScreen: React.FC<ManagerSetupScreenProps> = ({
  existingManager = null,
  existingManagerStores = [],
  onCompleteSignup,
  onGoToSignIn,
  onCancelToDashboard,
}) => {
  const isAddingStoreByManager = Boolean(existingManager);
  const requiresAssistantManagers =
    isAddingStoreByManager && existingManagerStores.length >= 2;

  const [phase, setPhase] = useState<1 | 2 | 3 | 4>(1);

  // Phase 1: Manager Details
  const [managerName, setManagerName] = useState(existingManager?.fullName ?? '');
  const [email, setEmail] = useState(existingManager?.contact ?? '');
  const [managerPhone, setManagerPhone] = useState(existingManager?.phone ?? '');
  const [pin, setPin] = useState(existingManager?.pin ?? '');

  // Phase 2: Store Information + Unlimited Duplicate Branches
  const [primaryStore, setPrimaryStore] = useState<StoreUnitDraft>(() =>
    createEmptyStoreDraft('primary')
  );
  const [extraBranches, setExtraBranches] = useState<StoreUnitDraft[]>([]);

  // Phase 3: Checkout & launch setup
  const [selectedPaymentOptions, setSelectedPaymentOptions] = useState<
    CheckoutPaymentOption[]
  >([]);
  const [inventoryStartMode, setInventoryStartMode] =
    useState<InventoryStartMode>('sample');
  const [cameraBarcodeScanner, setCameraBarcodeScanner] = useState(true);
  const [thermalPrinter, setThermalPrinter] = useState(false);

  // Phase 4: Email OTP Verification (6 digits split 3 - 3)
  const [sentCode, setSentCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Assistant manager assignments when manager has > 2 stores
  const [assignments, setAssignments] = useState<
    Record<
      string,
      {
        mode: 'existing_worker' | 'new';
        workerId: string;
        fullName: string;
        contact: string;
        pin: string;
      }
    >
  >(() => {
    const initial: Record<
      string,
      {
        mode: 'existing_worker' | 'new';
        workerId: string;
        fullName: string;
        contact: string;
        pin: string;
      }
    > = {};

    for (const store of existingManagerStores) {
      const existingAsst = store.assistantManagers?.[0];
      const firstWorker = store.workers[0];
      initial[store.id] = {
        mode: existingAsst ? 'new' : firstWorker ? 'existing_worker' : 'new',
        workerId: firstWorker?.id ?? '',
        fullName: existingAsst?.fullName ?? '',
        contact: existingAsst?.contact ?? '',
        pin: existingAsst?.pin ?? '',
      };
    }

    initial['NEW_STORE'] = {
      mode: 'new',
      workerId: '',
      fullName: '',
      contact: '',
      pin: '',
    };

    return initial;
  });

  const [error, setError] = useState('');

  const updateAssignment = (
    storeId: string,
    patch: Partial<{
      mode: 'existing_worker' | 'new';
      workerId: string;
      fullName: string;
      contact: string;
      pin: string;
    }>
  ) => {
    setAssignments((prev) => ({
      ...prev,
      [storeId]: {
        ...(prev[storeId] ?? {
          mode: 'new',
          workerId: '',
          fullName: '',
          contact: '',
          pin: '',
        }),
        ...patch,
      },
    }));
  };

  const updatePrimaryStore = (patch: Partial<StoreUnitDraft>) => {
    setPrimaryStore((prev) => ({ ...prev, ...patch }));
  };

  const updateExtraBranch = (id: string, patch: Partial<StoreUnitDraft>) => {
    setExtraBranches((prev) =>
      prev.map((b) => (b.id === id ? { ...b, ...patch } : b))
    );
  };

  const handleAddBranch = () => {
    const nextId = `branch-${Date.now()}-${extraBranches.length + 2}`;
    setExtraBranches((prev) => [
      ...prev,
      {
        ...createEmptyStoreDraft(nextId),
        businessType: primaryStore.businessType,
      },
    ]);
  };

  const handleRemoveBranch = (id: string) => {
    setExtraBranches((prev) => prev.filter((b) => b.id !== id));
  };

  const togglePaymentOption = (option: CheckoutPaymentOption) => {
    setError('');
    setSelectedPaymentOptions((prev) =>
      prev.includes(option)
        ? prev.filter((item) => item !== option)
        : [...prev, option]
    );
  };

  const handlePhase1Next = (e: React.FormEvent) => {
    e.preventDefault();
    if (!managerName.trim()) {
      setError('Enter your full name.');
      return;
    }
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    if (!isAddingStoreByManager && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    if (!isAddingStoreByManager && managerPhone.trim().replace(/\D/g, '').length < 7) {
      setError('Enter a valid manager phone number.');
      return;
    }
    if (!/^\d{4}$/.test(pin.trim())) {
      setError('Manager PIN must be exactly 4 digits.');
      return;
    }

    setError('');
    setPhase(2);
  };

  const validateAssistantAssignments = (): AssistantManagerAssignment[] | null => {
    if (!requiresAssistantManagers) {
      return undefined as unknown as AssistantManagerAssignment[] | null;
    }

    const builtAssignments: AssistantManagerAssignment[] = [];
    const allStoreEntries = [
      ...existingManagerStores.map((s) => ({
        storeId: s.id,
        storeName: s.storeConfig.storeName,
        branchId: s.branches[0]?.id ?? '',
        workers: s.workers,
      })),
      {
        storeId: 'NEW_STORE',
        storeName: primaryStore.name.trim() || 'New Store',
        branchId: 'NEW_BRANCH',
        workers: [],
      },
    ];

    for (const entry of allStoreEntries) {
      const draft = assignments[entry.storeId];
      if (!draft) {
        setError(`Select an assistant manager for ${entry.storeName}.`);
        return null;
      }

      if (draft.mode === 'existing_worker') {
        const worker = entry.workers.find((w) => w.id === draft.workerId);
        if (!worker) {
          setError(`Select a staff member for ${entry.storeName}.`);
          return null;
        }
        const slug = worker.fullName.toLowerCase().replace(/\s+/g, '.');
        builtAssignments.push({
          storeId: entry.storeId,
          branchId: worker.branchId || entry.branchId,
          mode: 'existing_worker',
          workerId: worker.id,
          fullName: worker.fullName,
          contact: draft.contact.trim() || `${slug}@store.com`,
          pin: worker.pin,
        });
      } else {
        if (!draft.fullName.trim()) {
          setError(`Enter assistant manager name for ${entry.storeName}.`);
          return null;
        }
        if (!draft.contact.trim()) {
          setError(`Enter assistant manager email/phone for ${entry.storeName}.`);
          return null;
        }
        if (!/^\d{4}$/.test(draft.pin.trim())) {
          setError(`Assistant manager PIN for ${entry.storeName} must be 4 digits.`);
          return null;
        }
        builtAssignments.push({
          storeId: entry.storeId,
          branchId: entry.branchId,
          mode: 'new',
          fullName: draft.fullName.trim(),
          contact: draft.contact.trim(),
          pin: draft.pin.trim(),
        });
      }
    }

    return builtAssignments;
  };

  const handlePhase2Next = (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryStore.name.trim()) {
      setError('Enter your store name.');
      return;
    }
    if (!primaryStore.location.trim()) {
      setError('Enter your store location.');
      return;
    }

    for (let i = 0; i < extraBranches.length; i++) {
      const b = extraBranches[i];
      if (!b.name.trim() || !b.location.trim()) {
        setError(`Enter name and location for Branch #${i + 2}, or remove it.`);
        return;
      }
    }

    if (requiresAssistantManagers) {
      const built = validateAssistantAssignments();
      if (!built) return;
    }

    setError('');
    setPhase(3);
  };

  const handlePhase3Next = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedPaymentOptions.length === 0) {
      setError('Select at least one payment method to continue.');
      return;
    }
    setError('');
    setPhase(4);
  };

  const handleSendCode = () => {
    const newCode = generateSixDigitCode();
    setSentCode(newCode);
    setCodeSent(true);
    setOtpDigits(['', '', '', '', '', '']);
    setError('');
    setTimeout(() => {
      otpInputRefs.current[0]?.focus();
    }, 30);
  };

  const handleOtpChange = (index: number, rawValue: string) => {
    const digitsOnly = rawValue.replace(/\D/g, '');
    setError('');

    if (digitsOnly.length > 1) {
      const next = [...otpDigits];
      for (let i = 0; i < 6; i++) {
        next[i] = digitsOnly[i] ?? '';
      }
      setOtpDigits(next);
      const focusIdx = Math.min(digitsOnly.length - 1, 5);
      otpInputRefs.current[focusIdx]?.focus();
      return;
    }

    const digit = digitsOnly.slice(-1);
    setOtpDigits((prev) => {
      const next = [...prev];
      next[index] = digit;
      return next;
    });

    if (digit && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (e.key === 'Backspace') {
      if (otpDigits[index]) {
        setOtpDigits((prev) => {
          const next = [...prev];
          next[index] = '';
          return next;
        });
      } else if (index > 0) {
        otpInputRefs.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setOtpDigits(next);
    setError('');
    const focusIdx = Math.min(pasted.length, 5);
    otpInputRefs.current[focusIdx]?.focus();
  };

  const parsePositiveInt = (val: string, fallback: number): number =>
    Math.max(1, Math.floor(Number(val) || fallback));

  const parseOptionalTarget = (val: string): number | undefined => {
    const parsed = Number(val.replace(/,/g, '').trim());
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : undefined;
  };

  const buildDerivedPaymentMethods = (): {
    methods: PaymentMethod[];
    momoProviders: ('MTN MoMo' | 'Airtel Money')[];
  } => {
    const methods: PaymentMethod[] = [];
    const momoProviders: ('MTN MoMo' | 'Airtel Money')[] = [];

    if (selectedPaymentOptions.includes('Cash')) {
      methods.push('Cash');
    }
    if (selectedPaymentOptions.includes('MTN MoMo')) {
      momoProviders.push('MTN MoMo');
    }
    if (selectedPaymentOptions.includes('Airtel Money')) {
      momoProviders.push('Airtel Money');
    }
    if (momoProviders.length > 0) {
      methods.push('Mobile Money');
    }
    if (selectedPaymentOptions.includes('Bank Card')) {
      methods.push('Card');
    }
    if (selectedPaymentOptions.includes('Credit')) {
      methods.push('Credit');
    }

    return { methods, momoProviders };
  };

  const handleVerifyAndLaunch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeSent || !sentCode) {
      setError('Click Send code first to generate your 6-digit verification code.');
      return;
    }
    const enteredCode = otpDigits.join('');
    if (enteredCode.length < 6) {
      setError('Enter the full 6-digit verification code.');
      return;
    }
    if (enteredCode !== sentCode) {
      setError('Verification code does not match. Check the 6 digits and try again.');
      return;
    }

    let builtAssignments: AssistantManagerAssignment[] | undefined;
    if (requiresAssistantManagers) {
      const built = validateAssistantAssignments();
      if (!built) return;
      builtAssignments = built;
    }

    const { methods, momoProviders } = buildDerivedPaymentMethods();

    setError('');
    onCompleteSignup({
      managerName: managerName.trim(),
      contact: email.trim(),
      managerPhone: managerPhone.trim() || undefined,
      pin: pin.trim(),
      storeName: primaryStore.name.trim(),
      location: primaryStore.location.trim(),
      businessType: primaryStore.businessType,
      phone: primaryStore.phone.trim(),
      employeeCount: parsePositiveInt(primaryStore.employeeCount, 4),
      estimatedGoodsCount: parsePositiveInt(primaryStore.estimatedGoodsCount, 120),
      currency: DEFAULT_CURRENCY,
      weeklyTarget: parseOptionalTarget(primaryStore.weeklyTarget),
      acceptedPaymentMethods: methods,
      acceptedMobileMoneyProviders:
        momoProviders.length > 0 ? momoProviders : undefined,
      inventoryStartMode,
      hardwareSetup: {
        cameraBarcodeScanner,
        thermalPrinter,
      },
      extraBranches: extraBranches.map((b) => ({
        name: b.name.trim(),
        location: b.location.trim(),
        businessType: b.businessType,
        phone: b.phone.trim(),
        employeeCount: parsePositiveInt(b.employeeCount, 4),
        estimatedGoodsCount: parsePositiveInt(b.estimatedGoodsCount, 120),
        weeklyTarget: parseOptionalTarget(b.weeklyTarget),
        acceptedPaymentMethods: methods,
      })),
      includeSampleData: inventoryStartMode === 'sample',
      assistantAssignments: builtAssignments,
    });
  };

  const handleBack = () => {
    setError('');
    if (phase === 4) {
      setPhase(3);
    } else if (phase === 3) {
      setPhase(2);
    } else if (phase === 2) {
      setPhase(1);
    } else if (isAddingStoreByManager && onCancelToDashboard) {
      onCancelToDashboard();
    } else {
      onGoToSignIn();
    }
  };

  const inputClass =
    'w-full rounded-xl bg-[#1E1E1E] border border-white/[0.08] px-3.5 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6B7280] focus:outline-none focus:border-[#2563EB] transition-colors disabled:opacity-60';

  const renderStoreUnitFields = (
    draft: StoreUnitDraft,
    index: number,
    onChange: (patch: Partial<StoreUnitDraft>) => void,
    onRemove?: () => void
  ) => {
    const isExtra = index > 0;
    const prefix = `unit-${draft.id}`;

    return (
      <div
        key={draft.id}
        className={
          isExtra || extraBranches.length > 0
            ? 'rounded-xl bg-[#141416] border border-white/[0.08] p-3.5 sm:p-4 space-y-3.5'
            : 'space-y-3.5'
        }
      >
        {(isExtra || extraBranches.length > 0) && (
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
            <span className="text-xs font-semibold text-white">
              {index === 0 ? 'Main Store' : `Branch #${index + 1}`}
            </span>
            {onRemove && (
              <button
                type="button"
                onClick={onRemove}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#FF453A] hover:text-[#FF6961] transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Remove</span>
              </button>
            )}
          </div>
        )}

        {/* Core Identity */}
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          <div>
            <label
              htmlFor={`${prefix}-name`}
              className="block text-xs font-semibold text-white mb-1.5"
            >
              {isExtra ? 'Branch Name' : 'Store Name'}
            </label>
            <input
              id={`${prefix}-name`}
              type="text"
              value={draft.name}
              onChange={(e) => onChange({ name: e.target.value })}
              placeholder={isExtra ? 'Kisementi Branch' : 'Ntinda Fresh Mart'}
              className={inputClass}
            />
          </div>

          <div>
            <label
              htmlFor={`${prefix}-location`}
              className="block text-xs font-semibold text-white mb-1.5"
            >
              Location
            </label>
            <input
              id={`${prefix}-location`}
              type="text"
              value={draft.location}
              onChange={(e) => onChange({ location: e.target.value })}
              placeholder={isExtra ? 'Acacia Avenue' : 'Ntinda Main Road'}
              className={inputClass}
            />
          </div>
        </div>

        {/* Category & Store Phone */}
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          <div>
            <label
              htmlFor={`${prefix}-type`}
              className="block text-xs font-semibold text-white mb-1.5"
            >
              Store Category
            </label>
            <select
              id={`${prefix}-type`}
              value={draft.businessType}
              onChange={(e) => onChange({ businessType: e.target.value })}
              className={inputClass}
            >
              {BUSINESS_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor={`${prefix}-phone`}
              className="block text-xs font-semibold text-white mb-1.5"
            >
              Store Phone
            </label>
            <input
              id={`${prefix}-phone`}
              type="tel"
              value={draft.phone}
              onChange={(e) => onChange({ phone: e.target.value })}
              placeholder="Optional receipt tel"
              className={inputClass}
            />
          </div>
        </div>

        {/* Employees & Est. Products */}
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
          <div>
            <label
              htmlFor={`${prefix}-emp`}
              className="block text-xs font-semibold text-white mb-0.5"
            >
              Employees
            </label>
            <span className="block text-[11px] text-[#9CA3AF] mb-1.5">
              Staff at this location
            </span>
            <input
              id={`${prefix}-emp`}
              type="number"
              min={1}
              value={draft.employeeCount}
              onChange={(e) => onChange({ employeeCount: e.target.value })}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </div>

          <div>
            <label
              htmlFor={`${prefix}-goods`}
              className="block text-xs font-semibold text-white mb-0.5"
            >
              Est. Products
            </label>
            <span className="block text-[11px] text-[#9CA3AF] mb-1.5">
              Unique products (SKUs)
            </span>
            <input
              id={`${prefix}-goods`}
              type="number"
              min={1}
              value={draft.estimatedGoodsCount}
              onChange={(e) => onChange({ estimatedGoodsCount: e.target.value })}
              className={`${inputClass} font-mono tabular-nums`}
            />
          </div>
        </div>

        {/* Weekly Sales Target */}
        <div>
          <div className="flex items-baseline justify-between gap-2 mb-1.5">
            <label
              htmlFor={`${prefix}-target`}
              className="text-xs font-semibold text-white"
            >
              Weekly Sales Target (UGX)
            </label>
            <span className="text-[11px] text-[#9CA3AF]">
              Weekly revenue goal
            </span>
          </div>
          <input
            id={`${prefix}-target`}
            type="number"
            min={0}
            value={draft.weeklyTarget}
            onChange={(e) => onChange({ weeklyTarget: e.target.value })}
            placeholder="e.g. 3500000"
            className={`${inputClass} font-mono tabular-nums`}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-dvh bg-[#000000] text-white flex flex-col items-center justify-center px-5 py-5 sm:py-8">
      <main className="w-full max-w-[440px] mx-auto space-y-5">
        {/* Top Row: Back (word in blue on top-left when phase > 1) & Sign in on Right */}
        <div className="flex items-center justify-between gap-4">
          {phase > 1 ? (
            <button
              type="button"
              onClick={handleBack}
              className="text-xs sm:text-sm font-semibold text-[#2563EB] hover:text-[#3B82F6] transition-colors py-1"
            >
              Back
            </button>
          ) : (
            <div className="inline-flex items-center gap-2 text-sm font-display font-semibold tracking-tight text-white">
              <BrandMark className="h-4 w-4 text-white shrink-0" />
              <span>Point of Sale</span>
            </div>
          )}

          {isAddingStoreByManager && onCancelToDashboard ? (
            <button
              type="button"
              onClick={onCancelToDashboard}
              className="text-xs sm:text-sm font-semibold text-[#2563EB] hover:text-[#3B82F6] transition-colors whitespace-nowrap py-1"
            >
              Back to Dashboard
            </button>
          ) : (
            <button
              type="button"
              onClick={onGoToSignIn}
              className="text-xs sm:text-sm font-semibold text-[#2563EB] hover:text-[#3B82F6] transition-colors whitespace-nowrap py-1"
            >
              Sign in
            </button>
          )}
        </div>

        {/* 4-Segmented Horizontal Progress Bar */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[#9CA3AF]">
              Step {phase} of 4 · {PHASE_LABELS[phase - 1]}
            </span>
          </div>

          <div
            className="grid grid-cols-4 gap-2"
            role="progressbar"
            aria-valuenow={phase}
            aria-valuemin={1}
            aria-valuemax={4}
            aria-label={`Registration step ${phase} of 4`}
          >
            {[1, 2, 3, 4].map((step) => {
              const filled = step <= phase;
              return (
                <div
                  key={step}
                  className="h-1.5 rounded-full bg-white/[0.12] overflow-hidden"
                >
                  <div
                    className={`h-full rounded-full bg-[#2563EB] transition-all duration-300 ${
                      filled ? 'w-full' : 'w-0'
                    }`}
                  />
                </div>
              );
            })}
          </div>
        </div>

        {/* PHASE 1: MANAGER DETAILS */}
        {phase === 1 && (
          <form onSubmit={handlePhase1Next} className="space-y-4">
            <div className="space-y-1">
              <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-[-0.03em] text-white">
                {isAddingStoreByManager ? 'Manager account' : 'Create your account'}
              </h1>
              <p className="text-xs sm:text-sm text-[#9CA3AF]">
                {isAddingStoreByManager
                  ? `Adding store #${existingManagerStores.length + 1} under ${existingManager?.fullName}`
                  : 'Enter your manager name, email, phone number, and 4-digit PIN.'}
              </p>
            </div>

            <div className="space-y-3.5">
              <div>
                <label
                  htmlFor="mgr-name"
                  className="block text-xs font-semibold text-white mb-1.5"
                >
                  Full Name
                </label>
                <input
                  id="mgr-name"
                  type="text"
                  value={managerName}
                  disabled={isAddingStoreByManager}
                  onChange={(e) => setManagerName(e.target.value)}
                  placeholder="Sarah Nakato"
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="mgr-email"
                  className="block text-xs font-semibold text-white mb-1.5"
                >
                  Email Address
                </label>
                <input
                  id="mgr-email"
                  type="email"
                  value={email}
                  disabled={isAddingStoreByManager}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="sarah@store.com"
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-12 gap-2.5 sm:gap-3">
                <div className="col-span-7">
                  <label
                    htmlFor="mgr-phone"
                    className="block text-xs font-semibold text-white mb-1.5"
                  >
                    Phone Number
                  </label>
                  <input
                    id="mgr-phone"
                    type="tel"
                    value={managerPhone}
                    disabled={isAddingStoreByManager}
                    onChange={(e) => setManagerPhone(e.target.value)}
                    placeholder="+256 700 412 800"
                    className={inputClass}
                  />
                </div>

                <div className="col-span-5">
                  <label
                    htmlFor="mgr-pin"
                    className="block text-xs font-semibold text-white mb-1.5"
                  >
                    4-Digit PIN
                  </label>
                  <input
                    id="mgr-pin"
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={pin}
                    disabled={isAddingStoreByManager}
                    onChange={(e) =>
                      setPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                    }
                    placeholder="••••"
                    className={`${inputClass} font-mono tracking-widest`}
                  />
                </div>
              </div>
            </div>

            {error && <p className="text-xs font-medium text-[#FF453A]">{error}</p>}

            <button
              type="submit"
              className="w-full rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.99] py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2"
            >
              <span>Continue</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>

            {!isAddingStoreByManager && (
              <p className="text-center text-xs sm:text-sm text-[#9CA3AF] pt-1">
                Already have a store?{' '}
                <button
                  type="button"
                  onClick={onGoToSignIn}
                  className="font-semibold text-[#2563EB] hover:text-[#3B82F6] transition-colors"
                >
                  Sign in
                </button>
              </p>
            )}
          </form>
        )}

        {/* PHASE 2: STORE INFORMATION */}
        {phase === 2 && (
          <form onSubmit={handlePhase2Next} className="space-y-4">
            <div className="space-y-1">
              <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-[-0.03em] text-white">
                Store information
              </h1>
              <p className="text-xs sm:text-sm text-[#9CA3AF]">
                Set up your shop details, weekly sales target, and any extra branches.
              </p>
            </div>

            <div className="space-y-3.5">
              {renderStoreUnitFields(primaryStore, 0, updatePrimaryStore)}

              {extraBranches.map((branchDraft, idx) =>
                renderStoreUnitFields(
                  branchDraft,
                  idx + 1,
                  (patch) => updateExtraBranch(branchDraft.id, patch),
                  () => handleRemoveBranch(branchDraft.id)
                )
              )}

              <button
                type="button"
                onClick={handleAddBranch}
                className="w-full rounded-xl border border-dashed border-white/[0.16] bg-[#1E1E1E]/60 hover:bg-[#222222] px-4 py-3 text-xs font-semibold text-[#2563EB] transition-colors flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add branch</span>
              </button>

              {requiresAssistantManagers && (
                <div className="space-y-2.5 pt-1">
                  <div>
                    <h2 className="text-xs font-semibold text-white">
                      Assign Assistant Managers
                    </h2>
                    <p className="text-[11px] text-[#9CA3AF]">
                      Managing more than two stores requires an assistant manager per store.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    {[
                      ...existingManagerStores.map((s) => ({
                        key: s.id,
                        label: `${s.storeConfig.storeName} (${s.storeConfig.location})`,
                        workers: s.workers,
                      })),
                      {
                        key: 'NEW_STORE',
                        label: `${primaryStore.name.trim() || 'New Store'} (New)`,
                        workers: [],
                      },
                    ].map((entry) => {
                      const draft = assignments[entry.key] ?? {
                        mode: 'new',
                        workerId: '',
                        fullName: '',
                        contact: '',
                        pin: '',
                      };

                      return (
                        <div
                          key={entry.key}
                          className="rounded-xl border border-white/[0.08] bg-[#1E1E1E] p-3 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-white">
                              {entry.label}
                            </span>

                            {entry.workers.length > 0 && (
                              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-black/40 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateAssignment(entry.key, {
                                      mode: 'existing_worker',
                                      workerId:
                                        draft.workerId || entry.workers[0]?.id || '',
                                    })
                                  }
                                  className={`px-2 py-1 rounded-md font-medium ${
                                    draft.mode === 'existing_worker'
                                      ? 'bg-[#2563EB] text-white'
                                      : 'text-[#9CA3AF]'
                                  }`}
                                >
                                  Select Staff
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateAssignment(entry.key, { mode: 'new' })
                                  }
                                  className={`px-2 py-1 rounded-md font-medium ${
                                    draft.mode === 'new'
                                      ? 'bg-[#2563EB] text-white'
                                      : 'text-[#9CA3AF]'
                                  }`}
                                >
                                  New Person
                                </button>
                              </div>
                            )}
                          </div>

                          {draft.mode === 'existing_worker' &&
                          entry.workers.length > 0 ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <select
                                value={draft.workerId}
                                onChange={(e) =>
                                  updateAssignment(entry.key, {
                                    workerId: e.target.value,
                                  })
                                }
                                className="rounded-xl bg-black/50 border border-white/[0.08] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#2563EB]"
                              >
                                {entry.workers.map((w) => (
                                  <option key={w.id} value={w.id}>
                                    {w.fullName} ({w.role})
                                  </option>
                                ))}
                              </select>
                              <input
                                type="text"
                                value={draft.contact}
                                onChange={(e) =>
                                  updateAssignment(entry.key, {
                                    contact: e.target.value,
                                  })
                                }
                                placeholder="Login email or phone (optional)"
                                className="rounded-xl bg-black/50 border border-white/[0.08] px-3 py-2 text-xs text-white placeholder:text-[#6B7280] focus:outline-none focus:border-[#2563EB]"
                              />
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <input
                                type="text"
                                value={draft.fullName}
                                onChange={(e) =>
                                  updateAssignment(entry.key, {
                                    fullName: e.target.value,
                                  })
                                }
                                placeholder="Full Name"
                                className="rounded-xl bg-black/50 border border-white/[0.08] px-3 py-2 text-xs text-white placeholder:text-[#6B7280] focus:outline-none focus:border-[#2563EB]"
                              />
                              <input
                                type="text"
                                value={draft.contact}
                                onChange={(e) =>
                                  updateAssignment(entry.key, {
                                    contact: e.target.value,
                                  })
                                }
                                placeholder="Email or Phone"
                                className="rounded-xl bg-black/50 border border-white/[0.08] px-3 py-2 text-xs text-white placeholder:text-[#6B7280] focus:outline-none focus:border-[#2563EB]"
                              />
                              <input
                                type="password"
                                inputMode="numeric"
                                maxLength={4}
                                value={draft.pin}
                                onChange={(e) =>
                                  updateAssignment(entry.key, {
                                    pin: e.target.value.replace(/\D/g, '').slice(0, 4),
                                  })
                                }
                                placeholder="4-digit PIN"
                                className="rounded-xl bg-black/50 border border-white/[0.08] px-3 py-2 text-xs font-mono text-white tabular-nums placeholder:text-[#6B7280] focus:outline-none focus:border-[#2563EB]"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {error && <p className="text-xs font-medium text-[#FF453A]">{error}</p>}

            <button
              type="submit"
              className="w-full rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.99] py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2"
            >
              <span>Continue</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        )}

        {/* PHASE 3: CHECKOUT & LAUNCH SETUP */}
        {phase === 3 && (
          <form onSubmit={handlePhase3Next} className="space-y-6">
            <div className="space-y-1">
              <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-[-0.03em] text-white">
                Checkout &amp; launch setup
              </h1>
              <p className="text-xs sm:text-sm text-[#9CA3AF]">
                Choose how you accept payments, add inventory, and handle receipts.
              </p>
            </div>

            {/* 1. Payment Methods Accepted (Multi-select, unselected by default, required) */}
            <div className="space-y-2.5">
              <div>
                <span className="block text-xs sm:text-sm font-semibold text-white">
                  Payment methods accepted
                </span>
                <span className="block text-[11px] text-[#9CA3AF] mt-0.5">
                  Select at least one payment method to enable at checkout
                </span>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {PAYMENT_OPTION_CARDS.map(({ id, label, icon: Icon }) => {
                  const selected = selectedPaymentOptions.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => togglePaymentOption(id)}
                      aria-pressed={selected}
                      className={`rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-medium transition-all flex items-center gap-2 ${
                        selected
                          ? 'bg-[#2563EB]/15 border-2 border-[#2563EB] text-white'
                          : 'bg-[#1E1E1E] hover:bg-[#222222] border-2 border-white/[0.06] text-[#D1D5DB]'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          selected ? 'text-[#2563EB]' : 'text-[#9CA3AF]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="whitespace-nowrap">{label}</span>
                      {selected && (
                        <Check
                          className="w-3.5 h-3.5 text-[#2563EB] shrink-0"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Inventory Starting Point (Single-select radio cards) */}
            <div className="space-y-2.5">
              <span className="block text-xs sm:text-sm font-semibold text-white">
                How would you like to add products?
              </span>

              <div className="space-y-2.5" role="radiogroup" aria-label="Inventory starting point">
                {INVENTORY_START_OPTIONS.map(
                  ({ id, title, subtext, icon: Icon }) => {
                    const selected = inventoryStartMode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setInventoryStartMode(id)}
                        className={`w-full text-left rounded-xl p-3.5 transition-all flex items-center justify-between gap-3 ${
                          selected
                            ? 'bg-[#2563EB]/15 border-2 border-[#2563EB]'
                            : 'bg-[#1E1E1E] hover:bg-[#222222] border-2 border-white/[0.06]'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${
                              selected
                                ? 'bg-[#2563EB]/25 text-[#2563EB]'
                                : 'bg-[#222222] text-[#9CA3AF]'
                            }`}
                          >
                            <Icon className="w-4 h-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-semibold text-white">
                              {title}
                            </p>
                            <p className="text-[11px] sm:text-xs text-[#9CA3AF] mt-0.5">
                              {subtext}
                            </p>
                          </div>
                        </div>

                        <span
                          className={`h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                            selected
                              ? 'border-[#2563EB] bg-[#2563EB]'
                              : 'border-[#6B7280] bg-transparent'
                          }`}
                          aria-hidden="true"
                        >
                          {selected && (
                            <span className="h-2 w-2 rounded-full bg-white" />
                          )}
                        </span>
                      </button>
                    );
                  }
                )}
              </div>
            </div>

            {/* 3. Quick hardware setup (Toggle switches) */}
            <div className="space-y-2.5">
              <span className="block text-xs sm:text-sm font-semibold text-white">
                Quick hardware setup
              </span>

              <div className="space-y-2.5">
                {/* Camera Barcode Scanner */}
                <div className="rounded-xl bg-[#1E1E1E] border border-white/[0.06] px-3.5 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-8 w-8 rounded-lg bg-[#222222] text-[#9CA3AF] flex items-center justify-center shrink-0">
                      <Camera className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <span className="text-xs sm:text-sm font-medium text-white">
                      Use phone/tablet camera as barcode scanner
                    </span>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={cameraBarcodeScanner}
                    aria-label="Use phone/tablet camera as barcode scanner"
                    onClick={() => setCameraBarcodeScanner((prev) => !prev)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                      cameraBarcodeScanner ? 'bg-[#2563EB]' : 'bg-[#374151]'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                        cameraBarcodeScanner ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Thermal Receipt Printer */}
                <div className="rounded-xl bg-[#1E1E1E] border border-white/[0.06] px-3.5 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-8 w-8 rounded-lg bg-[#222222] text-[#9CA3AF] flex items-center justify-center shrink-0">
                      <Printer className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <span className="text-xs sm:text-sm font-medium text-white">
                      Connect thermal receipt printer
                    </span>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={thermalPrinter}
                    aria-label="Connect thermal receipt printer"
                    onClick={() => setThermalPrinter((prev) => !prev)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                      thermalPrinter ? 'bg-[#2563EB]' : 'bg-[#374151]'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                        thermalPrinter ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>

            {error && <p className="text-xs font-medium text-[#FF453A]">{error}</p>}

            <button
              type="submit"
              className="w-full rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.99] py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2"
            >
              <span>Continue</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        )}

        {/* PHASE 4: VERIFY EMAIL (6-DIGIT OTP: 3 - 3) */}
        {phase === 4 && (
          <form onSubmit={handleVerifyAndLaunch} className="space-y-5">
            <div className="space-y-1">
              <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-[-0.03em] text-white">
                Verify email
              </h1>
              <p className="text-xs sm:text-sm text-[#9CA3AF]">
                We&apos;ll send a 6-digit verification code to{' '}
                <span className="text-white font-medium">{email.trim()}</span>.
              </p>
            </div>

            <div className="rounded-xl bg-[#1E1E1E] border border-white/[0.08] p-4 sm:p-5 space-y-4">
              {/* Target Email + Send Code Button */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-9 w-9 rounded-lg bg-[#2563EB]/15 text-[#2563EB] flex items-center justify-center shrink-0">
                    <Mail className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] text-[#9CA3AF]">Verification target</p>
                    <p className="text-xs sm:text-sm font-semibold text-white truncate">
                      {email.trim()}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSendCode}
                  className="rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
                >
                  {codeSent ? 'Resend code' : 'Send code'}
                </button>
              </div>

              {codeSent && (
                <div className="rounded-xl bg-[#222222] border border-[#2563EB]/40 px-3.5 py-2.5 text-xs text-[#D1D5DB]">
                  Code generated for <span className="text-white font-medium">{email.trim()}</span>:{' '}
                  <span className="font-mono font-bold text-[#2563EB] tracking-wider">
                    {sentCode.slice(0, 3)}-{sentCode.slice(3)}
                  </span>
                  <span className="block text-[11px] text-[#9CA3AF] mt-0.5">
                    Preview mode: automated inbox delivery connects with cloud sync.
                  </span>
                </div>
              )}

              {/* 6-Digit Code Input: [ ][ ][ ] - [ ][ ][ ] */}
              <div className="space-y-2 pt-1">
                <label className="block text-xs font-semibold text-white text-center">
                  Enter 6-digit verification code
                </label>

                <div className="flex items-center justify-center gap-1.5 sm:gap-2">
                  {[0, 1, 2].map((idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={1}
                      value={otpDigits[idx]}
                      onChange={(e) => handleOtpChange(idx, e.target.value)}
                      onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                      onPaste={handleOtpPaste}
                      aria-label={`Verification digit ${idx + 1}`}
                      className="h-12 w-10 sm:h-13 sm:w-11 rounded-xl bg-[#222222] border border-white/[0.12] text-center font-mono text-lg sm:text-xl font-bold text-white focus:outline-none focus:border-2 focus:border-[#2563EB] transition-colors"
                    />
                  ))}

                  <span
                    className="px-1 text-lg font-mono font-bold text-[#9CA3AF] select-none"
                    aria-hidden="true"
                  >
                    -
                  </span>

                  {[3, 4, 5].map((idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={1}
                      value={otpDigits[idx]}
                      onChange={(e) => handleOtpChange(idx, e.target.value)}
                      onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                      onPaste={handleOtpPaste}
                      aria-label={`Verification digit ${idx + 1}`}
                      className="h-12 w-10 sm:h-13 sm:w-11 rounded-xl bg-[#222222] border border-white/[0.12] text-center font-mono text-lg sm:text-xl font-bold text-white focus:outline-none focus:border-2 focus:border-[#2563EB] transition-colors"
                    />
                  ))}
                </div>
              </div>
            </div>

            {error && <p className="text-xs font-medium text-[#FF453A]">{error}</p>}

            <button
              type="submit"
              className="w-full rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.99] py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2"
            >
              <span>Verify</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        )}
      </main>
    </div>
  );
};
