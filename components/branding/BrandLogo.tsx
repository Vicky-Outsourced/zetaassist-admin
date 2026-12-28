import React from 'react';

export type BrandLogoVariant = 'full' | 'compact' | 'icon';
export type BrandLogoSize = 'sm' | 'md' | 'lg';
export type BrandLogoTone = 'light' | 'dark';

export interface BrandLogoProps {
  /** Logo composition: full (symbol + wordmark), compact (smaller), or icon-only. */
  variant?: BrandLogoVariant;
  /** Optional explicit size preset. Defaults based on variant. */
  size?: BrandLogoSize;
  /** Surface tone the logo sits on ('light' uses brand navy for ZETA; 'dark' uses white for legibility). */
  tone?: BrandLogoTone;
  /** Optional suffix label rendered after the wordmark (e.g. "Admin"). */
  suffix?: string;
  /** Additional classes applied to the outer container. */
  className?: string;
}

/** Centralized ZetaAssist brand asset & design token constants. */
export const BRAND_TOKENS = {
  symbolSrc: '/branding/zetaassist-za-symbol.webp',
  navy: '#1B1A4C',
  orange: '#F07412',
  white: '#FFFFFF',
  fontFamily:
    '"Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif',
} as const;

const SIZE_MAP: Record<
  BrandLogoSize,
  { badge: number; img: number; text: string; suffixText: string; gap: string }
> = {
  sm: { badge: 28, img: 24, text: 'text-[15px]', suffixText: 'text-[13px]', gap: 'gap-2' },
  md: { badge: 34, img: 30, text: 'text-[18px]', suffixText: 'text-[14px]', gap: 'gap-2.5' },
  lg: { badge: 48, img: 42, text: 'text-[26px]', suffixText: 'text-[18px]', gap: 'gap-3' },
};

/**
 * Reusable ZetaAssist brand logo combining the official ZA circular image symbol
 * with real, selectable HTML wordmark text (`ZETA` + `ASSIST`).
 */
export function BrandLogo({
  variant = 'full',
  size,
  tone = 'light',
  suffix,
  className = '',
}: BrandLogoProps) {
  const resolvedSize: BrandLogoSize = size ?? (variant === 'compact' ? 'sm' : 'md');
  const dims = SIZE_MAP[resolvedSize];
  const showWordmark = variant !== 'icon';
  const zetaColorClass = tone === 'dark' ? 'text-white' : 'text-[var(--brand-navy)]';
  const suffixColorClass = tone === 'dark' ? 'text-slate-300' : 'text-slate-500';
  const badgeBgClass = tone === 'dark' ? 'bg-white' : 'bg-white';

  return (
    <span
      className={`inline-flex items-center shrink-0 select-none ${dims.gap} ${className}`.trim()}
      aria-label={suffix ? `ZetaAssist ${suffix}` : 'ZetaAssist'}
    >
      <span
        className={`inline-flex items-center justify-center rounded-full shrink-0 overflow-hidden ${badgeBgClass}`}
        style={{
          width: dims.badge,
          height: dims.badge,
          padding: Math.max(2, Math.round((dims.badge - dims.img) / 2)),
        }}
      >
        <img
          src={BRAND_TOKENS.symbolSrc}
          alt={showWordmark ? '' : 'ZetaAssist'}
          width={dims.img}
          height={dims.img}
          decoding="async"
          className="w-full h-full object-contain rounded-full block"
          aria-hidden={showWordmark ? true : undefined}
        />
      </span>

      {showWordmark && (
        <span className="inline-flex items-baseline whitespace-nowrap leading-none select-text">
          <span
            className={`uppercase tracking-[-0.01em] ${dims.text}`}
            style={{ fontFamily: 'var(--brand-font, "Segoe UI", system-ui, sans-serif)' }}
          >
            <span className={`font-semibold ${zetaColorClass}`}>ZETA</span>
            <span className="font-bold italic text-[var(--brand-orange)]">ASSIST</span>
          </span>
          {suffix && (
            <span className={`ml-1.5 font-medium ${dims.suffixText} ${suffixColorClass}`}>
              {suffix}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
