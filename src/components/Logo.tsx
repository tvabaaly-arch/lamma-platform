/*
 * LAMMA brand marks (2026 identity).
 * Vector files derived from the final approved master docs/brand/LAMMA_Logo_Guidelines.svg by
 * scripts/brand/build-logo-assets.mjs (paths verbatim). Use on light backgrounds; on dark sections use a cream badge.
 */
import { motion } from 'framer-motion'
import wordmarkSrc from '../assets/brand/lamma-wordmark.svg'
import markSrc from '../assets/brand/lamma-mark.svg'
import stackedSrc from '../assets/brand/lamma-logo-stacked.svg'

// viewBox ratios of the derived SVGs
const RATIO = { wordmark: 325 / 218, mark: 240 / 269, stacked: 325 / 441 }

type LogoProps = {
  className?: string
  title?: string
  /** Fade-in used by the intro splash. */
  animate?: boolean
  /** "wordmark" = primary lockup (header), "stacked" = mark above wordmark (splash, print). */
  variant?: 'wordmark' | 'stacked'
}

export function Logo({ className = 'h-10', title = 'لَمّة LAMMA', animate = false, variant = 'wordmark' }: LogoProps) {
  const src = variant === 'stacked' ? stackedSrc : wordmarkSrc
  return (
    <motion.img
      src={src}
      alt={title}
      draggable={false}
      decoding="async"
      className={`${className} w-auto select-none object-contain`}
      style={{ aspectRatio: String(RATIO[variant]) }}
      {...(animate ? { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.9, ease: [0.2, 0.7, 0.2, 1] } } : {})}
    />
  )
}

/**
 * Icon-only mark. `spin` is kept for compatibility and now means "working": a slow, restrained breathe
 * (the gift mark is never rotated).
 */
export function LogoMark({ className = 'h-10 w-10', animate = false, spin = false, title = '', onDark = false }: { className?: string; animate?: boolean; spin?: boolean; title?: string; onDark?: boolean }) {
  // On dark sections the mark sits on a cream badge (the artwork is designed for light grounds).
  if (onDark) return <span className={`inline-grid shrink-0 place-items-center rounded-full bg-cream-50 p-[14%] ${className}`}><LogoMark className="h-full w-full" animate={animate} spin={spin} title={title} /></span>
  return (
    <motion.img
      src={markSrc}
      alt={title}
      aria-hidden={title ? undefined : true}
      draggable={false}
      decoding="async"
      className={`${className} select-none object-contain`}
      {...(animate ? { initial: { opacity: 0, scale: 0.92 }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.8 } } : {})}
      {...(spin ? { animate: { scale: [1, 1.05, 1], opacity: [1, 0.85, 1] }, transition: { repeat: Infinity, duration: 1.8, ease: 'easeInOut' } } : {})}
    />
  )
}

/** Branded loading state: the mark breathing above an optional label. */
export function BrandLoader({ label, className = '' }: { label?: string; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={`flex flex-col items-center gap-3 text-green ${className}`}>
      <LogoMark spin className="h-14 w-14" />
      {label && <span className="text-sm text-ink/60">{label}</span>}
    </div>
  )
}
