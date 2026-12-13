import { withApiHandler } from '../_lib/errors.ts';
import { createManagerService, SLICE1_ALLOWED_HEADERS } from '../_lib/managerService.ts';
import { requireAuthenticatedManager } from '../_lib/supabaseAuth.ts';
import {
  callSlice2,
  isDeviceVerificationRequired,
  isManagerDeviceTrusted,
  SLICE2_ALLOWED_HEADERS,
} from '../_lib/slice2Service.ts';

const managerService = createManagerService();

/**
 * Authoritative manager workspace snapshot endpoint (Vercel + Express parity).
 *
 * Returns the authenticated manager's server-verified profile, active business
 * memberships, businesses, stores, and branches derived solely from the
 * verified Supabase JWT (`auth.getUser(token)`).
 */
export default withApiHandler(
  {
    allowedMethods: ['GET', 'OPTIONS'],
    allowedHeaders: [...new Set([...SLICE1_ALLOWED_HEADERS, ...SLICE2_ALLOWED_HEADERS])],
  },
  async (req, res) => {
    const user = await requireAuthenticatedManager(req);

    // New-device approval: when enforcement is on, an unapproved device gets
    // a 403 DEVICE_NOT_VERIFIED and the app asks for the emailed 6-digit code.
    const deviceTrusted = await isManagerDeviceTrusted(user.id, req).catch(() => false);
    if (isDeviceVerificationRequired() && !deviceTrusted) {
      res.status(403).json({
        ok: false,
        code: 'DEVICE_NOT_VERIFIED',
        error: 'This device has not been approved yet. Enter the 6-digit code we email you to continue.',
      });
      return;
    }

    const workspace = await managerService.getWorkspace(user);

    // Staff now live in the database: include them per store.
    const staffByStore: Record<string, unknown[]> = {};
    const stores = Array.isArray((workspace as { stores?: unknown }).stores)
      ? ((workspace as { stores: Array<{ id: string }> }).stores)
      : [];
    await Promise.all(
      stores.map(async (store) => {
        try {
          staffByStore[store.id] =
            (await callSlice2<unknown[]>('slice2_list_workers', {
              p_manager_id: user.id,
              p_store_id: store.id,
            })) ?? [];
        } catch {
          staffByStore[store.id] = [];
        }
      })
    );

    const managerAvatar = await callSlice2<{ avatarKey: string | null } | null>('slice2_get_manager_avatar', {
      p_manager_id: user.id,
    }).catch(() => null);

    res.status(200).json({
      ok: true,
      user,
      ...workspace,
      staffByStore,
      managerAvatarKey: managerAvatar?.avatarKey ?? null,
      deviceTrusted,
      deviceVerificationRequired: isDeviceVerificationRequired(),
    });
  }
);
