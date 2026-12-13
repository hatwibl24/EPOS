import React, {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import {
  supabase,
  supabaseConfigured,
  type SupabaseConnectionStatus,
} from '../lib/supabase';
import {
  changeManagerPasswordWithCode,
  requestManagerPasswordReset,
  requestManagerReauthentication,
  getManagerAuthProviders,
  requestManagerEmailChange,
  setManagerPassword,
  verifyManagerEmailCode,
  isManagerEmailVerified,
  refreshManagerSession,
  resendManagerVerificationEmail,
  signInManagerWithGoogle,
  signInManagerWithPassword,
  signOutManager,
  signUpManagerWithPassword,
  verifyManagerSessionWithApi,
  type PasswordSignUpInput,
  type PasswordSignUpResult,
  type VerifiedSessionResponse,
} from '../lib/supabaseAuthService';

/**
 * Manager authentication provider backed by Supabase Auth (Stage 4 – Slice 1).
 *
 * When Supabase public configuration is absent (`isConfigured === false`), this
 * provider resolves immediately with zero outbound network requests so existing
 * offline/local preview tests remain unaffected.
 */

export interface AuthContextValue {
  user: User | null;
  session: Session | null;
  emailVerified: boolean;
  isAuthReady: boolean;
  isConfigured: boolean;
  connectionStatus: SupabaseConnectionStatus;
  verifiedSession: VerifiedSessionResponse | null;
  authError: string | null;
  signInWithPassword: (email: string, password: string) => Promise<Session>;
  signUpWithPassword: (input: PasswordSignUpInput) => Promise<PasswordSignUpResult>;
  resendVerificationEmail: (email: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<Session | null>;
  verifySession: (forceRefreshToken?: boolean) => Promise<VerifiedSessionResponse>;
  clearAuthError: () => void;
  /** Auth methods on the account, e.g. ['google'] (no password yet) or ['email']. */
  authProviders: string[];
  /** Verify a 6-digit emailed code ('email' = sign-up, 'email_change' = email change). */
  verifyEmailCode: (
    email: string,
    code: string,
    type: 'email' | 'email_change' | 'recovery'
  ) => Promise<void>;
  setPassword: (password: string) => Promise<void>;
  requestEmailChange: (newEmail: string) => Promise<void>;
  /** True after opening a password reset link: the app asks for a new password. */
  passwordRecovery: boolean;
  clearPasswordRecovery: () => void;
  requestPasswordReset: (email: string) => Promise<void>;
  requestReauthentication: () => Promise<void>;
  changePasswordWithCode: (password: string, code: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [session, setSession] = useState<Session | null>(null);
  const [isAuthReady, setIsAuthReady] = useState<boolean>(() => !supabaseConfigured);
  const [connectionStatus, setConnectionStatus] = useState<SupabaseConnectionStatus>(() =>
    supabaseConfigured ? 'idle' : 'unconfigured'
  );
  const [verifiedSession, setVerifiedSession] =
    useState<VerifiedSessionResponse | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [passwordRecovery, setPasswordRecovery] = useState(false);

  useEffect(() => {
    if (!supabaseConfigured || !supabase) {
      setIsAuthReady(true);
      setConnectionStatus('unconfigured');
      return;
    }

    let cancelled = false;

    const applySession = (nextSession: Session | null) => {
      if (cancelled) return;
      setSession(nextSession);
      setIsAuthReady(true);
      if (!nextSession?.user) {
        setVerifiedSession(null);
        setConnectionStatus('idle');
      } else if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setConnectionStatus('offline');
      } else {
        setConnectionStatus('connected');
      }
    };

    void supabase.auth
      .getSession()
      .then(({ data }) => {
        applySession(data.session ?? null);
      })
      .catch(() => {
        applySession(null);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (cancelled) return;
      if (event === 'SIGNED_OUT') {
        setVerifiedSession(null);
        setPasswordRecovery(false);
      }
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true);
      }
      setAuthError(null);
      applySession(nextSession);
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, []);

  const handleSignInWithPassword = useCallback(
    async (email: string, password: string): Promise<Session> => {
      setAuthError(null);
      try {
        const nextSession = await signInManagerWithPassword(email, password);
        setSession(nextSession);
        setIsAuthReady(true);
        setConnectionStatus('connected');
        return nextSession;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unable to sign in.';
        setAuthError(message);
        throw error;
      }
    },
    []
  );

  const handleSignUpWithPassword = useCallback(
    async (input: PasswordSignUpInput): Promise<PasswordSignUpResult> => {
      setAuthError(null);
      try {
        const result = await signUpManagerWithPassword(input);
        if (result.session) {
          setSession(result.session);
          setIsAuthReady(true);
          setConnectionStatus('connected');
        }
        return result;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unable to create your account.';
        setAuthError(message);
        throw error;
      }
    },
    []
  );

  const handleResendVerificationEmail = useCallback(async (email: string) => {
    setAuthError(null);
    try {
      await resendManagerVerificationEmail(email);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to resend verification email.';
      setAuthError(message);
      throw error;
    }
  }, []);

  const handleSignInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInManagerWithGoogle();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to start Google sign-in.';
      setAuthError(message);
      throw error;
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    setAuthError(null);
    try {
      await signOutManager();
      setSession(null);
      setVerifiedSession(null);
      setConnectionStatus(supabaseConfigured ? 'idle' : 'unconfigured');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to sign out.';
      setAuthError(message);
      throw error;
    }
  }, []);

  const handleRefreshSession = useCallback(async (): Promise<Session | null> => {
    setAuthError(null);
    try {
      const nextSession = await refreshManagerSession();
      setSession(nextSession);
      if (!nextSession) {
        setVerifiedSession(null);
        setConnectionStatus(supabaseConfigured ? 'idle' : 'unconfigured');
      }
      return nextSession;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to refresh session.';
      setAuthError(message);
      throw error;
    }
  }, []);

  const handleVerifySession = useCallback(async (forceRefreshToken = false) => {
    setAuthError(null);
    try {
      const result = await verifyManagerSessionWithApi(forceRefreshToken);
      setVerifiedSession(result);
      return result;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to verify manager session.';
      setAuthError(message);
      throw error;
    }
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const handleVerifyEmailCode = useCallback(
    async (email: string, code: string, type: 'email' | 'email_change' | 'recovery') => {
      setAuthError(null);
      const nextSession = await verifyManagerEmailCode(email, code, type);
      if (nextSession) setSession(nextSession);
      else if (supabase) {
        const { data } = await supabase.auth.getSession();
        if (data.session) setSession(data.session);
      }
    },
    []
  );

  const handleSetPassword = useCallback(async (password: string) => {
    setAuthError(null);
    await setManagerPassword(password);
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      if (data.session) setSession(data.session);
    }
  }, []);

  const handleRequestEmailChange = useCallback(async (newEmail: string) => {
    setAuthError(null);
    await requestManagerEmailChange(newEmail);
  }, []);

  const clearPasswordRecovery = useCallback(() => setPasswordRecovery(false), []);
  const handleRequestPasswordReset = useCallback(async (email: string) => {
    setAuthError(null);
    await requestManagerPasswordReset(email);
  }, []);
  const handleRequestReauthentication = useCallback(async () => {
    setAuthError(null);
    await requestManagerReauthentication();
  }, []);
  const handleChangePasswordWithCode = useCallback(async (password: string, code: string) => {
    setAuthError(null);
    await changeManagerPasswordWithCode(password, code);
  }, []);

  const user = session?.user ?? null;
  const emailVerified = isManagerEmailVerified(user);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      session,
      emailVerified,
      isAuthReady,
      isConfigured: supabaseConfigured,
      connectionStatus,
      verifiedSession,
      authError,
      signInWithPassword: handleSignInWithPassword,
      signUpWithPassword: handleSignUpWithPassword,
      resendVerificationEmail: handleResendVerificationEmail,
      signInWithGoogle: handleSignInWithGoogle,
      signOut: handleSignOut,
      refreshSession: handleRefreshSession,
      verifySession: handleVerifySession,
      clearAuthError,
      authProviders: getManagerAuthProviders(user),
      verifyEmailCode: handleVerifyEmailCode,
      setPassword: handleSetPassword,
      requestEmailChange: handleRequestEmailChange,
      passwordRecovery,
      clearPasswordRecovery,
      requestPasswordReset: handleRequestPasswordReset,
      requestReauthentication: handleRequestReauthentication,
      changePasswordWithCode: handleChangePasswordWithCode,
    }),
    [
      passwordRecovery,
      clearPasswordRecovery,
      handleRequestPasswordReset,
      handleRequestReauthentication,
      handleChangePasswordWithCode,
      handleVerifyEmailCode,
      handleSetPassword,
      handleRequestEmailChange,
      user,
      session,
      emailVerified,
      isAuthReady,
      connectionStatus,
      verifiedSession,
      authError,
      handleSignInWithPassword,
      handleSignUpWithPassword,
      handleResendVerificationEmail,
      handleSignInWithGoogle,
      handleSignOut,
      handleRefreshSession,
      handleVerifySession,
      clearAuthError,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return context;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends Component<
  { children: ReactNode },
  AppErrorBoundaryState
> {
  public override state: AppErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    let message = 'An unexpected application error occurred. Please reload the page.';
    try {
      const parsed = JSON.parse(error.message) as { error?: unknown };
      if (typeof parsed?.error === 'string' && parsed.error.trim().length > 0) {
        message = parsed.error;
      }
    } catch {
      // Keep generic fallback message so internals are never rendered.
    }
    return { hasError: true, message };
  }

  public override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error details stay redacted from UI state.
  }

  private handleReload = () => {
    this.setState({ hasError: false, message: '' });
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  public override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#000000] p-6 text-[#F5F5F7]">
          <div className="max-w-md w-full rounded-2xl border border-white/10 bg-[#141416] p-6 shadow-2xl">
            <h1 className="text-lg font-semibold">Something went wrong</h1>
            <p className="mt-2 text-sm text-[#A1A1A6]">{this.state.message}</p>
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-4 inline-flex items-center justify-center rounded-xl bg-[#0A84FF] px-4 py-2 text-sm font-medium text-white hover:bg-[#0077ED]"
            >
              Reload application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
