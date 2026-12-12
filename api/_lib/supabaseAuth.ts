import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ApiRequest } from './httpSecurity.ts';
import { ApiError } from './errors.ts';

/**
 * Trusted server-side Supabase authentication and privileged client factory
 * (Stage 4 – Slice 0C).
 *
 * Security invariants:
 * - Bearer tokens are accepted strictly via the `Authorization` header (never
 *   URL query strings), length-capped, and syntax-checked before outbound calls.
 * - Access tokens are verified remotely against Supabase Auth's `GET /user`
 *   endpoint via `auth.getUser(token)` (not decoded locally). Supabase Auth
 *   checks JWT signature, expiration (`exp`), user existence, and whether the
 *   backing `auth.sessions` row for the JWT's `session_id` claim still exists.
 * - Important limitation: Supabase does NOT maintain a per-JWT revocation
 *   denylist. Unexpired JWTs remain cryptographically valid until `exp`, and
 *   direct browser-to-PostgREST requests do not invoke `GET /user`. Mitigate
 *   this by configuring a short JWT expiry and routing security-critical
 *   mutations through server endpoints that call `auth.getUser(token)`.
 * - Email verification is read strictly from `user.email_confirmed_at` (never
 *   from client-mutable `user.user_metadata`).
 * - `SUPABASE_SECRET_KEY` is read exclusively in server-side code, is never
 *   sourced from `VITE_*` variables, and rejects publishable keys.
 * - Outbound Supabase URLs are pinned to HTTPS `*.supabase.*` endpoints.
 */

export const BACKEND_MODE = 'supabase-foundation' as const;

export type AuthRequest = ApiRequest & {
  url?: string;
  originalUrl?: string;
  params?: Record<string, string | undefined>;
  query?: Record<string, string | string[] | undefined>;
};

export interface BackendCapabilities {
  accessTokenVerification: boolean;
  authServerUserLookup: boolean;
  jwtDenylistRevocation: false;
  directPostgrestRevocationEnforced: false;
  serverDatabaseConfigured: boolean;
  migrationsStatus: 'applied-verified';
}

export interface VerifiedManagerIdentity {
  id: string;
  email: string;
  emailVerified: true;
  signInProvider: string | null;
  lastSignInAt: string | null;
}

const MAX_BEARER_TOKEN_LENGTH = 16_384;
const AUTH_REQUEST_TIMEOUT_MS = 8_000;
const COMPACT_JWT_PATTERN =
  /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9:_-]{16,128}$/;
const SUPABASE_HOST_PATTERN = /^[a-z0-9-]{3,63}\.supabase\.(co|in|red)$/;
const FORBIDDEN_QUERY_TOKEN_KEYS = new Set<string>([
  'token',
  'idtoken',
  'id_token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'jwt',
]);
const WWW_AUTH_REALM = 'Bearer realm="pos-api"';
const PLACEHOLDER_PATTERN = /^(your[_-]|replace[_-]|example|<.+>)/i;

function isPlaceholder(value: string): boolean {
  return PLACEHOLDER_PATTERN.test(value.trim());
}

/**
 * Validates that a configured Supabase endpoint uses HTTPS on a canonical
 * Supabase project host with no credentials, path traversal, or query string.
 */
export function assertValidSupabaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || isPlaceholder(trimmed)) {
    throw new ApiError(
      500,
      'AUTH_CONFIG_INVALID',
      'Supabase project URL configuration is invalid.'
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiError(
      500,
      'AUTH_CONFIG_INVALID',
      'Supabase project URL configuration is invalid.'
    );
  }

  if (
    parsed.protocol !== 'https:' ||
    isPlaceholder(parsed.hostname) ||
    !SUPABASE_HOST_PATTERN.test(parsed.hostname.toLowerCase()) ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.port !== '' ||
    (parsed.pathname !== '/' && parsed.pathname !== '') ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    throw new ApiError(
      500,
      'AUTH_CONFIG_INVALID',
      'Supabase project URL configuration is invalid.'
    );
  }

  return `${parsed.protocol}//${parsed.hostname.toLowerCase()}`;
}

function resolveSupabasePublicUrl(): string | null {
  const raw =
    process.env.SUPABASE_URL?.trim() ||
    process.env.VITE_SUPABASE_URL?.trim() ||
    '';
  if (!raw || isPlaceholder(raw)) return null;
  return assertValidSupabaseUrl(raw);
}

function resolveSupabaseAuthConfig(): { url: string; apiKey: string } | null {
  const url = resolveSupabasePublicUrl();
  const apiKey =
    process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    '';

  if (!url || !apiKey || isPlaceholder(apiKey)) {
    return null;
  }

  return { url, apiKey };
}

export function isSupabaseAdminConfigured(): boolean {
  const rawUrl = process.env.SUPABASE_URL?.trim() ?? '';
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim() ?? '';
  if (!rawUrl || !secretKey || isPlaceholder(rawUrl) || isPlaceholder(secretKey)) {
    return false;
  }
  if (secretKey.startsWith('sb_publishable_')) {
    return false;
  }
  try {
    assertValidSupabaseUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}

export function getBackendCapabilities(): BackendCapabilities {
  let authConfigured = false;
  try {
    authConfigured = resolveSupabaseAuthConfig() !== null;
  } catch {
    authConfigured = false;
  }

  return {
    accessTokenVerification: authConfigured,
    authServerUserLookup: authConfigured,
    jwtDenylistRevocation: false,
    directPostgrestRevocationEnforced: false,
    serverDatabaseConfigured: isSupabaseAdminConfigured(),
    migrationsStatus: 'applied-verified',
  };
}

function createTimedFetch(timeoutMs: number): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const upstreamSignal = init?.signal;

    const onUpstreamAbort = () => controller.abort();
    if (upstreamSignal) {
      if (upstreamSignal.aborted) {
        controller.abort();
      } else {
        upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
      }
    }

    try {
      return await fetch(input, {
        ...init,
        redirect: 'error',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      if (upstreamSignal) {
        upstreamSignal.removeEventListener('abort', onUpstreamAbort);
      }
    }
  };
}

function rejectUnauthorized(message: string, invalidToken = false): never {
  throw new ApiError(401, 'UNAUTHORIZED', message, {
    headers: {
      'WWW-Authenticate': invalidToken
        ? `${WWW_AUTH_REALM}, error="invalid_token"`
        : WWW_AUTH_REALM,
    },
  });
}

function assertNoQueryStringTokens(req: AuthRequest): void {
  const candidates = [req.originalUrl, req.url].filter(
    (value): value is string => typeof value === 'string' && value.includes('?')
  );
  for (const rawUrl of candidates) {
    const queryStart = rawUrl.indexOf('?');
    const params = new URLSearchParams(rawUrl.slice(queryStart + 1));
    for (const key of params.keys()) {
      if (FORBIDDEN_QUERY_TOKEN_KEYS.has(key.toLowerCase())) {
        rejectUnauthorized(
          'Authentication tokens must be sent in the Authorization header, not in query parameters.'
        );
      }
    }
  }
}

/**
 * Extracts and validates the format of a Bearer JWT from `Authorization`.
 */
export function extractBearerToken(req: AuthRequest): string {
  assertNoQueryStringTokens(req);

  const rawHeader = req.headers?.authorization ?? req.headers?.Authorization;
  if (rawHeader === undefined) {
    rejectUnauthorized('Missing Authorization Bearer token.');
  }
  if (Array.isArray(rawHeader) || typeof rawHeader !== 'string') {
    rejectUnauthorized('Invalid Authorization header.');
  }

  const trimmed = rawHeader.trim();
  if (!trimmed) {
    rejectUnauthorized('Missing Authorization Bearer token.');
  }

  const parts = trimmed.split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') {
    rejectUnauthorized('Authorization header must use the Bearer scheme.');
  }

  const token = parts[1];
  if (token.length === 0 || token.length > MAX_BEARER_TOKEN_LENGTH) {
    rejectUnauthorized('Authorization Bearer token has an invalid length.', true);
  }

  if (!COMPACT_JWT_PATTERN.test(token)) {
    rejectUnauthorized('Authorization Bearer token is malformed.', true);
  }

  return token;
}

/**
 * Reads and validates an optional `Idempotency-Key` HTTP header for retry-safe
 * write endpoints. Never accepted as a database identifier or tenant scope.
 */
export function extractIdempotencyKey(req: AuthRequest): string | null {
  const headers = req.headers;
  if (!headers) return null;

  let rawHeader: string | string[] | undefined;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'idempotency-key') {
      rawHeader = value;
      break;
    }
  }

  if (rawHeader === undefined) return null;
  if (Array.isArray(rawHeader) || typeof rawHeader !== 'string') {
    throw new ApiError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'Idempotency-Key header must be a single string value.'
    );
  }

  const trimmed = rawHeader.trim();
  if (!trimmed) return null;
  return validateIdempotencyKeyString(trimmed);
}

/**
 * Validates a caller-supplied Idempotency-Key value.
 */
export function validateIdempotencyKeyString(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    throw new ApiError(
      400,
      'MISSING_IDEMPOTENCY_KEY',
      'Idempotency-Key header is required for this operation.'
    );
  }
  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw new ApiError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'Idempotency-Key must be 16 to 128 URL-safe characters (letters, digits, :, _, -).'
    );
  }
  return trimmed;
}

/**
 * Requires a valid `Idempotency-Key` HTTP header on mutating creation endpoints.
 */
export function requireIdempotencyKey(req: AuthRequest): string {
  const key = extractIdempotencyKey(req);
  if (!key) {
    throw new ApiError(
      400,
      'MISSING_IDEMPOTENCY_KEY',
      'Idempotency-Key header is required for this operation.'
    );
  }
  return key;
}

/**
 * Verifies a Supabase access token remotely via `auth.getUser(token)`
 * (`GET /auth/v1/user`), validating signature, expiry, user record presence,
 * and backing `auth.sessions` lookup when a `session_id` claim is present.
 * Maps HTTP 403 `session_not_found` responses to HTTP 401. Does not imply a
 * global per-JWT denylist or direct PostgREST revocation prior to JWT `exp`.
 */
export async function verifySupabaseAccessToken(
  token: string
): Promise<Omit<VerifiedManagerIdentity, 'email' | 'emailVerified'> & {
  email: string | null;
  emailVerified: boolean;
}> {
  if (!token || token.length > MAX_BEARER_TOKEN_LENGTH || !COMPACT_JWT_PATTERN.test(token)) {
    rejectUnauthorized('Authorization Bearer token is malformed.', true);
  }

  const config = resolveSupabaseAuthConfig();
  if (!config) {
    throw new ApiError(
      503,
      'AUTH_NOT_CONFIGURED',
      'Supabase authentication is not configured on this server.'
    );
  }

  const client = createClient(config.url, config.apiKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: createTimedFetch(AUTH_REQUEST_TIMEOUT_MS),
    },
  });

  let result: Awaited<ReturnType<typeof client.auth.getUser>>;
  try {
    result = await client.auth.getUser(token);
  } catch {
    throw new ApiError(
      503,
      'AUTH_SERVICE_UNAVAILABLE',
      'Authentication verification service is currently unavailable.'
    );
  }

  const { data, error } = result;
  if (error) {
    const status = typeof error.status === 'number' ? error.status : 0;
    if (status === 0 || status >= 500 || status === 429) {
      throw new ApiError(
        503,
        'AUTH_SERVICE_UNAVAILABLE',
        'Authentication verification service is currently unavailable.'
      );
    }
    rejectUnauthorized(
      'Authentication token is invalid, expired, or its session is no longer active.',
      true
    );
  }

  const user = data?.user;
  if (!user || typeof user.id !== 'string' || !user.id.trim()) {
    rejectUnauthorized(
      'Authentication token is invalid, expired, or its session is no longer active.',
      true
    );
  }

  const bannedUntil =
    'banned_until' in user && typeof user.banned_until === 'string'
      ? Date.parse(user.banned_until)
      : Number.NaN;
  if (Number.isFinite(bannedUntil) && bannedUntil > Date.now()) {
    throw new ApiError(
      403,
      'ACCOUNT_SUSPENDED',
      'This manager account is currently suspended.'
    );
  }

  // Authoritative server-managed timestamp; never inspect mutable user_metadata.
  const emailVerified =
    typeof user.email_confirmed_at === 'string' &&
    user.email_confirmed_at.trim().length > 0;
  const email =
    typeof user.email === 'string' && user.email.trim().length > 0
      ? user.email.trim().toLowerCase()
      : null;
  const signInProvider =
    typeof user.app_metadata?.provider === 'string'
      ? user.app_metadata.provider
      : null;
  const lastSignInAt =
    typeof user.last_sign_in_at === 'string' ? user.last_sign_in_at : null;

  return {
    id: user.id,
    email,
    emailVerified,
    signInProvider,
    lastSignInAt,
  };
}

/**
 * Enforces an authenticated Supabase manager identity with a confirmed email.
 */
export async function requireAuthenticatedManager(
  req: AuthRequest
): Promise<VerifiedManagerIdentity> {
  const token = extractBearerToken(req);
  const identity = await verifySupabaseAccessToken(token);

  if (!identity.emailVerified || !identity.email) {
    throw new ApiError(
      403,
      'EMAIL_NOT_VERIFIED',
      'A verified manager email address is required to access this endpoint.'
    );
  }

  return {
    id: identity.id,
    email: identity.email,
    emailVerified: true,
    signInProvider: identity.signInProvider,
    lastSignInAt: identity.lastSignInAt,
  };
}

/**
 * Creates a stateless RLS-scoped Supabase client forwarding a verified caller
 * access token. Does not require or touch `SUPABASE_SECRET_KEY`.
 */
export function createSupabaseUserClient(accessToken: string): SupabaseClient {
  const url = resolveSupabasePublicUrl();
  const publishableKey =
    process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    '';

  if (!url || !publishableKey || isPlaceholder(publishableKey)) {
    throw new ApiError(
      503,
      'AUTH_NOT_CONFIGURED',
      'Supabase client configuration is not set on this server.'
    );
  }

  return createClient(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: createTimedFetch(AUTH_REQUEST_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

/**
 * Creates a privileged server-only Supabase client using `SUPABASE_URL` and
 * `SUPABASE_SECRET_KEY`. Fails closed with HTTP 503 when unconfigured.
 *
 * Never falls back to `VITE_*` variables or publishable keys.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  const rawUrl = process.env.SUPABASE_URL?.trim() ?? '';
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim() ?? '';

  if (!rawUrl || !secretKey || isPlaceholder(rawUrl) || isPlaceholder(secretKey)) {
    throw new ApiError(
      503,
      'SUPABASE_ADMIN_NOT_CONFIGURED',
      'Privileged server-side Supabase credentials are not configured on this runtime.'
    );
  }

  if (secretKey.startsWith('sb_publishable_')) {
    throw new ApiError(
      500,
      'SUPABASE_ADMIN_CONFIG_INVALID',
      'Server-side Supabase administration requires a secret key, not a publishable key.'
    );
  }

  const url = assertValidSupabaseUrl(rawUrl);

  return createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: createTimedFetch(AUTH_REQUEST_TIMEOUT_MS),
    },
  });
}
