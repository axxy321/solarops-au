import React from 'react';

/**
 * SolarOps AU logo system.
 *
 * The mark tells the product story in one glance: an amber rising sun over
 * a white rooftop chevron, a blue solar-panel grid beneath it, and a bold
 * compliance tick across the panel. Shapes are deliberately chunky so the
 * mark stays readable at favicon size.
 */
export const LogoMark: React.FC<{ className?: string }> = ({ className = 'h-9 w-9' }) => (
  <svg
    viewBox="0 0 512 512"
    role="img"
    aria-label="SolarOps AU logo"
    className={`${className} shrink-0`}
  >
    <rect width="512" height="512" rx="112" fill="#0B1F3A" />
    <g stroke="#F59E0B" strokeWidth="25" strokeLinecap="round">
      <path d="M256 82v42" />
      <path d="M146 122l30 30" />
      <path d="M366 122l-30 30" />
      <path d="M96 230h44" />
      <path d="M416 230h-44" />
    </g>
    <path d="M176 258a80 80 0 0 1 160 0Z" fill="#F59E0B" />
    <path
      d="M72 322 256 214l184 108"
      fill="none"
      stroke="#FFFFFF"
      strokeWidth="37"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M118 350h276l38 104H80Z" fill="#164E7E" />
    <g stroke="#93C5FD" strokeWidth="10" opacity="0.85">
      <path d="M187 350l-13 104M256 350v104M325 350l13 104" />
      <path d="M99 402h314" />
    </g>
    <path
      d="M214 402l32 32 58-66"
      fill="none"
      stroke="#FFFFFF"
      strokeWidth="29"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const Logo: React.FC<{
  tone?: 'dark' | 'light';
  markClassName?: string;
  textClassName?: string;
  className?: string;
}> = ({ tone = 'dark', markClassName = 'h-9 w-9', textClassName = 'text-lg', className = '' }) => (
  <span className={`inline-flex items-center gap-2.5 ${className}`}>
    <LogoMark className={markClassName} />
    <span
      className={`font-bold tracking-tight whitespace-nowrap ${textClassName} ${
        tone === 'light' ? 'text-white' : 'text-[#0B1F3A]'
      }`}
    >
      SolarOps <span className={tone === 'light' ? 'text-amber-400' : 'text-amber-700'}>AU</span>
    </span>
  </span>
);
