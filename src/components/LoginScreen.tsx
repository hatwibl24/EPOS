import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, Lock, MapPin } from 'lucide-react';
import { AssistantManager, Branch, StoreWorkspace, Worker } from '../types/pos';
import { areSameStaffMember } from '../utils/posStoreHelpers';
import { PinModal } from './PinModal';
import {
  lookupTerminal,
  signInWorker,
  TerminalApiError,
  type StoredWorkerSession,
  type TerminalBranch,
} from '../lib/terminalApi';
import { BrandMark } from './BrandMark';
import { ForgotPasswordPanel } from './AccountSecurityScreens';
import { AvatarIcon } from './Avatars';
import { useAuthScreenScale } from '../lib/useAuthScreenScale';

type LoginRoleTab = 'worker' | 'manager';

/** One person a worker can pick from the "Who's working?" list. */
interface BranchStaffEntry {
  key: string;
  fullName: string;
  roleLabel: string;
  suspended: boolean;
  worker: Worker | null;
  assistant: AssistantManager | null;
  /** Live site: database id of the staff member. */
  workerId?: string;
  avatarKey?: string | null;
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
  deviceAccountAvatarKey?: string | null;
  managerPinConfigured?: boolean;
  /** How the device's manager signs in; Google managers have no password, so they unlock with their PIN. */
  deviceAuthProvider?: 'email' | 'google';
  onVerifyManagerPin?: (pin: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onUnlockManagerDevice?: () => void;
  /**
   * Live site: workers sign in through the server (works on any device). Called
   * once the PIN is accepted and a worker session exists.
   */
  onWorkerSignedIn?: (stored: StoredWorkerSession) => void;
  /** "Forgot password?": email a reset code, then reset with code + new password. */
  onRequestPasswordReset?: (email: string) => Promise<void>;
  onResetPasswordWithCode?: (email: string, code: string, newPassword: string) => Promise<void>;
  /** "Sign in with Google" found no EPOS account for this Google email. */
  noAccountEmail?: string | null;
  onRegisterWithGoogle?: () => Promise<void>;
  onDismissNoAccount?: () => void;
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
  useAuthScreenScale();
  const isCloudLoginMode = Boolean(cloudAuth?.enabled && !cloudAuth.isAuthenticated);
  const isDeviceMode = Boolean(cloudAuth?.enabled && cloudAuth.isAuthenticated);
  const [roleTab, setRoleTab] = useState<LoginRoleTab>(() =>
    isCloudLoginMode ? 'manager' : initialTab
  );
  useEffect(() => {
    if (cloudAuth?.noAccountEmail) setRoleTab('manager');
  }, [cloudAuth?.noAccountEmail]);
  const [deviceUnlockMode, setDeviceUnlockMode] = useState<'pin' | 'password'>(
    () => (cloudAuth?.managerPinConfigured ? 'pin' : 'password')
  );
  const [showDevicePinPad, setShowDevicePinPad] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);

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

  // Live site: shop found on the server
  const serverWorkerMode = Boolean(cloudAuth?.enabled && cloudAuth.onWorkerSignedIn);
  const [serverShop, setServerShop] = useState<{
    branch: TerminalBranch;
    staff: BranchStaffEntry[];
  } | null>(null);
  const [needsManagerName, setNeedsManagerName] = useState(false);
  const [workerManagerName, setWorkerManagerName] = useState('');
  const [workerBusy, setWorkerBusy] = useState(false);

  const picker = serverShop
    ? { branchName: serverShop.branch.branchName, location: serverShop.branch.location, staff: serverShop.staff }
    : shopContext
      ? { branchName: shopContext.branch.name, location: shopContext.branch.address, staff: shopContext.staff }
      : null;

  const selectedStaff =
    picker?.staff.find((entry) => entry.key === selectedStaffKey) ?? null;

  useEffect(() => {
    setRoleTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const nextEmail = cloudAuth?.initialEmail?.trim();
    if (nextEmail && !mgrContact.trim()) {
      setMgrContact(nextEmail);
    }
  }, [cloudAuth?.initialEmail, mgrContact]);

  // Real Google sign-in for managers (Supabase OAuth). Only offered when the cloud is connected.
  const openGoogleSignIn = async () => {
    if (!isCloudLoginMode || !cloudAuth) return;
    if (cloudBusy || cloudAuth.busy) return;
    setMgrError('');
    setMgrNotice('');
    setMgrNeedsEmailVerification(false);
    setCloudBusy(true);
    try {
      await cloudAuth.onGoogleSignIn();
    } catch (error) {
      setMgrError(error instanceof Error ? error.message : 'Unable to start Google sign-in.');
    } finally {
      setCloudBusy(false);
    }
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

  const handleServerWorkerContinue = async () => {
    const shop = workerShopName.trim();
    const location = workerLocation.trim();
    if (!shop || !location) {
      setWorkerError('Enter the shop name and location.');
      return;
    }
    if (needsManagerName && !workerManagerName.trim()) {
      setWorkerError("Enter your manager's full name.");
      return;
    }
    setWorkerError('');
    setWorkerBusy(true);
    try {
      const result = await lookupTerminal({
        shopName: shop,
        location,
        ...(needsManagerName ? { managerName: workerManagerName } : {}),
      });
      if (result.status === 'found') {
        const staff: BranchStaffEntry[] = result.staff.map((s) => ({
          key: `s-${s.workerId}`,
          fullName: s.fullName,
          roleLabel: s.role === 'assistant_manager' ? 'Assistant Manager' : 'Cashier',
          suspended: s.status === 'suspended',
          worker: null,
          assistant: null,
          workerId: s.workerId,
          avatarKey: s.avatarKey ?? null,
        }));
        if (staff.length === 0) {
          setWorkerError('No staff are registered at this shop yet. Ask your manager to add you.');
          return;
        }
        saveTerminalShop(result.branch.branchName, result.branch.location);
        setWorkerShopName(result.branch.branchName);
        setWorkerLocation(result.branch.location);
        setSelectedStaffKey(null);
        setServerShop({ branch: result.branch, staff });
        return;
      }
      if (result.status === 'needs_manager_name') {
        setNeedsManagerName(true);
        setWorkerError("More than one shop has this name and location. Enter your manager's full name too.");
        return;
      }
      if (result.status === 'ambiguous') {
        setWorkerError('Still more than one shop matches. Ask your manager for the exact shop details.');
        return;
      }
      setWorkerError(
        needsManagerName
          ? 'No shop matches that name, location and manager. Check the spelling with your manager.'
          : "This store doesn't exist. Check the shop name and location with your manager."
      );
    } catch (err) {
      setWorkerError(err instanceof Error ? err.message : 'Could not reach the server. Try again.');
    } finally {
      setWorkerBusy(false);
    }
  };

  const validateServerStaffPin = async (enteredPin: string): Promise<{ ok: boolean; error?: string }> => {
    if (!serverShop || !selectedStaff?.workerId) return { ok: false, error: 'Pick your name first.' };
    if (selectedStaff.suspended) return { ok: false, error: 'Account suspended. Contact your manager.' };
    try {
      const stored = await signInWorker({
        branchId: serverShop.branch.branchId,
        workerId: selectedStaff.workerId,
        pin: enteredPin,
      });
      setSelectedStaffKey(null);
      setServerShop(null);
      cloudAuth?.onWorkerSignedIn?.(stored);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof TerminalApiError || err instanceof Error ? err.message : 'Could not sign in.',
      };
    }
  };

  const handleWorkerContinue = (e: React.FormEvent) => {
    e.preventDefault();
    if (serverWorkerMode) {
      void handleServerWorkerContinue();
      return;
    }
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
              <AvatarIcon
                avatarKey={cloudAuth?.deviceAccountAvatarKey}
                name={cloudAuth?.deviceAccountName || cloudAuth?.deviceAccountEmail || 'M'}
                size={44}
              />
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

            {cloudAuth?.deviceAuthProvider === 'google' && !cloudAuth.managerPinConfigured ? (
              <p className="text-xs text-[#A1A1A6] text-center leading-relaxed" role="note">
                No Manager PIN is set for this account yet. Sign out of this device below, sign in
                with Google again, and set your PIN in Settings.
              </p>
            ) : (deviceUnlockMode === 'pin' || cloudAuth?.deviceAuthProvider === 'google') &&
              cloudAuth?.managerPinConfigured ? (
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

            {cloudAuth?.managerPinConfigured && cloudAuth.deviceAuthProvider !== 'google' && (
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
        ) : roleTab === 'manager' &&
          showForgotPassword &&
          cloudAuth?.onRequestPasswordReset &&
          cloudAuth.onResetPasswordWithCode ? (
          <ForgotPasswordPanel
            initialEmail={mgrContact}
            onSendCode={cloudAuth.onRequestPasswordReset}
            onReset={cloudAuth.onResetPasswordWithCode}
            onBack={() => setShowForgotPassword(false)}
          />
        ) : roleTab === 'manager' && isCloudLoginMode && cloudAuth?.noAccountEmail ? (
          <div className="space-y-3.5" role="alert">
            <div className="rounded-2xl bg-[#1C1C1E] border border-[#FF9F0A]/40 px-4 py-3.5 space-y-1">
              <p className="text-sm font-semibold text-white">No EPOS account found</p>
              <p className="text-xs text-[#A1A1A6]">
                There is no store registered with{' '}
                <span className="text-white break-all">{cloudAuth.noAccountEmail}</span>. Register your
                store to create one, or sign in with the account you registered with.
              </p>
            </div>
            {cloudAuth.onRegisterWithGoogle && (
              <button
                type="button"
                disabled={cloudBusy}
                onClick={async () => {
                  setCloudBusy(true);
                  try {
                    await cloudAuth.onRegisterWithGoogle?.();
                  } catch (error) {
                    setMgrError(error instanceof Error ? error.message : 'Unable to start Google sign-up.');
                  } finally {
                    setCloudBusy(false);
                  }
                }}
                className="w-full rounded-full bg-[#0A84FF] hover:bg-[#0077ED] disabled:opacity-60 py-3 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2"
              >
                Register your store with Google
              </button>
            )}
            <button
              type="button"
              onClick={() => cloudAuth.onDismissNoAccount?.()}
              className="w-full rounded-full bg-[#1C1C1E] hover:bg-[#252528] border border-white/[0.06] py-3 px-5 text-sm font-semibold text-white transition-colors"
            >
              Use a different account
            </button>
            {mgrError && <p className="text-xs font-medium text-[#FF453A]">{mgrError}</p>}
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
                {cloudAuth?.onRequestPasswordReset && (
                  <div className="text-right mt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMgrError('');
                        setShowForgotPassword(true);
                      }}
                      className="text-xs font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors"
                    >
                      Forgot password?
                    </button>
                  </div>
                )}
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
        ) : picker ? (
          <section aria-labelledby="staff-picker-title" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setSelectedShop(null);
                  setServerShop(null);
                  setSelectedStaffKey(null);
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors -ml-1 py-1"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                Change shop
              </button>
              <span className="inline-flex items-center gap-1 min-w-0 text-[11px] text-[#86868B]">
                <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{picker.location}</span>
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
                {picker.branchName} · tap your name
              </p>
            </div>

            <ul className="grid grid-cols-2 gap-2.5 max-h-[52dvh] overflow-y-auto pr-0.5 -mr-0.5">
              {picker.staff.map((entry) => (
                <li key={entry.key}>
                  <button
                    type="button"
                    data-testid="staff-option"
                    disabled={entry.suspended}
                    onClick={() => setSelectedStaffKey(entry.key)}
                    className="w-full h-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] hover:border-[#0A84FF]/60 active:scale-[0.98] disabled:opacity-45 disabled:hover:border-white/[0.06] disabled:active:scale-100 px-3 py-3.5 flex flex-col items-center text-center gap-2 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
                  >
                    {entry.avatarKey ? (
                      <AvatarIcon avatarKey={entry.avatarKey} name={entry.fullName} size={44} />
                    ) : (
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
                    )}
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

            {needsManagerName && (
              <div>
                <label
                  htmlFor="login-worker-manager"
                  className="block text-xs font-semibold text-white mb-1.5"
                >
                  Manager's Full Name
                </label>
                <input
                  id="login-worker-manager"
                  type="text"
                  value={workerManagerName}
                  onChange={(e) => setWorkerManagerName(e.target.value)}
                  placeholder="Sarah Nakato"
                  className={inputClass}
                />
              </div>
            )}

            {workerError && (
              <p className="text-xs font-medium text-[#FF453A]" role="alert">{workerError}</p>
            )}

            <button
              type="submit"
              disabled={workerBusy}
              className="w-full rounded-full bg-[#0A84FF] hover:bg-[#0077ED] active:scale-[0.99] disabled:opacity-60 py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2 mt-1"
            >
              <span>{workerBusy ? 'Finding your shop…' : 'Sign in'}</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </form>
        )}

        {roleTab === 'manager' && !isDeviceMode && !showForgotPassword && !cloudAuth?.noAccountEmail && (
          <>
            {/* Divider + real Google Sign-In (cloud only, managers) */}
            {isCloudLoginMode && (
            <div className="space-y-3.5">
              <div className="flex items-center gap-3">
                <div className="flex-1 h-px bg-white/[0.1]" />
                <span className="text-xs text-[#8E8E93]">or</span>
                <div className="flex-1 h-px bg-white/[0.1]" />
              </div>

              <button
                type="button"
                disabled={cloudBusy || Boolean(cloudAuth?.busy)}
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
            )}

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
          selectedStaff && picker
            ? `${selectedStaff.roleLabel} · ${picker.branchName}`
            : ''
        }
        avatarText={selectedStaff ? getInitials(selectedStaff.fullName) : undefined}
        avatar={
          selectedStaff?.avatarKey ? (
            <AvatarIcon avatarKey={selectedStaff.avatarKey} name={selectedStaff.fullName} size={56} />
          ) : undefined
        }
        onValidatePin={serverWorkerMode ? validateServerStaffPin : validateStaffPin}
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
        avatar={
          cloudAuth?.deviceAccountAvatarKey ? (
            <AvatarIcon avatarKey={cloudAuth.deviceAccountAvatarKey} size={56} />
          ) : undefined
        }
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
