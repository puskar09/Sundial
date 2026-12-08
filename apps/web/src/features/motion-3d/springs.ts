import { useReducedMotion } from 'motion/react';
import type { Transition, Variants } from 'motion/react';
import { useEffect, useState } from 'react';

/** Lifecycle states a timetable slot can be in (matches the V0 resolver output). */
export type SlotStatus = 'upcoming' | 'live' | 'shifted' | 'cancelled' | 'completed';

/**
 * Material 3 Expressive motion physics.
 * - `spatial`: tightly damped spring for anything that moves / morphs shape (settles in ~200ms, no bounce).
 * - `snap`: tactile spring for nav pills, tab switches, and compact controls.
 * - `flip`: spatial float spring for 180deg card flips, drawers, and modals.
 * - `effects`: short cubic-bezier tween for colour / opacity / elevation.
 * - `tilt`: pointer-follow spring for subtle 3D tilt (slightly softer so it never feels jittery).
 */
export const M3_SPRINGS = {
  spatial: { type: 'spring', stiffness: 460, damping: 36, mass: 0.9 } as const,
  snap: { type: 'spring', stiffness: 440, damping: 34, mass: 0.85 } as const,
  flip: { type: 'spring', stiffness: 280, damping: 28, mass: 0.9 } as const,
  effects: { duration: 0.18, ease: [0.22, 1, 0.36, 1] } as const,
  tilt: { stiffness: 420, damping: 38, mass: 0.9 } as const,
  /** Instant transition used whenever the user asks for reduced motion. */
  reduced: { duration: 0 } as const,
} satisfies Record<string, Transition | { stiffness: number; damping: number; mass: number }>;

/** Non-hook, SSR-safe reduced-motion probe (checks both OS preference and html[data-reduced-motion="true"]). */
export function prefersReducedMotion(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.getAttribute('data-reduced-motion') === 'true') {
    return true;
  }
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Reactive hook combining OS `prefers-reduced-motion: reduce`, `html[data-reduced-motion="true"]`,
 * and an optional explicit prop override.
 */
export function useEffectiveReducedMotion(explicit?: boolean): boolean {
  const osReduced = useReducedMotion() ?? false;
  const [domReduced, setDomReduced] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.getAttribute('data-reduced-motion') === 'true'
      : false,
  );

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const root = document.documentElement;
    const sync = () => setDomReduced(root.getAttribute('data-reduced-motion') === 'true');
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-reduced-motion'] });
    return () => observer.disconnect();
  }, []);

  return Boolean(explicit || osReduced || domReduced);
}

/** Returns an instant transition when motion is reduced, otherwise the given transition. */
export function m3Transition(reduced: boolean, transition: Transition = M3_SPRINGS.spatial): Transition {
  return reduced ? M3_SPRINGS.reduced : transition;
}

/** Corner radius (px) per status — generous organic frosted-glass morph. */
export const SLOT_RADIUS: Record<SlotStatus, number> = {
  upcoming: 14,
  live: 20,
  shifted: 12,
  cancelled: 10,
  completed: 14,
};

// Every shadow shares one structure (2 layers x 5 numbers + colour) so motion can interpolate between them.
const shadow = (y: number, blur: number, spread: number, alpha: number): string =>
  `0px 1px 0px 0px rgba(34, 24, 10, ${Math.min(alpha, 0.06)}), 0px ${y}px ${blur}px ${spread}px rgba(34, 24, 10, ${alpha})`;

const slotTransition: Transition = {
  borderRadius: M3_SPRINGS.spatial,
  boxShadow: M3_SPRINGS.effects,
  default: M3_SPRINGS.effects,
};

/**
 * Shape-morph + elevation variants. Apply with `animate={status}` on a `motion.*` element.
 * Only `borderRadius` and `boxShadow` are animated (explicit properties, never `transition: all`).
 */
export const slotMorphVariants: Variants = {
  upcoming: { borderRadius: SLOT_RADIUS.upcoming, boxShadow: shadow(6, 20, -6, 0.09), transition: slotTransition },
  live: { borderRadius: SLOT_RADIUS.live, boxShadow: shadow(14, 34, -10, 0.22), transition: slotTransition },
  shifted: { borderRadius: SLOT_RADIUS.shifted, boxShadow: shadow(8, 22, -6, 0.14), transition: slotTransition },
  cancelled: { borderRadius: SLOT_RADIUS.cancelled, boxShadow: shadow(0, 0, 0, 0), transition: slotTransition },
  completed: { borderRadius: SLOT_RADIUS.completed, boxShadow: shadow(2, 10, -4, 0.05), transition: slotTransition },
};

const instant: Transition = M3_SPRINGS.reduced;

/** Same end states as `slotMorphVariants`, applied with zero duration for `prefers-reduced-motion`. */
export const slotMorphVariantsReduced: Variants = Object.fromEntries(
  Object.entries(slotMorphVariants).map(([key, value]) => [key, { ...(value as object), transition: instant }]),
);

export function getSlotMorphVariants(reduced: boolean): Variants {
  return reduced ? slotMorphVariantsReduced : slotMorphVariants;
}

/**
 * Live indicator halo. Child of an element animated with a `SlotStatus` variant label:
 * it only pulses (slow, low-amplitude, eased) while the slot is `live`; hidden otherwise.
 */
export const liveIndicatorVariants: Variants = {
  upcoming: { opacity: 0, scale: 1, transition: M3_SPRINGS.effects },
  completed: { opacity: 0, scale: 1, transition: M3_SPRINGS.effects },
  cancelled: { opacity: 0, scale: 1, transition: M3_SPRINGS.effects },
  shifted: { opacity: 0, scale: 1, transition: M3_SPRINGS.effects },
  live: {
    opacity: [0.55, 0, 0.55],
    scale: [1, 2.4, 1],
    transition: { duration: 2, ease: 'easeInOut', repeat: Infinity },
  },
};

export const liveIndicatorVariantsReduced: Variants = {
  upcoming: { opacity: 0, scale: 1, transition: instant },
  completed: { opacity: 0, scale: 1, transition: instant },
  cancelled: { opacity: 0, scale: 1, transition: instant },
  shifted: { opacity: 0, scale: 1, transition: instant },
  live: { opacity: 0.35, scale: 1.6, transition: instant },
};

export function getLiveIndicatorVariants(reduced: boolean): Variants {
  return reduced ? liveIndicatorVariantsReduced : liveIndicatorVariants;
}

/** Layout-position spring for lists/grids whose cells reorder when a slot shifts. */
export const slotLayoutTransition: Transition = M3_SPRINGS.spatial;
