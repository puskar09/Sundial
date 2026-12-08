import { motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { OdometerCounter } from './OdometerCounter';
import { TiltedSubjectCard } from './TiltedSubjectCard';
import { M3_SPRINGS, m3Transition, type SlotStatus } from './springs';
import './motion-3d.css';

export interface ResolvedDaySlotItem {
  slotId: string;
  subjectCode: string;
  subjectName: string;
  startTime: string;
  endTime: string;
  room: string;
  teacherName?: string;
  labBatch?: string;
  status: SlotStatus;
  overrideBadge?: string;
  overrideReason?: string;
  overrideNote?: string;
  accentToken?: string;
  minutesRemaining?: number;
  progressPercent?: number;
  startsInMinutes?: number;
}

export interface NowNextDepthDeckProps {
  slots: ResolvedDaySlotItem[];
  sectionCode: string;
  currentTimeLabel: string;
  onSelectSlot?: (slot: ResolvedDaySlotItem) => void;
  onActionClick?: (slot: ResolvedDaySlotItem) => void;
}

const REMAINING: ReadonlySet<SlotStatus> = new Set<SlotStatus>(['live', 'upcoming', 'shifted']);
const VISIBLE_DEPTH = 2;
const SWIPE_PX = 48;

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function pickDefaultId(sorted: ResolvedDaySlotItem[]): string | null {
  const live = sorted.find((s) => s.status === 'live');
  if (live) return live.slotId;
  const next = sorted.find((s) => REMAINING.has(s.status));
  return next?.slotId ?? sorted[0]?.slotId ?? null;
}

export function NowNextDepthDeck({ slots, sectionCode, currentTimeLabel, onSelectSlot, onActionClick }: NowNextDepthDeckProps) {
  const reduced = useReducedMotion() ?? false;
  const sorted = useMemo(
    () => [...slots].sort((a, b) => a.startTime.localeCompare(b.startTime) || a.slotId.localeCompare(b.slotId)),
    [slots],
  );
  const remainingCount = sorted.filter((s) => REMAINING.has(s.status)).length;
  const defaultId = pickDefaultId(sorted);

  const [focusedId, setFocusedId] = useState<string | null>(defaultId);
  // Follow the day as it moves on (live slot changes / realtime updates), but never strand focus on a deleted slot.
  useEffect(() => {
    setFocusedId(defaultId);
  }, [defaultId]);

  const foundIndex = sorted.findIndex((s) => s.slotId === focusedId);
  const focusedIndex = foundIndex >= 0 ? foundIndex : Math.max(0, sorted.findIndex((s) => s.slotId === defaultId));
  const focused = sorted[focusedIndex];

  const go = useCallback(
    (target: number) => {
      const next = sorted[clamp(target, 0, sorted.length - 1)];
      if (next) setFocusedId(next.slotId);
    },
    [sorted],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(focusedIndex + 1);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(focusedIndex - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      go(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      go(sorted.length - 1);
    }
  };

  // Swipe support (pointer based; touch-action: pan-y keeps vertical scroll native).
  const swipe = useRef<{ x: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    swipe.current = { x: event.clientX, moved: false };
    suppressClick.current = false;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) >= SWIPE_PX) {
      suppressClick.current = true;
      go(focusedIndex + (dx < 0 ? 1 : -1));
    }
  };

  if (sorted.length === 0 || remainingCount === 0) {
    const cancelled = sorted.filter((s) => s.status === 'cancelled').length;
    const done = sorted.filter((s) => s.status === 'completed').length;
    return (
      <section className="m3d-deck m3d-deck--empty" aria-label={`Now and up next for ${sectionCode}`}>
        <DeckHeader sectionCode={sectionCode} currentTimeLabel={currentTimeLabel} />
        <div className="m3d-deck__empty" role="status">
          <p className="m3d-deck__empty-title">{sorted.length === 0 ? 'No classes scheduled today' : 'No more classes today'}</p>
          <p className="m3d-deck__empty-copy">
            {sorted.length === 0
              ? 'Nothing is on the timetable for this day.'
              : `${done} done${cancelled ? ` \u00b7 ${cancelled} cancelled` : ''}. Enjoy the rest of the day.`}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      className="m3d-deck"
      aria-roledescription="carousel"
      aria-label={`Now and up next for ${sectionCode}`}
      onKeyDown={onKeyDown}
    >
      <DeckHeader sectionCode={sectionCode} currentTimeLabel={currentTimeLabel}>
        <div className="m3d-deck__nav">
          <span className="m3d-deck__count m3d-mono" aria-live="polite">
            {focusedIndex + 1} / {sorted.length}
          </span>
          <button
            type="button"
            className="m3d-deck__btn"
            onClick={() => go(focusedIndex - 1)}
            disabled={focusedIndex <= 0}
            aria-label="Previous class"
          >
            <span aria-hidden>{'\u2190'}</span>
          </button>
          <button
            type="button"
            className="m3d-deck__btn"
            onClick={() => go(focusedIndex + 1)}
            disabled={focusedIndex >= sorted.length - 1}
            aria-label="Next class"
          >
            <span aria-hidden>{'\u2192'}</span>
          </button>
        </div>
      </DeckHeader>

      <div
        className="m3d-deck__stage"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          swipe.current = null;
        }}
        onClickCapture={(event) => {
          if (suppressClick.current) {
            suppressClick.current = false;
            event.stopPropagation();
          }
        }}
      >
        {sorted.map((slot, index) => {
          const offset = index - focusedIndex;
          const distance = Math.abs(offset);
          const isFocus = offset === 0;
          const hidden = distance > VISIBLE_DEPTH;
          const target = {
            x: `${offset * 58}%`,
            z: -distance * 90,
            scale: 1 - distance * 0.08,
            rotateY: reduced ? 0 : clamp(-offset, -1, 1) * 14,
            opacity: hidden ? 0 : isFocus ? 1 : Math.max(0.28, 0.72 - (distance - 1) * 0.3),
          };
          return (
            <motion.div
              key={slot.slotId}
              className="m3d-deck__item"
              style={{ zIndex: 10 - distance, pointerEvents: hidden ? 'none' : 'auto' }}
              initial={false}
              animate={target}
              transition={m3Transition(reduced, M3_SPRINGS.spatial)}
              aria-hidden={hidden || undefined}
              role="group"
              aria-roledescription="slide"
              aria-label={`${index + 1} of ${sorted.length}`}
            >
              <TiltedSubjectCard
                id={slot.slotId}
                subjectCode={slot.subjectCode}
                subjectName={slot.subjectName}
                startTime={slot.startTime}
                endTime={slot.endTime}
                room={slot.room}
                teacherName={slot.teacherName}
                labBatch={slot.labBatch}
                status={slot.status}
                overrideBadge={slot.overrideBadge}
                overrideReason={slot.overrideReason}
                overrideNote={slot.overrideNote}
                accentToken={slot.accentToken}
                isSelected={isFocus}
                disableTilt={!isFocus}
                tabIndex={isFocus && !hidden ? 0 : -1}
                onClick={() => {
                  if (isFocus) onSelectSlot?.(slot);
                  else setFocusedId(slot.slotId);
                }}
                actionSlot={isFocus ? <FocusFooter slot={slot} onActionClick={onActionClick} reduced={reduced} /> : undefined}
              />
            </motion.div>
          );
        })}
      </div>

      <ol className="m3d-deck__dots" aria-label="Day schedule">
        {sorted.map((slot, index) => (
          <li key={slot.slotId}>
            <button
              type="button"
              className="m3d-deck__dot"
              data-active={index === focusedIndex ? 'true' : 'false'}
              data-status={slot.status}
              onClick={() => go(index)}
              aria-label={`${slot.subjectCode} ${slot.startTime}`}
              aria-current={index === focusedIndex ? 'true' : undefined}
              tabIndex={-1}
            />
          </li>
        ))}
      </ol>
      {focused ? <span className="m3d-sr" role="status">{`${focused.subjectName}, ${focused.startTime} to ${focused.endTime}`}</span> : null}
    </section>
  );
}

function DeckHeader({
  sectionCode,
  currentTimeLabel,
  children,
}: {
  sectionCode: string;
  currentTimeLabel: string;
  children?: ReactNode;
}) {
  return (
    <header className="m3d-deck__head">
      <div>
        <h2 className="m3d-deck__title">Now &amp; Up Next</h2>
        <p className="m3d-deck__sub">
          <span className="m3d-mono">{sectionCode}</span>
          <span aria-hidden>{' \u00b7 '}</span>
          <span className="m3d-mono">{currentTimeLabel}</span>
        </p>
      </div>
      {children}
    </header>
  );
}

function FocusFooter({
  slot,
  onActionClick,
  reduced,
}: {
  slot: ResolvedDaySlotItem;
  onActionClick?: (slot: ResolvedDaySlotItem) => void;
  reduced: boolean;
}) {
  const live = slot.status === 'live';
  const pending = slot.status === 'upcoming' || slot.status === 'shifted';
  const progress = clamp(slot.progressPercent ?? 0, 0, 100);
  const counter = live ? slot.minutesRemaining : pending ? slot.startsInMinutes : undefined;
  return (
    <div className="m3d-focus">
      {live ? (
        <div
          className="m3d-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress)}
          aria-label="Class progress"
        >
          <motion.span
            className="m3d-progress__bar"
            initial={false}
            animate={{ scaleX: progress / 100 }}
            transition={m3Transition(reduced, { duration: 0.6, ease: [0.22, 1, 0.36, 1] })}
          />
        </div>
      ) : null}
      <div className="m3d-focus__row">
        {typeof counter === 'number' ? (
          <OdometerCounter value={counter} suffix=" min" label={live ? 'Left' : 'Starts in'} />
        ) : (
          <span />
        )}
        {onActionClick ? (
          <button type="button" className="m3d-btn" onClick={() => onActionClick(slot)}>
            Update status
          </button>
        ) : null}
      </div>
    </div>
  );
}
