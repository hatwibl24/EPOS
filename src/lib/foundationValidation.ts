/**
 * Client-side payload constraints and validators synchronized verbatim with
 * `supabase/migrations/202612110001_slice0c_foundation_schema.sql` and
 * `api/_lib/validation.ts`.
 *
 * Client-side validation catches malformed inputs early for UX only; it is
 * NEVER treated as authorization. Enforcement occurs in PostgreSQL RLS,
 * database constraints/triggers, and verified server-side API endpoints.
 */

export const CLIENT_FOUNDATION_LIMITS = {
  idMin: 1,
  idMax: 128,
  idPattern: /^[a-zA-Z0-9_\-]+$/,
  uuidLength: 36,
  uuidPattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
  displayNameMin: 1,
  displayNameMax: 120,
  businessNameMin: 1,
  businessNameMax: 120,
  emailMin: 3,
  emailMax: 254,
  phoneMax: 32,
  phonePattern: /^[0-9+()\s-]*$/,
  storeNameMin: 1,
  storeNameMax: 120,
  currencyLength: 3,
  currencyPattern: /^[A-Z]{3}$/,
  branchNameMin: 1,
  branchNameMax: 120,
  branchLocationMin: 1,
  branchLocationMax: 200,
  inactivityLockMin: 1,
  inactivityLockMax: 60,
  membershipRoles: ['owner', 'manager'] as const,
  authProviders: ['google', 'email'] as const,
  lifecycleStatuses: ['active', 'archived'] as const,
} as const;

export type FoundationAuthProvider =
  (typeof CLIENT_FOUNDATION_LIMITS.authProviders)[number];
export type FoundationMembershipRole =
  (typeof CLIENT_FOUNDATION_LIMITS.membershipRoles)[number];
export type FoundationLifecycleStatus =
  (typeof CLIENT_FOUNDATION_LIMITS.lifecycleStatuses)[number];

const FORBIDDEN_EXTRA_KEYS = new Set<string>([
  'pin',
  'pincode',
  'pinhash',
  'pinsalt',
  'workerpin',
  'password',
  'passcode',
  'secret',
  'token',
  'jwt',
  'role',
  'roles',
  'membershiprole',
  'isadmin',
  'admin',
  'customclaims',
  'appmetadata',
  'permissions',
  'ownermanagerid',
  'ownerid',
  '__proto__',
  'constructor',
  'prototype',
]);

function assertAllowedKeys(
  raw: Record<string, unknown>,
  allowed: readonly string[],
  entityName: string
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(raw)) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9_]/g, '');
    const compact = normalized.replace(/_/g, '');
    if (FORBIDDEN_EXTRA_KEYS.has(normalized) || FORBIDDEN_EXTRA_KEYS.has(compact)) {
      throw new Error(`${entityName}: field "${key}" is forbidden.`);
    }
    if (!allowedSet.has(key)) {
      throw new Error(`${entityName}: unexpected field "${key}".`);
    }
  }
}

export function assertValidUuid(id: string, label: string): string {
  const trimmed = id.trim();
  if (
    trimmed.length !== CLIENT_FOUNDATION_LIMITS.uuidLength ||
    !CLIENT_FOUNDATION_LIMITS.uuidPattern.test(trimmed)
  ) {
    throw new Error(`${label} must be a valid UUID.`);
  }
  return trimmed.toLowerCase();
}

function validateOptionalPhone(phone: string | null | undefined): string | null | undefined {
  if (phone === undefined || phone === null) return phone;
  const trimmed = phone.trim();
  if (trimmed.length > CLIENT_FOUNDATION_LIMITS.phoneMax) {
    throw new Error(
      `Phone number must be at most ${CLIENT_FOUNDATION_LIMITS.phoneMax} characters.`
    );
  }
  if (!CLIENT_FOUNDATION_LIMITS.phonePattern.test(trimmed)) {
    throw new Error('Phone number contains unsupported characters.');
  }
  return trimmed;
}

export function validateManagerProfileDraft(input: {
  displayName: string;
  phone?: string | null;
  authProvider: FoundationAuthProvider;
}): {
  displayName: string;
  phone: string | null;
  authProvider: FoundationAuthProvider;
} {
  assertAllowedKeys(
    input as Record<string, unknown>,
    ['displayName', 'phone', 'authProvider'],
    'ManagerProfile'
  );

  const displayName = input.displayName.trim();
  if (
    displayName.length < CLIENT_FOUNDATION_LIMITS.displayNameMin ||
    displayName.length > CLIENT_FOUNDATION_LIMITS.displayNameMax
  ) {
    throw new Error('Display name must be between 1 and 120 characters.');
  }

  if (!CLIENT_FOUNDATION_LIMITS.authProviders.includes(input.authProvider)) {
    throw new Error('Unsupported authentication provider.');
  }

  const phone = validateOptionalPhone(input.phone) ?? null;
  return { displayName, phone, authProvider: input.authProvider };
}

export function validateManagerProfileUpdateDraft(input: {
  displayName: string;
  phone?: string | null;
}): {
  displayName: string;
  phone: string | null;
} {
  assertAllowedKeys(
    input as Record<string, unknown>,
    ['displayName', 'phone'],
    'ManagerProfileUpdate'
  );

  const displayName = input.displayName.trim();
  if (
    displayName.length < CLIENT_FOUNDATION_LIMITS.displayNameMin ||
    displayName.length > CLIENT_FOUNDATION_LIMITS.displayNameMax
  ) {
    throw new Error('Display name must be between 1 and 120 characters.');
  }

  const phone = validateOptionalPhone(input.phone) ?? null;
  return { displayName, phone };
}

export function validateBusinessFoundationDraft(input: {
  name: string;
}): {
  name: string;
} {
  assertAllowedKeys(input as Record<string, unknown>, ['name'], 'Business');

  const name = input.name.trim();
  if (
    name.length < CLIENT_FOUNDATION_LIMITS.businessNameMin ||
    name.length > CLIENT_FOUNDATION_LIMITS.businessNameMax
  ) {
    throw new Error('Business name must be between 1 and 120 characters.');
  }

  return { name };
}

export function validateStoreFoundationDraft(input: {
  businessId: string;
  storeName: string;
  currency: string;
  inactivityLockMinutes: number;
}): {
  businessId: string;
  storeName: string;
  currency: string;
  inactivityLockMinutes: number;
} {
  assertAllowedKeys(
    input as Record<string, unknown>,
    ['businessId', 'storeName', 'currency', 'inactivityLockMinutes'],
    'Store'
  );

  const businessId = assertValidUuid(input.businessId, 'Business ID');
  const storeName = input.storeName.trim();
  if (
    storeName.length < CLIENT_FOUNDATION_LIMITS.storeNameMin ||
    storeName.length > CLIENT_FOUNDATION_LIMITS.storeNameMax
  ) {
    throw new Error('Store name must be between 1 and 120 characters.');
  }

  const currency = input.currency.trim().toUpperCase();
  if (
    currency.length !== CLIENT_FOUNDATION_LIMITS.currencyLength ||
    !CLIENT_FOUNDATION_LIMITS.currencyPattern.test(currency)
  ) {
    throw new Error('Currency must be a 3-letter uppercase ISO code.');
  }

  const lockMinutes = input.inactivityLockMinutes;
  if (
    !Number.isInteger(lockMinutes) ||
    lockMinutes < CLIENT_FOUNDATION_LIMITS.inactivityLockMin ||
    lockMinutes > CLIENT_FOUNDATION_LIMITS.inactivityLockMax
  ) {
    throw new Error('Inactivity lock must be a whole number from 1 to 60 minutes.');
  }

  return { businessId, storeName, currency, inactivityLockMinutes: lockMinutes };
}

export function validateBranchFoundationDraft(input: {
  businessId: string;
  storeId: string;
  name: string;
  location: string;
  phone?: string | null;
  isPrimary: boolean;
}): {
  businessId: string;
  storeId: string;
  name: string;
  location: string;
  phone: string | null;
  isPrimary: boolean;
} {
  assertAllowedKeys(
    input as Record<string, unknown>,
    ['businessId', 'storeId', 'name', 'location', 'phone', 'isPrimary'],
    'Branch'
  );

  const businessId = assertValidUuid(input.businessId, 'Business ID');
  const storeId = assertValidUuid(input.storeId, 'Store ID');
  const name = input.name.trim();
  if (
    name.length < CLIENT_FOUNDATION_LIMITS.branchNameMin ||
    name.length > CLIENT_FOUNDATION_LIMITS.branchNameMax
  ) {
    throw new Error('Branch name must be between 1 and 120 characters.');
  }

  const location = input.location.trim();
  if (
    location.length < CLIENT_FOUNDATION_LIMITS.branchLocationMin ||
    location.length > CLIENT_FOUNDATION_LIMITS.branchLocationMax
  ) {
    throw new Error('Branch location must be between 1 and 200 characters.');
  }

  if (typeof input.isPrimary !== 'boolean') {
    throw new Error('isPrimary must be true or false.');
  }

  const phone = validateOptionalPhone(input.phone) ?? null;
  return { businessId, storeId, name, location, phone, isPrimary: input.isPrimary };
}
