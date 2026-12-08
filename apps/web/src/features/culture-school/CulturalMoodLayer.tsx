import type { CulturalThemeTag } from '@smart-timetable/shared';
import { X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect } from 'react';
import { MOOD_PRESETS } from './moodPresets';
import './culture-school.css';

export interface CulturalMoodLayerProps {
  activeTag: CulturalThemeTag | null;
  reducedMotion?: boolean;
}

export function CulturalMoodLayer({ activeTag, reducedMotion = false }: CulturalMoodLayerProps) {
  const prefersReduced = useReducedMotion();
  const motionOff = Boolean(reducedMotion || prefersReduced);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (activeTag) {
      root.setAttribute('data-cultural-mood', activeTag);
    } else {
      root.removeAttribute('data-cultural-mood');
    }
    return () => {
      root.removeAttribute('data-cultural-mood');
    };
  }, [activeTag]);

  return (
    <AnimatePresence>
      {activeTag && (
        <motion.div
          key={activeTag}
          className="cs-mood-layer"
          data-mood={activeTag}
          aria-hidden="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={motionOff ? { duration: 0.01 } : { duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        >
          <span className="cs-mood-hairline" />
          <span className="cs-mood-glow" />
          <span className="cs-mood-counter-glow" />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export interface CulturalMoodChipProps {
  tag: CulturalThemeTag | null;
  sourceEventTitle?: string | null;
  isManual?: boolean;
  onDismiss?: () => void;
  onOpenSettings?: () => void;
  className?: string;
}

export function CulturalMoodChip({
  tag,
  sourceEventTitle,
  isManual = false,
  onDismiss,
  onOpenSettings,
  className,
}: CulturalMoodChipProps) {
  const prefersReduced = useReducedMotion();
  const preset = tag ? MOOD_PRESETS[tag] : null;

  const tooltip = preset
    ? isManual
      ? `${preset.title} (manual preview)`
      : sourceEventTitle
        ? `${preset.title} — synced with ${sourceEventTitle}`
        : preset.title
    : undefined;

  return (
    <AnimatePresence>
      {preset && (
        <motion.div
          key={preset.tag}
          role="status"
          aria-live="polite"
          title={tooltip}
          className={className ? `cs-mood-chip ${className}` : 'cs-mood-chip'}
          data-mood={preset.tag}
          initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.98 }}
          animate={prefersReduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -3, scale: 0.98 }}
          transition={
            prefersReduced
              ? { duration: 0.05 }
              : { type: 'spring', stiffness: 420, damping: 32, mass: 0.85 }
          }
        >
          {onOpenSettings ? (
            <button
              type="button"
              className="cs-mood-chip-trigger"
              onClick={onOpenSettings}
              aria-label={`${preset.chipLabel}. Open seasonal mood settings`}
            >
              <span className="cs-mood-chip-dot" aria-hidden="true" />
              <span className="cs-mood-chip-label">{preset.chipLabel}</span>
              {isManual && <span className="cs-mood-chip-tag">Preview</span>}
            </button>
          ) : (
            <span className="cs-mood-chip-body">
              <span className="cs-mood-chip-dot" aria-hidden="true" />
              <span className="cs-mood-chip-label">{preset.chipLabel}</span>
              {isManual && <span className="cs-mood-chip-tag">Preview</span>}
            </span>
          )}

          {onDismiss && (
            <button
              type="button"
              className="cs-mood-chip-close"
              onClick={onDismiss}
              aria-label={`Dismiss ${preset.shortLabel} seasonal mood`}
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
