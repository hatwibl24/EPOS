import type { ApiRequest } from './httpSecurity.ts';
import { ApiError, type ValidationIssue } from './errors.ts';

/**
 * Validation limits synchronized verbatim with
 * `supabase/migrations/202612110001_slice0c_foundation_schema.sql`.
 */
export const FOUNDATION_CONSTRAINTS = {
  id: {
    minLength: 1,
    maxLength: 128,
    pattern: /^[a-zA-Z0-9_\-]+$/,
  },
  uuid: {
    minLength: 36,
    maxLength: 36,
    pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  },
  displayName: {
    minLength: 1,
    maxLength: 120,
  },
  businessName: {
    minLength: 1,
    maxLength: 120,
  },
  email: {
    minLength: 3,
    maxLength: 254,
  },
  phone: {
    minLength: 0,
    maxLength: 32,
    pattern: /^[0-9+()\s-]*$/,
  },
  storeName: {
    minLength: 1,
    maxLength: 120,
  },
  currency: {
    minLength: 3,
    maxLength: 3,
    pattern: /^[A-Z]{3}$/,
  },
  branchName: {
    minLength: 1,
    maxLength: 120,
  },
  branchLocation: {
    minLength: 1,
    maxLength: 200,
  },
  inactivityLockMinutes: {
    min: 1,
    max: 60,
    defaultValue: 3,
  },
  auditAction: {
    minLength: 1,
    maxLength: 120,
  },
  auditEntityType: {
    minLength: 1,
    maxLength: 80,
  },
  membershipRoles: ['owner', 'manager'] as const,
  authProviders: ['google', 'email'] as const,
  lifecycleStatuses: ['active', 'archived'] as const,
  auditActorTypes: ['manager', 'assistant_manager', 'cashier', 'system'] as const,
} as const;

const CLIENT_PRIVILEGE_KEYS = new Set<string>([
  'role',
  'roles',
  'membershiprole',
  'membershipstatus',
  'servicerole',
  'isadmin',
  'admin',
  'superadmin',
  'issuperadmin',
  'permissions',
  'permission',
  'customclaims',
  'claims',
  'appmetadata',
  'authprovider',
  'emailverified',
  'emailconfirmedat',
  'owneruid',
  'ownerid',
  'ownermanagerid',
  'managerid',
  'userid',
  'uid',
  'tenantid',
  'storepermissions',
  'branchpermissions',
]);

const EXACT_SECRET_KEYS = new Set<string>([
  'pin',
  'pins',
  'password',
  'passwd',
  'passcode',
  'secret',
  'token',
  'jwt',
  'otp',
  'cookie',
  'authorization',
  'privatekey',
  'clientsecret',
  'serviceaccount',
  'apikey',
]);

const SECRET_KEY_SUFFIXES = [
  'pin',
  'pincode',
  'pinhash',
  'pinsalt',
  'password',
  'passcode',
  'secret',
  'token',
  'privatekey',
  'apikey',
] as const;

const DEFAULT_MAX_BODY_BYTES = 64 * 1024;
const MAX_SCAN_DEPTH = 10;

function normalizeFieldKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isForbiddenSecretKey(key: string): boolean {
  const normalized = normalizeFieldKey(key);
  if (!normalized || normalized === 'spin') return false;
  if (EXACT_SECRET_KEYS.has(normalized)) return true;
  return SECRET_KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/**
 * Safely parses a JSON request body from Express or Vercel runtimes with a
 * strict payload size cap.
 */
export function readJsonBody(
  req: ApiRequest,
  options?: { maxBytes?: number; allowEmpty?: boolean }
): unknown {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BODY_BYTES;
  const allowEmpty = options?.allowEmpty ?? false;
  const raw = req.body;

  if (raw === undefined || raw === null) {
    if (allowEmpty) return {};
    throw new ApiError(400, 'EMPTY_BODY', 'Request body is required.');
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (allowEmpty) return {};
      throw new ApiError(400, 'EMPTY_BODY', 'Request body is required.');
    }
    if (Buffer.byteLength(trimmed, 'utf8') > maxBytes) {
      throw new ApiError(
        413,
        'PAYLOAD_TOO_LARGE',
        'Request body exceeds the maximum allowed size.'
      );
    }
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      throw new ApiError(
        400,
        'INVALID_JSON',
        'Request body must be valid JSON.'
      );
    }
  }

  if (Buffer.isBuffer(raw)) {
    if (raw.byteLength === 0) {
      if (allowEmpty) return {};
      throw new ApiError(400, 'EMPTY_BODY', 'Request body is required.');
    }
    if (raw.byteLength > maxBytes) {
      throw new ApiError(
        413,
        'PAYLOAD_TOO_LARGE',
        'Request body exceeds the maximum allowed size.'
      );
    }
    try {
      return JSON.parse(raw.toString('utf8')) as unknown;
    } catch {
      throw new ApiError(
        400,
        'INVALID_JSON',
        'Request body must be valid JSON.'
      );
    }
  }

  if (typeof raw === 'object') {
    let serializedSize = 0;
    try {
      serializedSize = Buffer.byteLength(JSON.stringify(raw), 'utf8');
    } catch {
      throw new ApiError(
        400,
        'INVALID_JSON',
        'Request body could not be processed as JSON.'
      );
    }
    if (serializedSize > maxBytes) {
      throw new ApiError(
        413,
        'PAYLOAD_TOO_LARGE',
        'Request body exceeds the maximum allowed size.'
      );
    }
    return raw;
  }

  throw new ApiError(
    400,
    'INVALID_JSON',
    'Request body must be a JSON object.'
  );
}

export function requirePlainObject(
  value: unknown,
  field = 'body'
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `${field} must be a JSON object.`,
      { details: [{ field, message: 'Expected a JSON object.' }] }
    );
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `${field} must be a plain JSON object.`,
      { details: [{ field, message: 'Expected a plain JSON object.' }] }
    );
  }
  return value as Record<string, unknown>;
}

/**
 * Rejects payloads attempting to supply client-asserted roles, ownership IDs,
 * or authorization permissions.
 */
export function assertNoClientPrivilegeFields(
  value: unknown,
  pathPrefix = '',
  depth = 0,
  seen: WeakSet<object> = new WeakSet()
): void {
  if (value === null || typeof value !== 'object' || depth > MAX_SCAN_DEPTH) {
    return;
  }
  if (seen.has(value)) return;
  seen.add(value);

  const violations: ValidationIssue[] = [];
  const entries = Array.isArray(value)
    ? value.map((item, index) => [String(index), item] as const)
    : Object.entries(value as Record<string, unknown>);

  for (const [key, entry] of entries) {
    const fieldPath = pathPrefix ? `${pathPrefix}.${key}` : key;
    if (!Array.isArray(value) && CLIENT_PRIVILEGE_KEYS.has(normalizeFieldKey(key))) {
      violations.push({
        field: fieldPath,
        message: 'Authorization and ownership fields cannot be supplied by clients.',
      });
      continue;
    }
    if (entry !== null && typeof entry === 'object') {
      assertNoClientPrivilegeFields(entry, fieldPath, depth + 1, seen);
    }
  }

  if (violations.length > 0) {
    throw new ApiError(
      400,
      'FORBIDDEN_CLIENT_FIELD',
      'Client-supplied role, ownership, or permission fields are not permitted.',
      { details: violations }
    );
  }
}

/**
 * Rejects payloads containing plaintext PINs, passwords, tokens, or private
 * key material on foundation endpoints.
 */
export function assertNoSecretFields(
  value: unknown,
  pathPrefix = '',
  depth = 0,
  seen: WeakSet<object> = new WeakSet()
): void {
  if (value === null || typeof value !== 'object' || depth > MAX_SCAN_DEPTH) {
    return;
  }
  if (seen.has(value)) return;
  seen.add(value);

  const violations: ValidationIssue[] = [];
  const entries = Array.isArray(value)
    ? value.map((item, index) => [String(index), item] as const)
    : Object.entries(value as Record<string, unknown>);

  for (const [key, entry] of entries) {
    const fieldPath = pathPrefix ? `${pathPrefix}.${key}` : key;
    if (!Array.isArray(value) && isForbiddenSecretKey(key)) {
      violations.push({
        field: fieldPath,
        message: 'Credentials, PINs, and secrets are not permitted in this payload.',
      });
      continue;
    }
    if (entry !== null && typeof entry === 'object') {
      assertNoSecretFields(entry, fieldPath, depth + 1, seen);
    }
  }

  if (violations.length > 0) {
    throw new ApiError(
      400,
      'FORBIDDEN_SECRET_FIELD',
      'Credentials, PINs, and secret fields are not permitted in this payload.',
      { details: violations }
    );
  }
}

export function rejectUnknownKeys(
  obj: Record<string, unknown>,
  allowedKeys: readonly string[]
): void {
  const allowed = new Set(allowedKeys);
  const unknown = Object.keys(obj).filter(
    (key) => key === '__proto__' || key === 'constructor' || key === 'prototype' || !allowed.has(key)
  );
  if (unknown.length > 0) {
    throw new ApiError(
      400,
      'UNKNOWN_FIELDS',
      'Request contains unexpected fields.',
      {
        details: unknown.map((field) => ({
          field,
          message: 'Field is not allowed.',
        })),
      }
    );
  }
}

export function validateString(
  value: unknown,
  field: string,
  options: {
    minLength?: number;
    maxLength: number;
    pattern?: RegExp;
    trim?: boolean;
  }
): string {
  if (typeof value !== 'string') {
    throw new ApiError(400, 'VALIDATION_ERROR', `${field} must be a string.`, {
      details: [{ field, message: 'Expected a string.' }],
    });
  }
  const normalized = options.trim === false ? value : value.trim();
  const minLength = options.minLength ?? 0;

  if (normalized.length < minLength) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `${field} must be at least ${minLength} character(s).`,
      { details: [{ field, message: `Minimum length is ${minLength}.` }] }
    );
  }
  if (normalized.length > options.maxLength) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `${field} must be at most ${options.maxLength} character(s).`,
      { details: [{ field, message: `Maximum length is ${options.maxLength}.` }] }
    );
  }
  if (options.pattern && !options.pattern.test(normalized)) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `${field} contains an invalid format.`,
      { details: [{ field, message: 'Value does not match expected format.' }] }
    );
  }
  return normalized;
}

export function validateId(value: unknown, field: string): string {
  return validateString(value, field, FOUNDATION_CONSTRAINTS.id);
}

export function validateUuid(value: unknown, field: string): string {
  return validateString(value, field, FOUNDATION_CONSTRAINTS.uuid).toLowerCase();
}

export function validateEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string
): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `${field} must be one of: ${allowed.join(', ')}.`,
      { details: [{ field, message: `Allowed values: ${allowed.join(', ')}.` }] }
    );
  }
  return value as T;
}

export function validateInteger(
  value: unknown,
  field: string,
  options: { min: number; max: number }
): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isInteger(value)
  ) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `${field} must be a whole number.`,
      { details: [{ field, message: 'Expected an integer.' }] }
    );
  }
  if (value < options.min || value > options.max) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `${field} must be between ${options.min} and ${options.max}.`,
      {
        details: [
          {
            field,
            message: `Value must be between ${options.min} and ${options.max}.`,
          },
        ],
      }
    );
  }
  return value;
}

export function validateBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ApiError(400, 'VALIDATION_ERROR', `${field} must be a boolean.`, {
      details: [{ field, message: 'Expected true or false.' }],
    });
  }
  return value;
}
