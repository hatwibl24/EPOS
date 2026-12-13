import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { mapDatabaseError, type ManagerPinCredentialSnapshot, type PinHashAlgorithm } from './dataAccess.ts';
import { ApiError } from './errors.ts';
import type { ApiRequest } from './httpSecurity.ts';
import { hashManagerPinForStorage, verifyManagerPinSnapshot } from './managerPinService.ts';
import { createSupabaseAdminClient, type AuthRequest, type VerifiedManagerIdentity } from './supabaseAuth.ts';
import { validateUuid } from './validation.ts';

/**
 * Slice 2 server helpers: staff, worker sign-in on any device, manager trusted
 * devices and confirmed-email sync. Every database call goes through the
 * service_role-only `slice2_*` SECURITY DEFINER functions.
 */

export const SLICE2_ALLOWED_HEADERS = [
  'Content-Type',
  'Authorization',
  'X-Device-Token',
  'X-Worker-Session',
] as const;

export const WORKER_PIN_POLICY = {
  maxFailedAttempts: 5,
  lockoutSeconds: 15 * 60,
  rateLimitMax: 8,
  rateLimitWindowSeconds: 60,
  sessionTtlSeconds: 14 * 24 * 60 * 60,
} as const;

// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------

export function readHeader(req: ApiRequest, name: string): string | null {
  const raw = req.headers?.[name.toLowerCase()];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function readRouteAction(req: AuthRequest, allowed: readonly string[]): string {
  const fromParams = req.params?.action;
  const fromQuery = req.query?.action;
  const value =
    typeof fromParams === 'string'
      ? fromParams
      : typeof fromQuery === 'string'
        ? fromQuery
        : '';
  if (!allowed.includes(value)) {
    throw new ApiError(404, 'NOT_FOUND', 'API endpoint not found.');
  }
  return value;
}

export function readQueryUuid(req: AuthRequest, name: string): string {
  const raw = req.query?.[name];
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', `${name} is required.`);
  }
  return validateUuid(raw, name);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Coarse caller fingerprint for rate limiting (never stored in clear). */
export function clientFingerprint(req: ApiRequest): string {
  const forwarded = readHeader(req, 'x-forwarded-for');
  const ip =
    forwarded?.split(',')[0]?.trim() ||
    readHeader(req, 'x-real-ip') ||
    'unknown';
  return sha256Hex(`ip:${ip}`).slice(0, 32);
}

const OPAQUE_TOKEN_PATTERN = /^[a-f0-9]{64}$/;

/** Hash of the device token the browser keeps (32 random bytes, hex). */
export function readDeviceTokenHash(req: ApiRequest): string | null {
  const token = readHeader(req, 'x-device-token');
  if (!token || !OPAQUE_TOKEN_PATTERN.test(token)) return null;
  return sha256Hex(`device:${token}`);
}

export function readWorkerSessionHash(req: ApiRequest): string {
  const token = readHeader(req, 'x-worker-session');
  if (!token || !OPAQUE_TOKEN_PATTERN.test(token)) {
    throw new ApiError(401, 'WORKER_SESSION_REQUIRED', 'Sign in again to continue.');
  }
  return sha256Hex(`worker-session:${token}`);
}

export function newOpaqueToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function cleanDeviceLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120);
  return clean.length > 0 ? clean : null;
}

// ---------------------------------------------------------------------------
// Database access
// ---------------------------------------------------------------------------

function extractRetryAfter(message: string, fallback: number): number {
  const match = message.match(/RETRY_AFTER=(\d+)/);
  const parsed = match ? Number(match[1]) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function formatWait(seconds: number): string {
  if (seconds >= 60) {
    const mins = Math.ceil(seconds / 60);
    return `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  }
  return `${Math.max(1, seconds)}s`;
}

function textAfterCode(message: string, code: string): string {
  const idx = message.indexOf(code);
  if (idx < 0) return '';
  return message
    .slice(idx + code.length)
    .replace(/^:?RETRY_AFTER=\d+:/, '')
    .replace(/^:\s*/, '')
    .trim();
}

export function mapSlice2Error(error: { code?: string | null; message?: string | null }): never {
  const message = typeof error.message === 'string' ? error.message : '';

  if (message.includes('SLICE2_PIN_LOCKED_OUT:')) {
    const retry = extractRetryAfter(message, WORKER_PIN_POLICY.lockoutSeconds);
    throw new ApiError(429, 'PIN_LOCKED_OUT', `Too many incorrect PIN attempts. Try again in ${formatWait(retry)}.`, {
      headers: { 'Retry-After': String(retry) },
    });
  }
  if (message.includes('SLICE2_PIN_RATE_LIMITED:')) {
    const retry = extractRetryAfter(message, 60);
    throw new ApiError(429, 'PIN_RATE_LIMITED', `Too many attempts. Wait ${formatWait(retry)} and try again.`, {
      headers: { 'Retry-After': String(retry) },
    });
  }
  if (message.includes('SLICE2_PIN_NOT_CONFIGURED:')) {
    throw new ApiError(409, 'PIN_NOT_CONFIGURED', 'No PIN is set for this staff member yet. Ask your manager.');
  }
  for (const [code, status, apiCode] of [
    ['SLICE2_CONFLICT:', 409, 'CONFLICT'],
    ['SLICE2_FORBIDDEN:', 403, 'FORBIDDEN'],
    ['SLICE2_NOT_FOUND:', 404, 'NOT_FOUND'],
    ['SLICE2_VALIDATION_ERROR:', 400, 'VALIDATION_ERROR'],
  ] as const) {
    if (message.includes(code)) {
      throw new ApiError(status, apiCode, textAfterCode(message, code) || 'The request could not be completed.');
    }
  }
  return mapDatabaseError(error);
}

export async function callSlice2<T>(fn: string, params: Record<string, unknown>): Promise<T> {
  const client = createSupabaseAdminClient();
  let result: Awaited<ReturnType<typeof client.rpc>>;
  try {
    result = await client.rpc(fn, params);
  } catch {
    throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'The database is not reachable right now. Try again shortly.');
  }
  if (result.error) mapSlice2Error(result.error);
  return result.data as T;
}

export async function enforceRateLimit(bucket: string, max: number, windowSeconds: number): Promise<void> {
  const result = await callSlice2<{ allowed: boolean; retryAfterSeconds: number }>('slice2_hit_rate_limit', {
    p_bucket_key: bucket.slice(0, 200),
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (!result?.allowed) {
    const retry = Math.max(1, Number(result?.retryAfterSeconds ?? windowSeconds));
    throw new ApiError(429, 'RATE_LIMITED', `Too many requests. Wait ${formatWait(retry)} and try again.`, {
      headers: { 'Retry-After': String(retry) },
    });
  }
}

// ---------------------------------------------------------------------------
// Worker PIN hashing (same scrypt scheme as manager PINs, scoped per branch)
// ---------------------------------------------------------------------------

function workerPinScope(branchId: string): string {
  return `worker-branch:${branchId}`;
}

export function validateFourDigitPin(raw: unknown): string {
  if (typeof raw !== 'string' || !/^\d{4}$/.test(raw.trim())) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'PIN must be exactly 4 digits.', {
      details: [{ field: 'pin', message: 'PIN must be 4 digits.' }],
    });
  }
  return raw.trim();
}

export async function hashWorkerPin(branchId: string, pin: string) {
  return hashManagerPinForStorage(workerPinScope(branchId), validateFourDigitPin(pin));
}

export async function verifyWorkerPinSnapshot(
  branchId: string,
  pin: string,
  snapshot: { pin_hash: string; pin_salt: string; hash_algorithm: PinHashAlgorithm; failed_attempts: number }
): Promise<boolean> {
  const normalized: ManagerPinCredentialSnapshot = {
    pinHash: snapshot.pin_hash,
    pinSalt: snapshot.pin_salt,
    hashAlgorithm: snapshot.hash_algorithm,
    failedAttempts: snapshot.failed_attempts,
  };
  return verifyManagerPinSnapshot(workerPinScope(branchId), validateFourDigitPin(pin), normalized);
}

// ---------------------------------------------------------------------------
// Manager trusted devices
// ---------------------------------------------------------------------------

/** Set MANAGER_DEVICE_VERIFICATION=required in Vercel once email sending works. */
export function isDeviceVerificationRequired(): boolean {
  return (process.env.MANAGER_DEVICE_VERIFICATION ?? '').trim().toLowerCase() === 'required';
}

export async function isManagerDeviceTrusted(managerId: string, req: ApiRequest): Promise<boolean> {
  const hash = readDeviceTokenHash(req);
  if (!hash) return false;
  const result = await callSlice2<{ trusted: boolean }>('slice2_check_manager_device', {
    p_manager_id: managerId,
    p_device_token_hash: hash,
  });
  return Boolean(result?.trusted);
}

export async function requireTrustedManagerDevice(
  identity: VerifiedManagerIdentity,
  req: ApiRequest
): Promise<void> {
  if (!isDeviceVerificationRequired()) return;
  if (await isManagerDeviceTrusted(identity.id, req)) return;
  throw new ApiError(
    403,
    'DEVICE_NOT_VERIFIED',
    'This device has not been approved yet. Enter the 6-digit code we email you to continue.'
  );
}

export async function trustManagerDevice(
  identity: VerifiedManagerIdentity,
  req: ApiRequest,
  label: string | null
): Promise<void> {
  const hash = readDeviceTokenHash(req);
  if (!hash) {
    throw new ApiError(400, 'DEVICE_TOKEN_REQUIRED', 'This browser did not send a device identifier. Reload and try again.');
  }
  if (await isManagerDeviceTrusted(identity.id, req)) return;
  await callSlice2('slice2_trust_manager_device', {
    p_manager_id: identity.id,
    p_device_token_hash: hash,
    p_device_label: label,
  });
}

// ---------------------------------------------------------------------------
// Supabase Auth (public key) for emailed 6-digit codes
// ---------------------------------------------------------------------------

export function createPublicAuthClient(): SupabaseClient {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const key = (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  if (!url || !key) {
    throw new ApiError(503, 'AUTH_NOT_CONFIGURED', 'Supabase authentication is not configured on this server.');
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
