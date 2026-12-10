import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { AppTheme } from '../types/pos';

export const AppearanceSettingsView: React.FC<{
  theme: AppTheme;
  backLabel: string;
  subtitle: string;
  helperText: string;
  onBack: () => void;
  onChangeTheme?: (theme: AppTheme) => void;
}> = ({ theme, backLabel, subtitle, helperText, onBack, onChangeTheme }) => (
  <section className="max-w-2xl w-full space-y-6">
    <div>
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0A84FF] hover:text-[#409CFF] transition-colors mb-2 py-1"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {backLabel}
      </button>
      <h1 className="text-2xl font-display font-semibold tracking-tight text-white">
        Settings
      </h1>
      <p className="text-xs text-[#86868B] mt-1">{subtitle}</p>
    </div>

    <div
      role="region"
      aria-label="Appearance settings"
      className="rounded-2xl border border-white/[0.08] bg-[#141416] p-5 sm:p-6 space-y-4"
    >
      <div>
        <h2 className="text-sm font-display font-semibold text-white">Theme</h2>
        <p className="text-xs text-[#86868B] mt-0.5">{helperText}</p>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        {(
          [
            { id: 'dark', label: 'Dark' },
            { id: 'midnight', label: 'Midnight' },
            { id: 'light', label: 'Light' },
          ] as const
        ).map((opt) => {
          const active = theme === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChangeTheme?.(opt.id)}
              className={`min-h-[44px] rounded-xl border px-3 py-2.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-[#0A84FF] bg-[#0A84FF]/15 text-white'
                  : 'border-white/[0.08] bg-black/40 text-[#A1A1A6] hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  </section>
);
