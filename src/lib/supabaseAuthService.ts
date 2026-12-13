import type { Session, User } from '@supabase/supabase-js';
import { supabase, supabaseConfigured } from './supabase';

/**
 * Manager authentication service backed by Supabase Auth (PKCE flow).
 *
 * - Supports verified email/password signup and login alongside Google PKCE OAuth.
 * - Redirect URLs are pinned strictly to the active browser origin.
 * - Access tokens are read on demand from Supabase Auth and sent exclusively via
 *   the `Authorization: Bearer` header—never placed in query parameters.
 * - Verified-email gating reads the server-managed `email_confirmed_at`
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
    migrationsStatus: 'applied-verified';
  };
}

export interface PasswordSignUpInput {
  email: string;
  password: string;
  fullName?: string;
}

export interface PasswordSignUpResult {
  user: User | null;
  session: Session | null;
  needsEmailConfirmation: boolean;
  possibleExistingAccount: boolean;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_MANAGER_PASSWORD_LENGTH = 8;

function requireSupabaseClient() {
  if (!supabaseConfigured || !supabase) {
    throw new Error('Manager cloud authentication is not configured.');
  }
  return supabase;
}

function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (!email || !EMAIL_PATTERN.test(email) || email.length > 254) {
    throw new Error('Enter a valid email address.');
  }
  return email;
}

function mapSupabaseAuthError(error: unknown, fallback: string): Error {
  const candidate =
    error && typeof error === 'object'
      ? (error as { message?: unknown; status?: unknown; code?: unknown })
      : null;
  const rawMessage =
    typeof candidate?.message === 'string' ? candidate.message.toLowerCase() : '';
  const status = typeof candidate?.status === 'number' ? candidate.status : 0;

  if (
    rawMessage.includes('provider is not enabled') ||
    rawMessage.includes('unsupported provider')
  ) {
    return new Error(
      'Google sign-in is not yet enabled on this workspace. Sign in with email and password instead.'
    );
  }
  if (rawMessage.includes('invalid login credentials')) {
    return new Error('Incorrect email address or password.');
  }
  if (rawMessage.includes('email not confirmed')) {
    return new Error(
      'Please verify your email address from the confirmation link before signing in.'
    );
  }
  if (
    rawMessage.includes('user already registered') ||
    rawMessage.includes('already been registered')
  ) {
    return new Error(
      'An account with this email already exists. Try signing in instead.'
    );
  }
  if (rawMessage.includes('password should be at least') || rawMessage.includes('weak password')) {
    return new Error(
      `Password must be at least ${MIN_MANAGER_PASSWORD_LENGTH} characters long.`
    );
  }
  if (rawMessage.includes('invalid email') || rawMessage.includes('unable to validate email')) {
    return new Error('Enter a valid email address.');
  }
  if (
    status === 429 ||
    rawMessage.includes('rate limit') ||
    rawMessage.includes('too many requests') ||
    rawMessage.includes('for security purposes')
  ) {
    return new Error('Too many attempts. Please wait a moment and try again.');
  }
  if (
    status === 0 &&
    (rawMessage.includes('failed to fetch') ||
      rawMessage.includes('network') ||
      rawMessage.includes('load failed'))
  ) {
    return new Error(
      'Unable to reach the authentication service. Check your connection and retry.'
    );
  }

  return new Error(fallback);
}

export function isManagerEmailVerified(user: User | null | undefined): boolean {
  return (
    typeof user?.email_confirmed_at === 'string' &&
    user.email_confirmed_at.trim().length > 0 &&
    typeof user.email === 'string' &&
    user.email.trim().length >= 3
  );
}

export async function signInManagerWithPassword(
  rawEmail: string,
  password: string
): Promise<Session> {
  const client = requireSupabaseClient();
  const email = normalizeEmail(rawEmail);
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Enter your password.');
  }

  let result: Awaited<ReturnType<typeof client.auth.signInWithPassword>>;
  try {
    result = await client.auth.signInWithPassword({ email, password });
  } catch (error) {
    throw mapSupabaseAuthError(
      error,
      'Unable to sign in right now. Please check your connection and retry.'
    );
  }

  if (result.error) {
    throw mapSupabaseAuthError(result.error, 'Unable to sign in. Please try again.');
  }
  if (!result.data.session) {
    throw new Error('Sign-in succeeded without an active session. Please try again.');
  }
  return result.data.session;
}

export async function signUpManagerWithPassword(
  input: PasswordSignUpInput
): Promise<PasswordSignUpResult> {
  const client = requireSupabaseClient();
  const email = normalizeEmail(input.email);
  if (
    typeof input.password !== 'string' ||
    input.password.length < MIN_MANAGER_PASSWORD_LENGTH
  ) {
    throw new Error(
      `Password must be at least ${MIN_MANAGER_PASSWORD_LENGTH} characters long.`
    );
  }
  if (input.password.length > 128) {
    throw new Error('Password must be 128 characters or fewer.');
  }

  const trimmedName = input.fullName?.trim();
  const emailRedirectTo =
    typeof window !== 'undefined' ? window.location.origin : undefined;

  let result: Awaited<ReturnType<typeof client.auth.signUp>>;
  try {
    result = await client.auth.signUp({
      email,
      password: input.password,
      options: {
        emailRedirectTo,
        ...(trimmedName ? { data: { full_name: trimmedName.slice(0, 120) } } : {}),
      },
    });
  } catch (error) {
    throw mapSupabaseAuthError(
      error,
      'Unable to create your account right now. Please check your connection and retry.'
    );
  }

  if (result.error) {
    throw mapSupabaseAuthError(
      result.error,
      'Unable to create your account. Please try again.'
    );
  }

  const user = result.data.user ?? null;
  const session = result.data.session ?? null;
  const possibleExistingAccount =
    user !== null &&
    session === null &&
    Array.isArray(user.identities) &&
    user.identities.length === 0;
  const needsEmailConfirmation = !session || !isManagerEmailVerified(user);

  return {
    user,
    session,
    needsEmailConfirmation,
    possibleExistingAccount,
  };
}

export async function resendManagerVerificationEmail(rawEmail: string): Promise<void> {
  const client = requireSupabaseClient();
  const email = normalizeEmail(rawEmail);
  const emailRedirectTo =
    typeof window !== 'undefined' ? window.location.origin : undefined;

  let result: Awaited<ReturnType<typeof client.auth.resend>>;
  try {
    result = await client.auth.resend({
      type: 'signup',
      email,
      options: {
        emailRedirectTo,
      },
    });
  } catch (error) {
    throw mapSupabaseAuthError(
      error,
      'Unable to resend verification email. Please check your connection and retry.'
    );
  }

  if (result.error) {
    throw mapSupabaseAuthError(
      result.error,
      'Unable to resend verification email. Please try again shortly.'
    );
  }
}

export async function signInManagerWithGoogle(): Promise<void> {
  const client = requireSupabaseClient();
  const redirectTo =
    typeof window !== 'undefined' ? window.location.origin : undefined;

  let result: Awaited<ReturnType<typeof client.auth.signInWithOAuth>>;
  try {
    result = await client.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        queryParams: {
          prompt: 'select_account',
        },
      },
    });
  } catch (error) {
    throw mapSupabaseAuthError(
      error,
      'Unable to start Google sign-in. Please use email and password instead.'
    );
  }

  if (result.error) {
    throw mapSupabaseAuthError(
      result.error,
      'Unable to start Google sign-in. Please verify provider setup or use email and password.'
    );
  }
}

export async function signOutManager(): Promise<void> {
  const client = requireSupabaseClient();
  let result: Awaited<ReturnType<typeof client.auth.signOut>>;
  try {
    result = await client.auth.signOut({ scope: 'global' });
  } catch {
    result = { error: new Error('global sign-out failed') } as typeof result;
  }
  if (result.error) {
    // Account already removed or server unreachable: still end the session on this device.
    const local = await client.auth.signOut({ scope: 'local' });
    if (local.error) {
      throw mapSupabaseAuthError(local.error, 'Unable to sign out cleanly. Please retry.');
    }
  }
}

export async function refreshManagerSession(): Promise<Session | null> {
  const client = requireSupabaseClient();
  const { data, error } = await client.auth.refreshSession();
  if (error) {
    throw mapSupabaseAuthError(
      error,
      'Unable to refresh your session. Please sign in again.'
    );
  }
  return data.session ?? null;
}

export async function getCurrentManagerAccessToken(
  forceRefresh = false
): Promise<string> {
  const client = requireSupabaseClient();
  if (forceRefresh) {
    const refreshed = await refreshManagerSession();
    if (!refreshed?.access_token) {
      throw new Error('Unable to refresh the active manager session.');
    }
    return refreshed.access_token;
  }

  const { data, error } = await client.auth.getSession();
  if (error || !data.session?.access_token) {
    throw new Error('No authenticated manager session is active.');
  }
  return data.session.access_token;
}

export const apiBaseUrl = (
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

// ---------------------------------------------------------------------------
// Slice 2: emailed 6-digit codes, passwords for Google accounts, email change
// ---------------------------------------------------------------------------

/** Auth methods linked to the account, e.g. ['google'] or ['email', 'google']. */
export function getManagerAuthProviders(user: User | null | undefined): string[] {
  const providers = user?.app_metadata?.providers;
  if (Array.isArray(providers)) {
    return providers.filter((p): p is string => typeof p === 'string');
  }
  const single = user?.app_metadata?.provider;
  return typeof single === 'string' ? [single] : [];
}

/**
 * Verifies a 6-digit code from email.
 * - 'email': sign-up confirmation (signs the manager in on success)
 * - 'email_change': confirms an email change (sent to the current and the new address)
 */
export async function verifyManagerEmailCode(
  rawEmail: string,
  rawCode: string,
  type: 'email' | 'email_change' | 'recovery'
): Promise<Session | null> {
  const client = requireSupabaseClient();
  const email = normalizeEmail(rawEmail);
  const token = rawCode.replace(/\D/g, '');
  if (token.length !== 6) {
    throw new Error('Enter the 6-digit code from your email.');
  }
  let result: Awaited<ReturnType<typeof client.auth.verifyOtp>>;
  try {
    result = await client.auth.verifyOtp({ email, token, type });
  } catch (error) {
    throw mapSupabaseAuthError(error, 'Unable to check the code. Check your connection and retry.');
  }
  if (result.error) {
    const message = (result.error.message || '').toLowerCase();
    if (message.includes('expired') || message.includes('invalid') || message.includes('token')) {
      throw new Error('That code is wrong or has expired. Check your latest email or send a new code.');
    }
    throw mapSupabaseAuthError(result.error, 'Unable to verify the code. Please try again.');
  }
  return result.data.session ?? null;
}

/** Sets (or changes) the password of the signed-in manager. */
export async function setManagerPassword(password: string): Promise<void> {
  const client = requireSupabaseClient();
  if (password.length < 8) throw new Error('Password must be at least 8 characters long.');
  if (password.length > 128) throw new Error('Password must be 128 characters or fewer.');
  const { error } = await client.auth.updateUser({ password });
  if (error) {
    throw mapSupabaseAuthError(error, 'Unable to save your password. Please try again.');
  }
}

/** Starts an email change; Supabase emails a 6-digit code to the current and the new address. */
export async function requestManagerEmailChange(rawNewEmail: string): Promise<void> {
  const client = requireSupabaseClient();
  const email = normalizeEmail(rawNewEmail);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address.');
  }
  const emailRedirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await client.auth.updateUser({ email }, { emailRedirectTo });
  if (error) {
    throw mapSupabaseAuthError(error, 'Unable to start the email change. Please try again.');
  }
}

/** Emails a password reset code (and a backup link for this browser). */
export async function requestManagerPasswordReset(rawEmail: string): Promise<void> {
  const client = requireSupabaseClient();
  const email = normalizeEmail(rawEmail);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address.');
  }
  const redirectTo = typeof window !== 'undefined' ? window.location.origin : undefined;
  const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo });
  if (error) {
    const status = typeof error.status === 'number' ? error.status : 0;
    if (status === 429) {
      throw new Error('A code was sent very recently. Wait a minute before asking again.');
    }
    throw mapSupabaseAuthError(error, 'Unable to send the reset code. Please try again shortly.');
  }
}

/** Emails a 6-digit code to confirm a sensitive change (Reauthentication template). */
export async function requestManagerReauthentication(): Promise<void> {
  const client = requireSupabaseClient();
  const { error } = await client.auth.reauthenticate();
  if (error) {
    throw mapSupabaseAuthError(error, 'Unable to send the security code. Please try again shortly.');
  }
}

/** Changes the password of a signed-in manager, confirmed by the emailed security code. */
export async function changeManagerPasswordWithCode(password: string, rawCode: string): Promise<void> {
  const client = requireSupabaseClient();
  if (password.length < 8) throw new Error('Password must be at least 8 characters long.');
  if (password.length > 128) throw new Error('Password must be 128 characters or fewer.');
  const nonce = rawCode.replace(/\D/g, '');
  if (nonce.length !== 6) throw new Error('Enter the 6-digit code from your email.');
  const { error } = await client.auth.updateUser({ password, nonce });
  if (error) {
    const message = (error.message || '').toLowerCase();
    if (message.includes('nonce') || message.includes('reauthentication') || message.includes('otp')) {
      throw new Error('That code is wrong or has expired. Send a new code and try again.');
    }
    if (message.includes('same') || message.includes('different from the old')) {
      throw new Error('Choose a password different from your current one.');
    }
    throw mapSupabaseAuthError(error, 'Unable to change your password. Please try again.');
  }
}

// ---------------------------------------------------------------------------
// Google: remember whether the person pressed "sign in" or "sign up"
// ---------------------------------------------------------------------------
const GOOGLE_INTENT_KEY = 'pos_google_intent_v1';

export function setGoogleIntent(intent: 'signin' | 'signup'): void {
  try {
    sessionStorage.setItem(GOOGLE_INTENT_KEY, intent);
  } catch {
    // ignore
  }
}

export function readGoogleIntent(): 'signin' | 'signup' | null {
  try {
    const v = sessionStorage.getItem(GOOGLE_INTENT_KEY);
    return v === 'signin' || v === 'signup' ? v : null;
  } catch {
    return null;
  }
}

export function clearGoogleIntent(): void {
  try {
    sessionStorage.removeItem(GOOGLE_INTENT_KEY);
  } catch {
    // ignore
  }
}
