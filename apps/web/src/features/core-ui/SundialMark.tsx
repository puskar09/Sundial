import { useId } from 'react';

export interface SundialMarkProps {
  size?: number;
  className?: string;
}

/**
 * Crisp inline SVG Sundial ("Solar Horizon Arc") brand mark for the nav bar & Role Wall.
 * Matches `public/favicon.svg` and the PWA home-screen icons pixel-for-pixel.
 */
export function SundialMark({ size = 30, className = '' }: SundialMarkProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `sd-bg-${uid}`;
  const sunId = `sd-sun-${uid}`;
  const clipId = `sd-sky-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ display: 'block', flexShrink: 0, borderRadius: Math.round(size * 0.28) }}
    >
      <defs>
        <radialGradient id={bgId} cx="50%" cy="38%" r="68%">
          <stop offset="0%" stopColor="#2B211A" />
          <stop offset="65%" stopColor="#181411" />
          <stop offset="100%" stopColor="#110E0C" />
        </radialGradient>
        <linearGradient id={sunId} x1="35%" y1="15%" x2="70%" y2="85%">
          <stop offset="0%" stopColor="#FBE0AF" />
          <stop offset="50%" stopColor="#E79B50" />
          <stop offset="100%" stopColor="#B95823" />
        </linearGradient>
        <clipPath id={clipId}>
          <rect x="0" y="0" width="64" height="36" />
        </clipPath>
      </defs>

      <rect width="64" height="64" rx="16" fill={`url(#${bgId})`} />
      <g clipPath={`url(#${clipId})`}>
        <circle cx="32" cy="36" r="14" fill={`url(#${sunId})`} />
      </g>
      <line x1="10" y1="36" x2="54" y2="36" stroke="#FCE5BE" strokeOpacity="0.85" strokeWidth="1.7" strokeLinecap="round" />
      <line x1="32" y1="36" x2="23.5" y2="50.5" stroke="#F7C986" strokeWidth="3.2" strokeLinecap="round" />
      <circle cx="32" cy="36" r="2.6" fill="#FFF3DF" />
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="15.25" stroke="#FFF4E4" strokeOpacity="0.2" strokeWidth="1.5" />
    </svg>
  );
}
