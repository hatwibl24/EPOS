import { withApiHandler } from '../../../../../_lib/errors.ts';
import {
  createManagerService,
  readRouteUuidParam,
  SLICE1_ALLOWED_HEADERS,
} from '../../../../../_lib/managerService.ts';
import {
  requireAuthenticatedManager,
  requireIdempotencyKey,
} from '../../../../../_lib/supabaseAuth.ts';
import { readJsonBody } from '../../../../../_lib/validation.ts';

const managerService = createManagerService();

/**
 * Authenticated store-scoped branches endpoint (Vercel + Express parity).
 *
 * - `GET`: lists branches for `(businessId, storeId)` when the verified manager
 *   holds an active membership in `businessId` and the store belongs to it.
 * - `POST`: requires `Idempotency-Key` and atomically creates a new branch,
 *   audit log, and durable idempotency record inside an active store owned by
 *   the caller.
 */
export default withApiHandler(
  {
    allowedMethods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: SLICE1_ALLOWED_HEADERS,
  },
  async (req, res) => {
    const user = await requireAuthenticatedManager(req);
    const businessId = readRouteUuidParam(req, 'businessId');
    const storeId = readRouteUuidParam(req, 'storeId');
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'GET') {
      const branches = await managerService.listBranches(user, businessId, storeId);
      res.status(200).json({
        ok: true,
        businessId,
        storeId,
        branches,
      });
      return;
    }

    const idempotencyKey = requireIdempotencyKey(req);
    const rawBody = readJsonBody(req, { maxBytes: 8192 });
    const result = await managerService.createBranch(
      user,
      businessId,
      storeId,
      rawBody,
      idempotencyKey
    );

    res.status(result.replayed ? 200 : 201).json({
      ok: true,
      replayed: result.replayed,
      branch: result.branch,
    });
  }
);
