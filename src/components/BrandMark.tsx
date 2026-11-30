import React from 'react';

export const BrandMark: React.FC<{ className?: string }> = ({
  className = 'h-4 w-4 text-white shrink-0',
}) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    className={className}
    aria-hidden="true"
  >
    <g
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M16 6.5 L24.23 20.75 H13.8" />
      <path d="M16 6.5 L24.23 20.75 H13.8" transform="rotate(120 16 16)" />
      <path d="M16 6.5 L24.23 20.75 H13.8" transform="rotate(240 16 16)" />
    </g>
  </svg>
);
