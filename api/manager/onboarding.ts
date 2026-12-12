import { withApiHandler } from '../_lib/errors.ts';
import { applySecurityHeaders } from '../_lib/httpSecurity.ts';
import {
  createManagerService,
  RecoverableOnboardingError,
  SLICE1_ALLOWED_HEADERS,
} from '../_lib/managerService.ts';
import {
  requireAuthenticatedManager,
  requireIdempotencyKey,
} from '../_lib/supabaseAuth.ts';
import { readJsonBody } from '../_lib/validation.ts';

const managerService = createManagerService();

/**
 * Safely recoverable & idempotent initial manager onboarding endpoint
 * (Vercel + Express parity).
 *
 * Requires a valid `Idempotency-Key` header. Uses atomic per-entity RPC
 * persistence (with resumable forward recovery across the multi-step sequence)
 * and never accepts client-supplied IDs, roles, or PINs.
 */
export default withApiHandler(
  {
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: SLICE1_ALLOWED_HEADERS,
  },
  async (req, res) => {
    const user = await requireAuthenticatedManager(req);
    const idempotencyKey = requireIdempotencyKey(req);
    const rawBody = readJsonBody(req, { maxBytes: 32768 });

    try {
      const result = await managerService.completeOnboarding(
        user,
        rawBody,
        idempotencyKey
      );
      res.status(result.replayed ? 200 : 201).json({
        ok: true,
        ...result,
      });
    } catch (error) {
      if (error instanceof RecoverableOnboardingError) {
        applySecurityHeaders(res);
        if (error.headers) {
          for (const [name, value] of Object.entries(error.headers)) {
            res.setHeader(name, value);
          }
        }
        res.status(error.status).json({
          ok: false,
          code: error.code,
          error: error.message,
          retryable: error.retryable,
          recovery: error.recovery,
          ...(error.details && error.details.length > 0
            ? { details: error.details }
            : {}),
        });
        return;
      }
      throw error;
    }
  }
);
