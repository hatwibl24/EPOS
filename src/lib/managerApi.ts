import { apiBaseUrl, getCurrentManagerAccessToken } from './supabaseAuthService';
import { describeThisDevice, getDeviceToken } from './deviceToken';
import type { StoreOp, StoreSnapshot } from './storeSync';

/**
 * Typed client for the authenticated Slice 1 manager onboarding & tenant API.
 *
 * Security invariants:
 * - Authenticates exclusively via `Authorization: Bearer <token>`.
 * - Sends `Idempotency-Key` headers on create/onboarding mutations so retries
 *   and duplicate submissions safely converge without orphaned records.
 * - Never sends manager IDs, owner IDs, membership roles, auth provider claims,
 *   secrets, or PIN credentials.
 */

export interface VerifiedManagerUser {
  id: string;
  email: string;
  emailVerified: true;
  signInProvider: string | null;
  lastSignInAt: string | null;
}

export interface ManagerProfileDto {
  id: string;
  email: string;
  displayName: string;
  phone: string | null;
  authProvider: 'email' | 'google';
  createdAt?: string;
  updatedAt?: string;
}

export interface BusinessMembershipDto {
  businessId: string;
  managerId: string;
  role: 'owner' | 'manager';
  status: 'active' | 'revoked';
  createdAt?: string;
  updatedAt?: string;
}

export interface BusinessDto {
  id: string;
  name: string;
  ownerManagerId: string;
  status: 'active' | 'archived';
  createdAt?: string;
  updatedAt?: string;
}

export interface StoreDto {
  id: string;
  businessId: string;
  storeName: string;
  currency: string;
  inactivityLockMinutes: number;
  status: 'active' | 'archived';
  createdAt?: string;
  updatedAt?: string;
}

export interface BranchDto {
  id: string;
  businessId: string;
  storeId: string;
  name: string;
  location: string;
  phone: string | null;
  isPrimary: boolean;
  status: 'active' | 'archived';
  createdAt?: string;
  updatedAt?: string;
}

export interface ManagerWorkspaceDto {
  authoritative: true;
  user: VerifiedManagerUser;
  profile: ManagerProfileDto | null;
  memberships: BusinessMembershipDto[];
  businesses: BusinessDto[];
  stores: StoreDto[];
  branches: BranchDto[];
  onboardingComplete: boolean;
  pinConfigured?: boolean;
  /** Staff per store id, from the database (slice 2). */
  staffByStore?: Record<string, StaffMemberDto[]>;
  deviceTrusted?: boolean;
  deviceVerificationRequired?: boolean;
  managerAvatarKey?: string | null;
}

export interface StaffMemberDto {
  id: string;
  businessId: string;
  storeId: string;
  branchId: string;
  fullName: string;
  role: 'cashier' | 'assistant_manager';
  status: 'active' | 'suspended' | 'archived';
  contact: string | null;
  createdAt: string;
  updatedAt: string;
  pinConfigured?: boolean;
  lockedUntil?: string | null;
  avatarKey?: string | null;
}

export interface OnboardingRecoveryDto {
  stepFailed: 'profile' | 'business' | 'store' | 'branch';
  completedSteps: Array<'profile' | 'business' | 'store'>;
  retryable: boolean;
}

export interface ValidationIssueDto {
  field: string;
  message: string;
}

export interface BranchDraftPayload {
  name: string;
  location: string;
  phone?: string;
}

export interface CompleteOnboardingPayload {
  profile: {
    displayName: string;
    phone?: string;
  };
  business: {
    name: string;
  };
  store: {
    storeName: string;
    currency: string;
    inactivityLockMinutes: number;
  };
  branch: BranchDraftPayload;
  extraBranches?: BranchDraftPayload[];
}

export interface CompleteOnboardingResponse {
  ok: true;
  replayed: boolean;
  recovered: boolean;
  profile: ManagerProfileDto;
  business: BusinessDto;
  store: StoreDto;
  branches: BranchDto[];
  workspace: Omit<ManagerWorkspaceDto, 'user'>;
}

export interface CreateStorePayload {
  storeName: string;
  currency: string;
  inactivityLockMinutes: number;
  primaryBranch?: BranchDraftPayload;
}

export interface CreateBranchPayload {
  name: string;
  location: string;
  phone?: string;
  isPrimary: boolean;
}

const REQUEST_TIMEOUT_MS = 15_000;

export class ManagerApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly retryable: boolean;
  public readonly recovery?: OnboardingRecoveryDto;
  public readonly details?: ValidationIssueDto[];

  constructor(options: {
    status: number;
    code: string;
    message: string;
    retryable: boolean;
    recovery?: OnboardingRecoveryDto;
    details?: ValidationIssueDto[];
  }) {
    super(options.message);
    this.name = 'ManagerApiError';
    this.status = options.status;
    this.code = options.code;
    this.retryable = options.retryable;
    this.recovery = options.recovery;
    this.details = options.details;
  }
}

export function generateIdempotencyKey(prefix = 's1'): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || 's1';
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${safePrefix}_${crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${safePrefix}_${hex}`;
}

interface RawErrorPayload {
  error?: unknown;
  code?: unknown;
  retryable?: unknown;
  recovery?: unknown;
  details?: unknown;
}

function isRecoveryPayload(value: unknown): value is OnboardingRecoveryDto {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.stepFailed === 'profile' ||
      candidate.stepFailed === 'business' ||
      candidate.stepFailed === 'store' ||
      candidate.stepFailed === 'branch') &&
    Array.isArray(candidate.completedSteps) &&
    typeof candidate.retryable === 'boolean'
  );
}

async function requestManagerApi<T>(
  path: string,
  options?: {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT';
    body?: unknown;
    idempotencyKey?: string;
    forceRefreshToken?: boolean;
  }
): Promise<T> {
  const token = await getCurrentManagerAccessToken(Boolean(options?.forceRefreshToken));
  const method = options?.method ?? 'GET';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'X-Device-Token': getDeviceToken(),
  };
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options?.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  const controller = new AbortController();
  const timeoutId =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
      : null;

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method,
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } catch (error) {
    const isAbort =
      error instanceof Error && error.name === 'AbortError';
    throw new ManagerApiError({
      status: 0,
      code: isAbort ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR',
      message: isAbort
        ? 'The server took too long to respond. Retry safely to resume.'
        : 'Unable to reach the server. Check your connection and retry.',
      retryable: true,
    });
  } finally {
    if (timeoutId !== null && typeof window !== 'undefined') {
      window.clearTimeout(timeoutId);
    }
  }

  const payload = (await response.json().catch(() => null)) as
    | (T & { ok?: unknown })
    | RawErrorPayload
    | null;

  if (!response.ok || !payload || !('ok' in payload) || payload.ok !== true) {
    const errPayload = (payload ?? {}) as RawErrorPayload;
    const code =
      typeof errPayload.code === 'string'
        ? errPayload.code
        : `HTTP_${response.status}`;
    const fallbackMessage =
      response.status === 401
        ? 'Your session has expired. Please sign in again.'
        : response.status === 403
          ? 'You do not have permission to perform this action.'
          : response.status === 503
            ? 'The backend service is not ready yet. Please retry shortly.'
            : 'The request could not be completed. Please try again.';
    const message =
      typeof errPayload.error === 'string' && errPayload.error.trim().length > 0
        ? errPayload.error
        : fallbackMessage;
    const recovery = isRecoveryPayload(errPayload.recovery)
      ? errPayload.recovery
      : undefined;
    const details = Array.isArray(errPayload.details)
      ? (errPayload.details.filter(
          (item): item is ValidationIssueDto =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as { field?: unknown }).field === 'string' &&
            typeof (item as { message?: unknown }).message === 'string'
        ) as ValidationIssueDto[])
      : undefined;
    const retryable =
      typeof errPayload.retryable === 'boolean'
        ? errPayload.retryable
        : recovery?.retryable ??
          (response.status >= 500 || response.status === 408 || response.status === 429);

    throw new ManagerApiError({
      status: response.status,
      code,
      message,
      retryable,
      recovery,
      details,
    });
  }

  return payload as T;
}

export async function fetchManagerWorkspace(
  forceRefreshToken = false
): Promise<ManagerWorkspaceDto> {
  const data = await requestManagerApi<ManagerWorkspaceDto & { ok: true }>(
    '/api/manager/workspace',
    { method: 'GET', forceRefreshToken }
  );
  return {
    authoritative: true,
    user: data.user,
    profile: data.profile,
    memberships: data.memberships,
    businesses: data.businesses,
    stores: data.stores,
    branches: data.branches,
    onboardingComplete: data.onboardingComplete,
    pinConfigured: Boolean(data.pinConfigured),
    // Slice 2 fields: without these, staff from the database never reach the app.
    ...(data.staffByStore && typeof data.staffByStore === 'object'
      ? { staffByStore: data.staffByStore }
      : {}),
    ...(typeof data.deviceTrusted === 'boolean' ? { deviceTrusted: data.deviceTrusted } : {}),
    managerAvatarKey: typeof data.managerAvatarKey === 'string' ? data.managerAvatarKey : null,
    ...(typeof data.deviceVerificationRequired === 'boolean'
      ? { deviceVerificationRequired: data.deviceVerificationRequired }
      : {}),
  };
}

export async function updateManagerProfile(payload: {
  displayName: string;
  phone?: string;
}): Promise<ManagerProfileDto> {
  const data = await requestManagerApi<{ ok: true; profile: ManagerProfileDto }>(
    '/api/manager/profile',
    {
      method: 'PATCH',
      body: {
        displayName: payload.displayName.trim(),
        ...(payload.phone && payload.phone.trim().length > 0
          ? { phone: payload.phone.trim() }
          : { phone: '' }),
      },
    }
  );
  return data.profile;
}

const CLIENT_IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9:_-]{16,128}$/;

function requireClientIdempotencyKey(rawKey: string): string {
  const trimmed = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!CLIENT_IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw new ManagerApiError({
      status: 400,
      code: trimmed.length === 0 ? 'MISSING_IDEMPOTENCY_KEY' : 'INVALID_IDEMPOTENCY_KEY',
      message: 'A valid Idempotency-Key is required for this creation request.',
      retryable: false,
    });
  }
  return trimmed;
}

export async function submitManagerOnboarding(
  payload: CompleteOnboardingPayload,
  idempotencyKey: string
): Promise<CompleteOnboardingResponse> {
  const safeKey = requireClientIdempotencyKey(idempotencyKey);
  return requestManagerApi<CompleteOnboardingResponse>('/api/manager/onboarding', {
    method: 'POST',
    body: payload,
    idempotencyKey: safeKey,
  });
}

export async function createManagerBusiness(
  payload: { name: string },
  idempotencyKey: string
): Promise<{ replayed: boolean; business: BusinessDto }> {
  const safeKey = requireClientIdempotencyKey(idempotencyKey);
  const data = await requestManagerApi<{
    ok: true;
    replayed: boolean;
    business: BusinessDto;
  }>('/api/manager/businesses', {
    method: 'POST',
    body: { name: payload.name.trim() },
    idempotencyKey: safeKey,
  });
  return { replayed: data.replayed, business: data.business };
}

export async function createManagerStore(
  businessId: string,
  payload: CreateStorePayload,
  idempotencyKey: string
): Promise<{ replayed: boolean; store: StoreDto }> {
  const safeKey = requireClientIdempotencyKey(idempotencyKey);
  const data = await requestManagerApi<{
    ok: true;
    replayed: boolean;
    store: StoreDto;
  }>(`/api/manager/businesses/${encodeURIComponent(businessId)}/stores`, {
    method: 'POST',
    body: payload,
    idempotencyKey: safeKey,
  });
  return { replayed: data.replayed, store: data.store };
}

export async function createManagerBranch(
  businessId: string,
  storeId: string,
  payload: CreateBranchPayload,
  idempotencyKey: string
): Promise<{ replayed: boolean; branch: BranchDto }> {
  const safeKey = requireClientIdempotencyKey(idempotencyKey);
  const data = await requestManagerApi<{
    ok: true;
    replayed: boolean;
    branch: BranchDto;
  }>(
    `/api/manager/businesses/${encodeURIComponent(businessId)}/stores/${encodeURIComponent(storeId)}/branches`,
    {
      method: 'POST',
      body: payload,
      idempotencyKey: safeKey,
    }
  );
  return { replayed: data.replayed, branch: data.branch };
}

export interface ManagerPinStatusDto {
  configured: boolean;
  lockedUntil: string | null;
  failedAttempts: number;
}

export async function fetchManagerPinStatus(): Promise<ManagerPinStatusDto> {
  const data = await requestManagerApi<ManagerPinStatusDto & { ok: true }>(
    '/api/manager/pin',
    { method: 'GET' }
  );
  return {
    configured: Boolean(data.configured),
    lockedUntil: data.lockedUntil ?? null,
    failedAttempts: Number(data.failedAttempts ?? 0),
  };
}

export async function setManagerPin(
  pin: string
): Promise<{ configured: boolean; rotated: boolean }> {
  const data = await requestManagerApi<{
    ok: true;
    configured: boolean;
    rotated: boolean;
  }>('/api/manager/pin', {
    method: 'PUT',
    body: { pin: pin.trim() },
  });
  return {
    configured: Boolean(data.configured),
    rotated: Boolean(data.rotated),
  };
}

export async function verifyManagerPin(pin: string): Promise<{ verified: true }> {
  const data = await requestManagerApi<{ ok: true; verified: true }>(
    '/api/manager/pin',
    {
      method: 'POST',
      body: { action: 'verify', pin: pin.trim() },
    }
  );
  return { verified: Boolean(data.verified) as true };
}



// ---------------------------------------------------------------------------
// Slice 2: devices, email sync, staff
// ---------------------------------------------------------------------------

export interface DeviceStatusDto {
  required: boolean;
  trusted: boolean;
}

export async function fetchDeviceStatus(): Promise<DeviceStatusDto> {
  const data = await requestManagerApi<{ ok: true; required: boolean; trusted: boolean }>(
    '/api/manager/account/device-status'
  );
  return { required: Boolean(data.required), trusted: Boolean(data.trusted) };
}

export async function requestDeviceCode(): Promise<{ sentTo: string }> {
  const data = await requestManagerApi<{ ok: true; sentTo: string }>('/api/manager/account/device-code', {
    method: 'POST',
    body: {},
  });
  return { sentTo: data.sentTo };
}

export async function verifyDeviceCode(code: string): Promise<void> {
  await requestManagerApi<{ ok: true }>('/api/manager/account/device-verify', {
    method: 'POST',
    body: { code: code.replace(/\D/g, ''), deviceLabel: describeThisDevice() },
  });
}

/** Trusts the device a brand-new account signed up on (server allows it only for fresh accounts). */
export async function bootstrapThisDevice(): Promise<boolean> {
  try {
    await requestManagerApi<{ ok: true }>('/api/manager/account/device-bootstrap', {
      method: 'POST',
      body: { deviceLabel: describeThisDevice() },
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncManagerEmail(): Promise<{ email: string; changed: boolean }> {
  const data = await requestManagerApi<{ ok: true; email: string; changed: boolean }>(
    '/api/manager/account/email-sync',
    { method: 'POST', body: {} }
  );
  return { email: data.email, changed: Boolean(data.changed) };
}

export async function listStaff(storeId: string): Promise<StaffMemberDto[]> {
  const data = await requestManagerApi<{ ok: true; staff: StaffMemberDto[] }>(
    `/api/manager/account/staff-list?storeId=${encodeURIComponent(storeId)}`
  );
  return data.staff ?? [];
}

export async function createStaffMember(input: {
  branchId: string;
  fullName: string;
  role: 'cashier' | 'assistant_manager';
  contact?: string;
  pin: string;
}): Promise<StaffMemberDto> {
  const data = await requestManagerApi<{ ok: true; worker: StaffMemberDto }>(
    '/api/manager/account/staff-create',
    { method: 'POST', body: input }
  );
  return data.worker;
}

export async function updateStaffMember(input: {
  workerId: string;
  fullName?: string;
  role?: 'cashier' | 'assistant_manager';
  status?: 'active' | 'suspended' | 'archived';
  contact?: string;
}): Promise<StaffMemberDto> {
  const data = await requestManagerApi<{ ok: true; worker: StaffMemberDto }>(
    '/api/manager/account/staff-update',
    { method: 'POST', body: input }
  );
  return data.worker;
}

export async function setStaffPin(workerId: string, pin: string): Promise<void> {
  await requestManagerApi<{ ok: true }>('/api/manager/account/staff-pin', {
    method: 'POST',
    body: { workerId, pin },
  });
}

/** "Sign in with Google" without an EPOS account: remove the empty login Google just created. */
export async function discardUnregisteredGoogleLogin(): Promise<void> {
  try {
    await requestManagerApi<{ ok: true }>('/api/manager/account/discard-unregistered', {
      method: 'POST',
      body: {},
    });
  } catch {
    // Best effort: the user is signed out either way.
  }
}

export async function setManagerAvatar(avatarKey: string): Promise<string> {
  const data = await requestManagerApi<{ ok: true; avatarKey: string }>('/api/manager/account/avatar', {
    method: 'POST',
    body: { avatarKey },
  });
  return data.avatarKey;
}

export async function sendManagerStoreOp(op: StoreOp): Promise<Record<string, unknown>> {
  const { opId, storeId, kind, data } = op;
  const res = await requestManagerApi<{ ok: true; result: Record<string, unknown> }>('/api/manager/account/store-op', {
    method: 'POST',
    body: { opId, storeId, kind, data },
  });
  return res.result;
}

export async function fetchManagerStoreSnapshot(
  storeId: string,
  version: number | null
): Promise<StoreSnapshot | { unchanged: true; version: number }> {
  const query = `storeId=${encodeURIComponent(storeId)}${version === null ? '' : `&version=${version}`}`;
  const res = await requestManagerApi<{ ok: true; snapshot: StoreSnapshot }>(`/api/manager/account/store-snapshot?${query}`);
  return res.snapshot;
}
