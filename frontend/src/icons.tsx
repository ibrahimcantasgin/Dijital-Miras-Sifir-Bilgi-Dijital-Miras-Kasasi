/** Yan menü ve bildirim ikonları (Figma'daki sade glifler). Tümü dekoratiftir: aria-hidden. */
import type { ReactElement } from 'react';

type P = { className?: string };
const svg = (path: ReactElement, viewBox = '0 0 24 24') =>
  function Icon({ className }: P) {
    return (
      <svg className={className} viewBox={viewBox} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {path}
      </svg>
    );
  };

export const IconDiamond = ({ className }: P) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 2 22 12 12 22 2 12Z" fill="#fff" />
  </svg>
);
export const IconVault = svg(
  <>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <rect x="7.5" y="7.5" width="9" height="9" rx="1" fill="currentColor" stroke="none" />
  </>,
);
export const IconHeir = svg(
  <>
    <circle cx="12" cy="7" r="3.2" fill="currentColor" stroke="none" />
    <path d="M6 21v-1.5a6 6 0 0 1 12 0V21Z" fill="currentColor" stroke="none" />
  </>,
);
export const IconTarget = svg(
  <>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="3.5" />
  </>,
);
export const IconHeart = svg(
  <path d="M12 20.5s-8-4.9-8-10.6A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 8 2.7c0 5.7-8 10.6-8 10.6Z" fill="currentColor" stroke="none" />,
);
export const IconKey = svg(
  <>
    <rect x="4" y="3" width="16" height="18" rx="2" />
    <circle cx="12" cy="10" r="2.3" />
    <path d="M12 12.3V17m0-2h2" />
  </>,
);
export const IconList = svg(<path d="M4 6h16M4 12h16M4 18h16" />);
export const IconHelp = svg(
  <>
    <path d="M9 9.2a3 3 0 1 1 4.2 2.8c-.8.4-1.2 1-1.2 1.8v.7" />
    <circle cx="12" cy="18.3" r="0.6" fill="currentColor" />
  </>,
);
export const IconLogout = svg(<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" />);
export const IconCheck = svg(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const IconRetry = svg(<path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" />);
export const IconShield = svg(<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6Z" />);
