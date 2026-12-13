import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuthScreenScale } from '../lib/useAuthScreenScale';
import {
  AlertCircle,
  ArrowRight,
  Banknote,
  BookOpen,
  Camera,
  Check,
  CreditCard,
  Download,
  FileSpreadsheet,
  Mail,
  PackagePlus,
  Plus,
  Printer,
  ScanBarcode,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  ImportedProductSeed,
  InventoryStartMode,
  ManagerProfile,
  PaymentMethod,
  StoreWorkspace,
  WorkerRole,
} from '../types/pos';
import {
  SpreadsheetImportAnalysis,
  SystemProductField,
  analyzeAndArrangeSpreadsheet,
  downloadProductTemplateXlsx,
  parseSpreadsheetFile,
} from '../utils/excelProductImport';
import { BrandMark } from './BrandMark';

export interface AssistantManagerAssignment {
  storeId: string; // 'NEW_STORE' for the store being created
  branchId: string; // 'NEW_BRANCH' for the new store's branch
  branchIndex?: number;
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
  acceptedMobileMoneyProviders?: ('MTN MoMo' | 'Airtel Money')[];
  inventoryStartMode?: InventoryStartMode;
  importedProducts?: ImportedProductSeed[];
  hardwareSetup?: {
    cameraBarcodeScanner: boolean;
    barcodeReader?: boolean;
    thermalPrinter: boolean;
  };
}

export interface SignupWorkerPayload {
  branchIndex: number;
  fullName: string;
  role: WorkerRole;
  pin: string;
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
  importedProducts?: ImportedProductSeed[];
  hardwareSetup: {
    cameraBarcodeScanner: boolean;
    barcodeReader?: boolean;
    thermalPrinter: boolean;
  };
  extraBranches?: ExtraBranchPayload[];
  workers?: SignupWorkerPayload[];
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

interface BranchCheckoutConfig {
  selectedPaymentOptions: CheckoutPaymentOption[];
  inventoryStartMode: InventoryStartMode;
  importedProducts?: ImportedProductSeed[];
  cameraBarcodeScanner: boolean;
  barcodeReader: boolean;
  thermalPrinter: boolean;
}

interface BranchSpreadsheetState {
  fileName: string;
  rawGrid: unknown[][];
  manualOverrides: Partial<Record<SystemProductField, number | null>>;
  analysis: SpreadsheetImportAnalysis;
}

interface WorkerSlotDraft {
  id: string;
  fullName: string;
  role: WorkerRole;
  pin: string;
}

interface AssistantPopupTarget {
  key: string;
  storeId: string;
  branchId: string;
  branchIndex?: number;
  label: string;
  candidates: {
    id: string;
    fullName: string;
    role: string;
    pin: string;
  }[];
}

export interface ManagerSetupCloudMeta {
  businessSelectionMode?: 'existing' | 'new';
  existingBusinessId?: string;
  businessName?: string;
}

export interface ManagerSetupCloudAuth {
  enabled: boolean;
  isAuthenticated: boolean;
  isEmailVerified: boolean;
  verifiedEmail?: string;
  initialFullName?: string;
  initialPhone?: string;
  initialPhase?: 1 | 2 | 3 | 4 | 5;
  businesses?: Array<{ id: string; name: string }>;
  submitBusy?: boolean;
  submitError?: string | null;
  recoveryStepsText?: string | null;
  onSignUpWithPassword?: (input: {
    email: string;
    password: string;
    fullName: string;
  }) => Promise<{ needsEmailConfirmation: boolean; sessionEstablished: boolean }>;
  onResendVerification?: (email: string) => Promise<void>;
  onCheckVerification?: () => Promise<boolean>;
  onGoogleSignUp?: () => Promise<void>;
  /** Verify the 6-digit sign-up code emailed by Supabase (signs the manager in). */
  onVerifyEmailCode?: (email: string, code: string) => Promise<void>;
  /** Google sign-ups have no password yet: ask for one and save it. */
  requirePasswordSetup?: boolean;
  onSetPassword?: (password: string) => Promise<void>;
  onSignOut?: () => Promise<void>;
  onOpenLocalPreview?: () => void;
}

interface ManagerSetupScreenProps {
  existingManager?: ManagerProfile | null;
  existingManagerStores?: StoreWorkspace[];
  initialGoogleEmail?: string;
  cloudAuth?: ManagerSetupCloudAuth;
  onCompleteSignup: (
    payload: ManagerSignupPayload,
    cloudMeta?: ManagerSetupCloudMeta
  ) => void | Promise<void>;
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
  'Staff Setup',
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

function createDefaultCheckoutConfig(): BranchCheckoutConfig {
  return {
    selectedPaymentOptions: [],
    inventoryStartMode: 'sample',
    cameraBarcodeScanner: true,
    barcodeReader: true,
    thermalPrinter: false,
  };
}

function generateSixDigitCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function derivePaymentMethods(selectedOptions: CheckoutPaymentOption[]): {
  methods: PaymentMethod[];
  momoProviders: ('MTN MoMo' | 'Airtel Money')[];
} {
  const methods: PaymentMethod[] = [];
  const momoProviders: ('MTN MoMo' | 'Airtel Money')[] = [];

  if (selectedOptions.includes('Cash')) {
    methods.push('Cash');
  }
  if (selectedOptions.includes('MTN MoMo')) {
    momoProviders.push('MTN MoMo');
  }
  if (selectedOptions.includes('Airtel Money')) {
    momoProviders.push('Airtel Money');
  }
  if (momoProviders.length > 0) {
    methods.push('Mobile Money');
  }
  if (selectedOptions.includes('Bank Card')) {
    methods.push('Card');
  }
  if (selectedOptions.includes('Credit')) {
    methods.push('Credit');
  }

  return { methods, momoProviders };
}

interface CloudSignupDraft {
  phase: 1 | 2 | 3 | 4 | 5;
  managerName: string;
  email: string;
  managerPhone: string;
  pin: string;
  primaryStore: StoreUnitDraft;
  extraBranches: StoreUnitDraft[];
  branchCheckouts: Record<string, BranchCheckoutConfig>;
  branchSpreadsheets: Record<string, BranchSpreadsheetState>;
  workerSlotsByBranch: Record<string, WorkerSlotDraft[]>;
}

/**
 * Sign-up answers kept in memory only (never written to browser storage, it
 * holds the PIN). Verifying the emailed code signs the manager in, which
 * re-mounts this screen; the draft lets them carry on where they were.
 */
const cloudSignupDraftMemory: { current: CloudSignupDraft | null } = { current: null };

export function clearCloudSignupDraft(): void {
  cloudSignupDraftMemory.current = null;
}

export const ManagerSetupScreen: React.FC<ManagerSetupScreenProps> = ({
  existingManager = null,
  existingManagerStores = [],
  initialGoogleEmail,
  cloudAuth,
  onCompleteSignup,
  onGoToSignIn,
  onCancelToDashboard,
}) => {
  useAuthScreenScale();
  const isAddingStoreByManager = Boolean(existingManager);
  const isCloudMode = Boolean(cloudAuth?.enabled);
  const isCloudAuthenticated = Boolean(cloudAuth?.enabled && cloudAuth.isAuthenticated);
  const isCloudEmailVerified = Boolean(
    cloudAuth?.enabled && cloudAuth.isAuthenticated && cloudAuth.isEmailVerified
  );

  const restoredDraft = useMemo<CloudSignupDraft | null>(() => {
    const draft = cloudSignupDraftMemory.current;
    if (!draft || existingManager || !cloudAuth?.enabled) return null;
    const verified = cloudAuth.verifiedEmail?.trim().toLowerCase();
    if (verified && verified !== draft.email.trim().toLowerCase()) return null;
    return draft;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const resumedAfterVerification = Boolean(
    restoredDraft && restoredDraft.phase === 4 && cloudAuth?.isAuthenticated && cloudAuth.isEmailVerified
  );

  const [phase, setPhase] = useState<1 | 2 | 3 | 4 | 5>(() => {
    if (existingManager) return 2;
    if (restoredDraft) return resumedAfterVerification ? 3 : restoredDraft.phase;
    if (cloudAuth?.initialPhase) return cloudAuth.initialPhase;
    return 1;
  });

  // Simulated Google sign-up mode (pre-fills and locks email, skips local email
  // confirmation step -> 4 segments). In cloud mode, verified Supabase sessions
  // lock email automatically.
  const normalizedInitialGoogleEmail =
    !existingManager && initialGoogleEmail?.trim()
      ? initialGoogleEmail.trim().toLowerCase()
      : '';
  const [isGoogleSignup, setIsGoogleSignup] = useState(() =>
    Boolean(normalizedInitialGoogleEmail)
  );
  const [googleVerifiedEmail, setGoogleVerifiedEmail] = useState(
    () => normalizedInitialGoogleEmail
  );
  const [showGoogleModal, setShowGoogleModal] = useState(false);
  const [googleEmailDraft, setGoogleEmailDraft] = useState(
    normalizedInitialGoogleEmail
  );
  const [googleModalError, setGoogleModalError] = useState('');
  const emailInputRef = useRef<HTMLInputElement>(null);

  // Phase 1: Manager Details
  const [managerName, setManagerName] = useState(
    () => existingManager?.fullName ?? restoredDraft?.managerName ?? cloudAuth?.initialFullName ?? ''
  );
  const [email, setEmail] = useState(
    () =>
      existingManager?.contact ??
      ((cloudAuth?.enabled ? cloudAuth.verifiedEmail : '') ||
        normalizedInitialGoogleEmail)
  );
  const [managerPhone, setManagerPhone] = useState(
    () => existingManager?.phone ?? restoredDraft?.managerPhone ?? cloudAuth?.initialPhone ?? ''
  );
  const [pin, setPin] = useState(existingManager?.pin ?? restoredDraft?.pin ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Cloud verification & async submission state
  const [cloudAuthBusy, setCloudAuthBusy] = useState(false);
  const [cloudVerificationSent, setCloudVerificationSent] = useState(false);
  const [cloudVerificationNote, setCloudVerificationNote] = useState('');
  const [localSubmitBusy, setLocalSubmitBusy] = useState(false);
  const submitInFlightRef = useRef(false);

  // Cloud Business metadata (optional on initial signup; selectable when adding store)
  const [businessName, setBusinessName] = useState('');
  const [businessSelectionMode, setBusinessSelectionMode] = useState<'existing' | 'new'>(() =>
    (cloudAuth?.businesses?.length ?? 0) > 0 ? 'existing' : 'new'
  );
  const [selectedBusinessId, setSelectedBusinessId] = useState(
    () => cloudAuth?.businesses?.[0]?.id ?? ''
  );

  // Ensure the shortened 4-step flow only applies while the email matches the
  // exact address bound during Google selection.
  const hasLockedGoogleEmail =
    !isAddingStoreByManager &&
    isGoogleSignup &&
    Boolean(googleVerifiedEmail) &&
    email.trim().toLowerCase() === googleVerifiedEmail;

  const isEmailLockedForCloud =
    !isAddingStoreByManager && isCloudEmailVerified && Boolean(cloudAuth?.verifiedEmail);

  const clearGoogleSignupLock = (focusEmailField = false) => {
    setIsGoogleSignup(false);
    setGoogleVerifiedEmail('');
    setSentCode('');
    setCodeSent(false);
    setOtpDigits(['', '', '', '', '', '']);
    if (focusEmailField) {
      setTimeout(() => emailInputRef.current?.focus(), 0);
    }
  };

  useEffect(() => {
    const clean = initialGoogleEmail?.trim().toLowerCase() ?? '';
    if (!isAddingStoreByManager && clean && !isCloudMode) {
      setEmail(clean);
      setGoogleVerifiedEmail(clean);
      setGoogleEmailDraft(clean);
      setIsGoogleSignup(true);
      setSentCode('');
      setCodeSent(false);
      setPhase(1);
      setError('');
    }
  }, [initialGoogleEmail, isAddingStoreByManager, isCloudMode]);

  useEffect(() => {
    if (!isCloudMode || isAddingStoreByManager) return;
    if (cloudAuth?.verifiedEmail) {
      setEmail(cloudAuth.verifiedEmail);
    }
    if (cloudAuth?.initialFullName && !managerName.trim()) {
      setManagerName(cloudAuth.initialFullName);
    }
    if (cloudAuth?.initialPhone && !managerPhone.trim()) {
      setManagerPhone(cloudAuth.initialPhone);
    }
  }, [
    isCloudMode,
    isAddingStoreByManager,
    cloudAuth?.verifiedEmail,
    cloudAuth?.initialFullName,
    cloudAuth?.initialPhone,
    managerName,
    managerPhone,
  ]);

  useEffect(() => {
    const businesses = cloudAuth?.businesses ?? [];
    if (businesses.length > 0 && !selectedBusinessId) {
      setSelectedBusinessId(businesses[0].id);
    }
  }, [cloudAuth?.businesses, selectedBusinessId]);

  useEffect(() => {
    if (isCloudMode && !isCloudEmailVerified && cloudAuth?.initialPhase === 4 && phase !== 4) {
      setPhase(4);
    } else if (isCloudMode && isCloudEmailVerified && phase === 4) {
      setPhase(1);
    }
  }, [isCloudMode, isCloudEmailVerified, cloudAuth?.initialPhase, phase]);

  // Phase 2: Store Information + Unlimited Branches
  const [primaryStore, setPrimaryStore] = useState<StoreUnitDraft>(
    () => restoredDraft?.primaryStore ?? createEmptyStoreDraft('primary')
  );
  const [extraBranches, setExtraBranches] = useState<StoreUnitDraft[]>(
    () => restoredDraft?.extraBranches ?? []
  );

  // Phase 3: Per-Branch Checkout & Launch Setup
  const [branchCheckouts, setBranchCheckouts] = useState<
    Record<string, BranchCheckoutConfig>
  >(() => restoredDraft?.branchCheckouts ?? {
    primary: createDefaultCheckoutConfig(),
  });
  const [activePhase3BranchId, setActivePhase3BranchId] = useState<string>('primary');
  const [appliedAllNotice, setAppliedAllNotice] = useState('');
  const [branchSpreadsheets, setBranchSpreadsheets] = useState<
    Record<string, BranchSpreadsheetState>
  >(() => restoredDraft?.branchSpreadsheets ?? {});
  const [showMappingEditor, setShowMappingEditor] = useState(false);
  const [excelParseBusy, setExcelParseBusy] = useState(false);
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  // Phase 4: Email OTP Verification (6 digits split 3 - 3)
  const [sentCode, setSentCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const otpInputRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Phase 5: Per-Branch Staff Slots (sized to each branch's employeeCount)
  const [workerSlotsByBranch, setWorkerSlotsByBranch] = useState<
    Record<string, WorkerSlotDraft[]>
  >(() => restoredDraft?.workerSlotsByBranch ?? {});

  // Sequential Assistant Manager Selection Popup after Phase 5
  const [showAssistantPopup, setShowAssistantPopup] = useState(false);
  const [popupTargets, setPopupTargets] = useState<AssistantPopupTarget[]>([]);
  const [popupStepIdx, setPopupStepIdx] = useState(0);
  const [selectedCandidateByStep, setSelectedCandidateByStep] = useState<
    Record<string, string>
  >({});
  const [assistantContactByStep, setAssistantContactByStep] = useState<
    Record<string, string>
  >({});
  const [chosenAssignments, setChosenAssignments] = useState<
    AssistantManagerAssignment[]
  >([]);

  const [error, setError] = useState('');
  const isSubmitting = Boolean(localSubmitBusy || cloudAuth?.submitBusy || cloudAuthBusy);
  const displayedError = error || cloudAuth?.submitError || '';

  const allBranchUnits = useMemo(
    () => [primaryStore, ...extraBranches],
    [primaryStore, extraBranches]
  );

  useEffect(() => {
    if (!isCloudMode || isAddingStoreByManager) return;
    cloudSignupDraftMemory.current = {
      phase,
      managerName,
      email,
      managerPhone,
      pin,
      primaryStore,
      extraBranches,
      branchCheckouts,
      branchSpreadsheets,
      workerSlotsByBranch,
    };
  }, [
    isCloudMode,
    isAddingStoreByManager,
    phase,
    managerName,
    email,
    managerPhone,
    pin,
    primaryStore,
    extraBranches,
    branchCheckouts,
    branchSpreadsheets,
    workerSlotsByBranch,
  ]);

  const parseEmployeeCount = (val: string): number => {
    const trimmed = val.trim();
    if (trimmed === '') return 0;
    const num = Math.floor(Number(trimmed));
    return Number.isFinite(num) && num >= 0 ? Math.min(50, num) : 0;
  };

  const totalEmployeesRequested = useMemo(
    () =>
      allBranchUnits.reduce(
        (sum, unit) => sum + parseEmployeeCount(unit.employeeCount),
        0
      ),
    [allBranchUnits]
  );

  const hasAnyStaffSlots = totalEmployeesRequested > 0;
  const activePhases: Array<1 | 2 | 3 | 4 | 5> = useMemo(() => {
    if (isAddingStoreByManager) {
      return hasAnyStaffSlots ? [2, 3, 5] : [2, 3];
    }
    if (hasLockedGoogleEmail || isCloudEmailVerified) {
      return hasAnyStaffSlots ? [1, 2, 3, 5] : [1, 2, 3];
    }
    return hasAnyStaffSlots ? [1, 2, 3, 4, 5] : [1, 2, 3, 4];
  }, [isAddingStoreByManager, hasLockedGoogleEmail, isCloudEmailVerified, hasAnyStaffSlots]);
  const currentStepNumber = Math.max(1, activePhases.indexOf(phase) + 1);
  const totalSteps = activePhases.length;

  const activePhase3Branch =
    allBranchUnits.find((b) => b.id === activePhase3BranchId) ?? primaryStore;

  const activeCheckoutConfig =
    branchCheckouts[activePhase3Branch.id] ?? createDefaultCheckoutConfig();

  const parsePositiveInt = (val: string, fallback: number): number =>
    Math.max(1, Math.floor(Number(val) || fallback));

  const parseOptionalTarget = (val: string): number | undefined => {
    const parsed = Number(val.replace(/,/g, '').trim());
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : undefined;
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
    setBranchCheckouts((prev) => ({
      ...prev,
      [nextId]: createDefaultCheckoutConfig(),
    }));
  };

  const handleRemoveBranch = (id: string) => {
    setExtraBranches((prev) => prev.filter((b) => b.id !== id));
    if (activePhase3BranchId === id) {
      setActivePhase3BranchId('primary');
    }
  };

  const updateActiveBranchCheckout = (patch: Partial<BranchCheckoutConfig>) => {
    const branchId = activePhase3Branch.id;
    setAppliedAllNotice('');
    setBranchCheckouts((prev) => {
      const current = prev[branchId] ?? createDefaultCheckoutConfig();
      return {
        ...prev,
        [branchId]: { ...current, ...patch },
      };
    });
  };

  const togglePaymentOption = (option: CheckoutPaymentOption) => {
    setError('');
    const current = activeCheckoutConfig.selectedPaymentOptions;
    const next = current.includes(option)
      ? current.filter((item) => item !== option)
      : [...current, option];
    updateActiveBranchCheckout({ selectedPaymentOptions: next });
  };

  const handleApplyCheckoutToAllBranches = () => {
    const source = activeCheckoutConfig;
    const sourceSheet = branchSpreadsheets[activePhase3Branch.id];
    setBranchCheckouts((prev) => {
      const next = { ...prev };
      for (const unit of allBranchUnits) {
        next[unit.id] = {
          ...source,
          selectedPaymentOptions: [...source.selectedPaymentOptions],
          ...(source.importedProducts
            ? { importedProducts: [...source.importedProducts] }
            : {}),
        };
      }
      return next;
    });
    if (source.inventoryStartMode === 'import' && sourceSheet) {
      setBranchSpreadsheets((prev) => {
        const next = { ...prev };
        for (const unit of allBranchUnits) {
          next[unit.id] = sourceSheet;
        }
        return next;
      });
    }
    setError('');
    setAppliedAllNotice('Settings applied to all branches.');
  };

  const handleSpreadsheetFileSelected = async (
    file: File | null | undefined
  ) => {
    if (!file) return;
    const branchId = activePhase3Branch.id;
    setError('');
    setExcelParseBusy(true);
    try {
      const rawGrid = await parseSpreadsheetFile(file);
      const analysis = analyzeAndArrangeSpreadsheet(rawGrid, file.name);
      setBranchSpreadsheets((prev) => ({
        ...prev,
        [branchId]: {
          fileName: file.name,
          rawGrid,
          manualOverrides: {},
          analysis,
        },
      }));
      updateActiveBranchCheckout({
        importedProducts: analysis.isValid ? analysis.arrangedProducts : undefined,
      });
      setShowMappingEditor(!analysis.isValid);
    } catch {
      setError(
        'Could not read that file. Upload a valid Excel (.xlsx, .xls) or CSV (.csv) spreadsheet.'
      );
    } finally {
      setExcelParseBusy(false);
      if (excelInputRef.current) {
        excelInputRef.current.value = '';
      }
    }
  };

  const handleColumnOverrideChange = (
    field: SystemProductField,
    colValue: string
  ) => {
    const branchId = activePhase3Branch.id;
    const sheetState = branchSpreadsheets[branchId];
    if (!sheetState) return;

    const colIndex = colValue === '' ? null : Number(colValue);
    const nextOverrides: Partial<Record<SystemProductField, number | null>> = {
      ...sheetState.manualOverrides,
      [field]: colIndex,
    };
    const nextAnalysis = analyzeAndArrangeSpreadsheet(
      sheetState.rawGrid,
      sheetState.fileName,
      nextOverrides
    );

    setBranchSpreadsheets((prev) => ({
      ...prev,
      [branchId]: {
        ...sheetState,
        manualOverrides: nextOverrides,
        analysis: nextAnalysis,
      },
    }));
    updateActiveBranchCheckout({
      importedProducts: nextAnalysis.isValid
        ? nextAnalysis.arrangedProducts
        : undefined,
    });
    setError('');
  };

  const syncWorkerSlotsForBranches = () => {
    setWorkerSlotsByBranch((prev) => {
      const next: Record<string, WorkerSlotDraft[]> = {};
      for (const unit of allBranchUnits) {
        const count = parseEmployeeCount(unit.employeeCount);
        const existingSlots = prev[unit.id] ?? [];
        const resized: WorkerSlotDraft[] = [];
        for (let i = 0; i < count; i++) {
          resized.push(
            existingSlots[i]
              ? { ...existingSlots[i], role: 'Cashier' }
              : {
                  id: `${unit.id}-slot-${i + 1}`,
                  fullName: '',
                  role: 'Cashier',
                  pin: '',
                }
          );
        }
        next[unit.id] = resized;
      }
      return next;
    });
  };

  const updateWorkerSlot = (
    branchId: string,
    slotIndex: number,
    patch: Partial<WorkerSlotDraft>
  ) => {
    setError('');
    setWorkerSlotsByBranch((prev) => {
      const list = prev[branchId] ?? [];
      return {
        ...prev,
        [branchId]: list.map((slot, idx) =>
          idx === slotIndex ? { ...slot, ...patch } : slot
        ),
      };
    });
  };

  // Phase Transitions
  const handlePhase1Next = async (e: React.FormEvent) => {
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

    const needsPassword =
      isCloudMode &&
      !isAddingStoreByManager &&
      (!isCloudAuthenticated || Boolean(cloudAuth?.requirePasswordSetup));
    if (needsPassword) {
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    if (isCloudMode && isCloudAuthenticated && cloudAuth?.requirePasswordSetup && cloudAuth.onSetPassword) {
      setCloudAuthBusy(true);
      try {
        await cloudAuth.onSetPassword(password);
        setPassword('');
        setConfirmPassword('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to save your password.');
        return;
      } finally {
        setCloudAuthBusy(false);
      }
    }

    setError('');
    setPhase(2);
  };

  const handlePhase2Next = (e: React.FormEvent) => {
    e.preventDefault();
    if (
      isCloudMode &&
      isAddingStoreByManager &&
      businessSelectionMode === 'new' &&
      !businessName.trim()
    ) {
      setError('Enter a name for the new business.');
      return;
    }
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

    // Ensure every branch has a checkout entry
    setBranchCheckouts((prev) => {
      const next = { ...prev };
      for (const unit of allBranchUnits) {
        if (!next[unit.id]) {
          next[unit.id] = createDefaultCheckoutConfig();
        }
      }
      return next;
    });
    if (!allBranchUnits.some((u) => u.id === activePhase3BranchId)) {
      setActivePhase3BranchId(primaryStore.id);
    }

    setError('');
    setAppliedAllNotice('');
    setPhase(3);
  };

  const handlePhase3Next = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    for (let i = 0; i < allBranchUnits.length; i++) {
      const unit = allBranchUnits[i];
      const cfg = branchCheckouts[unit.id] ?? createDefaultCheckoutConfig();
      const branchLabel =
        allBranchUnits.length === 1
          ? 'to continue.'
          : `for ${unit.name.trim() || `Branch #${i + 1}`} to continue.`;

      if (cfg.selectedPaymentOptions.length === 0) {
        setActivePhase3BranchId(unit.id);
        setError(`Select at least one payment method ${branchLabel}`);
        return;
      }

      if (cfg.inventoryStartMode === 'import') {
        const sheet = branchSpreadsheets[unit.id];
        if (!sheet) {
          setActivePhase3BranchId(unit.id);
          setError(`Insert your Excel or CSV product file ${branchLabel}`);
          return;
        }
        if (!sheet.analysis.isValid) {
          setActivePhase3BranchId(unit.id);
          if (sheet.analysis.missingRequiredFields.length > 0) {
            const missingNames = sheet.analysis.missingRequiredFields
              .map((f) => f.label)
              .join(', ');
            setError(
              `Missing required fields (${missingNames}) ${branchLabel}`
            );
          } else {
            setError(
              sheet.analysis.rowErrors[0]?.message ??
                `Fix spreadsheet errors ${branchLabel}`
            );
          }
          return;
        }
      }
    }
    setError('');

    if (isAddingStoreByManager || hasLockedGoogleEmail || isCloudEmailVerified) {
      if (!hasAnyStaffSlots) {
        await finishSignupSubmission([]);
        return;
      }
      syncWorkerSlotsForBranches();
      setPhase(5);
      return;
    }

    if (isCloudMode && !isCloudAuthenticated && cloudAuth?.onSignUpWithPassword) {
      setCloudAuthBusy(true);
      try {
        const result = await cloudAuth.onSignUpWithPassword({
          email: email.trim(),
          password,
          fullName: managerName.trim(),
        });
        if (!result.needsEmailConfirmation && result.sessionEstablished) {
          if (!hasAnyStaffSlots) {
            await finishSignupSubmission([]);
            return;
          }
          syncWorkerSlotsForBranches();
          setPhase(5);
          return;
        }
        setCloudVerificationSent(true);
        setCloudVerificationNote(`We emailed a 6-digit code to ${email.trim()}.`);
        setPhase(4);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to create your manager account. Please retry.'
        );
      } finally {
        setCloudAuthBusy(false);
      }
      return;
    }

    setPhase(4);
  };

  const resumeHandledRef = useRef(false);
  useEffect(() => {
    if (!resumedAfterVerification || resumeHandledRef.current) return;
    resumeHandledRef.current = true;
    if (!hasAnyStaffSlots) {
      void finishSignupSubmission([]);
      return;
    }
    syncWorkerSlotsForBranches();
    setPhase(5);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumedAfterVerification]);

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

  const handleCloudResendEmail = async () => {
    if (!cloudAuth?.onResendVerification || isSubmitting) return;
    const targetEmail = (cloudAuth.verifiedEmail || email).trim();
    if (!targetEmail) {
      setError('Enter your email address.');
      return;
    }
    setError('');
    setCloudAuthBusy(true);
    try {
      await cloudAuth.onResendVerification(targetEmail);
      setCloudVerificationSent(true);
      setCloudVerificationNote(`New code sent to ${targetEmail}.`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to resend verification email.'
      );
    } finally {
      setCloudAuthBusy(false);
    }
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

  const handlePhase4Next = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCloudMode) {
      if (isSubmitting) return;
      const enteredCode = otpDigits.join('');
      if (enteredCode.length < 6) {
        setError('Enter the 6-digit code from your email.');
        return;
      }
      const targetEmail = (cloudAuth?.verifiedEmail || email).trim();
      setError('');
      setCloudAuthBusy(true);
      try {
        if (cloudAuth?.onVerifyEmailCode) {
          // Signs the manager in; the screen re-mounts and resumes from the in-memory draft.
          await cloudAuth.onVerifyEmailCode(targetEmail, enteredCode);
        } else if (cloudAuth?.onCheckVerification) {
          const verified = await cloudAuth.onCheckVerification();
          if (!verified) {
            setError('That code could not be confirmed. Send a new code and try again.');
            return;
          }
        }
        const hasDraftStore =
          primaryStore.name.trim().length > 0 &&
          (branchCheckouts[primaryStore.id]?.selectedPaymentOptions.length ?? 0) > 0;
        if (!hasDraftStore) {
          setPhase(1);
          return;
        }
        if (!hasAnyStaffSlots) {
          await finishSignupSubmission([]);
          return;
        }
        syncWorkerSlotsForBranches();
        setPhase(5);
      } catch (err) {
        setOtpDigits(['', '', '', '', '', '']);
        setError(err instanceof Error ? err.message : 'Unable to verify the code. Try again.');
      } finally {
        setCloudAuthBusy(false);
      }
      return;
    }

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

    setError('');
    if (!hasAnyStaffSlots) {
      await finishSignupSubmission([]);
      return;
    }

    syncWorkerSlotsForBranches();
    setPhase(5);
  };

  const finishSignupSubmission = async (
    finalAssistants: AssistantManagerAssignment[]
  ) => {
    if (submitInFlightRef.current) return;
    const primaryCheckout =
      branchCheckouts[primaryStore.id] ?? createDefaultCheckoutConfig();
    const primaryPayment = derivePaymentMethods(
      primaryCheckout.selectedPaymentOptions
    );

    const collectedWorkers: SignupWorkerPayload[] = [];
    allBranchUnits.forEach((unit, branchIndex) => {
      const slots = workerSlotsByBranch[unit.id] ?? [];
      for (const slot of slots) {
        const cleanName = slot.fullName.trim();
        const cleanPin = slot.pin.trim();
        if (cleanName && /^\d{4}$/.test(cleanPin)) {
          collectedWorkers.push({
            branchIndex,
            fullName: cleanName,
            role: 'Cashier',
            pin: cleanPin,
          });
        }
      }
    });

    const extraBranchPayloads: ExtraBranchPayload[] = extraBranches.map((b) => {
      const cfg = branchCheckouts[b.id] ?? primaryCheckout;
      const derived = derivePaymentMethods(cfg.selectedPaymentOptions);
      return {
        name: b.name.trim(),
        location: b.location.trim(),
        businessType: b.businessType,
        phone: b.phone.trim(),
        employeeCount: parseEmployeeCount(b.employeeCount),
        estimatedGoodsCount: parsePositiveInt(b.estimatedGoodsCount, 120),
        weeklyTarget: parseOptionalTarget(b.weeklyTarget),
        acceptedPaymentMethods: derived.methods,
        acceptedMobileMoneyProviders:
          derived.momoProviders.length > 0 ? derived.momoProviders : undefined,
        inventoryStartMode: cfg.inventoryStartMode,
        ...(cfg.inventoryStartMode === 'import' && cfg.importedProducts
          ? { importedProducts: cfg.importedProducts }
          : {}),
        hardwareSetup: {
          cameraBarcodeScanner: cfg.cameraBarcodeScanner,
          barcodeReader: cfg.barcodeReader,
          thermalPrinter: cfg.thermalPrinter,
        },
      };
    });

    const anyBranchUsesSample = allBranchUnits.some((unit) => {
      const cfg = branchCheckouts[unit.id] ?? primaryCheckout;
      return cfg.inventoryStartMode === 'sample';
    });

    const signupPayload: ManagerSignupPayload = {
      managerName: managerName.trim(),
      contact: email.trim(),
      managerPhone: managerPhone.trim() || undefined,
      pin: pin.trim(),
      storeName: primaryStore.name.trim(),
      location: primaryStore.location.trim(),
      businessType: primaryStore.businessType,
      phone: primaryStore.phone.trim(),
      employeeCount: parseEmployeeCount(primaryStore.employeeCount),
      estimatedGoodsCount: parsePositiveInt(primaryStore.estimatedGoodsCount, 120),
      currency: DEFAULT_CURRENCY,
      weeklyTarget: parseOptionalTarget(primaryStore.weeklyTarget),
      acceptedPaymentMethods: primaryPayment.methods,
      acceptedMobileMoneyProviders:
        primaryPayment.momoProviders.length > 0
          ? primaryPayment.momoProviders
          : undefined,
      inventoryStartMode: primaryCheckout.inventoryStartMode,
      ...(primaryCheckout.inventoryStartMode === 'import' &&
      primaryCheckout.importedProducts
        ? { importedProducts: primaryCheckout.importedProducts }
        : {}),
      hardwareSetup: {
        cameraBarcodeScanner: primaryCheckout.cameraBarcodeScanner,
        barcodeReader: primaryCheckout.barcodeReader,
        thermalPrinter: primaryCheckout.thermalPrinter,
      },
      extraBranches: extraBranchPayloads,
      workers: collectedWorkers,
      includeSampleData: anyBranchUsesSample,
      assistantAssignments:
        finalAssistants.length > 0 ? finalAssistants : undefined,
    };

    const cloudMeta: ManagerSetupCloudMeta | undefined = isCloudMode
      ? {
          ...(isAddingStoreByManager
            ? {
                businessSelectionMode,
                ...(businessSelectionMode === 'existing'
                  ? { existingBusinessId: selectedBusinessId }
                  : { businessName: businessName.trim() }),
              }
            : {
                businessSelectionMode: 'new',
                businessName: businessName.trim() || primaryStore.name.trim(),
              }),
        }
      : undefined;

    submitInFlightRef.current = true;
    setLocalSubmitBusy(true);
    setError('');
    try {
      await onCompleteSignup(signupPayload, cloudMeta);
      clearCloudSignupDraft();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to save setup. Retry safely without losing your entries.'
      );
    } finally {
      submitInFlightRef.current = false;
      setLocalSubmitBusy(false);
    }
  };

  const handlePhase5CompleteClick = (e: React.FormEvent) => {
    e.preventDefault();

    for (let bIdx = 0; bIdx < allBranchUnits.length; bIdx++) {
      const unit = allBranchUnits[bIdx];
      const expectedCount = parseEmployeeCount(unit.employeeCount);
      if (expectedCount === 0) continue;

      const branchLabel =
        unit.name.trim() || (bIdx === 0 ? 'Main Store' : `Branch #${bIdx + 1}`);
      const slots = workerSlotsByBranch[unit.id] ?? [];
      const seenPins = new Set<string>();
      let filledCount = 0;

      for (let sIdx = 0; sIdx < slots.length; sIdx++) {
        const slot = slots[sIdx];
        const hasName = slot.fullName.trim().length > 0;
        const hasPin = slot.pin.trim().length > 0;

        if (!hasName && !hasPin) continue;

        if (!hasName) {
          setError(`Enter a name for Cashier #${sIdx + 1} (${branchLabel}).`);
          return;
        }
        if (!/^\d{4}$/.test(slot.pin.trim())) {
          setError(
            `Enter a 4-digit PIN for ${slot.fullName.trim()} (${branchLabel}).`
          );
          return;
        }
        if (seenPins.has(slot.pin.trim())) {
          setError(
            `Duplicate PIN ${slot.pin.trim()} in ${branchLabel}. Each cashier needs a unique PIN.`
          );
          return;
        }
        seenPins.add(slot.pin.trim());
        filledCount++;
      }

      if (filledCount === 0) {
        setError(`Add at least 1 cashier for ${branchLabel} to continue.`);
        return;
      }
    }

    const totalStoreUnitsCount =
      allBranchUnits.length + (isAddingStoreByManager ? existingManagerStores.length : 0);

    // If only 1 store/branch, go straight to the dashboard without Assistant Manager popup
    if (totalStoreUnitsCount <= 1) {
      setError('');
      void finishSignupSubmission([]);
      return;
    }

    // Multiple stores/branches -> sequential Assistant Manager popup one store after another
    const targets: AssistantPopupTarget[] = [];

    if (isAddingStoreByManager && existingManagerStores.length >= 1) {
      for (const st of existingManagerStores) {
        if ((st.assistantManagers ?? []).length === 0 && st.workers.length > 0) {
          targets.push({
            key: `existing-${st.id}`,
            storeId: st.id,
            branchId: st.branches[0]?.id ?? '',
            label: `${st.storeConfig.storeName} (${st.storeConfig.location})`,
            candidates: st.workers.map((w) => ({
              id: w.id,
              fullName: w.fullName,
              role: w.role,
              pin: w.pin,
            })),
          });
        }
      }
    }

    allBranchUnits.forEach((unit, idx) => {
      const slots = (workerSlotsByBranch[unit.id] ?? []).filter(
        (s) => s.fullName.trim() && /^\d{4}$/.test(s.pin.trim())
      );
      if (slots.length > 0) {
        const label =
          unit.name.trim() || (idx === 0 ? 'Main Store' : `Branch #${idx + 1}`);
        targets.push({
          key: `new-${unit.id}`,
          storeId: 'NEW_STORE',
          branchId: 'NEW_BRANCH',
          branchIndex: idx,
          label: unit.location.trim() ? `${label} · ${unit.location.trim()}` : label,
          candidates: slots.map((s) => ({
            id: s.id,
            fullName: s.fullName.trim(),
            role: 'Cashier',
            pin: s.pin.trim(),
          })),
        });
      }
    });

    if (targets.length === 0) {
      void finishSignupSubmission([]);
      return;
    }

    setError('');
    setPopupTargets(targets);
    setPopupStepIdx(0);
    setSelectedCandidateByStep({});
    setAssistantContactByStep({});
    setChosenAssignments([]);
    setShowAssistantPopup(true);
  };

  const advancePopupOrFinish = (nextAssignments: AssistantManagerAssignment[]) => {
    if (popupStepIdx + 1 < popupTargets.length) {
      setChosenAssignments(nextAssignments);
      setPopupStepIdx((prev) => prev + 1);
    } else {
      setShowAssistantPopup(false);
      void finishSignupSubmission(nextAssignments);
    }
  };

  const handlePopupSkipCurrent = () => {
    advancePopupOrFinish(chosenAssignments);
  };

  const handlePopupConfirmCurrent = () => {
    const target = popupTargets[popupStepIdx];
    if (!target) return;
    const selectedId = selectedCandidateByStep[target.key];
    const candidate = target.candidates.find((c) => c.id === selectedId);
    if (!candidate) return;

    const customContact = (assistantContactByStep[target.key] ?? '').trim();

    const newAssignment: AssistantManagerAssignment = {
      storeId: target.storeId,
      branchId: target.branchId,
      ...(target.branchIndex !== undefined
        ? { branchIndex: target.branchIndex }
        : {}),
      mode: 'existing_worker',
      ...(target.storeId !== 'NEW_STORE' ? { workerId: candidate.id } : {}),
      fullName: candidate.fullName,
      contact: customContact,
      pin: candidate.pin,
    };

    advancePopupOrFinish([...chosenAssignments, newAssignment]);
  };

  const handleBack = () => {
    setError('');
    if (phase === 5) {
      setPhase(
        isAddingStoreByManager || hasLockedGoogleEmail || isCloudEmailVerified ? 3 : 4
      );
    } else if (phase === 4) {
      setPhase(3);
    } else if (phase === 3) {
      setPhase(2);
    } else if (phase === 2) {
      if (isAddingStoreByManager && onCancelToDashboard) {
        onCancelToDashboard();
      } else {
        setPhase(1);
      }
    } else if (isAddingStoreByManager && onCancelToDashboard) {
      onCancelToDashboard();
    } else {
      onGoToSignIn();
    }
  };

  const inputClass =
    'w-full rounded-xl bg-[#1E1E1E] border border-white/[0.08] px-3.5 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6B7280] focus:outline-none focus:border-[#2563EB] transition-colors disabled:opacity-60';

  const currentPopupTarget = popupTargets[popupStepIdx] ?? null;
  const currentPopupSelectedId = currentPopupTarget
    ? selectedCandidateByStep[currentPopupTarget.key] ?? ''
    : '';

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
              min={0}
              max={50}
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
        {/* Centered Brand Header above all sign-up phases, matching LoginScreen */}
        <div className="text-center mb-4 sm:mb-6">
          <div className="inline-flex items-center justify-center gap-2 text-sm sm:text-base font-display font-semibold tracking-tight text-white">
            <BrandMark className="h-4 w-4 sm:h-5 sm:w-5 text-white shrink-0" />
            <span>Point of Sale</span>
          </div>
        </div>

        {/* Top Row: Back (word in blue on top-left when beyond first step) & Sign in / Dashboard on Right */}
        <div className="flex items-center justify-between gap-4">
          {currentStepNumber > 1 ? (
            <button
              type="button"
              onClick={handleBack}
              className="text-xs sm:text-sm font-semibold text-[#2563EB] hover:text-[#3B82F6] transition-colors py-1"
            >
              Back
            </button>
          ) : (
            <span />
          )}

          {isAddingStoreByManager && onCancelToDashboard ? (
            <button
              type="button"
              onClick={onCancelToDashboard}
              className="text-xs sm:text-sm font-semibold text-[#2563EB] hover:text-[#3B82F6] transition-colors whitespace-nowrap py-1"
            >
              Back to Dashboard
            </button>
          ) : isCloudAuthenticated && cloudAuth?.onSignOut ? (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => void cloudAuth.onSignOut?.()}
              className="text-xs sm:text-sm font-semibold text-[#2563EB] hover:text-[#3B82F6] transition-colors whitespace-nowrap py-1 disabled:opacity-60"
            >
              Sign out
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

        {/* Segmented Horizontal Progress Bar (3 steps when existing manager adds store, 5 on new signup) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[#9CA3AF]">
              Step {currentStepNumber} of {totalSteps} · {PHASE_LABELS[phase - 1]}
            </span>
          </div>

          <div
            className={`grid gap-1.5 sm:gap-2 ${
              totalSteps === 5
                ? 'grid-cols-5'
                : totalSteps === 4
                ? 'grid-cols-4'
                : totalSteps === 3
                ? 'grid-cols-3'
                : 'grid-cols-2'
            }`}
            role="progressbar"
            aria-valuenow={currentStepNumber}
            aria-valuemin={1}
            aria-valuemax={totalSteps}
            aria-label={`Registration step ${currentStepNumber} of ${totalSteps}`}
          >
            {Array.from({ length: totalSteps }, (_, idx) => idx + 1).map((step) => {
              const filled = step <= currentStepNumber;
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
                  : hasLockedGoogleEmail
                  ? 'Email verified via Google. Complete your name, phone, PIN, and store setup.'
                  : isEmailLockedForCloud
                  ? 'Email verified. Complete your name, phone, PIN, and store setup.'
                  : 'Enter your manager name, email, phone number, and 4-digit PIN.'}
              </p>
            </div>

            {!isAddingStoreByManager && !hasLockedGoogleEmail && !isCloudAuthenticated && (
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={async () => {
                    if (isCloudMode && cloudAuth?.onGoogleSignUp) {
                      setError('');
                      setCloudAuthBusy(true);
                      try {
                        await cloudAuth.onGoogleSignUp();
                      } catch (err) {
                        setError(
                          err instanceof Error
                            ? err.message
                            : 'Unable to start Google sign-up.'
                        );
                      } finally {
                        setCloudAuthBusy(false);
                      }
                      return;
                    }
                    setGoogleEmailDraft(email.trim());
                    setGoogleModalError('');
                    setShowGoogleModal(true);
                  }}
                  className="w-full rounded-xl bg-[#1C1C1E] hover:bg-[#252528] disabled:opacity-60 border border-white/[0.1] py-2.5 sm:py-3 px-4 text-sm font-semibold text-white transition-colors flex items-center justify-center gap-2.5"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  <span>Sign up with Google</span>
                </button>

                <div className="flex items-center gap-3">
                  <div className="flex-1 h-px bg-white/[0.1]" />
                  <span className="text-xs text-[#8E8E93]">or</span>
                  <div className="flex-1 h-px bg-white/[0.1]" />
                </div>
              </div>
            )}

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
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="mgr-email"
                    className="block text-xs font-semibold text-white"
                  >
                    Email Address
                  </label>
                  {(hasLockedGoogleEmail || isEmailLockedForCloud) && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#30D158]">
                      <Check className="w-3 h-3" aria-hidden="true" />
                      {isEmailLockedForCloud ? 'Verified account' : 'Verified via Google'}
                    </span>
                  )}
                </div>
                <input
                  ref={emailInputRef}
                  id="mgr-email"
                  type="email"
                  value={email}
                  disabled={isAddingStoreByManager}
                  readOnly={hasLockedGoogleEmail || isEmailLockedForCloud}
                  aria-readonly={
                    hasLockedGoogleEmail || isEmailLockedForCloud || undefined
                  }
                  onChange={(e) => {
                    const nextValue = e.target.value;
                    setEmail(nextValue);
                    if (
                      isGoogleSignup &&
                      nextValue.trim().toLowerCase() !== googleVerifiedEmail
                    ) {
                      clearGoogleSignupLock(false);
                    }
                  }}
                  placeholder="sarah@store.com"
                  className={`${inputClass}${
                    hasLockedGoogleEmail || isEmailLockedForCloud
                      ? ' opacity-80 cursor-not-allowed'
                      : ''
                  }`}
                />
                {hasLockedGoogleEmail && (
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-[#8E8E93]">
                      Locked to your selected Google email.
                    </span>
                    <button
                      type="button"
                      onClick={() => clearGoogleSignupLock(true)}
                      className="text-[11px] font-medium text-[#9CA3AF] hover:text-white transition-colors"
                    >
                      Use standard email verification instead
                    </button>
                  </div>
                )}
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
                    placeholder="Phone number"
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

              {isCloudMode &&
                !isAddingStoreByManager &&
                (!isCloudAuthenticated || cloudAuth?.requirePasswordSetup) && (
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                  <div>
                    <label
                      htmlFor="mgr-password"
                      className="block text-xs font-semibold text-white mb-1.5"
                    >
                      Password
                    </label>
                    <input
                      id="mgr-password"
                      type="password"
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="At least 8 chars"
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="mgr-confirm-password"
                      className="block text-xs font-semibold text-white mb-1.5"
                    >
                      Confirm Password
                    </label>
                    <input
                      id="mgr-confirm-password"
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Confirm password"
                      className={inputClass}
                    />
                  </div>
                </div>
              )}
            </div>

            {displayedError && (
              <p className="text-xs font-medium text-[#FF453A]" role="alert">
                {displayedError}
              </p>
            )}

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

            {isCloudMode && !isCloudAuthenticated && cloudAuth?.onOpenLocalPreview && (
              <div className="text-center">
                <button
                  type="button"
                  onClick={cloudAuth.onOpenLocalPreview}
                  className="text-[11px] font-medium text-[#9CA3AF] hover:text-white transition-colors"
                >
                  Open local demo workspace
                </button>
              </div>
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
                {isAddingStoreByManager
                  ? `Adding store #${existingManagerStores.length + 1} under ${existingManager?.fullName}. Set up your shop details, weekly sales target, and any extra branches.`
                  : 'Set up your shop details, weekly sales target, and any extra branches.'}
              </p>
            </div>

            <div className="space-y-3.5">
              {isCloudMode && (
                isAddingStoreByManager && (cloudAuth?.businesses?.length ?? 0) > 0 ? (
                  <div className="space-y-3">
                    <div>
                      <label
                        htmlFor="mgr-business-select"
                        className="block text-xs font-semibold text-white mb-1.5"
                      >
                        Business
                      </label>
                      <select
                        id="mgr-business-select"
                        value={
                          businessSelectionMode === 'new'
                            ? '__new__'
                            : selectedBusinessId
                        }
                        onChange={(e) => {
                          if (e.target.value === '__new__') {
                            setBusinessSelectionMode('new');
                          } else {
                            setBusinessSelectionMode('existing');
                            setSelectedBusinessId(e.target.value);
                          }
                        }}
                        className={inputClass}
                      >
                        {(cloudAuth?.businesses ?? []).map((biz) => (
                          <option key={biz.id} value={biz.id}>
                            {biz.name}
                          </option>
                        ))}
                        <option value="__new__">+ Create new business</option>
                      </select>
                    </div>

                    {businessSelectionMode === 'new' && (
                      <div>
                        <label
                          htmlFor="mgr-business-name"
                          className="block text-xs font-semibold text-white mb-1.5"
                        >
                          New Business Name
                        </label>
                        <input
                          id="mgr-business-name"
                          type="text"
                          value={businessName}
                          onChange={(e) => setBusinessName(e.target.value)}
                          placeholder="e.g. Nakato Group Ltd"
                          className={inputClass}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div>
                    <label
                      htmlFor="mgr-business-name"
                      className="block text-xs font-semibold text-white mb-1.5"
                    >
                      Business Name
                    </label>
                    <input
                      id="mgr-business-name"
                      type="text"
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="Optional — defaults to Store Name"
                      className={inputClass}
                    />
                  </div>
                )
              )}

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
            </div>

            {displayedError && (
              <p className="text-xs font-medium text-[#FF453A]" role="alert">
                {displayedError}
              </p>
            )}

            <button
              type="submit"
              className="w-full rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.99] py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2"
            >
              <span>Continue</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        )}

        {/* PHASE 3: CHECKOUT & LAUNCH SETUP (PER BRANCH WHEN MULTIPLE BRANCHES EXIST) */}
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

            {/* Branch Switcher when manager created 2+ branches */}
            {allBranchUnits.length > 1 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">
                    Configure branch
                  </span>
                  <button
                    type="button"
                    onClick={handleApplyCheckoutToAllBranches}
                    className="text-[11px] font-semibold text-[#2563EB] hover:text-[#3B82F6] transition-colors"
                  >
                    Apply to all branches
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  {allBranchUnits.map((unit, idx) => {
                    const isActive = unit.id === activePhase3Branch.id;
                    const cfg = branchCheckouts[unit.id] ?? createDefaultCheckoutConfig();
                    const ready = cfg.selectedPaymentOptions.length > 0;
                    const label =
                      unit.name.trim() ||
                      (idx === 0 ? 'Main Store' : `Branch #${idx + 1}`);
                    return (
                      <button
                        key={unit.id}
                        type="button"
                        onClick={() => {
                          setActivePhase3BranchId(unit.id);
                          setError('');
                        }}
                        className={`rounded-xl px-3 py-2 text-xs font-semibold transition-all flex items-center gap-1.5 ${
                          isActive
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-[#1E1E1E] border border-white/[0.08] text-[#D1D5DB] hover:bg-[#222222]'
                        }`}
                      >
                        <span className="truncate max-w-[140px]">{label}</span>
                        {ready && (
                          <Check
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isActive ? 'text-white' : 'text-[#2563EB]'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {appliedAllNotice && (
                  <p className="text-[11px] font-medium text-[#30D158]">
                    {appliedAllNotice}
                  </p>
                )}
              </div>
            )}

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
                  const selected =
                    activeCheckoutConfig.selectedPaymentOptions.includes(id);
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

              <div
                className="space-y-2.5"
                role="radiogroup"
                aria-label="Inventory starting point"
              >
                {INVENTORY_START_OPTIONS.map(
                  ({ id, title, subtext, icon: Icon }) => {
                    const selected = activeCheckoutConfig.inventoryStartMode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setError('');
                          updateActiveBranchCheckout({ inventoryStartMode: id });
                        }}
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

              {/* Prompted Excel/CSV Upload & Required-Field Validation + Auto-Arrangement */}
              {activeCheckoutConfig.inventoryStartMode === 'import' && (() => {
                const activeSheet = branchSpreadsheets[activePhase3Branch.id];
                const analysis = activeSheet?.analysis;

                return (
                  <div
                    className="rounded-xl bg-[#1E1E1E] border border-[#2563EB]/50 p-3.5 sm:p-4 space-y-3.5"
                    aria-label="Excel inventory import"
                  >
                    <input
                      ref={excelInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      aria-label="Upload product spreadsheet"
                      onChange={(e) =>
                        handleSpreadsheetFileSelected(e.target.files?.[0])
                      }
                      className="sr-only"
                    />

                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-semibold text-white">
                          Insert your Excel or CSV product file
                        </p>
                        <p className="text-[11px] text-[#9CA3AF] mt-0.5 leading-relaxed">
                          Required fields: Product Name, Buying Price, Selling Price, Stock Quantity. Disorganized columns are automatically arranged to match the system.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={downloadProductTemplateXlsx}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:text-[#3B82F6] transition-colors whitespace-nowrap shrink-0 py-1"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Template</span>
                      </button>
                    </div>

                    <div
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleSpreadsheetFileSelected(e.dataTransfer.files?.[0]);
                      }}
                      className="rounded-xl border border-dashed border-white/[0.16] bg-[#141416] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="h-9 w-9 rounded-lg bg-[#2563EB]/15 text-[#2563EB] flex items-center justify-center shrink-0">
                          <Upload className="w-4 h-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            {excelParseBusy
                              ? 'Checking spreadsheet fields...'
                              : analysis
                              ? analysis.fileName
                              : 'No file selected yet'}
                          </p>
                          <p className="text-[11px] text-[#9CA3AF] truncate">
                            {analysis
                              ? `${analysis.arrangedProducts.length} valid products detected`
                              : 'Supports .xlsx, .xls, or .csv'}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => excelInputRef.current?.click()}
                        className="rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
                      >
                        {analysis ? 'Replace file' : 'Select Excel file'}
                      </button>
                    </div>

                    {analysis && (
                      <div className="space-y-3">
                        {/* Validation Banner */}
                        {analysis.isValid ? (
                          <div className="rounded-xl bg-[#30D158]/10 border border-[#30D158]/30 px-3 py-2.5 space-y-1">
                            <div className="flex items-center gap-2 text-xs font-semibold text-[#30D158]">
                              <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                              <span>
                                {analysis.wasDisorganizedAndArranged
                                  ? `All required fields found & auto-arranged (${analysis.arrangedProducts.length} items)`
                                  : `All required fields verified (${analysis.arrangedProducts.length} items ready)`}
                              </span>
                            </div>
                            {analysis.wasDisorganizedAndArranged && (
                              <ul className="pl-6 space-y-0.5 text-[11px] text-[#D1D5DB] list-disc">
                                {analysis.disorganizedReasons.map((reason) => (
                                  <li key={reason}>{reason}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ) : (
                          <div className="rounded-xl bg-[#FF453A]/10 border border-[#FF453A]/35 px-3 py-2.5 space-y-1">
                            <div className="flex items-start gap-2 text-xs font-semibold text-[#FF453A]">
                              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                              <div>
                                {analysis.missingRequiredFields.length > 0 ? (
                                  <span>
                                    Missing required{' '}
                                    {analysis.missingRequiredFields.length === 1
                                      ? 'field'
                                      : 'fields'}
                                    :{' '}
                                    {analysis.missingRequiredFields
                                      .map((f) => f.label)
                                      .join(', ')}
                                  </span>
                                ) : (
                                  <span>
                                    Found {analysis.rowErrors.length} row{' '}
                                    {analysis.rowErrors.length === 1 ? 'issue' : 'issues'}{' '}
                                    requiring attention
                                  </span>
                                )}
                              </div>
                            </div>
                            {analysis.rowErrors.slice(0, 3).map((re, idx) => (
                              <p key={idx} className="pl-6 text-[11px] text-[#FCA5A5]">
                                {re.message}
                              </p>
                            ))}
                            {analysis.rowErrors.length > 3 && (
                              <p className="pl-6 text-[11px] text-[#9CA3AF]">
                                +{analysis.rowErrors.length - 3} more row issues
                              </p>
                            )}
                          </div>
                        )}

                        {/* Field Checklist & Column Mapping Toggle */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#9CA3AF]">
                              System Field Check
                            </span>
                            {analysis.rawHeaders.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setShowMappingEditor((prev) => !prev)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:text-[#3B82F6]"
                              >
                                <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                                <span>
                                  {showMappingEditor ? 'Hide column mapper' : 'Adjust mapping'}
                                </span>
                              </button>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-1.5">
                            {analysis.fieldStatuses
                              .filter((fs) => fs.required || fs.columnIndex !== null)
                              .map((fs) => {
                                const mapped = fs.columnIndex !== null;
                                return (
                                  <div
                                    key={fs.field}
                                    className={`rounded-lg px-2.5 py-1.5 border text-[11px] flex items-center justify-between gap-1.5 min-w-0 ${
                                      mapped
                                        ? 'bg-[#141416] border-white/[0.08] text-white'
                                        : 'bg-[#FF453A]/10 border-[#FF453A]/30 text-[#FCA5A5]'
                                    }`}
                                  >
                                    <span className="font-medium truncate">
                                      {fs.label}
                                    </span>
                                    <span className="text-[10px] text-[#9CA3AF] truncate shrink-0 max-w-[90px]">
                                      {mapped ? `← ${fs.sourceHeader}` : 'Missing'}
                                    </span>
                                  </div>
                                );
                              })}
                          </div>

                          {showMappingEditor && analysis.rawHeaders.length > 0 && (
                            <div className="rounded-xl bg-[#141416] border border-white/[0.08] p-3 space-y-2">
                              <p className="text-[11px] text-[#9CA3AF]">
                                Assign columns from <span className="text-white font-medium">{analysis.fileName}</span> into each system field:
                              </p>
                              <div className="space-y-2">
                                {analysis.fieldStatuses.map((fs) => (
                                  <div
                                    key={fs.field}
                                    className="grid grid-cols-12 items-center gap-2"
                                  >
                                    <label
                                      htmlFor={`map-${fs.field}`}
                                      className="col-span-5 text-[11px] font-medium text-white truncate"
                                    >
                                      {fs.label}
                                      {fs.required && (
                                        <span className="text-[#FF453A] ml-0.5">*</span>
                                      )}
                                    </label>
                                    <select
                                      id={`map-${fs.field}`}
                                      value={
                                        fs.columnIndex !== null
                                          ? String(fs.columnIndex)
                                          : ''
                                      }
                                      onChange={(e) =>
                                        handleColumnOverrideChange(
                                          fs.field,
                                          e.target.value
                                        )
                                      }
                                      className="col-span-7 rounded-lg bg-[#1E1E1E] border border-white/[0.1] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#2563EB]"
                                    >
                                      <option value="">
                                        {fs.required
                                          ? '-- Select column --'
                                          : '-- Not included (default) --'}
                                      </option>
                                      {analysis.rawHeaders.map((hdr, colIdx) => (
                                        <option key={`${hdr}-${colIdx}`} value={String(colIdx)}>
                                          Col {colIdx + 1}: {hdr}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>

                        {/* System-Arranged Preview Table */}
                        {analysis.arrangedProducts.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#9CA3AF]">
                              Arranged System Order Preview
                            </p>
                            <div className="rounded-xl border border-white/[0.08] bg-[#141416] overflow-x-auto">
                              <table className="w-full text-left border-collapse text-[11px]">
                                <thead>
                                  <tr className="border-b border-white/[0.08] text-[#9CA3AF]">
                                    <th className="py-2 px-2.5 font-semibold whitespace-nowrap">
                                      Product Name
                                    </th>
                                    <th className="py-2 px-2 font-semibold whitespace-nowrap">
                                      Category
                                    </th>
                                    {analysis.arrangedProducts.some(
                                      (p) => Boolean(p.barcode)
                                    ) && (
                                      <th className="py-2 px-2 font-semibold whitespace-nowrap">
                                        Barcode
                                      </th>
                                    )}
                                    <th className="py-2 px-2 font-semibold text-right whitespace-nowrap">
                                      Buying
                                    </th>
                                    <th className="py-2 px-2 font-semibold text-right whitespace-nowrap">
                                      Selling
                                    </th>
                                    <th className="py-2 px-2.5 font-semibold text-right whitespace-nowrap">
                                      Stock
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-white/[0.06]">
                                  {analysis.arrangedProducts
                                    .slice(0, 4)
                                    .map((item, idx) => (
                                      <tr key={`${item.name}-${idx}`}>
                                        <td className="py-1.5 px-2.5 font-medium text-white max-w-[140px] truncate">
                                          {item.name}
                                        </td>
                                        <td className="py-1.5 px-2 text-[#9CA3AF] whitespace-nowrap">
                                          {item.category}
                                        </td>
                                        {analysis.arrangedProducts.some(
                                          (p) => Boolean(p.barcode)
                                        ) && (
                                          <td className="py-1.5 px-2 font-mono text-[#9CA3AF] whitespace-nowrap">
                                            {item.barcode || '—'}
                                          </td>
                                        )}
                                        <td className="py-1.5 px-2 text-right font-mono tabular-nums text-[#D1D5DB] whitespace-nowrap">
                                          {item.costPrice.toLocaleString()}
                                        </td>
                                        <td className="py-1.5 px-2 text-right font-mono tabular-nums text-white whitespace-nowrap">
                                          {item.sellingPrice.toLocaleString()}
                                        </td>
                                        <td className="py-1.5 px-2.5 text-right font-mono tabular-nums text-[#30D158] whitespace-nowrap">
                                          {item.stock}
                                        </td>
                                      </tr>
                                    ))}
                                </tbody>
                              </table>
                            </div>
                            {analysis.arrangedProducts.length > 4 && (
                              <p className="text-[11px] text-[#9CA3AF]">
                                Showing 4 of {analysis.arrangedProducts.length} arranged products
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* 3. Quick hardware setup (Toggle switches) */}
            <div className="space-y-2.5">
              <span className="block text-xs sm:text-sm font-semibold text-white">
                Quick hardware setup
              </span>

              <div className="space-y-2.5">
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
                    aria-checked={activeCheckoutConfig.cameraBarcodeScanner}
                    aria-label="Use phone/tablet camera as barcode scanner"
                    onClick={() =>
                      updateActiveBranchCheckout({
                        cameraBarcodeScanner:
                          !activeCheckoutConfig.cameraBarcodeScanner,
                      })
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                      activeCheckoutConfig.cameraBarcodeScanner
                        ? 'bg-[#2563EB]'
                        : 'bg-[#374151]'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                        activeCheckoutConfig.cameraBarcodeScanner
                          ? 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="rounded-xl bg-[#1E1E1E] border border-white/[0.06] px-3.5 py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-8 w-8 rounded-lg bg-[#222222] text-[#9CA3AF] flex items-center justify-center shrink-0">
                      <ScanBarcode className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <span className="text-xs sm:text-sm font-medium text-white">
                      Use USB / Bluetooth barcode reader
                    </span>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={activeCheckoutConfig.barcodeReader}
                    aria-label="Use USB or Bluetooth barcode reader"
                    onClick={() =>
                      updateActiveBranchCheckout({
                        barcodeReader: !activeCheckoutConfig.barcodeReader,
                      })
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                      activeCheckoutConfig.barcodeReader
                        ? 'bg-[#2563EB]'
                        : 'bg-[#374151]'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                        activeCheckoutConfig.barcodeReader
                          ? 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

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
                    aria-checked={activeCheckoutConfig.thermalPrinter}
                    aria-label="Connect thermal receipt printer"
                    onClick={() =>
                      updateActiveBranchCheckout({
                        thermalPrinter: !activeCheckoutConfig.thermalPrinter,
                      })
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                      activeCheckoutConfig.thermalPrinter
                        ? 'bg-[#2563EB]'
                        : 'bg-[#374151]'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                        activeCheckoutConfig.thermalPrinter
                          ? 'translate-x-5'
                          : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </div>

            {cloudAuth?.recoveryStepsText && (
              <div
                data-testid="onboarding-recovery-banner"
                className="rounded-xl bg-[#FF453A]/10 border border-[#FF453A]/35 px-3.5 py-2.5 text-xs text-[#FCA5A5] space-y-1"
              >
                <p className="font-semibold text-[#FF453A]">
                  Saved progress: {cloudAuth.recoveryStepsText}
                </p>
                {displayedError && <p>{displayedError}</p>}
              </div>
            )}

            {!cloudAuth?.recoveryStepsText && displayedError && (
              <p className="text-xs font-medium text-[#FF453A]" role="alert">
                {displayedError}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.99] disabled:opacity-60 py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2"
            >
              <span>
                {cloudAuth?.recoveryStepsText && !hasAnyStaffSlots
                  ? 'Resume Setup'
                  : (isAddingStoreByManager || hasLockedGoogleEmail || isCloudEmailVerified) &&
                    !hasAnyStaffSlots
                  ? 'Complete Setup'
                  : 'Continue'}
              </span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        )}

        {/* PHASE 4: VERIFY EMAIL (6-DIGIT OTP IN LOCAL PREVIEW; REAL LINK VERIFICATION IN CLOUD) */}
        {phase === 4 && (
          <form onSubmit={handlePhase4Next} className="space-y-5">
            <div className="space-y-1">
              <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-[-0.03em] text-white">
                Verify email
              </h1>
              <p className="text-xs sm:text-sm text-[#9CA3AF]">
                {isCloudMode ? (
                  <>
                    Enter the 6-digit code we emailed to{' '}
                    <span className="text-white font-medium">
                      {(cloudAuth?.verifiedEmail || email).trim()}
                    </span>
                    .
                  </>
                ) : (
                  <>
                    We&apos;ll send a 6-digit verification code to{' '}
                    <span className="text-white font-medium">{email.trim()}</span>.
                  </>
                )}
              </p>
            </div>

            {isCloudMode ? (
              <div
                data-testid="cloud-email-unverified"
                className="rounded-xl bg-[#1E1E1E] border border-white/[0.08] p-4 sm:p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-9 w-9 rounded-lg bg-[#2563EB]/15 text-[#2563EB] flex items-center justify-center shrink-0">
                      <Mail className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[11px] text-[#9CA3AF]">Code sent to</p>
                      <p className="text-xs sm:text-sm font-semibold text-white truncate">
                        {(cloudAuth?.verifiedEmail || email).trim()}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleCloudResendEmail()}
                    className="rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] disabled:opacity-60 px-3.5 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
                  >
                    Send new code
                  </button>
                </div>

                {cloudVerificationNote && (
                  <p className="text-[11px] text-[#9CA3AF] text-center">{cloudVerificationNote}</p>
                )}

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
                <p className="text-[11px] text-[#86868B] text-center">
                  Check your inbox (and spam). The code expires in 10 minutes.
                </p>
              </div>
            ) : (
              <div className="rounded-xl bg-[#1E1E1E] border border-white/[0.08] p-4 sm:p-5 space-y-4">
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
                    Code generated for{' '}
                    <span className="text-white font-medium">{email.trim()}</span>:{' '}
                    <span className="font-mono font-bold text-[#2563EB] tracking-wider">
                      {sentCode.slice(0, 3)}-{sentCode.slice(3)}
                    </span>
                    <span className="block text-[11px] text-[#9CA3AF] mt-0.5">
                      Preview mode: automated inbox delivery connects with cloud sync.
                    </span>
                  </div>
                )}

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
            )}

            {displayedError && (
              <p className="text-xs font-medium text-[#FF453A]" role="alert">
                {displayedError}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.99] disabled:opacity-60 py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2"
            >
              <span>
                {isCloudMode
                  ? 'Verify email'
                  : hasAnyStaffSlots
                  ? 'Verify'
                  : 'Verify & Open Dashboard'}
              </span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        )}

        {/* PHASE 5: LASTLY, YOUR STAFF (ALL CASHIERS, NO ROLE DROPDOWN) */}
        {phase === 5 && (
          <form onSubmit={handlePhase5CompleteClick} className="space-y-5">
            <div className="space-y-1">
              <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-[-0.03em] text-white">
                Lastly, your staff
              </h1>
              <p className="text-xs sm:text-sm text-[#9CA3AF]">
                Enter names and 4-digit sign-in PINs for your cashiers.
              </p>
            </div>

            <div className="space-y-5">
              {allBranchUnits.map((unit, branchIdx) => {
                const slots = workerSlotsByBranch[unit.id] ?? [];
                if (slots.length === 0) return null;

                const branchLabel =
                  unit.name.trim() ||
                  (branchIdx === 0 ? 'Main Store' : `Branch #${branchIdx + 1}`);
                const filledCount = slots.filter(
                  (s) => s.fullName.trim() && /^\d{4}$/.test(s.pin.trim())
                ).length;

                return (
                  <div key={unit.id} className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Users
                          className="w-3.5 h-3.5 text-[#2563EB] shrink-0"
                          aria-hidden="true"
                        />
                        <span className="text-xs font-semibold text-white truncate">
                          {allBranchUnits.length > 1 ? branchLabel : 'Cashiers'}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-[#9CA3AF] tabular-nums shrink-0">
                        {filledCount}/{slots.length} ready
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {slots.map((slot, sIdx) => (
                        <div
                          key={slot.id}
                          className="rounded-xl bg-[#141416] border border-white/[0.08] p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-medium text-[#9CA3AF]">
                              Cashier #{sIdx + 1}
                            </span>
                            {slot.fullName.trim() && /^\d{4}$/.test(slot.pin.trim()) && (
                              <span className="text-[11px] font-medium text-[#2563EB] inline-flex items-center gap-1">
                                <Check className="w-3 h-3" aria-hidden="true" />
                                Ready
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-12 gap-2">
                            <div className="col-span-7 sm:col-span-8">
                              <input
                                type="text"
                                value={slot.fullName}
                                onChange={(e) =>
                                  updateWorkerSlot(unit.id, sIdx, {
                                    fullName: e.target.value,
                                  })
                                }
                                placeholder="Cashier full name"
                                aria-label={`${branchLabel} cashier ${sIdx + 1} full name`}
                                className="w-full rounded-lg bg-[#1E1E1E] border border-white/[0.08] px-3 py-2 text-xs sm:text-sm text-white placeholder:text-[#6B7280] focus:outline-none focus:border-[#2563EB]"
                              />
                            </div>

                            <div className="col-span-5 sm:col-span-4">
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={4}
                                value={slot.pin}
                                onChange={(e) =>
                                  updateWorkerSlot(unit.id, sIdx, {
                                    pin: e.target.value
                                      .replace(/\D/g, '')
                                      .slice(0, 4),
                                  })
                                }
                                placeholder="4-digit PIN"
                                aria-label={`${branchLabel} cashier ${sIdx + 1} 4-digit PIN`}
                                className="w-full rounded-lg bg-[#1E1E1E] border border-white/[0.08] px-2.5 py-2 text-center font-mono text-xs sm:text-sm text-white tabular-nums placeholder:text-[#6B7280] focus:outline-none focus:border-[#2563EB]"
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {cloudAuth?.recoveryStepsText && (
              <div
                data-testid="onboarding-recovery-banner"
                className="rounded-xl bg-[#FF453A]/10 border border-[#FF453A]/35 px-3.5 py-2.5 text-xs text-[#FCA5A5] space-y-1"
              >
                <p className="font-semibold text-[#FF453A]">
                  Saved progress: {cloudAuth.recoveryStepsText}
                </p>
                {displayedError && <p>{displayedError}</p>}
              </div>
            )}

            {!cloudAuth?.recoveryStepsText && displayedError && (
              <p className="text-xs font-medium text-[#FF453A]" role="alert">
                {displayedError}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.99] disabled:opacity-60 py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2"
            >
              <span>
                {cloudAuth?.recoveryStepsText ? 'Resume Setup' : 'Complete Setup'}
              </span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        )}
      </main>

      {/* Sequential Assistant Manager Selection Popup (one store/branch at a time) */}
      {showAssistantPopup && currentPopupTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assistant-popup-title"
        >
          <div className="w-full max-w-[400px] rounded-2xl bg-[#141416] border border-white/[0.1] p-5 space-y-4 shadow-2xl">
            <div className="space-y-1.5">
              {popupTargets.length > 1 && (
                <p className="text-[11px] font-semibold text-[#2563EB]">
                  Branch {popupStepIdx + 1} of {popupTargets.length}
                </p>
              )}

              <div className="flex items-start gap-3">
                <div className="h-9 w-9 rounded-xl bg-[#2563EB]/15 text-[#2563EB] flex items-center justify-center shrink-0">
                  <UserCheck className="w-4 h-4" aria-hidden="true" />
                </div>
                <div>
                  <h2
                    id="assistant-popup-title"
                    className="text-base font-display font-semibold text-white"
                  >
                    {currentPopupTarget.label}
                  </h2>
                  <p className="text-xs text-[#9CA3AF] mt-0.5 leading-relaxed">
                    For easy management, select an assistant manager to help you manage this store, or skip.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              {currentPopupTarget.candidates.map((candidate) => {
                const selected = currentPopupSelectedId === candidate.id;
                return (
                  <button
                    key={candidate.id}
                    type="button"
                    onClick={() =>
                      setSelectedCandidateByStep((prev) => ({
                        ...prev,
                        [currentPopupTarget.key]:
                          prev[currentPopupTarget.key] === candidate.id
                            ? ''
                            : candidate.id,
                      }))
                    }
                    className={`w-full text-left rounded-xl p-3 transition-all flex items-center justify-between gap-3 ${
                      selected
                        ? 'bg-[#2563EB]/15 border-2 border-[#2563EB]'
                        : 'bg-[#1E1E1E] hover:bg-[#222222] border-2 border-white/[0.06]'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-semibold text-white truncate">
                        {candidate.fullName}
                      </p>
                      <p className="text-[11px] text-[#9CA3AF]">
                        {candidate.role}
                      </p>
                    </div>

                    <span
                      className={`h-5 w-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                        selected
                          ? 'border-[#2563EB] bg-[#2563EB] text-white'
                          : 'border-[#6B7280]'
                      }`}
                    >
                      {selected && <Check className="w-3 h-3" aria-hidden="true" />}
                    </span>
                  </button>
                );
              })}
            </div>

            {currentPopupSelectedId && (
              <div>
                <label
                  htmlFor="asst-popup-contact"
                  className="block text-[11px] font-medium text-[#9CA3AF] mb-1"
                >
                  Assistant sign-in email or phone (optional)
                </label>
                <input
                  id="asst-popup-contact"
                  type="text"
                  value={assistantContactByStep[currentPopupTarget.key] ?? ''}
                  onChange={(e) =>
                    setAssistantContactByStep((prev) => ({
                      ...prev,
                      [currentPopupTarget.key]: e.target.value,
                    }))
                  }
                  placeholder="assistant@store.com"
                  className="w-full rounded-xl bg-[#1E1E1E] border border-white/[0.08] px-3 py-2 text-xs text-white placeholder:text-[#6B7280] focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={handlePopupSkipCurrent}
                className="rounded-xl bg-[#1E1E1E] hover:bg-[#252528] border border-white/[0.08] py-2.5 px-3 text-xs sm:text-sm font-semibold text-[#D1D5DB] transition-colors"
              >
                {popupStepIdx + 1 < popupTargets.length ? 'Skip branch' : 'Skip'}
              </button>

              <button
                type="button"
                disabled={!currentPopupSelectedId}
                onClick={handlePopupConfirmCurrent}
                className="rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-white/[0.06] disabled:text-[#6B7280] disabled:cursor-not-allowed py-2.5 px-3 text-xs sm:text-sm font-semibold text-white transition-colors"
              >
                {popupStepIdx + 1 < popupTargets.length
                  ? 'Confirm & Next'
                  : 'Finish Setup'}
              </button>
            </div>
          </div>
        </div>
      )}
      {showGoogleModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="google-signup-title"
        >
          <div className="w-full max-w-[380px] max-h-[90dvh] rounded-2xl bg-[#141416] border border-white/[0.1] p-5 space-y-4 shadow-2xl overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="google-signup-title"
                  className="text-base font-display font-semibold text-white"
                >
                  Continue with Google
                </h2>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Confirm your Google email to skip email code verification.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGoogleModal(false)}
                aria-label="Close Google sign-up"
                className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = googleEmailDraft.trim().toLowerCase();
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
                  setGoogleModalError('Enter a valid Google email address.');
                  return;
                }
                setEmail(clean);
                setGoogleVerifiedEmail(clean);
                setIsGoogleSignup(true);
                setSentCode('');
                setCodeSent(false);
                setOtpDigits(['', '', '', '', '', '']);
                setGoogleModalError('');
                setError('');
                setShowGoogleModal(false);
              }}
              className="space-y-3.5"
            >
              <div>
                <label
                  htmlFor="google-signup-email"
                  className="block text-xs font-semibold text-white mb-1.5"
                >
                  Google Email Address
                </label>
                <input
                  id="google-signup-email"
                  type="email"
                  autoFocus
                  value={googleEmailDraft}
                  onChange={(e) => {
                    setGoogleEmailDraft(e.target.value);
                    setGoogleModalError('');
                  }}
                  placeholder="you@gmail.com"
                  className="w-full rounded-xl bg-[#1E1E1E] border border-white/[0.08] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#2563EB]"
                />
              </div>

              {googleModalError && (
                <p className="text-xs font-medium text-[#FF453A]">{googleModalError}</p>
              )}

              <button
                type="submit"
                className="w-full rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] py-2.5 px-4 text-sm font-semibold text-white transition-colors"
              >
                Use Google Account
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
