import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  mapDatabaseError,
  type BranchRecord,
  type BusinessMembershipRecord,
  type BusinessRecord,
  type FoundationAuditLogInput,
  type FoundationAuditLogRecord,
  type FoundationDataRepository,
  type IdempotencyExecutionInput,
  type ManagerPinCompletionResult,
  type ManagerPinCredentialSnapshot,
  type ManagerPinStatusRecord,
  type ManagerProfileRecord,
  type PinHashAlgorithm,
  type StoreRecord,
} from '../../api/_lib/dataAccess.ts';
import { ApiError } from '../../api/_lib/errors.ts';
import {
  createManagerPinService,
  MANAGER_PIN_POLICY,
} from '../../api/_lib/managerPinService.ts';
import {
  createIdempotencyRuntimeCache,
  createManagerService,
  readRouteUuidParam,
  RecoverableOnboardingError,
} from '../../api/_lib/managerService.ts';
import {
  requireIdempotencyKey,
  validateIdempotencyKeyString,
  type VerifiedManagerIdentity,
} from '../../api/_lib/supabaseAuth.ts';

const MANAGER_A: VerifiedManagerIdentity = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'alice.owner@example.com',
  emailVerified: true,
  signInProvider: 'email',
  lastSignInAt: '2026-12-11T10:00:00.000Z',
};

const MANAGER_B: VerifiedManagerIdentity = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'bob.owner@example.com',
  emailVerified: true,
  signInProvider: 'google',
  lastSignInAt: '2026-12-11T10:05:00.000Z',
};

const FORBIDDEN_CREDENTIAL_KEYS = new Set([
  'pin',
  'pinhash',
  'pin_hash',
  'pinsalt',
  'pin_salt',
  'tokenhash',
  'token_hash',
  'workerpin',
  'worker_pin',
  'workersessions',
  'worker_sessions',
  'password',
  'passwordhash',
  'password_hash',
]);

function assertNoSensitiveKeysDeep(value: unknown, trail = '$'): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSensitiveKeysDeep(item, `${trail}[${index}]`));
    return;
  }
  if (!value || typeof value !== 'object') return;
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    expect(
      FORBIDDEN_CREDENTIAL_KEYS.has(key.toLowerCase()),
      `Unexpected sensitive key "${key}" at ${trail}`
    ).toBe(false);
    assertNoSensitiveKeysDeep(nested, `${trail}.${key}`);
  }
}

interface FailureHook {
  failNextCreateStore?: boolean;
  failNextCreateBranch?: boolean;
  failBusinessBeforeReplayMarker?: boolean;
  failStoreBeforeReplayMarker?: boolean;
  failBranchBeforeReplayMarker?: boolean;
  createBusinessDelayMs?: number;
  createStoreDelayMs?: number;
  createBranchDelayMs?: number;
}

interface ManagerIdempotencyLedgerRow {
  managerId: string;
  operation: string;
  requestKeyHash: string;
  payloadHash: string;
  entityType: 'business' | 'store' | 'branch';
  entityId: string;
  auditLogId: string;
}

/**
 * In-memory stateful repository faithfully modeling Slice 0C + Slice 1
 * PostgreSQL atomic RPC transactions, pg_advisory_xact_lock serialization,
 * tenant/lifecycle/verified-manager checks, and rollback on mid-transaction
 * failure before the audit/idempotency marker commits.
 */
function createInMemoryFoundationRepo(hooks: FailureHook = {}) {
  const managers = new Map<string, ManagerProfileRecord>();
  const businesses = new Map<string, BusinessRecord>();
  const memberships = new Map<string, BusinessMembershipRecord>();
  const stores = new Map<string, StoreRecord>();
  const branches = new Map<string, BranchRecord>();
  const auditLogs: FoundationAuditLogRecord[] = [];
  const idempotencyRecords = new Map<string, ManagerIdempotencyLedgerRow>();
  const pinCredentials = new Map<
    string,
    {
      managerId: string;
      pinHash: string;
      pinSalt: string;
      hashAlgorithm: PinHashAlgorithm;
      failedAttempts: number;
      lockedUntilMs: number | null;
      attemptWindowStartedMs: number;
      attemptWindowCount: number;
      createdAt: string;
      updatedAt: string;
    }
  >();
  const advisoryLocks = new Map<string, Promise<void>>();

  const membershipKey = (businessId: string, managerId: string) =>
    `${businessId}::${managerId}`;
  const idemLedgerKey = (
    managerId: string,
    operation: string,
    requestKeyHash: string
  ) => `${managerId}::${operation}::${requestKeyHash}`;

  const nowIso = () => new Date().toISOString();

  async function withAdvisoryXactLock<T>(
    lockKey: string,
    fn: () => Promise<T>
  ): Promise<T> {
    const previous = advisoryLocks.get(lockKey) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => current);
    advisoryLocks.set(lockKey, tail);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (advisoryLocks.get(lockKey) === tail) {
        advisoryLocks.delete(lockKey);
      }
    }
  }

  const requireMembership = (
    businessId: string,
    managerId: string,
    ownerOnly: boolean
  ): BusinessMembershipRecord => {
    const row = memberships.get(membershipKey(businessId, managerId)) ?? null;
    if (!row || row.status !== 'active') {
      throw new ApiError(403, 'FORBIDDEN', 'Active business membership is required.');
    }
    if (ownerOnly && row.role !== 'owner') {
      throw new ApiError(
        403,
        'FORBIDDEN',
        'Owner permission in this business is required.'
      );
    }
    return row;
  };

  const repo: FoundationDataRepository = {
    async getManagerProfile(managerId) {
      return managers.get(managerId) ?? null;
    },

    async upsertOwnManagerProfile(managerId, email, input) {
      const ts = nowIso();
      const existing = managers.get(managerId);
      const record: ManagerProfileRecord = existing
        ? {
            ...existing,
            displayName: input.displayName,
            phone: input.phone && input.phone.length > 0 ? input.phone : null,
            updatedAt: ts,
          }
        : {
            id: managerId,
            email,
            displayName: input.displayName,
            phone: input.phone && input.phone.length > 0 ? input.phone : null,
            authProvider: input.authProvider,
            createdAt: ts,
            updatedAt: ts,
          };
      managers.set(managerId, record);
      return record;
    },

    async getMembership(businessId, managerId) {
      return memberships.get(membershipKey(businessId, managerId)) ?? null;
    },

    async listActiveMembershipsForManager(managerId) {
      return Array.from(memberships.values()).filter(
        (m) => m.managerId === managerId && m.status === 'active'
      );
    },

    async listBusinessesForManager(managerId) {
      const allowed = new Set(
        Array.from(memberships.values())
          .filter((m) => m.managerId === managerId && m.status === 'active')
          .map((m) => m.businessId)
      );
      return Array.from(businesses.values()).filter((b) => allowed.has(b.id));
    },

    async createBusiness(
      managerId,
      input,
      idempotency: IdempotencyExecutionInput
    ) {
      const operation = idempotency.operation ?? 'business.create';
      const source = idempotency.source ?? 'api';
      if (!managers.has(managerId)) {
        throw new ApiError(409, 'PROFILE_REQUIRED', 'Manager profile required.');
      }

      const ledgerKey = idemLedgerKey(
        managerId,
        operation,
        idempotency.requestKeyHash
      );

      return withAdvisoryXactLock(ledgerKey, async () => {
        const existingLedger = idempotencyRecords.get(ledgerKey);
        if (existingLedger) {
          if (existingLedger.payloadHash !== idempotency.payloadHash) {
            throw new ApiError(
              409,
              'IDEMPOTENCY_KEY_REUSED',
              'This Idempotency-Key was already used with a different request payload.'
            );
          }
          requireMembership(existingLedger.entityId, managerId, false);
          const found = businesses.get(existingLedger.entityId);
          if (!found) {
            throw new ApiError(403, 'FORBIDDEN', 'Business is inaccessible.');
          }
          return { replayed: true, business: found };
        }

        if (hooks.createBusinessDelayMs) {
          await new Promise((r) => setTimeout(r, hooks.createBusinessDelayMs));
        }

        const ts = nowIso();
        const business: BusinessRecord = {
          id: crypto.randomUUID(),
          name: input.name,
          ownerManagerId: managerId,
          status: 'active',
          createdAt: ts,
          updatedAt: ts,
        };
        const membership: BusinessMembershipRecord = {
          id: crypto.randomUUID(),
          businessId: business.id,
          managerId,
          role: 'owner',
          status: 'active',
          createdAt: ts,
          updatedAt: ts,
        };
        const auditId = crypto.randomUUID();
        const auditRow: FoundationAuditLogRecord = {
          id: auditId,
          businessId: business.id,
          storeId: null,
          branchId: null,
          actorType: 'manager',
          actorId: managerId,
          action: 'business.created',
          entityType: 'business',
          entityId: business.id,
          metadata: {
            source,
            requestKeyHash: idempotency.requestKeyHash,
            payloadHash: idempotency.payloadHash,
          },
          createdAt: ts,
        };

        // Simulate failure after staging business insert, right before audit/idempotency commit:
        // entire transaction rolls back cleanly with zero persisted business/membership/audit rows.
        if (hooks.failBusinessBeforeReplayMarker) {
          hooks.failBusinessBeforeReplayMarker = false;
          throw new ApiError(
            503,
            'DATABASE_ERROR',
            'Simulated failure before committing business audit/idempotency marker.'
          );
        }

        businesses.set(business.id, business);
        memberships.set(membershipKey(business.id, managerId), membership);
        auditLogs.push(auditRow);
        idempotencyRecords.set(ledgerKey, {
          managerId,
          operation,
          requestKeyHash: idempotency.requestKeyHash,
          payloadHash: idempotency.payloadHash,
          entityType: 'business',
          entityId: business.id,
          auditLogId: auditId,
        });
        return { replayed: false, business };
      });
    },

    async listStoresForBusiness(businessId, managerId) {
      requireMembership(businessId, managerId, false);
      return Array.from(stores.values()).filter((s) => s.businessId === businessId);
    },

    async createStore(
      businessId,
      managerId,
      input,
      idempotency: IdempotencyExecutionInput
    ) {
      requireMembership(businessId, managerId, true);
      const business = businesses.get(businessId);
      if (!business) {
        throw new ApiError(403, 'FORBIDDEN', 'Business not found or inaccessible.');
      }
      if (business.status !== 'active') {
        throw new ApiError(
          409,
          'RESOURCE_ARCHIVED',
          'Cannot create a store inside an archived business.'
        );
      }

      const operation = idempotency.operation ?? `store.create:${businessId}`;
      const source = idempotency.source ?? 'api';
      const ledgerKey = idemLedgerKey(
        managerId,
        operation,
        idempotency.requestKeyHash
      );

      return withAdvisoryXactLock(ledgerKey, async () => {
        const existingLedger = idempotencyRecords.get(ledgerKey);
        if (existingLedger) {
          if (existingLedger.payloadHash !== idempotency.payloadHash) {
            throw new ApiError(
              409,
              'IDEMPOTENCY_KEY_REUSED',
              'This Idempotency-Key was already used with a different request payload.'
            );
          }
          const found = stores.get(existingLedger.entityId);
          if (!found || found.businessId !== businessId) {
            throw new ApiError(403, 'FORBIDDEN', 'Store does not belong to this business.');
          }
          return { replayed: true, store: found };
        }

        if (hooks.createStoreDelayMs) {
          await new Promise((r) => setTimeout(r, hooks.createStoreDelayMs));
        }

        if (hooks.failNextCreateStore) {
          hooks.failNextCreateStore = false;
          throw new ApiError(503, 'DATABASE_ERROR', 'Simulated transient store failure.');
        }

        const ts = nowIso();
        const store: StoreRecord = {
          id: crypto.randomUUID(),
          businessId,
          ownerManagerId: managerId,
          storeName: input.storeName,
          currency: input.currency,
          inactivityLockMinutes: input.inactivityLockMinutes,
          status: 'active',
          createdAt: ts,
          updatedAt: ts,
        };
        const storeAuditId = crypto.randomUUID();
        const stagedAudits: FoundationAuditLogRecord[] = [
          {
            id: storeAuditId,
            businessId,
            storeId: store.id,
            branchId: null,
            actorType: 'manager',
            actorId: managerId,
            action: 'store.created',
            entityType: 'store',
            entityId: store.id,
            metadata: {
              source,
              currency: store.currency,
              requestKeyHash: idempotency.requestKeyHash,
              payloadHash: idempotency.payloadHash,
            },
            createdAt: ts,
          },
        ];

        let stagedBranch: BranchRecord | null = null;
        if (input.primaryBranch) {
          stagedBranch = {
            id: crypto.randomUUID(),
            businessId,
            storeId: store.id,
            ownerManagerId: managerId,
            name: input.primaryBranch.name,
            location: input.primaryBranch.location,
            phone:
              input.primaryBranch.phone && input.primaryBranch.phone.length > 0
                ? input.primaryBranch.phone
                : null,
            isPrimary: true,
            status: 'active',
            createdAt: ts,
            updatedAt: ts,
          };
          stagedAudits.push({
            id: crypto.randomUUID(),
            businessId,
            storeId: store.id,
            branchId: stagedBranch.id,
            actorType: 'manager',
            actorId: managerId,
            action: 'branch.created',
            entityType: 'branch',
            entityId: stagedBranch.id,
            metadata: {
              source,
              isPrimary: true,
              requestKeyHash: idempotency.requestKeyHash,
              payloadHash: idempotency.payloadHash,
            },
            createdAt: ts,
          });
        }

        // Simulate failure after staging store (+ primary branch) insert, right before
        // committing audit/idempotency records: whole transaction rolls back cleanly.
        if (hooks.failStoreBeforeReplayMarker) {
          hooks.failStoreBeforeReplayMarker = false;
          throw new ApiError(
            503,
            'DATABASE_ERROR',
            'Simulated failure before committing store audit/idempotency marker.'
          );
        }

        stores.set(store.id, store);
        if (stagedBranch) {
          branches.set(stagedBranch.id, stagedBranch);
        }
        auditLogs.push(...stagedAudits);
        idempotencyRecords.set(ledgerKey, {
          managerId,
          operation,
          requestKeyHash: idempotency.requestKeyHash,
          payloadHash: idempotency.payloadHash,
          entityType: 'store',
          entityId: store.id,
          auditLogId: storeAuditId,
        });
        return { replayed: false, store };
      });
    },

    async listBranchesForStore(businessId, storeId, managerId) {
      requireMembership(businessId, managerId, false);
      const store = stores.get(storeId);
      if (!store || store.businessId !== businessId) {
        throw new ApiError(403, 'FORBIDDEN', 'Store does not belong to this business.');
      }
      return Array.from(branches.values()).filter(
        (br) => br.businessId === businessId && br.storeId === storeId
      );
    },

    async createBranch(
      businessId,
      storeId,
      managerId,
      input,
      idempotency: IdempotencyExecutionInput
    ) {
      requireMembership(businessId, managerId, true);
      const business = businesses.get(businessId);
      const store = stores.get(storeId);
      if (!business || !store || store.businessId !== businessId) {
        throw new ApiError(403, 'FORBIDDEN', 'Store does not belong to this business.');
      }
      if (business.status !== 'active' || store.status !== 'active') {
        throw new ApiError(
          409,
          'RESOURCE_ARCHIVED',
          'Cannot create a branch inside an archived business or store.'
        );
      }

      const operation =
        idempotency.operation ?? `branch.create:${businessId}:${storeId}`;
      const source = idempotency.source ?? 'api';
      const ledgerKey = idemLedgerKey(
        managerId,
        operation,
        idempotency.requestKeyHash
      );

      return withAdvisoryXactLock(ledgerKey, async () => {
        const existingLedger = idempotencyRecords.get(ledgerKey);
        if (existingLedger) {
          if (existingLedger.payloadHash !== idempotency.payloadHash) {
            throw new ApiError(
              409,
              'IDEMPOTENCY_KEY_REUSED',
              'This Idempotency-Key was already used with a different request payload.'
            );
          }
          const found = branches.get(existingLedger.entityId);
          if (!found || found.businessId !== businessId || found.storeId !== storeId) {
            throw new ApiError(
              403,
              'FORBIDDEN',
              'Branch does not belong to this store and business.'
            );
          }
          return { replayed: true, branch: found };
        }

        if (hooks.createBranchDelayMs) {
          await new Promise((r) => setTimeout(r, hooks.createBranchDelayMs));
        }

        if (hooks.failNextCreateBranch) {
          hooks.failNextCreateBranch = false;
          throw new ApiError(503, 'DATABASE_ERROR', 'Simulated transient branch failure.');
        }

        if (input.isPrimary) {
          const hasPrimary = Array.from(branches.values()).some(
            (br) =>
              br.businessId === businessId &&
              br.storeId === storeId &&
              br.isPrimary &&
              br.status === 'active'
          );
          if (hasPrimary) {
            throw new ApiError(
              409,
              'CONFLICT',
              'This store already has an active primary branch.'
            );
          }
        }

        const ts = nowIso();
        const branch: BranchRecord = {
          id: crypto.randomUUID(),
          businessId,
          storeId,
          ownerManagerId: managerId,
          name: input.name,
          location: input.location,
          phone: input.phone && input.phone.length > 0 ? input.phone : null,
          isPrimary: input.isPrimary,
          status: 'active',
          createdAt: ts,
          updatedAt: ts,
        };
        const auditId = crypto.randomUUID();
        const auditRow: FoundationAuditLogRecord = {
          id: auditId,
          businessId,
          storeId,
          branchId: branch.id,
          actorType: 'manager',
          actorId: managerId,
          action: 'branch.created',
          entityType: 'branch',
          entityId: branch.id,
          metadata: {
            source,
            isPrimary: branch.isPrimary,
            requestKeyHash: idempotency.requestKeyHash,
            payloadHash: idempotency.payloadHash,
          },
          createdAt: ts,
        };

        if (hooks.failBranchBeforeReplayMarker) {
          hooks.failBranchBeforeReplayMarker = false;
          throw new ApiError(
            503,
            'DATABASE_ERROR',
            'Simulated failure before committing branch audit/idempotency marker.'
          );
        }

        branches.set(branch.id, branch);
        auditLogs.push(auditRow);
        idempotencyRecords.set(ledgerKey, {
          managerId,
          operation,
          requestKeyHash: idempotency.requestKeyHash,
          payloadHash: idempotency.payloadHash,
          entityType: 'branch',
          entityId: branch.id,
          auditLogId: auditId,
        });
        return { replayed: false, branch };
      });
    },

    async recordAuditLog(entry: FoundationAuditLogInput) {
      auditLogs.push({
        id: crypto.randomUUID(),
        businessId: entry.businessId,
        storeId: entry.storeId ?? null,
        branchId: entry.branchId ?? null,
        actorType: entry.actorType,
        actorId: entry.actorId ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        metadata: entry.metadata ?? {},
        createdAt: nowIso(),
      });
    },

    async listAuditLogsByRequestKey(businessIds, actorId, requestKeyHash) {
      const bizSet = new Set(businessIds);
      return auditLogs.filter(
        (log) =>
          bizSet.has(log.businessId) &&
          log.actorId === actorId &&
          log.metadata.requestKeyHash === requestKeyHash
      );
    },

    async getManagerPinStatus(managerId): Promise<ManagerPinStatusRecord> {
      const cred = pinCredentials.get(managerId);
      if (!cred) {
        return { configured: false, lockedUntil: null, failedAttempts: 0 };
      }
      const nowMs = Date.now();
      return {
        configured: true,
        lockedUntil:
          cred.lockedUntilMs !== null && cred.lockedUntilMs > nowMs
            ? new Date(cred.lockedUntilMs).toISOString()
            : null,
        failedAttempts: cred.failedAttempts,
      };
    },

    async setManagerPinCredential(managerId, input) {
      if (!managers.has(managerId)) {
        throw new ApiError(409, 'PROFILE_REQUIRED', 'Manager profile is required before saving an override PIN.');
      }
      return withAdvisoryXactLock(`pin::${managerId}`, async () => {
        const ts = nowIso();
        const nowMs = Date.now();
        const existing = pinCredentials.get(managerId);
        const rotated = Boolean(existing);
        pinCredentials.set(managerId, {
          managerId,
          pinHash: input.pinHash.toLowerCase(),
          pinSalt: input.pinSalt.toLowerCase(),
          hashAlgorithm: input.hashAlgorithm,
          failedAttempts: 0,
          lockedUntilMs: null,
          attemptWindowStartedMs: nowMs,
          attemptWindowCount: 0,
          createdAt: existing?.createdAt ?? ts,
          updatedAt: ts,
        });
        const firstActiveMembership = Array.from(memberships.values()).find(
          (m) => m.managerId === managerId && m.status === 'active'
        );
        if (firstActiveMembership) {
          auditLogs.push({
            id: crypto.randomUUID(),
            businessId: firstActiveMembership.businessId,
            storeId: null,
            branchId: null,
            actorType: 'manager',
            actorId: managerId,
            action: rotated ? 'manager.pin.updated' : 'manager.pin.configured',
            entityType: 'manager',
            entityId: managerId,
            metadata: { hashAlgorithm: input.hashAlgorithm },
            createdAt: ts,
          });
        }
        return { configured: true, rotated };
      });
    },

    async beginManagerPinVerification(managerId, options): Promise<ManagerPinCredentialSnapshot> {
      return withAdvisoryXactLock(`pin::${managerId}`, async () => {
        const cred = pinCredentials.get(managerId);
        if (!cred) {
          throw new ApiError(409, 'PIN_NOT_CONFIGURED', 'Manager override PIN has not been set yet.');
        }
        const nowMs = Date.now();
        if (cred.lockedUntilMs !== null && cred.lockedUntilMs > nowMs) {
          const retryAfterSeconds = Math.max(1, Math.ceil((cred.lockedUntilMs - nowMs) / 1000));
          throw new ApiError(
            429,
            'PIN_LOCKED_OUT',
            'Too many incorrect manager PIN attempts. Try again later.',
            { headers: { 'Retry-After': String(retryAfterSeconds) } }
          );
        }
        const windowExpiresMs = cred.attemptWindowStartedMs + options.rateLimitWindowSeconds * 1000;
        if (windowExpiresMs <= nowMs) {
          cred.attemptWindowStartedMs = nowMs;
          cred.attemptWindowCount = 1;
        } else if (cred.attemptWindowCount >= options.rateLimitMax) {
          const retryAfterSeconds = Math.max(1, Math.ceil((windowExpiresMs - nowMs) / 1000));
          throw new ApiError(
            429,
            'PIN_RATE_LIMITED',
            'Too many manager PIN attempts. Wait before trying again.',
            { headers: { 'Retry-After': String(retryAfterSeconds) } }
          );
        } else {
          cred.attemptWindowCount += 1;
        }
        cred.updatedAt = nowIso();
        return {
          pinHash: cred.pinHash,
          pinSalt: cred.pinSalt,
          hashAlgorithm: cred.hashAlgorithm,
          failedAttempts: cred.failedAttempts,
        };
      });
    },

    async completeManagerPinVerification(managerId, input): Promise<ManagerPinCompletionResult> {
      return withAdvisoryXactLock(`pin::${managerId}`, async () => {
        const cred = pinCredentials.get(managerId);
        if (!cred) {
          throw new ApiError(409, 'PIN_NOT_CONFIGURED', 'Manager override PIN has not been set yet.');
        }
        const nowMs = Date.now();
        const ts = nowIso();
        let lockedUntilIso: string | null = null;
        let retryAfterSeconds = 0;
        let remainingAttempts = input.maxFailedAttempts;
        if (input.succeeded) {
          cred.failedAttempts = 0;
          cred.lockedUntilMs = null;
        } else {
          cred.failedAttempts += 1;
          if (cred.failedAttempts >= input.maxFailedAttempts) {
            cred.lockedUntilMs = nowMs + input.lockoutSeconds * 1000;
            lockedUntilIso = new Date(cred.lockedUntilMs).toISOString();
            retryAfterSeconds = input.lockoutSeconds;
            remainingAttempts = 0;
          } else {
            cred.lockedUntilMs = null;
            remainingAttempts = Math.max(0, input.maxFailedAttempts - cred.failedAttempts);
          }
        }
        cred.updatedAt = ts;
        const firstActiveMembership = Array.from(memberships.values()).find(
          (m) => m.managerId === managerId && m.status === 'active'
        );
        if (firstActiveMembership) {
          auditLogs.push({
            id: crypto.randomUUID(),
            businessId: firstActiveMembership.businessId,
            storeId: null,
            branchId: null,
            actorType: 'manager',
            actorId: managerId,
            action: input.succeeded
              ? 'manager.pin.verified'
              : lockedUntilIso
              ? 'manager.pin.locked'
              : 'manager.pin.failed',
            entityType: 'manager',
            entityId: managerId,
            metadata: {
              failedAttempts: cred.failedAttempts,
              locked: Boolean(lockedUntilIso),
            },
            createdAt: ts,
          });
        }
        return {
          verified: input.succeeded,
          failedAttempts: cred.failedAttempts,
          lockedUntil: lockedUntilIso,
          remainingAttempts,
          retryAfterSeconds,
        };
      });
    },
  };

  return {
    repo,
    managers,
    businesses,
    memberships,
    stores,
    branches,
    auditLogs,
    idempotencyRecords,
    pinCredentials,
  };
}

function makeFakeJwt(sub: string, email: string): string {
  const encode = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({
      aud: 'authenticated',
      role: 'authenticated',
      sub,
      email,
      iat: now,
      exp: now + 3600,
    }),
    'fake-browser-test-signature',
  ].join('.');
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Unable to allocate port')));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHttpReady(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // Server still starting.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ephemeral Vite server at ${url}`);
}

const VALID_BIZ_UUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VALID_STORE_UUID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test.describe('Stage 4 – Slice 1: Section 1 – Live Express HTTP boundary checks', () => {
  const endpoints = [
    { path: '/api/manager/workspace', allowedMethod: 'GET', disallowedMethod: 'DELETE' },
    { path: '/api/manager/profile', allowedMethod: 'PATCH', disallowedMethod: 'DELETE' },
    { path: '/api/manager/onboarding', allowedMethod: 'POST', disallowedMethod: 'GET' },
    { path: '/api/manager/businesses', allowedMethod: 'POST', disallowedMethod: 'DELETE' },
    {
      path: `/api/manager/businesses/${VALID_BIZ_UUID}/stores`,
      allowedMethod: 'POST',
      disallowedMethod: 'DELETE',
    },
    {
      path: `/api/manager/businesses/${VALID_BIZ_UUID}/stores/${VALID_STORE_UUID}/branches`,
      allowedMethod: 'POST',
      disallowedMethod: 'DELETE',
    },
  ] as const;

  test('1A. Enforces 401 auth gate, 403 untrusted CORS, 405 method gating, and OPTIONS Idempotency-Key', async ({
    request,
  }) => {
    for (const ep of endpoints) {
      // Missing Authorization header -> 401
      const noAuth = await request.fetch(ep.path, { method: ep.allowedMethod });
      expect(noAuth.status(), `${ep.allowedMethod} ${ep.path} without auth`).toBe(401);
      expect(noAuth.headers()['x-content-type-options']).toBe('nosniff');
      expect(noAuth.headers()['x-frame-options']).toBe('DENY');

      // Malformed Authorization header -> 401
      const badAuth = await request.fetch(ep.path, {
        method: ep.allowedMethod,
        headers: { Authorization: 'Basic dXNlcjpwYXNz' },
      });
      expect(badAuth.status(), `${ep.allowedMethod} ${ep.path} malformed auth`).toBe(401);

      // Token in query string -> 401
      const queryAuth = await request.fetch(`${ep.path}?access_token=should-never-work`, {
        method: ep.allowedMethod,
      });
      expect(queryAuth.status(), `${ep.allowedMethod} ${ep.path} query token`).toBe(401);

      // Untrusted CORS origin -> 403 with no allow header
      const badOrigin = await request.fetch(ep.path, {
        method: ep.allowedMethod,
        headers: { Origin: 'https://evil-tenant.example.com' },
      });
      expect(badOrigin.status(), `${ep.path} untrusted origin`).toBe(403);
      expect(badOrigin.headers()['access-control-allow-origin']).toBeUndefined();

      // Disallowed HTTP method -> 405
      const badMethod = await request.fetch(ep.path, { method: ep.disallowedMethod });
      expect(badMethod.status(), `${ep.disallowedMethod} ${ep.path}`).toBe(405);

      // Same-origin OPTIONS preflight -> 204 allowing Idempotency-Key
      const preflight = await request.fetch(ep.path, {
        method: 'OPTIONS',
        headers: { Origin: 'http://127.0.0.1:3000' },
      });
      expect(preflight.status(), `OPTIONS ${ep.path}`).toBe(204);
      expect(preflight.headers()['access-control-allow-headers']).toContain(
        'Idempotency-Key'
      );
    }
  });

  test('1B. Rejects malformed JSON (400), invalid route UUIDs (400), and fails closed (503) when unconfigured', async ({
    request,
  }) => {
    const badJson = await request.post('/api/manager/onboarding', {
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer synthetic.jwt.token',
      },
      data: '{broken json',
    });
    expect(badJson.status()).toBe(400);
    const badJsonBody = (await badJson.json()) as { code?: string };
    expect(badJsonBody.code).toBe('INVALID_JSON');

    // When runtime server Supabase auth env vars are unset, Bearer check fails closed with 503.
    const unconfigured = await request.get('/api/manager/workspace', {
      headers: { Authorization: 'Bearer synthetic.jwt.token' },
    });
    expect([401, 503]).toContain(unconfigured.status());

    // Route UUID helper rejects malformed IDs synchronously.
    expect(() =>
      readRouteUuidParam({ params: { businessId: 'not-a-uuid' } }, 'businessId')
    ).toThrow(/uuid|format|36/i);
    expect(() =>
      readRouteUuidParam({ query: { storeId: ['a', 'b'] } }, 'storeId')
    ).toThrow(/single uuid/i);
    expect(
      readRouteUuidParam({ params: { businessId: VALID_BIZ_UUID } }, 'businessId')
    ).toBe(VALID_BIZ_UUID);
  });

  test('1C. Enforces required Idempotency-Key across all creation routes, maps Slice 1 RPC errors, and verifies Slice 1 SQL migration invariants', () => {
    // Direct validation of Idempotency-Key enforcement helper
    expect(() => requireIdempotencyKey({ headers: {} })).toThrow(
      /Idempotency-Key header is required/i
    );
    expect(() =>
      requireIdempotencyKey({ headers: { 'idempotency-key': '   ' } })
    ).toThrow(/Idempotency-Key header is required/i);
    expect(() =>
      requireIdempotencyKey({ headers: { 'idempotency-key': 'short' } })
    ).toThrow(/16 to 128/i);
    expect(() =>
      validateIdempotencyKeyString('invalid spaces key 123456')
    ).toThrow(/16 to 128/i);
    expect(
      requireIdempotencyKey({
        headers: { 'Idempotency-Key': 's1_valid-key-00000000001' },
      })
    ).toBe('s1_valid-key-00000000001');

    // Confirm every Slice 1 POST creation handler calls requireIdempotencyKey(req)
    for (const relRoute of [
      'api/manager/onboarding.ts',
      'api/manager/businesses.ts',
      'api/manager/businesses/[businessId]/stores.ts',
      'api/manager/businesses/[businessId]/stores/[storeId]/branches.ts',
    ]) {
      const routeSource = fs.readFileSync(path.resolve(process.cwd(), relRoute), 'utf8');
      expect(routeSource, `${relRoute} must enforce requireIdempotencyKey`).toContain(
        'requireIdempotencyKey(req)'
      );
      expect(routeSource).not.toContain('extractIdempotencyKey');
    }

    // RPC error mapping checks
    expect(() =>
      mapDatabaseError({
        code: '23505',
        message: 'SLICE1_IDEMPOTENCY_KEY_REUSED: conflict',
      })
    ).toThrow(/different request payload/i);
    expect(() =>
      mapDatabaseError({
        code: '23514',
        message: 'SLICE1_PROFILE_REQUIRED: missing profile',
      })
    ).toThrow(/Complete manager onboarding/i);
    expect(() =>
      mapDatabaseError({
        code: '42501',
        message: 'SLICE1_FORBIDDEN: denied',
      })
    ).toThrow(/permission/i);
    expect(() =>
      mapDatabaseError({
        code: '23514',
        message: 'SLICE1_RESOURCE_ARCHIVED: archived',
      })
    ).toThrow(/archived/i);
    expect(() => mapDatabaseError({ code: '42883' })).toThrow(/migrations/i);
    expect(() => mapDatabaseError({ code: 'PGRST202' })).toThrow(/migrations/i);

    // Static verification of Slice 1 atomic SQL migration and verification script
    const migrationSql = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'supabase/migrations/202612120001_slice1_atomic_idempotency_rpcs.sql'
      ),
      'utf8'
    );
    const verifySql = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'supabase/verification/slice1_idempotency_verification.sql'
      ),
      'utf8'
    );

    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS private.manager_idempotency_records');
    expect(migrationSql).toContain('ALTER TABLE private.manager_idempotency_records ENABLE ROW LEVEL SECURITY;');
    expect(migrationSql).toContain('ALTER TABLE private.manager_idempotency_records FORCE ROW LEVEL SECURITY;');
    expect(migrationSql).toContain('REVOKE ALL ON TABLE private.manager_idempotency_records\n  FROM PUBLIC, anon, authenticated, service_role;');
    expect(migrationSql).toContain('pg_catalog.pg_advisory_xact_lock');
    expect(migrationSql).toContain('u.email_confirmed_at IS NOT NULL');

    for (const rpcName of [
      'public.slice1_create_business_atomic',
      'public.slice1_create_store_atomic',
      'public.slice1_create_branch_atomic',
    ]) {
      expect(migrationSql).toContain(`CREATE OR REPLACE FUNCTION ${rpcName}`);
      expect(migrationSql).toContain(`ALTER FUNCTION ${rpcName}`);
      expect(migrationSql).toContain(`OWNER TO postgres;`);
      expect(migrationSql).toContain(`GRANT EXECUTE ON FUNCTION ${rpcName}`);
    }
    expect(migrationSql).toContain("SET search_path = ''");
    expect(migrationSql).not.toMatch(/GRANT\s+EXECUTE[^;]*TO\s+(PUBLIC|anon|authenticated)/i);

    expect(verifySql).toMatch(/^\s*BEGIN;/m);
    expect(verifySql).toMatch(/^\s*ROLLBACK;/m);
    expect(verifySql).toContain('aclexplode');
    expect(verifySql).toContain('SLICE1_IDEMPOTENCY_KEY_REUSED');
  });
});

test.describe('Stage 4 – Slice 1: Section 2 – Server managerService contract & isolation tests (in-memory repo)', () => {
  const validOnboardingBody = {
    profile: { displayName: 'Alice Nakato', phone: '+256700100100' },
    business: { name: 'Nakato Retail Group' },
    store: { storeName: 'Kampala Central', currency: 'ugx', inactivityLockMinutes: 5 },
    branch: { name: 'Main Branch', location: 'Plot 14 Kampala Rd', phone: '+256700100101' },
    extraBranches: [{ name: 'Acacia Branch', location: 'Plot 2 Acacia Ave' }],
  };

  test('2A. Onboarding, Google/email authProvider derivation, profile immutability, and zero credential leakage', async () => {
    const state = createInMemoryFoundationRepo();
    const service = createManagerService(state.repo, createIdempotencyRuntimeCache());

    const before = await service.getWorkspace(MANAGER_A);
    expect(before.authoritative).toBe(true);
    expect(before.onboardingComplete).toBe(false);
    expect(before.businesses).toHaveLength(0);

    // Creating a business prior to onboarding returns 409 PROFILE_REQUIRED.
    await expect(
      service.createBusiness(MANAGER_A, { name: 'Too Early Ltd' }, 'biz-early-00000001')
    ).rejects.toMatchObject({ status: 409, code: 'PROFILE_REQUIRED' });

    const onboardedA = await service.completeOnboarding(
      MANAGER_A,
      validOnboardingBody,
      'onboard-alice-000001'
    );
    expect(onboardedA.replayed).toBe(false);
    expect(onboardedA.recovered).toBe(false);
    expect(onboardedA.profile.id).toBe(MANAGER_A.id);
    expect(onboardedA.profile.email).toBe(MANAGER_A.email);
    expect(onboardedA.profile.authProvider).toBe('email');
    expect(onboardedA.store.currency).toBe('UGX');
    expect(onboardedA.branches).toHaveLength(2);
    expect(onboardedA.branches.filter((b) => b.isPrimary)).toHaveLength(1);
    expect(onboardedA.workspace.onboardingComplete).toBe(true);
    assertNoSensitiveKeysDeep(onboardedA);

    // Google identity derives authProvider = 'google' strictly from verified JWT.
    const profileB = await service.saveProfile(MANAGER_B, {
      displayName: 'Bob Okello',
      phone: '',
    });
    expect(profileB.authProvider).toBe('google');
    expect(profileB.email).toBe(MANAGER_B.email);
    expect(profileB.phone).toBeNull();

    // Updating Alice's profile keeps id, email, and authProvider immutable.
    const updatedA = await service.saveProfile(MANAGER_A, {
      displayName: 'Alice N. Kato',
      phone: '',
    });
    expect(updatedA.displayName).toBe('Alice N. Kato');
    expect(updatedA.phone).toBeNull();
    expect(updatedA.id).toBe(MANAGER_A.id);
    expect(updatedA.email).toBe(MANAGER_A.email);
    expect(updatedA.authProvider).toBe('email');
  });

  test('2B. Rejects client-supplied privilege, identity, secret, PIN, unknown fields, and missing/malformed Idempotency-Key', async () => {
    const state = createInMemoryFoundationRepo();
    const service = createManagerService(state.repo, createIdempotencyRuntimeCache());

    const forbiddenPayloads: Array<Record<string, unknown>> = [
      { ...validOnboardingBody, id: MANAGER_B.id },
      { ...validOnboardingBody, managerId: MANAGER_B.id },
      { ...validOnboardingBody, userId: MANAGER_B.id },
      { ...validOnboardingBody, uid: MANAGER_B.id },
      { ...validOnboardingBody, ownerId: MANAGER_B.id },
      { ...validOnboardingBody, ownerManagerId: MANAGER_B.id },
      { ...validOnboardingBody, role: 'owner' },
      { ...validOnboardingBody, status: 'active' },
      { ...validOnboardingBody, membershipStatus: 'active' },
      { ...validOnboardingBody, email: 'spoof@example.com' },
      { ...validOnboardingBody, emailVerified: true },
      { ...validOnboardingBody, emailConfirmedAt: '2026-01-01T00:00:00Z' },
      { ...validOnboardingBody, authProvider: 'google' },
      { ...validOnboardingBody, pin: '1234' },
      { ...validOnboardingBody, workerPin: '5678' },
      { ...validOnboardingBody, password: 'secret-password' },
      { ...validOnboardingBody, unexpectedExtra: true },
      {
        ...validOnboardingBody,
        profile: { displayName: 'Alice', email: 'spoof@example.com' },
      },
      {
        ...validOnboardingBody,
        business: { name: 'Biz', ownerManagerId: MANAGER_B.id },
      },
    ];

    for (const [idx, payload] of forbiddenPayloads.entries()) {
      await expect(
        service.completeOnboarding(
          MANAGER_A,
          payload,
          `onboard-forbidden-${String(idx).padStart(4, '0')}`
        )
      ).rejects.toMatchObject({ status: 400 });
    }

    // Missing or malformed Idempotency-Key is strictly rejected on ALL 4 creation operations.
    for (const badKey of ['', '   ', 'short-key', 'bad key with spaces!']) {
      const expectedCode =
        badKey.trim().length === 0 ? 'MISSING_IDEMPOTENCY_KEY' : 'INVALID_IDEMPOTENCY_KEY';
      await expect(
        service.completeOnboarding(MANAGER_A, validOnboardingBody, badKey)
      ).rejects.toMatchObject({ status: 400, code: expectedCode });
      await expect(
        service.createBusiness(MANAGER_A, { name: 'Blocked Biz' }, badKey)
      ).rejects.toMatchObject({ status: 400, code: expectedCode });
      await expect(
        service.createStore(
          MANAGER_A,
          VALID_BIZ_UUID,
          { storeName: 'Blocked Store', currency: 'UGX' },
          badKey
        )
      ).rejects.toMatchObject({ status: 400, code: expectedCode });
      await expect(
        service.createBranch(
          MANAGER_A,
          VALID_BIZ_UUID,
          VALID_STORE_UUID,
          { name: 'Blocked Branch', location: 'Blocked', isPrimary: false },
          badKey
        )
      ).rejects.toMatchObject({ status: 400, code: expectedCode });
    }

    expect(state.managers.size).toBe(0);
    expect(state.businesses.size).toBe(0);
    expect(state.stores.size).toBe(0);
    expect(state.branches.size).toBe(0);
  });

  test('2C. Deduplicates concurrent onboarding submits, replays across cold cache, and blocks payload mutation with reused key', async () => {
    const state = createInMemoryFoundationRepo({ createBusinessDelayMs: 40 });
    const cache = createIdempotencyRuntimeCache();
    const service = createManagerService(state.repo, cache);
    const key = 'onboard-concurrent-0001';

    const [first, second] = await Promise.all([
      service.completeOnboarding(MANAGER_A, validOnboardingBody, key),
      service.completeOnboarding(MANAGER_A, validOnboardingBody, key),
    ]);
    expect(first.business.id).toBe(second.business.id);
    expect(first.store.id).toBe(second.store.id);
    expect([first.replayed, second.replayed].sort()).toEqual([false, true]);
    expect(state.businesses.size).toBe(1);
    expect(state.stores.size).toBe(1);
    expect(state.branches.size).toBe(2);

    // Warm cache rejects altered payload with same key (409 IDEMPOTENCY_KEY_REUSED).
    await expect(
      service.completeOnboarding(
        MANAGER_A,
        { ...validOnboardingBody, business: { name: 'Different Name' } },
        key
      )
    ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });

    // Simulate cold start with a brand-new runtime cache -> durable audit_logs replay.
    const coldService = createManagerService(state.repo, createIdempotencyRuntimeCache());
    const replayed = await coldService.completeOnboarding(
      MANAGER_A,
      validOnboardingBody,
      key
    );
    expect(replayed.replayed).toBe(true);
    expect(replayed.business.id).toBe(first.business.id);
    expect(replayed.store.id).toBe(first.store.id);
    expect(state.businesses.size).toBe(1);

    // Cold cache also rejects altered payload for the same key.
    await expect(
      coldService.completeOnboarding(
        MANAGER_A,
        { ...validOnboardingBody, business: { name: 'Tampered Cold Name' } },
        key
      )
    ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  test('2D. Recovers cleanly from partial failures after business creation and after store creation without orphans', async () => {
    // Failure mid-flight at store creation
    const storeFailState = createInMemoryFoundationRepo({ failNextCreateStore: true });
    const service1 = createManagerService(
      storeFailState.repo,
      createIdempotencyRuntimeCache()
    );
    const key1 = 'onboard-recover-store-01';

    let caught1: unknown;
    try {
      await service1.completeOnboarding(MANAGER_A, validOnboardingBody, key1);
    } catch (err) {
      caught1 = err;
    }
    expect(caught1).toBeInstanceOf(RecoverableOnboardingError);
    expect((caught1 as RecoverableOnboardingError).recovery).toEqual({
      stepFailed: 'store',
      completedSteps: ['profile', 'business'],
      retryable: true,
    });
    expect(storeFailState.businesses.size).toBe(1);
    expect(storeFailState.stores.size).toBe(0);

    const resumed1 = await service1.completeOnboarding(
      MANAGER_A,
      validOnboardingBody,
      key1
    );
    expect(resumed1.recovered).toBe(true);
    expect(storeFailState.businesses.size).toBe(1);
    expect(storeFailState.stores.size).toBe(1);
    expect(storeFailState.branches.size).toBe(2);

    // Failure mid-flight at branch creation
    const branchFailState = createInMemoryFoundationRepo({ failNextCreateBranch: true });
    const service2 = createManagerService(
      branchFailState.repo,
      createIdempotencyRuntimeCache()
    );
    const key2 = 'onboard-recover-branch-1';

    let caught2: unknown;
    try {
      await service2.completeOnboarding(MANAGER_A, validOnboardingBody, key2);
    } catch (err) {
      caught2 = err;
    }
    expect(caught2).toBeInstanceOf(RecoverableOnboardingError);
    expect((caught2 as RecoverableOnboardingError).recovery).toEqual({
      stepFailed: 'branch',
      completedSteps: ['profile', 'business', 'store'],
      retryable: true,
    });
    expect(branchFailState.businesses.size).toBe(1);
    expect(branchFailState.stores.size).toBe(1);
    expect(branchFailState.branches.size).toBe(0);

    const resumed2 = await service2.completeOnboarding(
      MANAGER_A,
      validOnboardingBody,
      key2
    );
    expect(resumed2.recovered).toBe(true);
    expect(branchFailState.businesses.size).toBe(1);
    expect(branchFailState.stores.size).toBe(1);
    expect(branchFailState.branches.size).toBe(2);
  });

  test('2E. Multi-business, multi-store, branch creation, cross-tenant isolation, role enforcement, revocation, and archived lifecycle', async () => {
    const state = createInMemoryFoundationRepo();
    const service = createManagerService(state.repo, createIdempotencyRuntimeCache());

    const onboardA = await service.completeOnboarding(
      MANAGER_A,
      validOnboardingBody,
      'onboard-a-tenant-0001'
    );
    await service.saveProfile(MANAGER_B, { displayName: 'Bob Okello' });
    const bizB = await service.createBusiness(
      MANAGER_B,
      { name: 'Okello Pharmacy' },
      'biz-b-tenant-00000001'
    );

    // Manager A creates a 2nd business, 2nd store (with primary branch), and branch.
    const bizA2 = await service.createBusiness(
      MANAGER_A,
      { name: 'Nakato Wholesale' },
      'biz-a2-create-0000001'
    );
    expect(bizA2.replayed).toBe(false);
    const bizA2Replay = await service.createBusiness(
      MANAGER_A,
      { name: 'Nakato Wholesale' },
      'biz-a2-create-0000001'
    );
    expect(bizA2Replay.replayed).toBe(true);
    expect(bizA2Replay.business.id).toBe(bizA2.business.id);

    const storeA2 = await service.createStore(
      MANAGER_A,
      bizA2.business.id,
      {
        storeName: 'Entebbe Depot',
        currency: 'USD',
        inactivityLockMinutes: 10,
        primaryBranch: { name: 'Depot Gate 1', location: 'Entebbe Hwy' },
      },
      'store-a2-create-00001'
    );
    expect(storeA2.replayed).toBe(false);
    const storeA2Branches = await service.listBranches(
      MANAGER_A,
      bizA2.business.id,
      storeA2.store.id
    );
    expect(storeA2Branches).toHaveLength(1);
    expect(storeA2Branches[0].isPrimary).toBe(true);

    // Duplicate active primary branch rejected with 409 CONFLICT.
    await expect(
      service.createBranch(
        MANAGER_A,
        bizA2.business.id,
        storeA2.store.id,
        { name: 'Second Primary', location: 'Somewhere', isPrimary: true },
        'branch-dup-primary-01'
      )
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });

    // Non-primary branch succeeds and replays safely.
    const branchA2 = await service.createBranch(
      MANAGER_A,
      bizA2.business.id,
      storeA2.store.id,
      { name: 'Depot Gate 2', location: 'Entebbe Hwy', isPrimary: false },
      'branch-a2-create-0001'
    );
    expect(branchA2.branch.isPrimary).toBe(false);

    // Cross-tenant isolation: Manager B cannot read or mutate Manager A's records.
    await expect(
      service.listStores(MANAGER_B, onboardA.business.id)
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.createStore(
        MANAGER_B,
        onboardA.business.id,
        { storeName: 'Intruder Store', currency: 'UGX' },
        'cross-tenant-store-001'
      )
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.listBranches(MANAGER_B, onboardA.business.id, onboardA.store.id)
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.createBranch(
        MANAGER_B,
        onboardA.business.id,
        onboardA.store.id,
        { name: 'Intruder Branch', location: 'Nowhere', isPrimary: false },
        'cross-tenant-branch-01'
      )
    ).rejects.toMatchObject({ status: 403 });

    // Cross-business (businessId, storeId) mismatch even for the same owner -> 403.
    await expect(
      service.listBranches(MANAGER_A, bizA2.business.id, onboardA.store.id)
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.createBranch(
        MANAGER_A,
        bizA2.business.id,
        onboardA.store.id,
        { name: 'Cross Link', location: 'Nope', isPrimary: false },
        'cross-biz-branch-0001'
      )
    ).rejects.toMatchObject({ status: 403 });

    // Non-owner active 'manager' membership: read-only access, writes rejected with 403.
    state.memberships.set(`${bizB.business.id}::${MANAGER_A.id}`, {
      id: crypto.randomUUID(),
      businessId: bizB.business.id,
      managerId: MANAGER_A.id,
      role: 'manager',
      status: 'active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    expect(await service.listStores(MANAGER_A, bizB.business.id)).toEqual([]);
    await expect(
      service.createStore(
        MANAGER_A,
        bizB.business.id,
        { storeName: 'Unauthorized Store', currency: 'UGX' },
        'non-owner-store-00001'
      )
    ).rejects.toMatchObject({ status: 403 });

    // Revoked membership denied for reads and excluded from workspace.
    const existingMember = state.memberships.get(`${bizB.business.id}::${MANAGER_A.id}`)!;
    state.memberships.set(`${bizB.business.id}::${MANAGER_A.id}`, {
      ...existingMember,
      status: 'revoked',
    });
    await expect(
      service.listStores(MANAGER_A, bizB.business.id)
    ).rejects.toMatchObject({ status: 403 });

    // Archived store rejects new branches (409 RESOURCE_ARCHIVED).
    state.stores.set(storeA2.store.id, { ...storeA2.store, status: 'archived' });
    await expect(
      service.createBranch(
        MANAGER_A,
        bizA2.business.id,
        storeA2.store.id,
        { name: 'Archived Store Branch', location: 'Blocked', isPrimary: false },
        'archived-store-branch1'
      )
    ).rejects.toMatchObject({ status: 409, code: 'RESOURCE_ARCHIVED' });

    // Archived business rejects new stores (409 RESOURCE_ARCHIVED).
    state.businesses.set(bizA2.business.id, { ...bizA2.business, status: 'archived' });
    await expect(
      service.createStore(
        MANAGER_A,
        bizA2.business.id,
        { storeName: 'Archived Biz Store', currency: 'UGX' },
        'archived-biz-store-01'
      )
    ).rejects.toMatchObject({ status: 409, code: 'RESOURCE_ARCHIVED' });

    const finalWorkspace = await service.getWorkspace(MANAGER_A);
    assertNoSensitiveKeysDeep(finalWorkspace);
    expect(finalWorkspace.businesses.map((b) => b.id).sort()).toEqual(
      [onboardA.business.id, bizA2.business.id].sort()
    );
  });

  test('2F. Critical failure injection: entity write failing before replay/audit marker rolls back cleanly and retry produces zero duplicates', async () => {
    const hooks: FailureHook = {};
    const state = createInMemoryFoundationRepo(hooks);
    const service = createManagerService(state.repo, createIdempotencyRuntimeCache());

    const baseOnboarding = await service.completeOnboarding(
      MANAGER_A,
      validOnboardingBody,
      'onboard-base-failinj-1'
    );
    const initialBizCount = state.businesses.size; // 1
    const initialStoreCount = state.stores.size; // 1
    const initialBranchCount = state.branches.size; // 2
    const initialAuditCount = state.auditLogs.length;
    const initialLedgerCount = state.idempotencyRecords.size;

    // 1. Business creation fails right before audit/idempotency marker -> full rollback, 0 orphans.
    hooks.failBusinessBeforeReplayMarker = true;
    const bizKey = 'fail-inj-biz-00000001';
    await expect(
      service.createBusiness(MANAGER_A, { name: 'Atomic Failover Group' }, bizKey)
    ).rejects.toMatchObject({ status: 503, code: 'DATABASE_ERROR' });
    expect(state.businesses.size).toBe(initialBizCount);
    expect(state.auditLogs.length).toBe(initialAuditCount);
    expect(state.idempotencyRecords.size).toBe(initialLedgerCount);

    // Retry from a cold-start service instance with same Idempotency-Key -> creates 1 business.
    const coldService1 = createManagerService(state.repo, createIdempotencyRuntimeCache());
    const createdBiz = await coldService1.createBusiness(
      MANAGER_A,
      { name: 'Atomic Failover Group' },
      bizKey
    );
    expect(createdBiz.replayed).toBe(false);
    expect(state.businesses.size).toBe(initialBizCount + 1);
    expect(state.idempotencyRecords.size).toBe(initialLedgerCount + 1);

    // Cold-start replay returns exact original business with 0 duplicates.
    const coldService2 = createManagerService(state.repo, createIdempotencyRuntimeCache());
    const replayedBiz = await coldService2.createBusiness(
      MANAGER_A,
      { name: 'Atomic Failover Group' },
      bizKey
    );
    expect(replayedBiz.replayed).toBe(true);
    expect(replayedBiz.business.id).toBe(createdBiz.business.id);
    expect(state.businesses.size).toBe(initialBizCount + 1);

    // Changed payload with same cold-start key -> 409 IDEMPOTENCY_KEY_REUSED.
    await expect(
      coldService2.createBusiness(MANAGER_A, { name: 'Mutated Name' }, bizKey)
    ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });

    // 2. Store (+ primaryBranch) creation fails before replay marker -> both store & primary branch roll back.
    hooks.failStoreBeforeReplayMarker = true;
    const storeKey = 'fail-inj-store-000001';
    const storePayload = {
      storeName: 'Gulu Central Store',
      currency: 'UGX',
      inactivityLockMinutes: 5,
      primaryBranch: { name: 'Gulu Main', location: 'Plot 8 Market St' },
    };
    await expect(
      service.createStore(MANAGER_A, createdBiz.business.id, storePayload, storeKey)
    ).rejects.toMatchObject({ status: 503, code: 'DATABASE_ERROR' });
    expect(state.stores.size).toBe(initialStoreCount);
    expect(state.branches.size).toBe(initialBranchCount);

    const coldStoreRetry = await createManagerService(
      state.repo,
      createIdempotencyRuntimeCache()
    ).createStore(MANAGER_A, createdBiz.business.id, storePayload, storeKey);
    expect(coldStoreRetry.replayed).toBe(false);
    expect(state.stores.size).toBe(initialStoreCount + 1);
    expect(state.branches.size).toBe(initialBranchCount + 1);

    const coldStoreReplay = await createManagerService(
      state.repo,
      createIdempotencyRuntimeCache()
    ).createStore(MANAGER_A, createdBiz.business.id, storePayload, storeKey);
    expect(coldStoreReplay.replayed).toBe(true);
    expect(coldStoreReplay.store.id).toBe(coldStoreRetry.store.id);
    expect(state.stores.size).toBe(initialStoreCount + 1);
    expect(state.branches.size).toBe(initialBranchCount + 1);

    await expect(
      createManagerService(state.repo, createIdempotencyRuntimeCache()).createStore(
        MANAGER_A,
        createdBiz.business.id,
        { ...storePayload, storeName: 'Altered Store Name' },
        storeKey
      )
    ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });

    // 3. Branch creation fails before replay marker -> full rollback, retry creates 1 branch.
    hooks.failBranchBeforeReplayMarker = true;
    const branchKey = 'fail-inj-branch-00001';
    const branchPayload = {
      name: 'Gulu Annex',
      location: 'Plot 12 Station Rd',
      isPrimary: false,
    };
    await expect(
      service.createBranch(
        MANAGER_A,
        baseOnboarding.business.id,
        baseOnboarding.store.id,
        branchPayload,
        branchKey
      )
    ).rejects.toMatchObject({ status: 503, code: 'DATABASE_ERROR' });
    expect(state.branches.size).toBe(initialBranchCount + 1);

    const coldBranchRetry = await createManagerService(
      state.repo,
      createIdempotencyRuntimeCache()
    ).createBranch(
      MANAGER_A,
      baseOnboarding.business.id,
      baseOnboarding.store.id,
      branchPayload,
      branchKey
    );
    expect(coldBranchRetry.replayed).toBe(false);
    expect(state.branches.size).toBe(initialBranchCount + 2);

    const coldBranchReplay = await createManagerService(
      state.repo,
      createIdempotencyRuntimeCache()
    ).createBranch(
      MANAGER_A,
      baseOnboarding.business.id,
      baseOnboarding.store.id,
      branchPayload,
      branchKey
    );
    expect(coldBranchReplay.replayed).toBe(true);
    expect(coldBranchReplay.branch.id).toBe(coldBranchRetry.branch.id);
    expect(state.branches.size).toBe(initialBranchCount + 2);

    await expect(
      createManagerService(state.repo, createIdempotencyRuntimeCache()).createBranch(
        MANAGER_A,
        baseOnboarding.business.id,
        baseOnboarding.store.id,
        { ...branchPayload, name: 'Altered Branch Name' },
        branchKey
      )
    ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  test('2G. Concurrent identical requests across independent server instances serialize durably with zero duplicates', async () => {
    const hooks: FailureHook = {
      createBusinessDelayMs: 35,
      createStoreDelayMs: 35,
      createBranchDelayMs: 35,
    };
    const state = createInMemoryFoundationRepo(hooks);
    const instance1 = createManagerService(state.repo, createIdempotencyRuntimeCache());
    const instance2 = createManagerService(state.repo, createIdempotencyRuntimeCache());

    const seed = await instance1.completeOnboarding(
      MANAGER_A,
      validOnboardingBody,
      'onboard-concur-seed-01'
    );

    // Concurrent identical createBusiness across 2 separate instances
    const [b1, b2] = await Promise.all([
      instance1.createBusiness(MANAGER_A, { name: 'Concurrent Biz' }, 'multi-inst-biz-0001'),
      instance2.createBusiness(MANAGER_A, { name: 'Concurrent Biz' }, 'multi-inst-biz-0001'),
    ]);
    expect(b1.business.id).toBe(b2.business.id);
    expect([b1.replayed, b2.replayed].sort()).toEqual([false, true]);
    expect(state.businesses.size).toBe(2);

    // Concurrent identical createStore (with primaryBranch) across 2 separate instances
    const storePayload = {
      storeName: 'Concurrent Store',
      currency: 'UGX',
      inactivityLockMinutes: 5,
      primaryBranch: { name: 'Concurrent Primary', location: 'Plot 99 Ave' },
    };
    const [s1, s2] = await Promise.all([
      instance1.createStore(MANAGER_A, b1.business.id, storePayload, 'multi-inst-store-001'),
      instance2.createStore(MANAGER_A, b1.business.id, storePayload, 'multi-inst-store-001'),
    ]);
    expect(s1.store.id).toBe(s2.store.id);
    expect([s1.replayed, s2.replayed].sort()).toEqual([false, true]);
    expect(state.stores.size).toBe(2);
    expect(state.branches.size).toBe(3);

    // Concurrent identical createBranch across 2 separate instances
    const branchPayload = {
      name: 'Concurrent Annex',
      location: 'Annex Wing',
      isPrimary: false,
    };
    const [br1, br2] = await Promise.all([
      instance1.createBranch(
        MANAGER_A,
        seed.business.id,
        seed.store.id,
        branchPayload,
        'multi-inst-branch-01'
      ),
      instance2.createBranch(
        MANAGER_A,
        seed.business.id,
        seed.store.id,
        branchPayload,
        'multi-inst-branch-01'
      ),
    ]);
    expect(br1.branch.id).toBe(br2.branch.id);
    expect([br1.replayed, br2.replayed].sort()).toEqual([false, true]);
    expect(state.branches.size).toBe(4);

    // Concurrent conflicting payload with same key across 2 instances -> 1 succeeds, 1 throws 409
    const conflictingOutcomes = await Promise.allSettled([
      instance1.createBusiness(MANAGER_A, { name: 'Payload A' }, 'multi-inst-conflict-1'),
      instance2.createBusiness(MANAGER_A, { name: 'Payload B' }, 'multi-inst-conflict-1'),
    ]);
    const fulfilled = conflictingOutcomes.filter((o) => o.status === 'fulfilled');
    const rejected = conflictingOutcomes.filter((o) => o.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      status: 409,
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  test('2H. Server-side manager PIN credentials use scrypt hashing, never expose plaintext, reject invalid PINs, and enforce rate limiting & lockout', async () => {
    const state = createInMemoryFoundationRepo();
    const service = createManagerService(state.repo, createIdempotencyRuntimeCache());
    const pinService = createManagerPinService(state.repo, {
      maxFailedAttempts: 5,
      lockoutSeconds: 900,
      rateLimitMax: 8,
      rateLimitWindowSeconds: 60,
    });

    await service.completeOnboarding(
      MANAGER_A,
      validOnboardingBody,
      'onboard-pin-sec-001'
    );

    // 1. Before configuration, status is unconfigured and verify fails closed.
    expect(await pinService.getPinStatus(MANAGER_A)).toEqual({
      configured: false,
      lockedUntil: null,
      failedAttempts: 0,
    });
    await expect(
      pinService.verifyPin(MANAGER_A, { pin: '1234' })
    ).rejects.toMatchObject({ status: 409, code: 'PIN_NOT_CONFIGURED' });

    // 2. Setting PIN stores scrypt digest + 32-char hex salt, never plaintext.
    const setRes = await pinService.setPin(MANAGER_A, { pin: '1234' });
    expect(setRes).toEqual({ configured: true, rotated: false });

    const stored = state.pinCredentials.get(MANAGER_A.id);
    expect(stored).toBeTruthy();
    expect(stored?.pinHash).toMatch(/^[a-f0-9]{128}$/);
    expect(stored?.pinSalt).toMatch(/^[a-f0-9]{32}$/);
    expect(['scrypt-v1', 'scrypt-pepper-v1']).toContain(stored?.hashAlgorithm);
    expect(JSON.stringify(stored)).not.toContain('1234');
    expect(JSON.stringify(state.auditLogs)).not.toContain('1234');

    const statusAfterSet = await pinService.getPinStatus(MANAGER_A);
    expect(statusAfterSet).toEqual({
      configured: true,
      lockedUntil: null,
      failedAttempts: 0,
    });
    assertNoSensitiveKeysDeep(statusAfterSet);

    // 3. Invalid PIN attempts fail and decrement remaining attempts; valid PIN succeeds & resets counter.
    await expect(
      pinService.verifyPin(MANAGER_A, { pin: '9999' })
    ).rejects.toMatchObject({ status: 403, code: 'PIN_INVALID' });
    expect(state.pinCredentials.get(MANAGER_A.id)?.failedAttempts).toBe(1);

    expect(await pinService.verifyPin(MANAGER_A, { pin: '1234' })).toEqual({
      verified: true,
    });
    expect(state.pinCredentials.get(MANAGER_A.id)?.failedAttempts).toBe(0);

    // 4. Five consecutive wrong attempts lock out manager; subsequent VALID PIN is also rejected with Retry-After.
    for (let attempt = 1; attempt < MANAGER_PIN_POLICY.maxFailedAttempts; attempt++) {
      await expect(
        pinService.verifyPin(MANAGER_A, { pin: '0000' })
      ).rejects.toMatchObject({ status: 403, code: 'PIN_INVALID' });
    }
    try {
      await pinService.verifyPin(MANAGER_A, { pin: '0000' });
      throw new Error('Expected 5th wrong attempt to lock out.');
    } catch (err) {
      expect(err).toMatchObject({
        status: 429,
        code: 'PIN_LOCKED_OUT',
        headers: { 'Retry-After': '900' },
      });
    }

    await expect(
      pinService.verifyPin(MANAGER_A, { pin: '1234' })
    ).rejects.toMatchObject({ status: 429, code: 'PIN_LOCKED_OUT' });

    // 5. Rotating PIN uses a fresh salt, clears lockout, invalidates old PIN, accepts new PIN.
    const prevSalt = stored?.pinSalt;
    const rotated = await pinService.setPin(MANAGER_A, { pin: '5678' });
    expect(rotated).toEqual({ configured: true, rotated: true });
    expect(state.pinCredentials.get(MANAGER_A.id)?.pinSalt).not.toBe(prevSalt);
    await expect(
      pinService.verifyPin(MANAGER_A, { pin: '1234' })
    ).rejects.toMatchObject({ status: 403, code: 'PIN_INVALID' });
    expect(await pinService.verifyPin(MANAGER_A, { pin: '5678' })).toEqual({
      verified: true,
    });

    // 6. Sliding-window rate limit triggers independently of lockout threshold.
    const rateLimitedPinService = createManagerPinService(state.repo, {
      maxFailedAttempts: 20,
      lockoutSeconds: 900,
      rateLimitMax: 2,
      rateLimitWindowSeconds: 60,
    });
    await rateLimitedPinService.setPin(MANAGER_A, { pin: '5678' });
    await expect(
      rateLimitedPinService.verifyPin(MANAGER_A, { pin: '5678' })
    ).resolves.toEqual({ verified: true });
    await expect(
      rateLimitedPinService.verifyPin(MANAGER_A, { pin: '5678' })
    ).resolves.toEqual({ verified: true });
    try {
      await rateLimitedPinService.verifyPin(MANAGER_A, { pin: '5678' });
      throw new Error('Expected 3rd request in window to hit rate limit.');
    } catch (err) {
      expect(err).toMatchObject({ status: 429, code: 'PIN_RATE_LIMITED' });
      expect(Number((err as ApiError).headers?.['Retry-After'])).toBeGreaterThan(0);
    }

    // 7. Reject cross-user / client-supplied ID tampering on PIN endpoints.
    await expect(
      pinService.setPin(MANAGER_A, { pin: '5678', managerId: MANAGER_B.id })
    ).rejects.toMatchObject({ status: 400, code: 'FORBIDDEN_CLIENT_FIELD' });
  });
});

const LIVE_URL = (
  process.env.LIVE_SUPABASE_URL ??
  process.env.VITE_SUPABASE_URL ??
  process.env.SUPABASE_URL ??
  ''
)
  .trim()
  .replace(/\/+$/, '');
const LIVE_PUBLISHABLE_KEY = (
  process.env.LIVE_SUPABASE_PUBLISHABLE_KEY ??
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  process.env.SUPABASE_PUBLISHABLE_KEY ??
  ''
).trim();
const LIVE_SECRET_KEY = (process.env.SUPABASE_SECRET_KEY ?? '').trim();

test.describe('Stage 4 – Slice 1: Section 3 – Live Supabase project probes (unauthenticated / publishable)', () => {
  test.skip(
    !LIVE_URL || !LIVE_PUBLISHABLE_KEY,
    'LIVE_SUPABASE_URL and LIVE_SUPABASE_PUBLISHABLE_KEY are not set in this run.'
  );

  test('3A. Live Auth settings confirm email signup enabled, anonymous disabled, and email confirmation enforced', async () => {
    const res = await fetch(`${LIVE_URL}/auth/v1/settings`, {
      headers: { apikey: LIVE_PUBLISHABLE_KEY },
    });
    expect(res.status).toBe(200);
    const settings = (await res.json()) as {
      disable_signup?: boolean;
      mailer_autoconfirm?: boolean;
      external?: {
        email?: boolean;
        google?: boolean;
        anonymous_users?: boolean;
      };
    };
    expect(settings.disable_signup).toBe(false);
    expect(settings.mailer_autoconfirm).toBe(false);
    expect(settings.external?.email).toBe(true);
    expect(settings.external?.anonymous_users).toBe(false);
    console.log(
      `[live-supabase] /auth/v1/settings HTTP 200 | email=${settings.external?.email} google=${settings.external?.google} anon=${settings.external?.anonymous_users} autoconfirm=${settings.mailer_autoconfirm}`
    );
  });

  test('3B. Live verifySupabaseAccessToken rejects a forged synthetic JWT with 401', async () => {
    const { verifySupabaseAccessToken } = await import('../../api/_lib/supabaseAuth.ts');
    const prevUrl = process.env.SUPABASE_URL;
    const prevPub = process.env.SUPABASE_PUBLISHABLE_KEY;
    try {
      process.env.SUPABASE_URL = LIVE_URL;
      process.env.SUPABASE_PUBLISHABLE_KEY = LIVE_PUBLISHABLE_KEY;
      const forged = makeFakeJwt(MANAGER_A.id, MANAGER_A.email);
      await expect(verifySupabaseAccessToken(forged)).rejects.toMatchObject({
        status: 401,
      });
    } finally {
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevPub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
      else process.env.SUPABASE_PUBLISHABLE_KEY = prevPub;
    }
  });

  test('3C. Live PostgREST denies anon access on all 6 foundation tables and rejects private/authz schemas', async () => {
    const tables = [
      'managers',
      'businesses',
      'business_memberships',
      'stores',
      'branches',
      'audit_logs',
    ];
    for (const table of tables) {
      const res = await fetch(`${LIVE_URL}/rest/v1/${table}?select=*&limit=1`, {
        headers: {
          apikey: LIVE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${LIVE_PUBLISHABLE_KEY}`,
        },
      });
      expect(
        [401, 403],
        `Expected anon denial on public.${table}, got HTTP ${res.status}`
      ).toContain(res.status);
    }

    for (const schema of ['private', 'authz']) {
      const res = await fetch(`${LIVE_URL}/rest/v1/`, {
        headers: {
          apikey: LIVE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${LIVE_PUBLISHABLE_KEY}`,
          'Accept-Profile': schema,
        },
      });
      expect(
        res.status,
        `Expected non-exposed schema rejection for ${schema}`
      ).toBeGreaterThanOrEqual(400);
    }
  });

  test('3D. Live Supabase Auth rejects anonymous sign-in and invalid email/password login', async () => {
    const client = createClient(LIVE_URL, LIVE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const anonResult = await client.auth.signInAnonymously();
    expect(anonResult.error).not.toBeNull();
    expect(anonResult.data.session).toBeNull();

    const invalidLogin = await client.auth.signInWithPassword({
      email: 'nonexistent-slice1-probe@example.invalid',
      password: 'WrongPassword123!',
    });
    expect(invalidLogin.error).not.toBeNull();
    expect(invalidLogin.data.session).toBeNull();
  });

  test('3E. Live privileged two-manager repository CRUD, isolation, idempotency, concurrency, and PIN security', async () => {
    test.skip(
      !LIVE_SECRET_KEY,
      'SUPABASE_SECRET_KEY is unset; live two-manager Supabase integration test skipped honestly.'
    );
    expect(LIVE_SECRET_KEY.length).toBeGreaterThan(0);

    const prevUrl = process.env.SUPABASE_URL;
    const prevPub = process.env.SUPABASE_PUBLISHABLE_KEY;
    const prevSecret = process.env.SUPABASE_SECRET_KEY;
    process.env.SUPABASE_URL = LIVE_URL;
    process.env.SUPABASE_PUBLISHABLE_KEY = LIVE_PUBLISHABLE_KEY;
    process.env.SUPABASE_SECRET_KEY = LIVE_SECRET_KEY;

    const { createSupabaseAdminClient, verifySupabaseAccessToken } = await import(
      '../../api/_lib/supabaseAuth.ts'
    );
    const { createSupabaseFoundationRepository } = await import(
      '../../api/_lib/dataAccess.ts'
    );

    const adminClient = createSupabaseAdminClient();
    const anonClient = createClient(LIVE_URL, LIVE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const repo = createSupabaseFoundationRepository();
    const runTag = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const qaUsers: Array<{
      id: string;
      email: string;
      password: string;
      identity: VerifiedManagerIdentity;
    }> = [];

    try {
      // Missing manager lookup stays clean before QA account provisioning.
      expect(await repo.getManagerProfile(crypto.randomUUID())).toBeNull();

      for (const label of ['qa-mgr-a', 'qa-mgr-b']) {
        const email = `slice1-${label}-${runTag}@example.com`;
        const password = `QaPass!${crypto.randomBytes(12).toString('hex')}`;
        const created = await adminClient.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { qa_run: runTag },
        });
        expect(created.error).toBeNull();
        expect(created.data.user?.id).toBeTruthy();

        const signedIn = await anonClient.auth.signInWithPassword({
          email,
          password,
        });
        expect(signedIn.error).toBeNull();
        const accessToken = signedIn.data.session?.access_token ?? '';
        expect(accessToken.length).toBeGreaterThan(20);

        const verified = await verifySupabaseAccessToken(accessToken);
        expect(verified.emailVerified).toBe(true);
        expect(verified.email).toBe(email.toLowerCase());
        qaUsers.push({
          id: verified.id,
          email: verified.email!,
          password,
          identity: {
            id: verified.id,
            email: verified.email!,
            emailVerified: true,
            signInProvider: verified.signInProvider,
            lastSignInAt: verified.lastSignInAt,
          },
        });
      }

      const [mgrA, mgrB] = qaUsers;
      const serviceA = createManagerService(repo, createIdempotencyRuntimeCache());
      const serviceB = createManagerService(repo, createIdempotencyRuntimeCache());

      // Manager A completes onboarding cleanly.
      const onboardA = await serviceA.completeOnboarding(
        mgrA.identity,
        {
          fullName: `QA Manager A ${runTag}`,
          phone: '+256700000101',
          businessName: `QA Biz A ${runTag}`,
          storeName: `QA Store A ${runTag}`,
          currency: 'UGX',
          inactivityLockMinutes: 5,
          primaryBranchName: 'QA Branch A1',
          primaryBranchLocation: 'Plot 1 QA Road',
        },
        `qa-live-onboard-a-${runTag}`
      );
      expect(onboardA.replayed).toBe(false);
      expect(onboardA.business.ownerManagerId).toBe(mgrA.id);

      // Manager B completes independent onboarding cleanly.
      const onboardB = await serviceB.completeOnboarding(
        mgrB.identity,
        {
          fullName: `QA Manager B ${runTag}`,
          phone: '+256700000202',
          businessName: `QA Biz B ${runTag}`,
          storeName: `QA Store B ${runTag}`,
          currency: 'USD',
          inactivityLockMinutes: 10,
          primaryBranchName: 'QA Branch B1',
          primaryBranchLocation: 'Plot 2 QA Road',
        },
        `qa-live-onboard-b-${runTag}`
      );
      expect(onboardB.business.id).not.toBe(onboardA.business.id);

      // Cross-tenant isolation: Manager B cannot read or mutate Manager A's records.
      const mgrBWorkspace = await serviceB.getWorkspace(mgrB.identity);
      expect(mgrBWorkspace.businesses.some((b) => b.id === onboardA.business.id)).toBe(false);
      await expect(
        serviceB.listStores(mgrB.identity, onboardA.business.id)
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
      await expect(
        serviceB.createStore(
          mgrB.identity,
          onboardA.business.id,
          { storeName: 'Intruder Store', currency: 'UGX', inactivityLockMinutes: 5 },
          `qa-live-xtenant-store-${runTag}`
        )
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
      await expect(
        serviceB.createBranch(
          mgrB.identity,
          onboardA.business.id,
          onboardA.store.id,
          { name: 'Intruder Branch', location: 'Nowhere', isPrimary: false },
          `qa-live-xtenant-branch-${runTag}`
        )
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

      // Durable idempotency replay & payload mismatch conflict on live DB.
      const bizKey = `qa-live-biz-idem-${runTag}`;
      const bizCreate1 = await serviceA.createBusiness(
        mgrA.identity,
        { name: `QA Second Biz ${runTag}` },
        bizKey
      );
      const bizCreateReplay = await createManagerService(
        repo,
        createIdempotencyRuntimeCache()
      ).createBusiness(
        mgrA.identity,
        { name: `QA Second Biz ${runTag}` },
        bizKey
      );
      expect(bizCreateReplay.replayed).toBe(true);
      expect(bizCreateReplay.business.id).toBe(bizCreate1.business.id);

      await expect(
        serviceA.createBusiness(
          mgrA.identity,
          { name: `QA Conflicting Biz ${runTag}` },
          bizKey
        )
      ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });

      // Concurrent identical createStore across separate service instances creates only 1 row.
      const concStoreKey = `qa-live-conc-store-${runTag}`;
      const concStorePayload = {
        storeName: `QA Concurrent Store ${runTag}`,
        currency: 'UGX',
        inactivityLockMinutes: 5,
        primaryBranch: { name: 'Conc Primary', location: 'Plot 3 QA Way' },
      };
      const [conc1, conc2] = await Promise.all([
        createManagerService(repo, createIdempotencyRuntimeCache()).createStore(
          mgrA.identity,
          bizCreate1.business.id,
          concStorePayload,
          concStoreKey
        ),
        createManagerService(repo, createIdempotencyRuntimeCache()).createStore(
          mgrA.identity,
          bizCreate1.business.id,
          concStorePayload,
          concStoreKey
        ),
      ]);
      expect(conc1.store.id).toBe(conc2.store.id);
      const listedStores = await serviceA.listStores(mgrA.identity, bizCreate1.business.id);
      expect(listedStores).toHaveLength(1);

      // Invalid cross-business store-branch request leaves zero partial branch records.
      await expect(
        serviceA.createBranch(
          mgrA.identity,
          onboardA.business.id,
          onboardB.store.id,
          { name: 'Mismatched Store', location: 'Nowhere', isPrimary: false },
          `qa-live-mismatch-${runTag}`
        )
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
      const bBranches = await serviceB.listBranches(
        mgrB.identity,
        onboardB.business.id,
        onboardB.store.id
      );
      expect(bBranches.some((br) => br.name === 'Mismatched Store')).toBe(false);

      // Server-side manager PIN credentials live verification (when 202612130001 is applied).
      const pinService = createManagerPinService(repo);
      const setPinResult = await pinService.setPin(mgrA.identity, { pin: '4321' });
      expect(setPinResult.configured).toBe(true);
      await expect(
        pinService.verifyPin(mgrA.identity, { pin: '9999' })
      ).rejects.toMatchObject({ status: 403, code: 'PIN_INVALID' });
      expect(await pinService.verifyPin(mgrA.identity, { pin: '4321' })).toEqual({
        verified: true,
      });
    } finally {
      // Preserve audit_logs immutability and FK integrity; sign-out QA sessions cleanly and
      // remove auth users only where FK constraints allow it without altering non-test rows.
      for (const u of qaUsers) {
        try {
          await adminClient.auth.admin.deleteUser(u.id);
        } catch {
          // Immutable manager/audit history intentionally retains RESTRICT references when present.
        }
      }
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevPub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
      else process.env.SUPABASE_PUBLISHABLE_KEY = prevPub;
      if (prevSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
      else process.env.SUPABASE_SECRET_KEY = prevSecret;
    }
  });
});

test.describe('Stage 4 – Slice 1: Section 4 – Restored Original POS UI Cloud E2E (stubbed Supabase Auth & API)', () => {
  let viteProc: ChildProcess | null = null;
  let viteBaseUrl = '';

  test.beforeAll(async () => {
    const port = await getFreePort();
    viteBaseUrl = `http://127.0.0.1:${port}`;
    const viteBin = path.resolve(process.cwd(), 'node_modules/vite/bin/vite.js');
    viteProc = spawn(
      process.execPath,
      [
        viteBin,
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--strictPort',
        '--bypass-lock',
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          VITE_SUPABASE_URL: 'https://slice1-test.supabase.co',
          VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_slice1_browser_e2e',
          VITE_API_BASE_URL: '',
        },
        stdio: 'pipe',
      }
    );
    await waitForHttpReady(viteBaseUrl);
  });

  test.afterAll(async () => {
    if (!viteProc) return;
    const proc = viteProc;
    viteProc = null;
    proc.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Process already exited.
        }
        resolve();
      }, 3000);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  });

  test('4A. Restored original LoginScreen -> ManagerSetupScreen -> ManagerDashboard -> ManagerSettingsView with signup recovery, email verification, loading overlay, onboarding retry with stable Idempotency-Key, multi-tenant creation, reload persistence, local preview isolation, and global sign out', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const managerId = MANAGER_A.id;
    const managerEmail = 'grace.owner@example.com';
    const fakeJwt = makeFakeJwt(managerId, managerEmail);

    let isEmailConfirmed = false;
    let signupAttempts = 0;
    let onboardingAttempts = 0;
    const seenOnboardingKeys: string[] = [];
    let logoutCalledGlobally = false;

    const db = createInMemoryFoundationRepo();
    const service = createManagerService(db.repo, createIdempotencyRuntimeCache());
    const pinService = createManagerPinService(db.repo, {
      maxFailedAttempts: 5,
      lockoutSeconds: 900,
      rateLimitMax: 20,
      rateLimitWindowSeconds: 60,
    });

    const assertNoPlaintextPinInBrowserStorage = async (
      disallowedPins: string[]
    ) => {
      const dump = await page.evaluate(() => {
        const entries: Record<string, string> = {};
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const k = window.localStorage.key(i);
          if (k) {
            entries[k] = window.localStorage.getItem(k) ?? '';
          }
        }
        return entries;
      });
      const serialized = JSON.stringify(dump);
      expect(serialized).not.toContain('managerPin');
      for (const secretPin of disallowedPins) {
        for (const [storageKey, storageValue] of Object.entries(dump)) {
          if (storageKey.startsWith('pos_cloud_ops_v1:')) {
            expect(
              storageValue,
              `Cloud persistence entry ${storageKey} must never store plaintext manager PIN`
            ).not.toContain(`"pin":"${secretPin}"`);
            expect(storageValue).not.toContain(`"managerPin"`);
          }
        }
      }
    };

    const makeAuthUser = () => ({
      id: managerId,
      aud: 'authenticated',
      role: 'authenticated',
      email: managerEmail,
      email_confirmed_at: isEmailConfirmed ? '2026-12-11T12:00:00.000Z' : null,
      confirmed_at: isEmailConfirmed ? '2026-12-11T12:00:00.000Z' : null,
      app_metadata: { provider: 'email', providers: ['email'] },
      user_metadata: { full_name: 'Grace Nakato' },
      created_at: '2026-12-11T11:55:00.000Z',
      updated_at: '2026-12-11T12:00:00.000Z',
      identities: [{ id: 'ident-1', provider: 'email' }],
    });

    const makeAuthSession = () => ({
      access_token: fakeJwt,
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: 'refresh-token-slice1-test',
      user: makeAuthUser(),
    });

    const verifiedIdentity: VerifiedManagerIdentity = {
      id: managerId,
      email: managerEmail,
      emailVerified: true,
      signInProvider: 'email',
      lastSignInAt: '2026-12-11T12:00:00.000Z',
    };

    // Stub all calls to the test Supabase project host.
    await page.route('https://slice1-test.supabase.co/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());

      if (url.pathname.endsWith('/auth/v1/signup')) {
        signupAttempts += 1;
        if (signupAttempts === 1) {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'unexpected_failure', msg: 'Transient error' }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ user: makeAuthUser(), session: null }),
        });
        return;
      }

      if (url.pathname.endsWith('/auth/v1/resend')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({}),
        });
        return;
      }

      if (url.pathname.endsWith('/auth/v1/token')) {
        const grant = url.searchParams.get('grant_type');
        if (grant === 'refresh_token') {
          isEmailConfirmed = true;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeAuthSession()),
        });
        return;
      }

      if (url.pathname.endsWith('/auth/v1/user')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(makeAuthUser()),
        });
        return;
      }

      if (url.pathname.endsWith('/auth/v1/logout')) {
        if (url.searchParams.get('scope') === 'global') {
          logoutCalledGlobally = true;
        }
        await route.fulfill({ status: 204, body: '' });
        return;
      }

      await route.fulfill({ status: 404, body: JSON.stringify({ error: 'Not stubbed' }) });
    });

    // Stub same-origin /api/auth/session used by handleCheckVerification().
    await page.route(`${viteBaseUrl}/api/auth/session`, async (route) => {
      const req = route.request();
      const authHeader = req.headers()['authorization'] ?? '';
      await new Promise((r) => setTimeout(r, 120));
      if (authHeader !== `Bearer ${fakeJwt}`) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, code: 'UNAUTHORIZED', error: 'Unauthorized' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          authenticated: true,
          user: verifiedIdentity,
          backendMode: 'supabase-foundation',
          capabilities: {
            accessTokenVerification: true,
            authServerUserLookup: false,
            jwtDenylistRevocation: false,
            directPostgrestRevocationEnforced: false,
            serverDatabaseConfigured: true,
            migrationsStatus: 'applied-verified',
          },
        }),
      });
    });

    // Stub same-origin /api/manager/* backed by real createManagerService() + createManagerPinService().
    await page.route(`${viteBaseUrl}/api/manager/**`, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method().toUpperCase();
      const authHeader = req.headers()['authorization'] ?? '';
      if (authHeader !== `Bearer ${fakeJwt}`) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, code: 'UNAUTHORIZED', error: 'Unauthorized' }),
        });
        return;
      }

      const idemKey = req.headers()['idempotency-key'] ?? null;
      const body = req.postData() ? (JSON.parse(req.postData()!) as unknown) : undefined;

      try {
        if (url.pathname === '/api/manager/workspace' && method === 'GET') {
          await new Promise((r) => setTimeout(r, 150));
          const workspace = await service.getWorkspace(verifiedIdentity);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, user: verifiedIdentity, ...workspace }),
          });
          return;
        }

        if (url.pathname === '/api/manager/profile' && method === 'PATCH') {
          const profile = await service.saveProfile(verifiedIdentity, body);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, profile }),
          });
          return;
        }

        if (url.pathname === '/api/manager/pin' && method === 'GET') {
          const pinStatus = await pinService.getPinStatus(verifiedIdentity);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, pinStatus }),
          });
          return;
        }

        if (url.pathname === '/api/manager/pin' && method === 'PUT') {
          const result = await pinService.setPin(verifiedIdentity, body);
          const pinStatus = await pinService.getPinStatus(verifiedIdentity);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, ...result, pinStatus }),
          });
          return;
        }

        if (url.pathname === '/api/manager/pin' && method === 'POST') {
          const result = await pinService.verifyPin(verifiedIdentity, body);
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, ...result }),
          });
          return;
        }

        if (url.pathname === '/api/manager/onboarding' && method === 'POST') {
          if (!idemKey) {
            throw new ApiError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key header is required.');
          }
          onboardingAttempts += 1;
          seenOnboardingKeys.push(idemKey);
          await new Promise((r) => setTimeout(r, 120));
          if (onboardingAttempts === 1) {
            await route.fulfill({
              status: 503,
              contentType: 'application/json',
              body: JSON.stringify({
                ok: false,
                code: 'DATABASE_ERROR',
                error: 'Your business was created, but store creation failed. Retry safely.',
                retryable: true,
                recovery: {
                  stepFailed: 'store',
                  completedSteps: ['profile', 'business'],
                  retryable: true,
                },
              }),
            });
            return;
          }
          const result = await service.completeOnboarding(verifiedIdentity, body, idemKey);
          await route.fulfill({
            status: result.replayed ? 200 : 201,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, ...result, recovered: true }),
          });
          return;
        }

        if (url.pathname === '/api/manager/businesses' && method === 'POST') {
          if (!idemKey) {
            throw new ApiError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key header is required.');
          }
          const result = await service.createBusiness(verifiedIdentity, body, idemKey);
          await route.fulfill({
            status: result.replayed ? 200 : 201,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, ...result }),
          });
          return;
        }

        const storeMatch = url.pathname.match(/^\/api\/manager\/businesses\/([^/]+)\/stores$/);
        if (storeMatch && method === 'POST') {
          if (!idemKey) {
            throw new ApiError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key header is required.');
          }
          const result = await service.createStore(
            verifiedIdentity,
            storeMatch[1],
            body,
            idemKey
          );
          await route.fulfill({
            status: result.replayed ? 200 : 201,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, ...result }),
          });
          return;
        }

        const branchMatch = url.pathname.match(
          /^\/api\/manager\/businesses\/([^/]+)\/stores\/([^/]+)\/branches$/
        );
        if (branchMatch && method === 'POST') {
          if (!idemKey) {
            throw new ApiError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key header is required.');
          }
          const result = await service.createBranch(
            verifiedIdentity,
            branchMatch[1],
            branchMatch[2],
            body,
            idemKey
          );
          await route.fulfill({
            status: result.replayed ? 200 : 201,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, ...result }),
          });
          return;
        }

        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, error: 'Not found' }),
        });
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 500;
        const code = error instanceof ApiError ? error.code : 'INTERNAL_ERROR';
        const message = error instanceof Error ? error.message : 'Server error';
        const headers = error instanceof ApiError && error.headers ? error.headers : undefined;
        await route.fulfill({
          status,
          headers,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, code, error: message }),
        });
      }
    });

    // Pre-seed localStorage demo store before boot to prove it is never rendered authoritatively.
    await page.addInitScript(() => {
      window.localStorage.setItem(
        'pos_multi_store_state_v3',
        JSON.stringify({
          authoritative: false,
          lastRegisteredStoreId: 'demo-store',
          stores: [{ id: 'demo-store', storeConfig: { storeName: 'Downtown Supermarket' } }],
        })
      );
    });

    await page.goto(viteBaseUrl, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.locator('#login-mgr-contact')).toBeVisible();
    await expect(page.locator('#login-mgr-password')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.dataset.workspaceAuthority)
    ).toBe('cloud-authoritative');
    await expect(page.getByText('Downtown Supermarket')).toHaveCount(0);

    // 1. Original ManagerSetupScreen signup: fails on 1st try -> preserves form inputs -> retry succeeds & lands on Phase 4 Verify email.
    await page.getByRole('button', { name: 'Register your store' }).click();
    await page.locator('#mgr-name').fill('Grace Nakato');
    await page.locator('#mgr-email').fill(managerEmail);
    await page.locator('#mgr-phone').fill('+256 700 123456');
    await page.locator('#mgr-pin').fill('1234');
    await page.locator('#mgr-password').fill('StrongPass123!');
    await page.locator('#mgr-confirm-password').fill('StrongPass123!');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.locator('#mgr-business-name').fill('Nakato Foods Ltd');
    await page.locator('#unit-primary-name').fill('Kampala Flagship');
    await page.locator('#unit-primary-location').fill('Plot 14 Kampala Road');
    await page.locator('#unit-primary-emp').fill('0');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.getByRole('button', { name: 'Cash' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('alert').first()).toContainText(/unable to create/i);

    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByTestId('cloud-email-unverified')).toBeVisible();
    await page.getByRole('button', { name: 'Resend email' }).click();
    await expect(page.getByTestId('global-notice-success')).toContainText(/verification email sent/i);

    // 2. Sign in with unverified account -> transitions to Phase 4 Verify email -> refresh confirms email & opens verified onboarding.
    await page.getByRole('button', { name: 'Sign in' }).first().click();
    await page.locator('#login-mgr-contact').fill(managerEmail);
    await page.locator('#login-mgr-password').fill('StrongPass123!');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByTestId('cloud-email-unverified')).toBeVisible();

    await page.getByRole('button', { name: 'Check verification status' }).click();
    await expect(page.getByTestId('global-loading-overlay')).toBeVisible();
    await expect(page.locator('#mgr-email')).toHaveValue(managerEmail);

    // 3. Verified onboarding: first attempt returns recoverable 503 -> inputs preserved -> retry sends identical Idempotency-Key -> launches original ManagerDashboard.
    await page.locator('#mgr-name').fill('Grace Nakato');
    await page.locator('#mgr-phone').fill('+256 700 123456');
    await page.locator('#mgr-pin').fill('1234');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.locator('#mgr-business-name').fill('Nakato Foods Ltd');
    await page.locator('#unit-primary-name').fill('Kampala Flagship');
    await page.locator('#unit-primary-location').fill('Plot 14 Kampala Road');
    await page.locator('#unit-primary-emp').fill('0');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.getByRole('button', { name: 'Cash' }).click();
    await page.getByRole('button', { name: 'Complete Setup' }).click();
    await expect(page.getByTestId('onboarding-recovery-banner')).toBeVisible();
    await expect(page.getByTestId('onboarding-recovery-banner')).toContainText(
      /Business record/i
    );

    const resumeBtn = page.getByRole('button', { name: 'Resume Setup' });
    await resumeBtn.click();
    await resumeBtn.click({ force: true }).catch(() => {
      // Button is disabled while request is in flight.
    });
    await expect(page.getByText('Grace Nakato').first()).toBeVisible();
    expect(seenOnboardingKeys).toHaveLength(2);
    expect(seenOnboardingKeys[0]).toBe(seenOnboardingKeys[1]);
    await expect(page.getByText('Kampala Flagship').first()).toBeVisible();
    await expect(page.getByText('Downtown Supermarket')).toHaveCount(0);

    // 4. Create 2nd business & 2nd store using original Register New Store wizard.
    await page.getByRole('button', { name: 'Register New Store' }).click();
    await page.locator('#mgr-business-select').selectOption('__new__');
    await page.locator('#mgr-business-name').fill('Entebbe Imports');
    await page.locator('#unit-primary-name').fill('Airport Outlet');
    await page.locator('#unit-primary-location').fill('Plot 5 Airport Rd');
    await page.locator('#unit-primary-emp').fill('0');
    await page.getByRole('button', { name: 'Continue' }).click();

    await page.getByRole('button', { name: 'Cash' }).click();
    await page.getByRole('button', { name: 'Complete Setup' }).click();
    await expect(page.getByTestId('global-notice-success')).toContainText('Airport Outlet');
    await expect(page.getByText('Airport Outlet').first()).toBeVisible();

    // 5. Open original ManagerSettingsView -> add 2nd branch & update manager display name.
    await page.getByRole('button', { name: 'Settings' }).last().click();
    await page.locator('#settings-branch-name').fill('Cargo Wing');
    await page.locator('#settings-branch-location').fill('Terminal 2');
    await page.getByRole('button', { name: 'Add Branch' }).click();
    await expect(page.getByText('Store Branches (2)')).toBeVisible();
    await expect(page.getByText('Cargo Wing', { exact: true })).toBeVisible();

    await page.locator('#settings-manager-name').fill('Grace N. Mukasa');
    await page.getByRole('button', { name: 'Save Profile' }).click();
    await expect(page.getByText('Grace N. Mukasa').first()).toBeVisible();

    // 5B. Server-side PIN is hashed (never plaintext) and absent from localStorage; verify Void/Refund + PIN rotation + lockout.
    expect(db.pinCredentials.get(managerId)?.pinHash).toMatch(/^[a-f0-9]{128}$/);
    expect(JSON.stringify(db.pinCredentials.get(managerId))).not.toContain('1234');
    await assertNoPlaintextPinInBrowserStorage(['1234', '5678', '9999']);
    await expect(page.locator('#settings-manager-pin')).toHaveValue('');

    // Open Till, ring a sale, and verify server-side Manager PIN on Void/Refund (invalid rejected, valid approved).
    await page.getByRole('button', { name: 'Overview', exact: true }).click();
    await page.getByRole('button', { name: 'Open Till / Sell' }).click();
    await page.getByRole('button', { name: 'Open Shift to Start Selling' }).click();
    await page.getByRole('button', { name: 'Start Shift' }).click();
    await page.getByRole('button', { name: /\+ Unlisted/ }).click();
    await page.locator('#unlisted-name').fill('Sugar');
    await page.locator('#unlisted-price').fill('3500');
    await page.getByRole('button', { name: 'Add Item' }).click();
    await page.getByRole('button', { name: 'Exact', exact: true }).first().click();
    await page.getByRole('button', { name: /Complete Sale/ }).first().click();
    await page.getByRole('button', { name: 'New Sale' }).click();
    await page.getByRole('navigation', { name: 'Register sections' }).getByRole('button', { name: /^Receipts/ }).click();
    await page.getByRole('button', { name: 'Void / Refund' }).first().click();
    await page.getByRole('button', { name: 'Void Entire Sale' }).click();
    await page.getByRole('button', { name: 'Approve with Manager PIN' }).click();

    const pinDialog = page.getByRole('dialog', { name: 'Manager Authorization' });
    await expect(pinDialog).toBeVisible();
    for (const d of '9999') {
      await pinDialog.getByRole('button', { name: d, exact: true }).click();
    }
    await expect(pinDialog.getByText(/Incorrect Manager PIN/i)).toBeVisible();
    for (const d of '1234') {
      await pinDialog.getByRole('button', { name: d, exact: true }).click();
    }
    await expect(pinDialog).toHaveCount(0);
    await expect(page.getByText('VOIDED').first()).toBeVisible();
    await page.getByRole('button', { name: 'Back to Dashboard' }).click();

    // Rotate Manager Override PIN to 5678 in Settings -> input stays clear & absent from localStorage.
    await page.getByRole('button', { name: 'Settings' }).last().click();
    await page.locator('#settings-manager-pin').fill('5678');
    await page.getByRole('button', { name: 'Update PIN' }).click();
    await expect(page.getByText(/Manager override PIN updated/i)).toBeVisible();
    await expect(page.locator('#settings-manager-pin')).toHaveValue('');
    await assertNoPlaintextPinInBrowserStorage(['1234', '5678', '9999']);

    // 6. Reload page -> session and server records persist cleanly, still zero plaintext PIN in localStorage.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Grace N. Mukasa').first()).toBeVisible();
    await expect(page.getByLabel('Switch store')).toContainText('Kampala Flagship');
    await expect(page.getByLabel('Switch store')).toContainText('Airport Outlet');
    await assertNoPlaintextPinInBrowserStorage(['1234', '5678', '9999']);

    // Verify rotated PIN 5678 works & old PIN 1234 fails on Void/Refund, and test lockout after 5 wrong attempts.
    await page.getByRole('button', { name: 'Open Till / Sell' }).click();
    const openShiftBtnPostReload = page.getByRole('button', {
      name: 'Open Shift to Start Selling',
    });
    if (await openShiftBtnPostReload.isVisible().catch(() => false)) {
      await openShiftBtnPostReload.click();
      await page.getByRole('button', { name: 'Start Shift' }).click();
    }
    await page.getByRole('button', { name: /\+ Unlisted/ }).click();
    await page.locator('#unlisted-name').fill('Bread');
    await page.locator('#unlisted-price').fill('4000');
    await page.getByRole('button', { name: 'Add Item' }).click();
    await page.getByRole('button', { name: 'Exact', exact: true }).first().click();
    await page.getByRole('button', { name: /Complete Sale/ }).first().click();
    await page.getByRole('button', { name: 'New Sale' }).click();
    await page.getByRole('navigation', { name: 'Register sections' }).getByRole('button', { name: /^Receipts/ }).click();
    await page.getByRole('button', { name: 'Void / Refund' }).first().click();
    await page.getByRole('button', { name: 'Void Entire Sale' }).click();
    await page.getByRole('button', { name: 'Approve with Manager PIN' }).click();

    const pinDialog2 = page.getByRole('dialog', { name: 'Manager Authorization' });
    for (const d of '1234') {
      await pinDialog2.getByRole('button', { name: d, exact: true }).click();
    }
    await expect(pinDialog2.getByText(/Incorrect Manager PIN/i)).toBeVisible();
    for (const d of '5678') {
      await pinDialog2.getByRole('button', { name: d, exact: true }).click();
    }
    await expect(pinDialog2).toHaveCount(0);

    // Trigger 5 wrong PIN attempts on a 3rd sale to verify UI lockout error message.
    await page.getByRole('button', { name: 'Register', exact: true }).click();
    await page.getByRole('button', { name: /\+ Unlisted/ }).click();
    await page.locator('#unlisted-name').fill('Milk');
    await page.locator('#unlisted-price').fill('2500');
    await page.getByRole('button', { name: 'Add Item' }).click();
    await page.getByRole('button', { name: 'Exact', exact: true }).first().click();
    await page.getByRole('button', { name: /Complete Sale/ }).first().click();
    await page.getByRole('button', { name: 'New Sale' }).click();
    await page.getByRole('navigation', { name: 'Register sections' }).getByRole('button', { name: /^Receipts/ }).click();
    await page.getByRole('button', { name: 'Void / Refund' }).first().click();
    await page.getByRole('button', { name: 'Void Entire Sale' }).click();
    await page.getByRole('button', { name: 'Approve with Manager PIN' }).click();

    const pinDialog3 = page.getByRole('dialog', { name: 'Manager Authorization' });
    for (let wrongTry = 0; wrongTry < 5; wrongTry += 1) {
      for (const d of '0000') {
        await pinDialog3.getByRole('button', { name: d, exact: true }).click();
      }
      if (wrongTry < 4) {
        await expect(pinDialog3.getByText(/Incorrect Manager PIN/i)).toBeVisible();
      } else {
        await expect(
          pinDialog3.getByText(/Too many incorrect manager PIN attempts/i)
        ).toBeVisible();
      }
    }
    await pinDialog3.getByRole('button', { name: 'Close PIN keypad' }).click();
    await page.getByRole('button', { name: 'Close void or refund dialog' }).click();
    await page.getByRole('button', { name: 'Back to Dashboard' }).click();

    // 7. The live (cloud) app never offers the browser-only demo workspace.
    await page.getByRole('button', { name: 'Settings' }).last().click();
    await expect(page.getByRole('button', { name: 'Open local demo workspace' })).toHaveCount(0);

    // 8. Sign Out locks the device for staff (manager stays signed in);
    //    "Sign out of this device" on the Manager tab does the global sign out.
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.locator('#login-worker-shop')).toBeVisible();
    expect(logoutCalledGlobally).toBe(false);
    await page.getByRole('button', { name: 'Manager', exact: true }).click();
    await page.getByRole('button', { name: 'Sign out of this device' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    expect(logoutCalledGlobally).toBe(true);
    await expect(page.getByText('Airport Outlet')).toHaveCount(0);
    await assertNoPlaintextPinInBrowserStorage(['1234', '5678', '9999']);
  });
});

test.describe('Stage 4 – Slice 1: Section 5 – Unconfigured server local-state authority marker', () => {
  test('5A. Marks default unconfigured browser workspace explicitly non-authoritative', async ({
    page,
  }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const authority = await page.evaluate(
      () => document.documentElement.dataset.workspaceAuthority
    );
    expect(authority).toBe('local-non-authoritative');

    const stored = await page.evaluate(() => {
      const raw = window.localStorage.getItem('pos_multi_store_state_v3');
      return raw ? (JSON.parse(raw) as { authoritative?: unknown }) : null;
    });
    expect(stored?.authoritative).toBe(false);
  });
});
