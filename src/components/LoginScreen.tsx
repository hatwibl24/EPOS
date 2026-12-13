import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, Lock, Mail, MapPin, X } from 'lucide-react';
import { AssistantManager, Branch, StoreWorkspace, Worker } from '../types/pos';
import { areSameStaffMember } from '../utils/posStoreHelpers';
import { PinModal } from './PinModal';
import { BrandMark } from './BrandMark';

type LoginRoleTab = 'worker' | 'manager';

/** One person a worker can pick from the "Who's working?" list. */
interface BranchStaffEntry {
  key: string;
  fullName: string;
  roleLabel: string;
  suspended: boolean;
  worker: Worker | null;
  assistant: AssistantManager | null;
}

const TERMINAL_SHOP_KEY = 'pos_terminal_shop_v1';
const MAX_PIN_ATTEMPTS = 5;
const PIN_COOLDOWN_MS = 60_000;

const normalizeText = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

export const getInitials = (fullName: string) => {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '';
  return (first + last).toUpperCase();
};

const loadTerminalShop = (): { shop: string; location: string } => {
  try {
    const raw = localStorage.getItem(TERMINAL_SHOP_KEY);
    if (!raw) return { shop: '', location: '' };
    const parsed = JSON.parse(raw) as { shop?: unknown; location?: unknown };
    return {
      shop: typeof parsed.shop === 'string' ? parsed.shop : '',
      location: typeof parsed.location === 'string' ? parsed.location : '',
    };
  } catch {
    return { shop: '', location: '' };
  }
};

const saveTerminalShop = (shop: string, location: string) => {
  try {
    localStorage.setItem(TERMINAL_SHOP_KEY, JSON.stringify({ shop, location }));
  } catch {
    // Storage unavailable: the worker just types the shop again next time.
  }
};

/** Everyone who can sign in at a branch: cashiers plus assistant managers. */
export function buildBranchStaff(store: StoreWorkspace, branch: Branch): BranchStaffEntry[] {
  const branchAssistants = (store.assistantManagers ?? []).filter(
    (am) => !am.branchId || am.branchId === branch.id
  );
  const linkedAssistantIds = new Set<string>();
  const entries: BranchStaffEntry[] = [];

  for (const worker of store.workers.filter((w) => w.branchId === branch.id)) {
    const linked =
      branchAssistants.find((am) =>
        areSameStaffMember(worker, { ...am, branchId: am.branchId || branch.id })
      ) ?? null;
    if (linked) linkedAssistantIds.add(linked.id);
    entries.push({
      key: `w-${worker.id}`,
      fullName: worker.fullName,
      roleLabel: linked ? 'Assistant Manager' : worker.role,
      suspended: worker.status === 'Suspended',
      worker,
      assistant: linked,
    });
  }

  for (const assistant of branchAssistants) {
    if (linkedAssistantIds.has(assistant.id)) continue;
    entries.push({
      key: `a-${assistant.id}`,
      fullName: assistant.fullName,
      roleLabel: 'Assistant Manager',
      suspended: false,
      worker: null,
      assistant,
    });
  }

  return entries.sort((a, b) => {
    if (a.suspended !== b.suspended) return a.suspended ? 1 : -1;
    return a.fullName.localeCompare(b.fullName);
  });
}

export interface LoginScreenCloudAuth {
  enabled: boolean;
  isAuthenticated: boolean;
  busy?: boolean;
  initialEmail?: string;
  onPasswordSignIn: (email: string, password: string) => Promise<void>;
  onGoogleSignIn: () => Promise<void>;
  onResendVerification?: (email: string) => Promise<void>;
  onSignOutCloud?: () => Promise<void>;
  onOpenLocalPreview?: () => void;
  /**
   * Device mode (manager is signed in to the cloud on this device, screen is locked for staff):
   * who the device belongs to, and how the manager gets back in.
   */
  deviceAccountName?: string;
  deviceAccountEmail?: string;
  managerPinConfigured?: boolean;
  onVerifyManagerPin?: (pin: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onUnlockManagerDevice?: () => void;
}

interface LoginScreenProps {
  stores: StoreWorkspace[];
  initialTab?: LoginRoleTab;
  cloudAuth?: LoginScreenCloudAuth;
  onUnlockWorker: (storeId: string, worker: Worker, branchId: string) => void;
  onUnlockManager: (
    storeId: string,
    branchId: string,
    assistantManager?: AssistantManager | null
  ) => void;
  onGoToSignup: (prefillGoogleEmail?: string) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  stores,
  initialTab = 'worker',
  cloudAuth,
  onUnlockWorker,
  onUnlockManager,
  onGoToSignup,
}) => {
  const isCloudLoginMode = Boolean(cloudAuth?.enabled && !cloudAuth.isAuthenticated);
  const isDeviceMode = Boolean(cloudAuth?.enabled && cloudAuth.isAuthenticated);
  const [roleTab, setRoleTab] = useState<LoginRoleTab>(() =>
    isCloudLoginMode ? 'manager' : initialTab
  );
  const [deviceUnlockMode, setDeviceUnlockMode] = useState<'pin' | 'password'>(
    () => (cloudAuth?.managerPinConfigured ? 'pin' : 'password')
  );
  const [showDevicePinPad, setShowDevicePinPad] = useState(false);

  // Manager login inputs
  const [mgrContact, setMgrContact] = useState(
    () => cloudAuth?.initialEmail?.trim() ?? ''
  );
  const [mgrShopName, setMgrShopName] = useState('');
  const [mgrPassword, setMgrPassword] = useState('');
  const [mgrError, setMgrError] = useState('');
  const [mgrNeedsEmailVerification, setMgrNeedsEmailVerification] = useState(false);
  const [mgrNotice, setMgrNotice] = useState('');
  const [cloudBusy, setCloudBusy] = useState(false);
  const [pendingManagerMatch, setPendingManagerMatch] = useState<{
    storeId: string;
    branch: Branch;
    fullName: string;
    roleLabel: string;
    assistantManagerId: string | null;
  } | null>(null);

  // Worker login: Shop Name + Location -> pick yourself from the branch staff -> PIN
  const [workerShopName, setWorkerShopName] = useState(() => loadTerminalShop().shop);
  const [workerLocation, setWorkerLocation] = useState(() => loadTerminalShop().location);
  const [workerError, setWorkerError] = useState('');
  const [selectedShop, setSelectedShop] = useState<{
    storeId: string;
    branchId: string;
  } | null>(null);
  const [selectedStaffKey, setSelectedStaffKey] = useState<string | null>(null);
  const pinFailuresRef = useRef<Record<string, { count: number; lockedUntil: number }>>({});

  const shopContext = useMemo(() => {
    if (!selectedShop) return null;
    const store = stores.find((s) => s.id === selectedShop.storeId);
    const branch = store?.branches.find((b) => b.id === selectedShop.branchId);
    if (!store || !branch) return null;
    return { store, branch, staff: buildBranchStaff(store, branch) };
  }, [selectedShop, stores]);

  const selectedStaff =
    shopContext?.staff.find((entry) => entry.key === selectedStaffKey) ?? null;

  // Google Sign-In modal state (Email -> Store choice if multiple -> mandatory 4-digit PIN)
  const [showGoogleModal, setShowGoogleModal] = useState(false);
  const [googleEmail, setGoogleEmail] = useState('');
  const [googleError, setGoogleError] = useState('');
  const [googleUnregisteredEmail, setGoogleUnregisteredEmail] = useState('');
  const [googleStoreChoices, setGoogleStoreChoices] = useState<
    {
      storeId: string;
      storeName: string;
      branch: Branch;
      fullName: string;
      roleLabel: string;
      assistantManagerId: string | null;
    }[]
  >([]);

  const registeredGoogleAccounts = useMemo(() => {
    const seen = new Set<string>();
    const list: { email: string; name: string }[] = [];
    for (const store of stores) {
      const contact = store.manager.contact.trim();
      const key = contact.toLowerCase();
      if (contact.includes('@') && !seen.has(key)) {
        seen.add(key);
        list.push({ email: contact, name: store.manager.fullName });
      }
      for (const am of store.assistantManagers ?? []) {
        const amContact = am.contact.trim();
        const amKey = amContact.toLowerCase();
        if (amContact.includes('@') && !seen.has(amKey)) {
          seen.add(amKey);
          list.push({ email: amContact, name: am.fullName });
        }
      }
    }
    return list;
  }, [stores]);

  useEffect(() => {
    setRoleTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const nextEmail = cloudAuth?.initialEmail?.trim();
    if (nextEmail && !mgrContact.trim()) {
      setMgrContact(nextEmail);
    }
  }, [cloudAuth?.initialEmail, mgrContact]);

  const openGoogleSignIn = async () => {
    if (isCloudLoginMode && cloudAuth) {
      if (cloudBusy || cloudAuth.busy) return;
      setMgrError('');
      setMgrNotice('');
      setMgrNeedsEmailVerification(false);
      setCloudBusy(true);
      try {
        await cloudAuth.onGoogleSignIn();
      } catch (error) {
        setMgrError(
          error instanceof Error
            ? error.message
            : 'Unable to start Google sign-in.'
        );
      } finally {
        setCloudBusy(false);
      }
      return;
    }

    setGoogleEmail('');
    setGoogleError('');
    setGoogleUnregisteredEmail('');
    setGoogleStoreChoices([]);
    setShowGoogleModal(true);
  };

  const resolveGoogleEmail = (emailValue: string) => {
    const normalized = emailValue.trim().toLowerCase();
    if (!normalized) {
      setGoogleUnregisteredEmail('');
      setGoogleError('Enter your Google email address.');
      return;
    }

    const matches: {
      storeId: string;
      storeName: string;
      branch: Branch;
      fullName: string;
      roleLabel: string;
      assistantManagerId: string | null;
    }[] = [];

    for (const store of stores) {
      if (store.manager.contact.trim().toLowerCase() === normalized) {
        const defaultBranch = store.branches[0];
        if (defaultBranch) {
          matches.push({
            storeId: store.id,
            storeName: store.storeConfig.storeName,
            branch: defaultBranch,
            fullName: store.manager.fullName,
            roleLabel: 'Manager',
            assistantManagerId: null,
          });
        }
      }

      for (const assistant of store.assistantManagers ?? []) {
        if (assistant.contact.trim().toLowerCase() === normalized) {
          const assignedBranch =
            store.branches.find((b) => b.id === assistant.branchId) ??
            store.branches[0];
          if (assignedBranch) {
            matches.push({
              storeId: store.id,
              storeName: store.storeConfig.storeName,
              branch: assignedBranch,
              fullName: assistant.fullName,
              roleLabel: 'Assistant Manager',
              assistantManagerId: assistant.id,
            });
          }
        }
      }
    }

    if (matches.length === 0) {
      setGoogleStoreChoices([]);
      setGoogleUnregisteredEmail(normalized);
      setGoogleError('No manager account found for that email.');
      return;
    }

    setGoogleUnregisteredEmail('');
    setGoogleError('');
    if (matches.length === 1) {
      const m = matches[0];
      setShowGoogleModal(false);
      setPendingManagerMatch({
        storeId: m.storeId,
        branch: m.branch,
        fullName: m.fullName,
        roleLabel: m.roleLabel,
        assistantManagerId: m.assistantManagerId,
      });
      return;
    }

    setGoogleStoreChoices(matches);
  };

  const handleManagerContinue = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isCloudLoginMode && cloudAuth) {
      if (cloudBusy || cloudAuth.busy) return;
      const cleanEmail = mgrContact.trim();
      if (!cleanEmail) {
        setMgrError('Enter your email address.');
        return;
      }
      if (!mgrPassword) {
        setMgrError('Enter your password.');
        return;
      }
      setMgrError('');
      setMgrNotice('');
      setMgrNeedsEmailVerification(false);
      setCloudBusy(true);
      try {
        await cloudAuth.onPasswordSignIn(cleanEmail, mgrPassword);
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unable to sign in.';
        setMgrError(message);
        if (message.toLowerCase().includes('verify your email')) {
          setMgrNeedsEmailVerification(true);
        }
      } finally {
        setCloudBusy(false);
      }
      return;
    }

    const contactInput = mgrContact.trim().toLowerCase();
    const shopInput = mgrShopName.trim().toLowerCase();

    if (!contactInput || !shopInput) {
      setMgrError('Enter your email or phone number and shop name.');
      return;
    }

    // 1. Check primary store managers (match email or phone)
    for (const store of stores) {
      const contactMatches =
        store.manager.contact.trim().toLowerCase() === contactInput ||
        (store.manager.phone?.trim().toLowerCase() === contactInput);
      if (contactMatches) {
        const matchedBranch =
          store.branches.find((b) => b.name.trim().toLowerCase() === shopInput) ??
          (store.storeConfig.storeName.trim().toLowerCase() === shopInput
            ? store.branches[0]
            : undefined);

        if (matchedBranch) {
          setMgrError('');
          setPendingManagerMatch({
            storeId: store.id,
            branch: matchedBranch,
            fullName: store.manager.fullName,
            roleLabel: 'Manager',
            assistantManagerId: null,
          });
          return;
        }
      }

      // 2. Check assistant managers assigned to this store
      const assistant = (store.assistantManagers ?? []).find(
        (am) => am.contact.trim().toLowerCase() === contactInput
      );
      if (assistant) {
        const assignedBranch =
          store.branches.find((b) => b.id === assistant.branchId) ?? store.branches[0];
        if (
          assignedBranch &&
          (assignedBranch.name.trim().toLowerCase() === shopInput ||
            store.storeConfig.storeName.trim().toLowerCase() === shopInput)
        ) {
          setMgrError('');
          setPendingManagerMatch({
            storeId: store.id,
            branch: assignedBranch,
            fullName: assistant.fullName,
            roleLabel: 'Assistant Manager',
            assistantManagerId: assistant.id,
          });
          return;
        }
      }
    }

    setMgrError('No manager account matches that email/number and shop name.');
  };

  const handleWorkerContinue = (e: React.FormEvent) => {
    e.preventDefault();
    if (isCloudLoginMode) {
      setWorkerError(
        'This device is not set up yet. A manager needs to sign in here first.'
      );
      return;
    }

    const shopInput = normalizeText(workerShopName);
    const locationInput = normalizeText(workerLocation);

    if (!shopInput || !locationInput) {
      setWorkerError('Enter the shop name and location.');
      return;
    }

    let match: { store: StoreWorkspace; branch: Branch } | null = null;
    for (const store of stores) {
      const branch = store.branches.find(
        (b) =>
          (normalizeText(b.name) === shopInput ||
            normalizeText(store.storeConfig.storeName) === shopInput) &&
          normalizeText(b.address) === locationInput
      );
      if (branch) {
        match = { store, branch };
        break;
      }
    }

    if (!match) {
      setWorkerError('No shop matches that name and location. Check the spelling with your manager.');
      return;
    }

    if (buildBranchStaff(match.store, match.branch).length === 0) {
      setWorkerError('No staff are registered at this shop yet. Ask your manager to add you.');
      return;
    }

    saveTerminalShop(match.branch.name, match.branch.address);
    setWorkerShopName(match.branch.name);
    setWorkerLocation(match.branch.address);
    setWorkerError('');
    setSelectedStaffKey(null);
    setSelectedShop({ storeId: match.store.id, branchId: match.branch.id });
  };

  const validateStaffPin = (enteredPin: string): { ok: boolean; error?: string } => {
    if (!shopContext || !selectedStaff) return { ok: false, error: 'Pick your name first.' };
    if (selectedStaff.suspended) {
      return { ok: false, error: 'Account suspended. Contact your manager.' };
    }

    const now = Date.now();
    const failures = pinFailuresRef.current[selectedStaff.key] ?? { count: 0, lockedUntil: 0 };
    if (failures.lockedUntil > now) {
      const seconds = Math.ceil((failures.lockedUntil - now) / 1000);
      return { ok: false, error: `Too many attempts. Try again in ${seconds}s.` };
    }

    const { store, branch } = shopContext;
    const pinMatches =
      (selectedStaff.worker && selectedStaff.worker.pin === enteredPin) ||
      (selectedStaff.assistant && selectedStaff.assistant.pin === enteredPin);

    if (!pinMatches) {
      const count = failures.count + 1;
      if (count >= MAX_PIN_ATTEMPTS) {
        pinFailuresRef.current[selectedStaff.key] = { count: 0, lockedUntil: now + PIN_COOLDOWN_MS };
        return { ok: false, error: 'Too many attempts. Try again in 60s.' };
      }
      pinFailuresRef.current[selectedStaff.key] = { count, lockedUntil: 0 };
      const left = MAX_PIN_ATTEMPTS - count;
      return {
        ok: false,
        error: `Incorrect PIN · ${left} attempt${left === 1 ? '' : 's'} left`,
      };
    }

    delete pinFailuresRef.current[selectedStaff.key];
    const signInAs: Worker = selectedStaff.worker ?? {
      id: selectedStaff.assistant!.workerId ?? selectedStaff.assistant!.id,
      fullName: selectedStaff.assistant!.fullName,
      branchId: branch.id,
      role: 'Assistant Manager',
      pin: selectedStaff.assistant!.pin,
      status: 'Active',
    };
    setSelectedStaffKey(null);
    setSelectedShop(null);
    onUnlockWorker(store.id, signInAs, branch.id);
    return { ok: true };
  };

  const handleDevicePasswordUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudAuth || cloudBusy || cloudAuth.busy) return;
    const email = cloudAuth.deviceAccountEmail?.trim() ?? '';
    if (!mgrPassword) {
      setMgrError('Enter your password.');
      return;
    }
    setMgrError('');
    setCloudBusy(true);
    try {
      await cloudAuth.onPasswordSignIn(email, mgrPassword);
      setMgrPassword('');
      cloudAuth.onUnlockManagerDevice?.();
    } catch (error) {
      setMgrError(error instanceof Error ? error.message : 'Unable to verify your password.');
    } finally {
      setCloudBusy(false);
    }
  };

  const inputClass =
    'w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors';
  const primaryButtonClass =
    'w-full rounded-full bg-[#0A84FF] hover:bg-[#0077ED] active:scale-[0.99] disabled:opacity-60 py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2 mt-1';

  return (
    <div className="min-h-dvh bg-black text-[#F5F5F7] flex flex-col items-center justify-center px-5 py-4 sm:py-8">
      <main className="w-full max-w-[380px] mx-auto space-y-4 sm:space-y-5">
        <div className="text-center mb-6 sm:mb-8">
          <div className="inline-flex items-center justify-center gap-2 text-sm sm:text-base font-display font-semibold tracking-tight text-white">
            <BrandMark className="h-4 w-4 sm:h-5 sm:w-5 text-white shrink-0" />
            <span>Point of Sale</span>
          </div>
        </div>

        <div className="text-center space-y-1.5">
          <h1 className="text-3xl sm:text-[34px] font-display font-bold tracking-[-0.03em] text-white">
            Welcome back
          </h1>
          <p className="text-xs sm:text-sm text-[#A1A1A6]">
            Sign in to pick up where you left off.
          </p>
        </div>

        {/* Worker | Manager Segmented Toggle */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[#1C1C1E]">
          <button
            type="button"
            onClick={() => {
              setRoleTab('worker');
              setMgrError('');
            }}
            className={`rounded-full py-1.5 sm:py-2 text-xs font-semibold transition-colors ${
              roleTab === 'worker'
                ? 'bg-[#2C2C2E] text-white'
                : 'text-[#8E8E93] hover:text-white'
            }`}
          >
            Worker
          </button>
          <button
            type="button"
            onClick={() => {
              setRoleTab('manager');
              setWorkerError('');
            }}
            className={`rounded-full py-1.5 sm:py-2 text-xs font-semibold transition-colors ${
              roleTab === 'manager'
                ? 'bg-[#2C2C2E] text-white'
                : 'text-[#8E8E93] hover:text-white'
            }`}
          >
            Manager
          </button>
        </div>

        {roleTab === 'manager' && isDeviceMode ? (
          <div className="space-y-3.5 sm:space-y-4">
            <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-3.5 flex items-center gap-3">
              <div
                data-preserve-white
                className="h-11 w-11 shrink-0 rounded-full bg-[#0A84FF] text-white flex items-center justify-center text-sm font-display font-semibold"
                aria-hidden="true"
              >
                {getInitials(cloudAuth?.deviceAccountName || cloudAuth?.deviceAccountEmail || 'M')}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {cloudAuth?.deviceAccountName || 'Manager'}
                </p>
                <p className="text-xs text-[#86868B] truncate">
                  {cloudAuth?.deviceAccountEmail}
                </p>
              </div>
              <Lock className="ml-auto h-4 w-4 shrink-0 text-[#86868B]" aria-hidden="true" />
            </div>

            {deviceUnlockMode === 'pin' && cloudAuth?.managerPinConfigured ? (
              <button
                type="button"
                onClick={() => {
                  setMgrError('');
                  setShowDevicePinPad(true);
                }}
                className={primaryButtonClass}
              >
                <span>Unlock with Manager PIN</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            ) : (
              <form onSubmit={handleDevicePasswordUnlock} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="login-device-password"
                    className="block text-xs font-semibold text-white mb-1.5"
                  >
                    Password
                  </label>
                  <input
                    id="login-device-password"
                    type="password"
                    autoComplete="current-password"
                    value={mgrPassword}
                    onChange={(e) => setMgrPassword(e.target.value)}
                    placeholder="Enter password"
                    className={inputClass}
                  />
                </div>
                {mgrError && (
                  <p className="text-xs font-medium text-[#FF453A]" role="alert">
                    {mgrError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={cloudBusy || Boolean(cloudAuth?.busy)}
                  className={primaryButtonClass}
                >
                  <span>Unlock</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </form>
            )}

            {cloudAuth?.managerPinConfigured && (
              <p className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    setMgrError('');
                    setDeviceUnlockMode((m) => (m === 'pin' ? 'password' : 'pin'));
                  }}
                  className="text-xs font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors"
                >
                  {deviceUnlockMode === 'pin' ? 'Use password instead' : 'Use Manager PIN instead'}
                </button>
              </p>
            )}
          </div>
        ) : roleTab === 'manager' ? (
          <form onSubmit={handleManagerContinue} className="space-y-3.5 sm:space-y-4">
            <div>
              <label
                htmlFor="login-mgr-contact"
                className="block text-xs font-semibold text-white mb-1.5"
              >
                {isCloudLoginMode ? 'Email Address' : 'Email or Phone Number'}
              </label>
              <input
                id="login-mgr-contact"
                type={isCloudLoginMode ? 'email' : 'text'}
                autoComplete={isCloudLoginMode ? 'email' : undefined}
                value={mgrContact}
                onChange={(e) => setMgrContact(e.target.value)}
                placeholder="sarah@store.com"
                className="w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors"
              />
            </div>

            {isCloudLoginMode ? (
              <div>
                <label
                  htmlFor="login-mgr-password"
                  className="block text-xs font-semibold text-white mb-1.5"
                >
                  Password
                </label>
                <input
                  id="login-mgr-password"
                  type="password"
                  autoComplete="current-password"
                  value={mgrPassword}
                  onChange={(e) => setMgrPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors"
                />
              </div>
            ) : (
              <div>
                <label
                  htmlFor="login-mgr-shop"
                  className="block text-xs font-semibold text-white mb-1.5"
                >
                  Shop Name
                </label>
                <input
                  id="login-mgr-shop"
                  type="text"
                  value={mgrShopName}
                  onChange={(e) => setMgrShopName(e.target.value)}
                  placeholder="Downtown Supermarket"
                  className="w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors"
                />
              </div>
            )}

            {mgrError && (
              <div className="space-y-1.5" role="alert">
                <p className="text-xs font-medium text-[#FF453A]">{mgrError}</p>
                {mgrNeedsEmailVerification && cloudAuth?.onResendVerification && (
                  <button
                    type="button"
                    disabled={cloudBusy || cloudAuth.busy}
                    onClick={async () => {
                      if (!mgrContact.trim()) return;
                      setCloudBusy(true);
                      try {
                        await cloudAuth.onResendVerification?.(mgrContact.trim());
                        setMgrNotice(`Verification email sent to ${mgrContact.trim()}.`);
                        setMgrError('');
                        setMgrNeedsEmailVerification(false);
                      } catch (error) {
                        setMgrError(
                          error instanceof Error
                            ? error.message
                            : 'Unable to resend verification email.'
                        );
                      } finally {
                        setCloudBusy(false);
                      }
                    }}
                    className="text-xs font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors disabled:opacity-60"
                  >
                    Resend verification email
                  </button>
                )}
              </div>
            )}

            {mgrNotice && (
              <p className="text-xs font-medium text-[#30D158]">{mgrNotice}</p>
            )}

            <button
              type="submit"
              disabled={isCloudLoginMode && (cloudBusy || Boolean(cloudAuth?.busy))}
              className="w-full rounded-full bg-[#0A84FF] hover:bg-[#0077ED] active:scale-[0.99] disabled:opacity-60 py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2 mt-1"
            >
              <span>Sign in</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        ) : shopContext ? (
          <section aria-labelledby="staff-picker-title" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setSelectedShop(null);
                  setSelectedStaffKey(null);
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors -ml-1 py-1"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                Change shop
              </button>
              <span className="inline-flex items-center gap-1 min-w-0 text-[11px] text-[#86868B]">
                <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{shopContext.branch.address}</span>
              </span>
            </div>

            <div>
              <h2
                id="staff-picker-title"
                className="text-base font-display font-semibold tracking-tight text-white"
              >
                Who's working?
              </h2>
              <p className="text-xs text-[#86868B] mt-0.5 truncate">
                {shopContext.branch.name} · tap your name
              </p>
            </div>

            <ul className="grid grid-cols-2 gap-2.5 max-h-[52dvh] overflow-y-auto pr-0.5 -mr-0.5">
              {shopContext.staff.map((entry) => (
                <li key={entry.key}>
                  <button
                    type="button"
                    data-testid="staff-option"
                    disabled={entry.suspended}
                    onClick={() => setSelectedStaffKey(entry.key)}
                    className="w-full h-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] hover:border-[#0A84FF]/60 active:scale-[0.98] disabled:opacity-45 disabled:hover:border-white/[0.06] disabled:active:scale-100 px-3 py-3.5 flex flex-col items-center text-center gap-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-11 w-11 rounded-full flex items-center justify-center text-sm font-display font-semibold ${
                        entry.roleLabel === 'Assistant Manager'
                          ? 'bg-[#0A84FF]/15 text-[#0A84FF]'
                          : 'bg-[#2C2C2E] text-white'
                      }`}
                    >
                      {getInitials(entry.fullName)}
                    </span>
                    <span className="w-full min-w-0">
                      <span className="block text-sm font-semibold text-white truncate">
                        {entry.fullName}
                      </span>
                      <span className="block text-[11px] text-[#86868B] truncate">
                        {entry.suspended ? 'Suspended' : entry.roleLabel}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <form onSubmit={handleWorkerContinue} className="space-y-3.5 sm:space-y-4">
            <div>
              <label
                htmlFor="login-worker-shop"
                className="block text-xs font-semibold text-white mb-1.5"
              >
                Shop Name
              </label>
              <input
                id="login-worker-shop"
                type="text"
                value={workerShopName}
                onChange={(e) => setWorkerShopName(e.target.value)}
                placeholder="Downtown Supermarket"
                className="w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="login-worker-location"
                className="block text-xs font-semibold text-white mb-1.5"
              >
                Location
              </label>
              <input
                id="login-worker-location"
                type="text"
                value={workerLocation}
                onChange={(e) => setWorkerLocation(e.target.value)}
                placeholder="Plot 14 Kampala Road"
                className="w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors"
              />
            </div>

            {workerError && (
              <p className="text-xs font-medium text-[#FF453A]">{workerError}</p>
            )}

            <button
              type="submit"
              className="w-full rounded-full bg-[#0A84FF] hover:bg-[#0077ED] active:scale-[0.99] py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2 mt-1"
            >
              <span>Sign in</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        )}

        {roleTab === 'manager' && !isDeviceMode && (
          <>
            {/* Divider + Google Sign-In Option */}
            <div className="space-y-3.5">
              <div className="flex items-center gap-3">
                <div className="flex-1 h-px bg-white/[0.1]" />
                <span className="text-xs text-[#8E8E93]">or</span>
                <div className="flex-1 h-px bg-white/[0.1]" />
              </div>

              <button
                type="button"
                disabled={isCloudLoginMode && (cloudBusy || Boolean(cloudAuth?.busy))}
                onClick={() => void openGoogleSignIn()}
                className="w-full rounded-full bg-[#1C1C1E] hover:bg-[#252528] disabled:opacity-60 border border-white/[0.06] py-3 px-5 text-sm font-semibold text-white transition-colors flex items-center justify-center gap-2.5"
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
                <span>Sign in with Google</span>
              </button>
            </div>

            <p className="text-center text-xs sm:text-sm text-[#A1A1A6] pt-1">
              New here?{' '}
              <button
                type="button"
                onClick={() => onGoToSignup()}
                className="font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors"
              >
                Register your store
              </button>
            </p>
          </>
        )}

        {isDeviceMode && roleTab === 'manager' && cloudAuth?.onSignOutCloud && (
          <div className="text-center pt-1">
            <button
              type="button"
              onClick={() => void cloudAuth.onSignOutCloud?.()}
              className="text-[11px] font-medium text-[#8E8E93] hover:text-white transition-colors"
            >
              Sign out of this device
            </button>
          </div>
        )}

        {cloudAuth?.enabled && !cloudAuth.isAuthenticated && cloudAuth.onOpenLocalPreview && (
          <div className="text-center pt-0.5">
            <button
              type="button"
              onClick={cloudAuth.onOpenLocalPreview}
              className="text-[11px] font-medium text-[#8E8E93] hover:text-white transition-colors"
            >
              Open local demo workspace
            </button>
          </div>
        )}
      </main>

      {/* Google Sign-In Email & Store Step (always leads to mandatory 4-digit PIN) */}
      {showGoogleModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="google-signin-title"
        >
          <div className="w-full max-w-[380px] rounded-2xl bg-[#141416] border border-white/[0.1] p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="google-signin-title"
                  className="text-base font-display font-semibold text-white"
                >
                  Continue with Google
                </h2>
                <p className="text-xs text-[#9CA3AF] mt-0.5">
                  Choose or enter your email, then verify your 4-digit manager PIN.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGoogleModal(false)}
                aria-label="Close Google sign-in"
                className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {googleStoreChoices.length > 0 ? (
              <div className="space-y-2.5">
                <p className="text-xs font-medium text-[#9CA3AF]">
                  Multiple stores match <span className="text-white">{googleEmail}</span>:
                </p>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {googleStoreChoices.map((choice) => (
                    <button
                      key={`${choice.storeId}-${choice.branch.id}`}
                      type="button"
                      onClick={() => {
                        setShowGoogleModal(false);
                        setPendingManagerMatch({
                          storeId: choice.storeId,
                          branch: choice.branch,
                          fullName: choice.fullName,
                          roleLabel: choice.roleLabel,
                          assistantManagerId: choice.assistantManagerId,
                        });
                      }}
                      className="w-full text-left rounded-xl bg-[#1E1E1E] hover:bg-[#252528] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {choice.storeName}
                        </p>
                        <p className="text-[11px] text-[#9CA3AF] truncate">
                          {choice.roleLabel} · {choice.branch.address}
                        </p>
                      </div>
                      <ArrowRight className="w-4 h-4 text-[#0A84FF] shrink-0" />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setGoogleStoreChoices([])}
                  className="text-xs font-medium text-[#0A84FF] hover:text-[#409CFF]"
                >
                  Use another email
                </button>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  resolveGoogleEmail(googleEmail);
                }}
                className="space-y-3.5"
              >
                {registeredGoogleAccounts.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-[#9CA3AF]">
                      Saved Google accounts
                    </p>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {registeredGoogleAccounts.map((acc) => (
                        <button
                          key={acc.email}
                          type="button"
                          onClick={() => {
                            setGoogleEmail(acc.email);
                            resolveGoogleEmail(acc.email);
                          }}
                          className="w-full text-left rounded-xl bg-[#1E1E1E] hover:bg-[#252528] border border-white/[0.06] px-3 py-2 flex items-center gap-2.5 transition-colors"
                        >
                          <div className="h-7 w-7 rounded-full bg-[#0A84FF]/20 text-[#0A84FF] flex items-center justify-center shrink-0">
                            <Mail className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-white truncate">
                              {acc.name}
                            </p>
                            <p className="text-[11px] text-[#9CA3AF] truncate">
                              {acc.email}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="google-email-input"
                    className="block text-xs font-semibold text-white mb-1.5"
                  >
                    Email address
                  </label>
                  <input
                    id="google-email-input"
                    type="email"
                    value={googleEmail}
                    onChange={(e) => {
                      setGoogleEmail(e.target.value);
                      setGoogleError('');
                      setGoogleUnregisteredEmail('');
                    }}
                    placeholder="you@gmail.com"
                    className="w-full rounded-xl bg-[#1E1E1E] border border-white/[0.08] px-3.5 py-2.5 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
                  />
                </div>

                {googleError && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[#FF453A]">{googleError}</p>
                    {googleUnregisteredEmail && (
                      <button
                        type="button"
                        onClick={() => {
                          const targetEmail = googleUnregisteredEmail;
                          setShowGoogleModal(false);
                          onGoToSignup(targetEmail);
                        }}
                        className="w-full rounded-xl bg-[#1E1E1E] hover:bg-[#252528] border border-[#0A84FF]/40 py-2 px-3 text-xs font-semibold text-[#5EB1FF] transition-colors text-center"
                      >
                        Sign up with this Google email ({googleUnregisteredEmail}) →
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full rounded-xl bg-[#0A84FF] hover:bg-[#0077ED] py-2.5 px-4 text-sm font-semibold text-white transition-colors"
                >
                  Continue to PIN
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Manager / Assistant Manager 4-Digit PIN Modal */}
      <PinModal
        isOpen={pendingManagerMatch !== null}
        title={pendingManagerMatch?.fullName ?? ''}
        avatarText={pendingManagerMatch ? getInitials(pendingManagerMatch.fullName) : undefined}
        subtitle={
          pendingManagerMatch
            ? `${pendingManagerMatch.roleLabel} · ${pendingManagerMatch.branch.name}`
            : ''
        }
        onValidatePin={(enteredPin) => {
          if (!pendingManagerMatch) return { ok: false, error: 'Account not selected.' };
          const targetStore = stores.find((s) => s.id === pendingManagerMatch.storeId);
          if (!targetStore) return { ok: false, error: 'Store not found.' };

          if (pendingManagerMatch.assistantManagerId) {
            const matchedAsst = (targetStore.assistantManagers ?? []).find(
              (am) => am.id === pendingManagerMatch.assistantManagerId
            );
            if (!matchedAsst || matchedAsst.pin !== enteredPin) {
              return { ok: false, error: 'Incorrect PIN' };
            }
            const branchId = pendingManagerMatch.branch.id;
            setPendingManagerMatch(null);
            onUnlockManager(targetStore.id, branchId, matchedAsst);
            return { ok: true };
          }

          if (targetStore.manager.pin !== enteredPin) {
            return { ok: false, error: 'Incorrect PIN' };
          }
          const branchId = pendingManagerMatch.branch.id;
          setPendingManagerMatch(null);
          onUnlockManager(targetStore.id, branchId, null);
          return { ok: true };
        }}
        onClose={() => setPendingManagerMatch(null)}
      />

      {/* Worker PIN: the person was picked from the branch staff list */}
      <PinModal
        isOpen={selectedStaff !== null}
        title={selectedStaff?.fullName ?? ''}
        subtitle={
          selectedStaff && shopContext
            ? `${selectedStaff.roleLabel} · ${shopContext.branch.name}`
            : ''
        }
        avatarText={selectedStaff ? getInitials(selectedStaff.fullName) : undefined}
        onValidatePin={validateStaffPin}
        onClose={() => setSelectedStaffKey(null)}
      />

      {/* Manager unlock on a device that is locked for staff (verified by the server) */}
      <PinModal
        isOpen={showDevicePinPad}
        title={cloudAuth?.deviceAccountName || 'Manager'}
        subtitle="Manager · Unlock this device"
        avatarText={getInitials(
          cloudAuth?.deviceAccountName || cloudAuth?.deviceAccountEmail || 'M'
        )}
        onValidatePin={async (enteredPin) => {
          if (!cloudAuth?.onVerifyManagerPin) {
            return { ok: false, error: 'PIN check is unavailable. Use your password.' };
          }
          const result = await cloudAuth.onVerifyManagerPin(enteredPin);
          if (!result.ok) return { ok: false, error: result.error };
          setShowDevicePinPad(false);
          cloudAuth.onUnlockManagerDevice?.();
          return { ok: true };
        }}
        onClose={() => setShowDevicePinPad(false)}
      />
    </div>
  );
};
