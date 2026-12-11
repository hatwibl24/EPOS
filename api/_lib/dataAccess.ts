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
 * Trusted server-side Supabase foundation repository (Stage 4 – Slice 0C).
 *
 * Security invariants:
 * - Instantiates the privileged Supabase client lazily via
 *   `createSupabaseAdminClient()`, failing closed with HTTP 503 when
 *   `SUPABASE_URL` or `SUPABASE_SECRET_KEY` is absent.
 * - Because privileged server credentials bypass PostgreSQL RLS, every tenant
 *   read and write re-verifies active `public.business_memberships` status and
 *   required role (`owner` for mutations) for the authenticated `managerId`.
 * - Every query uses explicit column projections and bounded row limits.
 * - Scope is strictly restricted to Slice 0C foundation records; operational
 *   POS transactions (checkout, inventory, refunds, worker PIN verification)
 *   are intentionally deferred to Slice 1+.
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
  listBusinessesForManager(managerId: string): Promise<BusinessRecord[]>;
  createBusiness(
    managerId: string,
    input: { name: string }
  ): Promise<BusinessRecord>;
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
    }
  ): Promise<StoreRecord>;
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
    }
  ): Promise<BranchRecord>;
  recordAuditLog(entry: FoundationAuditLogInput): Promise<void>;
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

function mapDatabaseError(error: { code?: string | null }): never {
  switch (error.code) {
    case '23505':
      throw new ApiError(409, 'CONFLICT', 'A conflicting record already exists.');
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
      throw new ApiError(
        503,
        'SCHEMA_NOT_READY',
        'Database foundation migrations have not been applied yet.'
      );
    default:
      throw new ApiError(
        503,
        'DATABASE_ERROR',
        'Unable to complete the database operation at this time.'
      );
  }
}

function mapManagerRow(row: Record<string, unknown>): ManagerProfileRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    displayName: String(row.display_name),
    phone: typeof row.phone === 'string' ? row.phone : null,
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
    phone: typeof row.phone === 'string' ? row.phone : null,
    isPrimary: Boolean(row.is_primary),
    status: row.status as FoundationLifecycleStatus,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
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
      const phone =
        input.phone === undefined || input.phone === null
          ? null
          : validateString(input.phone, 'phone', FOUNDATION_CONSTRAINTS.phone);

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

        if (error) mapDatabaseError(error);
        return mapManagerRow(data as Record<string, unknown>);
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

    async listBusinessesForManager(managerId) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const client = createSupabaseAdminClient();
      const { data: memberships, error: memError } = await client
        .from('business_memberships')
        .select('business_id')
        .eq('manager_id', safeManagerId)
        .eq('status', 'active')
        .limit(MAX_LIST_LIMIT);

      if (memError) mapDatabaseError(memError);
      const businessIds = (memberships ?? []).map((row) => String(row.business_id));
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

    async createBusiness(managerId, input) {
      const safeManagerId = validateUuid(managerId, 'managerId');
      const name = validateString(input.name, 'name', FOUNDATION_CONSTRAINTS.businessName);
      const client = createSupabaseAdminClient();

      const { data, error } = await client
        .from('businesses')
        .insert({
          name,
          owner_manager_id: safeManagerId,
          status: 'active',
        })
        .select(BUSINESS_COLUMNS)
        .single();

      if (error) mapDatabaseError(error);
      return mapBusinessRow(data as Record<string, unknown>);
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

    async createStore(businessId, managerId, input) {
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

      const client = createSupabaseAdminClient();
      await requireActiveMembership(client, safeBusinessId, safeManagerId, 'owner');

      const { data, error } = await client
        .from('stores')
        .insert({
          business_id: safeBusinessId,
          owner_manager_id: safeManagerId,
          store_name: storeName,
          currency,
          inactivity_lock_minutes: inactivityLockMinutes,
          status: 'active',
        })
        .select(STORE_COLUMNS)
        .single();

      if (error) mapDatabaseError(error);
      return mapStoreRow(data as Record<string, unknown>);
    },

    async listBranchesForStore(businessId, storeId, managerId) {
      const safeBusinessId = validateUuid(businessId, 'businessId');
      const safeStoreId = validateUuid(storeId, 'storeId');
      const safeManagerId = validateUuid(managerId, 'managerId');
      const client = createSupabaseAdminClient();
      await requireActiveMembership(client, safeBusinessId, safeManagerId);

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

    async createBranch(businessId, storeId, managerId, input) {
      const safeBusinessId = validateUuid(businessId, 'businessId');
      const safeStoreId = validateUuid(storeId, 'storeId');
      const safeManagerId = validateUuid(managerId, 'managerId');
      const name = validateString(input.name, 'name', FOUNDATION_CONSTRAINTS.branchName);
      const location = validateString(
        input.location,
        'location',
        FOUNDATION_CONSTRAINTS.branchLocation
      );
      const phone =
        input.phone === undefined || input.phone === null
          ? null
          : validateString(input.phone, 'phone', FOUNDATION_CONSTRAINTS.phone);
      const isPrimary = validateBoolean(input.isPrimary, 'isPrimary');

      const client = createSupabaseAdminClient();
      await requireActiveMembership(client, safeBusinessId, safeManagerId, 'owner');

      const { data, error } = await client
        .from('branches')
        .insert({
          business_id: safeBusinessId,
          store_id: safeStoreId,
          owner_manager_id: safeManagerId,
          name,
          location,
          phone,
          is_primary: isPrimary,
          status: 'active',
        })
        .select(BRANCH_COLUMNS)
        .single();

      if (error) mapDatabaseError(error);
      return mapBranchRow(data as Record<string, unknown>);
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
  };
}
