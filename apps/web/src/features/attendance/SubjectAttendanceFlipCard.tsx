import NumberFlow from '@number-flow/react';
import type { AttendanceRiskBand } from '@smart-timetable/shared';
import { RefreshCw, RotateCcw, ShieldCheck, Sparkles } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useState } from 'react';
import type { StudentSubjectAttendanceItem } from '../../lib/types';
import { useAcademicTerms } from '../culture-school';
import { WhatIfSimulator } from './WhatIfSimulator';
import './attendance.css';

export interface SubjectAttendanceFlipCardProps {
  item: StudentSubjectAttendanceItem;
  accentToken?: string;
  selected?: boolean;
  reducedMotion?: boolean;
  onSelect?: (subjectId: string) => void;
}

const PCT_FORMAT = { maximumFractionDigits: 1, useGrouping: false } as const;

const SESSION_TYPE_LABEL: Record<StudentSubjectAttendanceItem['session_type'], string> = {
  lecture: 'Lecture',
  lab: 'Lab',
  tutorial: 'Tutorial',
  period: 'Period',
};

function riskBadgeClass(band: AttendanceRiskBand): string {
  if (band === 'Safe') return 'att-risk-badge att-risk-badge--safe';
  if (band === 'Borderline') return 'att-risk-badge att-risk-badge--borderline';
  return 'att-risk-badge att-risk-badge--danger';
}

function flipSpring() {
  return { type: 'spring' as const, stiffness: 320, damping: 30, mass: 0.9 };
}

/**
 * 180-degree 3D Flip-to-Reveal frosted glass subject attendance card.
 * Front: Official teacher-verified percentage, units, session weight, risk pill.
 * Back: Safe Bunks (b_max) / Recovery Streak (r_min), auto-excluded badges, and What-If Simulator.
 */
export function SubjectAttendanceFlipCard({
  item,
  accentToken = 'amber',
  selected = false,
  reducedMotion = false,
  onSelect,
}: SubjectAttendanceFlipCardProps) {
  const osReduced = useReducedMotion() ?? false;
  const reduced = reducedMotion || osReduced;
  const [flipped, setFlipped] = useState(false);
  const terms = useAcademicTerms();

  const unitWeight = Math.max(1, item.unit_weight);
  const typeLabel =
    item.session_type === 'lecture' ? terms.unit : SESSION_TYPE_LABEL[item.session_type];
  const weightLabel = unitWeight > 1 ? `${unitWeight}x ${typeLabel}` : typeLabel;

  function handleFlipToBack() {
    onSelect?.(item.subject_id);
    setFlipped(true);
  }

  function handleFlipToFront() {
    onSelect?.(item.subject_id);
    setFlipped(false);
  }

  const frontFace = (
    <div
      className="att-flip-face att-flip-face--front"
      data-selected={selected}
      data-hidden={flipped && !reduced}
      aria-hidden={flipped && !reduced ? true : undefined}
    >
      <div className="att-card-head">
        <div className="att-card-code-row">
          <span className="att-card-code">{item.subject_code}</span>
          <span className={unitWeight > 1 ? 'att-pill-tag att-pill-tag--weight' : 'att-pill-tag'}>
            {weightLabel}
          </span>
        </div>
        <span className={riskBadgeClass(item.risk_band)}>{item.risk_band}</span>
      </div>

      <h3 className="att-card-name">{item.subject_name}</h3>

      <div className="att-card-stat-row">
        <div className="att-card-pct">
          <NumberFlow value={item.percentage} suffix="%" format={PCT_FORMAT} animated={!reduced} />
        </div>
        <div className="att-card-units">
          <div>
            {item.attended_units} / {item.total_units} units
          </div>
          <div>
            {item.conducted_sessions} session{item.conducted_sessions === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      <div className="att-card-meta-strip">
        <span className="att-pill-tag att-tnum">
          <ShieldCheck size={12} />
          {item.total_units === 0
            ? 'No sessions yet'
            : item.meets_threshold
              ? `${item.safe_bunks}u ${terms.safeBunks.toLowerCase()}`
              : `Need ${item.recovery_streak}u streak`}
        </span>
        {item.excluded_cancelled_sessions + item.excluded_holiday_sessions > 0 ? (
          <span className="att-pill-tag att-pill-tag--excluded att-tnum">
            {item.excluded_cancelled_sessions + item.excluded_holiday_sessions} auto-excluded
          </span>
        ) : null}
      </div>

      <button
        type="button"
        className="att-flip-trigger"
        onClick={handleFlipToBack}
        tabIndex={flipped && !reduced ? -1 : 0}
        aria-label={`Tap to flip ${item.subject_name} and open What-If simulator`}
      >
        <span>
          <Sparkles size={14} style={{ display: 'inline', marginRight: 6, verticalAlign: '-2px' }} />
          Tap to flip &amp; What-If
        </span>
        <RefreshCw size={14} />
      </button>
    </div>
  );

  const safeClassEquiv = unitWeight > 1 ? Math.floor(item.safe_bunks / unitWeight) : item.safe_bunks;
  const recoveryClassEquiv =
    unitWeight > 1 ? Math.ceil(item.recovery_streak / unitWeight) : item.recovery_streak;

  const backFace = (
    <div
      className="att-flip-face att-flip-face--back"
      data-selected={selected}
      data-hidden={!flipped && !reduced}
      aria-hidden={!flipped && !reduced ? true : undefined}
    >
      <div className="att-card-head">
        <div style={{ minWidth: 0 }}>
          <div className="att-card-code">{item.subject_code}</div>
          <h3 className="att-card-name">{item.subject_name}</h3>
        </div>
        <button
          type="button"
          className="att-back-btn"
          onClick={handleFlipToFront}
          tabIndex={!flipped && !reduced ? -1 : 0}
          aria-label={`Flip ${item.subject_name} back to official card`}
        >
          <RotateCcw size={13} />
          Flip back
        </button>
      </div>

      <div className="att-back-standing">
        <div className="att-back-standing__headline att-tnum">
          {item.total_units === 0
            ? 'No conducted sessions yet'
            : item.meets_threshold
              ? `${terms.safeBunks} (b_max): ${item.safe_bunks} unit${item.safe_bunks === 1 ? '' : 's'}${
                  unitWeight > 1 ? ` (${safeClassEquiv} lab${safeClassEquiv === 1 ? '' : 's'})` : ''
                }`
              : `Recovery Streak (r_min): ${item.recovery_streak} unit${item.recovery_streak === 1 ? '' : 's'} needed${
                  unitWeight > 1
                    ? ` (${recoveryClassEquiv} lab${recoveryClassEquiv === 1 ? '' : 's'})`
                    : ''
                }`}
        </div>
        <div className="att-excluded-row">
          <span
            className={
              item.excluded_cancelled_sessions > 0
                ? 'att-pill-tag att-pill-tag--excluded att-tnum'
                : 'att-pill-tag att-tnum'
            }
          >
            Cancelled excluded: {item.excluded_cancelled_sessions}
            {item.excluded_cancelled_units > 0 ? ` (${item.excluded_cancelled_units}u)` : ''}
          </span>
          <span
            className={
              item.excluded_holiday_sessions > 0
                ? 'att-pill-tag att-pill-tag--excluded att-tnum'
                : 'att-pill-tag att-tnum'
            }
          >
            Holiday excluded: {item.excluded_holiday_sessions}
            {item.excluded_holiday_units > 0 ? ` (${item.excluded_holiday_units}u)` : ''}
          </span>
        </div>
      </div>

      <WhatIfSimulator
        attendedUnits={item.attended_units}
        totalUnits={item.total_units}
        threshold={item.threshold}
        unitWeight={unitWeight}
        subjectCode={item.subject_code}
        reducedMotion={reduced}
      />
    </div>
  );

  if (reduced) {
    return (
      <div className="att-flip-scene" data-accent={accentToken}>
        <AnimatePresence mode="wait" initial={false}>
          {flipped ? (
            <motion.div
              key="back"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.08 }}
            >
              {backFace}
            </motion.div>
          ) : (
            <motion.div
              key="front"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.08 }}
            >
              {frontFace}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  return (
    <div className="att-flip-scene" data-accent={accentToken}>
      <motion.div
        className="att-flip-inner"
        initial={false}
        animate={{ rotateY: flipped ? 180 : 0 }}
        transition={flipSpring()}
      >
        {frontFace}
        {backFace}
      </motion.div>
    </div>
  );
}
