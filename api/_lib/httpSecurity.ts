/**
 * Shared HTTP security utilities for Express and Vercel serverless API handlers.
 *
 * IMPORTANT: CORS origin validation is strictly a browser-enforced cross-origin
 * boundary (defense in depth). It is NEVER authentication or authorization;
 * non-browser clients can omit or forge Origin headers. Privileged endpoints
 * must enforce verified server-side sessions and authorization independently.
 */

export interface ApiRequest {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
  socket?: object;
}

export interface ApiResponse {
  status: (code: number) => ApiResponse;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: () => void;
}

export interface ApiSecurityOptions {
  allowedMethods: readonly string[];
  allowedHeaders?: readonly string[];
}

export interface ApiSecurityResult {
  allowed: boolean;
  handled: boolean;
  origin: string | null;
}

const DEFAULT_ALLOWED_HEADERS = ['Content-Type', 'Authorization'] as const;

function readSingleHeader(
  headers: ApiRequest['headers'],
  name: string
): string | null {
  if (!headers) return null;
  const lowerName = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lowerName) continue;
    if (Array.isArray(value)) {
      const first = value[0]?.trim();
      return first ? first : null;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed ? trimmed : null;
    }
  }
  return null;
}

/**
 * Parses and normalizes an explicit HTTP(S) origin.
 * Rejects empty values, wildcards (*), `null`, credentials, paths/queries, and
 * non-HTTP(S) schemes.
 */
export function normalizeOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*' || trimmed.toLowerCase() === 'null') {
    return null;
  }
  if (trimmed.includes('*')) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
    return null;
  }

  return parsed.origin.toLowerCase();
}

/**
 * Builds the explicit cross-origin allowlist from `CORS_ORIGIN`.
 * Wildcard entries (such as `*`) and malformed values are ignored so the API
 * never falls back to open cross-origin access.
 */
export function getConfiguredAllowedOrigins(
  rawEnv: string | undefined = process.env.CORS_ORIGIN
): Set<string> {
  const allowed = new Set<string>();
  if (!rawEnv) return allowed;

  for (const entry of rawEnv.split(',')) {
    const normalized = normalizeOrigin(entry);
    if (normalized) {
      allowed.add(normalized);
    }
  }
  return allowed;
}

function shouldTrustProxyHeaders(): boolean {
  return process.env.VERCEL === '1' || process.env.TRUST_PROXY === 'true';
}

function getFirstForwardedValue(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(',')[0]?.trim();
  return first ? first : null;
}

/**
 * Resolves the exact origin targeted by this request for same-origin checks.
 * Proxy forwarding headers are honored only on Vercel or when `TRUST_PROXY=true`.
 */
export function getRequestOrigin(req: ApiRequest): string | null {
  const trustProxy = shouldTrustProxyHeaders();
  const forwardedHost = trustProxy
    ? getFirstForwardedValue(readSingleHeader(req.headers, 'x-forwarded-host'))
    : null;
  const host = forwardedHost ?? readSingleHeader(req.headers, 'host');
  if (!host) return null;

  const isEncryptedSocket =
    typeof req.socket === 'object' &&
    req.socket !== null &&
    'encrypted' in req.socket &&
    (req.socket as { encrypted?: unknown }).encrypted === true;
  let proto: 'http' | 'https' = isEncryptedSocket ? 'https' : 'http';
  if (trustProxy) {
    const forwardedProto = getFirstForwardedValue(
      readSingleHeader(req.headers, 'x-forwarded-proto')
    )?.toLowerCase();
    if (forwardedProto === 'http' || forwardedProto === 'https') {
      proto = forwardedProto;
    } else if (process.env.VERCEL === '1') {
      proto = 'https';
    }
  }

  return normalizeOrigin(`${proto}://${host}`);
}

export function applySecurityHeaders(
  res: ApiResponse,
  options?: { crossOriginResource?: boolean }
): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Cache-Control',
    'no-store, no-cache, must-revalidate, private'
  );
  res.setHeader('Pragma', 'no-cache');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=()'
  );
  res.setHeader(
    'Cross-Origin-Resource-Policy',
    options?.crossOriginResource ? 'cross-origin' : 'same-origin'
  );
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'"
  );
  res.setHeader('Vary', 'Origin');
}

/**
 * Applies API security headers, validates any supplied `Origin` header against
 * exact same-origin or the explicit `CORS_ORIGIN` allowlist (rejecting all
 * unapproved origins with HTTP 403 and no CORS allow header), handles `OPTIONS`
 * preflight requests with HTTP 204, and enforces the allowed HTTP method list
 * with HTTP 405.
 */
export function enforceApiSecurity(
  req: ApiRequest,
  res: ApiResponse,
  options: ApiSecurityOptions
): ApiSecurityResult {
  const allowedMethods = Array.from(
    new Set(options.allowedMethods.map((m) => m.toUpperCase()))
  );
  const allowedHeaders = options.allowedHeaders ?? DEFAULT_ALLOWED_HEADERS;

  applySecurityHeaders(res);

  const rawOrigin = readSingleHeader(req.headers, 'origin');
  let approvedOrigin: string | null = null;

  if (rawOrigin !== null) {
    const normalizedOrigin = normalizeOrigin(rawOrigin);
    const allowlist = getConfiguredAllowedOrigins();
    const requestOrigin = getRequestOrigin(req);

    const isAllowlisted =
      normalizedOrigin !== null && allowlist.has(normalizedOrigin);
    const isSameOrigin =
      normalizedOrigin !== null &&
      requestOrigin !== null &&
      normalizedOrigin === requestOrigin;

    if (!isAllowlisted && !isSameOrigin) {
      res.status(403).json({ error: 'Origin not allowed.' });
      return { allowed: false, handled: true, origin: null };
    }

    approvedOrigin = normalizedOrigin;
    if (isAllowlisted && !isSameOrigin) {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    }
    res.setHeader('Access-Control-Allow-Origin', approvedOrigin);
    res.setHeader('Access-Control-Allow-Methods', allowedMethods.join(','));
    res.setHeader('Access-Control-Allow-Headers', allowedHeaders.join(','));
    res.setHeader('Access-Control-Max-Age', '600');
  }

  const method = (req.method ?? 'GET').toUpperCase();

  if (method === 'OPTIONS' && allowedMethods.includes('OPTIONS')) {
    res.setHeader('Allow', allowedMethods.join(', '));
    res.status(204).end();
    return { allowed: true, handled: true, origin: approvedOrigin };
  }

  if (!allowedMethods.includes(method)) {
    res.setHeader('Allow', allowedMethods.join(', '));
    res.status(405).json({ error: 'Method not allowed.' });
    return { allowed: false, handled: true, origin: approvedOrigin };
  }

  return { allowed: true, handled: false, origin: approvedOrigin };
}
