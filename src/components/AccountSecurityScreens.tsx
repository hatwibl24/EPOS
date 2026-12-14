import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Mail, ShieldCheck, X } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { useAuthScreenScale } from '../lib/useAuthScreenScale';

/**
 * Real (production) security screens:
 * - SixDigitCodeInput: the 6 boxes used for every emailed code
 * - DeviceVerificationScreen: approve a new device with an emailed code
 * - SetManagerPinScreen: managers without a PIN create one
 * - ChangeEmailDialog: Settings → change email (code to current email, then new)
 */

const errorText = 'text-xs font-medium text-[#FF453A]';
const primaryButton =
  'w-full rounded-full bg-[#0A84FF] hover:bg-[#0077ED] active:scale-[0.99] disabled:opacity-60 py-3 sm:py-3.5 px-5 text-sm font-semibold text-white transition-all flex items-center justify-center gap-2';
const quietLink = 'text-xs font-semibold text-[#0A84FF] hover:text-[#409CFF] transition-colors disabled:opacity-50';

// ---------------------------------------------------------------------------
// 6-digit code input
// ---------------------------------------------------------------------------

export const SixDigitCodeInput: React.FC<{
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  label?: string;
}> = ({ value, onChange, onComplete, disabled, autoFocus = true, label = 'Verification code' }) => {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? '');

  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);

  const setAt = (index: number, raw: string) => {
    const only = raw.replace(/\D/g, '');
    if (only.length > 1) {
      const next = (value.slice(0, index) + only).slice(0, 6);
      onChange(next);
      refs.current[Math.min(next.length, 5)]?.focus();
      if (next.length === 6) onComplete?.(next);
      return;
    }
    const chars = digits.slice();
    chars[index] = only;
    const next = chars.join('').slice(0, 6);
    onChange(next);
    if (only && index < 5) refs.current[index + 1]?.focus();
    if (only && next.length === 6) onComplete?.(next);
  };

  const box = (index: number) => (
    <input
      key={index}
      ref={(el) => {
        refs.current[index] = el;
      }}
      type="text"
      inputMode="numeric"
      autoComplete={index === 0 ? 'one-time-code' : 'off'}
      maxLength={6}
      disabled={disabled}
      value={digits[index]}
      aria-label={`${label} digit ${index + 1}`}
      onChange={(e) => setAt(index, e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Backspace' && !digits[index] && index > 0) {
          refs.current[index - 1]?.focus();
          onChange(value.slice(0, index - 1));
        }
      }}
      onPaste={(e) => {
        const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
        if (!pasted) return;
        e.preventDefault();
        onChange(pasted);
        refs.current[Math.min(pasted.length, 5)]?.focus();
        if (pasted.length === 6) onComplete?.(pasted);
      }}
      className="h-13 w-11 sm:h-14 sm:w-12 rounded-2xl bg-[#1C1C1E] border border-white/[0.1] text-center font-mono text-xl font-semibold text-white focus:outline-none focus:border-[#0A84FF] disabled:opacity-60 transition-colors"
    />
  );

  return (
    <div className="flex items-center justify-center gap-1.5 sm:gap-2" role="group" aria-label={label}>
      {[0, 1, 2].map(box)}
      <span className="px-0.5 text-lg font-mono text-[#6E6E73] select-none" aria-hidden="true">
        –
      </span>
      {[3, 4, 5].map(box)}
    </div>
  );
};

const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  useAuthScreenScale();
  return (
  <div className="min-h-dvh bg-black text-[#F5F5F7] flex flex-col items-center justify-center px-5 py-6">
    <main className="w-full max-w-[380px] mx-auto space-y-5">
      <div className="text-center">
        <div className="inline-flex items-center justify-center gap-2 text-sm sm:text-base font-display font-semibold tracking-tight text-white">
          <BrandMark className="h-4 w-4 sm:h-5 sm:w-5 text-white shrink-0" />
          <span>Point of Sale</span>
        </div>
      </div>
      {children}
    </main>
  </div>
  );
};

// ---------------------------------------------------------------------------
// New device approval
// ---------------------------------------------------------------------------

export const DeviceVerificationScreen: React.FC<{
  email: string;
  onSendCode: () => Promise<void>;
  onVerify: (code: string) => Promise<void>;
  onSignOut: () => void;
}> = ({ email, onSendCode, onVerify, onSignOut }) => {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const sentOnce = useRef(false);

  const send = async () => {
    setError('');
    setBusy(true);
    try {
      await onSendCode();
      setNotice(`We emailed a 6-digit code to ${email}.`);
      setCooldown(60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the code. Try again.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (sentOnce.current) return;
    sentOnce.current = true;
    void send();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  const verify = async (value: string) => {
    if (value.length !== 6 || busy) return;
    setError('');
    setBusy(true);
    try {
      await onVerify(value);
    } catch (err) {
      setCode('');
      setError(err instanceof Error ? err.message : 'That code did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <div className="text-center space-y-2">
        <div className="mx-auto h-12 w-12 rounded-full bg-[#0A84FF]/15 text-[#0A84FF] flex items-center justify-center">
          <ShieldCheck className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="text-2xl sm:text-[28px] font-display font-bold tracking-[-0.03em] text-white">
          New device sign-in
        </h1>
        <p className="text-xs sm:text-sm text-[#A1A1A6]">
          For your security, enter the code we emailed to{' '}
          <span className="text-white font-medium">{email}</span>. You only do this once on this device.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void verify(code);
        }}
        className="space-y-4"
      >
        <SixDigitCodeInput value={code} onChange={setCode} onComplete={(v) => void verify(v)} disabled={busy} />
        {error && <p className={`${errorText} text-center`} role="alert">{error}</p>}
        {!error && notice && <p className="text-xs text-[#86868B] text-center">{notice}</p>}
        <button type="submit" disabled={busy || code.length !== 6} className={primaryButton}>
          <span>{busy ? 'Checking…' : 'Approve this device'}</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </form>

      <div className="flex items-center justify-between">
        <button type="button" onClick={() => void send()} disabled={busy || cooldown > 0} className={quietLink}>
          {cooldown > 0 ? `Send new code in ${cooldown}s` : 'Send new code'}
        </button>
        <button type="button" onClick={onSignOut} className="text-xs font-medium text-[#8E8E93] hover:text-white transition-colors">
          Sign out
        </button>
      </div>
    </Shell>
  );
};

// ---------------------------------------------------------------------------
// Managers without a PIN (accounts created before PINs moved to the server)
// ---------------------------------------------------------------------------

export const SetManagerPinScreen: React.FC<{
  name: string;
  onSave: (pin: string) => Promise<void>;
  onSignOut: () => void;
}> = ({ name, onSave, onSignOut }) => {
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const pinInput =
    'w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-3 text-center font-mono text-xl tracking-[0.6em] text-white placeholder:text-[#6E6E73] placeholder:tracking-[0.3em] focus:outline-none focus:border-[#0A84FF] transition-colors';

  return (
    <Shell>
      <div className="text-center space-y-2">
        <h1 className="text-2xl sm:text-[28px] font-display font-bold tracking-[-0.03em] text-white">
          Create your Manager PIN
        </h1>
        <p className="text-xs sm:text-sm text-[#A1A1A6]">
          {name ? `${name}, you` : 'You'} use this 4-digit PIN to reopen the app and to approve voids and refunds.
        </p>
      </div>
      <form
        className="space-y-3.5"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!/^\d{4}$/.test(pin)) return setError('PIN must be exactly 4 digits.');
          if (pin !== confirm) return setError('The two PINs do not match.');
          setError('');
          setBusy(true);
          try {
            await onSave(pin);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save your PIN.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <input
          aria-label="New 4-digit PIN"
          type="password"
          inputMode="numeric"
          maxLength={4}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
          placeholder="••••"
          className={pinInput}
          autoFocus
        />
        <input
          aria-label="Confirm 4-digit PIN"
          type="password"
          inputMode="numeric"
          maxLength={4}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value.replace(/\D/g, '').slice(0, 4))}
          placeholder="Confirm"
          className={pinInput}
        />
        {error && <p className={errorText} role="alert">{error}</p>}
        <button type="submit" disabled={busy} className={primaryButton}>
          <span>{busy ? 'Saving…' : 'Save PIN'}</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </form>
      <p className="text-center">
        <button type="button" onClick={onSignOut} className="text-xs font-medium text-[#8E8E93] hover:text-white transition-colors">
          Sign out
        </button>
      </p>
    </Shell>
  );
};

// ---------------------------------------------------------------------------
// Settings → change email
// ---------------------------------------------------------------------------

export const ChangeEmailDialog: React.FC<{
  isOpen: boolean;
  currentEmail: string;
  onRequestChange: (newEmail: string) => Promise<void>;
  onVerifyCode: (email: string, code: string) => Promise<void>;
  onFinished: (newEmail: string) => Promise<void>;
  onClose: () => void;
}> = ({ isOpen, currentEmail, onRequestChange, onVerifyCode, onFinished, onClose }) => {
  const [step, setStep] = useState<'enter' | 'current' | 'new' | 'done'>('enter');
  const [newEmail, setNewEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setStep('enter');
      setNewEmail('');
      setCode('');
      setError('');
      setBusy(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const run = async (fn: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setCode('');
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const verify = (value: string) =>
    run(async () => {
      if (step === 'current') {
        await onVerifyCode(currentEmail, value);
        setCode('');
        setStep('new');
      } else if (step === 'new') {
        await onVerifyCode(newEmail.trim(), value);
        await onFinished(newEmail.trim());
        setStep('done');
      }
    });

  return (
    <div className="pos-scrim fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="change-email-title">
      <div className="pos-pop-in w-full max-w-[400px] rounded-[28px] bg-[#1C1C1E] border border-white/[0.08] shadow-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-full bg-[#0A84FF]/15 text-[#0A84FF] flex items-center justify-center shrink-0">
              <Mail className="h-4 w-4" aria-hidden="true" />
            </div>
            <h2 id="change-email-title" className="text-base font-display font-semibold text-white">
              Change email
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-[#86868B] hover:text-white transition-colors">
            <X className="h-4 w-4" />
          </button>
        </div>

        {step === 'enter' && (
          <form
            className="space-y-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const clean = newEmail.trim().toLowerCase();
                if (clean === currentEmail.trim().toLowerCase()) throw new Error('That is already your email.');
                await onRequestChange(clean);
                setStep('current');
              });
            }}
          >
            <p className="text-xs text-[#A1A1A6]">
              Current: <span className="text-white">{currentEmail}</span>
            </p>
            <input
              type="email"
              autoComplete="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="New email address"
              aria-label="New email address"
              className="w-full rounded-2xl bg-[#2C2C2E] border border-white/[0.06] px-4 py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF]"
              autoFocus
            />
            {error && <p className={errorText} role="alert">{error}</p>}
            <button type="submit" disabled={busy || !newEmail.trim()} className={primaryButton}>
              {busy ? 'Sending code…' : 'Send code to my current email'}
            </button>
          </form>
        )}

        {(step === 'current' || step === 'new') && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void verify(code);
            }}
          >
            <p className="text-xs sm:text-sm text-[#A1A1A6] text-center">
              {step === 'current' ? (
                <>Step 1 of 2: enter the code we sent to your current email <span className="text-white">{currentEmail}</span>.</>
              ) : (
                <>Step 2 of 2: enter the code we sent to your new email <span className="text-white">{newEmail.trim()}</span>.</>
              )}
            </p>
            <SixDigitCodeInput value={code} onChange={setCode} onComplete={(v) => void verify(v)} disabled={busy} />
            {error && <p className={`${errorText} text-center`} role="alert">{error}</p>}
            <button type="submit" disabled={busy || code.length !== 6} className={primaryButton}>
              {busy ? 'Checking…' : 'Confirm'}
            </button>
          </form>
        )}

        {step === 'done' && (
          <div className="space-y-4 text-center">
            <p className="text-sm text-white">Your email is now {newEmail.trim()}.</p>
            <button type="button" onClick={onClose} className={primaryButton}>
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Passwords
// ---------------------------------------------------------------------------

const passwordInput =
  'w-full rounded-2xl bg-[#1C1C1E] border border-white/[0.06] px-4 py-2.5 sm:py-3 text-sm text-white placeholder:text-[#6E6E73] focus:outline-none focus:border-[#0A84FF] transition-colors';

function checkNewPassword(password: string, confirm: string): string {
  if (password.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Use letters and at least one number.';
  if (password !== confirm) return 'The two passwords do not match.';
  return '';
}

const NewPasswordFields: React.FC<{
  password: string;
  confirm: string;
  onPassword: (v: string) => void;
  onConfirm: (v: string) => void;
  idPrefix: string;
}> = ({ password, confirm, onPassword, onConfirm, idPrefix }) => (
  <div className="grid grid-cols-1 gap-3">
    <div>
      <label htmlFor={`${idPrefix}-new`} className="block text-xs font-semibold text-white mb-1.5">
        New password
      </label>
      <input
        id={`${idPrefix}-new`}
        type="password"
        autoComplete="new-password"
        value={password}
        onChange={(e) => onPassword(e.target.value)}
        placeholder="At least 8 characters"
        className={passwordInput}
      />
    </div>
    <div>
      <label htmlFor={`${idPrefix}-confirm`} className="block text-xs font-semibold text-white mb-1.5">
        Confirm new password
      </label>
      <input
        id={`${idPrefix}-confirm`}
        type="password"
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => onConfirm(e.target.value)}
        placeholder="Type it again"
        className={passwordInput}
      />
    </div>
  </div>
);

/** Login → "Forgot password?": email → 6-digit code + new password. Works on any device. */
export const ForgotPasswordPanel: React.FC<{
  initialEmail?: string;
  onSendCode: (email: string) => Promise<void>;
  onReset: (email: string, code: string, newPassword: string) => Promise<void>;
  onBack: () => void;
}> = ({ initialEmail = '', onSendCode, onReset, onBack }) => {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const send = async () => {
    setError('');
    setBusy(true);
    try {
      await onSendCode(email.trim());
      setNotice(`If ${email.trim()} has an account, a 6-digit code is on its way. Check spam too.`);
      setStep('code');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-base font-display font-semibold text-white">Reset your password</h2>
        <p className="text-xs text-[#A1A1A6]">
          {step === 'email'
            ? "Enter your account email. We'll send you a 6-digit code."
            : notice}
        </p>
      </div>

      {step === 'email' ? (
        <form
          className="space-y-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            type="email"
            autoComplete="email"
            aria-label="Account email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className={passwordInput}
            autoFocus
          />
          {error && <p className={errorText} role="alert">{error}</p>}
          <button type="submit" disabled={busy || !email.trim()} className={primaryButton}>
            <span>{busy ? 'Sending…' : 'Send reset code'}</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </form>
      ) : (
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (code.length !== 6) return setError('Enter the 6-digit code from your email.');
            const problem = checkNewPassword(password, confirm);
            if (problem) return setError(problem);
            setError('');
            setBusy(true);
            try {
              await onReset(email.trim(), code, password);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Could not reset your password.');
            } finally {
              setBusy(false);
            }
          }}
        >
          <SixDigitCodeInput value={code} onChange={setCode} disabled={busy} label="Reset code" />
          <NewPasswordFields
            password={password}
            confirm={confirm}
            onPassword={setPassword}
            onConfirm={setConfirm}
            idPrefix="reset"
          />
          {error && <p className={errorText} role="alert">{error}</p>}
          <button type="submit" disabled={busy} className={primaryButton}>
            <span>{busy ? 'Saving…' : 'Save new password'}</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
          <p className="text-center">
            <button type="button" onClick={() => void send()} disabled={busy} className={quietLink}>
              Send a new code
            </button>
          </p>
        </form>
      )}

      <p className="text-center">
        <button type="button" onClick={onBack} className="text-xs font-medium text-[#8E8E93] hover:text-white transition-colors">
          Back to sign in
        </button>
      </p>
    </div>
  );
};

/** Opened from the reset link in the email (same browser): choose a new password. */
export const SetNewPasswordScreen: React.FC<{
  email: string;
  onSave: (password: string) => Promise<void>;
  onCancel: () => void;
}> = ({ email, onSave, onCancel }) => {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Shell>
      <div className="text-center space-y-2">
        <h1 className="text-2xl sm:text-[28px] font-display font-bold tracking-[-0.03em] text-white">
          Choose a new password
        </h1>
        <p className="text-xs sm:text-sm text-[#A1A1A6]">
          For <span className="text-white">{email}</span>
        </p>
      </div>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const problem = checkNewPassword(password, confirm);
          if (problem) return setError(problem);
          setError('');
          setBusy(true);
          try {
            await onSave(password);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not save your password.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <NewPasswordFields
          password={password}
          confirm={confirm}
          onPassword={setPassword}
          onConfirm={setConfirm}
          idPrefix="recovery"
        />
        {error && <p className={errorText} role="alert">{error}</p>}
        <button type="submit" disabled={busy} className={primaryButton}>
          <span>{busy ? 'Saving…' : 'Save new password'}</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </form>
      <p className="text-center">
        <button type="button" onClick={onCancel} className="text-xs font-medium text-[#8E8E93] hover:text-white transition-colors">
          Cancel
        </button>
      </p>
    </Shell>
  );
};

/** Settings → Change password: security code to the account email, then the new password. */
export const ChangePasswordDialog: React.FC<{
  isOpen: boolean;
  email: string;
  onSendCode: () => Promise<void>;
  onChange: (password: string, code: string) => Promise<void>;
  onClose: () => void;
}> = ({ isOpen, email, onSendCode, onChange, onClose }) => {
  const [step, setStep] = useState<'start' | 'code' | 'done'>('start');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setStep('start');
      setCode('');
      setPassword('');
      setConfirm('');
      setError('');
      setBusy(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const send = async () => {
    setError('');
    setBusy(true);
    try {
      await onSendCode();
      setStep('code');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pos-scrim fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="change-password-title">
      <div className="pos-pop-in w-full max-w-[400px] max-h-[94dvh] overflow-y-auto rounded-[28px] bg-[#1C1C1E] border border-white/[0.08] shadow-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-full bg-[#0A84FF]/15 text-[#0A84FF] flex items-center justify-center shrink-0">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </div>
            <h2 id="change-password-title" className="text-base font-display font-semibold text-white">
              Change password
            </h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-[#86868B] hover:text-white transition-colors">
            <X className="h-4 w-4" />
          </button>
        </div>

        {step === 'start' && (
          <div className="space-y-4">
            <p className="text-xs sm:text-sm text-[#A1A1A6]">
              To keep your account safe we'll email a 6-digit security code to <span className="text-white">{email}</span> first.
            </p>
            {error && <p className={errorText} role="alert">{error}</p>}
            <button type="button" onClick={() => void send()} disabled={busy} className={primaryButton}>
              {busy ? 'Sending…' : 'Send security code'}
            </button>
          </div>
        )}

        {step === 'code' && (
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (code.length !== 6) return setError('Enter the 6-digit code from your email.');
              const problem = checkNewPassword(password, confirm);
              if (problem) return setError(problem);
              setError('');
              setBusy(true);
              try {
                await onChange(password, code);
                setStep('done');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Could not change your password.');
              } finally {
                setBusy(false);
              }
            }}
          >
            <p className="text-xs text-[#A1A1A6] text-center">Enter the code we sent to {email}.</p>
            <SixDigitCodeInput value={code} onChange={setCode} disabled={busy} label="Security code" />
            <NewPasswordFields
              password={password}
              confirm={confirm}
              onPassword={setPassword}
              onConfirm={setConfirm}
              idPrefix="change"
            />
            {error && <p className={errorText} role="alert">{error}</p>}
            <button type="submit" disabled={busy} className={primaryButton}>
              {busy ? 'Saving…' : 'Change password'}
            </button>
            <p className="text-center">
              <button type="button" onClick={() => void send()} disabled={busy} className={quietLink}>
                Send a new code
              </button>
            </p>
          </form>
        )}

        {step === 'done' && (
          <div className="space-y-4 text-center">
            <p className="text-sm text-white">Your password has been changed.</p>
            <button type="button" onClick={onClose} className={primaryButton}>
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
