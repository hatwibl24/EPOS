import { useCallback, useRef } from 'react';
import type { ManagerSignupPayload } from '../components/ManagerSetupScreen';
import type {
  BranchDto,
  BusinessDto,
  BusinessMembershipDto,
  CompleteOnboardingPayload,
  CreateBranchPayload,
  CreateStorePayload,
  ManagerWorkspaceDto,
  OnboardingRecoveryDto,
  StaffMemberDto,
  StoreDto,
} from './managerApi';
import { generateIdempotencyKey } from './managerApi';
import { SEED_PRODUCTS } from '../data/seedData';
import type {
  AssistantManager,
  Branch,
  ManagerProfile,
  StoreConfig,
  StoreWorkspace,
  Worker,
} from '../types/pos';
import { buildNewStoreWorkspace, sortSalesNewestFirst } from '../utils/posStoreHelpers';

const CLOUD_OPS_STORAGE_PREFIX = 'pos_cloud_ops_v1:';

const SAMPLE_PRODUCT_NAMES = new Set(SEED_PRODUCTS.map((p) => p.name.trim().toLowerCase()));

export interface CloudOpsStoreOverlay {
  storeConfigOps?: Partial<
    Pick<
      StoreConfig,
      | 'businessType'
      | 'employeeCount'
      | 'estimatedGoodsCount'
      | 'dailyTarget'
      | 'weeklyTarget'
      | 'lowStockThresholdDefault'
      | 'vatEnabled'
      | 'vatRate'
      | 'receiptFooterMessage'
      | 'autoPrintReceipt'
      | 'showStoreContactOnReceipt'
      | 'acceptedPaymentMethods'
      | 'acceptedMobileMoneyProviders'
      | 'inventoryStartMode'
      | 'hardwareSetup'
    >
  >;
  branchOps?: Record<
    string,
    Partial<
      Pick<
        Branch,
        | 'businessType'
        | 'employeeCount'
        | 'estimatedGoodsCount'
        | 'weeklyTarget'
        | 'acceptedPaymentMethods'
        | 'acceptedMobileMoneyProviders'
        | 'inventoryStartMode'
        | 'hardwareSetup'
      >
    >
  >;
  workers?: StoreWorkspace['workers'];
  assistantManagers?: StoreWorkspace['assistantManagers'];
  products?: StoreWorkspace['products'];
  sales?: StoreWorkspace['sales'];
  expenses?: StoreWorkspace['expenses'];
  heldCarts?: StoreWorkspace['heldCarts'];
  receiptCounter?: number;
  shifts?: StoreWorkspace['shifts'];
  approvals?: StoreWorkspace['approvals'];
  customers?: StoreWorkspace['customers'];
  creditEntries?: StoreWorkspace['creditEntries'];
  creditRepayments?: StoreWorkspace['creditRepayments'];
  restockRequests?: StoreWorkspace['restockRequests'];
  itemRequests?: StoreWorkspace['itemRequests'];
  stockCounts?: StoreWorkspace['stockCounts'];
  handoverNotes?: StoreWorkspace['handoverNotes'];
  activityLog?: StoreWorkspace['activityLog'];
  offlineQueue?: StoreWorkspace['offlineQueue'];
}

export interface CloudOpsOverlay {
  stores: Record<string, CloudOpsStoreOverlay>;
}

interface DraftIdempotencyRef {
  fingerprint: string;
  key: string;
}

export function useStableDraftKey(prefix: string) {
  const ref = useRef<DraftIdempotencyRef | null>(null);

  const getKeyForFingerprint = useCallback(
    (fingerprint: string): string => {
      if (ref.current && ref.current.fingerprint === fingerprint) {
        return ref.current.key;
      }
      const nextKey = generateIdempotencyKey(prefix);
      ref.current = { fingerprint, key: nextKey };
      return nextKey;
    },
    [prefix]
  );

  const resetKey = useCallback(() => {
    ref.current = null;
  }, []);

  return { getKeyForFingerprint, resetKey };
}

export function loadCloudOpsOverlay(userId: string): CloudOpsOverlay {
  if (!userId || typeof window === 'undefined') {
    return { stores: {} };
  }
  try {
    const storageKey = `${CLOUD_OPS_STORAGE_PREFIX}${userId}`;
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return { stores: {} };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const cleanOverlay: CloudOpsOverlay = {
      stores:
        parsed && typeof parsed.stores === 'object' && parsed.stores !== null
          ? (parsed.stores as Record<string, CloudOpsStoreOverlay>)
          : {},
    };
    if (parsed && 'managerPin' in parsed) {
      window.localStorage.setItem(storageKey, JSON.stringify(cleanOverlay));
    }
    backUpLegacyStaffOnce(userId, cleanOverlay);
    // Remove demo products that the old "Start with sample items" option added.
    let removedSamples = false;
    for (const st of Object.values(cleanOverlay.stores)) {
      if (!st.products) continue;
      const kept = st.products.filter((p) => !SAMPLE_PRODUCT_NAMES.has(p.name.trim().toLowerCase()));
      if (kept.length !== st.products.length) {
        st.products = kept;
        removedSamples = true;
      }
    }
    if (removedSamples) window.localStorage.setItem(storageKey, JSON.stringify(cleanOverlay));
    return cleanOverlay;
  } catch {
    return { stores: {} };
  }
}

export function saveCloudOpsOverlay(userId: string, overlay: CloudOpsOverlay): void {
  if (!userId || typeof window === 'undefined') return;
  try {
    const stores: Record<string, CloudOpsStoreOverlay> = {};
    for (const [storeId, st] of Object.entries(overlay.stores ?? {})) {
      // Staff and their PINs live in the database (slice 2), never in the browser.
      const { workers: _w, assistantManagers: _a, ...rest } = st ?? {};
      stores[storeId] = rest;
    }
    const cleanOverlay: CloudOpsOverlay = { stores };
    window.localStorage.setItem(
      `${CLOUD_OPS_STORAGE_PREFIX}${userId}`,
      JSON.stringify(cleanOverlay)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function extractStoreOpsOverlay(store: StoreWorkspace): CloudOpsStoreOverlay {
  const branchOps: NonNullable<CloudOpsStoreOverlay['branchOps']> = {};
  for (const branch of store.branches) {
    branchOps[branch.id] = {
      ...(branch.businessType ? { businessType: branch.businessType } : {}),
      ...(branch.employeeCount !== undefined
        ? { employeeCount: branch.employeeCount }
        : {}),
      ...(branch.estimatedGoodsCount !== undefined
        ? { estimatedGoodsCount: branch.estimatedGoodsCount }
        : {}),
      ...(branch.weeklyTarget !== undefined
        ? { weeklyTarget: branch.weeklyTarget }
        : {}),
      ...(branch.acceptedPaymentMethods
        ? { acceptedPaymentMethods: branch.acceptedPaymentMethods }
        : {}),
      ...(branch.acceptedMobileMoneyProviders
        ? { acceptedMobileMoneyProviders: branch.acceptedMobileMoneyProviders }
        : {}),
      ...(branch.inventoryStartMode
        ? { inventoryStartMode: branch.inventoryStartMode }
        : {}),
      ...(branch.hardwareSetup ? { hardwareSetup: branch.hardwareSetup } : {}),
    };
  }

  return {
    storeConfigOps: {
      ...(store.storeConfig.businessType
        ? { businessType: store.storeConfig.businessType }
        : {}),
      employeeCount: store.storeConfig.employeeCount,
      estimatedGoodsCount: store.storeConfig.estimatedGoodsCount,
      ...(store.storeConfig.dailyTarget !== undefined
        ? { dailyTarget: store.storeConfig.dailyTarget }
        : {}),
      ...(store.storeConfig.weeklyTarget !== undefined
        ? { weeklyTarget: store.storeConfig.weeklyTarget }
        : {}),
      ...(store.storeConfig.lowStockThresholdDefault !== undefined
        ? { lowStockThresholdDefault: store.storeConfig.lowStockThresholdDefault }
        : {}),
      ...(store.storeConfig.vatEnabled !== undefined
        ? { vatEnabled: store.storeConfig.vatEnabled }
        : {}),
      ...(store.storeConfig.vatRate !== undefined
        ? { vatRate: store.storeConfig.vatRate }
        : {}),
      ...(store.storeConfig.receiptFooterMessage !== undefined
        ? { receiptFooterMessage: store.storeConfig.receiptFooterMessage }
        : {}),
      ...(store.storeConfig.autoPrintReceipt !== undefined
        ? { autoPrintReceipt: store.storeConfig.autoPrintReceipt }
        : {}),
      ...(store.storeConfig.showStoreContactOnReceipt !== undefined
        ? {
            showStoreContactOnReceipt:
              store.storeConfig.showStoreContactOnReceipt,
          }
        : {}),
      ...(store.storeConfig.acceptedPaymentMethods
        ? { acceptedPaymentMethods: store.storeConfig.acceptedPaymentMethods }
        : {}),
      ...(store.storeConfig.acceptedMobileMoneyProviders
        ? {
            acceptedMobileMoneyProviders:
              store.storeConfig.acceptedMobileMoneyProviders,
          }
        : {}),
      ...(store.storeConfig.inventoryStartMode
        ? { inventoryStartMode: store.storeConfig.inventoryStartMode }
        : {}),
      ...(store.storeConfig.hardwareSetup
        ? { hardwareSetup: store.storeConfig.hardwareSetup }
        : {}),
    },
    branchOps,
    workers: store.workers,
    assistantManagers: store.assistantManagers,
    products: store.products,
    sales: store.sales,
    expenses: store.expenses,
    heldCarts: store.heldCarts,
    receiptCounter: store.receiptCounter,
    shifts: store.shifts,
    approvals: store.approvals,
    customers: store.customers,
    creditEntries: store.creditEntries,
    creditRepayments: store.creditRepayments,
    restockRequests: store.restockRequests,
    itemRequests: store.itemRequests,
    stockCounts: store.stockCounts,
    handoverNotes: store.handoverNotes,
    activityLog: store.activityLog,
    offlineQueue: store.offlineQueue,
  };
}

/**
 * Re-keys client-side starter POS configuration (products, staff PINs,
 * tender preferences, hardware toggles) produced by the onboarding wizard
 * onto the authoritative UUIDs returned by the backend.
 */
export function buildInitialStoreOpsFromSignup(
  payload: ManagerSignupPayload,
  serverStore: StoreDto,
  serverBranches: BranchDto[]
): CloudOpsStoreOverlay {
  const orderedBranches = [...serverBranches].sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return (a.createdAt ?? '').localeCompare(b.createdAt ?? '');
  });

  const built = buildNewStoreWorkspace(payload, serverStore.id);
  const branchIdMap = new Map<string, string>();
  built.branches.forEach((draftBranch, idx) => {
    const serverBranch = orderedBranches[idx] ?? orderedBranches[0];
    if (serverBranch) {
      branchIdMap.set(draftBranch.id, serverBranch.id);
    }
  });

  const remapBranchId = (rawId: string): string =>
    branchIdMap.get(rawId) ?? orderedBranches[0]?.id ?? rawId;

  const remappedBranches: Branch[] = built.branches.map((br, idx) => {
    const serverBranch = orderedBranches[idx];
    return {
      ...br,
      id: serverBranch?.id ?? br.id,
      name: serverBranch?.name ?? br.name,
      address: serverBranch?.location ?? br.address,
      phone: serverBranch?.phone ?? br.phone,
    };
  });

  const remappedProducts = built.products.map((prod) => {
    const nextStock: Record<string, number> = {};
    for (const [draftBranchId, qty] of Object.entries(prod.stockByBranch)) {
      nextStock[remapBranchId(draftBranchId)] = qty;
    }
    return {
      ...prod,
      stockByBranch: nextStock,
    };
  });

  const remappedWorkers = built.workers.map((w) => ({
    ...w,
    branchId: remapBranchId(w.branchId),
  }));

  const remappedAssistants = (built.assistantManagers ?? []).map((am) => ({
    ...am,
    branchId: remapBranchId(am.branchId),
  }));

  return extractStoreOpsOverlay({
    ...built,
    branches: remappedBranches,
    workers: remappedWorkers,
    assistantManagers: remappedAssistants,
    products: remappedProducts,
  });
}

export function mapWorkspaceDtoToStoreWorkspaces(
  workspace: ManagerWorkspaceDto,
  overlay: CloudOpsOverlay
): {
  stores: StoreWorkspace[];
  businesses: BusinessDto[];
  memberships: BusinessMembershipDto[];
  storeToBusinessMap: Record<string, string>;
} {
  const manager: ManagerProfile = {
    id: workspace.profile?.id ?? workspace.user.id,
    fullName: workspace.profile?.displayName || 'Manager',
    contact: workspace.profile?.email || workspace.user.email,
    ...(workspace.profile?.phone ? { phone: workspace.profile.phone } : {}),
    title: 'Manager',
    pin: '',
  };

  const storeToBusinessMap: Record<string, string> = {};
  const stores: StoreWorkspace[] = workspace.stores.map((storeDto) => {
    storeToBusinessMap[storeDto.id] = storeDto.businessId;
    const serverBranches = workspace.branches
      .filter(
        (br) =>
          br.storeId === storeDto.id && br.businessId === storeDto.businessId
      )
      .sort((a, b) => {
        if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
        return (a.createdAt ?? '').localeCompare(b.createdAt ?? '');
      });

    const storeOverlay = overlay.stores[storeDto.id] ?? {};
    const primaryBranch = serverBranches[0];

    const branches: Branch[] = serverBranches.map((br) => {
      const brOverlay = storeOverlay.branchOps?.[br.id] ?? {};
      return {
        id: br.id,
        name: br.name,
        address: br.location,
        phone: br.phone ?? '',
        ...(brOverlay.businessType
          ? { businessType: brOverlay.businessType }
          : {}),
        ...(brOverlay.employeeCount !== undefined
          ? { employeeCount: brOverlay.employeeCount }
          : {}),
        ...(brOverlay.estimatedGoodsCount !== undefined
          ? { estimatedGoodsCount: brOverlay.estimatedGoodsCount }
          : {}),
        ...(brOverlay.weeklyTarget !== undefined
          ? { weeklyTarget: brOverlay.weeklyTarget }
          : {}),
        acceptedPaymentMethods: brOverlay.acceptedPaymentMethods ??
          storeOverlay.storeConfigOps?.acceptedPaymentMethods ?? [
            'Cash',
            'Mobile Money',
            'Card',
            'Credit',
          ],
        ...(brOverlay.acceptedMobileMoneyProviders
          ? { acceptedMobileMoneyProviders: brOverlay.acceptedMobileMoneyProviders }
          : storeOverlay.storeConfigOps?.acceptedMobileMoneyProviders
          ? {
              acceptedMobileMoneyProviders:
                storeOverlay.storeConfigOps.acceptedMobileMoneyProviders,
            }
          : {}),
        ...(brOverlay.inventoryStartMode
          ? { inventoryStartMode: brOverlay.inventoryStartMode }
          : {}),
        hardwareSetup: brOverlay.hardwareSetup ??
          storeOverlay.storeConfigOps?.hardwareSetup ?? {
            cameraBarcodeScanner: true,
            barcodeReader: true,
            thermalPrinter: false,
          },
      };
    });

    const fallbackBranch: Branch = primaryBranch
      ? branches[0]
      : {
          id: `${storeDto.id}-primary`,
          name: storeDto.storeName,
          address: '',
          phone: '',
          acceptedPaymentMethods: ['Cash', 'Mobile Money', 'Card', 'Credit'],
          hardwareSetup: {
            cameraBarcodeScanner: true,
            barcodeReader: true,
            thermalPrinter: false,
          },
        };

    const finalBranches = branches.length > 0 ? branches : [fallbackBranch];

    const storeConfig: StoreConfig = {
      storeName: storeDto.storeName,
      location: primaryBranch?.location ?? '',
      ...(primaryBranch?.phone ? { storePhone: primaryBranch.phone } : {}),
      ...(storeOverlay.storeConfigOps?.businessType
        ? { businessType: storeOverlay.storeConfigOps.businessType }
        : {}),
      employeeCount:
        storeOverlay.storeConfigOps?.employeeCount ??
        (storeOverlay.workers?.length || 0),
      estimatedGoodsCount:
        storeOverlay.storeConfigOps?.estimatedGoodsCount ??
        (storeOverlay.products?.length || 50),
      currency: storeDto.currency,
      ...(storeOverlay.storeConfigOps?.dailyTarget !== undefined
        ? { dailyTarget: storeOverlay.storeConfigOps.dailyTarget }
        : {}),
      ...(storeOverlay.storeConfigOps?.weeklyTarget !== undefined
        ? { weeklyTarget: storeOverlay.storeConfigOps.weeklyTarget }
        : {}),
      ...(storeOverlay.storeConfigOps?.lowStockThresholdDefault !== undefined
        ? {
            lowStockThresholdDefault:
              storeOverlay.storeConfigOps.lowStockThresholdDefault,
          }
        : {}),
      ...(storeOverlay.storeConfigOps?.vatEnabled !== undefined
        ? { vatEnabled: storeOverlay.storeConfigOps.vatEnabled }
        : {}),
      ...(storeOverlay.storeConfigOps?.vatRate !== undefined
        ? { vatRate: storeOverlay.storeConfigOps.vatRate }
        : {}),
      ...(storeOverlay.storeConfigOps?.receiptFooterMessage !== undefined
        ? {
            receiptFooterMessage:
              storeOverlay.storeConfigOps.receiptFooterMessage,
          }
        : {}),
      ...(storeOverlay.storeConfigOps?.autoPrintReceipt !== undefined
        ? { autoPrintReceipt: storeOverlay.storeConfigOps.autoPrintReceipt }
        : {}),
      ...(storeOverlay.storeConfigOps?.showStoreContactOnReceipt !== undefined
        ? {
            showStoreContactOnReceipt:
              storeOverlay.storeConfigOps.showStoreContactOnReceipt,
          }
        : {}),
      acceptedPaymentMethods: storeOverlay.storeConfigOps
        ?.acceptedPaymentMethods ?? ['Cash', 'Mobile Money', 'Card', 'Credit'],
      ...(storeOverlay.storeConfigOps?.acceptedMobileMoneyProviders
        ? {
            acceptedMobileMoneyProviders:
              storeOverlay.storeConfigOps.acceptedMobileMoneyProviders,
          }
        : {}),
      ...(storeOverlay.storeConfigOps?.inventoryStartMode
        ? { inventoryStartMode: storeOverlay.storeConfigOps.inventoryStartMode }
        : {}),
      hardwareSetup: storeOverlay.storeConfigOps?.hardwareSetup ?? {
        cameraBarcodeScanner: true,
        barcodeReader: true,
        thermalPrinter: false,
      },
    };

    // Staff live in the database now (slice 2). PINs never reach the browser.
    const dbStaff = workspace.staffByStore?.[storeDto.id];
    const staff = dbStaff ? mapStaffToWorkspace(dbStaff) : null;

    return {
      id: storeDto.id,
      storeConfig,
      manager,
      assistantManagers: staff ? staff.assistantManagers : storeOverlay.assistantManagers ?? [],
      branches: finalBranches,
      workers: staff ? staff.workers : storeOverlay.workers ?? [],
      products: storeOverlay.products ?? [],
      sales: sortSalesNewestFirst(storeOverlay.sales ?? []),
      expenses: storeOverlay.expenses ?? [],
      heldCarts: storeOverlay.heldCarts ?? [],
      receiptCounter: Math.max(1001, storeOverlay.receiptCounter ?? 1001),
      shifts: storeOverlay.shifts ?? [],
      approvals: storeOverlay.approvals ?? [],
      customers: storeOverlay.customers ?? [],
      creditEntries: storeOverlay.creditEntries ?? [],
      creditRepayments: storeOverlay.creditRepayments ?? [],
      restockRequests: storeOverlay.restockRequests ?? [],
      itemRequests: storeOverlay.itemRequests ?? [],
      stockCounts: storeOverlay.stockCounts ?? [],
      handoverNotes: storeOverlay.handoverNotes ?? [],
      activityLog: storeOverlay.activityLog ?? [],
      offlineQueue: storeOverlay.offlineQueue ?? [],
    };
  });

  return {
    stores,
    businesses: workspace.businesses,
    memberships: workspace.memberships,
    storeToBusinessMap,
  };
}

export function mapSignupPayloadToOnboardingPayload(
  payload: ManagerSignupPayload,
  businessNameOverride?: string
): CompleteOnboardingPayload {
  const cleanStoreName = payload.storeName.trim();
  const cleanBusinessName =
    businessNameOverride && businessNameOverride.trim().length > 0
      ? businessNameOverride.trim()
      : cleanStoreName;
  const cleanPhone = payload.managerPhone?.trim();
  const cleanBranchPhone = payload.phone.trim();

  const extraBranches = (payload.extraBranches ?? [])
    .filter((b) => b.name.trim().length > 0 && b.location.trim().length > 0)
    .map((b) => {
      const bPhone = b.phone.trim();
      return {
        name: b.name.trim(),
        location: b.location.trim(),
        ...(bPhone ? { phone: bPhone } : {}),
      };
    });

  return {
    profile: {
      displayName: payload.managerName.trim(),
      ...(cleanPhone ? { phone: cleanPhone } : {}),
    },
    business: {
      name: cleanBusinessName,
    },
    store: {
      storeName: cleanStoreName,
      currency: payload.currency || 'UGX',
      inactivityLockMinutes: 3,
    },
    branch: {
      name: cleanStoreName,
      location: payload.location.trim(),
      ...(cleanBranchPhone ? { phone: cleanBranchPhone } : {}),
    },
    ...(extraBranches.length > 0 ? { extraBranches } : {}),
  };
}

export function mapSignupPayloadToCreateStorePayload(
  payload: ManagerSignupPayload
): CreateStorePayload {
  const cleanStoreName = payload.storeName.trim();
  const cleanBranchPhone = payload.phone.trim();
  return {
    storeName: cleanStoreName,
    currency: payload.currency || 'UGX',
    inactivityLockMinutes: 3,
    primaryBranch: {
      name: cleanStoreName,
      location: payload.location.trim(),
      ...(cleanBranchPhone ? { phone: cleanBranchPhone } : {}),
    },
  };
}

export function mapExtraBranchesToCreatePayloads(
  payload: ManagerSignupPayload
): CreateBranchPayload[] {
  return (payload.extraBranches ?? [])
    .filter((b) => b.name.trim().length > 0 && b.location.trim().length > 0)
    .map((b) => {
      const cleanPhone = b.phone.trim();
      return {
        name: b.name.trim(),
        location: b.location.trim(),
        ...(cleanPhone ? { phone: cleanPhone } : {}),
        isPrimary: false,
      };
    });
}

const RECOVERY_STEP_LABELS: Record<
  'profile' | 'business' | 'store' | 'branch',
  string
> = {
  profile: 'Manager profile',
  business: 'Business record',
  store: 'Initial store',
  branch: 'Branch setup',
};

export function describeCompletedRecoverySteps(
  recovery?: OnboardingRecoveryDto
): string | null {
  if (!recovery || recovery.completedSteps.length === 0) return null;
  return recovery.completedSteps
    .map((step) => RECOVERY_STEP_LABELS[step])
    .join(', ');
}


// ---------------------------------------------------------------------------
// Slice 2: staff from the database
// ---------------------------------------------------------------------------

export function mapStaffToWorkspace(staff: StaffMemberDto[]): {
  workers: Worker[];
  assistantManagers: AssistantManager[];
} {
  const live = staff.filter((s) => s.status !== 'archived');
  const workers: Worker[] = live.map((s) => ({
    id: s.id,
    fullName: s.fullName,
    branchId: s.branchId,
    role: s.role === 'assistant_manager' ? 'Assistant Manager' : 'Cashier',
    pin: '',
    status: s.status === 'suspended' ? 'Suspended' : 'Active',
    avatarKey: s.avatarKey ?? null,
  }));
  const assistantManagers: AssistantManager[] = live
    .filter((s) => s.role === 'assistant_manager')
    .map((s) => ({
      id: s.id,
      workerId: s.id,
      fullName: s.fullName,
      contact: s.contact ?? '',
      pin: '',
      branchId: s.branchId,
    }));
  return { workers, assistantManagers };
}

/** Staff created on this browser before staff moved to the database (with their PINs). */
export interface LegacyStaffSnapshot {
  workers: Worker[];
  assistantManagers: AssistantManager[];
}

const LEGACY_STAFF_BACKUP_PREFIX = 'pos_legacy_staff_backup_v1:';

/** Before staff move to the database, keep a copy so no save can lose them. */
function backUpLegacyStaffOnce(userId: string, overlay: CloudOpsOverlay): void {
  if (typeof window === 'undefined') return;
  const key = `${LEGACY_STAFF_BACKUP_PREFIX}${userId}`;
  try {
    const existing = window.localStorage.getItem(key);
    const backup: Record<string, LegacyStaffSnapshot> = existing ? JSON.parse(existing) : {};
    let changed = false;
    for (const [storeId, st] of Object.entries(overlay.stores)) {
      if (backup[storeId]) continue;
      const workers = (st.workers ?? []).filter((w) => /^\d{4}$/.test(w.pin ?? ''));
      const assistantManagers = (st.assistantManagers ?? []).filter((a) => /^\d{4}$/.test(a.pin ?? ''));
      if (workers.length > 0 || assistantManagers.length > 0) {
        backup[storeId] = { workers, assistantManagers };
        changed = true;
      }
    }
    if (changed) window.localStorage.setItem(key, JSON.stringify(backup));
  } catch {
    // ignore storage errors
  }
}

export function readLegacyStaff(userId: string): Record<string, LegacyStaffSnapshot> {
  const result: Record<string, LegacyStaffSnapshot> = {};
  if (!userId || typeof window === 'undefined') return result;
  try {
    const rawBackup = window.localStorage.getItem(`${LEGACY_STAFF_BACKUP_PREFIX}${userId}`);
    if (rawBackup) {
      const parsed = JSON.parse(rawBackup) as Record<string, LegacyStaffSnapshot>;
      for (const [storeId, snap] of Object.entries(parsed ?? {})) {
        if (snap && Array.isArray(snap.workers)) result[storeId] = snap;
      }
    }
  } catch {
    // ignore corrupt backup
  }
  const overlay = loadCloudOpsOverlay(userId);
  for (const [storeId, storeOverlay] of Object.entries(overlay.stores)) {
    if (result[storeId]) continue;
    const workers = (storeOverlay.workers ?? []).filter((w) => /^\d{4}$/.test(w.pin ?? ''));
    const assistantManagers = (storeOverlay.assistantManagers ?? []).filter((a) =>
      /^\d{4}$/.test(a.pin ?? '')
    );
    if (workers.length > 0 || assistantManagers.length > 0) {
      result[storeId] = { workers, assistantManagers };
    }
  }
  return result;
}

export function writeLegacyStaffBackup(userId: string, data: Record<string, LegacyStaffSnapshot>): void {
  if (!userId || typeof window === 'undefined') return;
  try {
    const key = `${LEGACY_STAFF_BACKUP_PREFIX}${userId}`;
    if (Object.keys(data).length === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

/** Removes staff (and their PINs) from the browser overlay once they are in the database. */
export function stripLegacyStaffFromOverlay(userId: string, storeIds: string[]): void {
  const overlay = loadCloudOpsOverlay(userId);
  let changed = false;
  for (const storeId of storeIds) {
    const st = overlay.stores[storeId];
    if (st && (st.workers || st.assistantManagers)) {
      const { workers: _w, assistantManagers: _a, ...rest } = st;
      overlay.stores[storeId] = rest;
      changed = true;
    }
  }
  if (changed) saveCloudOpsOverlay(userId, overlay);
}
