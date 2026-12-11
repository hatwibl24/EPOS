import { withApiHandler } from '../_lib/errors.ts';
import { applySecurityHeaders } from '../_lib/httpSecurity.ts';
import {
  createManagerService,
  RecoverableOnboardingError,
  SLICE1_ALLOWED_HEADERS,
} from '../_lib/managerService.ts';
import {
  extractIdempotencyKey,
  requireAuthenticatedManager,
} from '../_lib/supabaseAuth.ts';
import { readJsonBody } from '../_lib/validation.ts';

const managerService = createManagerService();

/**
 * Idempotent, safely recoverable initial manager onboarding endpoint
 * (Vercel + Express parity).
 *
 * Creates or resumes the manager profile, initial business, owner membership
 * (via Slice 0C DB trigger), initial store, primary branch, and any optional
 * extra branches without accepting client-supplied IDs, roles, or PINs.
 */
export default withApiHandler(
  {
    allowedMethods: ['POST', 'OPTIONS'],
    allowedHeaders: SLICE1_ALLOWED_HEADERS,
  },
  async (req, res) => {
    const user = await requireAuthenticatedManager(req);
    const idempotencyKey = extractIdempotencyKey(req);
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
