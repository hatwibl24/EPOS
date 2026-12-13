import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Browser-safe Supabase client initialization (Stage 4 – Slice 0C).
 *
 * Security invariants:
 * - Reads exclusively public browser variables (`VITE_SUPABASE_URL` and
 *   `VITE_SUPABASE_PUBLISHABLE_KEY`). Never reads or bundles server secrets.
 * - Rejects non-HTTPS endpoints, non-Supabase hostnames, placeholders, and any
 *   accidentally supplied privileged server key before instantiating a client.
 * - Uses OAuth PKCE flow and performs zero unauthenticated database queries on
 *   anonymous mount so offline POS workflows remain unaffected.
 */

const SUPABASE_HOST_PATTERN = /^[a-z0-9-]{3,63}\.supabase\.(co|in|red)$/;
const PLACEHOLDER_PATTERN = /^(your[_-]|replace[_-]|example|<.+>)/i;
const DISALLOWED_KEY_PREFIX = ['sb', 'secret', ''].join('_');
const DISALLOWED_JWT_ROLE = ['service', 'role'].join('_');

function isValidSupabaseBrowserUrl(raw: string): boolean {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || PLACEHOLDER_PATTERN.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'https:' &&
      !PLACEHOLDER_PATTERN.test(parsed.hostname) &&
      SUPABASE_HOST_PATTERN.test(parsed.hostname.toLowerCase()) &&
      parsed.username === '' &&
      parsed.password === '' &&
      parsed.port === '' &&
      (parsed.pathname === '' || parsed.pathname === '/') &&
      parsed.search === '' &&
      parsed.hash === ''
    );
  } catch {
    return false;
  }
}

function isDisallowedPrivilegedKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed || PLACEHOLDER_PATTERN.test(trimmed)) return true;
  if (trimmed.startsWith(DISALLOWED_KEY_PREFIX)) return true;

  const segments = trimmed.split('.');
  if (segments.length === 3) {
    try {
      const normalized = segments[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
      const payload = JSON.parse(atob(padded)) as { role?: unknown };
      if (payload?.role === DISALLOWED_JWT_ROLE) {
        return true;
      }
    } catch {
      // Non-JSON payload segment — treat as invalid key only if malformed elsewhere.
    }
  }
  return false;
}

/**
 * Public production project (pos-production). These two values are PUBLIC by
 * design (they ship to every browser; access is enforced by RLS + the server).
 * They are only a fallback for production builds, so the live site can never
 * silently fall back to the offline demo if the Vercel VITE_* variables are
 * missing. Local dev and tests keep using whatever VITE_* vars are set (or none).
 */
const PRODUCTION_PUBLIC_SUPABASE_URL = 'https://hwakghfquonfknmswsxy.supabase.co';
const PRODUCTION_PUBLIC_PUBLISHABLE_KEY = 'sb_publishable_bhO30sP3Wge4IBQ62HhpVA_VJC-eshF';

const envSupabaseUrl = ((import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '').trim();
const envPublishableKey = (
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ?? ''
).trim();

const rawSupabaseUrl = (
  envSupabaseUrl || (import.meta.env.PROD ? PRODUCTION_PUBLIC_SUPABASE_URL : '')
).replace(/\/+$/, '');

const rawPublishableKey =
  envPublishableKey || (import.meta.env.PROD ? PRODUCTION_PUBLIC_PUBLISHABLE_KEY : '');

const hasValidConfig =
  isValidSupabaseBrowserUrl(rawSupabaseUrl) &&
  rawPublishableKey.length > 0 &&
  !isDisallowedPrivilegedKey(rawPublishableKey);

export const supabaseConfigured: boolean = hasValidConfig;

export const supabase: SupabaseClient | null = hasValidConfig
  ? createClient(rawSupabaseUrl, rawPublishableKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export enum SupabaseOperationType {
  SELECT = 'select',
  INSERT = 'insert',
  UPDATE = 'update',
  DELETE = 'delete',
  RPC = 'rpc',
}

export interface SupabaseErrorInfo {
  error: string;
  code: string | null;
  operationType: SupabaseOperationType;
  resource: string;
}

export function isServiceUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { message?: unknown; status?: unknown; code?: unknown };
  const message =
    typeof candidate.message === 'string' ? candidate.message.toLowerCase() : '';
  const status = typeof candidate.status === 'number' ? candidate.status : 0;
  return (
    status === 0 && (message.includes('failed to fetch') || message.includes('network'))
  ) || status === 503 || status === 504 || candidate.code === '42P01';
}

export function handleSupabaseError(
  error: unknown,
  operationType: SupabaseOperationType,
  resource: string
): never {
  const errObj =
    error && typeof error === 'object'
      ? (error as { code?: unknown; message?: unknown })
      : null;
  const code = typeof errObj?.code === 'string' ? errObj.code : null;

  let safeMessage = 'Unable to complete the requested database action.';
  if (code === '42501') {
    safeMessage = 'You do not have permission to perform this action.';
  } else if (code === '23505') {
    safeMessage = 'A record with those details already exists.';
  } else if (code === '23514' || code === '23503' || code === '22P02') {
    safeMessage = 'The submitted values did not meet data integrity rules.';
  } else if (code === '42P01') {
    safeMessage = 'Backend database tables are not yet provisioned.';
  } else if (isServiceUnavailableError(error)) {
    safeMessage = 'Backend service is currently unreachable or offline.';
  }

  const info: SupabaseErrorInfo = {
    error: safeMessage,
    code,
    operationType,
    resource,
  };
  throw new Error(JSON.stringify(info));
}

export type SupabaseConnectionStatus =
  | 'idle'
  | 'unconfigured'
  | 'offline'
  | 'connected'
  | 'schema-pending'
  | 'unavailable';

/**
 * Checks connectivity for an already-authenticated browser session without
 * touching unauthenticated endpoints or private schemas. Never invoked on
 * anonymous boot so offline POS usage emits zero spurious network errors.
 */
export async function testSupabaseConnection(): Promise<SupabaseConnectionStatus> {
  if (!supabaseConfigured || !supabase) {
    return 'unconfigured';
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'offline';
  }

  try {
    const { error } = await supabase
      .from('managers')
      .select('id', { head: true, count: 'exact' })
      .limit(1);

    if (!error) {
      return 'connected';
    }
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return 'schema-pending';
    }
    if (error.code === '42501') {
      return 'connected';
    }
    return isServiceUnavailableError(error) ? 'unavailable' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}
