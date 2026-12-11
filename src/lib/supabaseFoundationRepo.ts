import {
  assertValidUuid,
  validateBranchFoundationDraft,
  validateBusinessFoundationDraft,
  validateManagerProfileDraft,
  validateManagerProfileUpdateDraft,
  validateStoreFoundationDraft,
  type FoundationAuthProvider,
  type FoundationLifecycleStatus,
  type FoundationMembershipRole,
} from './foundationValidation';
import {
  handleSupabaseError,
  supabase,
  supabaseConfigured,
  SupabaseOperationType,
} from './supabase';
import { isManagerEmailVerified } from './supabaseAuthService';

/**
 * Authenticated, RLS-scoped client repository for Slice 0C foundation tables.
 *
 * Security invariants:
 * - Every method verifies an active Supabase user with a confirmed email before
 *   issuing a query; PostgreSQL RLS provides authoritative enforcement.
 * - Uses explicit column projections and bounded row limits.
 * - Never touches `private.*` tables, never issues `DELETE`, and never writes
 *   to `public.business_memberships` or `public.audit_logs`.
 * - Contains zero checkout, inventory, refund, or worker PIN mutations.
 */

export interface ClientManagerProfile {
  id: string;
  email: string;
  displayName: string;
  phone: string | null;
  authProvider: FoundationAuthProvider;
  createdAt: string;
  updatedAt: string;
}

export interface ClientBusinessRecord {
  id: string;
  name: string;
  ownerManagerId: string;
  status: FoundationLifecycleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ClientBusinessMembership {
  id: string;
  businessId: string;
  managerId: string;
  role: FoundationMembershipRole;
  status: 'active' | 'revoked';
  createdAt: string;
  updatedAt: string;
}

export interface ClientStoreRecord {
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

export interface ClientBranchRecord {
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

const MAX_ROWS = 100;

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

async function requireVerifiedSession() {
  if (!supabaseConfigured || !supabase) {
    throw new Error('Supabase client is not configured.');
  }
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    throw new Error('Manager authentication is required.');
  }
  if (!isManagerEmailVerified(data.user) || !data.user.email) {
    throw new Error('A verified manager email address is required.');
  }
  return {
    client: supabase,
    userId: data.user.id,
    email: data.user.email.trim().toLowerCase(),
  };
}

function toManager(row: Record<string, unknown>): ClientManagerProfile {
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

function toBusiness(row: Record<string, unknown>): ClientBusinessRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    ownerManagerId: String(row.owner_manager_id),
    status: row.status as FoundationLifecycleStatus,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function toMembership(row: Record<string, unknown>): ClientBusinessMembership {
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

function toStore(row: Record<string, unknown>): ClientStoreRecord {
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

function toBranch(row: Record<string, unknown>): ClientBranchRecord {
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

export async function getOwnManagerProfile(): Promise<ClientManagerProfile | null> {
  const { client, userId } = await requireVerifiedSession();
  const { data, error } = await client
    .from('managers')
    .select(MANAGER_COLUMNS)
    .eq('id', userId)
    .maybeSingle();

  if (error) handleSupabaseError(error, SupabaseOperationType.SELECT, 'managers');
  return data ? toManager(data as Record<string, unknown>) : null;
}

export async function createOwnManagerProfile(input: {
  displayName: string;
  phone?: string | null;
  authProvider: FoundationAuthProvider;
}): Promise<ClientManagerProfile> {
  const { client, userId, email } = await requireVerifiedSession();
  const valid = validateManagerProfileDraft(input);

  const { data, error } = await client
    .from('managers')
    .insert({
      id: userId,
      email,
      display_name: valid.displayName,
      phone: valid.phone,
      auth_provider: valid.authProvider,
    })
    .select(MANAGER_COLUMNS)
    .single();

  if (error) handleSupabaseError(error, SupabaseOperationType.INSERT, 'managers');
  return toManager(data as Record<string, unknown>);
}

export async function updateOwnManagerProfile(input: {
  displayName: string;
  phone?: string | null;
}): Promise<ClientManagerProfile> {
  const { client, userId } = await requireVerifiedSession();
  const valid = validateManagerProfileUpdateDraft(input);

  const { data, error } = await client
    .from('managers')
    .update({
      display_name: valid.displayName,
      phone: valid.phone,
    })
    .eq('id', userId)
    .select(MANAGER_COLUMNS)
    .single();

  if (error) handleSupabaseError(error, SupabaseOperationType.UPDATE, 'managers');
  return toManager(data as Record<string, unknown>);
}

export async function listOwnMemberships(): Promise<ClientBusinessMembership[]> {
  const { client, userId } = await requireVerifiedSession();
  const { data, error } = await client
    .from('business_memberships')
    .select(MEMBERSHIP_COLUMNS)
    .eq('manager_id', userId)
    .order('created_at', { ascending: true })
    .limit(MAX_ROWS);

  if (error) {
    handleSupabaseError(error, SupabaseOperationType.SELECT, 'business_memberships');
  }
  return (data ?? []).map((row) => toMembership(row as Record<string, unknown>));
}

export async function listOwnBusinesses(): Promise<ClientBusinessRecord[]> {
  const { client } = await requireVerifiedSession();
  const { data, error } = await client
    .from('businesses')
    .select(BUSINESS_COLUMNS)
    .order('created_at', { ascending: true })
    .limit(MAX_ROWS);

  if (error) handleSupabaseError(error, SupabaseOperationType.SELECT, 'businesses');
  return (data ?? []).map((row) => toBusiness(row as Record<string, unknown>));
}

export async function createOwnBusiness(input: {
  name: string;
}): Promise<ClientBusinessRecord> {
  const { client, userId } = await requireVerifiedSession();
  const valid = validateBusinessFoundationDraft(input);

  const { data, error } = await client
    .from('businesses')
    .insert({
      name: valid.name,
      owner_manager_id: userId,
      status: 'active',
    })
    .select(BUSINESS_COLUMNS)
    .single();

  if (error) handleSupabaseError(error, SupabaseOperationType.INSERT, 'businesses');
  return toBusiness(data as Record<string, unknown>);
}

export async function listOwnStores(
  businessId: string
): Promise<ClientStoreRecord[]> {
  const { client } = await requireVerifiedSession();
  const safeBusinessId = assertValidUuid(businessId, 'Business ID');

  const { data, error } = await client
    .from('stores')
    .select(STORE_COLUMNS)
    .eq('business_id', safeBusinessId)
    .order('created_at', { ascending: true })
    .limit(MAX_ROWS);

  if (error) handleSupabaseError(error, SupabaseOperationType.SELECT, 'stores');
  return (data ?? []).map((row) => toStore(row as Record<string, unknown>));
}

export async function createOwnStore(input: {
  businessId: string;
  storeName: string;
  currency: string;
  inactivityLockMinutes: number;
}): Promise<ClientStoreRecord> {
  const { client, userId } = await requireVerifiedSession();
  const valid = validateStoreFoundationDraft(input);

  const { data, error } = await client
    .from('stores')
    .insert({
      business_id: valid.businessId,
      owner_manager_id: userId,
      store_name: valid.storeName,
      currency: valid.currency,
      inactivity_lock_minutes: valid.inactivityLockMinutes,
      status: 'active',
    })
    .select(STORE_COLUMNS)
    .single();

  if (error) handleSupabaseError(error, SupabaseOperationType.INSERT, 'stores');
  return toStore(data as Record<string, unknown>);
}

export async function archiveOwnStore(
  businessId: string,
  storeId: string
): Promise<ClientStoreRecord> {
  const { client, userId } = await requireVerifiedSession();
  const safeBusinessId = assertValidUuid(businessId, 'Business ID');
  const safeStoreId = assertValidUuid(storeId, 'Store ID');

  const { data, error } = await client
    .from('stores')
    .update({ status: 'archived' })
    .eq('id', safeStoreId)
    .eq('business_id', safeBusinessId)
    .eq('owner_manager_id', userId)
    .eq('status', 'active')
    .select(STORE_COLUMNS)
    .single();

  if (error) handleSupabaseError(error, SupabaseOperationType.UPDATE, 'stores');
  return toStore(data as Record<string, unknown>);
}

export async function listOwnBranches(
  businessId: string,
  storeId: string
): Promise<ClientBranchRecord[]> {
  const { client } = await requireVerifiedSession();
  const safeBusinessId = assertValidUuid(businessId, 'Business ID');
  const safeStoreId = assertValidUuid(storeId, 'Store ID');

  const { data, error } = await client
    .from('branches')
    .select(BRANCH_COLUMNS)
    .eq('business_id', safeBusinessId)
    .eq('store_id', safeStoreId)
    .order('created_at', { ascending: true })
    .limit(MAX_ROWS);

  if (error) handleSupabaseError(error, SupabaseOperationType.SELECT, 'branches');
  return (data ?? []).map((row) => toBranch(row as Record<string, unknown>));
}

export async function createOwnBranch(input: {
  businessId: string;
  storeId: string;
  name: string;
  location: string;
  phone?: string | null;
  isPrimary: boolean;
}): Promise<ClientBranchRecord> {
  const { client, userId } = await requireVerifiedSession();
  const valid = validateBranchFoundationDraft(input);

  const { data, error } = await client
    .from('branches')
    .insert({
      business_id: valid.businessId,
      store_id: valid.storeId,
      owner_manager_id: userId,
      name: valid.name,
      location: valid.location,
      phone: valid.phone,
      is_primary: valid.isPrimary,
      status: 'active',
    })
    .select(BRANCH_COLUMNS)
    .single();

  if (error) handleSupabaseError(error, SupabaseOperationType.INSERT, 'branches');
  return toBranch(data as Record<string, unknown>);
}

export async function archiveOwnBranch(
  businessId: string,
  storeId: string,
  branchId: string
): Promise<ClientBranchRecord> {
  const { client, userId } = await requireVerifiedSession();
  const safeBusinessId = assertValidUuid(businessId, 'Business ID');
  const safeStoreId = assertValidUuid(storeId, 'Store ID');
  const safeBranchId = assertValidUuid(branchId, 'Branch ID');

  const { data, error } = await client
    .from('branches')
    .update({ status: 'archived' })
    .eq('id', safeBranchId)
    .eq('store_id', safeStoreId)
    .eq('business_id', safeBusinessId)
    .eq('owner_manager_id', userId)
    .eq('status', 'active')
    .select(BRANCH_COLUMNS)
    .single();

  if (error) handleSupabaseError(error, SupabaseOperationType.UPDATE, 'branches');
  return toBranch(data as Record<string, unknown>);
}
