/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AssistantManagerDashboard } from './components/AssistantManagerDashboard';
import { BrandMark } from './components/BrandMark';
import { CashierRegister } from './components/CashierRegister';
import { LoginScreen, type LoginScreenCloudAuth } from './components/LoginScreen';
import { ManagerDashboard } from './components/ManagerDashboard';
import {
  ManagerSetupScreen,
  type ManagerSetupCloudAuth,
  type ManagerSetupCloudMeta,
  type ManagerSignupPayload,
} from './components/ManagerSetupScreen';
import {
  ChangeEmailDialog,
  ChangePasswordDialog,
  DeviceVerificationScreen,
  SetManagerPinScreen,
  SetNewPasswordScreen,
} from './components/AccountSecurityScreens';
import { PinModal } from './components/PinModal';
import { AvatarIcon, AvatarPicker, MANAGER_AVATARS } from './components/Avatars';
import { TriangleSplash } from './components/TriangleLoader';
import { getInitials } from './components/LoginScreen';
import { clearCloudSignupDraft } from './components/ManagerSetupScreen';
import { useAuth } from './contexts/AuthContext';
import { useLoading } from './contexts/LoadingContext';
import {
  createSeedActivityLog,
  createSeedApprovals,
  createSeedCreditEntries,
  createSeedCreditRepayments,
  createSeedCustomers,
  createSeedHandoverNotes,
  createSeedItemRequests,
  createSeedRestockRequests,
  createSeedShifts,
  createSeedStockCounts,
} from './data/seedData';
import {
  buildInitialStoreOpsFromSignup,
  describeCompletedRecoverySteps,
  extractStoreOpsOverlay,
  loadCloudOpsOverlay,
  mapExtraBranchesToCreatePayloads,
  mapSignupPayloadToCreateStorePayload,
  mapSignupPayloadToOnboardingPayload,
  mapWorkspaceDtoToStoreWorkspaces,
  saveCloudOpsOverlay,
  readLegacyStaff,
  stripLegacyStaffFromOverlay,
  writeLegacyStaffBackup,
  useStableDraftKey,
  type LegacyStaffSnapshot,
  type CloudOpsOverlay,
  type CloudOpsStoreOverlay,
} from './lib/cloudWorkspaceAdapter';
import {
  createManagerBranch,
  createManagerBusiness,
  createManagerStore,
  fetchManagerWorkspace,
  generateIdempotencyKey,
  ManagerApiError,
  setManagerPin,
  submitManagerOnboarding,
  updateManagerProfile,
  verifyManagerPin,
  bootstrapThisDevice,
  createStaffMember,
  requestDeviceCode,
  setStaffPin,
  syncManagerEmail,
  updateStaffMember,
  verifyDeviceCode,
  discardUnregisteredGoogleLogin,
  setManagerAvatar,
  type StaffMemberDto,
  type BranchDto,
  type CreateBranchPayload,
  type ManagerWorkspaceDto,
  type OnboardingRecoveryDto,
} from './lib/managerApi';
import {
  clearGoogleIntent,
  isManagerEmailVerified,
  readGoogleIntent,
  setGoogleIntent,
} from './lib/supabaseAuthService';
import { useStoreData } from './lib/useStoreData';
import { readOutbox, type OpAuth } from './lib/storeSync';
import {
  approveWithPin,
  clearWorkerSession,
  fetchWorkerAvatarOptions,
  setWorkerAvatar,
  fetchWorkerSession,
  loadWorkerSession,
  saveWorkerSession,
  signOutWorker,
  touchWorkerSession,
  unlockWorker,
  type StoredWorkerSession,
} from './lib/terminalApi';
import {
  AppFont,
  AppScreen,
  AppTheme,
  ApprovalRequest,
  AssistantManager,
  CartItem,
  CashDenominations,
  CreditRepayment,
  Customer,
  ExpenseRecord,
  HandoverNote,
  HeldCart,
  ItemRequest,
  PaymentMethod,
  Product,
  RefundLineItem,
  RestockRequest,
  SalePaymentSplit,
  SaleRecord,
  Shift,
  StockCount,
  StockCountLine,
  StoreWorkspace,
  Worker,
  WorkerRole,
} from './types/pos';
import {
  applySaleToStoreWorkspace,
  applyVoidOrRefundToStoreWorkspace,
  areSameStaffMember,
  buildNewStoreWorkspace,
  computeDenominationsTotal,
  computeShiftLiveSummary,
  createActivityEntry,
  createUniqueId,
  extractReceiptSequence,
  resolveLinkedWorker,
  sortSalesNewestFirst,
  validateUniqueBarcode,
} from './utils/posStoreHelpers';

const STORAGE_KEY = 'pos_multi_store_state_v3';
const PREFERENCES_KEY = 'pos_app_preferences_v1';

interface AppPreferences {
  theme: AppTheme;
  font: AppFont;
}

function loadPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(PREFERENCES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppPreferences>;
      const theme: AppTheme =
        parsed.theme === 'light' || parsed.theme === 'midnight' || parsed.theme === 'dark'
          ? parsed.theme
          : 'dark';
      const font: AppFont =
        parsed.font === 'inter' ||
        parsed.font === 'poppins' ||
        parsed.font === 'mono' ||
        parsed.font === 'dm-sans'
          ? parsed.font
          : 'dm-sans';
      return { theme, font };
    }
  } catch {
    // Ignore preference storage errors
  }
  return { theme: 'dark', font: 'dm-sans' };
}

interface PersistedState {
  authoritative?: false;
  stores: StoreWorkspace[];
  lastRegisteredStoreId: string | null;
}

function markMatchingItemRequestsStocked(
  requests: ItemRequest[],
  itemNames: string[],
  branchId?: string
): ItemRequest[] {
  const normalizedTargets = itemNames
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  if (normalizedTargets.length === 0 || requests.length === 0) return requests;
  const nowIso = new Date().toISOString();
  return requests.map((ir) => {
    if (ir.status === 'Stocked') return ir;
    if (branchId && ir.branchId && ir.branchId !== branchId) return ir;
    const reqName = ir.itemName.trim().toLowerCase();
    const matched = normalizedTargets.some(
      (t) => reqName === t || reqName.includes(t) || t.includes(reqName)
    );
    return matched ? { ...ir, status: 'Stocked', updatedAt: nowIso } : ir;
  });
}

function normalizeLoadedStore(store: StoreWorkspace): StoreWorkspace {
  const sortedSales = sortSalesNewestFirst(store.sales ?? []);
  const maxSeq = sortedSales.reduce(
    (max, sale) => Math.max(max, extractReceiptSequence(sale.receiptNumber)),
    0
  );
  const normalizedCounter = Math.max(
    1001,
    store.receiptCounter || 1001,
    maxSeq + 1
  );
  const isLegacyDemo = store.id === 'store-demo';
  return {
    ...store,
    workers: (store.workers ?? []).map((w) => ({
      ...w,
      role: (w.role as string) === 'Supervisor' ? 'Cashier' : w.role,
    })),
    sales: sortedSales,
    expenses: store.expenses ?? [],
    heldCarts: store.heldCarts ?? [],
    receiptCounter: normalizedCounter,
    shifts: store.shifts ?? (isLegacyDemo ? createSeedShifts() : []),
    approvals: store.approvals ?? (isLegacyDemo ? createSeedApprovals() : []),
    customers: store.customers ?? (isLegacyDemo ? createSeedCustomers() : []),
    creditEntries: store.creditEntries ?? (isLegacyDemo ? createSeedCreditEntries() : []),
    creditRepayments:
      store.creditRepayments ?? (isLegacyDemo ? createSeedCreditRepayments() : []),
    restockRequests:
      store.restockRequests ?? (isLegacyDemo ? createSeedRestockRequests() : []),
    itemRequests: store.itemRequests ?? (isLegacyDemo ? createSeedItemRequests() : []),
    stockCounts: store.stockCounts ?? (isLegacyDemo ? createSeedStockCounts() : []),
    handoverNotes: store.handoverNotes ?? (isLegacyDemo ? createSeedHandoverNotes() : []),
    activityLog: store.activityLog ?? (isLegacyDemo ? createSeedActivityLog() : []),
    offlineQueue: store.offlineQueue ?? [],
  };
}

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (Array.isArray(parsed.stores) && parsed.stores.length > 0) {
        const validStores = parsed.stores.filter(
          (item): item is StoreWorkspace =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof item.id === 'string' &&
            Boolean(item.storeConfig) &&
            typeof item.storeConfig.storeName === 'string' &&
            Boolean(item.manager) &&
            typeof item.manager.contact === 'string' &&
            Array.isArray(item.branches) &&
            item.branches.length > 0 &&
            // the old built-in demo store (Sarah / Downtown Supermarket) is gone for good
            item.id !== 'store-demo' &&
            item.manager.contact.trim().toLowerCase() !== 'sarah@store.com'
        );
        if (validStores.length > 0) {
          const normalizedStores = validStores.map(normalizeLoadedStore);
          return {
            stores: normalizedStores,
            lastRegisteredStoreId: parsed.lastRegisteredStoreId ?? normalizedStores[0].id,
          };
        }
      }
    }
  } catch {
    // Fall back to default state with demo store available
  }

  return {
    stores: [],
    lastRegisteredStoreId: null,
  };
}

function getMetadataFullName(metadata: unknown): string {
  if (!metadata || typeof metadata !== 'object') return '';
  const record = metadata as Record<string, unknown>;
  const raw =
    typeof record.full_name === 'string'
      ? record.full_name
      : typeof record.name === 'string'
        ? record.name
        : '';
  return raw.trim().slice(0, 120);
}

// -----------------------------------------------------------------------------
// Slice 2 helpers: reopen/idle PIN lock, staff move-up to the database
// -----------------------------------------------------------------------------

/** True when this page load is the return from Google sign-in (a fresh login). */
const LOADED_FROM_AUTH_CALLBACK =
  typeof window !== 'undefined' && /[?&#](code|access_token)=/.test(window.location.href);

const MANAGER_ACTIVE_KEY_PREFIX = 'pos_manager_last_active_v1:';
const DEFAULT_LOCK_MINUTES = 5;

function readManagerLastActive(userId: string): number {
  try {
    const raw = localStorage.getItem(MANAGER_ACTIVE_KEY_PREFIX + userId);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function writeManagerLastActive(userId: string, at = Date.now()): void {
  try {
    localStorage.setItem(MANAGER_ACTIVE_KEY_PREFIX + userId, String(at));
  } catch {
    // ignore
  }
}

/**
 * Staff created on a manager's browser before staff moved to the database are
 * created in the database (same names, roles and PINs), then removed from the
 * browser. Also used for staff entered during sign-up / add store.
 * Returns true when anything was created or changed.
 */
async function pushLegacyStaffToCloud(
  userId: string,
  snapshot: ManagerWorkspaceDto
): Promise<boolean> {
  if (!snapshot.staffByStore) return false;
  const legacy = readLegacyStaff(userId);
  const storeIds = Object.keys(legacy).filter((id) => snapshot.stores.some((s) => s.id === id));
  if (storeIds.length === 0) return false;
  writeLegacyStaffBackup(userId, legacy);

  let changed = false;
  const remaining: Record<string, LegacyStaffSnapshot> = { ...legacy };
  for (const storeId of storeIds) {
    const snap = legacy[storeId];
    const branches = snapshot.branches.filter((b) => b.storeId === storeId && b.status === 'active');
    const primaryBranchId = branches.find((b) => b.isPrimary)?.id ?? branches[0]?.id;
    const validBranch = (id: string | undefined) =>
      id && branches.some((b) => b.id === id) ? id : primaryBranchId;
    const existing: StaffMemberDto[] = snapshot.staffByStore[storeId] ?? [];
    const key = (branchId: string, name: string) => `${branchId}|${name.trim().toLowerCase()}`;
    const known = new Set(existing.map((s) => key(s.branchId, s.fullName)));
    let failed = false;

    const linkedAssistantIds = new Set<string>();
    for (const w of snap.workers) {
      const branchId = validBranch(w.branchId);
      if (!branchId || !/^\d{4}$/.test(w.pin)) continue;
      const linked = snap.assistantManagers.find(
        (a) =>
          a.workerId === w.id ||
          (a.fullName.trim().toLowerCase() === w.fullName.trim().toLowerCase() &&
            (!a.branchId || a.branchId === w.branchId))
      );
      if (linked) linkedAssistantIds.add(linked.id);
      if (known.has(key(branchId, w.fullName))) continue;
      try {
        const created = await createStaffMember({
          branchId,
          fullName: w.fullName.trim(),
          role: linked || w.role === 'Assistant Manager' ? 'assistant_manager' : 'cashier',
          ...(linked?.contact ? { contact: linked.contact } : {}),
          pin: w.pin,
        });
        known.add(key(branchId, w.fullName));
        changed = true;
        if (w.status === 'Suspended') {
          await updateStaffMember({ workerId: created.id, status: 'suspended' });
        }
      } catch (err) {
        if (!(err instanceof ManagerApiError && err.status === 409)) failed = true;
      }
    }
    for (const a of snap.assistantManagers) {
      if (linkedAssistantIds.has(a.id)) continue;
      const branchId = validBranch(a.branchId);
      if (!branchId || !/^\d{4}$/.test(a.pin)) continue;
      if (known.has(key(branchId, a.fullName))) {
        // Already in the database (e.g. a cashier promoted to assistant manager)
        const match =
          existing.find((e) => a.workerId && e.id === a.workerId) ??
          existing.find((e) => key(e.branchId, e.fullName) === key(branchId, a.fullName));
        if (match && match.role !== 'assistant_manager') {
          try {
            await updateStaffMember({
              workerId: match.id,
              role: 'assistant_manager',
              ...(a.contact ? { contact: a.contact } : {}),
            });
            changed = true;
          } catch {
            failed = true;
          }
        }
        continue;
      }
      try {
        await createStaffMember({
          branchId,
          fullName: a.fullName.trim(),
          role: 'assistant_manager',
          ...(a.contact ? { contact: a.contact } : {}),
          pin: a.pin,
        });
        known.add(key(branchId, a.fullName));
        changed = true;
      } catch (err) {
        if (!(err instanceof ManagerApiError && err.status === 409)) failed = true;
      }
    }
    if (!failed) {
      delete remaining[storeId];
      stripLegacyStaffFromOverlay(userId, [storeId]);
    }
  }
  writeLegacyStaffBackup(userId, remaining);
  return changed;
}

/** Hands staff typed during sign-up / add-store to the move-up routine. */
function queueStaffForCloud(userId: string, storeId: string, staff: LegacyStaffSnapshot): void {
  if (staff.workers.length === 0 && staff.assistantManagers.length === 0) return;
  const pending = readLegacyStaff(userId);
  const prev = pending[storeId] ?? { workers: [], assistantManagers: [] };
  pending[storeId] = {
    workers: [...prev.workers, ...staff.workers],
    assistantManagers: [...prev.assistantManagers, ...staff.assistantManagers],
  };
  writeLegacyStaffBackup(userId, pending);
}

const DEVICE_LOCK_KEY_PREFIX = 'pos_device_locked_v1:';

/** Whether this device was handed to staff (locked) by the signed-in manager. Survives reloads. */
function isDeviceLockedForStaff(userId: string): boolean {
  try {
    return localStorage.getItem(DEVICE_LOCK_KEY_PREFIX + userId) === '1';
  } catch {
    return false;
  }
}

function setDeviceLockedForStaff(userId: string, locked: boolean) {
  try {
    if (locked) localStorage.setItem(DEVICE_LOCK_KEY_PREFIX + userId, '1');
    else localStorage.removeItem(DEVICE_LOCK_KEY_PREFIX + userId);
  } catch {
    // Storage unavailable: lock still applies for this session.
  }
}

export default function App() {
  const auth = useAuth();
  const [preferences, setPreferences] = useState<AppPreferences>(() => loadPreferences());

  // With Supabase connected (the live site) the app is always the real cloud workspace.
  // The browser-only demo workspace exists only when Supabase is not configured (local dev / tests).
  const isCloudAuthoritativeView = auth.isConfigured;

  useEffect(() => {
    document.documentElement.dataset.workspaceAuthority = isCloudAuthoritativeView
      ? 'cloud-authoritative'
      : 'local-non-authoritative';
  }, [isCloudAuthoritativeView]);

  useEffect(() => {
    try {
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
    } catch {
      // Ignore storage quota errors
    }

    const root = document.documentElement;
    root.dataset.theme = preferences.theme;
    root.dataset.font = preferences.font;
    root.classList.toggle('dark', preferences.theme !== 'light');

    const fontStacks: Record<AppFont, { sans: string; display: string }> = {
      'dm-sans': {
        sans: "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
        display: "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif",
      },
      inter: {
        sans: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
        display: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      },
      poppins: {
        sans: "'Poppins', -apple-system, BlinkMacSystemFont, sans-serif",
        display: "'Poppins', -apple-system, BlinkMacSystemFont, sans-serif",
      },
      mono: {
        sans: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
        display: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
      },
    };
    const activeFonts = fontStacks[preferences.font];
    root.style.setProperty('--font-sans', activeFonts.sans);
    root.style.setProperty('--font-display', activeFonts.display);
  }, [preferences]);

  if (isCloudAuthoritativeView) {
    return (
      <CloudPosApp preferences={preferences} onChangePreferences={setPreferences} />
    );
  }

  return (
    <LocalPosApp
      preferences={preferences}
      onChangePreferences={setPreferences}
      showCloudReturnBar={false}
      onReturnToCloud={() => {}}
    />
  );
}

interface PosWorkspaceShellProps {
  stores: StoreWorkspace[];
  updateStores: (updater: (prev: StoreWorkspace[]) => StoreWorkspace[]) => void;
  preferences: AppPreferences;
  onChangePreferences: React.Dispatch<React.SetStateAction<AppPreferences>>;
  screen: AppScreen;
  setScreen: React.Dispatch<React.SetStateAction<AppScreen>>;
  loginRoleTab: 'worker' | 'manager';
  setLoginRoleTab: React.Dispatch<React.SetStateAction<'worker' | 'manager'>>;
  activeStoreId: string | null;
  setActiveStoreId: React.Dispatch<React.SetStateAction<string | null>>;
  activeBranchId: string | null;
  setActiveBranchId: React.Dispatch<React.SetStateAction<string | null>>;
  activeWorkerId: string | null;
  setActiveWorkerId: React.Dispatch<React.SetStateAction<string | null>>;
  activeAssistant: AssistantManager | null;
  setActiveAssistant: React.Dispatch<React.SetStateAction<AssistantManager | null>>;
  assistantPage: 'checkout' | 'dashboard';
  setAssistantPage: React.Dispatch<React.SetStateAction<'checkout' | 'dashboard'>>;
  managerOnTill: boolean;
  setManagerOnTill: React.Dispatch<React.SetStateAction<boolean>>;
  registeringUnderManager: boolean;
  setRegisteringUnderManager: React.Dispatch<React.SetStateAction<boolean>>;
  signupGoogleEmail: string | undefined;
  setSignupGoogleEmail: React.Dispatch<React.SetStateAction<string | undefined>>;
  localPreviewBar?: React.ReactNode;
  loginCloudAuth?: LoginScreenCloudAuth;
  setupCloudAuth?: ManagerSetupCloudAuth;
  onCompleteSignup: (
    payload: ManagerSignupPayload,
    cloudMeta?: ManagerSetupCloudMeta
  ) => void | Promise<void>;
  onGoToSignIn: () => void;
  onSignOut: () => void;
  onDeleteStore?: (storeId: string) => void;
  onResetDemoData?: (storeId: string) => void;
  onUpdateManagerProfile?: (patch: {
    displayName: string;
    phone?: string;
  }) => Promise<void> | void;
  onAddBranchToStore?: (
    storeId: string,
    branch: { name: string; location: string; phone?: string }
  ) => Promise<void> | void;
  onOpenLocalPreview?: () => void;
  isCloudAuthoritative?: boolean;
  onVerifyManagerPinCloud?: (
    pin: string
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onUpdateManagerSecurityCloud?: (patch: { pin?: string }) => Promise<void>;
  /** Live site: staff are created/edited in the database. */
  cloudStaff?: {
    add: (worker: Omit<Worker, 'id'>, targetStoreId?: string) => void;
    update: (workerId: string, patch: Partial<Worker>, targetStoreId?: string) => void;
    assignAssistants: (
      assignments: Array<{
        storeId: string;
        branchId: string;
        workerId?: string;
        fullName: string;
        contact: string;
        pin: string;
      }>
    ) => void;
  };
  /** Live site: void/refund approval PIN is checked by the server. */
  onApproveWithStaffPin?: (
    pin: string
  ) => Promise<
    | { ok: true; approver: { id: string; name: string; role: WorkerRole } }
    | { ok: false; error: string }
  >;
  onChangeEmail?: () => void;
  onChangePassword?: () => void;
  managerAvatarKey?: string | null;
  onChangeAvatar?: () => void;
  /** Live site: records the sale in the database. */
  onCloudSell?: (
    storeId: string,
    sale: SaleRecord
  ) => Promise<{ offline: true } | { offline: false; receiptNumber: string; soldAt: string }>;
}

function PosWorkspaceShell({
  stores,
  updateStores,
  preferences,
  onChangePreferences,
  screen,
  setScreen,
  loginRoleTab,
  setLoginRoleTab,
  activeStoreId,
  setActiveStoreId,
  activeBranchId,
  setActiveBranchId,
  activeWorkerId,
  setActiveWorkerId,
  activeAssistant,
  setActiveAssistant,
  assistantPage,
  setAssistantPage,
  managerOnTill,
  setManagerOnTill,
  registeringUnderManager,
  setRegisteringUnderManager,
  signupGoogleEmail,
  setSignupGoogleEmail,
  localPreviewBar,
  loginCloudAuth,
  setupCloudAuth,
  onCompleteSignup,
  onGoToSignIn,
  onSignOut,
  onDeleteStore,
  onResetDemoData,
  onUpdateManagerProfile,
  onAddBranchToStore,
  onOpenLocalPreview,
  isCloudAuthoritative = false,
  onVerifyManagerPinCloud,
  onUpdateManagerSecurityCloud,
  cloudStaff,
  onApproveWithStaffPin,
  onChangeEmail,
  onChangePassword,
  managerAvatarKey,
  onChangeAvatar,
  onCloudSell,
}: PosWorkspaceShellProps) {
  const activeStore = stores.find((s) => s.id === activeStoreId) ?? stores[0];
  const activeBranch =
    activeStore?.branches.find((b) => b.id === activeBranchId) ??
    activeStore?.branches[0];
  const activeWorker =
    activeStore?.workers.find((w) => w.id === activeWorkerId) ?? null;

  const managerOwnedStores = useMemo(() => {
    if (!activeStore) return [];
    const mgrContact = activeStore.manager.contact.trim().toLowerCase();
    return stores.filter(
      (s) => s.manager.contact.trim().toLowerCase() === mgrContact
    );
  }, [stores, activeStore]);

  const updateActiveStore = (updater: (store: StoreWorkspace) => StoreWorkspace) => {
    if (!activeStore) return;
    updateStores((prevStores) =>
      prevStores.map((s) => (s.id === activeStore.id ? updater(s) : s))
    );
  };

  const handleUnlockWorker = (storeId: string, worker: Worker, branchId: string) => {
    const matchedStore = stores.find((s) => s.id === storeId);
    const matchedAssistant =
      matchedStore?.assistantManagers?.find((am) =>
        areSameStaffMember(worker, { ...am, branchId: am.branchId || branchId })
      ) ?? null;

    const canonicalWorker =
      matchedStore?.workers.find((w) => w.id === worker.id) ??
      (matchedAssistant && matchedStore
        ? resolveLinkedWorker(matchedAssistant, matchedStore.workers, branchId)
        : null);

    setActiveStoreId(storeId);
    setActiveBranchId(branchId);
    setActiveWorkerId(canonicalWorker?.id ?? worker.id);
    if (matchedAssistant) {
      setActiveAssistant(matchedAssistant);
      setAssistantPage('checkout');
      setScreen('assistant');
    } else {
      setActiveAssistant(null);
      setScreen('worker');
    }
  };

  const handleUnlockManager = (
    storeId: string,
    branchId: string,
    assistantManager?: AssistantManager | null
  ) => {
    setActiveStoreId(storeId);
    setActiveBranchId(branchId);
    if (assistantManager) {
      const matchedStore = stores.find((s) => s.id === storeId);
      const linkedWorker = matchedStore
        ? resolveLinkedWorker(assistantManager, matchedStore.workers, branchId)
        : null;
      setActiveWorkerId(linkedWorker?.id ?? null);
      setActiveAssistant(assistantManager);
      setAssistantPage('dashboard');
      setScreen('assistant');
    } else {
      setActiveWorkerId(null);
      setActiveAssistant(null);
      setScreen('manager');
    }
  };

  const handleHoldCart = (items: CartItem[], note: string) => {
    if (!activeStore || !activeBranch) return;
    const cashier =
      activeWorker ??
      (activeAssistant
        ? resolveLinkedWorker(activeAssistant, activeStore.workers, activeBranch.id) ?? {
            id: activeAssistant.id,
            fullName: activeAssistant.fullName,
          }
        : null);
    if (!cashier || items.length === 0) return;
    const newHeld: HeldCart = {
      id: createUniqueId('held'),
      branchId: activeBranch.id,
      cashierName: cashier.fullName,
      note,
      items: items.map((i) => ({ ...i })),
      heldAt: new Date().toISOString(),
    };
    updateActiveStore((store) => ({
      ...store,
      heldCarts: [newHeld, ...store.heldCarts],
    }));
  };

  const handleDiscardHeldCart = (heldCartId: string) => {
    updateActiveStore((store) => ({
      ...store,
      heldCarts: store.heldCarts.filter((h) => h.id !== heldCartId),
    }));
  };

  const handleCompleteSale = ({
    items,
    paymentMethod,
    mobileMoneyProvider,
    splitPayments,
    amountTendered,
    customer,
    shiftId,
  }: {
    items: CartItem[];
    paymentMethod: PaymentMethod;
    mobileMoneyProvider?: string;
    splitPayments?: SalePaymentSplit[];
    amountTendered: number;
    changeDue: number;
    customer?: { id: string; name: string } | null;
    shiftId?: string;
  }): SaleRecord | Promise<SaleRecord> => {
    if (!activeStore || !activeBranch) {
      throw new Error('No active store selected.');
    }
    const linkedAssistantWorker = activeAssistant
      ? resolveLinkedWorker(activeAssistant, activeStore.workers, activeBranch.id)
      : null;

    const worker =
      activeWorker ??
      linkedAssistantWorker ??
      (activeAssistant
        ? {
            id: activeAssistant.workerId ?? activeAssistant.id,
            fullName: activeAssistant.fullName,
            role: 'Assistant Manager' as WorkerRole,
          }
        : null) ??
      (managerOnTill
        ? {
            id: activeStore.manager.id,
            fullName: activeStore.manager.fullName,
            role: 'Manager' as WorkerRole,
          }
        : null) ??
      activeStore.workers[0] ?? {
        id: activeStore.manager.id,
        fullName: activeStore.manager.fullName,
        role: 'Manager' as WorkerRole,
      };

    const isOffline =
      typeof navigator !== 'undefined' && navigator.onLine === false;

    const saleInput = {
      branch: activeBranch,
      worker,
      items,
      paymentMethod,
      mobileMoneyProvider,
      splitPayments,
      amountTendered,
      customer,
      shiftId,
      offlineQueued: isOffline,
    };

    if (onCloudSell) {
      // The database confirms the sale and gives the receipt its number.
      const offlineNumber = `OFF-${Date.now().toString(36).toUpperCase()}`;
      const { sale: draft } = applySaleToStoreWorkspace(activeStore, {
        ...saleInput,
        offlineQueued: false,
        receiptNumber: offlineNumber,
      });
      return onCloudSell(activeStore.id, draft).then((confirmed) => {
        const finalInput = {
          ...saleInput,
          id: draft.id,
          offlineQueued: confirmed.offline,
          receiptNumber: confirmed.offline ? offlineNumber : confirmed.receiptNumber,
          createdAt: confirmed.offline ? draft.createdAt : confirmed.soldAt,
        };
        updateActiveStore((store) =>
          store.sales.some((s) => s.id === draft.id) ? store : applySaleToStoreWorkspace(store, finalInput).updatedStore
        );
        return { ...draft, ...finalInput, offlineQueued: confirmed.offline, items: draft.items } as SaleRecord;
      });
    }

    const { sale } = applySaleToStoreWorkspace(activeStore, saleInput);

    updateActiveStore(
      (store) =>
        applySaleToStoreWorkspace(store, {
          ...saleInput,
          id: sale.id,
          createdAt: sale.createdAt,
        }).updatedStore
    );

    return sale;
  };

  const handleAddWorker = (
    workerData: Omit<Worker, 'id'>,
    targetStoreId?: string
  ) => {
    if (!activeStore) return;
    const storeIdToUpdate = targetStoreId || activeStore.id;
    const normalizedName = workerData.fullName.trim().toLowerCase();
    const newWorker: Worker = {
      ...workerData,
      fullName: workerData.fullName.trim(),
      id: createUniqueId('wrk'),
    };
    updateStores((prevStores) =>
      prevStores.map((s) => {
        if (s.id !== storeIdToUpdate) return s;
        const duplicateInBranch = s.workers.some(
          (w) =>
            w.branchId === newWorker.branchId &&
            (w.pin === newWorker.pin ||
              w.fullName.trim().toLowerCase() === normalizedName)
        );
        if (duplicateInBranch) return s;
        return { ...s, workers: [...s.workers, newWorker] };
      })
    );
  };

  const handleUpdateWorker = (
    workerId: string,
    patch: Partial<Worker>,
    targetStoreId?: string
  ) => {
    if (!activeStore) return;
    const storeIdToUpdate = targetStoreId || activeStore.id;
    updateStores((prevStores) =>
      prevStores.map((s) => {
        if (s.id !== storeIdToUpdate) return s;
        const updatedWorkers = s.workers.map((w) =>
          w.id === workerId ? { ...w, ...patch } : w
        );
        const updatedAssistants = (s.assistantManagers ?? []).map((am) => {
          if (am.workerId !== workerId) return am;
          return {
            ...am,
            ...(patch.fullName !== undefined ? { fullName: patch.fullName } : {}),
            ...(patch.pin !== undefined ? { pin: patch.pin } : {}),
            ...(patch.branchId !== undefined ? { branchId: patch.branchId } : {}),
          };
        });
        return {
          ...s,
          workers: updatedWorkers,
          assistantManagers: updatedAssistants,
        };
      })
    );
  };

  const handleAddProduct = (
    productData: Omit<Product, 'id'>,
    initialStockByScope?: Record<string, number>
  ) => {
    if (!activeStore) return;
    const ownedIds = new Set(managerOwnedStores.map((s) => s.id));

    updateStores((prevStores) =>
      prevStores.map((s) => {
        if (!initialStockByScope) {
          if (s.id !== activeStore.id) return s;
          const newProduct: Product = {
            ...productData,
            id: createUniqueId('prod'),
          };
          const stockedBranchIds = Object.entries(productData.stockByBranch ?? {})
            .filter(([, qty]) => qty > 0)
            .map(([bId]) => bId);
          return {
            ...s,
            products: [newProduct, ...s.products],
            itemRequests:
              stockedBranchIds.length > 0
                ? markMatchingItemRequestsStocked(
                    s.itemRequests ?? [],
                    [productData.name]
                  )
                : s.itemRequests,
          };
        }

        if (!ownedIds.has(s.id) && s.id !== activeStore.id) {
          return s;
        }

        const stockByBranch: Record<string, number> = {};
        let hasScopeForStore = false;
        let positiveStockBranchId: string | undefined;
        for (const branch of s.branches) {
          const scopeKey = `${s.id}:${branch.id}`;
          if (scopeKey in initialStockByScope) {
            stockByBranch[branch.id] = initialStockByScope[scopeKey];
            if (initialStockByScope[scopeKey] > 0) {
              positiveStockBranchId = branch.id;
            }
            hasScopeForStore = true;
          }
        }

        if (!hasScopeForStore) {
          return s;
        }

        const newProduct: Product = {
          ...productData,
          id: createUniqueId('prod'),
          stockByBranch:
            Object.keys(stockByBranch).length > 0
              ? stockByBranch
              : productData.stockByBranch,
        };

        return {
          ...s,
          products: [newProduct, ...s.products],
          itemRequests: positiveStockBranchId
            ? markMatchingItemRequestsStocked(
                s.itemRequests ?? [],
                [productData.name],
                positiveStockBranchId
              )
            : s.itemRequests,
        };
      })
    );
  };

  const handleUpdateProduct = (productId: string, patch: Partial<Product>) => {
    if (!activeStore) return;
    const ownedIds = new Set(managerOwnedStores.map((s) => s.id));
    let matchedNameLower = '';
    for (const st of managerOwnedStores) {
      const found = st.products.find((p) => p.id === productId);
      if (found) {
        matchedNameLower = found.name.trim().toLowerCase();
        break;
      }
    }

    updateStores((prevStores) =>
      prevStores.map((s) => {
        if (!ownedIds.has(s.id) && s.id !== activeStore.id) return s;
        return {
          ...s,
          products: s.products.map((p) => {
            const isMatch =
              p.id === productId ||
              (matchedNameLower !== '' &&
                p.name.trim().toLowerCase() === matchedNameLower);
            return isMatch ? { ...p, ...patch } : p;
          }),
        };
      })
    );
  };

  const handleRestockProduct = (
    productName: string,
    productId: string,
    targetStoreId: string,
    branchId: string,
    quantityToAdd: number
  ) => {
    const normalizedName = productName.trim().toLowerCase();

    updateStores((prevStores) => {
      let templateProduct: Product | null = null;
      for (const st of prevStores) {
        const found =
          st.products.find((p) => p.id === productId) ??
          st.products.find(
            (p) => p.name.trim().toLowerCase() === normalizedName
          );
        if (found) {
          templateProduct = found;
          break;
        }
      }

      return prevStores.map((store) => {
        if (store.id !== targetStoreId) return store;

        const existingIdx = store.products.findIndex(
          (p) =>
            p.id === productId ||
            p.name.trim().toLowerCase() === normalizedName
        );

        if (existingIdx >= 0) {
          const brName =
            store.branches.find((b) => b.id === branchId)?.name ?? 'Store';
          const act = createActivityEntry({
            type: 'stock',
            branchId,
            branchName: brName,
            actorId: store.manager.id,
            actorName: store.manager.fullName,
            actorRole: 'Manager',
            summary: `Restocked +${quantityToAdd} ${productName}`,
          });
          return {
            ...store,
            products: store.products.map((p, idx) => {
              if (idx !== existingIdx) return p;
              const current = p.stockByBranch[branchId] ?? 0;
              return {
                ...p,
                stockByBranch: {
                  ...p.stockByBranch,
                  [branchId]: current + quantityToAdd,
                },
              };
            }),
            itemRequests:
              quantityToAdd > 0
                ? markMatchingItemRequestsStocked(
                    store.itemRequests ?? [],
                    [productName],
                    branchId
                  )
                : store.itemRequests,
            activityLog: [act, ...(store.activityLog ?? [])].slice(0, 250),
          };
        }

        if (!templateProduct) return store;

        const clonedProduct: Product = {
          ...templateProduct,
          id: createUniqueId('prod'),
          stockByBranch: {
            [branchId]: quantityToAdd,
          },
        };

        const brName =
          store.branches.find((b) => b.id === branchId)?.name ?? 'Store';
        const act = createActivityEntry({
          type: 'stock',
          branchId,
          branchName: brName,
          actorId: store.manager.id,
          actorName: store.manager.fullName,
          actorRole: 'Manager',
          summary: `Restocked +${quantityToAdd} ${productName}`,
        });

        return {
          ...store,
          products: [clonedProduct, ...store.products],
          itemRequests:
            quantityToAdd > 0
              ? markMatchingItemRequestsStocked(
                  store.itemRequests ?? [],
                  [productName],
                  branchId
                )
              : store.itemRequests,
          activityLog: [act, ...(store.activityLog ?? [])].slice(0, 250),
        };
      });
    });
  };

  const handleResetDemoDataDefault = () => {
    if (!activeStore) return;
    if (onResetDemoData) {
      onResetDemoData(activeStore.id);
      return;
    }
    updateStores((prevStores) =>
      prevStores.map((s) => {
        if (s.id !== activeStore.id) return s;
        return {
          ...s,
          sales: [],
          expenses: [],
          heldCarts: [],
          receiptCounter: 1001,
          shifts: [],
          approvals: [],
          customers: [],
          creditEntries: [],
          creditRepayments: [],
          restockRequests: [],
          itemRequests: [],
          stockCounts: [],
          handoverNotes: [],
          activityLog: [],
          offlineQueue: [],
        };
      })
    );
  };

  const handleAddExpense = (
    expenseData: Omit<ExpenseRecord, 'id' | 'createdAt'>,
    targetStoreId?: string
  ) => {
    if (!activeStore) return;
    const storeIdToUpdate = targetStoreId || activeStore.id;
    const newExpense: ExpenseRecord = {
      ...expenseData,
      id: createUniqueId('exp'),
      createdAt: new Date().toISOString(),
    };
    updateStores((prevStores) =>
      prevStores.map((s) =>
        s.id === storeIdToUpdate
          ? { ...s, expenses: [newExpense, ...(s.expenses ?? [])] }
          : s
      )
    );
  };

  const handleRegisterNewStoreFromDashboard = () => {
    setManagerOnTill(false);
    setRegisteringUnderManager(true);
    setSignupGoogleEmail(undefined);
    setScreen('signup');
  };

  const handleAssignAssistantManagers = (
    assignments: Array<{
      storeId: string;
      branchId: string;
      workerId?: string;
      fullName: string;
      contact: string;
      pin: string;
    }>
  ) => {
    updateStores((prevStores) =>
      prevStores.map((st) => {
        const match = assignments.find((a) => a.storeId === st.id);
        if (!match) return st;
        const linkedWorker =
          st.workers.find((w) => w.id === match.workerId) ??
          st.workers.find(
            (w) =>
              w.branchId === (match.branchId || st.branches[0]?.id || '') &&
              w.fullName.trim().toLowerCase() === match.fullName.trim().toLowerCase() &&
              w.pin === match.pin
          );
        const asstRecord: AssistantManager = {
          id: createUniqueId(`${st.id}-asst`),
          ...(linkedWorker
            ? { workerId: linkedWorker.id }
            : match.workerId
              ? { workerId: match.workerId }
              : {}),
          fullName: match.fullName,
          contact: match.contact,
          pin: match.pin,
          branchId: match.branchId || st.branches[0]?.id || '',
        };
        return {
          ...st,
          assistantManagers: [asstRecord],
        };
      })
    );
  };

  const handleUpdateStoreTarget = (storeId: string, dailyTarget: number) => {
    const cleanTarget = Math.max(0, Math.round(dailyTarget));
    updateStores((prevStores) =>
      prevStores.map((st) =>
        st.id === storeId
          ? {
              ...st,
              storeConfig: {
                ...st.storeConfig,
                dailyTarget: cleanTarget,
              },
            }
          : st
      )
    );
  };

  const handleUpdateStorePaymentMethods = (
    storeId: string,
    acceptedPaymentMethods: PaymentMethod[],
    acceptedMobileMoneyProviders?: ('MTN MoMo' | 'Airtel Money')[]
  ) => {
    const methods =
      acceptedPaymentMethods.length > 0
        ? acceptedPaymentMethods
        : (['Cash'] as PaymentMethod[]);
    updateStores((prevStores) =>
      prevStores.map((st) =>
        st.id === storeId
          ? {
              ...st,
              storeConfig: {
                ...st.storeConfig,
                acceptedPaymentMethods: methods,
                ...(acceptedMobileMoneyProviders
                  ? { acceptedMobileMoneyProviders }
                  : {}),
              },
              branches: st.branches.map((br) => ({
                ...br,
                acceptedPaymentMethods: methods,
                ...(acceptedMobileMoneyProviders
                  ? { acceptedMobileMoneyProviders }
                  : {}),
              })),
            }
          : st
      )
    );
  };

  const handleUpdateStoreDetails = (
    storeId: string,
    patch: {
      storeName?: string;
      storePhone?: string;
      location?: string;
      receiptFooterMessage?: string;
      autoPrintReceipt?: boolean;
      showStoreContactOnReceipt?: boolean;
    }
  ) => {
    updateStores((prevStores) =>
      prevStores.map((st) => {
        if (st.id !== storeId) return st;
        const nextName =
          patch.storeName !== undefined && patch.storeName.trim()
            ? patch.storeName.trim()
            : st.storeConfig.storeName;
        const nextLocation =
          patch.location !== undefined && patch.location.trim()
            ? patch.location.trim()
            : st.storeConfig.location;
        const nextPhone =
          patch.storePhone !== undefined
            ? patch.storePhone.trim()
            : st.storeConfig.storePhone ?? st.branches[0]?.phone ?? '';

        return {
          ...st,
          storeConfig: {
            ...st.storeConfig,
            storeName: nextName,
            location: nextLocation,
            storePhone: nextPhone,
            ...(patch.receiptFooterMessage !== undefined
              ? { receiptFooterMessage: patch.receiptFooterMessage }
              : {}),
            ...(patch.autoPrintReceipt !== undefined
              ? { autoPrintReceipt: patch.autoPrintReceipt }
              : {}),
            ...(patch.showStoreContactOnReceipt !== undefined
              ? { showStoreContactOnReceipt: patch.showStoreContactOnReceipt }
              : {}),
          },
          branches: st.branches.map((br, idx) =>
            idx === 0
              ? {
                  ...br,
                  name: st.branches.length === 1 ? nextName : br.name,
                  address: nextLocation,
                  phone: nextPhone,
                }
              : br
          ),
        };
      })
    );
  };

  const handleUpdateStoreCheckoutRules = (
    storeId: string,
    patch: {
      dailyTarget?: number;
      lowStockThresholdDefault?: number;
      vatEnabled?: boolean;
      vatRate?: number;
    }
  ) => {
    updateStores((prevStores) =>
      prevStores.map((st) => {
        if (st.id !== storeId) return st;
        const nextThreshold =
          patch.lowStockThresholdDefault !== undefined
            ? Math.max(0, Math.round(patch.lowStockThresholdDefault))
            : st.storeConfig.lowStockThresholdDefault;
        const nextDailyTarget =
          patch.dailyTarget !== undefined
            ? Math.max(0, Math.round(patch.dailyTarget))
            : st.storeConfig.dailyTarget;
        const nextVatRate =
          patch.vatRate !== undefined
            ? Math.min(100, Math.max(0, Number(patch.vatRate) || 0))
            : st.storeConfig.vatRate;

        return {
          ...st,
          storeConfig: {
            ...st.storeConfig,
            ...(nextDailyTarget !== undefined ? { dailyTarget: nextDailyTarget } : {}),
            ...(nextThreshold !== undefined
              ? { lowStockThresholdDefault: nextThreshold }
              : {}),
            ...(patch.vatEnabled !== undefined ? { vatEnabled: patch.vatEnabled } : {}),
            ...(nextVatRate !== undefined ? { vatRate: nextVatRate } : {}),
          },
          ...(nextThreshold !== undefined
            ? {
                products: st.products.map((p) => ({
                  ...p,
                  lowStockThreshold: nextThreshold,
                })),
              }
            : {}),
        };
      })
    );
  };

  const handleUpdateStoreHardwareSetup = (
    storeId: string,
    patch: {
      cameraBarcodeScanner?: boolean;
      barcodeReader?: boolean;
      thermalPrinter?: boolean;
    }
  ) => {
    updateStores((prevStores) =>
      prevStores.map((st) => {
        if (st.id !== storeId) return st;
        const current = st.storeConfig.hardwareSetup ?? {
          cameraBarcodeScanner: true,
          barcodeReader: true,
          thermalPrinter: true,
        };
        const nextHw = { ...current, ...patch };
        return {
          ...st,
          storeConfig: {
            ...st.storeConfig,
            hardwareSetup: nextHw,
          },
          branches: st.branches.map((br) => ({
            ...br,
            hardwareSetup: {
              ...(br.hardwareSetup ?? nextHw),
              ...patch,
            },
          })),
        };
      })
    );
  };

  const handleUpdateManagerSecurity = async (patch: {
    email?: string;
    pin?: string;
  }) => {
    if (!activeStore) return;
    if (isCloudAuthoritative) {
      if (patch.pin !== undefined && /^\d{4}$/.test(patch.pin)) {
        await onUpdateManagerSecurityCloud?.({ pin: patch.pin });
        updateActiveStore((st) => ({
          ...st,
          activityLog: [
            createActivityEntry({
              branchId: st.branches[0]?.id ?? '',
              branchName: st.storeConfig.storeName,
              type: 'security',
              actorId: st.manager.id,
              actorName: st.manager.fullName,
              actorRole: 'Manager',
              summary: 'Updated manager override PIN',
            }),
            ...(st.activityLog ?? []),
          ].slice(0, 250),
        }));
      }
      return;
    }

    const currentMgrContact = activeStore.manager.contact.trim().toLowerCase();
    updateStores((prevStores) =>
      prevStores.map((st) => {
        if (st.manager.contact.trim().toLowerCase() !== currentMgrContact) {
          return st;
        }
        const act = createActivityEntry({
          branchId: st.branches[0]?.id ?? '',
          branchName: st.storeConfig.storeName,
          type: 'security',
          actorId: st.manager.id,
          actorName: st.manager.fullName,
          actorRole: 'Manager',
          summary: patch.pin
            ? 'Updated manager override PIN'
            : 'Updated manager security email',
        });
        return {
          ...st,
          manager: {
            ...st.manager,
            ...(patch.email !== undefined && patch.email.trim()
              ? { contact: patch.email.trim() }
              : {}),
            ...(patch.pin !== undefined && /^\d{4}$/.test(patch.pin)
              ? { pin: patch.pin }
              : {}),
          },
          activityLog: [act, ...(st.activityLog ?? [])].slice(0, 250),
        };
      })
    );
  };

  const verifyAuthorizerPin = async (
    pin: string,
    requesterId: string,
    requesterRole: WorkerRole = 'Cashier'
  ): Promise<
    | { ok: true; approver: { id: string; name: string; role: WorkerRole } }
    | { ok: false; error: string }
  > => {
    if (!activeStore || !activeBranch) {
      return { ok: false, error: 'Store context not active.' };
    }
    const clean = pin.trim();
    if (!/^\d{4}$/.test(clean)) {
      return { ok: false, error: 'Enter a valid 4-digit PIN.' };
    }

    if (isCloudAuthoritative && onApproveWithStaffPin) {
      const result = await onApproveWithStaffPin(clean);
      if (!result.ok) return result;
      if (
        requesterRole === 'Cashier' &&
        result.approver.role !== 'Manager' &&
        result.approver.id === requesterId
      ) {
        return { ok: false, error: 'Cashiers cannot approve their own void or refund.' };
      }
      return result;
    }

    if (isCloudAuthoritative) {
      const matchedAsst = (activeStore.assistantManagers ?? []).find(
        (am) =>
          am.pin === clean &&
          (!am.branchId || am.branchId === activeBranch.id)
      );
      if (matchedAsst) {
        if (
          requesterRole === 'Cashier' &&
          (matchedAsst.id === requesterId ||
            (matchedAsst.workerId && matchedAsst.workerId === requesterId))
        ) {
          return {
            ok: false,
            error: 'Cashiers cannot approve their own void or refund.',
          };
        }
        return {
          ok: true,
          approver: {
            id: matchedAsst.workerId ?? matchedAsst.id,
            name: matchedAsst.fullName,
            role: 'Assistant Manager',
          },
        };
      }

      if (!onVerifyManagerPinCloud) {
        return { ok: false, error: 'Server PIN verification is unavailable.' };
      }
      const serverCheck = await onVerifyManagerPinCloud(clean);
      if (serverCheck.ok) {
        return {
          ok: true,
          approver: {
            id: activeStore.manager.id,
            name: activeStore.manager.fullName,
            role: 'Manager',
          },
        };
      }
      return { ok: false, error: serverCheck.error };
    }

    if (activeStore.manager.pin === clean) {
      return {
        ok: true,
        approver: {
          id: activeStore.manager.id,
          name: activeStore.manager.fullName,
          role: 'Manager',
        },
      };
    }
    const matchedAsst = (activeStore.assistantManagers ?? []).find(
      (am) =>
        am.pin === clean &&
        (!am.branchId || am.branchId === activeBranch.id)
    );
    if (matchedAsst) {
      if (
        requesterRole === 'Cashier' &&
        (matchedAsst.id === requesterId ||
          (matchedAsst.workerId && matchedAsst.workerId === requesterId))
      ) {
        return {
          ok: false,
          error: 'Cashiers cannot approve their own void or refund.',
        };
      }
      return {
        ok: true,
        approver: {
          id: matchedAsst.workerId ?? matchedAsst.id,
          name: matchedAsst.fullName,
          role: 'Assistant Manager',
        },
      };
    }
    const matchedSelfCashier = activeStore.workers.find(
      (w) => w.id === requesterId && w.pin === clean && w.role === 'Cashier'
    );
    if (matchedSelfCashier) {
      return {
        ok: false,
        error:
          'Cashiers cannot approve voids or refunds. Manager or Assistant Manager PIN required.',
      };
    }
    return {
      ok: false,
      error: 'Incorrect Manager or Assistant Manager PIN.',
    };
  };

  const handleOpenShift = (
    branchId: string,
    worker: { id: string; fullName: string; role?: WorkerRole },
    openingFloat: number
  ): Shift => {
    if (!activeStore || !activeBranch) {
      throw new Error('No active store selected.');
    }
    const targetBranch =
      activeStore.branches.find((b) => b.id === branchId) ?? activeBranch;
    const cleanFloat = Math.max(0, Math.round(openingFloat));
    const newShift: Shift = {
      id: createUniqueId('shift'),
      branchId: targetBranch.id,
      branchName: targetBranch.name,
      workerId: worker.id,
      workerName: worker.fullName,
      openedAt: new Date().toISOString(),
      openingFloat: cleanFloat,
      status: 'Open',
      cashSales: 0,
      momoSales: 0,
      cardSales: 0,
      creditSales: 0,
      cashRefunds: 0,
      cashExpenses: 0,
      expectedCash: cleanFloat,
    };
    updateActiveStore((store) => ({
      ...store,
      shifts: [newShift, ...(store.shifts ?? [])],
      activityLog: [
        createActivityEntry({
          branchId: targetBranch.id,
          branchName: targetBranch.name,
          type: 'shift',
          actorId: worker.id,
          actorName: worker.fullName,
          actorRole: worker.role ?? 'Cashier',
          summary: `Opened shift with float ${cleanFloat.toLocaleString()}`,
        }),
        ...(store.activityLog ?? []),
      ].slice(0, 250),
    }));
    return newShift;
  };

  const handleCloseShift = (payload: {
    shiftId: string;
    denominations: CashDenominations;
    countedCash?: number;
    note?: string;
    worker: { id: string; fullName: string; role?: WorkerRole };
  }): Shift | null => {
    let closedShiftResult: Shift | null = null;
    updateActiveStore((store) => {
      const target = (store.shifts ?? []).find((sh) => sh.id === payload.shiftId);
      if (!target || target.status !== 'Open') return store;
      const live = computeShiftLiveSummary(target, store);
      const counted =
        payload.countedCash !== undefined
          ? Math.max(0, Math.round(payload.countedCash))
          : computeDenominationsTotal(payload.denominations);
      const variance = counted - live.expectedCash;
      const updatedShift: Shift = {
        ...target,
        closedAt: new Date().toISOString(),
        status: 'Closed',
        cashSales: live.cashSales,
        momoSales: live.momoSales,
        cardSales: live.cardSales,
        creditSales: live.creditSales,
        cashRefunds: live.cashRefunds,
        cashExpenses: live.cashExpenses,
        expectedCash: live.expectedCash,
        countedCash: counted,
        denominations: payload.denominations,
        variance,
        ...(payload.note?.trim() ? { closeNote: payload.note.trim() } : {}),
      };
      closedShiftResult = updatedShift;
      return {
        ...store,
        shifts: (store.shifts ?? []).map((sh) =>
          sh.id === updatedShift.id ? updatedShift : sh
        ),
        activityLog: [
          createActivityEntry({
            branchId: target.branchId,
            branchName: target.branchName,
            type: 'shift',
            actorId: payload.worker.id,
            actorName: payload.worker.fullName,
            actorRole: payload.worker.role ?? 'Cashier',
            summary: `Closed shift (Counted ${counted.toLocaleString()} vs Expected ${live.expectedCash.toLocaleString()})`,
            details:
              variance === 0
                ? 'Balanced'
                : `Variance: ${variance > 0 ? '+' : ''}${variance.toLocaleString()}`,
          }),
          ...(store.activityLog ?? []),
        ].slice(0, 250),
      };
    });
    return closedShiftResult;
  };

  const handleReviewShift = (
    shiftId: string,
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => {
    updateActiveStore((store) => {
      const target = (store.shifts ?? []).find((sh) => sh.id === shiftId);
      if (!target) return store;
      return {
        ...store,
        shifts: (store.shifts ?? []).map((sh) =>
          sh.id === shiftId
            ? {
                ...sh,
                status: 'Reviewed',
                reviewedBy: reviewer.name,
                reviewedAt: new Date().toISOString(),
                ...(reviewNote?.trim() ? { reviewNote: reviewNote.trim() } : {}),
              }
            : sh
        ),
        activityLog: [
          createActivityEntry({
            branchId: target.branchId,
            branchName: target.branchName,
            type: 'shift',
            actorId: reviewer.id,
            actorName: reviewer.name,
            actorRole: reviewer.role,
            summary: `Reviewed shift for ${target.workerName}`,
            details: reviewNote?.trim() || undefined,
          }),
          ...(store.activityLog ?? []),
        ].slice(0, 250),
      };
    });
  };

  const handleProcessVoidOrRefund = (params: {
    saleId: string;
    type: 'void' | 'refund';
    items: RefundLineItem[];
    method: PaymentMethod;
    reason: string;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
    approvedBy: { id: string; name: string; role: WorkerRole };
  }) => {
    updateActiveStore((store) => applyVoidOrRefundToStoreWorkspace(store, params));
  };

  const handleSubmitApprovalRequest = (params: {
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
  }) => {
    const req: ApprovalRequest = {
      id: createUniqueId('apr'),
      type: params.type,
      saleId: params.saleId,
      receiptNumber: params.receiptNumber,
      branchId: params.branchId,
      branchName: params.branchName,
      requestedById: params.requestedBy.id,
      requestedByName: params.requestedBy.name,
      requestedAt: new Date().toISOString(),
      reason: params.reason,
      ...(params.note?.trim() ? { note: params.note.trim() } : {}),
      refundMethod: params.refundMethod,
      items: params.items,
      amount: params.amount,
      status: 'Pending',
    };
    updateActiveStore((store) => ({
      ...store,
      approvals: [req, ...(store.approvals ?? [])],
      activityLog: [
        createActivityEntry({
          branchId: params.branchId,
          branchName: params.branchName,
          type: params.type,
          actorId: params.requestedBy.id,
          actorName: params.requestedBy.name,
          actorRole: params.requestedBy.role,
          summary: `Sent ${params.type} approval request for ${params.receiptNumber}`,
          details: params.reason,
        }),
        ...(store.activityLog ?? []),
      ].slice(0, 250),
    }));
  };

  const handleResolveApprovalRequest = (
    requestId: string,
    decision: 'Approved' | 'Rejected',
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => {
    updateActiveStore((store) => {
      const target = (store.approvals ?? []).find((a) => a.id === requestId);
      if (!target || target.status !== 'Pending') return store;

      let nextStore = store;
      if (decision === 'Approved') {
        nextStore = applyVoidOrRefundToStoreWorkspace(store, {
          saleId: target.saleId,
          type: target.type,
          items: target.items,
          method: target.refundMethod ?? 'Cash',
          reason: target.reason,
          note: target.note,
          requestedBy: {
            id: target.requestedById,
            name: target.requestedByName,
            role: 'Cashier',
          },
          approvedBy: reviewer,
        });
      } else {
        nextStore = {
          ...store,
          activityLog: [
            createActivityEntry({
              branchId: target.branchId,
              branchName: target.branchName,
              type: target.type,
              actorId: reviewer.id,
              actorName: reviewer.name,
              actorRole: reviewer.role,
              summary: `Rejected ${target.type} request for ${target.receiptNumber}`,
              details: reviewNote?.trim() || undefined,
            }),
            ...(store.activityLog ?? []),
          ].slice(0, 250),
        };
      }

      return {
        ...nextStore,
        approvals: (nextStore.approvals ?? []).map((a) =>
          a.id === requestId
            ? {
                ...a,
                status: decision,
                reviewedById: reviewer.id,
                reviewedByName: reviewer.name,
                reviewedAt: new Date().toISOString(),
                ...(reviewNote?.trim() ? { reviewNote: reviewNote.trim() } : {}),
              }
            : a
        ),
      };
    });
  };

  const handleAddCustomer = (params: {
    branchId: string;
    name: string;
    phone: string;
    note?: string;
  }): Customer => {
    const newCustomer: Customer = {
      id: createUniqueId('cust'),
      branchId: params.branchId,
      name: params.name.trim(),
      phone: params.phone.trim(),
      ...(params.note?.trim() ? { note: params.note.trim() } : {}),
      createdAt: new Date().toISOString(),
    };
    updateActiveStore((store) => ({
      ...store,
      customers: [newCustomer, ...(store.customers ?? [])],
    }));
    return newCustomer;
  };

  const handleRecordCreditRepayment = (params: {
    customerId: string;
    customerName: string;
    branchId: string;
    shiftId?: string;
    amount: number;
    method: 'Cash' | 'Mobile Money' | 'Card';
    mobileMoneyProvider?: string;
    collectedBy: { id: string; name: string; role: WorkerRole };
    note?: string;
  }): CreditRepayment => {
    if (!activeStore || !activeBranch) {
      throw new Error('No active store selected.');
    }
    const cleanAmt = Math.max(0, Math.round(params.amount));
    const receiptNo = isCloudAuthoritative ? 'Saving…' : `PAY-${Math.floor(100 + Math.random() * 900)}`;
    const rep: CreditRepayment = {
      id: createUniqueId('repay'),
      customerId: params.customerId,
      customerName: params.customerName,
      branchId: params.branchId,
      ...(params.shiftId ? { shiftId: params.shiftId } : {}),
      amount: cleanAmt,
      method: params.method,
      ...(params.method === 'Mobile Money' && params.mobileMoneyProvider
        ? { mobileMoneyProvider: params.mobileMoneyProvider }
        : {}),
      collectedById: params.collectedBy.id,
      collectedByName: params.collectedBy.name,
      receiptNumber: receiptNo,
      ...(params.note?.trim() ? { note: params.note.trim() } : {}),
      createdAt: new Date().toISOString(),
    };

    const brName =
      activeStore.branches.find((b) => b.id === params.branchId)?.name ??
      activeBranch.name;

    updateActiveStore((store) => {
      let remainingToApply = cleanAmt;
      const nowIso = new Date().toISOString();
      const nextEntries = (store.creditEntries ?? []).map((ce) => {
        if (
          ce.customerId !== params.customerId ||
          ce.balance <= 0 ||
          remainingToApply <= 0
        ) {
          return ce;
        }
        const applied = Math.min(ce.balance, remainingToApply);
        remainingToApply -= applied;
        const nextBalance = ce.balance - applied;
        return {
          ...ce,
          paidAmount: ce.paidAmount + applied,
          balance: nextBalance,
          ...(nextBalance === 0 ? { settledAt: nowIso } : {}),
        };
      });

      return {
        ...store,
        creditEntries: nextEntries,
        creditRepayments: [rep, ...(store.creditRepayments ?? [])],
        activityLog: [
          createActivityEntry({
            branchId: params.branchId,
            branchName: brName,
            type: 'credit',
            actorId: params.collectedBy.id,
            actorName: params.collectedBy.name,
            actorRole: params.collectedBy.role,
            summary: `Collected credit payment ${cleanAmt.toLocaleString()} from ${params.customerName}`,
            details: `${params.method} · ${receiptNo}`,
          }),
          ...(store.activityLog ?? []),
        ].slice(0, 250),
      };
    });

    return rep;
  };

  const handleLinkProductBarcode = (
    productId: string,
    rawBarcode: string
  ): { ok: true } | { ok: false; error: string } => {
    if (!activeStore) return { ok: false, error: 'Store not active.' };
    const check = validateUniqueBarcode(activeStore.products, rawBarcode, productId);
    if (!check.ok) return check;
    updateActiveStore((store) => ({
      ...store,
      products: store.products.map((p) =>
        p.id === productId ? { ...p, barcode: check.normalized } : p
      ),
    }));
    return { ok: true };
  };

  const handleSubmitRestockRequest = (params: {
    branchId: string;
    branchName: string;
    productId: string;
    productName: string;
    currentStock: number;
    requestedQty: number;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
  }) => {
    const req: RestockRequest = {
      id: createUniqueId('rreq'),
      branchId: params.branchId,
      branchName: params.branchName,
      productId: params.productId,
      productName: params.productName,
      currentStock: params.currentStock,
      requestedQty: Math.max(1, Math.round(params.requestedQty)),
      ...(params.note?.trim() ? { note: params.note.trim() } : {}),
      requestedById: params.requestedBy.id,
      requestedByName: params.requestedBy.name,
      requestedAt: new Date().toISOString(),
      status: 'Pending',
    };
    updateActiveStore((store) => ({
      ...store,
      restockRequests: [req, ...(store.restockRequests ?? [])],
      activityLog: [
        createActivityEntry({
          branchId: params.branchId,
          branchName: params.branchName,
          type: 'stock',
          actorId: params.requestedBy.id,
          actorName: params.requestedBy.name,
          actorRole: params.requestedBy.role,
          summary: `Requested restock +${req.requestedQty} ${req.productName}`,
        }),
        ...(store.activityLog ?? []),
      ].slice(0, 250),
    }));
  };

  const handleResolveRestockRequest = (
    requestId: string,
    status: 'Approved' | 'Declined',
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => {
    updateActiveStore((store) => {
      const target = (store.restockRequests ?? []).find((r) => r.id === requestId);
      if (!target || target.status !== 'Pending') return store;

      const updatedProducts =
        status === 'Approved'
          ? store.products.map((p) =>
              p.id === target.productId
                ? {
                    ...p,
                    stockByBranch: {
                      ...p.stockByBranch,
                      [target.branchId]:
                        (p.stockByBranch[target.branchId] ?? 0) +
                        target.requestedQty,
                    },
                  }
                : p
            )
          : store.products;

      return {
        ...store,
        products: updatedProducts,
        restockRequests: (store.restockRequests ?? []).map((r) =>
          r.id === requestId
            ? {
                ...r,
                status,
                reviewedByName: reviewer.name,
                reviewedAt: new Date().toISOString(),
                ...(reviewNote?.trim() ? { reviewNote: reviewNote.trim() } : {}),
              }
            : r
        ),
        itemRequests:
          status === 'Approved'
            ? markMatchingItemRequestsStocked(
                store.itemRequests ?? [],
                [target.productName],
                target.branchId
              )
            : store.itemRequests,
        activityLog: [
          createActivityEntry({
            branchId: target.branchId,
            branchName: target.branchName,
            type: 'stock',
            actorId: reviewer.id,
            actorName: reviewer.name,
            actorRole: reviewer.role,
            summary: `${status} restock for ${target.productName} (+${target.requestedQty})`,
          }),
          ...(store.activityLog ?? []),
        ].slice(0, 250),
      };
    });
  };

  const handleCreateItemRequest = (params: {
    branchId: string;
    itemName: string;
    customerPhone?: string;
    note?: string;
    requestedBy: { id: string; name: string; role: WorkerRole };
  }) => {
    const req: ItemRequest = {
      id: createUniqueId('ireq'),
      branchId: params.branchId,
      itemName: params.itemName.trim(),
      ...(params.customerPhone?.trim()
        ? { customerPhone: params.customerPhone.trim() }
        : {}),
      ...(params.note?.trim() ? { note: params.note.trim() } : {}),
      requestedById: params.requestedBy.id,
      requestedByName: params.requestedBy.name,
      createdAt: new Date().toISOString(),
      status: 'Open',
    };
    updateActiveStore((store) => ({
      ...store,
      itemRequests: [req, ...(store.itemRequests ?? [])],
    }));
  };

  const handleUpdateItemRequestStatus = (
    requestId: string,
    status: 'Open' | 'Ordered' | 'Stocked'
  ) => {
    updateActiveStore((store) => ({
      ...store,
      itemRequests: (store.itemRequests ?? []).map((r) =>
        r.id === requestId
          ? { ...r, status, updatedAt: new Date().toISOString() }
          : r
      ),
    }));
  };

  const handleSubmitStockCount = (params: {
    branchId: string;
    branchName: string;
    category: string;
    lines: StockCountLine[];
    countedBy: { id: string; name: string; role: WorkerRole };
  }) => {
    const count: StockCount = {
      id: createUniqueId('sc'),
      branchId: params.branchId,
      branchName: params.branchName,
      category: params.category,
      countedById: params.countedBy.id,
      countedByName: params.countedBy.name,
      createdAt: new Date().toISOString(),
      lines: params.lines,
      status: 'Submitted',
    };
    const diffLines = params.lines.filter((l) => l.variance !== 0).length;
    updateActiveStore((store) => ({
      ...store,
      stockCounts: [count, ...(store.stockCounts ?? [])],
      activityLog: [
        createActivityEntry({
          branchId: params.branchId,
          branchName: params.branchName,
          type: 'stock',
          actorId: params.countedBy.id,
          actorName: params.countedBy.name,
          actorRole: params.countedBy.role,
          summary: `Submitted ${params.category} stock count (${diffLines} ${
            diffLines === 1 ? 'variance' : 'variances'
          })`,
        }),
        ...(store.activityLog ?? []),
      ].slice(0, 250),
    }));
  };

  const handleResolveStockCount = (
    countId: string,
    decision: 'Accepted' | 'Rejected',
    reviewer: { id: string; name: string; role: WorkerRole },
    reviewNote?: string
  ) => {
    updateActiveStore((store) => {
      const target = (store.stockCounts ?? []).find((sc) => sc.id === countId);
      if (!target || target.status !== 'Submitted') return store;

      const updatedProducts =
        decision === 'Accepted'
          ? store.products.map((p) => {
              const line = target.lines.find((l) => l.productId === p.id);
              if (!line) return p;
              return {
                ...p,
                stockByBranch: {
                  ...p.stockByBranch,
                  [target.branchId]: line.countedStock,
                },
              };
            })
          : store.products;

      return {
        ...store,
        products: updatedProducts,
        stockCounts: (store.stockCounts ?? []).map((sc) =>
          sc.id === countId
            ? {
                ...sc,
                status: decision,
                reviewedByName: reviewer.name,
                reviewedAt: new Date().toISOString(),
                ...(reviewNote?.trim() ? { reviewNote: reviewNote.trim() } : {}),
              }
            : sc
        ),
        activityLog: [
          createActivityEntry({
            branchId: target.branchId,
            branchName: target.branchName,
            type: 'stock',
            actorId: reviewer.id,
            actorName: reviewer.name,
            actorRole: reviewer.role,
            summary: `${decision} ${target.category} stock count`,
          }),
          ...(store.activityLog ?? []),
        ].slice(0, 250),
      };
    });
  };

  const handleAddHandoverNote = (params: {
    branchId: string;
    author: { id: string; name: string; role: WorkerRole };
    note: string;
  }) => {
    const clean = params.note.trim();
    if (!clean) return;
    const item: HandoverNote = {
      id: createUniqueId('hn'),
      branchId: params.branchId,
      authorId: params.author.id,
      authorName: params.author.name,
      authorRole: params.author.role,
      note: clean,
      createdAt: new Date().toISOString(),
    };
    updateActiveStore((store) => ({
      ...store,
      handoverNotes: [item, ...(store.handoverNotes ?? [])],
    }));
  };

  const cameraScannerEnabled =
    activeBranch?.hardwareSetup?.cameraBarcodeScanner ??
    activeStore?.storeConfig.hardwareSetup?.cameraBarcodeScanner ??
    true;
  const barcodeReaderEnabled =
    activeBranch?.hardwareSetup?.barcodeReader ??
    activeStore?.storeConfig.hardwareSetup?.barcodeReader ??
    true;
  const offlineQueuedCount = (activeStore?.sales ?? []).filter(
    (s) => s.offlineQueued
  ).length;

  if (screen === 'signup') {
    return (
      <>
        {localPreviewBar}
        <ManagerSetupScreen
          existingManager={registeringUnderManager ? activeStore?.manager ?? null : null}
          existingManagerStores={registeringUnderManager ? managerOwnedStores : []}
          initialGoogleEmail={registeringUnderManager ? undefined : signupGoogleEmail}
          cloudAuth={setupCloudAuth}
          onCompleteSignup={onCompleteSignup}
          onGoToSignIn={onGoToSignIn}
          onCancelToDashboard={
            registeringUnderManager
              ? () => {
                  setRegisteringUnderManager(false);
                  setScreen('manager');
                }
              : undefined
          }
        />
      </>
    );
  }

  if (screen === 'worker' && activeWorker && activeStore && activeBranch) {
    return (
      <CashierRegister
        branch={activeBranch}
        worker={activeWorker}
        assistantManagers={activeStore.assistantManagers}
        products={activeStore.products}
        heldCarts={activeStore.heldCarts}
        sales={activeStore.sales}
        shifts={activeStore.shifts ?? []}
        approvals={activeStore.approvals ?? []}
        customers={activeStore.customers ?? []}
        creditEntries={activeStore.creditEntries ?? []}
        creditRepayments={activeStore.creditRepayments ?? []}
        itemRequests={activeStore.itemRequests ?? []}
        handoverNotes={activeStore.handoverNotes ?? []}
        currency={activeStore.storeConfig.currency}
        acceptedPaymentMethods={
          activeBranch.acceptedPaymentMethods ??
          activeStore.storeConfig.acceptedPaymentMethods
        }
        acceptedMomoProviders={
          activeBranch.acceptedMobileMoneyProviders ??
          activeStore.storeConfig.acceptedMobileMoneyProviders
        }
        receiptFooterMessage={activeStore.storeConfig.receiptFooterMessage}
        autoPrintReceipt={activeStore.storeConfig.autoPrintReceipt}
        showStoreContactOnReceipt={activeStore.storeConfig.showStoreContactOnReceipt}
        vatEnabled={activeStore.storeConfig.vatEnabled}
        vatRate={activeStore.storeConfig.vatRate}
        cameraScannerEnabled={cameraScannerEnabled}
        barcodeReaderEnabled={barcodeReaderEnabled}
        offlineQueuedCount={offlineQueuedCount}
        theme={preferences.theme}
        onChangeTheme={(theme) => onChangePreferences((p) => ({ ...p, theme }))}
        onLockTerminal={onSignOut}
        onHoldCart={handleHoldCart}
        onDiscardHeldCart={handleDiscardHeldCart}
        onCompleteSale={handleCompleteSale}
        onVerifyAuthorizerPin={verifyAuthorizerPin}
        onOpenShift={handleOpenShift}
        onCloseShift={handleCloseShift}
        onProcessVoidOrRefund={handleProcessVoidOrRefund}
        onSubmitApprovalRequest={handleSubmitApprovalRequest}
        onAddCustomer={handleAddCustomer}
        onRecordCreditRepayment={handleRecordCreditRepayment}
        onLinkProductBarcode={handleLinkProductBarcode}
        onAddProduct={handleAddProduct}
        onCreateItemRequest={handleCreateItemRequest}
        onAddHandoverNote={handleAddHandoverNote}
      />
    );
  }

  if (screen === 'assistant' && activeAssistant && activeStore && activeBranch) {
    const linkedAssistantWorker = resolveLinkedWorker(
      activeAssistant,
      activeStore.workers,
      activeBranch.id
    );
    const assistantWorkerProfile: Worker =
      activeWorker ??
      linkedAssistantWorker ?? {
        id: activeAssistant.workerId ?? activeAssistant.id,
        fullName: activeAssistant.fullName,
        branchId: activeBranch.id,
        role: 'Assistant Manager',
        pin: activeAssistant.pin,
        status: 'Active',
      };

    const assistantHeaderSwitcher = (
      <div
        role="tablist"
        aria-label="Assistant manager pages"
        className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.06] w-full sm:w-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={assistantPage === 'checkout'}
          onClick={() => setAssistantPage('checkout')}
          className={`flex-1 sm:flex-initial rounded-lg px-3.5 py-1.5 sm:py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            assistantPage === 'checkout'
              ? 'bg-[#2C2C2E] text-white'
              : 'text-[#86868B] hover:text-white'
          }`}
        >
          Checkout
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={assistantPage === 'dashboard'}
          onClick={() => setAssistantPage('dashboard')}
          className={`flex-1 sm:flex-initial rounded-lg px-3.5 py-1.5 sm:py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            assistantPage === 'dashboard'
              ? 'bg-[#2C2C2E] text-white'
              : 'text-[#86868B] hover:text-white'
          }`}
        >
          Store Dashboard
        </button>
      </div>
    );

    if (assistantPage === 'checkout') {
      return (
        <CashierRegister
          branch={activeBranch}
          worker={assistantWorkerProfile}
          assistantManagers={activeStore.assistantManagers}
          products={activeStore.products}
          heldCarts={activeStore.heldCarts}
          sales={activeStore.sales}
          shifts={activeStore.shifts ?? []}
          approvals={activeStore.approvals ?? []}
          customers={activeStore.customers ?? []}
          creditEntries={activeStore.creditEntries ?? []}
          creditRepayments={activeStore.creditRepayments ?? []}
          itemRequests={activeStore.itemRequests ?? []}
          handoverNotes={activeStore.handoverNotes ?? []}
          currency={activeStore.storeConfig.currency}
          acceptedPaymentMethods={
            activeBranch.acceptedPaymentMethods ??
            activeStore.storeConfig.acceptedPaymentMethods
          }
          acceptedMomoProviders={
            activeBranch.acceptedMobileMoneyProviders ??
            activeStore.storeConfig.acceptedMobileMoneyProviders
          }
          receiptFooterMessage={activeStore.storeConfig.receiptFooterMessage}
          autoPrintReceipt={activeStore.storeConfig.autoPrintReceipt}
          showStoreContactOnReceipt={activeStore.storeConfig.showStoreContactOnReceipt}
          vatEnabled={activeStore.storeConfig.vatEnabled}
          vatRate={activeStore.storeConfig.vatRate}
          cameraScannerEnabled={cameraScannerEnabled}
          barcodeReaderEnabled={barcodeReaderEnabled}
          offlineQueuedCount={offlineQueuedCount}
          roleSubtitle="Assistant Mgr"
          headerCenter={assistantHeaderSwitcher}
          theme={preferences.theme}
          onChangeTheme={(theme) => onChangePreferences((p) => ({ ...p, theme }))}
          onLockTerminal={onSignOut}
          onHoldCart={handleHoldCart}
          onDiscardHeldCart={handleDiscardHeldCart}
          onCompleteSale={handleCompleteSale}
          onVerifyAuthorizerPin={verifyAuthorizerPin}
          onOpenShift={handleOpenShift}
          onCloseShift={handleCloseShift}
          onProcessVoidOrRefund={handleProcessVoidOrRefund}
          onSubmitApprovalRequest={handleSubmitApprovalRequest}
          onAddCustomer={handleAddCustomer}
          onRecordCreditRepayment={handleRecordCreditRepayment}
          onLinkProductBarcode={handleLinkProductBarcode}
          onAddProduct={handleAddProduct}
          onCreateItemRequest={handleCreateItemRequest}
          onAddHandoverNote={handleAddHandoverNote}
        />
      );
    }

    return (
      <AssistantManagerDashboard
        assistant={activeAssistant}
        branch={activeBranch}
        storeId={activeStore.id}
        products={activeStore.products}
        sales={activeStore.sales}
        workers={activeStore.workers}
        assistantManagers={activeStore.assistantManagers}
        shifts={activeStore.shifts ?? []}
        approvals={activeStore.approvals ?? []}
        customers={activeStore.customers ?? []}
        creditEntries={activeStore.creditEntries ?? []}
        creditRepayments={activeStore.creditRepayments ?? []}
        restockRequests={activeStore.restockRequests ?? []}
        itemRequests={activeStore.itemRequests ?? []}
        stockCounts={activeStore.stockCounts ?? []}
        handoverNotes={activeStore.handoverNotes ?? []}
        expenses={activeStore.expenses ?? []}
        currency={activeStore.storeConfig.currency}
        cameraScannerEnabled={cameraScannerEnabled}
        headerCenter={assistantHeaderSwitcher}
        theme={preferences.theme}
        onChangeTheme={(theme) => onChangePreferences((p) => ({ ...p, theme }))}
        onSignOut={onSignOut}
        onVerifyAuthorizerPin={verifyAuthorizerPin}
        onResolveApprovalRequest={handleResolveApprovalRequest}
        onProcessVoidOrRefund={handleProcessVoidOrRefund}
        onReviewShift={handleReviewShift}
        onAddExpense={handleAddExpense}
        onRestockProduct={handleRestockProduct}
        onSubmitRestockRequest={handleSubmitRestockRequest}
        onSubmitStockCount={handleSubmitStockCount}
        onUpdateItemRequestStatus={handleUpdateItemRequestStatus}
        onAddCustomer={handleAddCustomer}
        onRecordCreditRepayment={handleRecordCreditRepayment}
        onUpdateWorker={cloudStaff?.update ?? handleUpdateWorker}
        onAddHandoverNote={handleAddHandoverNote}
      />
    );
  }

  if (screen === 'manager' && activeStore && activeBranch) {
    if (managerOnTill) {
      const managerWorkerProfile: Worker = {
        id: activeStore.manager.id,
        fullName: activeStore.manager.fullName,
        branchId: activeBranch.id,
        role: 'Manager',
        pin: activeStore.manager.pin,
        status: 'Active',
      };
      return (
        <CashierRegister
          branch={activeBranch}
          worker={managerWorkerProfile}
          assistantManagers={activeStore.assistantManagers}
          products={activeStore.products}
          heldCarts={activeStore.heldCarts}
          sales={activeStore.sales}
          shifts={activeStore.shifts ?? []}
          approvals={activeStore.approvals ?? []}
          customers={activeStore.customers ?? []}
          creditEntries={activeStore.creditEntries ?? []}
          creditRepayments={activeStore.creditRepayments ?? []}
          itemRequests={activeStore.itemRequests ?? []}
          handoverNotes={activeStore.handoverNotes ?? []}
          currency={activeStore.storeConfig.currency}
          acceptedPaymentMethods={
            activeBranch.acceptedPaymentMethods ??
            activeStore.storeConfig.acceptedPaymentMethods
          }
          acceptedMomoProviders={
            activeBranch.acceptedMobileMoneyProviders ??
            activeStore.storeConfig.acceptedMobileMoneyProviders
          }
          receiptFooterMessage={activeStore.storeConfig.receiptFooterMessage}
          autoPrintReceipt={activeStore.storeConfig.autoPrintReceipt}
          showStoreContactOnReceipt={activeStore.storeConfig.showStoreContactOnReceipt}
          vatEnabled={activeStore.storeConfig.vatEnabled}
          vatRate={activeStore.storeConfig.vatRate}
          cameraScannerEnabled={cameraScannerEnabled}
          barcodeReaderEnabled={barcodeReaderEnabled}
          offlineQueuedCount={offlineQueuedCount}
          roleSubtitle="Manager"
          exitLabel="Back to Dashboard"
          theme={preferences.theme}
          onChangeTheme={(theme) => onChangePreferences((p) => ({ ...p, theme }))}
          onLockTerminal={() => setManagerOnTill(false)}
          onHoldCart={handleHoldCart}
          onDiscardHeldCart={handleDiscardHeldCart}
          onCompleteSale={handleCompleteSale}
          onVerifyAuthorizerPin={verifyAuthorizerPin}
          onOpenShift={handleOpenShift}
          onCloseShift={handleCloseShift}
          onProcessVoidOrRefund={handleProcessVoidOrRefund}
          onSubmitApprovalRequest={handleSubmitApprovalRequest}
          onAddCustomer={handleAddCustomer}
          onRecordCreditRepayment={handleRecordCreditRepayment}
          onLinkProductBarcode={handleLinkProductBarcode}
          onAddProduct={handleAddProduct}
          onCreateItemRequest={handleCreateItemRequest}
          onAddHandoverNote={handleAddHandoverNote}
        />
      );
    }

    return (
      <ManagerDashboard
        manager={activeStore.manager}
        assistantManager={activeAssistant}
        managerBranchId={activeBranch.id}
        managerOwnedStores={managerOwnedStores}
        activeStoreId={activeStore.id}
        storeConfig={activeStore.storeConfig}
        branches={activeStore.branches}
        assistantManagers={activeStore.assistantManagers}
        workers={activeStore.workers}
        products={activeStore.products}
        sales={activeStore.sales}
        expenses={activeStore.expenses ?? []}
        shifts={activeStore.shifts ?? []}
        approvals={activeStore.approvals ?? []}
        restockRequests={activeStore.restockRequests ?? []}
        itemRequests={activeStore.itemRequests ?? []}
        stockCounts={activeStore.stockCounts ?? []}
        cameraScannerEnabled={cameraScannerEnabled}
        barcodeReaderEnabled={barcodeReaderEnabled}
        theme={preferences.theme}
        font={preferences.font}
        onChangeTheme={(theme) => onChangePreferences((p) => ({ ...p, theme }))}
        onChangeFont={(font) => onChangePreferences((p) => ({ ...p, font }))}
        onSelectOwnedStore={(storeId) => {
          const target = stores.find((s) => s.id === storeId);
          setActiveStoreId(storeId);
          setActiveBranchId(target?.branches[0]?.id ?? null);
        }}
        onExitToTerminal={onSignOut}
        onOpenTill={() => setManagerOnTill(true)}
        onAddWorker={cloudStaff?.add ?? handleAddWorker}
        onUpdateWorker={cloudStaff?.update ?? handleUpdateWorker}
        onAddProduct={handleAddProduct}
        onUpdateProduct={handleUpdateProduct}
        onRestockProduct={handleRestockProduct}
        onAddExpense={handleAddExpense}
        onResetDemoData={handleResetDemoDataDefault}
        onDeleteStore={onDeleteStore}
        onUpdateStorePaymentMethods={handleUpdateStorePaymentMethods}
        onUpdateStoreDetails={handleUpdateStoreDetails}
        onUpdateStoreCheckoutRules={handleUpdateStoreCheckoutRules}
        onUpdateStoreHardwareSetup={handleUpdateStoreHardwareSetup}
        onUpdateManagerSecurity={handleUpdateManagerSecurity}
        isCloudMode={isCloudAuthoritative}
        onUpdateManagerProfile={onUpdateManagerProfile}
        onAddBranchToStore={onAddBranchToStore}
        onOpenLocalPreview={onOpenLocalPreview}
        onRegisterNewStore={handleRegisterNewStoreFromDashboard}
        onAssignAssistantManagers={cloudStaff?.assignAssistants ?? handleAssignAssistantManagers}
        onChangeEmail={onChangeEmail}
        onChangePassword={onChangePassword}
        managerAvatarKey={managerAvatarKey}
        onChangeAvatar={onChangeAvatar}
        onUpdateStoreTarget={handleUpdateStoreTarget}
        onVerifyAuthorizerPin={verifyAuthorizerPin}
        onResolveApprovalRequest={handleResolveApprovalRequest}
        onProcessVoidOrRefund={handleProcessVoidOrRefund}
        onResolveRestockRequest={handleResolveRestockRequest}
        onResolveStockCount={handleResolveStockCount}
        onUpdateItemRequestStatus={handleUpdateItemRequestStatus}
      />
    );
  }

  return (
    <>
      {localPreviewBar}
      <LoginScreen
        stores={stores}
        initialTab={loginRoleTab}
        cloudAuth={loginCloudAuth}
        onUnlockWorker={handleUnlockWorker}
        onUnlockManager={handleUnlockManager}
        onGoToSignup={(prefillGoogleEmail) => {
          setRegisteringUnderManager(false);
          setSignupGoogleEmail(prefillGoogleEmail);
          setScreen('signup');
        }}
      />
    </>
  );
}

function LocalPosApp({
  preferences,
  onChangePreferences,
  showCloudReturnBar,
  onReturnToCloud,
}: {
  preferences: AppPreferences;
  onChangePreferences: React.Dispatch<React.SetStateAction<AppPreferences>>;
  showCloudReturnBar: boolean;
  onReturnToCloud: () => void;
}) {
  const auth = useAuth();
  const [persisted, setPersisted] = useState<PersistedState>(() => loadInitialState());
  const [screen, setScreen] = useState<AppScreen>(() =>
    persisted.lastRegisteredStoreId ? 'lock' : 'signup'
  );
  const [loginRoleTab, setLoginRoleTab] = useState<'worker' | 'manager'>('worker');
  const [activeStoreId, setActiveStoreId] = useState<string | null>(null);
  const [activeBranchId, setActiveBranchId] = useState<string | null>(null);
  const [activeWorkerId, setActiveWorkerId] = useState<string | null>(null);
  const [activeAssistant, setActiveAssistant] = useState<AssistantManager | null>(null);
  const [assistantPage, setAssistantPage] = useState<'checkout' | 'dashboard'>('checkout');
  const [managerOnTill, setManagerOnTill] = useState(false);
  const [registeringUnderManager, setRegisteringUnderManager] = useState(false);
  const [signupGoogleEmail, setSignupGoogleEmail] = useState<string | undefined>(
    undefined
  );

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...persisted, authoritative: false })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [persisted]);

  useEffect(() => {
    const syncOfflineSales = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      setPersisted((prev) => {
        const hasAnyQueued = prev.stores.some(
          (s) => (s.offlineQueue?.length ?? 0) > 0 || s.sales.some((sa) => sa.offlineQueued)
        );
        if (!hasAnyQueued) return prev;
        return {
          ...prev,
          stores: prev.stores.map((s) => ({
            ...s,
            sales: s.sales.map((sa) =>
              sa.offlineQueued ? { ...sa, offlineQueued: false } : sa
            ),
            offlineQueue: [],
          })),
        };
      });
    };
    window.addEventListener('online', syncOfflineSales);
    syncOfflineSales();
    return () => window.removeEventListener('online', syncOfflineSales);
  }, []);

  const updateStores = useCallback(
    (updater: (prev: StoreWorkspace[]) => StoreWorkspace[]) => {
      setPersisted((prev) => ({
        ...prev,
        stores: updater(prev.stores),
      }));
    },
    []
  );

  const handleCompleteSignup = (payload: ManagerSignupPayload) => {
    const storeId = createUniqueId('store');
    const newStore = buildNewStoreWorkspace(payload, storeId);
    const branch1Id = newStore.branches[0]?.id ?? `${storeId}-branch-1`;

    setPersisted((prev) => {
      const updatedExisting = prev.stores.map((st) => {
        const assignment = payload.assistantAssignments?.find(
          (a) => a.storeId === st.id
        );
        if (!assignment) return st;
        const asstRecord: AssistantManager = {
          id: createUniqueId(`${st.id}-asst`),
          ...(assignment.workerId ? { workerId: assignment.workerId } : {}),
          fullName: assignment.fullName,
          contact: assignment.contact,
          pin: assignment.pin,
          branchId: assignment.branchId || st.branches[0]?.id || '',
        };
        return {
          ...st,
          assistantManagers: [asstRecord],
        };
      });

      return {
        stores: [...updatedExisting, newStore],
        lastRegisteredStoreId: storeId,
      };
    });

    if (registeringUnderManager) {
      setRegisteringUnderManager(false);
    }
    setSignupGoogleEmail(undefined);
    setActiveStoreId(storeId);
    setActiveBranchId(branch1Id);
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setScreen('manager');
  };

  const handleGoToSignIn = () => {
    setRegisteringUnderManager(false);
    setSignupGoogleEmail(undefined);
    setLoginRoleTab('worker');
    setScreen('lock');
  };

  const handleSignOut = () => {
    setRegisteringUnderManager(false);
    setManagerOnTill(false);
    setActiveStoreId(null);
    setActiveBranchId(null);
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setAssistantPage('checkout');
    setLoginRoleTab('worker');
    setScreen('lock');
    if (auth.session) {
      void auth.signOut().catch(() => {
        // Handled when returning to cloud workspace.
      });
    }
  };

  const handleDeleteStore = (storeId: string) => {
    const target = persisted.stores.find((s) => s.id === storeId);
    if (!target) return;
    const mgrContact = target.manager.contact.trim().toLowerCase();
    const remainingAll = persisted.stores.filter((s) => s.id !== storeId);
    const remainingOwned = remainingAll.filter(
      (s) => s.manager.contact.trim().toLowerCase() === mgrContact
    );

    if (remainingOwned.length > 0) {
      const nextStore = remainingOwned[0];
      setPersisted({
        stores: remainingAll,
        lastRegisteredStoreId: nextStore.id,
      });
      if (activeStoreId === storeId || !activeStoreId) {
        setActiveStoreId(nextStore.id);
        setActiveBranchId(nextStore.branches[0]?.id ?? null);
      }
      return;
    }

    if (remainingAll.length > 0) {
      setPersisted({
        stores: remainingAll,
        lastRegisteredStoreId: remainingAll[0].id,
      });
      handleSignOut();
      return;
    }

    setPersisted({
      stores: [],
      lastRegisteredStoreId: null,
    });
    setManagerOnTill(false);
    setRegisteringUnderManager(false);
    setActiveStoreId(null);
    setActiveBranchId(null);
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setScreen('signup');
  };

  const localPreviewBar = showCloudReturnBar ? (
    <div
      role="region"
      aria-label="Local demo workspace notice"
      data-testid="local-preview-banner"
      className="no-print sticky top-0 z-40 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#141416] px-4 py-2 text-xs text-[#E5E5EA]"
    >
      <span>
        Local demo preview &mdash; stored only in this browser and not authoritative.
      </span>
      <button
        type="button"
        onClick={onReturnToCloud}
        className="rounded-lg bg-[#0A84FF] px-3 py-1 font-semibold text-white transition hover:bg-[#0077ED]"
      >
        Return to Manager Account
      </button>
    </div>
  ) : null;

  return (
    <PosWorkspaceShell
      stores={persisted.stores}
      updateStores={updateStores}
      preferences={preferences}
      onChangePreferences={onChangePreferences}
      screen={screen}
      setScreen={setScreen}
      loginRoleTab={loginRoleTab}
      setLoginRoleTab={setLoginRoleTab}
      activeStoreId={activeStoreId}
      setActiveStoreId={setActiveStoreId}
      activeBranchId={activeBranchId}
      setActiveBranchId={setActiveBranchId}
      activeWorkerId={activeWorkerId}
      setActiveWorkerId={setActiveWorkerId}
      activeAssistant={activeAssistant}
      setActiveAssistant={setActiveAssistant}
      assistantPage={assistantPage}
      setAssistantPage={setAssistantPage}
      managerOnTill={managerOnTill}
      setManagerOnTill={setManagerOnTill}
      registeringUnderManager={registeringUnderManager}
      setRegisteringUnderManager={setRegisteringUnderManager}
      signupGoogleEmail={signupGoogleEmail}
      setSignupGoogleEmail={setSignupGoogleEmail}
      localPreviewBar={localPreviewBar}
      onCompleteSignup={handleCompleteSignup}
      onGoToSignIn={handleGoToSignIn}
      onSignOut={handleSignOut}
      onDeleteStore={handleDeleteStore}
    />
  );
}

/**
 * A worker signed in on a device where no manager is signed in. Store, branch
 * and staff come from the worker session; till data (products, sales, shifts)
 * stays on this device until it moves to the database in the next slice.
 */
function WorkerTerminal({
  stored,
  preferences,
  onChangePreferences,
  onLock,
  onApproveWithStaffPin,
}: {
  stored: StoredWorkerSession;
  preferences: AppPreferences;
  onChangePreferences: React.Dispatch<React.SetStateAction<AppPreferences>>;
  onLock: () => void;
  onApproveWithStaffPin: PosWorkspaceShellProps['onApproveWithStaffPin'];
}) {
  const session = stored.session;
  const storeId = session.store?.id ?? '';
  const branchId = session.branch?.id ?? '';
  const workerId = session.worker?.id ?? '';
  const overlayKey = `terminal_${storeId}`;
  const { notifyError } = useLoading();

  const dto = useMemo<ManagerWorkspaceDto>(
    () => ({
      authoritative: true,
      user: { id: 'terminal', email: '', emailVerified: true, signInProvider: null, lastSignInAt: null },
      profile: null,
      memberships: [],
      businesses: [],
      stores: [
        {
          id: storeId,
          businessId: session.businessId ?? '',
          storeName: session.store?.storeName ?? 'Store',
          currency: session.store?.currency ?? 'UGX',
          inactivityLockMinutes: session.store?.inactivityLockMinutes ?? DEFAULT_LOCK_MINUTES,
          status: 'active',
        },
      ],
      branches: [
        {
          id: branchId,
          businessId: session.businessId ?? '',
          storeId,
          name: session.branch?.name ?? 'Branch',
          location: session.branch?.location ?? '',
          phone: null,
          isPrimary: true,
          status: 'active',
        },
      ],
      onboardingComplete: true,
      staffByStore: {
        [storeId]: [
          {
            id: workerId,
            businessId: session.businessId ?? '',
            storeId,
            branchId,
            fullName: session.worker?.fullName ?? 'Staff',
            role: session.worker?.role ?? 'cashier',
            status: 'active',
            contact: null,
            createdAt: '',
            updatedAt: '',
          },
        ],
      },
    }),
    [session, storeId, branchId, workerId]
  );

  const syncStores = useMemo(
    () => [{ id: storeId, branches: [{ id: branchId, name: session.branch?.name ?? '' }] }],
    [storeId, branchId, session.branch?.name]
  );
  const { overlay, updateStores, sell } = useStoreData({
    storageKey: overlayKey,
    stores: syncStores,
    activeStoreId: storeId,
    toStores: (o) => mapWorkspaceDtoToStoreWorkspaces(dto, o).stores,
    auth: { kind: 'worker', workerId },
    managerId: null,
    readAs: 'worker',
    notifyError,
  });
  const stores = useMemo(() => mapWorkspaceDtoToStoreWorkspaces(dto, overlay).stores, [dto, overlay]);

  const isAssistant = session.worker?.role === 'assistant_manager';
  const [screen, setScreenRaw] = useState<AppScreen>(isAssistant ? 'assistant' : 'worker');
  const setScreen: React.Dispatch<React.SetStateAction<AppScreen>> = useCallback(
    (next) => {
      setScreenRaw((curr) => {
        const value = typeof next === 'function' ? next(curr) : next;
        if (value === 'worker' || value === 'assistant') return value;
        onLock();
        return curr;
      });
    },
    [onLock]
  );
  const [loginRoleTab, setLoginRoleTab] = useState<'worker' | 'manager'>('worker');
  const [activeStoreId, setActiveStoreId] = useState<string | null>(storeId);
  const [activeBranchId, setActiveBranchId] = useState<string | null>(branchId);
  const [activeWorkerId, setActiveWorkerId] = useState<string | null>(workerId);
  const [activeAssistant, setActiveAssistant] = useState<AssistantManager | null>(
    () => (isAssistant ? stores[0]?.assistantManagers?.[0] ?? null : null)
  );
  const [assistantPage, setAssistantPage] = useState<'checkout' | 'dashboard'>('checkout');
  const [managerOnTill, setManagerOnTill] = useState(false);
  const [registeringUnderManager, setRegisteringUnderManager] = useState(false);
  const [signupGoogleEmail, setSignupGoogleEmail] = useState<string | undefined>(undefined);

  return (
    <PosWorkspaceShell
      stores={stores}
      updateStores={updateStores}
      preferences={preferences}
      onChangePreferences={onChangePreferences}
      screen={screen}
      setScreen={setScreen}
      loginRoleTab={loginRoleTab}
      setLoginRoleTab={setLoginRoleTab}
      activeStoreId={activeStoreId}
      setActiveStoreId={setActiveStoreId}
      activeBranchId={activeBranchId}
      setActiveBranchId={setActiveBranchId}
      activeWorkerId={activeWorkerId}
      setActiveWorkerId={setActiveWorkerId}
      activeAssistant={activeAssistant}
      setActiveAssistant={setActiveAssistant}
      assistantPage={assistantPage}
      setAssistantPage={setAssistantPage}
      managerOnTill={managerOnTill}
      setManagerOnTill={setManagerOnTill}
      registeringUnderManager={registeringUnderManager}
      setRegisteringUnderManager={setRegisteringUnderManager}
      signupGoogleEmail={signupGoogleEmail}
      setSignupGoogleEmail={setSignupGoogleEmail}
      onCompleteSignup={async () => {}}
      onGoToSignIn={onLock}
      onSignOut={onLock}
      isCloudAuthoritative={true}
      onApproveWithStaffPin={onApproveWithStaffPin}
      onCloudSell={sell}
    />
  );
}

function CloudPosApp({
  preferences,
  onChangePreferences,
  onOpenLocalPreview,
}: {
  preferences: AppPreferences;
  onChangePreferences: React.Dispatch<React.SetStateAction<AppPreferences>>;
  onOpenLocalPreview?: () => void;
}) {
  const auth = useAuth();
  const { withLoading, notifySuccess, notifyError } = useLoading();

  // Signed-out original navigation: defaults to original LoginScreen ('lock'), or ManagerSetupScreen ('signup')
  const [cloudAuthScreen, setCloudAuthScreen] = useState<'lock' | 'signup'>('lock');
  const [lastAttemptedEmail, setLastAttemptedEmail] = useState('');

  // Authoritative workspace loaded strictly from /api/manager/workspace
  const [workspace, setWorkspace] = useState<ManagerWorkspaceDto | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<{
    message: string;
    retryable: boolean;
    status: number;
    code?: string;
  } | null>(null);

  // Scoped browser-local operational overlay keyed by verified user.id + store UUID (never pos_multi_store_state_v3)
  const [workerSession, setWorkerSession] = useState<StoredWorkerSession | null>(() =>
    loadWorkerSession()
  );

  // Onboarding & store-creation recovery + idempotency state
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [onboardingRecovery, setOnboardingRecovery] =
    useState<OnboardingRecoveryDto | null>(null);
  const [registerStoreError, setRegisterStoreError] = useState<string | null>(null);
  const onboardingDraftKey = useStableDraftKey('onboard');
  const businessDraftKey = useStableDraftKey('biz');
  const storeDraftKey = useStableDraftKey('store');
  const branchDraftKey = useStableDraftKey('branch');

  // Original UI navigation state inside authenticated POS runtime
  const [screen, setScreen] = useState<AppScreen>('manager');
  const [loginRoleTab, setLoginRoleTab] = useState<'worker' | 'manager'>('manager');
  const [activeStoreId, setActiveStoreId] = useState<string | null>(null);
  const [activeBranchId, setActiveBranchId] = useState<string | null>(null);
  const [activeWorkerId, setActiveWorkerId] = useState<string | null>(null);
  const [activeAssistant, setActiveAssistant] = useState<AssistantManager | null>(null);
  const [assistantPage, setAssistantPage] = useState<'checkout' | 'dashboard'>('checkout');
  const [managerOnTill, setManagerOnTill] = useState(false);
  const [registeringUnderManager, setRegisteringUnderManager] = useState(false);
  const [signupGoogleEmail, setSignupGoogleEmail] = useState<string | undefined>(
    undefined
  );

  const workspaceRequestSeqRef = useRef(0);
  const activeUserId = auth.user?.id ?? null;
  const activeEmailVerified = auth.emailVerified;

  // Products, sales, shifts... read from and written to the database.
  const syncStores = useMemo(
    () =>
      (workspace?.stores ?? []).map((s) => ({
        id: s.id,
        branches: (workspace?.branches ?? []).filter((b) => b.storeId === s.id).map((b) => ({ id: b.id, name: b.name })),
      })),
    [workspace?.stores, workspace?.branches]
  );
  const onWorkerScreen = screen === 'worker' || screen === 'assistant';
  const sessionWorkerId = workerSession?.session.worker?.id;
  const storeAuth = useMemo<OpAuth | null>(
    () =>
      onWorkerScreen && sessionWorkerId
        ? { kind: 'worker', workerId: sessionWorkerId }
        : activeUserId
          ? { kind: 'manager', userId: activeUserId }
          : null,
    [onWorkerScreen, sessionWorkerId, activeUserId]
  );
  const {
    overlay: opsOverlay,
    setOverlay: setOpsOverlay,
    updateStores: updateCloudStores,
    sell: sellInCloud,
    sync: storeSync,
  } = useStoreData({
    storageKey: activeUserId,
    stores: syncStores,
    activeStoreId,
    toStores: (o) => (workspace ? mapWorkspaceDtoToStoreWorkspaces(workspace, o).stores : []),
    auth: storeAuth,
    managerId: activeUserId,
    readAs: 'manager',
    notifyError,
  });

  useEffect(() => {
    if (!activeUserId) {
      setOnboardingError(null);
      setOnboardingRecovery(null);
      setRegisterStoreError(null);
      setActiveStoreId(null);
      setActiveBranchId(null);
      setActiveWorkerId(null);
      setActiveAssistant(null);
      setManagerOnTill(false);
      setRegisteringUnderManager(false);
      setScreen('manager');
      return;
    }
    setOnboardingError(null);
    setOnboardingRecovery(null);
    setRegisterStoreError(null);
    if (isDeviceLockedForStaff(activeUserId)) {
      setLoginRoleTab('worker');
      setScreen('lock');
    }
  }, [activeUserId]);

  const loadWorkspace = useCallback(
    async (options?: {
      forceRefreshToken?: boolean;
      mode?: 'bar' | 'blocking';
      label?: string;
    }) => {
      const seq = ++workspaceRequestSeqRef.current;
      setWorkspaceLoading(true);
      setWorkspaceError(null);
      try {
        let snapshot = await withLoading(
          () => fetchManagerWorkspace(Boolean(options?.forceRefreshToken)),
          {
            mode: options?.mode ?? 'blocking',
            label: options?.label ?? 'Verifying your account...',
          }
        );
        if (seq !== workspaceRequestSeqRef.current) return;
        // Staff kept only in this browser (older versions, or just typed at sign-up)
        // are created in the database once, then removed from the browser.
        try {
          const moved = await withLoading(() => pushLegacyStaffToCloud(snapshot.user.id, snapshot), {
            mode: 'bar',
            label: 'Saving your staff...',
          });
          if (moved) snapshot = await fetchManagerWorkspace();
        } catch {
          // Kept in the local backup; retried on the next load.
        }
        if (seq !== workspaceRequestSeqRef.current) return;
        setWorkspace(snapshot);
        if (snapshot.stores.length > 0) {
          setActiveStoreId((current) =>
            current && snapshot.stores.some((s) => s.id === current)
              ? current
              : snapshot.stores[0].id
          );
        } else {
          setActiveStoreId(null);
        }
      } catch (error) {
        if (seq !== workspaceRequestSeqRef.current) return;
        const status = error instanceof ManagerApiError ? error.status : 0;
        const retryable = error instanceof ManagerApiError ? error.retryable : true;
        const message =
          error instanceof Error && error.message.trim().length > 0
            ? error.message
            : 'Unable to load your manager workspace from the server.';
        const code = error instanceof ManagerApiError ? error.code : undefined;
        setWorkspaceError({ message, retryable, status, code });
      } finally {
        if (seq === workspaceRequestSeqRef.current) {
          setWorkspaceLoading(false);
        }
      }
    },
    [withLoading]
  );

  useEffect(() => {
    if (!auth.isAuthReady) return;
    if (!activeUserId || !activeEmailVerified) {
      workspaceRequestSeqRef.current += 1;
      setWorkspace(null);
      setWorkspaceError(null);
      setWorkspaceLoading(false);
      return;
    }
    void loadWorkspace({
      mode: 'blocking',
      label: 'Verifying your account...',
    });
  }, [auth.isAuthReady, activeUserId, activeEmailVerified, loadWorkspace]);

  const mappedWorkspace = useMemo(() => {
    if (!workspace) return null;
    return mapWorkspaceDtoToStoreWorkspaces(workspace, opsOverlay);
  }, [workspace, opsOverlay]);

  // Hand the device to staff: keep the manager's cloud session, show the worker sign-in screen.
  const handleLockDeviceForStaff = useCallback(() => {
    if (activeUserId) setDeviceLockedForStaff(activeUserId, true);
    setManagerOnTill(false);
    setRegisteringUnderManager(false);
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setAssistantPage('checkout');
    setLoginRoleTab('worker');
    setScreen('lock');
  }, [activeUserId]);

  const handleUnlockDeviceForManager = useCallback(() => {
    if (activeUserId) setDeviceLockedForStaff(activeUserId, false);
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setManagerOnTill(false);
    setScreen('manager');
  }, [activeUserId]);

  const handleCloudSignOut = useCallback(async () => {
    if (activeUserId) setDeviceLockedForStaff(activeUserId, false);
    await withLoading(
      async () => {
        await auth.signOut();
      },
      { mode: 'blocking', label: 'Signing out...' }
    );
    setWorkspace(null);
    setWorkspaceError(null);
    setOnboardingRecovery(null);
    setOnboardingError(null);
    setRegisterStoreError(null);
    setManagerOnTill(false);
    setRegisteringUnderManager(false);
    setActiveStoreId(null);
    setActiveBranchId(null);
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setCloudAuthScreen('lock');
  }, [auth, withLoading, activeUserId]);

  const handleResendVerification = useCallback(
    async (email: string) => {
      await withLoading(() => auth.resendVerificationEmail(email), {
        mode: 'bar',
        label: 'Sending verification email...',
      });
      notifySuccess(`Verification email sent to ${email}`);
    },
    [auth, withLoading, notifySuccess]
  );

  const handleCheckVerification = useCallback(async () => {
    return withLoading(
      async () => {
        const refreshed = await auth.refreshSession();
        const verified = Boolean(
          refreshed?.user && isManagerEmailVerified(refreshed.user)
        );
        if (verified) {
          await auth.verifySession(true);
        }
        return verified;
      },
      { mode: 'blocking', label: 'Checking verification status...' }
    );
  }, [auth, withLoading]);

  const handleCloudOnboardingSubmit = async (
    payload: ManagerSignupPayload,
    cloudMeta?: ManagerSetupCloudMeta
  ) => {
    if (!activeUserId) return;
    setOnboardingError(null);
    const onboardingPayload = mapSignupPayloadToOnboardingPayload(
      payload,
      cloudMeta?.businessName
    );
    const fingerprint = JSON.stringify(onboardingPayload);
    const idemKey = onboardingDraftKey.getKeyForFingerprint(fingerprint);

    try {
      const result = await withLoading(
        () => submitManagerOnboarding(onboardingPayload, idemKey),
        { mode: 'blocking', label: 'Setting up your store workspace...' }
      );
      await withLoading(() => setManagerPin(payload.pin.trim()), {
        mode: 'blocking',
        label: 'Securing manager PIN...',
      });
      onboardingDraftKey.resetKey();
      setOnboardingRecovery(null);
      setOnboardingError(null);

      const initialOps = buildInitialStoreOpsFromSignup(
        payload,
        result.store,
        result.branches
      );
      queueStaffForCloud(activeUserId, result.store.id, {
        workers: initialOps.workers ?? [],
        assistantManagers: initialOps.assistantManagers ?? [],
      });
      setOpsOverlay((prevOverlay) => {
        const nextOverlay: CloudOpsOverlay = {
          stores: {
            ...prevOverlay.stores,
            [result.store.id]: initialOps,
          },
        };
        saveCloudOpsOverlay(activeUserId, nextOverlay);
        return nextOverlay;
      });
      // The sign-up device was just verified with the emailed code: approve it.
      void bootstrapThisDevice();
      writeManagerLastActive(activeUserId);

      setWorkspace({
        authoritative: true,
        user: workspace?.user ?? {
          id: activeUserId,
          email: auth.user?.email ?? '',
          emailVerified: true,
          signInProvider: null,
          lastSignInAt: null,
        },
        profile: result.workspace.profile,
        memberships: result.workspace.memberships,
        businesses: result.workspace.businesses,
        stores: result.workspace.stores,
        branches: result.workspace.branches,
        onboardingComplete: result.workspace.onboardingComplete,
        pinConfigured: true,
      });
      setActiveStoreId(result.store.id);
      setActiveBranchId(result.branches[0]?.id ?? null);
      setActiveWorkerId(null);
      setActiveAssistant(null);
      setScreen('manager');
      notifySuccess(
        `${result.business.name} and ${result.store.storeName} are ready.`
      );
      void loadWorkspace({ mode: 'bar', label: 'Saving your staff...' });
    } catch (error) {
      if (error instanceof ManagerApiError && error.recovery) {
        setOnboardingRecovery(error.recovery);
      }
      const message =
        error instanceof Error
          ? error.message
          : 'Setup could not be completed. Please retry safely.';
      setOnboardingError(message);
      throw error;
    }
  };

  const handleCloudAddStoreSubmit = async (
    payload: ManagerSignupPayload,
    cloudMeta?: ManagerSetupCloudMeta
  ) => {
    if (!activeUserId || !workspace) return;
    setRegisterStoreError(null);

    try {
      let targetBusinessId =
        cloudMeta?.businessSelectionMode === 'existing'
          ? cloudMeta.existingBusinessId ?? ''
          : '';
      if (!targetBusinessId) {
        const cleanBizName =
          cloudMeta?.businessName?.trim() || payload.storeName.trim();
        const bizKey = businessDraftKey.getKeyForFingerprint(
          JSON.stringify({ name: cleanBizName })
        );
        const bizRes = await withLoading(
          () => createManagerBusiness({ name: cleanBizName }, bizKey),
          { mode: 'blocking', label: 'Creating business...' }
        );
        targetBusinessId = bizRes.business.id;
        businessDraftKey.resetKey();
      }

      const storePayload = mapSignupPayloadToCreateStorePayload(payload);
      const storeKey = storeDraftKey.getKeyForFingerprint(
        JSON.stringify({ businessId: targetBusinessId, ...storePayload })
      );
      const storeRes = await withLoading(
        () => createManagerStore(targetBusinessId, storePayload, storeKey),
        { mode: 'blocking', label: 'Creating store...' }
      );
      storeDraftKey.resetKey();

      const extraBranchPayloads = mapExtraBranchesToCreatePayloads(payload);
      const createdExtraBranches: BranchDto[] = [];
      for (const brPayload of extraBranchPayloads) {
        const brRes = await withLoading(
          () =>
            createManagerBranch(
              targetBusinessId,
              storeRes.store.id,
              brPayload,
              generateIdempotencyKey('branch')
            ),
          { mode: 'blocking', label: `Adding branch ${brPayload.name}...` }
        );
        createdExtraBranches.push(brRes.branch);
      }

      const freshWorkspace = await withLoading(
        () => fetchManagerWorkspace(),
        { mode: 'bar', label: 'Refreshing workspace...' }
      );
      const serverStoreBranches = freshWorkspace.branches.filter(
        (b) => b.storeId === storeRes.store.id
      );
      const initialOps = buildInitialStoreOpsFromSignup(
        payload,
        storeRes.store,
        serverStoreBranches.length > 0 ? serverStoreBranches : createdExtraBranches
      );
      queueStaffForCloud(activeUserId, storeRes.store.id, {
        workers: initialOps.workers ?? [],
        assistantManagers: initialOps.assistantManagers ?? [],
      });
      for (const assignment of payload.assistantAssignments ?? []) {
        if (assignment.storeId === 'NEW_STORE' || !/^\d{4}$/.test(assignment.pin)) continue;
        queueStaffForCloud(activeUserId, assignment.storeId, {
          workers: [],
          assistantManagers: [
            {
              id: createUniqueId(`${assignment.storeId}-asst`),
              ...(assignment.workerId ? { workerId: assignment.workerId } : {}),
              fullName: assignment.fullName,
              contact: assignment.contact,
              pin: assignment.pin,
              branchId: assignment.branchId,
            },
          ],
        });
      }

      setOpsOverlay((prevOverlay) => {
        const updatedStores: Record<string, CloudOpsStoreOverlay> = {
          ...prevOverlay.stores,
          [storeRes.store.id]: initialOps,
        };
        for (const assignment of payload.assistantAssignments ?? []) {
          const stOverlay = updatedStores[assignment.storeId];
          if (!stOverlay) continue;
          updatedStores[assignment.storeId] = {
            ...stOverlay,
            assistantManagers: [
              {
                id: createUniqueId(`${assignment.storeId}-asst`),
                ...(assignment.workerId ? { workerId: assignment.workerId } : {}),
                fullName: assignment.fullName,
                contact: assignment.contact,
                pin: assignment.pin,
                branchId: assignment.branchId,
              },
            ],
          };
        }
        const nextOverlay: CloudOpsOverlay = {
          ...prevOverlay,
          stores: updatedStores,
        };
        saveCloudOpsOverlay(activeUserId, nextOverlay);
        return nextOverlay;
      });

      setWorkspace(freshWorkspace);
      setRegisteringUnderManager(false);
      setActiveStoreId(storeRes.store.id);
      setActiveBranchId(serverStoreBranches[0]?.id ?? null);
      setScreen('manager');
      notifySuccess(`Store "${storeRes.store.storeName}" is ready.`);
      void loadWorkspace({ mode: 'bar', label: 'Saving your staff...' });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to create store. Please retry.';
      setRegisterStoreError(message);
      throw error;
    }
  };

  const handleCloudUpdateManagerProfile = async (patch: {
    displayName: string;
    phone?: string;
  }) => {
    const updated = await withLoading(
      () => updateManagerProfile(patch),
      { mode: 'bar', label: 'Saving manager profile...' }
    );
    setWorkspace((prev) => (prev ? { ...prev, profile: updated } : prev));
    notifySuccess('Manager profile updated');
  };

  const handleCloudAddBranchToStore = async (
    storeId: string,
    branch: { name: string; location: string; phone?: string }
  ) => {
    const businessId = mappedWorkspace?.storeToBusinessMap[storeId];
    if (!businessId) {
      throw new Error('Unable to resolve the parent business for this store.');
    }
    const branchPayload: CreateBranchPayload = {
      name: branch.name.trim(),
      location: branch.location.trim(),
      ...(branch.phone?.trim() ? { phone: branch.phone.trim() } : {}),
      isPrimary: false,
    };
    const key = branchDraftKey.getKeyForFingerprint(
      JSON.stringify({ businessId, storeId, ...branchPayload })
    );
    const result = await withLoading(
      () => createManagerBranch(businessId, storeId, branchPayload, key),
      { mode: 'bar', label: 'Adding branch...' }
    );
    branchDraftKey.resetKey();
    setWorkspace((prev) =>
      prev ? { ...prev, branches: [...prev.branches, result.branch] } : prev
    );
    notifySuccess(`Branch "${result.branch.name}" added`);
  };

  const handleCloudVerifyManagerPin = useCallback(
    async (pin: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      try {
        await verifyManagerPin(pin);
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error && error.message.trim().length > 0
              ? error.message
              : 'Incorrect Manager PIN.',
        };
      }
    },
    []
  );

  const handleCloudUpdateManagerSecurity = useCallback(
    async (patch: { pin?: string }) => {
      if (!patch.pin) return;
      await withLoading(() => setManagerPin(patch.pin!), {
        mode: 'bar',
        label: 'Updating override PIN...',
      });
      setWorkspace((prev) => (prev ? { ...prev, pinConfigured: true } : prev));
    },
    [withLoading]
  );

  const handleCloudResetStoreOps = (storeId: string) => {
    if (!activeUserId) return;
    setOpsOverlay((prevOverlay) => {
      const current = prevOverlay.stores[storeId] ?? {};
      const nextOverlay: CloudOpsOverlay = {
        ...prevOverlay,
        stores: {
          ...prevOverlay.stores,
          [storeId]: {
            ...current,
            sales: [],
            expenses: [],
            heldCarts: [],
            receiptCounter: 1001,
            shifts: [],
            approvals: [],
            customers: [],
            creditEntries: [],
            creditRepayments: [],
            restockRequests: [],
            itemRequests: [],
            stockCounts: [],
            handoverNotes: [],
            activityLog: [],
            offlineQueue: [],
          },
        },
      };
      saveCloudOpsOverlay(activeUserId, nextOverlay);
      return nextOverlay;
    });
  };

  // ---------------------------------------------------------------------------
  // Slice 2: worker sessions, manager reopen/idle PIN lock, device approval
  // ---------------------------------------------------------------------------
  // Reopening the app always asks the remembered worker for their PIN.
  const [workerLocked, setWorkerLocked] = useState<boolean>(() => Boolean(loadWorkerSession()));
  const [managerLocked, setManagerLocked] = useState(false);
  const [showChangeEmail, setShowChangeEmail] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [resetInProgress, setResetInProgress] = useState(false);
  const [noAccountEmail, setNoAccountEmail] = useState<string | null>(null);
  const [checkingGoogleSignIn, setCheckingGoogleSignIn] = useState(false);
  const [workerAvatarOptions, setWorkerAvatarOptions] = useState<string[] | null>(null);
  const [managerAvatarDismissed, setManagerAvatarDismissed] = useState(false);
  const [showManagerAvatarPicker, setShowManagerAvatarPicker] = useState(false);
  const freshLoginRef = useRef(LOADED_FROM_AUTH_CALLBACK);
  const sawSignedOutRef = useRef(false);
  const lockEvaluatedRef = useRef<string | null>(null);
  const bootstrapTriedRef = useRef(false);
  const appliedWorkerSessionRef = useRef<string | null>(null);

  // Check the remembered worker session with the server once.
  useEffect(() => {
    const stored = loadWorkerSession();
    if (!stored) return;
    let cancelled = false;
    fetchWorkerSession(stored.token)
      .then((info) => {
        if (cancelled) return;
        if (!info.valid) {
          clearWorkerSession();
          setWorkerSession(null);
          setWorkerLocked(false);
          return;
        }
        const next = { ...stored, session: info };
        saveWorkerSession(next);
        setWorkerSession(next);
      })
      .catch(() => {
        // Offline: keep it; the PIN is checked by the server when back online.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // A sign-in that happens during this page load is "fresh": no PIN that time.
  useEffect(() => {
    if (!auth.isAuthReady) return;
    if (!activeUserId) {
      sawSignedOutRef.current = true;
      lockEvaluatedRef.current = null;
      bootstrapTriedRef.current = false;
      setManagerLocked(false);
      return;
    }
    if (sawSignedOutRef.current) freshLoginRef.current = true;
  }, [auth.isAuthReady, activeUserId]);

  const lockMinutes = Math.max(
    1,
    workspace?.stores?.[0]?.inactivityLockMinutes ?? DEFAULT_LOCK_MINUTES
  );
  const managerOnScreen =
    Boolean(workspace?.onboardingComplete && workspace.pinConfigured) &&
    (screen === 'manager' || screen === 'signup');

  // Reopened after a while -> Manager PIN.
  useEffect(() => {
    if (!activeUserId || !workspace?.onboardingComplete || !workspace.pinConfigured) return;
    if (lockEvaluatedRef.current === activeUserId) return;
    lockEvaluatedRef.current = activeUserId;
    if (freshLoginRef.current) {
      freshLoginRef.current = false;
      writeManagerLastActive(activeUserId);
      return;
    }
    if (isDeviceLockedForStaff(activeUserId)) return;
    const last = readManagerLastActive(activeUserId);
    if (!last || Date.now() - last > lockMinutes * 60_000) setManagerLocked(true);
    else writeManagerLastActive(activeUserId);
  }, [activeUserId, workspace, lockMinutes]);

  // Idle on the manager screens -> Manager PIN.
  useEffect(() => {
    if (!activeUserId || managerLocked || !managerOnScreen) return;
    let lastWrite = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - lastWrite > 15_000) {
        lastWrite = now;
        writeManagerLastActive(activeUserId, now);
      }
    };
    onActivity();
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'wheel'];
    events.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));
    const timer = window.setInterval(() => {
      const last = readManagerLastActive(activeUserId);
      if (last && Date.now() - last > lockMinutes * 60_000) setManagerLocked(true);
    }, 15_000);
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, onActivity));
      window.clearInterval(timer);
    };
  }, [activeUserId, managerLocked, managerOnScreen, lockMinutes]);

  // Idle on the till -> worker PIN.
  useEffect(() => {
    if (!workerSession || workerLocked) return;
    const minutes = Math.max(1, workerSession.session.store?.inactivityLockMinutes ?? DEFAULT_LOCK_MINUTES);
    let lastWrite = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - lastWrite > 15_000) {
        lastWrite = now;
        touchWorkerSession();
      }
    };
    onActivity();
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'touchstart', 'wheel'];
    events.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));
    const timer = window.setInterval(() => {
      const current = loadWorkerSession();
      if (current && Date.now() - current.lastActiveAt > minutes * 60_000) setWorkerLocked(true);
    }, 15_000);
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, onActivity));
      window.clearInterval(timer);
    };
  }, [workerSession, workerLocked]);

  const handleWorkerSignedIn = useCallback((stored: StoredWorkerSession) => {
    appliedWorkerSessionRef.current = null;
    setWorkerSession(stored);
    setWorkerLocked(false);
  }, []);

  const handleWorkerSwitch = useCallback(async (sessionEnded = false) => {
    const stored = loadWorkerSession();
    const workerId = stored?.session.worker?.id;
    const unsent = () => readOutbox().filter((o) => o.auth.kind === 'worker' && o.auth.workerId === workerId).length;
    if (!sessionEnded && unsent() > 0) {
      await storeSync.flush();
      if (unsent() > 0) {
        notifyError(`${unsent()} change(s) by ${stored?.session.worker?.fullName ?? 'this worker'} are not sent yet. Connect to the internet, then switch.`);
        return;
      }
    }
    clearWorkerSession();
    setWorkerSession(null);
    setWorkerLocked(false);
    appliedWorkerSessionRef.current = null;
    setActiveWorkerId(null);
    setActiveAssistant(null);
    setLoginRoleTab('worker');
    setScreen('lock');
    if (stored) await signOutWorker(stored.token);
  }, [storeSync, notifyError]);

  const validateWorkerUnlock = useCallback(
    async (pin: string): Promise<{ ok: boolean; error?: string }> => {
      const stored = loadWorkerSession();
      if (!stored) return { ok: false, error: 'Pick your name and sign in again.' };
      try {
        const info = await unlockWorker(stored.token, pin);
        const next = { ...stored, session: info, lastActiveAt: Date.now() };
        saveWorkerSession(next);
        setWorkerSession(next);
        setWorkerLocked(false);
        return { ok: true };
      } catch (err) {
        const status = (err as { status?: number }).status;
        if (status === 401) void handleWorkerSwitch(true);
        return { ok: false, error: err instanceof Error ? err.message : 'Could not check the PIN.' };
      }
    },
    [handleWorkerSwitch]
  );

  const approveWithStaffPin = useCallback(async (pin: string) => {
    const stored = loadWorkerSession();
    if (!stored) {
      return { ok: false as const, error: 'Sign in as a worker to approve with a staff PIN.' };
    }
    try {
      const approver = await approveWithPin(stored.token, pin);
      return { ok: true as const, approver };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : 'PIN not accepted.' };
    }
  }, []);

  // Manager signed in on this device and a worker signs in: open their till.
  useEffect(() => {
    if (!workerSession || workerLocked || !mappedWorkspace) return;
    const sessionId = workerSession.session.sessionId ?? workerSession.token.slice(0, 12);
    if (appliedWorkerSessionRef.current === sessionId) return;
    const st = mappedWorkspace.stores.find((x) => x.id === workerSession.session.store?.id);
    if (!st) return;
    appliedWorkerSessionRef.current = sessionId;
    const wid = workerSession.session.worker?.id ?? null;
    const asst = st.assistantManagers?.find((a) => a.workerId === wid) ?? null;
    setActiveStoreId(st.id);
    setActiveBranchId(workerSession.session.branch?.id ?? null);
    setActiveWorkerId(wid);
    setActiveAssistant(asst);
    setAssistantPage('checkout');
    setScreen(asst ? 'assistant' : 'worker');
  }, [workerSession, workerLocked, mappedWorkspace]);

  const handleShellSignOut = useCallback(() => {
    if (workerSession && (screen === 'worker' || screen === 'assistant')) {
      setWorkerLocked(true);
      return;
    }
    handleLockDeviceForStaff();
  }, [workerSession, screen, handleLockDeviceForStaff]);

  // New device: a brand-new account approves its sign-up device automatically.
  useEffect(() => {
    if (workspaceError?.code !== 'DEVICE_NOT_VERIFIED' || bootstrapTriedRef.current) return;
    bootstrapTriedRef.current = true;
    void bootstrapThisDevice().then((ok) => {
      if (ok) {
        freshLoginRef.current = true;
        void loadWorkspace({ mode: 'blocking', label: 'Opening your store...' });
      }
    });
  }, [workspaceError, loadWorkspace]);

  // "Sign in with Google" but this Google email has no EPOS account.
  useEffect(() => {
    if (!workspace || !activeUserId) return;
    const intent = readGoogleIntent();
    if (!intent) return;
    clearGoogleIntent();
    if (intent !== 'signin' || workspace.profile) return;
    const email = workspace.user.email || auth.user?.email || '';
    setCheckingGoogleSignIn(true);
    void (async () => {
      await discardUnregisteredGoogleLogin();
      try {
        await auth.signOut();
      } catch {
        // already signed out locally
      }
      setNoAccountEmail(email);
      setCloudAuthScreen('lock');
      setCheckingGoogleSignIn(false);
    })();
  }, [workspace, activeUserId, auth]);

  const runStaffAction = useCallback(
    async (label: string, task: () => Promise<void>, success?: string) => {
      try {
        await withLoading(task, { mode: 'bar', label });
        await loadWorkspace({ mode: 'bar', label: 'Refreshing staff...' });
        if (success) notifySuccess(success);
      } catch (err) {
        notifyError(err instanceof Error ? err.message : 'Could not save the staff change.');
      }
    },
    [withLoading, loadWorkspace, notifySuccess, notifyError]
  );

  const cloudStaff = useMemo<NonNullable<PosWorkspaceShellProps['cloudStaff']>>(
    () => ({
      add: (worker) => {
        void runStaffAction(
          'Adding staff...',
          async () => {
            await createStaffMember({
              branchId: worker.branchId,
              fullName: worker.fullName.trim(),
              role: worker.role === 'Assistant Manager' ? 'assistant_manager' : 'cashier',
              pin: worker.pin,
            });
          },
          `${worker.fullName.trim()} added`
        );
      },
      update: (workerId, patch) => {
        void runStaffAction('Saving staff...', async () => {
          if (patch.pin && /^\d{4}$/.test(patch.pin)) await setStaffPin(workerId, patch.pin);
          const status =
            patch.status === 'Suspended' ? 'suspended' : patch.status === 'Active' ? 'active' : undefined;
          const role =
            patch.role === 'Assistant Manager'
              ? 'assistant_manager'
              : patch.role === 'Cashier'
                ? 'cashier'
                : undefined;
          if (patch.fullName !== undefined || status || role) {
            await updateStaffMember({
              workerId,
              ...(patch.fullName !== undefined ? { fullName: patch.fullName.trim() } : {}),
              ...(status ? { status } : {}),
              ...(role ? { role } : {}),
            });
          }
        });
      },
      assignAssistants: (assignments) => {
        void runStaffAction(
          'Saving assistant managers...',
          async () => {
            for (const a of assignments) {
              const store = mappedWorkspace?.stores.find((st) => st.id === a.storeId);
              // One assistant manager per store: demote the previous one.
              for (const prev of store?.assistantManagers ?? []) {
                if (prev.workerId && prev.workerId !== a.workerId) {
                  await updateStaffMember({ workerId: prev.workerId, role: 'cashier' });
                }
              }
              if (a.workerId && store?.workers.some((w) => w.id === a.workerId)) {
                await updateStaffMember({ workerId: a.workerId, role: 'assistant_manager', contact: a.contact });
                if (/^\d{4}$/.test(a.pin)) await setStaffPin(a.workerId, a.pin);
              } else {
                await createStaffMember({
                  branchId: a.branchId || store?.branches[0]?.id || '',
                  fullName: a.fullName.trim(),
                  role: 'assistant_manager',
                  contact: a.contact,
                  pin: a.pin,
                });
              }
            }
          },
          'Assistant manager saved'
        );
      },
    }),
    [runStaffAction, mappedWorkspace]
  );

  // First sign-in (or no icon yet): the worker picks a profile icon.
  const workerNeedsAvatar = Boolean(
    workerSession && !workerLocked && !workerSession.session.worker?.avatarKey
  );
  useEffect(() => {
    if (!workerNeedsAvatar || !workerSession || workerAvatarOptions) return;
    let cancelled = false;
    fetchWorkerAvatarOptions(workerSession.token)
      .then((options) => {
        if (!cancelled && options.length > 0) setWorkerAvatarOptions(options);
      })
      .catch(() => {
        // Offline: ask again next time.
      });
    return () => {
      cancelled = true;
    };
  }, [workerNeedsAvatar, workerSession, workerAvatarOptions]);

  const workerAvatarPicker =
    workerNeedsAvatar && workerSession && workerAvatarOptions ? (
      <AvatarPicker
        title={`Hi ${workerSession.session.worker?.fullName.split(' ')[0] ?? ''}, pick your icon`}
        subtitle="It shows next to your name when you sign in."
        options={workerAvatarOptions}
        onConfirm={async (key) => {
          try {
            const saved = await setWorkerAvatar(workerSession.token, key);
            const current = loadWorkerSession() ?? workerSession;
            const next: StoredWorkerSession = {
              ...current,
              session: {
                ...current.session,
                worker: current.session.worker ? { ...current.session.worker, avatarKey: saved } : current.session.worker,
              },
            };
            saveWorkerSession(next);
            setWorkerSession(next);
            setWorkerAvatarOptions(null);
          } catch (err) {
            // Someone just took that icon: refresh the choices.
            const fresh = await fetchWorkerAvatarOptions(workerSession.token).catch(() => null);
            if (fresh && fresh.length > 0) setWorkerAvatarOptions(fresh);
            throw err;
          }
        }}
      />
    ) : null;

  const workerLockOverlay =
    workerSession && workerLocked ? (
      <PinModal
        isOpen
        hideClose
        title={workerSession.session.worker?.fullName ?? 'Staff'}
        subtitle={`${
          workerSession.session.worker?.role === 'assistant_manager' ? 'Assistant Manager' : 'Cashier'
        } · ${workerSession.session.branch?.name ?? ''}`}
        avatarText={getInitials(workerSession.session.worker?.fullName ?? 'S')}
        avatar={
          workerSession.session.worker?.avatarKey ? (
            <AvatarIcon avatarKey={workerSession.session.worker.avatarKey} size={56} />
          ) : undefined
        }
        onValidatePin={validateWorkerUnlock}
        onClose={() => {}}
        footer={
          <button
            type="button"
            onClick={() => void handleWorkerSwitch()}
            className="text-xs font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors"
          >
            Not you? Switch worker
          </button>
        }
      />
    ) : null;

  // 1. Wait for Supabase auth hydration without loading local demo data
  if (!auth.isAuthReady) {
    return <TriangleSplash />;
  }

  // 2. Signed out -> Render original LoginScreen or original ManagerSetupScreen
  if (!auth.session || !auth.user) {
    if (cloudAuthScreen === 'signup') {
      return (
        <ManagerSetupScreen
          cloudAuth={{
            enabled: true,
            isAuthenticated: false,
            isEmailVerified: false,
            onSignUpWithPassword: async (input) => {
              const res = await withLoading(
                () => auth.signUpWithPassword(input),
                { mode: 'blocking', label: 'Creating manager account...' }
              );
              return {
                needsEmailConfirmation: res.needsEmailConfirmation,
                sessionEstablished: Boolean(res.session),
              };
            },
            onResendVerification: handleResendVerification,
            onGoogleSignUp: () => {
              setGoogleIntent('signup');
              return auth.signInWithGoogle();
            },
            onVerifyEmailCode: async (email, code) => {
              await withLoading(() => auth.verifyEmailCode(email, code, 'email'), {
                mode: 'blocking',
                label: 'Checking code...',
              });
              freshLoginRef.current = true;
            },
            onOpenLocalPreview,
          }}
          onCompleteSignup={handleCloudOnboardingSubmit}
          onGoToSignIn={() => setCloudAuthScreen('lock')}
        />
      );
    }

    if (workerSession) {
      return (
        <>
          <WorkerTerminal
            key={workerSession.token}
            stored={workerSession}
            preferences={preferences}
            onChangePreferences={onChangePreferences}
            onLock={() => setWorkerLocked(true)}
            onApproveWithStaffPin={approveWithStaffPin}
          />
          {workerLockOverlay}
          {workerAvatarPicker}
        </>
      );
    }

    return (
      <LoginScreen
        stores={[]}
        initialTab="worker"
        cloudAuth={{
          enabled: true,
          isAuthenticated: false,
          initialEmail: lastAttemptedEmail,
          onWorkerSignedIn: handleWorkerSignedIn,
          noAccountEmail,
          onDismissNoAccount: () => setNoAccountEmail(null),
          onRegisterWithGoogle: async () => {
            setNoAccountEmail(null);
            setGoogleIntent('signup');
            await auth.signInWithGoogle();
          },
          onRequestPasswordReset: async (email) => {
            await withLoading(() => auth.requestPasswordReset(email), {
              mode: 'bar',
              label: 'Sending reset code...',
            });
          },
          onResetPasswordWithCode: async (email, code, newPassword) => {
            setResetInProgress(true);
            try {
              await withLoading(
                async () => {
                  await auth.verifyEmailCode(email, code, 'recovery');
                  await auth.setPassword(newPassword);
                },
                { mode: 'blocking', label: 'Saving your new password...' }
              );
              auth.clearPasswordRecovery();
              freshLoginRef.current = true;
              notifySuccess('Password changed. You are signed in.');
            } finally {
              setResetInProgress(false);
            }
          },
          onPasswordSignIn: async (email, password) => {
            setLastAttemptedEmail(email.trim());
            await withLoading(
              () => auth.signInWithPassword(email, password),
              { mode: 'blocking', label: 'Signing in...' }
            );
          },
          onGoogleSignIn: () => {
            setNoAccountEmail(null);
            setGoogleIntent('signin');
            return auth.signInWithGoogle();
          },
          onResendVerification: handleResendVerification,
          onOpenLocalPreview,
        }}
        onUnlockWorker={() => {}}
        onUnlockManager={() => {}}
        onGoToSignup={() => setCloudAuthScreen('signup')}
      />
    );
  }

  // 2b. Opened the password reset link (same browser): choose a new password.
  if (auth.passwordRecovery && !resetInProgress) {
    return (
      <SetNewPasswordScreen
        email={auth.user.email ?? ''}
        onSave={async (password) => {
          await withLoading(() => auth.setPassword(password), {
            mode: 'blocking',
            label: 'Saving your new password...',
          });
          auth.clearPasswordRecovery();
          freshLoginRef.current = true;
          notifySuccess('Password changed. You are signed in.');
        }}
        onCancel={() => {
          auth.clearPasswordRecovery();
          void handleCloudSignOut();
        }}
      />
    );
  }

  // 3. Signed in, Email Unverified -> Render original Phase 4 verification card inside ManagerSetupScreen
  if (!auth.emailVerified) {
    return (
      <ManagerSetupScreen
        cloudAuth={{
          enabled: true,
          isAuthenticated: true,
          isEmailVerified: false,
          verifiedEmail: auth.user.email ?? '',
          initialPhase: 4,
          onResendVerification: handleResendVerification,
          onCheckVerification: handleCheckVerification,
          onVerifyEmailCode: async (email, code) => {
            await withLoading(() => auth.verifyEmailCode(email, code, 'email'), {
              mode: 'blocking',
              label: 'Checking code...',
            });
            freshLoginRef.current = true;
          },
          onSignOut: handleCloudSignOut,
          onOpenLocalPreview,
        }}
        onCompleteSignup={handleCloudOnboardingSubmit}
        onGoToSignIn={() => {
          void handleCloudSignOut();
        }}
      />
    );
  }

  // 4. Signed in & verified -> Wait for authoritative workspace fetch or render retryable error
  if (workspace === null) {
    if (workspaceError?.code === 'DEVICE_NOT_VERIFIED' && !workspaceLoading) {
      return (
        <DeviceVerificationScreen
          email={auth.user.email ?? ''}
          onSendCode={async () => {
            await requestDeviceCode();
          }}
          onVerify={async (code) => {
            await withLoading(() => verifyDeviceCode(code), {
              mode: 'blocking',
              label: 'Approving this device...',
            });
            freshLoginRef.current = true;
            await loadWorkspace({ mode: 'blocking', label: 'Opening your store...' });
          }}
          onSignOut={() => void handleCloudSignOut()}
        />
      );
    }
    if (workspaceError && !workspaceLoading) {
      return (
        <div className="min-h-dvh bg-black text-[#F5F5F7] flex flex-col items-center justify-center px-5 py-8">
          <main className="w-full max-w-[440px] mx-auto space-y-5">
            <div className="text-center mb-4">
              <div className="inline-flex items-center justify-center gap-2 text-sm sm:text-base font-display font-semibold tracking-tight text-white">
                <BrandMark className="h-4 w-4 sm:h-5 sm:w-5 text-white shrink-0" />
                <span>Point of Sale</span>
              </div>
            </div>
            <div
              role="alert"
              className="rounded-3xl bg-[#141416] border border-[#FF453A]/35 p-6 space-y-4"
            >
              <h1 className="text-xl font-display font-bold text-white">
                Unable to load your account
              </h1>
              <p className="text-xs sm:text-sm text-[#A1A1A6]">
                {workspaceError.message}
              </p>
              <div className="flex flex-wrap gap-3 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    void loadWorkspace({
                      forceRefreshToken: workspaceError.status === 401,
                      mode: 'blocking',
                      label: 'Retrying...',
                    })
                  }
                  className="rounded-2xl bg-[#0A84FF] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#0077ED] transition-colors"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => void handleCloudSignOut()}
                  className="rounded-2xl border border-white/[0.12] bg-[#1C1C1E] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#2C2C2E] transition-colors"
                >
                  Sign out
                </button>
              </div>
            </div>
          </main>
        </div>
      );
    }

    return <TriangleSplash />;
  }

  if (checkingGoogleSignIn || (readGoogleIntent() === 'signin' && !workspace.profile)) {
    return <TriangleSplash />;
  }

  // 5. Verified Manager with Incomplete Onboarding -> Render original ManagerSetupScreen (Phases 1–3)
  if (!workspace.onboardingComplete || !mappedWorkspace || mappedWorkspace.stores.length === 0) {
    return (
      <ManagerSetupScreen
        key={`cloud-onboarding-${activeUserId ?? 'anon'}`}
        cloudAuth={{
          enabled: true,
          isAuthenticated: true,
          isEmailVerified: true,
          verifiedEmail: workspace.user.email || auth.user.email || '',
          initialFullName:
            workspace.profile?.displayName ?? getMetadataFullName(auth.user.user_metadata),
          initialPhone: workspace.profile?.phone ?? '',
          requirePasswordSetup: !auth.authProviders.includes('email'),
          onSetPassword: async (password) => {
            await withLoading(() => auth.setPassword(password), {
              mode: 'blocking',
              label: 'Saving password...',
            });
          },
          submitError: onboardingError,
          recoveryStepsText: describeCompletedRecoverySteps(
            onboardingRecovery ?? undefined
          ),
          onSignOut: handleCloudSignOut,
          onOpenLocalPreview,
        }}
        onCompleteSignup={handleCloudOnboardingSubmit}
        onGoToSignIn={() => {
          void handleCloudSignOut();
        }}
      />
    );
  }

  // 5b. Account created before PINs moved to the server: create one now.
  if (workspace.pinConfigured === false) {
    return (
      <SetManagerPinScreen
        name={workspace.profile?.displayName ?? ''}
        onSave={async (pin) => {
          await withLoading(() => setManagerPin(pin), { mode: 'blocking', label: 'Saving PIN...' });
          writeManagerLastActive(workspace.user.id);
          setWorkspace((prev) => (prev ? { ...prev, pinConfigured: true } : prev));
          notifySuccess('Manager PIN saved');
        }}
        onSignOut={() => void handleCloudSignOut()}
      />
    );
  }

  // 6. Verified & Onboarded Manager -> Render original POS Shell backed by authoritative stores
  const setupCloudAuthForNewStore: ManagerSetupCloudAuth = {
    enabled: true,
    isAuthenticated: true,
    isEmailVerified: true,
    verifiedEmail: workspace.user.email,
    businesses: mappedWorkspace.businesses.map((b) => ({ id: b.id, name: b.name })),
    submitError: registerStoreError,
    onSignOut: handleCloudSignOut,
    onOpenLocalPreview,
  };

  return (
    <>
    <PosWorkspaceShell
      stores={mappedWorkspace.stores}
      updateStores={updateCloudStores}
      preferences={preferences}
      onChangePreferences={onChangePreferences}
      screen={screen}
      setScreen={setScreen}
      loginRoleTab={loginRoleTab}
      setLoginRoleTab={setLoginRoleTab}
      activeStoreId={activeStoreId}
      setActiveStoreId={setActiveStoreId}
      activeBranchId={activeBranchId}
      setActiveBranchId={setActiveBranchId}
      activeWorkerId={activeWorkerId}
      setActiveWorkerId={setActiveWorkerId}
      activeAssistant={activeAssistant}
      setActiveAssistant={setActiveAssistant}
      assistantPage={assistantPage}
      setAssistantPage={setAssistantPage}
      managerOnTill={managerOnTill}
      setManagerOnTill={setManagerOnTill}
      registeringUnderManager={registeringUnderManager}
      setRegisteringUnderManager={setRegisteringUnderManager}
      signupGoogleEmail={signupGoogleEmail}
      setSignupGoogleEmail={setSignupGoogleEmail}
      setupCloudAuth={setupCloudAuthForNewStore}
      onCompleteSignup={handleCloudAddStoreSubmit}
      onGoToSignIn={() => {
        setRegisteringUnderManager(false);
        setScreen('manager');
      }}
      onSignOut={handleShellSignOut}
      cloudStaff={cloudStaff}
      onApproveWithStaffPin={workerSession ? approveWithStaffPin : undefined}
      onChangeEmail={() => setShowChangeEmail(true)}
      onChangePassword={() => setShowChangePassword(true)}
      managerAvatarKey={workspace.managerAvatarKey ?? null}
      onChangeAvatar={() => setShowManagerAvatarPicker(true)}
      loginCloudAuth={{
        onWorkerSignedIn: handleWorkerSignedIn,
        enabled: true,
        isAuthenticated: true,
        deviceAccountName: workspace.profile?.displayName || undefined,
        deviceAccountEmail: workspace.user.email || auth.user.email || '',
        deviceAccountAvatarKey: workspace.managerAvatarKey ?? null,
        managerPinConfigured: Boolean(workspace.pinConfigured),
        deviceAuthProvider: workspace.profile?.authProvider,
        onPasswordSignIn: async (email, password) => {
          await withLoading(() => auth.signInWithPassword(email, password), {
            mode: 'blocking',
            label: 'Checking password...',
          });
        },
        onGoogleSignIn: () => auth.signInWithGoogle(),
        onVerifyManagerPin: handleCloudVerifyManagerPin,
        onUnlockManagerDevice: handleUnlockDeviceForManager,
        onSignOutCloud: handleCloudSignOut,
      }}
      onResetDemoData={handleCloudResetStoreOps}
      onUpdateManagerProfile={handleCloudUpdateManagerProfile}
      onAddBranchToStore={handleCloudAddBranchToStore}
      onOpenLocalPreview={onOpenLocalPreview}
      isCloudAuthoritative={true}
      onVerifyManagerPinCloud={handleCloudVerifyManagerPin}
      onUpdateManagerSecurityCloud={handleCloudUpdateManagerSecurity}
      onCloudSell={sellInCloud}
    />
    {workerLockOverlay}
    {workerAvatarPicker}
    {(showManagerAvatarPicker ||
      (!managerAvatarDismissed &&
        !managerLocked &&
        screen === 'manager' &&
        workspace.pinConfigured &&
        !workspace.managerAvatarKey)) && (
      <AvatarPicker
        title="Pick your profile icon"
        subtitle="Managers choose one of these three."
        options={[...MANAGER_AVATARS]}
        confirmLabel="Use this icon"
        onConfirm={async (key) => {
          const saved = await setManagerAvatar(key);
          setWorkspace((prev) => (prev ? { ...prev, managerAvatarKey: saved } : prev));
          setShowManagerAvatarPicker(false);
          setManagerAvatarDismissed(true);
        }}
        onCancel={() => {
          setShowManagerAvatarPicker(false);
          setManagerAvatarDismissed(true);
        }}
      />
    )}
    <PinModal
      isOpen={managerLocked && !workerLocked && screen !== 'lock'}
      hideClose
      title={workspace.profile?.displayName || 'Manager'}
      subtitle="Enter your Manager PIN to continue"
      avatarText={getInitials(workspace.profile?.displayName || auth.user.email || 'M')}
      avatar={
        workspace.managerAvatarKey ? <AvatarIcon avatarKey={workspace.managerAvatarKey} size={56} /> : undefined
      }
      onValidatePin={async (pin) => {
        const result = await handleCloudVerifyManagerPin(pin);
        if (!result.ok) return { ok: false, error: result.error };
        writeManagerLastActive(workspace.user.id);
        setManagerLocked(false);
        return { ok: true };
      }}
      onClose={() => {}}
      footer={
        <button
          type="button"
          onClick={() => void handleCloudSignOut()}
          className="text-xs font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors"
        >
          Sign in with password instead
        </button>
      }
    />
    <ChangePasswordDialog
      isOpen={showChangePassword}
      email={workspace.user.email || auth.user.email || ''}
      onSendCode={() => auth.requestReauthentication()}
      onChange={async (password, code) => {
        await auth.changePasswordWithCode(password, code);
        notifySuccess('Password changed');
      }}
      onClose={() => setShowChangePassword(false)}
    />
    <ChangeEmailDialog
      isOpen={showChangeEmail}
      currentEmail={workspace.user.email || auth.user.email || ''}
      onRequestChange={async (newEmail) => {
        await auth.requestEmailChange(newEmail);
      }}
      onVerifyCode={async (email, code) => {
        await auth.verifyEmailCode(email, code, 'email_change');
      }}
      onFinished={async () => {
        await auth.refreshSession();
        await syncManagerEmail();
        await loadWorkspace({ mode: 'bar', label: 'Updating your email...' });
        notifySuccess('Email updated');
      }}
      onClose={() => setShowChangeEmail(false)}
    />
    </>
  );
}
