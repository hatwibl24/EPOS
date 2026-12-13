import crypto from 'node:crypto';
import {
  createSupabaseFoundationRepository,
  type FoundationDataRepository,
  type ManagerPinCredentialSnapshot,
  type ManagerPinStatusRecord,
  type PinHashAlgorithm,
} from './dataAccess.ts';
import { ApiError } from './errors.ts';
import type { VerifiedManagerIdentity } from './supabaseAuth.ts';
import {
  assertNoClientPrivilegeFields,
  rejectUnknownKeys,
  requirePlainObject,
  validateEnum,
} from './validation.ts';

/**
 * Server-side manager override PIN credential & verification service.
 *
 * Security invariants:
 * - Plaintext PINs are never stored, returned, or written to audit logs.
 * - Credentials use 16-byte CSPRNG salts and Node `crypto.scrypt`
 *   (N=16384, r=8, p=1, dkLen=64 bytes), optionally keyed with server-side
 *   `PIN_HMAC_PEPPER` (`scrypt-pepper-v1`) when configured.
 * - Digest comparisons use `crypto.timingSafeEqual`.
 * - Sliding-window rate limiting and persistent consecutive-failure lockouts
 *   are enforced atomically in PostgreSQL via `SECURITY DEFINER` RPCs.
 */

export const MANAGER_PIN_POLICY = {
  pattern: /^\d{4}$/,
  maxFailedAttempts: 5,
  lockoutSeconds: 15 * 60,
  rateLimitMax: 8,
  rateLimitWindowSeconds: 60,
  scrypt: {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 32 * 1024 * 1024,
  },
  keyLenBytes: 64,
  saltBytes: 16,
} as const;

function getConfiguredPepper(): string | null {
  const raw = process.env.PIN_HMAC_PEPPER;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validateManagerPinInput(rawPin: unknown): string {
  if (typeof rawPin !== 'string') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Manager PIN must be a 4-digit string.', {
      details: [{ field: 'pin', message: 'Expected a 4-digit PIN string.' }],
    });
  }
  const clean = rawPin.trim();
  if (!MANAGER_PIN_POLICY.pattern.test(clean)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Manager PIN must be exactly 4 digits.', {
      details: [{ field: 'pin', message: 'PIN must consist of 4 numeric digits.' }],
    });
  }
  return clean;
}

function derivePasswordMaterial(
  managerId: string,
  pin: string,
  algorithm: PinHashAlgorithm
): Buffer {
  const scoped = `${managerId.toLowerCase()}:${pin}`;
  if (algorithm === 'scrypt-pepper-v1') {
    const pepper = getConfiguredPepper();
    if (!pepper) {
      throw new ApiError(
        503,
        'PIN_PEPPER_MISSING',
        'Server PIN pepper configuration is unavailable for verification.'
      );
    }
    return crypto.createHmac('sha256', pepper).update(scoped, 'utf8').digest();
  }
  return Buffer.from(scoped, 'utf8');
}

function scryptAsync(
  password: Buffer,
  salt: Buffer,
  keylen: number,
  options: crypto.ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export async function hashManagerPinForStorage(
  managerId: string,
  pin: string
): Promise<{
  pinHash: string;
  pinSalt: string;
  hashAlgorithm: PinHashAlgorithm;
}> {
  const cleanPin = validateManagerPinInput(pin);
  const saltBytes = crypto.randomBytes(MANAGER_PIN_POLICY.saltBytes);
  const algorithm: PinHashAlgorithm = getConfiguredPepper()
    ? 'scrypt-pepper-v1'
    : 'scrypt-v1';
  const material = derivePasswordMaterial(managerId, cleanPin, algorithm);
  const derived = await scryptAsync(
    material,
    saltBytes,
    MANAGER_PIN_POLICY.keyLenBytes,
    MANAGER_PIN_POLICY.scrypt
  );

  return {
    pinHash: derived.toString('hex'),
    pinSalt: saltBytes.toString('hex'),
    hashAlgorithm: algorithm,
  };
}

export async function verifyManagerPinSnapshot(
  managerId: string,
  pin: string,
  snapshot: ManagerPinCredentialSnapshot
): Promise<boolean> {
  const cleanPin = validateManagerPinInput(pin);
  if (
    !/^[a-f0-9]{128}$/i.test(snapshot.pinHash) ||
    !/^[a-f0-9]{32}$/i.test(snapshot.pinSalt)
  ) {
    return false;
  }

  const saltBytes = Buffer.from(snapshot.pinSalt, 'hex');
  const expectedBytes = Buffer.from(snapshot.pinHash, 'hex');
  const material = derivePasswordMaterial(managerId, cleanPin, snapshot.hashAlgorithm);
  const candidateBytes = await scryptAsync(
    material,
    saltBytes,
    expectedBytes.byteLength,
    MANAGER_PIN_POLICY.scrypt
  );

  if (candidateBytes.byteLength !== expectedBytes.byteLength) {
    return false;
  }
  return crypto.timingSafeEqual(candidateBytes, expectedBytes);
}

function formatWaitText(seconds: number): string {
  if (seconds >= 60) {
    const mins = Math.ceil(seconds / 60);
    return `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  }
  return `${Math.max(1, seconds)}s`;
}

export interface ManagerPinPolicyOverrides {
  maxFailedAttempts?: number;
  lockoutSeconds?: number;
  rateLimitMax?: number;
  rateLimitWindowSeconds?: number;
}

export function createManagerPinService(
  repo: FoundationDataRepository = createSupabaseFoundationRepository(),
  overrides?: ManagerPinPolicyOverrides
) {
  const maxFailedAttempts =
    overrides?.maxFailedAttempts ?? MANAGER_PIN_POLICY.maxFailedAttempts;
  const lockoutSeconds =
    overrides?.lockoutSeconds ?? MANAGER_PIN_POLICY.lockoutSeconds;
  const rateLimitMax = overrides?.rateLimitMax ?? MANAGER_PIN_POLICY.rateLimitMax;
  const rateLimitWindowSeconds =
    overrides?.rateLimitWindowSeconds ?? MANAGER_PIN_POLICY.rateLimitWindowSeconds;

  async function getPinStatus(
    identity: VerifiedManagerIdentity
  ): Promise<ManagerPinStatusRecord> {
    return repo.getManagerPinStatus(identity.id);
  }

  async function setPin(
    identity: VerifiedManagerIdentity,
    rawBody: unknown
  ): Promise<{ configured: boolean; rotated: boolean }> {
    const body = requirePlainObject(rawBody);
    assertNoClientPrivilegeFields(body);
    rejectUnknownKeys(body, ['pin']);
    const cleanPin = validateManagerPinInput(body.pin);

    const hashed = await hashManagerPinForStorage(identity.id, cleanPin);
    return repo.setManagerPinCredential(identity.id, hashed);
  }

  async function verifyPin(
    identity: VerifiedManagerIdentity,
    rawBody: unknown
  ): Promise<{ verified: true }> {
    const body = requirePlainObject(rawBody);
    assertNoClientPrivilegeFields(body);
    rejectUnknownKeys(body, ['action', 'pin']);
    if (body.action !== undefined) {
      validateEnum(body.action, ['verify'] as const, 'action');
    }
    const cleanPin = validateManagerPinInput(body.pin);

    const snapshot = await repo.beginManagerPinVerification(identity.id, {
      rateLimitMax,
      rateLimitWindowSeconds,
    });

    const matched = await verifyManagerPinSnapshot(identity.id, cleanPin, snapshot);
    const completion = await repo.completeManagerPinVerification(identity.id, {
      succeeded: matched,
      maxFailedAttempts,
      lockoutSeconds,
    });

    if (completion.verified) {
      return { verified: true };
    }

    if (completion.lockedUntil) {
      const waitSeconds = Math.max(1, completion.retryAfterSeconds || lockoutSeconds);
      throw new ApiError(
        429,
        'PIN_LOCKED_OUT',
        `Too many incorrect manager PIN attempts. Try again in ${formatWaitText(waitSeconds)}.`,
        { headers: { 'Retry-After': String(waitSeconds) } }
      );
    }

    const attemptsLeftText =
      completion.remainingAttempts === 1
        ? '1 attempt remaining before lockout.'
        : `${completion.remainingAttempts} attempts remaining before lockout.`;
    throw new ApiError(
      403,
      'PIN_INVALID',
      `Incorrect Manager PIN. ${attemptsLeftText}`
    );
  }

  return {
    getPinStatus,
    setPin,
    verifyPin,
  };
}
