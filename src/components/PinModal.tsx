import React, { useEffect, useState } from 'react';
import { Delete, X } from 'lucide-react';

interface PinModalProps {
  isOpen: boolean;
  title: string;
  subtitle: string;
  expectedPin?: string;
  demoPinHint?: string;
  onValidatePin?: (pin: string) => { ok: boolean; error?: string };
  onSuccess?: () => void;
  onClose: () => void;
}

export const PinModal: React.FC<PinModalProps> = ({
  isOpen,
  title,
  subtitle,
  expectedPin,
  demoPinHint,
  onValidatePin,
  onSuccess,
  onClose,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setPin('');
      setError('');
    }
  }, [isOpen, title, subtitle]);

  const submitPin = (candidate: string) => {
    if (onValidatePin) {
      const result = onValidatePin(candidate);
      if (result.ok) {
        setError('');
      } else {
        setError(result.error || 'Incorrect PIN');
        setPin('');
      }
      return;
    }

    if (expectedPin !== undefined && candidate === expectedPin) {
      setError('');
      onSuccess?.();
    } else {
      setError('Incorrect PIN');
      setPin('');
    }
  };

  const handleDigit = (digit: string) => {
    if (pin.length >= 4) return;
    const next = pin + digit;
    setPin(next);
    setError('');
    if (next.length === 4) {
      setTimeout(() => submitPin(next), 90);
    }
  };

  const handleBackspace = () => {
    setError('');
    setPin((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setError('');
    setPin('');
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        handleDigit(e.key);
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
        return;
      }
      if (e.key === 'Enter' && pin.length === 4) {
        e.preventDefault();
        submitPin(pin);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!isOpen) return null;

  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xl p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-modal-title"
    >
      <div className="w-full max-w-[340px] max-h-[92dvh] overflow-y-auto rounded-3xl bg-[#1C1C1E]/95 border border-white/[0.1] shadow-2xl">
        <div className="flex items-start justify-between px-6 pt-6 pb-2">
          <div>
            <h2
              id="pin-modal-title"
              className="text-lg font-display font-semibold tracking-tight text-white"
            >
              {title}
            </h2>
            <p className="text-xs text-[#86868B] mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PIN keypad"
            className="rounded-full p-1.5 text-[#86868B] hover:bg-white/[0.08] hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-6 pt-5 pb-7">
          {/* Minimalist 4-dot PIN indicator */}
          <div className="flex items-center justify-center gap-4 mb-3">
            {[0, 1, 2, 3].map((index) => {
              const filled = index < pin.length;
              return (
                <div
                  key={index}
                  className={`h-3.5 w-3.5 rounded-full transition-all duration-150 ${
                    error
                      ? 'bg-[#FF453A]'
                      : filled
                      ? 'bg-white scale-110'
                      : 'border border-white/25 bg-transparent'
                  }`}
                />
              );
            })}
          </div>

          <div className="min-h-6 flex items-center justify-center mb-5">
            {error ? (
              <p className="text-xs font-medium text-[#FF453A] text-center">{error}</p>
            ) : (
              <p className="text-xs text-[#86868B] text-center">
                Enter your 4-digit PIN
                {demoPinHint ? (
                  <>
                    {' '}
                    <span aria-hidden="true">·</span>{' '}
                    <span className="font-mono text-[#A1A1A6] tabular-nums">{demoPinHint}</span>
                  </>
                ) : null}
              </p>
            )}
          </div>

          {/* Apple-style clean keypad */}
          <div className="grid grid-cols-3 gap-3">
            {digits.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => handleDigit(d)}
                className="h-14 rounded-2xl bg-white/[0.07] text-2xl font-normal text-white hover:bg-white/[0.13] active:scale-[0.96] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={handleClear}
              className="h-14 rounded-2xl text-xs font-medium text-[#86868B] hover:bg-white/[0.06] hover:text-white active:scale-[0.96] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => handleDigit('0')}
              className="h-14 rounded-2xl bg-white/[0.07] text-2xl font-normal text-white hover:bg-white/[0.13] active:scale-[0.96] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
            >
              0
            </button>
            <button
              type="button"
              onClick={handleBackspace}
              aria-label="Backspace"
              className="h-14 rounded-2xl flex items-center justify-center text-[#A1A1A6] hover:bg-white/[0.06] hover:text-white active:scale-[0.96] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A84FF]"
            >
              <Delete className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
