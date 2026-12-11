import {
  applySecurityHeaders,
  enforceApiSecurity,
  type ApiRequest,
  type ApiResponse,
  type ApiSecurityOptions,
  type ApiSecurityResult,
} from './httpSecurity.ts';

export interface ValidationIssue {
  field: string;
  message: string;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: ValidationIssue[];
  public readonly headers?: Record<string, string>;

  constructor(
    status: number,
    code: string,
    message: string,
    options?: {
      details?: ValidationIssue[];
      headers?: Record<string, string>;
    }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = options?.details;
    this.headers = options?.headers;
  }
}

/**
 * Serializes API failures cleanly without exposing stack traces, credentials,
 * tokens, or internal SDK error strings.
 */
export function sendApiError(res: ApiResponse, error: unknown): void {
  applySecurityHeaders(res);

  if (error instanceof ApiError) {
    if (error.headers) {
      for (const [name, value] of Object.entries(error.headers)) {
        res.setHeader(name, value);
      }
    }
    res.status(error.status).json({
      ok: false,
      code: error.code,
      error: error.message,
      ...(error.details && error.details.length > 0
        ? { details: error.details }
        : {}),
    });
    return;
  }

  console.error('[api] Unhandled server error');
  res.status(500).json({
    ok: false,
    code: 'INTERNAL_ERROR',
    error: 'An unexpected server error occurred.',
  });
}

export interface ApiHandlerContext {
  security: ApiSecurityResult;
}

/**
 * Wraps Vercel serverless and Express API handlers with Slice 0A HTTP security
 * enforcement (origin allowlist, defensive headers, preflight, method gating)
 * and structured error serialization.
 */
export function withApiHandler(
  options: ApiSecurityOptions,
  handler: (
    req: ApiRequest,
    res: ApiResponse,
    ctx: ApiHandlerContext
  ) => Promise<void> | void
): (req: ApiRequest, res: ApiResponse) => Promise<void> {
  return async (req: ApiRequest, res: ApiResponse) => {
    try {
      const security = enforceApiSecurity(req, res, options);
      if (security.handled) {
        return;
      }
      await handler(req, res, { security });
    } catch (error) {
      sendApiError(res, error);
    }
  };
}
