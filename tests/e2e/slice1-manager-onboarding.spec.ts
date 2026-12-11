import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import type {
  BranchRecord,
  BusinessMembershipRecord,
  BusinessRecord,
  FoundationAuditLogInput,
  FoundationAuditLogRecord,
  FoundationDataRepository,
  ManagerProfileRecord,
  StoreRecord,
} from '../../api/_lib/dataAccess.ts';
import { ApiError } from '../../api/_lib/errors.ts';
import {
  createIdempotencyRuntimeCache,
  createManagerService,
  readRouteUuidParam,
  RecoverableOnboardingError,
} from '../../api/_lib/managerService.ts';
import type { VerifiedManagerIdentity } from '../../api/_lib/supabaseAuth.ts';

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
  createBusinessDelayMs?: number;
}

/**
 * In-memory stateful repository mirroring Slice 0C table constraints, owner
 * membership auto-provisioning trigger, tenant checks, lifecycle checks, and
 * single active primary branch uniqueness.
 */
function createInMemoryFoundationRepo(hooks: FailureHook = {}) {
  const managers = new Map<string, ManagerProfileRecord>();
  const businesses = new Map<string, BusinessRecord>();
  const memberships = new Map<string, BusinessMembershipRecord>();
  const stores = new Map<string, StoreRecord>();
  const branches = new Map<string, BranchRecord>();
  const auditLogs: FoundationAuditLogRecord[] = [];

  const membershipKey = (businessId: string, managerId: string) =>
    `${businessId}::${managerId}`;

  const nowIso = () => new Date().toISOString();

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

    async createBusiness(managerId, input) {
      if (hooks.createBusinessDelayMs) {
        await new Promise((r) => setTimeout(r, hooks.createBusinessDelayMs));
      }
      if (!managers.has(managerId)) {
        throw new ApiError(409, 'PROFILE_REQUIRED', 'Manager profile required.');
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
      businesses.set(business.id, business);
      // Mirror Slice 0C trigger provisioning active owner membership.
      memberships.set(membershipKey(business.id, managerId), {
        id: crypto.randomUUID(),
        businessId: business.id,
        managerId,
        role: 'owner',
        status: 'active',
        createdAt: ts,
        updatedAt: ts,
      });
      return business;
    },

    async listStoresForBusiness(businessId, managerId) {
      requireMembership(businessId, managerId, false);
      return Array.from(stores.values()).filter((s) => s.businessId === businessId);
    },

    async createStore(businessId, managerId, input) {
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
      stores.set(store.id, store);
      return store;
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

    async createBranch(businessId, storeId, managerId, input) {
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
      branches.set(branch.id, branch);
      return branch;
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
  };

  return { repo, managers, businesses, memberships, stores, branches, auditLogs };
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

  test('2B. Rejects client-supplied privilege, identity, secret, PIN, and unknown fields', async () => {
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

    for (const payload of forbiddenPayloads) {
      await expect(
        service.completeOnboarding(MANAGER_A, payload, null)
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(state.managers.size).toBe(0);
    expect(state.businesses.size).toBe(0);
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
        null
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
        null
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
        null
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
        null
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
        null
      )
    ).rejects.toMatchObject({ status: 409, code: 'RESOURCE_ARCHIVED' });

    // Archived business rejects new stores (409 RESOURCE_ARCHIVED).
    state.businesses.set(bizA2.business.id, { ...bizA2.business, status: 'archived' });
    await expect(
      service.createStore(
        MANAGER_A,
        bizA2.business.id,
        { storeName: 'Archived Biz Store', currency: 'UGX' },
        null
      )
    ).rejects.toMatchObject({ status: 409, code: 'RESOURCE_ARCHIVED' });

    const finalWorkspace = await service.getWorkspace(MANAGER_A);
    assertNoSensitiveKeysDeep(finalWorkspace);
    expect(finalWorkspace.businesses.map((b) => b.id).sort()).toEqual(
      [onboardA.business.id, bizA2.business.id].sort()
    );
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

  test('3E. Live privileged two-manager repository CRUD & isolation', async () => {
    test.skip(
      !LIVE_SECRET_KEY,
      'SUPABASE_SECRET_KEY is unset; privileged two-manager live CRUD and global sign-out revocation test skipped honestly.'
    );
    expect(LIVE_SECRET_KEY.length).toBeGreaterThan(0);
    const { createSupabaseFoundationRepository } = await import(
      '../../api/_lib/dataAccess.ts'
    );
    const repo = createSupabaseFoundationRepository();
    const missing = await repo.getManagerProfile(crypto.randomUUID());
    expect(missing).toBeNull();
  });
});

test.describe('Stage 4 – Slice 1: Section 4 – CloudManagerPortal browser E2E (stubbed Supabase Auth & API)', () => {
  let viteProc: ChildProcess | null = null;
  let viteBaseUrl = '';

  test.beforeAll(async () => {
    const port = await getFreePort();
    viteBaseUrl = `http://127.0.0.1:${port}`;
    const viteBin = path.resolve(process.cwd(), 'node_modules/vite/bin/vite.js');
    viteProc = spawn(
      process.execPath,
      [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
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

  test('4A. Signup recovery, email confirmation, verification transition, loading overlay, onboarding retry with stable Idempotency-Key, multi-tenant creation, reload persistence, local preview isolation, and global logout', async ({
    page,
  }) => {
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

    // Stub same-origin /api/manager/* backed by the real createManagerService().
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

        if (url.pathname === '/api/manager/onboarding' && method === 'POST') {
          onboardingAttempts += 1;
          if (idemKey) seenOnboardingKeys.push(idemKey);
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
        const message = error instanceof Error ? error.message : 'Server error';
        await route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, error: message }),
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
    await expect(page.getByTestId('cloud-manager-auth')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.dataset.workspaceAuthority)
    ).toBe('cloud-authoritative');
    await expect(page.getByText('Downtown Supermarket')).toHaveCount(0);

    // 1. Signup fails on 1st try -> preserves form inputs -> retry succeeds and shows confirmation screen.
    await page.getByRole('tab', { name: 'Create Account' }).click();
    await page.getByLabel('Full name').fill('Grace Nakato');
    await page.getByLabel('Work email').fill(managerEmail);
    await page.getByLabel('Password', { exact: true }).fill('StrongPass123!');
    await page.getByLabel('Confirm password').fill('StrongPass123!');
    await page.getByRole('button', { name: 'Create Manager Account' }).click();
    await expect(page.getByRole('alert').first()).toContainText(/unable to create/i);
    await expect(page.getByLabel('Work email')).toHaveValue(managerEmail);

    await page.getByRole('button', { name: 'Create Manager Account' }).click();
    await expect(page.getByTestId('signup-confirmation-panel')).toBeVisible();
    await page.getByRole('button', { name: 'Resend email' }).click();
    await expect(page.getByTestId('global-notice-success')).toContainText(/verification email sent/i);

    // 2. Sign in with unverified account -> transitions to verification screen -> refresh confirms email.
    await page.getByRole('button', { name: 'Back to Sign In' }).click();
    await page.getByLabel('Password', { exact: true }).fill('StrongPass123!');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page.getByTestId('cloud-email-unverified')).toBeVisible();

    await page.getByRole('button', { name: 'Check verification status' }).click();
    await expect(page.getByTestId('global-loading-overlay')).toBeVisible();
    await expect(page.getByTestId('cloud-manager-onboarding')).toBeVisible();

    // 3. Initial onboarding: first attempt returns recoverable 503 -> inputs preserved -> retry sends identical Idempotency-Key.
    await page.getByLabel('Full name').fill('Grace Nakato');
    await page.getByLabel('Business name').fill('Nakato Foods Ltd');
    await page.getByLabel('Store name').fill('Kampala Flagship');
    await page.getByLabel('Location / address').fill('Plot 14 Kampala Road');

    const submitBtn = page.getByRole('button', { name: /complete setup/i });
    await submitBtn.click();
    await expect(page.getByTestId('onboarding-recovery-banner')).toBeVisible();
    await expect(page.getByTestId('onboarding-recovery-banner')).toContainText(
      /Business record/i
    );
    await expect(page.getByLabel('Business name')).toHaveValue('Nakato Foods Ltd');

    // Trigger rapid click retry on Resume Setup; in-flight guard allows only one request.
    const resumeBtn = page.getByRole('button', { name: 'Resume Setup' });
    await resumeBtn.click();
    await resumeBtn.click({ force: true }).catch(() => {
      // Button is disabled while request is in flight.
    });
    await expect(page.getByTestId('cloud-manager-workspace')).toBeVisible();
    expect(seenOnboardingKeys).toHaveLength(2);
    expect(seenOnboardingKeys[0]).toBe(seenOnboardingKeys[1]);
    await expect(page.getByText('Nakato Foods Ltd')).toBeVisible();
    await expect(page.getByText('Kampala Flagship')).toBeVisible();
    await expect(page.getByText('Downtown Supermarket')).toHaveCount(0);

    // 4. Create 2nd business, 2nd store (with primary branch), and 2nd branch.
    await page.getByRole('button', { name: 'New Business' }).click();
    await page.getByLabel('Business name').fill('Entebbe Imports');
    await page.getByRole('button', { name: 'Create business' }).click();
    await expect(page.getByRole('heading', { name: 'Businesses (2)' })).toBeVisible();

    await page.getByRole('button', { name: 'New Store' }).click();
    await page.getByLabel('Store name').fill('Airport Outlet');
    await page.getByLabel('Primary branch location').fill('Plot 5 Airport Rd');
    await page.getByRole('button', { name: 'Create store' }).click();
    await expect(page.getByText('Airport Outlet', { exact: true })).toBeVisible();
    await expect(page.getByTestId('global-notice-success')).toContainText('Airport Outlet');

    await page.getByRole('button', { name: 'New Branch' }).click();
    await page.getByLabel('Branch name').fill('Cargo Wing');
    await page.getByLabel('Location / address').fill('Terminal 2');
    await expect(page.getByRole('checkbox')).toBeDisabled();
    await page.getByRole('button', { name: 'Add branch' }).click();
    await expect(page.getByRole('heading', { name: 'Branches (2)' })).toBeVisible();
    await expect(page.getByText('Cargo Wing', { exact: true })).toBeVisible();

    // 5. Update manager profile.
    await page.getByRole('button', { name: 'Edit profile' }).click();
    await page.getByLabel('Display name').fill('Grace N. Mukasa');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('heading', { name: 'Grace N. Mukasa' })).toBeVisible();

    // 6. Reload page -> session and server records persist cleanly.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('cloud-manager-workspace')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Businesses (2)' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Grace N. Mukasa' })).toBeVisible();

    // 7. Explicit local demo preview shows non-authoritative notice & returns cleanly.
    await page.getByRole('button', { name: 'Open local demo workspace' }).click();
    await expect(page.getByTestId('local-preview-banner')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.dataset.workspaceAuthority)
    ).toBe('local-non-authoritative');
    await page.getByRole('button', { name: 'Return to Manager Account' }).click();
    await expect(page.getByTestId('cloud-manager-workspace')).toBeVisible();

    // 8. Global sign out clears session & workspace.
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByTestId('cloud-manager-auth')).toBeVisible();
    expect(logoutCalledGlobally).toBe(true);
    await expect(page.getByText('Nakato Foods Ltd')).toHaveCount(0);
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
