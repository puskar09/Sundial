import { AlarmClockOff, BellRing, Clock, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useMemo, useState } from 'react';
import type { EvaluatedSlotAlarm } from './useSmartAlarms';
import './alarms.css';

export interface ActiveAlarmBannerProps {
  alarms: EvaluatedSlotAlarm[];
  enabled?: boolean;
  onDismissAlarm: (slotId: string) => void;
  onSnoozeAlarm: (slotId: string, mins?: number) => void;
  dismissedAutoMutedIds?: ReadonlySet<string> | string[];
  onDismissAutoMuted?: (slotId: string) => void;
}

export function ActiveAlarmBanner({
  alarms,
  enabled = true,
  onDismissAlarm,
  onSnoozeAlarm,
  dismissedAutoMutedIds,
  onDismissAutoMuted,
}: ActiveAlarmBannerProps) {
  const prefersReduced = useReducedMotion();
  const [localDismissedMuted, setLocalDismissedMuted] = useState<Record<string, true>>({});

  const dismissedSet = useMemo(() => {
    const merged = new Set<string>(Object.keys(localDismissedMuted));
    if (dismissedAutoMutedIds) {
      for (const id of dismissedAutoMutedIds) merged.add(id);
    }
    return merged;
  }, [dismissedAutoMutedIds, localDismissedMuted]);

  const ringing = useMemo(
    () => (enabled ? alarms.filter((a) => a.state === 'Ringing') : []),
    [alarms, enabled],
  );

  const autoMuted = useMemo(
    () => alarms.filter((a) => a.state === 'AutoMuted' && !dismissedSet.has(a.slot_id)),
    [alarms, dismissedSet],
  );

  if (ringing.length === 0 && autoMuted.length === 0) {
    return null;
  }

  const handleDismissMuted = (slotId: string) => {
    setLocalDismissedMuted((prev) => ({ ...prev, [slotId]: true }));
    onDismissAutoMuted?.(slotId);
  };

  return (
    <div className="ap-scope ap-floating-stack" aria-live="polite">
      <AnimatePresence initial={false}>
        {ringing.map((alarm) => (
          <motion.section
            key={`ring-${alarm.slot_id}`}
            role="alert"
            aria-label={`Alarm ringing for ${alarm.subject_name}`}
            className="ap-banner-card"
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.97 }}
            transition={{ duration: prefersReduced ? 0.1 : 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="ap-banner-main">
              <div className="ap-banner-icon" aria-hidden>
                <BellRing size={18} />
              </div>
              <div className="ap-banner-text">
                <div className="ap-banner-title">
                  {alarm.subject_code} · {alarm.subject_name}
                </div>
                <div className="ap-banner-sub">
                  Starts at <span className="mono tnum">{alarm.slot_start_time}</span> · Room{' '}
                  {alarm.room}
                </div>
              </div>
            </div>

            <div className="ap-banner-actions">
              <button
                type="button"
                className="ap-pill-btn"
                onClick={() => onSnoozeAlarm(alarm.slot_id, 5)}
              >
                <Clock size={14} aria-hidden />
                Snooze 5m
              </button>
              <button
                type="button"
                className="ap-pill-btn ap-pill-btn--primary"
                onClick={() => onDismissAlarm(alarm.slot_id)}
              >
                Dismiss
              </button>
            </div>
          </motion.section>
        ))}

        {autoMuted.map((alarm) => (
          <motion.div
            key={`muted-${alarm.slot_id}`}
            role="status"
            className="ap-muted-pill"
            initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.96 }}
            transition={{ duration: prefersReduced ? 0.1 : 0.18, ease: [0.22, 1, 0.36, 1] }}
          >
            <span className="ap-muted-pill-dot" aria-hidden />
            <AlarmClockOff size={14} aria-hidden />
            <span>
              Alarm auto-muted · {alarm.subject_name} cancelled
            </span>
            <button
              type="button"
              className="ap-muted-pill-close"
              onClick={() => handleDismissMuted(alarm.slot_id)}
              aria-label={`Dismiss auto-muted notice for ${alarm.subject_name}`}
            >
              <X size={13} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
