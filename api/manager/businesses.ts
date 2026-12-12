import { withApiHandler } from '../_lib/errors.ts';
import { createManagerService, SLICE1_ALLOWED_HEADERS } from '../_lib/managerService.ts';
import {
  requireAuthenticatedManager,
  requireIdempotencyKey,
} from '../_lib/supabaseAuth.ts';
import { readJsonBody } from '../_lib/validation.ts';

const managerService = createManagerService();

/**
 * Authenticated multi-business collection endpoint (Vercel + Express parity).
 *
 * - `GET`: lists businesses and active memberships for the verified manager.
 * - `POST`: requires `Idempotency-Key` and atomically creates a new business,
 *   owner membership, audit log, and durable idempotency record.
 */
export default withApiHandler(
  {
    allowedMethods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: SLICE1_ALLOWED_HEADERS,
  },
  async (req, res) => {
    const user = await requireAuthenticatedManager(req);
    const method = (req.method ?? 'GET').toUpperCase();

    if (method === 'GET') {
      const { businesses, memberships } = await managerService.listBusinesses(user);
      res.status(200).json({
        ok: true,
        businesses,
        memberships,
      });
      return;
    }

    const idempotencyKey = requireIdempotencyKey(req);
    const rawBody = readJsonBody(req, { maxBytes: 4096 });
    const result = await managerService.createBusiness(user, rawBody, idempotencyKey);

    res.status(result.replayed ? 200 : 201).json({
      ok: true,
      replayed: result.replayed,
      business: result.business,
    });
  }
);
