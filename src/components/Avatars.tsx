import React from 'react';

/**
 * Profile icons.
 * - Managers: m1..m3 (Lion, Owl, Tiger)
 * - Workers:  w1..w5 (Fox, Panda, Cat, Rabbit, Penguin)
 * - Extra workers (more than 5 in a store): generated "g:<n>" critters,
 *   each a unique colour / ear / eye combination.
 * All are flat SVGs so they stay crisp, tiny and theme-independent.
 */

export const MANAGER_AVATARS = ['m1', 'm2', 'm3'] as const;
export const WORKER_AVATARS = ['w1', 'w2', 'w3', 'w4', 'w5'] as const;

const AVATAR_PATTERN = /^(m[1-3]|w[1-5]|g:[0-9]{1,6})$/;

export function isAvatarKey(value: unknown): value is string {
  return typeof value === 'string' && AVATAR_PATTERN.test(value);
}

export function avatarLabel(key: string): string {
  const names: Record<string, string> = {
    m1: 'Lion',
    m2: 'Owl',
    m3: 'Tiger',
    w1: 'Fox',
    w2: 'Panda',
    w3: 'Cat',
    w4: 'Rabbit',
    w5: 'Penguin',
  };
  if (names[key]) return names[key];
  const n = Number(key.slice(2));
  return `Critter ${Number.isFinite(n) ? n : ''}`.trim();
}

/** Icons a worker may pick: the 5 presets not taken, else fresh generated ones. */
export function workerAvatarOptions(taken: string[], count = 5): string[] {
  const used = new Set(taken);
  const free = WORKER_AVATARS.filter((k) => !used.has(k));
  if (free.length > 0) return [...free];
  const out: string[] = [];
  for (let n = 1; out.length < count && n < 1_000_000; n++) {
    const key = `g:${n}`;
    if (!used.has(key)) out.push(key);
  }
  return out;
}

export function randomFrom<T>(items: readonly T[]): T {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return items[buf[0] % items.length];
}

const eye = (cx: number, cy: number, r = 2.6) => (
  <>
    <circle cx={cx} cy={cy} r={r} fill="#1D1D1F" />
    <circle cx={cx + r * 0.35} cy={cy - r * 0.35} r={r * 0.35} fill="#fff" />
  </>
);

function Preset({ id }: { id: string }) {
  switch (id) {
    case 'm1': // Lion with crown
      return (
        <>
          <rect width="64" height="64" fill="#F59E0B" />
          <circle cx="32" cy="36" r="21" fill="#B45309" />
          <circle cx="32" cy="37" r="14" fill="#FCD34D" />
          <path d="M20 16 L24 9 L28 14 L32 7 L36 14 L40 9 L44 16 Z" fill="#FDE68A" stroke="#92400E" strokeWidth="1.2" />
          {eye(27, 35)}
          {eye(37, 35)}
          <path d="M29 41 Q32 44 35 41" stroke="#92400E" strokeWidth="1.8" fill="none" strokeLinecap="round" />
          <ellipse cx="32" cy="39" rx="2.6" ry="1.8" fill="#92400E" />
        </>
      );
    case 'm2': // Owl
      return (
        <>
          <rect width="64" height="64" fill="#7C3AED" />
          <path d="M16 22 L20 12 L26 19 Z M48 22 L44 12 L38 19 Z" fill="#C4B5FD" />
          <ellipse cx="32" cy="37" rx="17" ry="19" fill="#C4B5FD" />
          <circle cx="25" cy="32" r="7" fill="#fff" />
          <circle cx="39" cy="32" r="7" fill="#fff" />
          {eye(25, 32, 3.4)}
          {eye(39, 32, 3.4)}
          <path d="M29.5 38 L32 43 L34.5 38 Z" fill="#F59E0B" />
          <path d="M24 48 Q32 52 40 48" stroke="#7C3AED" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        </>
      );
    case 'm3': // Tiger
      return (
        <>
          <rect width="64" height="64" fill="#0F766E" />
          <circle cx="18" cy="20" r="6" fill="#FB923C" />
          <circle cx="46" cy="20" r="6" fill="#FB923C" />
          <circle cx="32" cy="35" r="18" fill="#FB923C" />
          <path d="M32 17 L32 24 M24 19 L26 25 M40 19 L38 25 M15 33 L21 34 M49 33 L43 34" stroke="#1D1D1F" strokeWidth="2.2" strokeLinecap="round" />
          <ellipse cx="32" cy="42" rx="9" ry="6" fill="#FFEDD5" />
          {eye(26, 33)}
          {eye(38, 33)}
          <ellipse cx="32" cy="39" rx="2.4" ry="1.7" fill="#1D1D1F" />
        </>
      );
    case 'w1': // Fox
      return (
        <>
          <rect width="64" height="64" fill="#1E3A8A" />
          <path d="M14 14 L24 22 L18 30 Z M50 14 L40 22 L46 30 Z" fill="#F97316" />
          <path d="M14 26 Q32 10 50 26 L40 46 Q32 54 24 46 Z" fill="#F97316" />
          <path d="M22 36 Q32 30 42 36 L36 46 Q32 50 28 46 Z" fill="#FFF7ED" />
          {eye(25, 32)}
          {eye(39, 32)}
          <ellipse cx="32" cy="44" rx="2.4" ry="1.8" fill="#1D1D1F" />
        </>
      );
    case 'w2': // Panda
      return (
        <>
          <rect width="64" height="64" fill="#10B981" />
          <circle cx="18" cy="19" r="7" fill="#1D1D1F" />
          <circle cx="46" cy="19" r="7" fill="#1D1D1F" />
          <circle cx="32" cy="35" r="19" fill="#fff" />
          <ellipse cx="25" cy="33" rx="5" ry="6.5" fill="#1D1D1F" transform="rotate(-20 25 33)" />
          <ellipse cx="39" cy="33" rx="5" ry="6.5" fill="#1D1D1F" transform="rotate(20 39 33)" />
          <circle cx="25.5" cy="32.5" r="1.6" fill="#fff" />
          <circle cx="38.5" cy="32.5" r="1.6" fill="#fff" />
          <ellipse cx="32" cy="41" rx="2.6" ry="1.8" fill="#1D1D1F" />
          <path d="M29 44 Q32 46.5 35 44" stroke="#1D1D1F" strokeWidth="1.5" fill="none" strokeLinecap="round" />
        </>
      );
    case 'w3': // Cat
      return (
        <>
          <rect width="64" height="64" fill="#0EA5E9" />
          <path d="M15 12 L26 22 L15 28 Z M49 12 L38 22 L49 28 Z" fill="#64748B" />
          <circle cx="32" cy="35" r="18" fill="#94A3B8" />
          {eye(25, 33, 2.8)}
          {eye(39, 33, 2.8)}
          <path d="M30 39 L34 39 L32 41.5 Z" fill="#F472B6" />
          <path d="M16 38 L25 39 M16 42 L25 41 M48 38 L39 39 M48 42 L39 41" stroke="#F8FAFC" strokeWidth="1.2" strokeLinecap="round" />
        </>
      );
    case 'w4': // Rabbit
      return (
        <>
          <rect width="64" height="64" fill="#EC4899" />
          <ellipse cx="24" cy="15" rx="5" ry="13" fill="#FCE7F3" />
          <ellipse cx="40" cy="15" rx="5" ry="13" fill="#FCE7F3" />
          <ellipse cx="24" cy="15" rx="2.2" ry="9" fill="#F9A8D4" />
          <ellipse cx="40" cy="15" rx="2.2" ry="9" fill="#F9A8D4" />
          <circle cx="32" cy="38" r="17" fill="#FCE7F3" />
          {eye(26, 36)}
          {eye(38, 36)}
          <ellipse cx="32" cy="42" rx="2.2" ry="1.6" fill="#DB2777" />
          <rect x="30" y="44.5" width="4" height="4" rx="1" fill="#fff" stroke="#F9A8D4" strokeWidth="0.8" />
        </>
      );
    case 'w5': // Penguin
      return (
        <>
          <rect width="64" height="64" fill="#6366F1" />
          <ellipse cx="32" cy="36" rx="19" ry="21" fill="#1E293B" />
          <ellipse cx="32" cy="40" rx="13" ry="15" fill="#F8FAFC" />
          {eye(26, 31)}
          {eye(38, 31)}
          <path d="M28 37 L36 37 L32 42 Z" fill="#F59E0B" />
        </>
      );
    default:
      return null;
  }
}

/** Generated critter for stores with more than 5 workers: unique per number. */
function Generated({ n }: { n: number }) {
  const hue = Math.round((n * 137.508) % 360);
  const bg = `hsl(${hue} 70% 42%)`;
  const face = `hsl(${(hue + 40) % 360} 85% 78%)`;
  const ear = `hsl(${(hue + 40) % 360} 60% 60%)`;
  const earStyle = n % 4;
  const eyeStyle = Math.floor(n / 4) % 3;
  const ears =
    earStyle === 0 ? (
      <>
        <circle cx="18" cy="20" r="7" fill={ear} />
        <circle cx="46" cy="20" r="7" fill={ear} />
      </>
    ) : earStyle === 1 ? (
      <path d="M14 13 L26 22 L16 30 Z M50 13 L38 22 L48 30 Z" fill={ear} />
    ) : earStyle === 2 ? (
      <>
        <ellipse cx="23" cy="15" rx="4.5" ry="11" fill={ear} />
        <ellipse cx="41" cy="15" rx="4.5" ry="11" fill={ear} />
      </>
    ) : null;
  const eyes =
    eyeStyle === 0 ? (
      <>
        {eye(25, 34)}
        {eye(39, 34)}
      </>
    ) : eyeStyle === 1 ? (
      <>
        <circle cx="25" cy="34" r="5" fill="#fff" />
        <circle cx="39" cy="34" r="5" fill="#fff" />
        {eye(25, 34, 2.4)}
        {eye(39, 34, 2.4)}
      </>
    ) : (
      <path d="M21 34 Q25 31 29 34 M35 34 Q39 31 43 34" stroke="#1D1D1F" strokeWidth="2.2" fill="none" strokeLinecap="round" />
    );
  return (
    <>
      <rect width="64" height="64" fill={bg} />
      {ears}
      <circle cx="32" cy="36" r="18" fill={face} />
      {eyes}
      <path d="M27 42 Q32 46 37 42" stroke="#1D1D1F" strokeWidth="2" fill="none" strokeLinecap="round" />
    </>
  );
}

export const AvatarIcon: React.FC<{
  avatarKey?: string | null;
  name?: string;
  size?: number;
  className?: string;
}> = ({ avatarKey, name = '', size = 44, className = '' }) => {
  if (!isAvatarKey(avatarKey)) {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    const initials = ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
    return (
      <span
        aria-hidden="true"
        data-preserve-white
        className={`inline-flex items-center justify-center rounded-full bg-[#0A84FF] text-white font-display font-semibold shrink-0 ${className}`}
        style={{ width: size, height: size, fontSize: Math.max(11, size * 0.34) }}
      >
        {initials}
      </span>
    );
  }
  const clipId = `av-${avatarKey.replace(':', '-')}-${size}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={avatarLabel(avatarKey)}
      className={`rounded-full shrink-0 ${className}`}
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="32" cy="32" r="32" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {avatarKey.startsWith('g:') ? <Generated n={Number(avatarKey.slice(2))} /> : <Preset id={avatarKey} />}
      </g>
    </svg>
  );
};

/** Simple chooser: tap an icon, then Confirm, or Surprise me. */
export const AvatarPicker: React.FC<{
  title: string;
  subtitle?: string;
  options: string[];
  onConfirm: (avatarKey: string) => Promise<void> | void;
  onCancel?: () => void;
  confirmLabel?: string;
}> = ({ title, subtitle, options, onConfirm, onCancel, confirmLabel = 'Confirm' }) => {
  const [selected, setSelected] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');

  const submit = async (key: string) => {
    setError('');
    setBusy(true);
    try {
      await onConfirm(key);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your icon.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pos-scrim fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-3 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="avatar-picker-title">
      <div className="pos-pop-in w-full max-w-[380px] rounded-[28px] bg-[#1C1C1E] border border-white/[0.08] shadow-2xl p-6 space-y-5">
        <div className="text-center space-y-1">
          <h2 id="avatar-picker-title" className="text-lg font-display font-semibold text-white">
            {title}
          </h2>
          {subtitle && <p className="text-xs text-[#86868B]">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap justify-center gap-3">
          {options.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setSelected(key)}
              aria-pressed={selected === key}
              aria-label={avatarLabel(key)}
              className={`rounded-full p-1 transition-all ${
                selected === key ? 'ring-2 ring-[#0A84FF] scale-105' : 'ring-1 ring-white/[0.08] hover:ring-white/30'
              }`}
            >
              <AvatarIcon avatarKey={key} size={56} />
            </button>
          ))}
        </div>
        {error && <p className="text-xs font-medium text-[#FF453A] text-center" role="alert">{error}</p>}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit(randomFrom(options))}
            className="rounded-full bg-[#2C2C2E] hover:brightness-125 disabled:opacity-60 py-3 text-sm font-semibold text-white transition-all"
          >
            Surprise me
          </button>
          <button
            type="button"
            disabled={busy || !selected}
            onClick={() => selected && void submit(selected)}
            className="rounded-full bg-[#0A84FF] hover:bg-[#0077ED] disabled:opacity-50 py-3 text-sm font-semibold text-white transition-all"
          >
            {busy ? 'Saving…' : confirmLabel}
          </button>
        </div>
        {onCancel && (
          <p className="text-center">
            <button type="button" onClick={onCancel} className="text-xs font-medium text-[#8E8E93] hover:text-white transition-colors">
              Not now
            </button>
          </p>
        )}
      </div>
    </div>
  );
};
