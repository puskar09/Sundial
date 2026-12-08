import type { Transition, Variants } from 'motion/react';

/** Lifecycle states a timetable slot can be in (matches the V0 resolver output). */
export type SlotStatus = 'upcoming' | 'live' | 'shifted' | 'cancelled' | 'completed';

/**
 * Material 3 Expressive motion physics.
 * - `spatial`: tightly damped spring for anything that moves / morphs shape (settles in ~200ms, no bounce).
 * - `effects`: short cubic-bezier tween for colour / opacity / elevation.
 * - `tilt`: pointer-follow spring for the 3D tilt (slightly softer so it never feels jittery).
 */
export const M3_SPRINGS = {
  spatial: { type: 'spring', stiffness: 460, damping: 36, mass: 0.9 } as const,
  effects: { duration: 0.18, ease: [0.22, 1, 0.36, 1] } as const,
  tilt: { stiffness: 420, damping: 38, mass: 0.9 } as const,
  /** Instant transition used whenever the user asks for reduced motion. */
  reduced: { duration: 0 } as const,
} satisfies Record<string, Transition | { stiffness: number; damping: number; mass: number }>;

/** Non-hook, SSR-safe reduced-motion probe (for code outside React render, e.g. event handlers). */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Returns an instant transition when motion is reduced, otherwise the given transition. */
export function m3Transition(reduced: boolean, transition: Transition = M3_SPRINGS.spatial): Transition {
  return reduced ? M3_SPRINGS.reduced : transition;
}

/** Corner radius (px) per status — the shape morph. */
export const SLOT_RADIUS: Record<SlotStatus, number> = {
  upcoming: 10,
  live: 18,
  shifted: 6,
  cancelled: 3,
  completed: 12,
};

// Every shadow shares one structure (2 layers x 5 numbers + colour) so motion can interpolate between them.
const shadow = (y: number, blur: number, spread: number, alpha: number): string =>
  `0px 1px 0px 0px rgba(34, 24, 10, ${Math.min(alpha, 0.07)}), 0px ${y}px ${blur}px ${spread}px rgba(34, 24, 10, ${alpha})`;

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
  upcoming: { borderRadius: SLOT_RADIUS.upcoming, boxShadow: shadow(2, 6, -2, 0.1), transition: slotTransition },
  live: { borderRadius: SLOT_RADIUS.live, boxShadow: shadow(12, 26, -8, 0.3), transition: slotTransition },
  shifted: { borderRadius: SLOT_RADIUS.shifted, boxShadow: shadow(6, 14, -6, 0.2), transition: slotTransition },
  cancelled: { borderRadius: SLOT_RADIUS.cancelled, boxShadow: shadow(0, 0, 0, 0), transition: slotTransition },
  completed: { borderRadius: SLOT_RADIUS.completed, boxShadow: shadow(0, 0, 0, 0), transition: slotTransition },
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
