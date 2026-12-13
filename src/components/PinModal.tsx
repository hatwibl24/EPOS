import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Delete, X } from 'lucide-react';

interface PinModalProps {
  isOpen: boolean;
  title: string;
  subtitle: string;
  /** Optional initials or short label shown in a round avatar above the title. */
  avatarText?: string;
  /** Profile icon shown instead of the initials circle. */
  avatar?: React.ReactNode;
  /** Extra actions under the keypad, e.g. "Switch worker" or "Use password instead". */
  footer?: React.ReactNode;
  /** Lock screens cannot be dismissed. */
  hideClose?: boolean;
  onValidatePin: (
    pin: string
  ) =>
    | { ok: boolean; error?: string }
    | Promise<{ ok: boolean; error?: string }>;
  onClose: () => void;
}

/**
 * 4-digit PIN keypad dialog.
 *
 * Styling sticks to the colour classes that index.css re-maps per theme
 * (#1C1C1E surface, #2C2C2E keys, #0A84FF accent, text-white, border-white/*),
 * so it renders correctly in Dark, Midnight and Light themes.
 */
export const PinModal: React.FC<PinModalProps> = ({
  isOpen,
  title,
  subtitle,
  avatarText,
  avatar,
  footer,
  hideClose = false,
  onValidatePin,
  onClose,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);

  const pinRef = useRef('');
  const submittingRef = useRef(false);
  const openSessionRef = useRef(0);
  const submitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const validateRef = useRef(onValidatePin);
  const closeRef = useRef(onClose);

  validateRef.current = onValidatePin;
  closeRef.current = onClose;

  const cancelPendingSubmit = useCallback(() => {
    if (submitTimerRef.current !== null) {
      clearTimeout(submitTimerRef.current);
      submitTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    openSessionRef.current += 1;
    cancelPendingSubmit();
    submittingRef.current = false;
    setVerifying(false);
    pinRef.current = '';
    setPin('');
    setError('');
    return () => {
      cancelPendingSubmit();
    };
  }, [isOpen, title, subtitle, cancelPendingSubmit]);

  const submitPin = useCallback(
    async (candidate: string) => {
      cancelPendingSubmit();
      if (submittingRef.current || candidate.length !== 4) return;
      submittingRef.current = true;
      setVerifying(true);
      const sessionToken = openSessionRef.current;
      try {
        const result = await validateRef.current(candidate);
        if (sessionToken !== openSessionRef.current) return;
        if (result.ok) {
          setError('');
        } else {
          setError(result.error || 'Incorrect PIN');
          setShakeKey((k) => k + 1);
        }
        pinRef.current = '';
        setPin('');
      } catch (err) {
        if (sessionToken !== openSessionRef.current) return;
        setError(
          err instanceof Error && err.message.trim().length > 0
            ? err.message
            : 'Unable to verify PIN. Try again.'
        );
        setShakeKey((k) => k + 1);
        pinRef.current = '';
        setPin('');
      } finally {
        submittingRef.current = false;
        setVerifying(false);
      }
    },
    [cancelPendingSubmit]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      if (submittingRef.current || pinRef.current.length >= 4) return;
      const next = pinRef.current + digit;
      pinRef.current = next;
      setPin(next);
      setError('');
      if (next.length === 4) {
        cancelPendingSubmit();
        submitTimerRef.current = setTimeout(() => {
          submitTimerRef.current = null;
          submitPin(next);
        }, 120);
      }
    },
    [cancelPendingSubmit, submitPin]
  );

  const handleBackspace = useCallback(() => {
    cancelPendingSubmit();
    if (submittingRef.current) return;
    const next = pinRef.current.slice(0, -1);
    pinRef.current = next;
    setError('');
    setPin(next);
  }, [cancelPendingSubmit]);

  const handleClear = useCallback(() => {
    cancelPendingSubmit();
    if (submittingRef.current) return;
    pinRef.current = '';
    setError('');
    setPin('');
  }, [cancelPendingSubmit]);

  const handleModalClose = useCallback(() => {
    openSessionRef.current += 1;
    cancelPendingSubmit();
    submittingRef.current = false;
    setVerifying(false);
    pinRef.current = '';
    setPin('');
    setError('');
    closeRef.current();
  }, [cancelPendingSubmit]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (!hideClose) handleModalClose();
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        handleBackspace();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (pinRef.current.length === 4) {
          submitPin(pinRef.current);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, hideClose, handleDigit, handleBackspace, handleModalClose, submitPin]);

  if (!isOpen) return null;

  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  const keyClass =
    'pos-pin-key h-[60px] rounded-2xl bg-[#2C2C2E] text-[26px] font-display font-medium text-white ' +
    'active:scale-[0.95] transition-transform duration-100 select-none ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] disabled:opacity-50';
  const quietKeyClass =
    'h-[60px] rounded-2xl text-[#86868B] hover:text-white active:scale-[0.95] transition-transform duration-100 select-none ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF] disabled:opacity-50';

  return (
    <div
      className="pos-scrim fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-modal-title"
      onMouseDown={(e) => {
        if (!hideClose && e.target === e.currentTarget) handleModalClose();
      }}
    >
      <div className="pos-pop-in w-full max-w-[360px] max-h-[94dvh] overflow-y-auto rounded-[28px] bg-[#1C1C1E] border border-white/[0.08] shadow-2xl">
        <div className="relative px-6 pt-7 pb-1 text-center">
          {!hideClose && (
            <button
              type="button"
              onClick={handleModalClose}
              aria-label="Close PIN keypad"
              className="absolute right-3.5 top-3.5 rounded-full p-2 text-[#86868B] hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          )}

          {avatar ? (
            <div className="mx-auto mb-3 flex justify-center" aria-hidden="true">
              {avatar}
            </div>
          ) : avatarText && (
            <div
              aria-hidden="true"
              data-preserve-white
              className="mx-auto mb-3 h-14 w-14 rounded-full bg-[#0A84FF] text-white flex items-center justify-center text-lg font-display font-semibold tracking-tight"
            >
              {avatarText}
            </div>
          )}

          <h2
            id="pin-modal-title"
            className="text-lg font-display font-semibold tracking-tight text-white truncate px-6"
          >
            {title}
          </h2>
          {subtitle && (
            <p className="text-xs text-[#86868B] mt-1 truncate">{subtitle}</p>
          )}
        </div>

        <div className="px-6 pt-6 pb-6">
          {/* PIN dots */}
          <div
            key={shakeKey}
            className={`flex items-center justify-center gap-5 mb-3 ${
              shakeKey > 0 && error ? 'pos-shake' : ''
            }`}
            aria-hidden="true"
          >
            {[0, 1, 2, 3].map((index) => {
              const filled = index < pin.length;
              return (
                <div
                  key={index}
                  className={`h-3.5 w-3.5 rounded-full transition-all duration-150 ${
                    error
                      ? 'bg-[#FF453A]'
                      : filled
                      ? 'bg-[#0A84FF] scale-110'
                      : 'border-2 border-white/25'
                  }`}
                />
              );
            })}
          </div>

          <div className="min-h-6 flex items-center justify-center mb-5" aria-live="polite">
            {error ? (
              <p className="text-xs font-medium text-[#FF453A] text-center">{error}</p>
            ) : verifying ? (
              <p className="text-xs text-[#86868B] text-center">Checking…</p>
            ) : (
              <p className="text-xs text-[#86868B] text-center">Enter your 4-digit PIN</p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {digits.map((d) => (
              <button
                key={d}
                type="button"
                disabled={verifying}
                onClick={() => handleDigit(d)}
                className={keyClass}
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              disabled={verifying}
              onClick={handleClear}
              className={`${quietKeyClass} text-xs font-semibold`}
            >
              Clear
            </button>
            <button
              type="button"
              disabled={verifying}
              onClick={() => handleDigit('0')}
              className={keyClass}
            >
              0
            </button>
            <button
              type="button"
              disabled={verifying}
              onClick={handleBackspace}
              aria-label="Backspace"
              className={`${quietKeyClass} flex items-center justify-center`}
            >
              <Delete className="h-5 w-5" />
            </button>
          </div>
          {footer && <div className="mt-5 flex flex-col items-center gap-2">{footer}</div>}
        </div>
      </div>
    </div>
  );
};
