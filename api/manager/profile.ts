import { withApiHandler } from '../_lib/errors.ts';
import { createSupabaseFoundationRepository } from '../_lib/dataAccess.ts';
import { createManagerService, SLICE1_ALLOWED_HEADERS } from '../_lib/managerService.ts';
import { requireAuthenticatedManager } from '../_lib/supabaseAuth.ts';
import { readJsonBody } from '../_lib/validation.ts';

const repo = createSupabaseFoundationRepository();
const managerService = createManagerService(repo);

/**
 * Authenticated manager self-profile endpoint (Vercel + Express parity).
 *
 * - `GET`: loads the caller's own `public.managers` row.
 * - `PUT` / `PATCH`: updates only `displayName` and optional `phone`; `id`,
 *   `email`, and `authProvider` are always derived from the verified JWT.
 */
export default withApiHandler(
  {
    allowedMethods: ['GET', 'PUT', 'PATCH', 'OPTIONS'],
    allowedHeaders: SLICE1_ALLOWED_HEADERS,
  },
  async (req, res) => {
    const user = await requireAuthenticatedManager(req);
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'GET') {
      const profile = await repo.getManagerProfile(user.id);
      res.status(200).json({
        ok: true,
        user,
        profile,
      });
      return;
    }

    const rawBody = readJsonBody(req, { maxBytes: 4096 });
    const profile = await managerService.saveProfile(user, rawBody);

    res.status(200).json({
      ok: true,
      profile,
    });
  }
);
