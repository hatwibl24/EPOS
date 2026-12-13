import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './errors.ts';
import { createSupabaseAdminClient } from './supabaseAuth.ts';
import {
  FOUNDATION_CONSTRAINTS,
  validateBoolean,
  validateEnum,
  validateInteger,
  validateString,
  validateUuid,
} from './validation.ts';

/**
 * Trusted server-side Supabase foundation repository (Stage 4 – Slices 0C & 1).
 *
 * Security invariants:
 * - Instantiates the privileged Supabase client lazily via
 *   `createSupabaseAdminClient()`, failing closed with HTTP 503 when
 *   `SUPABASE_URL` or `SUPABASE_SECRET_KEY` is absent.
 * - Strictly operates within the narrowed Slice 0C table privileges plus the
 *   Slice 1 atomic SECURITY DEFINER creation RPCs:
 *     - public.managers:             SELECT, INSERT, UPDATE
 *     - public.businesses:           SELECT
 *     - public.business_memberships: SELECT
 *     - public.stores:               SELECT
 *     - public.branches:             SELECT
 *     - public.audit_logs:           SELECT, INSERT (append-only)
 *     - RPCs (service_role EXECUTE): slice1_create_business_atomic,
 *       slice1_create_store_atomic, slice1_create_branch_atomic (each writes
 *       entity + audit_logs + private.manager_idempotency_records atomically)
 *     - private.* tables:            NO DIRECT ACCESS
 * - Because privileged server credentials bypass PostgreSQL RLS, every tenant
 *   read and RPC re-verifies verified manager state, active
 *   `public.business_memberships` status, required role (`owner` for
 *   mutations), parent-child tenant linkage, and active lifecycle status.
 * - Every query uses explicit column projections, parameterized filters, and
 *   bounded row limits.
 * - Operational POS tables (sales, inventory, refunds, shifts, workers, worker
 *   PIN credentials, worker sessions) remain out of scope in Slice 1.
 */

export type FoundationAuthProvider =
  (typeof FOUNDATION_CONSTRAINTS.authProviders)[number];
export type FoundationMembershipRole =
  (typeof FOUNDATION_CONSTRAINTS.membershipRoles)[number];
export type FoundationLifecycleStatus =
  (typeof FOUNDATION_CONSTRAINTS.lifecycleStatuses)[number];
export type FoundationAuditActorType =
  (typeof FOUNDATION_CONSTRAINTS.auditActorTypes)[number];

export interface ManagerProfileRecord {
  id: string;
  email: string;
  displayName: string;
  phone: string | null;
  authProvider: FoundationAuthProvider;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessRecord {
  id: string;
  name: string;
  ownerManagerId: string;
  status: FoundationLifecycleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessMembershipRecord {
  id: string;
  businessId: string;
  managerId: string;
  role: FoundationMembershipRole;
  status: 'active' | 'revoked';
  createdAt: string;
  updatedAt: string;
}

export interface StoreRecord {
  id: string;
  businessId: string;
  ownerManagerId: string;
  storeName: string;
  currency: string;
  inactivityLockMinutes: number;
  status: FoundationLifecycleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BranchRecord {
  id: string;
  businessId: string;
  storeId: string;
  ownerManagerId: string;
  name: string;
  location: string;
  phone: string | null;
  isPrimary: boolean;
  status: FoundationLifecycleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface FoundationAuditLogInput {
  businessId: string;
  storeId?: string | null;
  branchId?: string | null;
  actorType: FoundationAuditActorType;
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
}

export interface FoundationAuditLogRecord {
  id: string;
  businessId: string;
  storeId: string | null;
  branchId: string | null;
  actorType: FoundationAuditActorType;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface IdempotencyExecutionInput {
  requestKeyHash: string;
  payloadHash: string;
  source?: 'api' | 'onboarding';
  operation?: string;
}

export type PinHashAlgorithm = 'scrypt-v1' | 'scrypt-pepper-v1';

export interface ManagerPinStatusRecord {
  configured: boolean;
  lockedUntil: string | null;
  failedAttempts: number;
}

export interface ManagerPinCredentialSnapshot {
  pinHash: string;
  pinSalt: string;
  hashAlgorithm: PinHashAlgorithm;
  failedAttempts: number;
}

export interface ManagerPinCompletionResult {
  verified: boolean;
  failedAttempts: number;
  lockedUntil: string | null;
  remainingAttempts: number;
  retryAfterSeconds: number;
}

export interface FoundationDataRepository {
  getManagerProfile(managerId: string): Promise<ManagerProfileRecord | null>;
  upsertOwnManagerProfile(
    managerId: string,
    email: string,
    input: {
      displayName: string;
      phone?: string | null;
      authProvider: FoundationAuthProvider;
    }
  ): Promise<ManagerProfileRecord>;
  getMembership(
    businessId: string,
    managerId: string
  ): Promise<BusinessMembershipRecord | null>;
  listActiveMembershipsForManager(
    managerId: string
  ): Promise<BusinessMembershipRecord[]>;
  listBusinessesForManager(managerId: string): Promise<BusinessRecord[]>;
  createBusiness(
    managerId: string,
    input: { name: string },
    idempotency: IdempotencyExecutionInput
  ): Promise<{ replayed: boolean; business: BusinessRecord }>;
  listStoresForBusiness(
    businessId: string,
    managerId: string
  ): Promise<StoreRecord[]>;
  createStore(
    businessId: string,
    managerId: string,
    input: {
      storeName: string;
      currency: string;
      inactivityLockMinutes: number;
      primaryBranch?: {
        name: string;
        location: string;
        phone?: string | null;
      } | null;
    },
    idempotency: IdempotencyExecutionInput
  ): Promise<{ replayed: boolean; store: StoreRecord }>;
  listBranchesForStore(
    businessId: string,
    storeId: string,
    managerId: string
  ): Promise<BranchRecord[]>;
  createBranch(
    businessId: string,
    storeId: string,
    managerId: string,
    input: {
      name: string;
      location: string;
      phone?: string | null;
      isPrimary: boolean;
    },
    idempotency: IdempotencyExecutionInput
  ): Promise<{ replayed: boolean; branch: BranchRecord }>;
  recordAuditLog(entry: FoundationAuditLogInput): Promise<void>;
  listAuditLogsByRequestKey(
    businessIds: string[],
    actorId: string,
    requestKeyHash: string
  ): Promise<FoundationAuditLogRecord[]>;
  getManagerPinStatus(managerId: string): Promise<ManagerPinStatusRecord>;
  setManagerPinCredential(
    managerId: string,
    input: {
      pinHash: string;
      pinSalt: string;
      hashAlgorithm: PinHashAlgorithm;
    }
  ): Promise<{ configured: boolean; rotated: boolean }>;
  beginManagerPinVerification(
    managerId: string,
    options: {
      rateLimitMax: number;
      rateLimitWindowSeconds: number;
    }
  ): Promise<ManagerPinCredentialSnapshot>;
  completeManagerPinVerification(
    managerId: string,
    input: {
      succeeded: boolean;
      maxFailedAttempts: number;
      lockoutSeconds: number;
    }
  ): Promise<ManagerPinCompletionResult>;
}

const MAX_LIST_LIMIT = 100;

const MANAGER_COLUMNS =
  'id, email, display_name, phone, auth_provider, created_at, updated_at';
const BUSINESS_COLUMNS =
  'id, name, owner_manager_id, status, created_at, updated_at';
const MEMBERSHIP_COLUMNS =
  'id, business_id, manager_id, role, status, created_at, updated_at';
const STORE_COLUMNS =
  'id, business_id, owner_manager_id, store_name, currency, inactivity_lock_minutes, status, created_at, updated_at';
const BRANCH_COLUMNS =
  'id, business_id, store_id, owner_manager_id, name, location, phone, is_primary, status, created_at, updated_at';
const AUDIT_LOG_COLUMNS =
  'id, business_id, store_id, branch_id, actor_type, actor_id, action, entity_type, entity_id, metadata, created_at';

function extractRetryAfterSeconds(message: string, fallbackSeconds: number): number {
  const match = message.match(/RETRY_AFTER=(\d+)/);
  if (!match) return fallbackSeconds;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackSeconds;
}

function formatWaitDuration(seconds: number): string {
  if (seconds >= 60) {
    const mins = Math.ceil(seconds / 60);
    return `${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
  }
  return `${seconds}s`;
}

export function mapDatabaseError(
  error: { code?: string | null; message?: string | null },
  conflictMessage = 'A conflicting record already exists.'
): never {
  const message = typeof error.message === 'string' ? error.message : '';
  if (message.includes('SLICE1_PIN_LOCKED_OUT:')) {
    const retryAfter = extractRetryAfterSeconds(message, 900);
    throw new ApiError(
      429,
      'PIN_LOCKED_OUT',
      `Too many incorrect manager PIN attempts. Try again in ${formatWaitDuration(retryAfter)}.`,
      { headers: { 'Retry-After': String(retryAfter) } }
    );
  }
  if (message.includes('SLICE1_PIN_RATE_LIMITED:')) {
    const retryAfter = extractRetryAfterSeconds(message, 60);
    throw new ApiError(
      429,
      'PIN_RATE_LIMITED',
      `Too many PIN verification attempts. Wait ${formatWaitDuration(retryAfter)} before trying again.`,
      { headers: { 'Retry-After': String(retryAfter) } }
    );
  }
  if (message.includes('SLICE1_PIN_NOT_CONFIGURED:')) {
    throw new ApiError(
      409,
      'PIN_NOT_CONFIGURED',
      'Set a manager override PIN in Manager Settings before using manager PIN authorization.'
    );
  }
  if (message.includes('SLICE1_IDEMPOTENCY_KEY_REUSED:')) {
    throw new ApiError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used with a different request payload.'
    );
  }
  if (message.includes('SLICE1_PROFILE_REQUIRED:')) {
    throw new ApiError(
      409,
      'PROFILE_REQUIRED',
      'Complete manager onboarding before creating additional businesses.'
    );
  }
  if (message.includes('SLICE1_FORBIDDEN:')) {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'You do not have permission to perform this operation.'
    );
  }
  if (message.includes('SLICE1_RESOURCE_ARCHIVED:')) {
    throw new ApiError(
      409,
      'RESOURCE_ARCHIVED',
      'This resource is archived and can no longer be modified.'
    );
  }
  if (message.includes('SLICE1_VALIDATION_ERROR:')) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'The requested change violates a database integrity constraint.'
    );
  }

  switch (error.code) {
    case '23505':
      throw new ApiError(409, 'CONFLICT', conflictMessage);
    case '23503':
    case '23514':
    case '22P02':
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'The requested change violates a database integrity constraint.'
      );
    case '42501':
      throw new ApiError(
        403,
        'FORBIDDEN',
        'You do not have permission to perform this operation.'
      );
    case '42P01':
    case '42883':
    case 'PGRST202':
      throw new ApiError(
        503,
        'SCHEMA_NOT_READY',
        'Database Slice 1 RPC migrations have not been applied yet.'
      );
    default:
      throw new ApiError(
        503,
        'DATABASE_ERROR',
        'Unable to complete the database operation at this time.'
      );
  }
}

function validateIdempotencyExecutionInput(idempotency: IdempotencyExecutionInput): {
  requestKeyHash: string;
  payloadHash: string;
  source: 'api' | 'onboarding';
  operation: string | null;
} {
  const requestKeyHash = validateString(idempotency.requestKeyHash, 'requestKeyHash', {
    minLength: 64,
    maxLength: 64,
    pattern: /^[a-f0-9]{64}$/i,
  }).toLowerCase();
  const payloadHash = validateString(idempotency.payloadHash, 'payloadHash', {
    minLength: 64,
    maxLength: 64,
    pattern: /^[a-f0-9]{64}$/i,
  }).toLowerCase();
  const source =
    idempotency.source === undefined
      ? 'api'
      : validateEnum(idempotency.source, ['api', 'onboarding'] as const, 'source');
  const operation =
    idempotency.operation === undefined
      ? null
      : validateString(idempotency.operation, 'operation', {
          minLength: 1,
          maxLength: 120,
        });
  return { requestKeyHash, payloadHash, source, operation };
}

function mapManagerRow(row: Record<string, unknown>): ManagerProfileRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    displayName: String(row.display_name),
    phone: typeof row.phone === 'string' && row.phone.length > 0 ? row.phone : null,
    authProvider: row.auth_provider as FoundationAuthProvider,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapBusinessRow(row: Record<string, unknown>): BusinessRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    ownerManagerId: String(row.owner_manager_id),
    status: row.status as FoundationLifecycleStatus,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapMembershipRow(row: Record<string, unknown>): BusinessMembershipRecord {
  return {
    id: String(row.id),
    businessId: String(row.business_id),
    managerId: String(row.manager_id),
    role: row.role as FoundationMembershipRole,
    status: row.status as 'active' | 'revoked',
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapStoreRow(row: Record<string, unknown>): StoreRecord {
  return {
    id: String(row.id),
    businessId: String(row.business_id),
    ownerManagerId: String(row.owner_manager_id),
    storeName: String(row.store_name),
    currency: String(row.currency),
    inactivityLockMinutes: Number(row.inactivity_lock_minutes),
    status: row.status as FoundationLifecycleStatus,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapBranchRow(row: Record<string, unknown>): BranchRecord {
  return {
    id: String(row.id),
    businessId: String(row.business_id),
    storeId: String(row.store_id),
    ownerManagerId: String(row.owner_manager_id),
    name: String(row.name),
    location: String(row.location),
    phone: typeof row.phone === 'string' && row.phone.length > 0 ? row.phone : null,
    isPrimary: Boolean(row.is_primary),
    status: row.status as FoundationLifecycleStatus,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapAuditLogRow(row: Record<string, unknown>): FoundationAuditLogRecord {
  const rawMeta = row.metadata;
  const metadata =
    rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)
      ? (rawMeta as Record<string, unknown>)
      : {};
  return {
    id: String(row.id),
    businessId: String(row.business_id),
    storeId: typeof row.store_id === 'string' ? row.store_id : null,
    branchId: typeof row.branch_id === 'string' ? row.branch_id : null,
    actorType: row.actor_type as FoundationAuditActorType,
    actorId: typeof row.actor_id === 'string' ? row.actor_id : null,
    action: String(row.action),
    entityType: String(row.entity_type),
    entityId: String(row.entity_id),
    metadata,
    createdAt: String(row.created_at),
  };
}

async function requireActiveMembership(
  client: SupabaseClient,
  businessId: string,
  managerId: string,
  requiredRole?: FoundationMembershipRole
): Promise<BusinessMembershipRecord> {
  const { data, error } = await client
    .from('business_memberships')
    .select(MEMBERSHIP_COLUMNS)
    .eq('business_id', businessId)
    .eq('manager_id', managerId)
    .eq('status', 'active')
    .maybeSingle();

  if (error) {
    mapDatabaseError(error);
  }
  if (!data) {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Active membership in this business is required.'
    );
  }

  const membership = mapMembershipRow(data as Record<string, unknown>);
  if (requiredRole && membership.role !== requiredRole) {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Owner permission in this business is required.'
    );
  }
  return membership;
}

async function requireStoreInBusiness(
  client: SupabaseClient,
  businessId: string,
  storeId: string,
  requireActive: boolean
): Promise<StoreRecord> {
  const { data, error } = await client
    .from('stores')
    .select(STORE_COLUMNS)
    .eq('id', storeId)
    .eq('business_id', businessId)
    .maybeSingle();

  if (error) mapDatabaseError(error);
  if (!data) {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Store was not found inside your authorized business.'
    );
  }
  const store = mapStoreRow(data as Record<string, unknown>);
  if (requireActive && store.status !== 'active') {
    throw new ApiError(
      409,
      'RESOURCE_ARCHIVED',
      'This store is archived and can no longer be modified.'
    );
  }
  return store;
}

export function createSupabaseFoundationRepository(): FoundationDataRepository {
  return {
    async getManagerProfile(managerId) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const client = createSupabaseAdminClient();
      const { data, error } = await client
        .from('managers')
        .select(MANAGER_COLUMNS)
        .eq('id', safeManagerId)
        .maybeSingle();

      if (error) mapDatabaseError(error);
      return data ? mapManagerRow(data as Record<string, unknown>) : null;
    },

    async upsertOwnManagerProfile(managerId, email, input) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const safeEmail = validateString(email, 'email', FOUNDATION_CONSTRAINTS.email).toLowerCase();
      const displayName = validateString(
        input.displayName,
        'displayName',
        FOUNDATION_CONSTRAINTS.displayName
      );
      const authProvider = validateEnum(
        input.authProvider,
        FOUNDATION_CONSTRAINTS.authProviders,
        'authProvider'
      );
      const rawPhone =
        input.phone === undefined || input.phone === null
          ? null
          : validateString(input.phone, 'phone', FOUNDATION_CONSTRAINTS.phone);
      const phone = rawPhone && rawPhone.length > 0 ? rawPhone : null;

      const client = createSupabaseAdminClient();
      const existing = await this.getManagerProfile(safeManagerId);

      if (!existing) {
        const { data, error } = await client
          .from('managers')
          .insert({
            id: safeManagerId,
            email: safeEmail,
            display_name: displayName,
            phone,
            auth_provider: authProvider,
          })
          .select(MANAGER_COLUMNS)
          .single();

        if (!error && data) {
          return mapManagerRow(data as Record<string, unknown>);
        }

        // Reconcile concurrent first-write races cleanly for the same manager ID.
        if (error?.code === '23505') {
          const raced = await this.getManagerProfile(safeManagerId);
          if (raced) {
            if (raced.displayName === displayName && raced.phone === phone) {
              return raced;
            }
            const { data: updated, error: updateErr } = await client
              .from('managers')
              .update({
                display_name: displayName,
                phone,
              })
              .eq('id', safeManagerId)
              .select(MANAGER_COLUMNS)
              .single();
            if (updateErr) mapDatabaseError(updateErr);
            return mapManagerRow(updated as Record<string, unknown>);
          }
        }

        if (error) {
          mapDatabaseError(error, 'A manager profile with this email already exists.');
        }
      }

      if (existing && existing.displayName === displayName && existing.phone === phone) {
        return existing;
      }

      const { data, error } = await client
        .from('managers')
        .update({
          display_name: displayName,
          phone,
        })
        .eq('id', safeManagerId)
        .select(MANAGER_COLUMNS)
        .single();

      if (error) mapDatabaseError(error);
      return mapManagerRow(data as Record<string, unknown>);
    },

    async getMembership(businessId, managerId) {
      const safeBusinessId = validateUuid(businessId, 'businessId');
      const safeManagerId = validateUuid(managerId, 'managerId');
      const client = createSupabaseAdminClient();
      const { data, error } = await client
        .from('business_memberships')
        .select(MEMBERSHIP_COLUMNS)
        .eq('business_id', safeBusinessId)
        .eq('manager_id', safeManagerId)
        .maybeSingle();

      if (error) mapDatabaseError(error);
      return data ? mapMembershipRow(data as Record<string, unknown>) : null;
    },

    async listActiveMembershipsForManager(managerId) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const client = createSupabaseAdminClient();
      const { data, error } = await client
        .from('business_memberships')
        .select(MEMBERSHIP_COLUMNS)
        .eq('manager_id', safeManagerId)
        .eq('status', 'active')
        .order('created_at', { ascending: true })
        .limit(MAX_LIST_LIMIT);

      if (error) mapDatabaseError(error);
      return (data ?? []).map((row) => mapMembershipRow(row as Record<string, unknown>));
    },

    async listBusinessesForManager(managerId) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const client = createSupabaseAdminClient();
      const memberships = await this.listActiveMembershipsForManager(safeManagerId);
      const businessIds = memberships.map((row) => row.businessId);
      if (businessIds.length === 0) return [];

      const { data, error } = await client
        .from('businesses')
        .select(BUSINESS_COLUMNS)
        .in('id', businessIds)
        .order('created_at', { ascending: true })
        .limit(MAX_LIST_LIMIT);

      if (error) mapDatabaseError(error);
      return (data ?? []).map((row) => mapBusinessRow(row as Record<string, unknown>));
    },

    async createBusiness(managerId, input, idempotency) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const name = validateString(input.name, 'name', FOUNDATION_CONSTRAINTS.businessName);
      const idem = validateIdempotencyExecutionInput(idempotency);
      const client = createSupabaseAdminClient();

      const { data, error } = await client.rpc('slice1_create_business_atomic', {
        p_manager_id: safeManagerId,
        p_name: name,
        p_request_key_hash: idem.requestKeyHash,
        p_payload_hash: idem.payloadHash,
        p_source: idem.source,
        p_operation: idem.operation ?? 'business.create',
      });

      if (error) mapDatabaseError(error);
      if (!data || typeof data !== 'object' || !('business' in data)) {
        throw new ApiError(
          503,
          'DATABASE_ERROR',
          'Unexpected response from business creation RPC.'
        );
      }
      const record = data as { replayed?: unknown; business: Record<string, unknown> };
      return {
        replayed: Boolean(record.replayed),
        business: mapBusinessRow(record.business),
      };
    },

    async listStoresForBusiness(businessId, managerId) {
      const safeBusinessId = validateUuid(businessId, 'businessId');
      const safeManagerId = validateUuid(managerId, 'managerId');
      const client = createSupabaseAdminClient();
      await requireActiveMembership(client, safeBusinessId, safeManagerId);

      const { data, error } = await client
        .from('stores')
        .select(STORE_COLUMNS)
        .eq('business_id', safeBusinessId)
        .order('created_at', { ascending: true })
        .limit(MAX_LIST_LIMIT);

      if (error) mapDatabaseError(error);
      return (data ?? []).map((row) => mapStoreRow(row as Record<string, unknown>));
    },

    async createStore(businessId, managerId, input, idempotency) {
      const safeBusinessId = validateUuid(businessId, 'businessId');
      const safeManagerId = validateUuid(managerId, 'managerId');
      const storeName = validateString(
        input.storeName,
        'storeName',
        FOUNDATION_CONSTRAINTS.storeName
      );
      const currency = validateString(
        typeof input.currency === 'string' ? input.currency.trim().toUpperCase() : input.currency,
        'currency',
        FOUNDATION_CONSTRAINTS.currency
      );
      const inactivityLockMinutes = validateInteger(
        input.inactivityLockMinutes,
        'inactivityLockMinutes',
        FOUNDATION_CONSTRAINTS.inactivityLockMinutes
      );

      let primaryBranchPayload: {
        name: string;
        location: string;
        phone: string | null;
      } | null = null;
      if (input.primaryBranch) {
        const branchName = validateString(
          input.primaryBranch.name,
          'primaryBranch.name',
          FOUNDATION_CONSTRAINTS.branchName
        );
        const branchLocation = validateString(
          input.primaryBranch.location,
          'primaryBranch.location',
          FOUNDATION_CONSTRAINTS.branchLocation
        );
        const rawBranchPhone =
          input.primaryBranch.phone === undefined || input.primaryBranch.phone === null
            ? null
            : validateString(
                input.primaryBranch.phone,
                'primaryBranch.phone',
                FOUNDATION_CONSTRAINTS.phone
              );
        primaryBranchPayload = {
          name: branchName,
          location: branchLocation,
          phone: rawBranchPhone && rawBranchPhone.length > 0 ? rawBranchPhone : null,
        };
      }

      const idem = validateIdempotencyExecutionInput(idempotency);
      const client = createSupabaseAdminClient();

      const { data, error } = await client.rpc('slice1_create_store_atomic', {
        p_manager_id: safeManagerId,
        p_business_id: safeBusinessId,
        p_store_name: storeName,
        p_currency: currency,
        p_inactivity_lock_minutes: inactivityLockMinutes,
        p_request_key_hash: idem.requestKeyHash,
        p_payload_hash: idem.payloadHash,
        p_primary_branch: primaryBranchPayload,
        p_source: idem.source,
        p_operation: idem.operation,
      });

      if (error) {
        mapDatabaseError(
          error,
          primaryBranchPayload
            ? 'A conflicting store or primary branch already exists.'
            : 'A conflicting store already exists.'
        );
      }
      if (!data || typeof data !== 'object' || !('store' in data)) {
        throw new ApiError(
          503,
          'DATABASE_ERROR',
          'Unexpected response from store creation RPC.'
        );
      }
      const record = data as { replayed?: unknown; store: Record<string, unknown> };
      return {
        replayed: Boolean(record.replayed),
        store: mapStoreRow(record.store),
      };
    },

    async listBranchesForStore(businessId, storeId, managerId) {
      const safeBusinessId = validateUuid(businessId, 'businessId');
      const safeStoreId = validateUuid(storeId, 'storeId');
      const safeManagerId = validateUuid(managerId, 'managerId');
      const client = createSupabaseAdminClient();
      await requireActiveMembership(client, safeBusinessId, safeManagerId);
      await requireStoreInBusiness(client, safeBusinessId, safeStoreId, false);

      const { data, error } = await client
        .from('branches')
        .select(BRANCH_COLUMNS)
        .eq('business_id', safeBusinessId)
        .eq('store_id', safeStoreId)
        .order('created_at', { ascending: true })
        .limit(MAX_LIST_LIMIT);

      if (error) mapDatabaseError(error);
      return (data ?? []).map((row) => mapBranchRow(row as Record<string, unknown>));
    },

    async createBranch(businessId, storeId, managerId, input, idempotency) {
      const safeBusinessId = validateUuid(businessId, 'businessId');
      const safeStoreId = validateUuid(storeId, 'storeId');
      const safeManagerId = validateUuid(managerId, 'managerId');
      const name = validateString(input.name, 'name', FOUNDATION_CONSTRAINTS.branchName);
      const location = validateString(
        input.location,
        'location',
        FOUNDATION_CONSTRAINTS.branchLocation
      );
      const rawPhone =
        input.phone === undefined || input.phone === null
          ? null
          : validateString(input.phone, 'phone', FOUNDATION_CONSTRAINTS.phone);
      const phone = rawPhone && rawPhone.length > 0 ? rawPhone : null;
      const isPrimary = validateBoolean(input.isPrimary, 'isPrimary');
      const idem = validateIdempotencyExecutionInput(idempotency);

      const client = createSupabaseAdminClient();

      const { data, error } = await client.rpc('slice1_create_branch_atomic', {
        p_manager_id: safeManagerId,
        p_business_id: safeBusinessId,
        p_store_id: safeStoreId,
        p_name: name,
        p_location: location,
        p_phone: phone,
        p_is_primary: isPrimary,
        p_request_key_hash: idem.requestKeyHash,
        p_payload_hash: idem.payloadHash,
        p_source: idem.source,
        p_operation: idem.operation,
      });

      if (error) {
        mapDatabaseError(
          error,
          isPrimary
            ? 'An active primary branch already exists for this store.'
            : 'A conflicting branch already exists.'
        );
      }
      if (!data || typeof data !== 'object' || !('branch' in data)) {
        throw new ApiError(
          503,
          'DATABASE_ERROR',
          'Unexpected response from branch creation RPC.'
        );
      }
      const record = data as { replayed?: unknown; branch: Record<string, unknown> };
      return {
        replayed: Boolean(record.replayed),
        branch: mapBranchRow(record.branch),
      };
    },

    async recordAuditLog(entry) {
      const businessId = validateUuid(entry.businessId, 'businessId');
      const storeId =
        entry.storeId === undefined || entry.storeId === null
          ? null
          : validateUuid(entry.storeId, 'storeId');
      const branchId =
        entry.branchId === undefined || entry.branchId === null
          ? null
          : validateUuid(entry.branchId, 'branchId');
      if (branchId && !storeId) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          'storeId is required when branchId is supplied.'
        );
      }
      const actorType = validateEnum(
        entry.actorType,
        FOUNDATION_CONSTRAINTS.auditActorTypes,
        'actorType'
      );
      const actorId =
        entry.actorId === undefined || entry.actorId === null
          ? null
          : validateUuid(entry.actorId, 'actorId');
      const action = validateString(
        entry.action,
        'action',
        FOUNDATION_CONSTRAINTS.auditAction
      );
      const entityType = validateString(
        entry.entityType,
        'entityType',
        FOUNDATION_CONSTRAINTS.auditEntityType
      );
      const entityId = validateString(
        entry.entityId,
        'entityId',
        FOUNDATION_CONSTRAINTS.id
      );

      const client = createSupabaseAdminClient();
      const { error } = await client.from('audit_logs').insert({
        business_id: businessId,
        store_id: storeId,
        branch_id: branchId,
        actor_type: actorType,
        actor_id: actorId,
        action,
        entity_type: entityType,
        entity_id: entityId,
        metadata: entry.metadata ?? {},
      });

      if (error) mapDatabaseError(error);
    },

    async listAuditLogsByRequestKey(businessIds, actorId, requestKeyHash) {
      if (businessIds.length === 0) return [];
      const safeBusinessIds = businessIds.slice(0, MAX_LIST_LIMIT).map((id) =>
        validateUuid(id, 'businessId')
      );
      const safeActorId = validateUuid(actorId, 'actorId');
      const safeHash = validateString(requestKeyHash, 'requestKeyHash', {
        minLength: 32,
        maxLength: 128,
        pattern: /^[a-f0-9]+$/i,
      }).toLowerCase();

      const client = createSupabaseAdminClient();
      const { data, error } = await client
        .from('audit_logs')
        .select(AUDIT_LOG_COLUMNS)
        .in('business_id', safeBusinessIds)
        .eq('actor_id', safeActorId)
        .contains('metadata', { requestKeyHash: safeHash })
        .order('created_at', { ascending: true })
        .limit(25);

      if (error) mapDatabaseError(error);
      return (data ?? []).map((row) => mapAuditLogRow(row as Record<string, unknown>));
    },

    async getManagerPinStatus(managerId) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const client = createSupabaseAdminClient();
      const { data, error } = await client.rpc('slice1_get_manager_pin_status', {
        p_manager_id: safeManagerId,
      });

      if (error) mapDatabaseError(error);
      if (!data || typeof data !== 'object') {
        throw new ApiError(
          503,
          'DATABASE_ERROR',
          'Unexpected response from manager PIN status RPC.'
        );
      }
      const record = data as Record<string, unknown>;
      return {
        configured: Boolean(record.configured),
        lockedUntil:
          typeof record.locked_until === 'string' ? record.locked_until : null,
        failedAttempts:
          typeof record.failed_attempts === 'number' ? record.failed_attempts : 0,
      };
    },

    async setManagerPinCredential(managerId, input) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const pinHash = validateString(input.pinHash, 'pinHash', {
        minLength: 128,
        maxLength: 128,
        pattern: /^[a-f0-9]{128}$/i,
      }).toLowerCase();
      const pinSalt = validateString(input.pinSalt, 'pinSalt', {
        minLength: 32,
        maxLength: 32,
        pattern: /^[a-f0-9]{32}$/i,
      }).toLowerCase();
      const hashAlgorithm = validateEnum(
        input.hashAlgorithm,
        ['scrypt-v1', 'scrypt-pepper-v1'] as const,
        'hashAlgorithm'
      );

      const client = createSupabaseAdminClient();
      const { data, error } = await client.rpc('slice1_set_manager_pin_credential', {
        p_manager_id: safeManagerId,
        p_pin_hash: pinHash,
        p_pin_salt: pinSalt,
        p_hash_algorithm: hashAlgorithm,
      });

      if (error) mapDatabaseError(error);
      if (!data || typeof data !== 'object') {
        throw new ApiError(
          503,
          'DATABASE_ERROR',
          'Unexpected response from set manager PIN RPC.'
        );
      }
      const record = data as Record<string, unknown>;
      return {
        configured: Boolean(record.configured),
        rotated: Boolean(record.rotated),
      };
    },

    async beginManagerPinVerification(managerId, options) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const rateLimitMax = validateInteger(options.rateLimitMax, 'rateLimitMax', {
        min: 1,
        max: 100,
      });
      const rateLimitWindowSeconds = validateInteger(
        options.rateLimitWindowSeconds,
        'rateLimitWindowSeconds',
        { min: 10, max: 3600 }
      );

      const client = createSupabaseAdminClient();
      const { data, error } = await client.rpc('slice1_begin_manager_pin_verification', {
        p_manager_id: safeManagerId,
        p_rate_limit_max: rateLimitMax,
        p_rate_limit_window_seconds: rateLimitWindowSeconds,
      });

      if (error) mapDatabaseError(error);
      if (!data || typeof data !== 'object') {
        throw new ApiError(
          503,
          'DATABASE_ERROR',
          'Unexpected response from begin PIN verification RPC.'
        );
      }
      const record = data as Record<string, unknown>;
      return {
        pinHash: String(record.pin_hash ?? ''),
        pinSalt: String(record.pin_salt ?? ''),
        hashAlgorithm: validateEnum(
          record.hash_algorithm,
          ['scrypt-v1', 'scrypt-pepper-v1'] as const,
          'hash_algorithm'
        ),
        failedAttempts:
          typeof record.failed_attempts === 'number' ? record.failed_attempts : 0,
      };
    },

    async completeManagerPinVerification(managerId, input) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const succeeded = validateBoolean(input.succeeded, 'succeeded');
      const maxFailedAttempts = validateInteger(
        input.maxFailedAttempts,
        'maxFailedAttempts',
        { min: 1, max: 100 }
      );
      const lockoutSeconds = validateInteger(input.lockoutSeconds, 'lockoutSeconds', {
        min: 10,
        max: 86400,
      });

      const client = createSupabaseAdminClient();
      const { data, error } = await client.rpc(
        'slice1_complete_manager_pin_verification',
        {
          p_manager_id: safeManagerId,
          p_succeeded: succeeded,
          p_max_failed_attempts: maxFailedAttempts,
          p_lockout_seconds: lockoutSeconds,
        }
      );

      if (error) mapDatabaseError(error);
      if (!data || typeof data !== 'object') {
        throw new ApiError(
          503,
          'DATABASE_ERROR',
          'Unexpected response from complete PIN verification RPC.'
        );
      }
      const record = data as Record<string, unknown>;
      return {
        verified: Boolean(record.verified),
        failedAttempts:
          typeof record.failed_attempts === 'number' ? record.failed_attempts : 0,
        lockedUntil:
          typeof record.locked_until === 'string' ? record.locked_until : null,
        remainingAttempts:
          typeof record.remaining_attempts === 'number' ? record.remaining_attempts : 0,
        retryAfterSeconds:
          typeof record.retry_after_seconds === 'number'
            ? record.retry_after_seconds
            : 0,
      };
    },
  };
}
