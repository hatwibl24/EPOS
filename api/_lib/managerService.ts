import crypto from 'node:crypto';
import {
  createSupabaseFoundationRepository,
  type BranchRecord,
  type BusinessMembershipRecord,
  type BusinessRecord,
  type FoundationAuthProvider,
  type FoundationDataRepository,
  type ManagerProfileRecord,
  type StoreRecord,
} from './dataAccess.ts';
import { ApiError } from './errors.ts';
import {
  validateIdempotencyKeyString,
  type AuthRequest,
  type VerifiedManagerIdentity,
} from './supabaseAuth.ts';
import {
  assertNoClientPrivilegeFields,
  assertNoSecretFields,
  FOUNDATION_CONSTRAINTS,
  rejectUnknownKeys,
  requirePlainObject,
  validateBoolean,
  validateInteger,
  validateString,
  validateUuid,
} from './validation.ts';

/**
 * Server-side Slice 1 domain service: Manager profile, resumable initial
 * onboarding, multi-business management, store creation, and branch creation.
 *
 * Security & reliability invariants:
 * - Manager identity (`id`, `email`, `authProvider`) is sourced exclusively from
 *   `VerifiedManagerIdentity` verified remotely via Supabase Auth `getUser()`.
 * - Client-supplied ownership, role, membership, email, provider, secret, and
 *   PIN fields are rejected upfront before any database call.
 * - Cross-tenant isolation is enforced server-side AND inside PostgreSQL via
 *   active `public.business_memberships` (`owner` role) and lifecycle checks.
 * - All creation operations (`onboarding`, `businesses`, `stores`, `branches`)
 *   require a valid `Idempotency-Key`.
 * - Single-entity endpoints (`createBusiness`, `createStore` with optional
 *   `primaryBranch`, and `createBranch`) execute through single-transaction
 *   `SECURITY DEFINER` PostgreSQL RPCs that serialize concurrent identical keys
 *   with `pg_advisory_xact_lock` and persist the entity, immutable
 *   `public.audit_logs`, and `private.manager_idempotency_records` atomically.
 * - Multi-step `completeOnboarding` executes each entity creation step through
 *   those atomic RPCs and provides resumable forward recovery across steps
 *   (`profile -> business -> store -> branches -> onboarding.completed`),
 *   rather than whole-onboarding multi-step rollback.
 */

const MAX_EXTRA_BRANCHES = 20;
const REPLAY_TTL_MS = 10 * 60 * 1000;
const MAX_REPLAY_ENTRIES = 500;

export const SLICE1_ALLOWED_HEADERS = [
  'Content-Type',
  'Authorization',
  'Idempotency-Key',
] as const;

export interface OnboardingRecoveryState {
  stepFailed: 'profile' | 'business' | 'store' | 'branch';
  completedSteps: Array<'profile' | 'business' | 'store'>;
  retryable: boolean;
}

export interface ManagerWorkspaceSnapshot {
  authoritative: true;
  profile: ManagerProfileRecord | null;
  memberships: BusinessMembershipRecord[];
  businesses: BusinessRecord[];
  stores: StoreRecord[];
  branches: BranchRecord[];
  onboardingComplete: boolean;
  pinConfigured?: boolean;
}

export interface OnboardingResult {
  replayed: boolean;
  recovered: boolean;
  profile: ManagerProfileRecord;
  business: BusinessRecord;
  store: StoreRecord;
  branches: BranchRecord[];
  workspace: ManagerWorkspaceSnapshot;
}

export interface CreateBusinessResult {
  replayed: boolean;
  business: BusinessRecord;
}

export interface CreateStoreResult {
  replayed: boolean;
  store: StoreRecord;
}

export interface CreateBranchResult {
  replayed: boolean;
  branch: BranchRecord;
}

interface CachedReplayEntry {
  payloadHash: string;
  value: unknown;
  expiresAt: number;
}

export interface IdempotencyRuntimeCache {
  inFlight: Map<string, { payloadHash: string; promise: Promise<unknown> }>;
  completed: Map<string, CachedReplayEntry>;
}

export function createIdempotencyRuntimeCache(): IdempotencyRuntimeCache {
  return {
    inFlight: new Map(),
    completed: new Map(),
  };
}

const defaultCache = createIdempotencyRuntimeCache();

export class RecoverableOnboardingError extends ApiError {
  public readonly retryable: boolean;
  public readonly recovery: OnboardingRecoveryState;

  constructor(base: ApiError, recovery: OnboardingRecoveryState) {
    super(base.status, base.code, base.message, {
      details: base.details,
      headers: base.headers,
    });
    this.name = 'RecoverableOnboardingError';
    this.retryable = recovery.retryable;
    this.recovery = recovery;
  }
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function hashRequestKey(
  managerId: string,
  operation: string,
  idempotencyKey: string
): string {
  return sha256Hex(`${managerId.toLowerCase()}:${operation}:${idempotencyKey}`);
}

function deriveAuthProvider(
  identity: VerifiedManagerIdentity
): FoundationAuthProvider {
  return identity.signInProvider === 'google' ? 'google' : 'email';
}

function normalizePhone(raw: unknown, field: string): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = validateString(raw, field, FOUNDATION_CONSTRAINTS.phone);
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeNameKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function pruneCache(cache: IdempotencyRuntimeCache): void {
  const now = Date.now();
  for (const [key, entry] of cache.completed.entries()) {
    if (entry.expiresAt <= now) {
      cache.completed.delete(key);
    }
  }
  while (cache.completed.size > MAX_REPLAY_ENTRIES) {
    const oldest = cache.completed.keys().next().value;
    if (!oldest) break;
    cache.completed.delete(oldest);
  }
}

async function runWithIdempotencyLock<T>(
  cache: IdempotencyRuntimeCache,
  compositeKey: string,
  payloadHash: string,
  execute: () => Promise<T>,
  markReplayed: (value: T) => T
): Promise<T> {

  pruneCache(cache);

  const cached = cache.completed.get(compositeKey);
  if (cached) {
    if (cached.payloadHash !== payloadHash) {
      throw new ApiError(
        409,
        'IDEMPOTENCY_KEY_REUSED',
        'This Idempotency-Key was already used with a different request payload.'
      );
    }
    return markReplayed(cached.value as T);
  }

  const pending = cache.inFlight.get(compositeKey);
  if (pending) {
    if (pending.payloadHash !== payloadHash) {
      throw new ApiError(
        409,
        'IDEMPOTENCY_KEY_REUSED',
        'A request with this Idempotency-Key and a different payload is already in progress.'
      );
    }
    const resolved = (await pending.promise) as T;
    return markReplayed(resolved);
  }

  const promise = execute();
  cache.inFlight.set(compositeKey, { payloadHash, promise });
  try {
    const result = await promise;
    cache.completed.set(compositeKey, {
      payloadHash,
      value: result,
      expiresAt: Date.now() + REPLAY_TTL_MS,
    });
    return result;
  } finally {
    cache.inFlight.delete(compositeKey);
  }
}

export function readRouteUuidParam(req: AuthRequest, name: string): string {
  const fromParams = req.params?.[name];
  if (typeof fromParams === 'string' && fromParams.length > 0) {
    return validateUuid(fromParams, name);
  }

  const fromQuery = req.query?.[name];
  if (Array.isArray(fromQuery)) {
    throw new ApiError(400, 'VALIDATION_ERROR', `${name} must be a single UUID value.`);
  }
  if (typeof fromQuery === 'string' && fromQuery.length > 0) {
    return validateUuid(fromQuery, name);
  }

  throw new ApiError(400, 'VALIDATION_ERROR', `${name} path parameter is required.`);
}

function assertPayloadHashMatches(
  existingHash: unknown,
  payloadHash: string
): void {
  if (typeof existingHash === 'string' && existingHash !== payloadHash) {
    throw new ApiError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used with a different request payload.'
    );
  }
}

async function safeRecordAuditLog(
  repo: FoundationDataRepository,
  entry: Parameters<FoundationDataRepository['recordAuditLog']>[0]
): Promise<void> {
  await repo.recordAuditLog(entry);
}

interface ParsedBranchDraft {
  name: string;
  location: string;
  phone: string | null;
}

interface ParsedOnboardingInput {
  displayName: string;
  phone: string | null;
  businessName: string;
  storeName: string;
  currency: string;
  inactivityLockMinutes: number;
  primaryBranch: ParsedBranchDraft;
  extraBranches: ParsedBranchDraft[];
}

function parseOnboardingPayload(rawBody: unknown): ParsedOnboardingInput {
  const body = requirePlainObject(rawBody);
  assertNoClientPrivilegeFields(body);
  assertNoSecretFields(body);
  rejectUnknownKeys(body, ['profile', 'business', 'store', 'branch', 'extraBranches']);

  const profileObj = requirePlainObject(body.profile, 'profile');
  rejectUnknownKeys(profileObj, ['displayName', 'phone']);
  const displayName = validateString(
    profileObj.displayName,
    'profile.displayName',
    FOUNDATION_CONSTRAINTS.displayName
  );
  const phone = normalizePhone(profileObj.phone, 'profile.phone');

  const businessObj = requirePlainObject(body.business, 'business');
  rejectUnknownKeys(businessObj, ['name']);
  const businessName = validateString(
    businessObj.name,
    'business.name',
    FOUNDATION_CONSTRAINTS.businessName
  );

  const storeObj = requirePlainObject(body.store, 'store');
  rejectUnknownKeys(storeObj, ['storeName', 'currency', 'inactivityLockMinutes']);
  const storeName = validateString(
    storeObj.storeName,
    'store.storeName',
    FOUNDATION_CONSTRAINTS.storeName
  );
  const currency = validateString(
    typeof storeObj.currency === 'string'
      ? storeObj.currency.trim().toUpperCase()
      : storeObj.currency,
    'store.currency',
    FOUNDATION_CONSTRAINTS.currency
  );
  const inactivityLockMinutes =
    storeObj.inactivityLockMinutes === undefined
      ? FOUNDATION_CONSTRAINTS.inactivityLockMinutes.defaultValue
      : validateInteger(
          storeObj.inactivityLockMinutes,
          'store.inactivityLockMinutes',
          FOUNDATION_CONSTRAINTS.inactivityLockMinutes
        );

  const branchObj = requirePlainObject(body.branch, 'branch');
  rejectUnknownKeys(branchObj, ['name', 'location', 'phone']);
  const primaryBranch: ParsedBranchDraft = {
    name: validateString(
      branchObj.name,
      'branch.name',
      FOUNDATION_CONSTRAINTS.branchName
    ),
    location: validateString(
      branchObj.location,
      'branch.location',
      FOUNDATION_CONSTRAINTS.branchLocation
    ),
    phone: normalizePhone(branchObj.phone, 'branch.phone'),
  };

  const extraBranches: ParsedBranchDraft[] = [];
  if (body.extraBranches !== undefined) {
    if (!Array.isArray(body.extraBranches)) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'extraBranches must be an array of branch objects.'
      );
    }
    if (body.extraBranches.length > MAX_EXTRA_BRANCHES) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        `At most ${MAX_EXTRA_BRANCHES} additional branches can be added during onboarding.`
      );
    }
    const seenKeys = new Set<string>([
      `${normalizeNameKey(primaryBranch.name)}::${normalizeNameKey(primaryBranch.location)}`,
    ]);
    body.extraBranches.forEach((rawBranch, index) => {
      const prefix = `extraBranches[${index}]`;
      const item = requirePlainObject(rawBranch, prefix);
      rejectUnknownKeys(item, ['name', 'location', 'phone']);
      const draft: ParsedBranchDraft = {
        name: validateString(
          item.name,
          `${prefix}.name`,
          FOUNDATION_CONSTRAINTS.branchName
        ),
        location: validateString(
          item.location,
          `${prefix}.location`,
          FOUNDATION_CONSTRAINTS.branchLocation
        ),
        phone: normalizePhone(item.phone, `${prefix}.phone`),
      };
      const dedupeKey = `${normalizeNameKey(draft.name)}::${normalizeNameKey(draft.location)}`;
      if (seenKeys.has(dedupeKey)) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          `Duplicate branch "${draft.name}" at "${draft.location}" in onboarding request.`
        );
      }
      seenKeys.add(dedupeKey);
      extraBranches.push(draft);
    });
  }

  return {
    displayName,
    phone,
    businessName,
    storeName,
    currency,
    inactivityLockMinutes,
    primaryBranch,
    extraBranches,
  };
}

function toRetryableApiError(
  error: unknown,
  fallbackMessage: string
): { apiError: ApiError; retryable: boolean } {
  if (error instanceof ApiError) {
    return {
      apiError: error,
      retryable: error.status >= 500 || error.status === 408 || error.status === 429,
    };
  }
  return {
    apiError: new ApiError(503, 'DATABASE_ERROR', fallbackMessage),
    retryable: true,
  };
}

export function createManagerService(
  repo: FoundationDataRepository = createSupabaseFoundationRepository(),
  cache: IdempotencyRuntimeCache = defaultCache
) {
  async function getWorkspace(
    identity: VerifiedManagerIdentity
  ): Promise<ManagerWorkspaceSnapshot> {
    const [profile, memberships, businesses] = await Promise.all([
      repo.getManagerProfile(identity.id),
      repo.listActiveMembershipsForManager(identity.id),
      repo.listBusinessesForManager(identity.id),
    ]);

    const storesNested = await Promise.all(
      businesses.map((business) => repo.listStoresForBusiness(business.id, identity.id))
    );
    const stores = storesNested.flat();

    const branchesNested = await Promise.all(
      stores.map((store) =>
        repo.listBranchesForStore(store.businessId, store.id, identity.id)
      )
    );
    const branches = branchesNested.flat();

    const onboardingComplete =
      profile !== null &&
      businesses.length > 0 &&
      stores.length > 0 &&
      branches.some((branch) => branch.isPrimary && branch.status === 'active');

    let pinConfigured = false;
    if (profile !== null) {
      try {
        const pinStatus = await repo.getManagerPinStatus(identity.id);
        pinConfigured = pinStatus.configured;
      } catch (err) {
        if (!(err instanceof ApiError && err.code === 'SCHEMA_NOT_READY')) {
          throw err;
        }
      }
    }

    return {
      authoritative: true,
      profile,
      memberships,
      businesses,
      stores,
      branches,
      onboardingComplete,
      pinConfigured,
    };
  }

  async function saveProfile(
    identity: VerifiedManagerIdentity,
    rawBody: unknown
  ): Promise<ManagerProfileRecord> {
    const body = requirePlainObject(rawBody);
    assertNoClientPrivilegeFields(body);
    assertNoSecretFields(body);
    rejectUnknownKeys(body, ['displayName', 'phone']);

    const displayName = validateString(
      body.displayName,
      'displayName',
      FOUNDATION_CONSTRAINTS.displayName
    );
    const phone = normalizePhone(body.phone, 'phone');

    return repo.upsertOwnManagerProfile(identity.id, identity.email, {
      displayName,
      phone,
      authProvider: deriveAuthProvider(identity),
    });
  }

  async function completeOnboarding(
    identity: VerifiedManagerIdentity,
    rawBody: unknown,
    idempotencyKey: string
  ): Promise<OnboardingResult> {
    const safeIdempotencyKey = validateIdempotencyKeyString(
      typeof idempotencyKey === 'string' ? idempotencyKey : ''
    );
    const input = parseOnboardingPayload(rawBody);
    const payloadHash = sha256Hex(JSON.stringify(input));
    const requestKeyHash = hashRequestKey(
      identity.id,
      'onboarding',
      safeIdempotencyKey
    );

    return runWithIdempotencyLock<OnboardingResult>(
      cache,
      requestKeyHash,
      payloadHash,
      async () => {
        const completedSteps: Array<'profile' | 'business' | 'store'> = [];
        let recovered = false;

        // Check durable audit logs for prior completion or partial step state.
        const [existingMemberships, existingBusinesses] = await Promise.all([
          repo.listActiveMembershipsForManager(identity.id),
          repo.listBusinessesForManager(identity.id),
        ]);
        const ownedBusinessIds = new Set(
          existingMemberships
            .filter((m) => m.role === 'owner' && m.status === 'active')
            .map((m) => m.businessId)
        );
        const ownedActiveBusinesses = existingBusinesses.filter(
          (b) => ownedBusinessIds.has(b.id) && b.status === 'active'
        );

        const priorLogs =
          ownedBusinessIds.size > 0
            ? await repo.listAuditLogsByRequestKey(
                Array.from(ownedBusinessIds),
                identity.id,
                requestKeyHash
              )
            : [];

        for (const log of priorLogs) {
          assertPayloadHashMatches(log.metadata.payloadHash, payloadHash);
        }

        const completedLog = priorLogs.find(
          (log) => log.action === 'onboarding.completed'
        );
        if (completedLog && completedLog.storeId) {
          const workspace = await getWorkspace(identity);
          const replayedBusiness = workspace.businesses.find(
            (b) => b.id === completedLog.businessId
          );
          const replayedStore = workspace.stores.find(
            (s) => s.id === completedLog.storeId && s.businessId === completedLog.businessId
          );
          if (workspace.profile && replayedBusiness && replayedStore) {
            const replayedBranches = workspace.branches.filter(
              (br) =>
                br.businessId === replayedBusiness.id &&
                br.storeId === replayedStore.id
            );
            return {
              replayed: true,
              recovered: false,
              profile: workspace.profile,
              business: replayedBusiness,
              store: replayedStore,
              branches: replayedBranches,
              workspace,
            };
          }
        }

        // Step 1: Upsert verified manager's own profile.
        let profile: ManagerProfileRecord;
        try {
          profile = await repo.upsertOwnManagerProfile(identity.id, identity.email, {
            displayName: input.displayName,
            phone: input.phone,
            authProvider: deriveAuthProvider(identity),
          });
          completedSteps.push('profile');
        } catch (error) {
          const { apiError, retryable } = toRetryableApiError(
            error,
            'Unable to save your manager profile. Please retry.'
          );
          throw new RecoverableOnboardingError(apiError, {
            stepFailed: 'profile',
            completedSteps,
            retryable,
          });
        }

        // Step 2: Atomically create or safely resume the initial active owned business.
        let business: BusinessRecord | undefined;
        try {
          const businessLog = priorLogs.find(
            (log) => log.action === 'business.created'
          );
          if (businessLog) {
            business = ownedActiveBusinesses.find(
              (b) => b.id === businessLog.businessId
            );
            if (business) recovered = true;
          }

          if (!business && priorLogs.length === 0) {
            // Also detect an incomplete business with matching name if an earlier
            // attempt stopped after business creation and the caller retried with a fresh key.
            const targetBizName = normalizeNameKey(input.businessName);
            const candidates = ownedActiveBusinesses.filter(
              (b) => normalizeNameKey(b.name) === targetBizName
            );
            for (const candidate of candidates) {
              const candidateStores = await repo.listStoresForBusiness(
                candidate.id,
                identity.id
              );
              if (candidateStores.length === 0) {
                business = candidate;
                recovered = true;
                break;
              }
              const matchingStore = candidateStores.find(
                (s) =>
                  s.status === 'active' &&
                  normalizeNameKey(s.storeName) === normalizeNameKey(input.storeName) &&
                  s.currency === input.currency
              );
              if (matchingStore) {
                const candidateBranches = await repo.listBranchesForStore(
                  candidate.id,
                  matchingStore.id,
                  identity.id
                );
                const hasPrimary = candidateBranches.some(
                  (br) => br.isPrimary && br.status === 'active'
                );
                if (!hasPrimary || candidateBranches.length < 1 + input.extraBranches.length) {
                  business = candidate;
                  recovered = true;
                  break;
                }
              }
            }
          }

          if (!business) {
            const createdBusiness = await repo.createBusiness(
              identity.id,
              { name: input.businessName },
              {
                requestKeyHash,
                payloadHash,
                source: 'onboarding',
                operation: 'onboarding.business',
              }
            );
            business = createdBusiness.business;
            if (createdBusiness.replayed) {
              recovered = true;
            }
          } else if (!businessLog) {
            await safeRecordAuditLog(repo, {
              businessId: business.id,
              actorType: 'manager',
              actorId: identity.id,
              action: 'business.created',
              entityType: 'business',
              entityId: business.id,
              metadata: {
                source: 'onboarding_recovery',
                requestKeyHash,
                payloadHash,
              },
            });
          }

          completedSteps.push('business');
        } catch (error) {
          const { apiError, retryable } = toRetryableApiError(
            error,
            'Your profile was saved, but creating your business failed. Retry safely to resume.'
          );
          throw new RecoverableOnboardingError(apiError, {
            stepFailed: 'business',
            completedSteps,
            retryable,
          });
        }

        // Step 3: Atomically create or safely resume the initial store inside the business.
        let store: StoreRecord | undefined;
        try {
          const existingStores = await repo.listStoresForBusiness(
            business.id,
            identity.id
          );
          const storeLog = priorLogs.find(
            (log) => log.action === 'store.created' && log.businessId === business.id
          );
          if (storeLog?.storeId) {
            store = existingStores.find((s) => s.id === storeLog.storeId);
            if (store) recovered = true;
          }

          if (!store) {
            const targetStoreName = normalizeNameKey(input.storeName);
            const matched = existingStores.find(
              (s) =>
                s.status === 'active' &&
                normalizeNameKey(s.storeName) === targetStoreName &&
                s.currency === input.currency
            );
            if (matched) {
              const matchedBranches = await repo.listBranchesForStore(
                business.id,
                matched.id,
                identity.id
              );
              const hasPrimary = matchedBranches.some(
                (br) => br.isPrimary && br.status === 'active'
              );
              if (!hasPrimary || matchedBranches.length < 1 + input.extraBranches.length) {
                store = matched;
                recovered = true;
              }
            }
          }

          if (!store) {
            const createdStore = await repo.createStore(
              business.id,
              identity.id,
              {
                storeName: input.storeName,
                currency: input.currency,
                inactivityLockMinutes: input.inactivityLockMinutes,
              },
              {
                requestKeyHash,
                payloadHash,
                source: 'onboarding',
                operation: 'onboarding.store',
              }
            );
            store = createdStore.store;
            if (createdStore.replayed) {
              recovered = true;
            }
          } else if (!storeLog) {
            await safeRecordAuditLog(repo, {
              businessId: business.id,
              storeId: store.id,
              actorType: 'manager',
              actorId: identity.id,
              action: 'store.created',
              entityType: 'store',
              entityId: store.id,
              metadata: {
                source: 'onboarding_recovery',
                currency: store.currency,
                requestKeyHash,
                payloadHash,
              },
            });
          }

          completedSteps.push('store');
        } catch (error) {
          const { apiError, retryable } = toRetryableApiError(
            error,
            'Your business was created, but store creation failed. Retry safely to resume without duplicates.'
          );
          throw new RecoverableOnboardingError(apiError, {
            stepFailed: 'store',
            completedSteps,
            retryable,
          });
        }

        // Step 4: Atomically create or safely resume primary branch and any extra branches.
        let createdOrExistingBranches: BranchRecord[];
        try {
          const existingBranches = await repo.listBranchesForStore(
            business.id,
            store.id,
            identity.id
          );
          const resultBranches = [...existingBranches];

          let primary = existingBranches.find(
            (br) => br.isPrimary && br.status === 'active'
          );
          if (primary) {
            recovered = true;
          } else {
            const createdPrimary = await repo.createBranch(
              business.id,
              store.id,
              identity.id,
              {
                name: input.primaryBranch.name,
                location: input.primaryBranch.location,
                phone: input.primaryBranch.phone,
                isPrimary: true,
              },
              {
                requestKeyHash,
                payloadHash,
                source: 'onboarding',
                operation: 'onboarding.branch.0',
              }
            );
            primary = createdPrimary.branch;
            if (createdPrimary.replayed) {
              recovered = true;
            }
            if (!resultBranches.some((br) => br.id === primary!.id)) {
              resultBranches.push(primary);
            }
          }

          for (const [index, extra] of input.extraBranches.entries()) {
            const existingExtra = resultBranches.find(
              (br) =>
                br.status === 'active' &&
                normalizeNameKey(br.name) === normalizeNameKey(extra.name) &&
                normalizeNameKey(br.location) === normalizeNameKey(extra.location)
            );
            if (existingExtra) {
              recovered = true;
              continue;
            }
            const createdExtra = await repo.createBranch(
              business.id,
              store.id,
              identity.id,
              {
                name: extra.name,
                location: extra.location,
                phone: extra.phone,
                isPrimary: false,
              },
              {
                requestKeyHash,
                payloadHash,
                source: 'onboarding',
                operation: `onboarding.branch.${index + 1}`,
              }
            );
            if (createdExtra.replayed) {
              recovered = true;
            }
            if (!resultBranches.some((br) => br.id === createdExtra.branch.id)) {
              resultBranches.push(createdExtra.branch);
            }
          }

          await safeRecordAuditLog(repo, {
            businessId: business.id,
            storeId: store.id,
            branchId: primary.id,
            actorType: 'manager',
            actorId: identity.id,
            action: 'onboarding.completed',
            entityType: 'store',
            entityId: store.id,
            metadata: {
              branchCount: resultBranches.length,
              recovered,
              requestKeyHash,
              payloadHash,
            },
          });

          createdOrExistingBranches = resultBranches;
        } catch (error) {
          const { apiError, retryable } = toRetryableApiError(
            error,
            'Your business and store were created, but saving branch details failed. Retry safely to finish.'
          );
          throw new RecoverableOnboardingError(apiError, {
            stepFailed: 'branch',
            completedSteps,
            retryable,
          });
        }

        const workspace = await getWorkspace(identity);
        return {
          replayed: false,
          recovered,
          profile,
          business,
          store,
          branches: createdOrExistingBranches,
          workspace,
        };
      },
      (result) => ({ ...result, replayed: true })
    );
  }

  async function listBusinesses(
    identity: VerifiedManagerIdentity
  ): Promise<{ businesses: BusinessRecord[]; memberships: BusinessMembershipRecord[] }> {
    const [businesses, memberships] = await Promise.all([
      repo.listBusinessesForManager(identity.id),
      repo.listActiveMembershipsForManager(identity.id),
    ]);
    return { businesses, memberships };
  }

  async function createBusiness(
    identity: VerifiedManagerIdentity,
    rawBody: unknown,
    idempotencyKey: string
  ): Promise<CreateBusinessResult> {
    const safeIdempotencyKey = validateIdempotencyKeyString(
      typeof idempotencyKey === 'string' ? idempotencyKey : ''
    );
    const body = requirePlainObject(rawBody);
    assertNoClientPrivilegeFields(body);
    assertNoSecretFields(body);
    rejectUnknownKeys(body, ['name']);

    const name = validateString(body.name, 'name', FOUNDATION_CONSTRAINTS.businessName);
    const payloadHash = sha256Hex(JSON.stringify({ name }));
    const requestKeyHash = hashRequestKey(
      identity.id,
      'business.create',
      safeIdempotencyKey
    );

    return runWithIdempotencyLock<CreateBusinessResult>(
      cache,
      requestKeyHash,
      payloadHash,
      async () =>
        repo.createBusiness(
          identity.id,
          { name },
          {
            requestKeyHash,
            payloadHash,
            source: 'api',
            operation: 'business.create',
          }
        ),
      (result) => ({ ...result, replayed: true })
    );
  }

  async function listStores(
    identity: VerifiedManagerIdentity,
    businessId: string
  ): Promise<StoreRecord[]> {
    const safeBusinessId = validateUuid(businessId, 'businessId');
    return repo.listStoresForBusiness(safeBusinessId, identity.id);
  }

  async function createStore(
    identity: VerifiedManagerIdentity,
    businessId: string,
    rawBody: unknown,
    idempotencyKey: string
  ): Promise<CreateStoreResult> {
    const safeIdempotencyKey = validateIdempotencyKeyString(
      typeof idempotencyKey === 'string' ? idempotencyKey : ''
    );
    const safeBusinessId = validateUuid(businessId, 'businessId');
    const body = requirePlainObject(rawBody);
    assertNoClientPrivilegeFields(body);
    assertNoSecretFields(body);
    rejectUnknownKeys(body, ['storeName', 'currency', 'inactivityLockMinutes', 'primaryBranch']);

    const storeName = validateString(
      body.storeName,
      'storeName',
      FOUNDATION_CONSTRAINTS.storeName
    );
    const currency = validateString(
      typeof body.currency === 'string'
        ? body.currency.trim().toUpperCase()
        : body.currency,
      'currency',
      FOUNDATION_CONSTRAINTS.currency
    );
    const inactivityLockMinutes =
      body.inactivityLockMinutes === undefined
        ? FOUNDATION_CONSTRAINTS.inactivityLockMinutes.defaultValue
        : validateInteger(
            body.inactivityLockMinutes,
            'inactivityLockMinutes',
            FOUNDATION_CONSTRAINTS.inactivityLockMinutes
          );

    let primaryBranch: ParsedBranchDraft | null = null;
    if (body.primaryBranch !== undefined) {
      const branchObj = requirePlainObject(body.primaryBranch, 'primaryBranch');
      rejectUnknownKeys(branchObj, ['name', 'location', 'phone']);
      primaryBranch = {
        name: validateString(
          branchObj.name,
          'primaryBranch.name',
          FOUNDATION_CONSTRAINTS.branchName
        ),
        location: validateString(
          branchObj.location,
          'primaryBranch.location',
          FOUNDATION_CONSTRAINTS.branchLocation
        ),
        phone: normalizePhone(branchObj.phone, 'primaryBranch.phone'),
      };
    }

    const payloadHash = sha256Hex(
      JSON.stringify({
        businessId: safeBusinessId,
        storeName,
        currency,
        inactivityLockMinutes,
        primaryBranch,
      })
    );
    const operation = `store.create:${safeBusinessId}`;
    const requestKeyHash = hashRequestKey(identity.id, operation, safeIdempotencyKey);

    return runWithIdempotencyLock<CreateStoreResult>(
      cache,
      requestKeyHash,
      payloadHash,
      async () =>
        repo.createStore(
          safeBusinessId,
          identity.id,
          {
            storeName,
            currency,
            inactivityLockMinutes,
            primaryBranch,
          },
          {
            requestKeyHash,
            payloadHash,
            source: 'api',
            operation,
          }
        ),
      (result) => ({ ...result, replayed: true })
    );
  }

  async function listBranches(
    identity: VerifiedManagerIdentity,
    businessId: string,
    storeId: string
  ): Promise<BranchRecord[]> {
    const safeBusinessId = validateUuid(businessId, 'businessId');
    const safeStoreId = validateUuid(storeId, 'storeId');
    return repo.listBranchesForStore(safeBusinessId, safeStoreId, identity.id);
  }

  async function createBranch(
    identity: VerifiedManagerIdentity,
    businessId: string,
    storeId: string,
    rawBody: unknown,
    idempotencyKey: string
  ): Promise<CreateBranchResult> {
    const safeIdempotencyKey = validateIdempotencyKeyString(
      typeof idempotencyKey === 'string' ? idempotencyKey : ''
    );
    const safeBusinessId = validateUuid(businessId, 'businessId');
    const safeStoreId = validateUuid(storeId, 'storeId');
    const body = requirePlainObject(rawBody);
    assertNoClientPrivilegeFields(body);
    assertNoSecretFields(body);
    rejectUnknownKeys(body, ['name', 'location', 'phone', 'isPrimary']);

    const name = validateString(body.name, 'name', FOUNDATION_CONSTRAINTS.branchName);
    const location = validateString(
      body.location,
      'location',
      FOUNDATION_CONSTRAINTS.branchLocation
    );
    const phone = normalizePhone(body.phone, 'phone');
    const isPrimary =
      body.isPrimary === undefined
        ? false
        : validateBoolean(body.isPrimary, 'isPrimary');

    const payloadHash = sha256Hex(
      JSON.stringify({
        businessId: safeBusinessId,
        storeId: safeStoreId,
        name,
        location,
        phone,
        isPrimary,
      })
    );
    const operation = `branch.create:${safeBusinessId}:${safeStoreId}`;
    const requestKeyHash = hashRequestKey(identity.id, operation, safeIdempotencyKey);

    return runWithIdempotencyLock<CreateBranchResult>(
      cache,
      requestKeyHash,
      payloadHash,
      async () =>
        repo.createBranch(
          safeBusinessId,
          safeStoreId,
          identity.id,
          {
            name,
            location,
            phone,
            isPrimary,
          },
          {
            requestKeyHash,
            payloadHash,
            source: 'api',
            operation,
          }
        ),
      (result) => ({ ...result, replayed: true })
    );
  }

  return {
    getWorkspace,
    saveProfile,
    completeOnboarding,
    listBusinesses,
    createBusiness,
    listStores,
    createStore,
    listBranches,
    createBranch,
  };
}
