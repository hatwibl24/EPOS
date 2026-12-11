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
  testSupabaseConnection,
  type SupabaseConnectionStatus,
} from '../lib/supabase';
import {
  isManagerEmailVerified,
  signInManagerWithGoogle,
  signOutManager,
  verifyManagerSessionWithApi,
  type VerifiedSessionResponse,
} from '../lib/supabaseAuthService';

/**
 * Isolated Supabase authentication foundation provider (Stage 4 – Slice 0C).
 *
 * Emits zero outbound network requests while unauthenticated or offline so
 * existing local POS screens and offline workflows continue uninterrupted until
 * manager onboarding/sync are cut over in subsequent slices.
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
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  verifySession: (forceRefreshToken?: boolean) => Promise<VerifiedSessionResponse>;
  clearAuthError: () => void;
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

  useEffect(() => {
    if (!supabaseConfigured || !supabase) {
      setIsAuthReady(true);
      setConnectionStatus('unconfigured');
      return;
    }

    let cancelled = false;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (cancelled) return;
      setSession(nextSession);
      setIsAuthReady(true);
      setAuthError(null);

      if (!nextSession?.user) {
        setVerifiedSession(null);
        setConnectionStatus('idle');
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setConnectionStatus('offline');
        return;
      }

      void testSupabaseConnection().then((status) => {
        if (!cancelled) {
          setConnectionStatus(status);
        }
      });
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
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
      setVerifiedSession(null);
      setConnectionStatus(supabaseConfigured ? 'idle' : 'unconfigured');
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to sign out.';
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
      signInWithGoogle: handleSignInWithGoogle,
      signOut: handleSignOut,
      verifySession: handleVerifySession,
      clearAuthError,
    }),
    [
      user,
      session,
      emailVerified,
      isAuthReady,
      connectionStatus,
      verifiedSession,
      authError,
      handleSignInWithGoogle,
      handleSignOut,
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
        <div className="min-h-screen flex items-center justify-center bg-neutral-50 p-6 text-neutral-900">
          <div className="max-w-md w-full rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
            <h1 className="text-lg font-semibold">Something went wrong</h1>
            <p className="mt-2 text-sm text-neutral-600">{this.state.message}</p>
            <button
              type="button"
              onClick={this.handleReload}
              className="mt-4 inline-flex items-center justify-center rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800"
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
