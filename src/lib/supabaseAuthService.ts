import type { User } from '@supabase/supabase-js';
import { supabase, supabaseConfigured } from './supabase';

/**
 * Manager authentication service backed by Supabase Auth (PKCE flow).
 *
 * - Google sign-in redirects back strictly to the active browser origin.
 * - Access tokens are read on demand from Supabase Auth and sent via the
 *   `Authorization: Bearer` header—never placed in query parameters or passed
 *   to AI prompts/contexts.
 * - Verified-email gating checks the server-managed `email_confirmed_at`
 *   timestamp rather than client-editable profile metadata.
 */

export interface VerifiedSessionResponse {
  ok: true;
  authenticated: true;
  user: {
    id: string;
    email: string;
    emailVerified: true;
    signInProvider: string | null;
    lastSignInAt: string | null;
  };
  backendMode: 'supabase-foundation';
  capabilities: {
    accessTokenVerification: boolean;
    authServerUserLookup: boolean;
    jwtDenylistRevocation: false;
    directPostgrestRevocationEnforced: false;
    serverDatabaseConfigured: boolean;
    migrationsStatus: 'pending-external-apply';
  };
}

function requireSupabaseClient() {
  if (!supabaseConfigured || !supabase) {
    throw new Error('Supabase Authentication is not configured.');
  }
  return supabase;
}

export function isManagerEmailVerified(user: User | null | undefined): boolean {
  return (
    typeof user?.email_confirmed_at === 'string' &&
    user.email_confirmed_at.trim().length > 0 &&
    typeof user.email === 'string' &&
    user.email.trim().length >= 3
  );
}

export async function signInManagerWithGoogle(): Promise<void> {
  const client = requireSupabaseClient();
  const redirectTo =
    typeof window !== 'undefined' ? window.location.origin : undefined;

  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      queryParams: {
        prompt: 'select_account',
      },
    },
  });

  if (error) {
    throw new Error('Unable to start Google sign-in. Please verify provider setup.');
  }
}

export async function signOutManager(): Promise<void> {
  const client = requireSupabaseClient();
  const { error } = await client.auth.signOut();
  if (error) {
    throw new Error('Unable to sign out cleanly.');
  }
}

export async function getCurrentManagerAccessToken(
  forceRefresh = false
): Promise<string> {
  const client = requireSupabaseClient();
  if (forceRefresh) {
    const { data, error } = await client.auth.refreshSession();
    if (error || !data.session?.access_token) {
      throw new Error('Unable to refresh the active manager session.');
    }
    return data.session.access_token;
  }

  const { data, error } = await client.auth.getSession();
  if (error || !data.session?.access_token) {
    throw new Error('No authenticated manager session is active.');
  }
  return data.session.access_token;
}

const apiBaseUrl = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ''
)
  .trim()
  .replace(/\/+$/, '');

export async function verifyManagerSessionWithApi(
  forceRefreshToken = false
): Promise<VerifiedSessionResponse> {
  const accessToken = await getCurrentManagerAccessToken(forceRefreshToken);
  const response = await fetch(`${apiBaseUrl}/api/auth/session`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ action: 'verify' }),
  });

  const data = (await response.json().catch(() => null)) as
    | VerifiedSessionResponse
    | { error?: string; code?: string }
    | null;

  if (!response.ok || !data || !('authenticated' in data)) {
    const message =
      data && 'error' in data && typeof data.error === 'string'
        ? data.error
        : 'Unable to verify manager session with backend API.';
    throw new Error(message);
  }

  return data;
}
