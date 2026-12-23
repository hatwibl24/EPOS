import { ApiError, withApiHandler } from '../../_lib/errors.ts';
import {
  createSupabaseAdminClient,
  requireAuthenticatedManager,
  type AuthRequest,
} from '../../_lib/supabaseAuth.ts';
import {
  callSlice2,
  cleanDeviceLabel,
  createPublicAuthClient,
  enforceRateLimit,
  hashWorkerPin,
  isDeviceVerificationRequired,
  isManagerDeviceTrusted,
  readDeviceTokenHash,
  readQueryUuid,
  readRouteAction,
  requireTrustedManagerDevice,
  SLICE2_ALLOWED_HEADERS,
  trustManagerDevice,
} from '../../_lib/slice2Service.ts';
import { readJsonBody, requirePlainObject, validateUuid } from '../../_lib/validation.ts';
import { applyStoreOp, readStoreSnapshot, STORE_OP_MAX_BYTES, type StoreActor } from '../../_lib/storeOps.ts';

/**
 * Manager account endpoints (one serverless function, routed by action):
 *
 * Devices (new-device approval with an emailed 6-digit code)
 *   GET  device-status            -> { required, trusted }
 *   POST device-code              -> emails a 6-digit code to the manager
 *   POST device-verify {code}     -> trusts this device
 *   POST device-bootstrap         -> trusts the sign-up device of a brand-new account
 *   GET  devices                  -> approved devices
 *   POST device-revoke {deviceId}
 * Email
 *   POST email-sync               -> copy the email Supabase Auth confirmed
 *   POST discard-unregistered     -> "Sign in with Google" with no EPOS account:
 *                                    delete the empty login Google just created
 * Staff
 *   GET  staff-list?storeId=
 *   POST staff-create {branchId, fullName, role, contact?, pin}
 *   POST staff-update {workerId, fullName?, role?, status?, contact?}
 *   POST staff-pin    {workerId, pin}
 */

const ACTIONS = [
  'device-status',
  'device-code',
  'device-verify',
  'device-bootstrap',
  'devices',
  'device-revoke',
  'email-sync',
  'discard-unregistered',
  'avatar',
  'staff-list',
  'staff-create',
  'staff-update',
  'staff-pin',
  'store-op',
  'store-snapshot',
] as const;

const GET_ACTIONS = new Set(['device-status', 'devices', 'staff-list', 'store-snapshot']);

function optionalText(body: Record<string, unknown>, field: string, max: number): string | null {
  const raw = body[field];
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || raw.length > max) {
    throw new ApiError(400, 'VALIDATION_ERROR', `${field} is invalid.`);
  }
  return raw;
}

function readRole(raw: unknown, required: boolean): 'cashier' | 'assistant_manager' | null {
  if (raw === undefined || raw === null) {
    if (required) throw new ApiError(400, 'VALIDATION_ERROR', 'role is required.');
    return null;
  }
  if (raw !== 'cashier' && raw !== 'assistant_manager') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'role must be cashier or assistant_manager.');
  }
  return raw;
}

export default withApiHandler(
  {
    allowedMethods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: [...SLICE2_ALLOWED_HEADERS],
  },
  async (req, res) => {
    const action = readRouteAction(req as AuthRequest, ACTIONS);
    const method = (req.method ?? 'GET').toUpperCase();
    const expected = GET_ACTIONS.has(action) ? 'GET' : 'POST';
    if (method !== expected) throw new ApiError(405, 'METHOD_NOT_ALLOWED', `Use ${expected}.`);

    const identity = await requireAuthenticatedManager(req as AuthRequest);

    // ---------------------------------------------------------------- devices
    if (action === 'device-status') {
      const trusted = await isManagerDeviceTrusted(identity.id, req);
      res.status(200).json({
        ok: true,
        required: isDeviceVerificationRequired(),
        trusted,
        hasDeviceToken: readDeviceTokenHash(req) !== null,
      });
      return;
    }

    if (action === 'device-code') {
      await enforceRateLimit(`manager:device-code:${identity.id}`, 5, 600);
      const { error } = await createPublicAuthClient().auth.signInWithOtp({
        email: identity.email,
        options: { shouldCreateUser: false },
      });
      if (error) {
        const status = typeof error.status === 'number' ? error.status : 0;
        if (status === 429) {
          throw new ApiError(429, 'RATE_LIMITED', 'A code was sent very recently. Wait a minute, then ask for a new one.');
        }
        throw new ApiError(503, 'EMAIL_UNAVAILABLE', 'We could not send the code right now. Try again shortly.');
      }
      res.status(200).json({ ok: true, sentTo: identity.email });
      return;
    }

    if (action === 'device-verify') {
      await enforceRateLimit(`manager:device-verify:${identity.id}`, 10, 600);
      const body = requirePlainObject(readJsonBody(req, { maxBytes: 1024 }));
      const code = typeof body.code === 'string' ? body.code.replace(/\D/g, '') : '';
      if (code.length !== 6) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Enter the 6-digit code from your email.');
      }
      const { error } = await createPublicAuthClient().auth.verifyOtp({
        email: identity.email,
        token: code,
        type: 'email',
      });
      if (error) {
        throw new ApiError(400, 'CODE_INVALID', 'That code is wrong or has expired. Check the latest email or send a new code.');
      }
      await trustManagerDevice(identity, req, cleanDeviceLabel(body.deviceLabel));
      res.status(200).json({ ok: true, trusted: true });
      return;
    }

    if (action === 'device-bootstrap') {
      // A brand-new account (created in the last 24h, no approved devices yet)
      // trusts the device it signed up on: its email was just verified there.
      const body = requirePlainObject(readJsonBody(req, { maxBytes: 1024 }));
      const devices = await callSlice2<unknown[]>('slice2_list_manager_devices', { p_manager_id: identity.id });
      const { data, error } = await createSupabaseAdminClient().auth.admin.getUserById(identity.id);
      const createdAt = data?.user?.created_at ? Date.parse(data.user.created_at) : Number.NaN;
      const isFresh = !error && Number.isFinite(createdAt) && Date.now() - createdAt < 24 * 60 * 60 * 1000;
      if ((devices?.length ?? 0) > 0 || !isFresh) {
        throw new ApiError(403, 'DEVICE_NOT_VERIFIED', 'Approve this device with the 6-digit code we email you.');
      }
      await trustManagerDevice(identity, req, cleanDeviceLabel(body.deviceLabel));
      res.status(200).json({ ok: true, trusted: true });
      return;
    }

    if (action === 'discard-unregistered') {
      // Only deletes a login that is Google-only, brand new (< 1 hour) and has
      // no manager profile: i.e. the account Supabase auto-created when someone
      // without an EPOS account pressed "Sign in with Google".
      const admin = createSupabaseAdminClient();
      const { data: profile } = await admin.from('managers').select('id').eq('id', identity.id).maybeSingle();
      if (profile) {
        res.status(200).json({ ok: true, deleted: false, reason: 'has_account' });
        return;
      }
      const { data, error } = await admin.auth.admin.getUserById(identity.id);
      const user = data?.user;
      const providers = Array.isArray(user?.app_metadata?.providers)
        ? (user.app_metadata.providers as unknown[]).filter((p): p is string => typeof p === 'string')
        : [];
      const createdAt = user?.created_at ? Date.parse(user.created_at) : Number.NaN;
      const isFreshGoogleOnly =
        !error &&
        providers.length > 0 &&
        providers.every((p) => p === 'google') &&
        Number.isFinite(createdAt) &&
        Date.now() - createdAt < 60 * 60 * 1000;
      if (!isFreshGoogleOnly) {
        res.status(200).json({ ok: true, deleted: false, reason: 'not_fresh_google' });
        return;
      }
      const { error: delError } = await admin.auth.admin.deleteUser(identity.id);
      res.status(200).json({ ok: true, deleted: !delError });
      return;
    }

    // Everything below requires an approved device (when enforcement is on).
    if (action === 'avatar') {
      await requireTrustedManagerDevice(identity, req);
      const body = requirePlainObject(readJsonBody(req, { maxBytes: 256 }));
      const avatarKey = typeof body.avatarKey === 'string' ? body.avatarKey : '';
      if (!/^(m[1-3]|w[1-5]|g:[0-9]{1,6})$/.test(avatarKey)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Pick one of the icons.');
      }
      const result = await callSlice2<{ avatarKey: string }>('slice2_set_manager_avatar', {
        p_manager_id: identity.id,
        p_avatar_key: avatarKey,
      });
      res.status(200).json({ ok: true, avatarKey: result.avatarKey });
      return;
    }

    await requireTrustedManagerDevice(identity, req);

    if (action === 'store-op' || action === 'store-snapshot') {
      const { data: profile } = await createSupabaseAdminClient()
        .from('managers')
        .select('display_name')
        .eq('id', identity.id)
        .maybeSingle();
      const actor: StoreActor = {
        type: 'manager',
        id: identity.id,
        name: typeof profile?.display_name === 'string' ? profile.display_name : 'Manager',
      };
      if (action === 'store-snapshot') {
        const query = (req as AuthRequest).query;
        const snapshot = await readStoreSnapshot(actor, readQueryUuid(req as AuthRequest, 'storeId'), query?.version);
        res.status(200).json({ ok: true, snapshot });
        return;
      }
      const opBody = requirePlainObject(readJsonBody(req, { maxBytes: STORE_OP_MAX_BYTES }));
      res.status(200).json({ ok: true, result: await applyStoreOp(actor, null, opBody) });
      return;
    }

    if (action === 'devices') {
      const devices = await callSlice2<unknown[]>('slice2_list_manager_devices', { p_manager_id: identity.id });
      res.status(200).json({ ok: true, devices: devices ?? [] });
      return;
    }

    if (action === 'device-revoke') {
      const body = requirePlainObject(readJsonBody(req, { maxBytes: 512 }));
      await callSlice2('slice2_revoke_manager_device', {
        p_manager_id: identity.id,
        p_device_id: validateUuid(body.deviceId, 'deviceId'),
      });
      res.status(200).json({ ok: true, revoked: true });
      return;
    }

    // ------------------------------------------------------------------ email
    if (action === 'email-sync') {
      const result = await callSlice2<{ email: string; changed: boolean }>('slice2_sync_manager_email', {
        p_manager_id: identity.id,
      });
      res.status(200).json({ ok: true, ...result });
      return;
    }

    // ------------------------------------------------------------------ staff
    if (action === 'staff-list') {
      const staff = await callSlice2<unknown[]>('slice2_list_workers', {
        p_manager_id: identity.id,
        p_store_id: readQueryUuid(req as AuthRequest, 'storeId'),
      });
      res.status(200).json({ ok: true, staff: staff ?? [] });
      return;
    }

    const body = requirePlainObject(readJsonBody(req, { maxBytes: 2048 }));

    if (action === 'staff-create') {
      const branchId = validateUuid(body.branchId, 'branchId');
      const fullName = optionalText(body, 'fullName', 120);
      if (!fullName || !fullName.trim()) throw new ApiError(400, 'VALIDATION_ERROR', 'fullName is required.');
      const hashed = await hashWorkerPin(branchId, String(body.pin ?? ''));
      const worker = await callSlice2('slice2_create_worker', {
        p_manager_id: identity.id,
        p_branch_id: branchId,
        p_full_name: fullName,
        p_role: readRole(body.role, true),
        p_contact: optionalText(body, 'contact', 160),
        p_pin_hash: hashed.pinHash,
        p_pin_salt: hashed.pinSalt,
        p_hash_algorithm: hashed.hashAlgorithm,
      });
      res.status(201).json({ ok: true, worker });
      return;
    }

    const workerId = validateUuid(body.workerId, 'workerId');

    if (action === 'staff-update') {
      const status = body.status;
      if (status !== undefined && status !== 'active' && status !== 'suspended' && status !== 'archived') {
        throw new ApiError(400, 'VALIDATION_ERROR', 'status must be active, suspended or archived.');
      }
      const worker = await callSlice2('slice2_update_worker', {
        p_manager_id: identity.id,
        p_worker_id: workerId,
        p_full_name: optionalText(body, 'fullName', 120),
        p_role: readRole(body.role, false),
        p_status: status ?? null,
        p_contact: optionalText(body, 'contact', 160),
      });
      res.status(200).json({ ok: true, worker });
      return;
    }

    // staff-pin: hash is scoped to the worker's branch, read server-side
    const { data: row, error } = await createSupabaseAdminClient()
      .from('workers')
      .select('branch_id')
      .eq('id', workerId)
      .maybeSingle();
    if (error || !row?.branch_id) {
      throw new ApiError(404, 'NOT_FOUND', 'Staff member not found.');
    }
    const hashed = await hashWorkerPin(String(row.branch_id), String(body.pin ?? ''));
    await callSlice2('slice2_set_worker_pin', {
      p_manager_id: identity.id,
      p_worker_id: workerId,
      p_pin_hash: hashed.pinHash,
      p_pin_salt: hashed.pinSalt,
      p_hash_algorithm: hashed.hashAlgorithm,
    });
    res.status(200).json({ ok: true, updated: true });
  }
);
