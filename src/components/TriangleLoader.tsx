import React from 'react';
import { BrandMark } from './BrandMark';

/**
 * EPOS loading mark: the white hollow triangle turns 360° clockwise, then
 * 360° counter-clockwise, with smooth easing (see .pos-tri-spin in index.css).
 */
export const TriangleSpinner: React.FC<{ size?: number; className?: string }> = ({ size = 56, className = '' }) => (
  <span className={`pos-tri-spin inline-flex ${className}`} style={{ width: size, height: size }} aria-hidden="true">
    <BrandMark className="h-full w-full text-white" />
  </span>
);

/** Full-screen splash used while the app starts or loads the account. */
export const TriangleSplash: React.FC<{ label?: string }> = ({ label }) => (
  <div
    role="status"
    aria-live="polite"
    aria-busy="true"
    className="min-h-dvh bg-black flex flex-col items-center justify-center gap-5 text-[#F5F5F7]"
  >
    <TriangleSpinner size={60} />
    {label && <p className="text-sm text-[#A1A1A6]">{label}</p>}
  </div>
);
