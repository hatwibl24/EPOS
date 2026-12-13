import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { TriangleSpinner } from '../components/TriangleLoader';

export type LoadingMode = 'bar' | 'blocking';

export interface StartLoadingOptions {
  label?: string;
  mode?: LoadingMode;
}

export interface GlobalNotice {
  id: number;
  tone: 'success' | 'error';
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}

interface LoadingEntry {
  id: number;
  label: string;
  mode: LoadingMode;
}

export interface LoadingContextValue {
  isLoading: boolean;
  isBlocking: boolean;
  activeLabel: string | null;
  startLoading: (options?: StartLoadingOptions) => number;
  stopLoading: (token: number) => void;
  withLoading: <T>(
    task: () => Promise<T>,
    options?: StartLoadingOptions
  ) => Promise<T>;
  notifySuccess: (message: string, durationMs?: number) => void;
  notifyError: (
    message: string,
    options?: { onRetry?: () => void; retryLabel?: string; durationMs?: number }
  ) => void;
  dismissNotice: () => void;
}

const LoadingContext = createContext<LoadingContextValue | null>(null);

const DEFAULT_SUCCESS_DURATION_MS = 4000;
const DEFAULT_ERROR_DURATION_MS = 7000;

/**
 * Global loading and transient status-feedback provider.
 *
 * Renders `null` whenever idle and marks active overlays `no-print` so receipt
 * print layouts and existing local workflows remain untouched.
 */
export const LoadingProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const nextIdRef = useRef(1);
  const timerRef = useRef<number | null>(null);
  const [entries, setEntries] = useState<LoadingEntry[]>([]);
  const [notice, setNotice] = useState<GlobalNotice | null>(null);

  const clearNoticeTimer = useCallback(() => {
    if (timerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearNoticeTimer, [clearNoticeTimer]);

  const startLoading = useCallback((options?: StartLoadingOptions): number => {
    const id = nextIdRef.current++;
    const label = options?.label?.trim() || 'Working...';
    const mode: LoadingMode = options?.mode === 'blocking' ? 'blocking' : 'bar';
    setEntries((prev) => [...prev, { id, label, mode }]);
    return id;
  }, []);

  const stopLoading = useCallback((token: number) => {
    setEntries((prev) => prev.filter((entry) => entry.id !== token));
  }, []);

  const withLoading = useCallback(
    async <T,>(
      task: () => Promise<T>,
      options?: StartLoadingOptions
    ): Promise<T> => {
      const token = startLoading(options);
      try {
        return await task();
      } finally {
        stopLoading(token);
      }
    },
    [startLoading, stopLoading]
  );

  const dismissNotice = useCallback(() => {
    clearNoticeTimer();
    setNotice(null);
  }, [clearNoticeTimer]);

  const notifySuccess = useCallback(
    (message: string, durationMs = DEFAULT_SUCCESS_DURATION_MS) => {
      clearNoticeTimer();
      const id = nextIdRef.current++;
      setNotice({ id, tone: 'success', message });
      if (durationMs > 0 && typeof window !== 'undefined') {
        timerRef.current = window.setTimeout(() => {
          setNotice((current) => (current?.id === id ? null : current));
        }, durationMs);
      }
    },
    [clearNoticeTimer]
  );

  const notifyError = useCallback(
    (
      message: string,
      options?: { onRetry?: () => void; retryLabel?: string; durationMs?: number }
    ) => {
      clearNoticeTimer();
      const id = nextIdRef.current++;
      setNotice({
        id,
        tone: 'error',
        message,
        onRetry: options?.onRetry,
        retryLabel: options?.retryLabel,
      });
      const durationMs = options?.durationMs ?? DEFAULT_ERROR_DURATION_MS;
      if (durationMs > 0 && typeof window !== 'undefined') {
        timerRef.current = window.setTimeout(() => {
          setNotice((current) => (current?.id === id ? null : current));
        }, durationMs);
      }
    },
    [clearNoticeTimer]
  );

  const isLoading = entries.length > 0;
  const blockingEntry = useMemo(() => {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (entries[i].mode === 'blocking') return entries[i];
    }
    return null;
  }, [entries]);
  const isBlocking = blockingEntry !== null;
  const activeLabel =
    blockingEntry?.label ?? (entries.length > 0 ? entries[entries.length - 1].label : null);

  // Blocking overlay stays mounted briefly so it can fade out smoothly.
  const [overlayMounted, setOverlayMounted] = useState(false);
  const [overlayVisible, setOverlayVisible] = useState(false);
  const lastOverlayLabelRef = useRef<string | null>(null);
  if (isBlocking) lastOverlayLabelRef.current = blockingEntry?.label ?? null;
  useEffect(() => {
    if (isBlocking) {
      setOverlayMounted(true);
      const raf = requestAnimationFrame(() => setOverlayVisible(true));
      return () => cancelAnimationFrame(raf);
    }
    setOverlayVisible(false);
    const timer = window.setTimeout(() => setOverlayMounted(false), 280);
    return () => window.clearTimeout(timer);
  }, [isBlocking]);

  const value = useMemo<LoadingContextValue>(
    () => ({
      isLoading,
      isBlocking,
      activeLabel,
      startLoading,
      stopLoading,
      withLoading,
      notifySuccess,
      notifyError,
      dismissNotice,
    }),
    [
      isLoading,
      isBlocking,
      activeLabel,
      startLoading,
      stopLoading,
      withLoading,
      notifySuccess,
      notifyError,
      dismissNotice,
    ]
  );

  return (
    <LoadingContext.Provider value={value}>
      {children}
      {(isLoading || overlayMounted || notice !== null) && (
        <div className="no-print pointer-events-none fixed inset-0 z-50">
          {isLoading && !isBlocking && !overlayMounted && (
            <div
              role="status"
              aria-live="polite"
              aria-label={activeLabel ?? 'Loading'}
              data-testid="global-loading-bar"
              className="fixed inset-x-0 top-3 flex justify-center px-4"
            >
              <div className="pos-pop-in flex items-center gap-2.5 rounded-full border border-white/[0.1] bg-[#1C1C1E]/90 backdrop-blur-xl pl-2.5 pr-4 py-1.5 shadow-2xl">
                <TriangleSpinner size={18} />
                <span className="text-xs font-medium text-[#F5F5F7]">{activeLabel ?? 'Saving…'}</span>
              </div>
            </div>
          )}

          {overlayMounted && (
            <div
              role="status"
              aria-live="polite"
              aria-busy={isBlocking}
              data-testid="global-loading-overlay"
              style={{ opacity: overlayVisible ? 1 : 0 }}
              className="pos-loader-scrim pointer-events-auto fixed inset-0 flex flex-col items-center justify-center gap-5 px-4"
            >
              <TriangleSpinner size={60} />
              <span data-preserve-white className="text-sm font-medium text-white/90 text-center">
                {lastOverlayLabelRef.current ?? 'Working…'}
              </span>
            </div>
          )}

          {notice && (
            <div className="fixed inset-x-0 bottom-5 flex justify-center px-4">
              <div
                role={notice.tone === 'error' ? 'alert' : 'status'}
                aria-live={notice.tone === 'error' ? 'assertive' : 'polite'}
                data-testid={`global-notice-${notice.tone}`}
                className={`pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-2xl border px-4 py-3 text-sm shadow-2xl ${
                  notice.tone === 'success'
                    ? 'border-[#30D158]/35 bg-[#141416] text-[#F5F5F7]'
                    : 'border-[#FF453A]/40 bg-[#141416] text-[#F5F5F7]'
                }`}
              >
                {notice.tone === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#30D158]" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF453A]" />
                )}
                <p className="min-w-0 flex-1 leading-snug">{notice.message}</p>
                {notice.tone === 'error' && notice.onRetry && (
                  <button
                    type="button"
                    onClick={() => {
                      const retry = notice.onRetry;
                      dismissNotice();
                      retry?.();
                    }}
                    className="shrink-0 rounded-lg bg-[#0A84FF] px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-[#0077ED]"
                  >
                    {notice.retryLabel ?? 'Retry'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={dismissNotice}
                  aria-label="Dismiss notification"
                  className="shrink-0 rounded-lg p-1 text-[#A1A1A6] transition hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </LoadingContext.Provider>
  );
};

export function useLoading(): LoadingContextValue {
  const context = useContext(LoadingContext);
  if (!context) {
    throw new Error('useLoading must be used within a LoadingProvider.');
  }
  return context;
}
