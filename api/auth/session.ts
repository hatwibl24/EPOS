import { withApiHandler } from '../_lib/errors.ts';
import {
  BACKEND_MODE,
  getBackendCapabilities,
  requireAuthenticatedManager,
} from '../_lib/supabaseAuth.ts';
import {
  assertNoClientPrivilegeFields,
  assertNoSecretFields,
  readJsonBody,
  rejectUnknownKeys,
  requirePlainObject,
  validateEnum,
} from '../_lib/validation.ts';

/**
 * Protected manager session verification endpoint (Vercel + Express parity).
 *
 * - Verifies the Supabase access token from `Authorization: Bearer <token>`
 *   remotely via `auth.getUser(token)` (`GET /auth/v1/user`), which checks
 *   signature, expiry, user existence, and backing `auth.sessions` row
 *   presence when `session_id` is present (not a per-JWT denylist).
 * - Requires a server-confirmed email timestamp (`user.email_confirmed_at`).
 * - Rejects any client-supplied role, ownership, permission, or secret fields.
 * - Never trusts CORS as authentication.
 */
export default withApiHandler(
  { allowedMethods: ['GET', 'POST', 'OPTIONS'] },
  async (req, res) => {
    const user = await requireAuthenticatedManager(req);

    if ((req.method ?? 'GET').toUpperCase() === 'POST') {
      const rawBody = readJsonBody(req, { allowEmpty: true, maxBytes: 4096 });
      const body = requirePlainObject(rawBody);
      assertNoClientPrivilegeFields(body);
      assertNoSecretFields(body);
      rejectUnknownKeys(body, ['action']);
      if ('action' in body) {
        validateEnum(body.action, ['verify'] as const, 'action');
      }
    }

    res.status(200).json({
      ok: true,
      authenticated: true,
      user,
      backendMode: BACKEND_MODE,
      capabilities: getBackendCapabilities(),
    });
  }
);
