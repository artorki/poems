interface BrandLogoProps {
  variant?: 'header' | 'hero';
  decorative?: boolean;
  className?: string;
}

/**
 * Geometric vector brand mark ("ایوان") rendered with theme-aware CSS tokens:
 * header shows only the arch mark in elevated surface (--bg-elevated), matching the inside of the header menu button;
 * hero shows both the arch and Kufic wordmark in Jade (--accent-jade).
 */
export function BrandLogo({
  variant = 'header',
  decorative = false,
  className = '',
}: BrandLogoProps) {
  const showWordmark = variant !== 'header';

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={showWordmark ? '0 0 252 150' : '164.75 0 87.25 150'}
      className={`brand-logo brand-logo--${variant}${className ? ` ${className}` : ''}`}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : 'ایوان'}
      focusable="false"
    >
      {/* ایوان — Arch Portal */}
      <path
        className="brand-logo-arch"
        d="M164.75 150 V43.625 A43.625 43.625 0 0 1 252 43.625 V99.73 Z"
      />

      {/* ایوان — Kufic Wordmark */}
      {showWordmark && (
        <g className="brand-logo-wordmark">
          {/* ن */}
          <path d="M0 76 A12.6 13 0 0 1 12.6 63 H19.25 V72.75 H23.48 V63 H42.73 V95.5 H0 Z" />
          <path d="M23.27 53.18 L28.19 58.10 L23.27 63.02 L18.35 58.10 Z" />
          <path d="M0 98.75 H42.73 V102 H0 Z" />

          {/* ا (left) */}
          <path d="M46.58 61.36 L66.14 55.10 V82.5 A12.6 13 0 0 1 53.54 95.5 H46.58 Z" />
          <path d="M46.58 98.75 H66.14 V102 H46.58 Z" />

          {/* یو */}
          <path
            fillRule="evenodd"
            d="M70 79.17 A16.17 16.17 0 0 1 86.17 63 H102.43 V72.75 H106.57 V63 H124.42 V95.5 H102.57 L87.91 102 V95.5 H70 Z M84.65 77.75 H87.91 V81 H84.65 Z"
          />
          <path d="M70 98.75 H84.65 V102 H70 Z" />
          <path d="M109.34 95.38 L114.26 100.30 L109.34 105.22 L104.42 100.30 Z" />
          <path d="M119.35 95.38 L124.27 100.30 L119.35 105.22 L114.43 100.30 Z" />

          {/* ا (right) */}
          <path d="M128.27 61.36 L147.83 55.10 V82.5 A12.6 13 0 0 1 135.23 95.5 H128.27 Z" />
          <path d="M128.27 98.75 H147.83 V102 H128.27 Z" />
        </g>
      )}
    </svg>
  );
}
