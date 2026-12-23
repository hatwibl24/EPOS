import { ApiError, withApiHandler } from '../_lib/errors.ts';
import { createSupabaseAdminClient, type AuthRequest } from '../_lib/supabaseAuth.ts';
import { createSupabaseFoundationRepository } from '../_lib/dataAccess.ts';
import { verifyManagerPinSnapshot } from '../_lib/managerPinService.ts';
import {
  callSlice2,
  cleanDeviceLabel,
  clientFingerprint,
  enforceRateLimit,
  newOpaqueToken,
  readRouteAction,
  readWorkerSessionHash,
  sha256Hex,
  SLICE2_ALLOWED_HEADERS,
  validateFourDigitPin,
  verifyWorkerPinSnapshot,
  WORKER_PIN_POLICY,
} from '../_lib/slice2Service.ts';
import { readJsonBody, requirePlainObject, validateUuid } from '../_lib/validation.ts';
import {
  applyStoreOp,
  issueApprovalToken,
  readApprovalToken,
  readStoreSnapshot,
  STORE_OP_MAX_BYTES,
  type StoreActor,
} from '../_lib/storeOps.ts';

async function requireWorkerActor(sessionHash: string): Promise<{ actor: StoreActor; storeId: string }> {
  const session = await callSlice2<SessionJson & { sessionId?: string; store?: { id: string } }>(
    'slice2_get_worker_session',
    { p_token_hash: sessionHash }
  );
  if (!session?.valid || !session.worker || !session.branch || !session.store) {
    throw new ApiError(401, 'WORKER_SESSION_ENDED', 'Your session has ended. Sign in again.');
  }
  return {
    storeId: session.store.id,
    actor: {
      type: session.worker.role === 'assistant_manager' ? 'assistant_manager' : 'cashier',
      id: session.worker.id,
      name: session.worker.fullName,
      branchId: session.branch.id,
      ...(session.sessionId ? { deviceRef: session.sessionId } : {}),
    },
  };
}

/**
 * Worker sign-in on any device. No manager needs to be signed in.
 *
 * POST /api/terminal/lookup   { shopName, location, managerName? }
 * POST /api/terminal/signin   { branchId, workerId, pin, deviceLabel? }
 * GET  /api/terminal/session  (X-Worker-Session)
 * POST /api/terminal/unlock   { pin } (X-Worker-Session)  - lock screen re-entry
 * POST /api/terminal/signout  (X-Worker-Session)
 * POST /api/terminal/approve  { pin } (X-Worker-Session)  - void/refund approval by an
 *      assistant manager of the same branch or the store's manager
 */

const ACTIONS = ['lookup', 'signin', 'session', 'unlock', 'signout', 'approve', 'avatar-options', 'avatar', 'op', 'snapshot'] as const;

const WORKER_PRESETS = ['w1', 'w2', 'w3', 'w4', 'w5'];

/** Free presets for this store, or fresh generated icons when all 5 are taken. */
function workerAvatarOptions(taken: string[]): string[] {
  const used = new Set(taken);
  const free = WORKER_PRESETS.filter((k) => !used.has(k));
  if (free.length > 0) return free;
  const out: string[] = [];
  for (let n = 1; out.length < 5 && n < 1_000_000; n++) {
    if (!used.has(`g:${n}`)) out.push(`g:${n}`);
  }
  return out;
}

interface StaffEntry {
  workerId: string;
  fullName: string;
  role: 'cashier' | 'assistant_manager';
  status: 'active' | 'suspended';
  avatarKey?: string | null;
}

interface SessionJson {
  valid: boolean;
  reason?: string;
  worker?: { id: string; fullName: string; role: string };
  branch?: { id: string; name: string; location: string };
}

function readText(body: Record<string, unknown>, field: string, max: number, required = true): string | null {
  const raw = body[field];
  if (raw === undefined || raw === null || raw === '') {
    if (required) throw new ApiError(400, 'VALIDATION_ERROR', `${field} is required.`);
    return null;
  }
  if (typeof raw !== 'string' || raw.trim().length === 0 || raw.length > max) {
    throw new ApiError(400, 'VALIDATION_ERROR', `${field} is invalid.`);
  }
  return raw.trim();
}

async function verifyWorkerPin(workerId: string, branchId: string, pin: string): Promise<void> {
  const snapshot = await callSlice2<{
    pin_hash: string;
    pin_salt: string;
    hash_algorithm: 'scrypt-v1' | 'scrypt-pepper-v1';
    failed_attempts: number;
  }>('slice2_begin_worker_pin_verification', {
    p_worker_id: workerId,
    p_branch_id: branchId,
    p_rate_limit_max: WORKER_PIN_POLICY.rateLimitMax,
    p_rate_limit_window_seconds: WORKER_PIN_POLICY.rateLimitWindowSeconds,
  });

  const matched = await verifyWorkerPinSnapshot(branchId, pin, snapshot);
  const completion = await callSlice2<{
    verified: boolean;
    remaining_attempts: number;
    locked_until: string | null;
    retry_after_seconds: number;
  }>('slice2_complete_worker_pin_verification', {
    p_worker_id: workerId,
    p_succeeded: matched,
    p_max_failed_attempts: WORKER_PIN_POLICY.maxFailedAttempts,
    p_lockout_seconds: WORKER_PIN_POLICY.lockoutSeconds,
  });

  if (completion.verified) return;
  if (completion.locked_until) {
    const minutes = Math.ceil(Math.max(60, completion.retry_after_seconds) / 60);
    throw new ApiError(429, 'PIN_LOCKED_OUT', `Too many incorrect PIN attempts. Try again in ${minutes} minutes.`, {
      headers: { 'Retry-After': String(completion.retry_after_seconds) },
    });
  }
  const left = completion.remaining_attempts;
  throw new ApiError(403, 'PIN_INVALID', `Incorrect PIN · ${left} attempt${left === 1 ? '' : 's'} left`);
}

/**
 * Finds who owns this PIN: an active assistant manager of the branch (who may
 * approve at their own till) or the store's manager. Failures count against every
 * candidate so the PIN cannot be guessed; only the match is cleared.
 */
async function findApprover(
  storeId: string,
  branchId: string,
  pin: string
): Promise<{ id: string; name: string; role: 'Assistant Manager' | 'Manager' }> {
  type Snapshot = { pin_hash: string; pin_salt: string; hash_algorithm: 'scrypt-v1' | 'scrypt-pepper-v1'; failed_attempts: number };
  const staff = (await callSlice2<StaffEntry[]>('slice2_list_terminal_staff', { p_branch_id: branchId })) ?? [];
  const assistants = staff.filter(
    (s) => s.role === 'assistant_manager' && s.status === 'active'
  );

  const tried: string[] = [];
  for (const a of assistants) {
    let snapshot: Snapshot;
    try {
      snapshot = await callSlice2<Snapshot>('slice2_begin_worker_pin_verification', {
        p_worker_id: a.workerId,
        p_branch_id: branchId,
        p_rate_limit_max: WORKER_PIN_POLICY.rateLimitMax,
        p_rate_limit_window_seconds: WORKER_PIN_POLICY.rateLimitWindowSeconds,
      });
    } catch {
      continue; // locked out or no PIN: cannot approve
    }
    if (await verifyWorkerPinSnapshot(branchId, pin, snapshot)) {
      await callSlice2('slice2_complete_worker_pin_verification', {
        p_worker_id: a.workerId,
        p_succeeded: true,
        p_max_failed_attempts: WORKER_PIN_POLICY.maxFailedAttempts,
        p_lockout_seconds: WORKER_PIN_POLICY.lockoutSeconds,
      });
      return { id: a.workerId, name: a.fullName, role: 'Assistant Manager' };
    }
    tried.push(a.workerId);
  }

  // Store owner (manager) PIN
  const { data: store } = await createSupabaseAdminClient()
    .from('stores')
    .select('owner_manager_id')
    .eq('id', storeId)
    .maybeSingle();
  const ownerId = typeof store?.owner_manager_id === 'string' ? store.owner_manager_id : null;
  const repo = createSupabaseFoundationRepository();
  let managerChecked = false;
  if (ownerId) {
    try {
      const snap = await repo.beginManagerPinVerification(ownerId, { rateLimitMax: 8, rateLimitWindowSeconds: 60 });
      managerChecked = true;
      if (await verifyManagerPinSnapshot(ownerId, pin, snap)) {
        await repo.completeManagerPinVerification(ownerId, { succeeded: true, maxFailedAttempts: 5, lockoutSeconds: 900 });
        const { data: mgr } = await createSupabaseAdminClient()
          .from('managers')
          .select('display_name')
          .eq('id', ownerId)
          .maybeSingle();
        return { id: ownerId, name: typeof mgr?.display_name === 'string' ? mgr.display_name : 'Manager', role: 'Manager' };
      }
    } catch {
      // manager PIN not set or locked: fall through
    }
  }

  // No match: record a failure against every candidate that was checked.
  await Promise.all([
    ...tried.map((id) =>
      callSlice2('slice2_complete_worker_pin_verification', {
        p_worker_id: id,
        p_succeeded: false,
        p_max_failed_attempts: WORKER_PIN_POLICY.maxFailedAttempts,
        p_lockout_seconds: WORKER_PIN_POLICY.lockoutSeconds,
      }).catch(() => undefined)
    ),
    ...(ownerId && managerChecked
      ? [repo.completeManagerPinVerification(ownerId, { succeeded: false, maxFailedAttempts: 5, lockoutSeconds: 900 }).catch(() => undefined)]
      : []),
  ]);
  throw new ApiError(403, 'PIN_INVALID', 'That PIN does not belong to an assistant manager or the manager.');
}

export default withApiHandler(
  {
    allowedMethods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: [...SLICE2_ALLOWED_HEADERS],
  },
  async (req, res) => {
    const action = readRouteAction(req as AuthRequest, ACTIONS);
    const method = (req.method ?? 'GET').toUpperCase();
    const caller = clientFingerprint(req);

    if (action === 'avatar-options') {
      if (method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
      const session = await callSlice2<SessionJson & { store?: { id: string } }>('slice2_get_worker_session', {
        p_token_hash: readWorkerSessionHash(req),
      });
      if (!session?.valid || !session.store) {
        throw new ApiError(401, 'WORKER_SESSION_ENDED', 'Your session has ended. Sign in again.');
      }
      const taken = (await callSlice2<string[]>('slice2_taken_worker_avatars', { p_store_id: session.store.id })) ?? [];
      res.status(200).json({ ok: true, options: workerAvatarOptions(taken) });
      return;
    }

    if (action === 'snapshot') {
      if (method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
      const { actor, storeId } = await requireWorkerActor(readWorkerSessionHash(req));
      const snapshot = await readStoreSnapshot(actor, storeId, (req as AuthRequest).query?.version);
      res.status(200).json({ ok: true, snapshot });
      return;
    }

    if (action === 'op') {
      if (method !== 'POST') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');
      const sessionHash = readWorkerSessionHash(req);
      const opBody = requirePlainObject(readJsonBody(req, { maxBytes: STORE_OP_MAX_BYTES }));
      const { actor, storeId } = await requireWorkerActor(sessionHash);
      const approver = readApprovalToken(opBody.approvalToken, sessionHash);
      const result = await applyStoreOp(actor, approver, { ...opBody, storeId });
      res.status(200).json({ ok: true, result });
      return;
    }

    if (action === 'session') {
      if (method !== 'GET') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use GET.');
      const session = await callSlice2<SessionJson>('slice2_get_worker_session', {
        p_token_hash: readWorkerSessionHash(req),
      });
      res.status(200).json({ ok: true, session });
      return;
    }

    if (method !== 'POST') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');

    if (action === 'signout') {
      const result = await callSlice2<{ revoked: boolean }>('slice2_revoke_worker_session', {
        p_token_hash: readWorkerSessionHash(req),
      });
      res.status(200).json({ ok: true, revoked: Boolean(result?.revoked) });
      return;
    }

    const body = requirePlainObject(readJsonBody(req, { maxBytes: 2048 }));

    if (action === 'lookup') {
      await enforceRateLimit(`terminal:lookup:${caller}`, 30, 600);
      const shopName = readText(body, 'shopName', 120)!;
      const location = readText(body, 'location', 200)!;
      const managerName = readText(body, 'managerName', 120, false);

      const found = await callSlice2<{
        status: 'found' | 'not_found' | 'needs_manager_name' | 'ambiguous';
        branch?: { branchId: string; branchName: string; location: string; storeId: string; storeName: string };
      }>('slice2_find_terminal_branch', {
        p_shop_name: shopName,
        p_location: location,
        p_manager_name: managerName,
      });

      if (found.status !== 'found' || !found.branch) {
        res.status(200).json({ ok: true, status: found.status });
        return;
      }

      const staff = await callSlice2<StaffEntry[]>('slice2_list_terminal_staff', {
        p_branch_id: found.branch.branchId,
      });
      res.status(200).json({ ok: true, status: 'found', branch: found.branch, staff: staff ?? [] });
      return;
    }

    if (action === 'signin') {
      await enforceRateLimit(`terminal:signin:${caller}`, 20, 60);
      const branchId = validateUuid(body.branchId, 'branchId');
      const workerId = validateUuid(body.workerId, 'workerId');
      const pin = validateFourDigitPin(body.pin);

      await verifyWorkerPin(workerId, branchId, pin);

      const token = newOpaqueToken();
      const session = await callSlice2<SessionJson>('slice2_create_worker_session', {
        p_worker_id: workerId,
        p_token_hash: sha256Hex(`worker-session:${token}`),
        p_device_label: cleanDeviceLabel(body.deviceLabel),
        p_ttl_seconds: WORKER_PIN_POLICY.sessionTtlSeconds,
      });
      res.status(200).json({ ok: true, token, session });
      return;
    }

    if (action === 'avatar') {
      const avatarKey = typeof body.avatarKey === 'string' ? body.avatarKey : '';
      if (!/^(w[1-5]|g:[0-9]{1,6})$/.test(avatarKey)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Pick one of the icons.');
      }
      const session = await callSlice2<SessionJson>('slice2_get_worker_session', {
        p_token_hash: readWorkerSessionHash(req),
      });
      if (!session?.valid || !session.worker) {
        throw new ApiError(401, 'WORKER_SESSION_ENDED', 'Your session has ended. Sign in again.');
      }
      const result = await callSlice2<{ avatarKey: string }>('slice2_set_worker_avatar', {
        p_worker_id: session.worker.id,
        p_avatar_key: avatarKey,
      });
      res.status(200).json({ ok: true, avatarKey: result.avatarKey });
      return;
    }

    if (action === 'approve') {
      await enforceRateLimit(`terminal:approve:${caller}`, 20, 60);
      const pin = validateFourDigitPin(body.pin);
      const session = await callSlice2<SessionJson & { store?: { id: string } }>('slice2_get_worker_session', {
        p_token_hash: readWorkerSessionHash(req),
      });
      if (!session?.valid || !session.worker || !session.branch || !session.store) {
        throw new ApiError(401, 'WORKER_SESSION_ENDED', 'Your session has ended. Sign in again.');
      }
      const approver = await findApprover(session.store.id, session.branch.id, pin);
      const approvalToken = issueApprovalToken(
        {
          type: approver.role === 'Manager' ? 'manager' : 'assistant_manager',
          id: approver.id,
          name: approver.name,
          ...(approver.role === 'Manager' ? {} : { branchId: session.branch.id }),
        },
        readWorkerSessionHash(req)
      );
      res.status(200).json({ ok: true, approver, approvalToken });
      return;
    }

    // action === 'unlock': same worker re-enters PIN on the lock screen
    await enforceRateLimit(`terminal:unlock:${caller}`, 20, 60);
    const pin = validateFourDigitPin(body.pin);
    const session = await callSlice2<SessionJson>('slice2_get_worker_session', {
      p_token_hash: readWorkerSessionHash(req),
    });
    if (!session?.valid || !session.worker || !session.branch) {
      throw new ApiError(401, 'WORKER_SESSION_ENDED', 'Your session has ended. Pick your name and sign in again.');
    }
    await verifyWorkerPin(session.worker.id, session.branch.id, pin);
    res.status(200).json({ ok: true, session });
  }
);
