import { apiBaseUrl } from './supabaseAuthService';
import { describeThisDevice } from './deviceToken';
import type { StoreOp, StoreSnapshot } from './storeSync';

/**
 * Worker sign-in on any device (no manager session needed).
 * The worker session token lives in this browser only; the server keeps a hash.
 */

export interface TerminalBranch {
  branchId: string;
  branchName: string;
  location: string;
  storeId: string;
  storeName: string;
}

export interface TerminalStaff {
  workerId: string;
  fullName: string;
  role: 'cashier' | 'assistant_manager';
  status: 'active' | 'suspended';
  avatarKey?: string | null;
}

export type TerminalLookupResult =
  | { status: 'found'; branch: TerminalBranch; staff: TerminalStaff[] }
  | { status: 'not_found' | 'needs_manager_name' | 'ambiguous' };

export interface WorkerSessionInfo {
  valid: boolean;
  reason?: 'expired' | 'revoked' | 'suspended' | 'not_found';
  sessionId?: string;
  expiresAt?: string;
  businessId?: string;
  worker?: { id: string; fullName: string; role: 'cashier' | 'assistant_manager'; avatarKey?: string | null };
  branch?: { id: string; name: string; location: string };
  store?: { id: string; storeName: string; currency: string; inactivityLockMinutes: number };
}

export interface StoredWorkerSession {
  token: string;
  session: WorkerSessionInfo;
  /** Last time the worker used the till (for the reopen / idle PIN lock). */
  lastActiveAt: number;
}

export class TerminalApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const SESSION_KEY = 'pos_worker_session_v1';

async function call<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; sessionToken?: string } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.sessionToken) headers['X-Worker-Session'] = options.sessionToken;

  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new TerminalApiError(0, 'NETWORK_ERROR', 'No connection. Check the internet and try again.');
  }
  const payload = (await response.json().catch(() => null)) as
    | (T & { ok?: boolean; code?: string; error?: string })
    | null;
  if (!response.ok || !payload || payload.ok !== true) {
    throw new TerminalApiError(
      response.status,
      typeof payload?.code === 'string' ? payload.code : `HTTP_${response.status}`,
      typeof payload?.error === 'string' && payload.error
        ? payload.error
        : 'Something went wrong. Please try again.'
    );
  }
  return payload as T;
}

export async function lookupTerminal(input: {
  shopName: string;
  location: string;
  managerName?: string;
}): Promise<TerminalLookupResult> {
  const data = await call<TerminalLookupResult & { ok: true }>('/api/terminal/lookup', {
    method: 'POST',
    body: {
      shopName: input.shopName.trim(),
      location: input.location.trim(),
      ...(input.managerName?.trim() ? { managerName: input.managerName.trim() } : {}),
    },
  });
  return data;
}

export async function signInWorker(input: {
  branchId: string;
  workerId: string;
  pin: string;
}): Promise<StoredWorkerSession> {
  const data = await call<{ ok: true; token: string; session: WorkerSessionInfo }>('/api/terminal/signin', {
    method: 'POST',
    body: { ...input, deviceLabel: describeThisDevice() },
  });
  const stored: StoredWorkerSession = { token: data.token, session: data.session, lastActiveAt: Date.now() };
  saveWorkerSession(stored);
  return stored;
}

export async function fetchWorkerSession(token: string): Promise<WorkerSessionInfo> {
  const data = await call<{ ok: true; session: WorkerSessionInfo }>('/api/terminal/session', {
    sessionToken: token,
  });
  return data.session;
}

export async function unlockWorker(token: string, pin: string): Promise<WorkerSessionInfo> {
  const data = await call<{ ok: true; session: WorkerSessionInfo }>('/api/terminal/unlock', {
    method: 'POST',
    body: { pin },
    sessionToken: token,
  });
  return data.session;
}

export async function signOutWorker(token: string): Promise<void> {
  try {
    await call('/api/terminal/signout', { method: 'POST', sessionToken: token });
  } catch {
    // Signing out locally is enough if the server is unreachable.
  }
}

// ---------------------------------------------------------------------------
// Remembered worker on this device
// ---------------------------------------------------------------------------

export function loadWorkerSession(): StoredWorkerSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredWorkerSession;
    if (!parsed || typeof parsed.token !== 'string' || !/^[a-f0-9]{64}$/.test(parsed.token)) return null;
    if (!parsed.session?.worker || !parsed.session.branch || !parsed.session.store) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveWorkerSession(stored: StoredWorkerSession): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(stored));
  } catch {
    // Storage unavailable: the worker signs in again next time.
  }
}

export function touchWorkerSession(): void {
  const stored = loadWorkerSession();
  if (stored) saveWorkerSession({ ...stored, lastActiveAt: Date.now() });
}

export function clearWorkerSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

/** Void/refund approval: PIN of an assistant manager of this branch or the store's manager. */
export async function approveWithPin(
  token: string,
  pin: string
): Promise<{ id: string; name: string; role: 'Assistant Manager' | 'Manager' }> {
  const data = await call<{
    ok: true;
    approver: { id: string; name: string; role: 'Assistant Manager' | 'Manager' };
    approvalToken: string;
  }>('/api/terminal/approve', { method: 'POST', body: { pin }, sessionToken: token });
  approvalTokens.set(data.approver.id, data.approvalToken);
  return data.approver;
}

/** Icons this worker may choose (free presets, or generated when all 5 are taken). */
export async function fetchWorkerAvatarOptions(token: string): Promise<string[]> {
  const data = await call<{ ok: true; options: string[] }>('/api/terminal/avatar-options', { sessionToken: token });
  return data.options ?? [];
}

export async function setWorkerAvatar(token: string, avatarKey: string): Promise<string> {
  const data = await call<{ ok: true; avatarKey: string }>('/api/terminal/avatar', {
    method: 'POST',
    body: { avatarKey },
    sessionToken: token,
  });
  return data.avatarKey;
}

/** Server-signed proof of who approved, sent along with the void or refund. */
const approvalTokens = new Map<string, string>();
export const getApprovalToken = (approverId: string) => approvalTokens.get(approverId);

function currentToken(): string {
  const token = loadWorkerSession()?.token;
  if (!token) throw new TerminalApiError(401, 'WORKER_SESSION_ENDED', 'Your session has ended. Sign in again.');
  return token;
}

export async function sendWorkerStoreOp(op: StoreOp): Promise<Record<string, unknown>> {
  const { opId, storeId, kind, data, approvalToken } = op;
  const res = await call<{ ok: true; result: Record<string, unknown> }>('/api/terminal/op', {
    method: 'POST',
    body: { opId, storeId, kind, data, ...(approvalToken ? { approvalToken } : {}) },
    sessionToken: currentToken(),
  });
  return res.result;
}

export async function fetchWorkerStoreSnapshot(
  version: number | null
): Promise<StoreSnapshot | { unchanged: true; version: number }> {
  const res = await call<{ ok: true; snapshot: StoreSnapshot }>(
    `/api/terminal/snapshot${version === null ? '' : `?version=${version}`}`,
    { sessionToken: currentToken() }
  );
  return res.snapshot;
}
