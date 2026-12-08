import { useCallback, useEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { useEffectiveReducedMotion } from './springs';

export interface UsePointerGlowOptions {
  /** Disable pointer tracking explicitly (e.g. off-focus cards). */
  disabled?: boolean;
  /** Optional override for reduced motion. */
  reducedMotion?: boolean;
  /** Optional subtle magnetic pull in px (clamped to <= 4px). Defaults to 0 (off). */
  maxPullPx?: number;
}

export interface PointerGlowHandlers<T extends HTMLElement = HTMLElement> {
  onPointerMove: (event: ReactPointerEvent<T>) => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
}

export interface UsePointerGlowResult<T extends HTMLElement = HTMLElement> {
  ref: RefObject<T | null>;
  handlers: PointerGlowHandlers<T>;
  onPointerMove: (event: ReactPointerEvent<T>) => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
}

function isFinePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: fine)').matches;
}

/**
 * Zero-re-render cursor-reactive glass tracker.
 * Writes `--mx`, `--my`, and `--glare-opacity` (plus optional `--mag-x`/`--mag-y` <= 4px)
 * directly to the DOM node via ref, strictly gated behind `(pointer: fine)` and `!reducedMotion`.
 */
export function usePointerGlow<T extends HTMLElement = HTMLElement>(
  options: UsePointerGlowOptions = {},
): UsePointerGlowResult<T> {
  const { disabled = false, reducedMotion, maxPullPx = 0 } = options;
  const reduced = useEffectiveReducedMotion(reducedMotion);
  const ref = useRef<T | null>(null);
  const pullCap = Math.min(4, Math.max(0, maxPullPx));

  const reset = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty('--glare-opacity', '0');
    if (pullCap > 0) {
      el.style.setProperty('--mag-x', '0px');
      el.style.setProperty('--mag-y', '0px');
    }
  }, [pullCap]);

  useEffect(() => {
    if (disabled || reduced) reset();
  }, [disabled, reduced, reset]);

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<T>) => {
      if (disabled || reduced || event.pointerType === 'touch' || !isFinePointer()) return;
      const el = ref.current ?? event.currentTarget;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const x = Math.min(rect.width, Math.max(0, event.clientX - rect.left));
      const y = Math.min(rect.height, Math.max(0, event.clientY - rect.top));

      el.style.setProperty('--mx', `${x.toFixed(1)}px`);
      el.style.setProperty('--my', `${y.toFixed(1)}px`);
      el.style.setProperty('--glare-opacity', '1');

      if (pullCap > 0) {
        const nx = (x / rect.width) * 2 - 1;
        const ny = (y / rect.height) * 2 - 1;
        el.style.setProperty('--mag-x', `${(nx * pullCap).toFixed(2)}px`);
        el.style.setProperty('--mag-y', `${(ny * pullCap).toFixed(2)}px`);
      }
    },
    [disabled, reduced, pullCap],
  );

  const handlers: PointerGlowHandlers<T> = {
    onPointerMove,
    onPointerLeave: reset,
    onPointerCancel: reset,
  };

  return {
    ref,
    handlers,
    onPointerMove,
    onPointerLeave: reset,
    onPointerCancel: reset,
  };
}
