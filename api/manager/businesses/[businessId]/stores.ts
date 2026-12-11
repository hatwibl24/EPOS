import { withApiHandler } from '../../../_lib/errors.ts';
import {
  createManagerService,
  readRouteUuidParam,
  SLICE1_ALLOWED_HEADERS,
} from '../../../_lib/managerService.ts';
import {
  extractIdempotencyKey,
  requireAuthenticatedManager,
} from '../../../_lib/supabaseAuth.ts';
import { readJsonBody } from '../../../_lib/validation.ts';

const managerService = createManagerService();

/**
 * Authenticated business-scoped stores endpoint (Vercel + Express parity).
 *
 * - `GET`: lists stores inside `businessId` for an active business member.
 * - `POST`: creates a new store (and optional `primaryBranch`) inside an active
 *   business where the verified manager holds the `owner` role.
 */
export default withApiHandler(
  {
    allowedMethods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: SLICE1_ALLOWED_HEADERS,
  },
  async (req, res) => {
    const user = await requireAuthenticatedManager(req);
    const businessId = readRouteUuidParam(req, 'businessId');
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'GET') {
      const stores = await managerService.listStores(user, businessId);
      res.status(200).json({
        ok: true,
        businessId,
        stores,
      });
      return;
    }

    const idempotencyKey = extractIdempotencyKey(req);
    const rawBody = readJsonBody(req, { maxBytes: 8192 });
    const result = await managerService.createStore(
      user,
      businessId,
      rawBody,
      idempotencyKey
    );

    res.status(result.replayed ? 200 : 201).json({
      ok: true,
      replayed: result.replayed,
      store: result.store,
    });
  }
);
