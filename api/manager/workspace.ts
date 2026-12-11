import { withApiHandler } from '../_lib/errors.ts';
import { createManagerService, SLICE1_ALLOWED_HEADERS } from '../_lib/managerService.ts';
import { requireAuthenticatedManager } from '../_lib/supabaseAuth.ts';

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
    allowedHeaders: SLICE1_ALLOWED_HEADERS,
  },
  async (req, res) => {
    const user = await requireAuthenticatedManager(req);
    const workspace = await managerService.getWorkspace(user);

    res.status(200).json({
      ok: true,
      user,
      ...workspace,
    });
  }
);
