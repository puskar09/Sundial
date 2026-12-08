import NumberFlow from '@number-flow/react';
import { projectAttendanceWhatIf, type AttendanceRiskBand } from '@smart-timetable/shared';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useMemo, useState } from 'react';
import './attendance.css';

export interface WhatIfSimulatorProps {
  attendedUnits: number;
  totalUnits: number;
  threshold: number;
  unitWeight: number;
  subjectCode: string;
  reducedMotion?: boolean;
}

const PCT_FORMAT = { maximumFractionDigits: 1, useGrouping: false } as const;

function riskBadgeClass(band: AttendanceRiskBand): string {
  if (band === 'Safe') return 'att-risk-badge att-risk-badge--safe';
  if (band === 'Borderline') return 'att-risk-badge att-risk-badge--borderline';
  return 'att-risk-badge att-risk-badge--danger';
}

/**
 * Purely client-side What-If Attendance Simulator using shared integer-bps math.
 * Never mutates official teacher-verified attendance records.
 */
export function WhatIfSimulator({
  attendedUnits,
  totalUnits,
  threshold,
  unitWeight,
  subjectCode,
  reducedMotion = false,
}: WhatIfSimulatorProps) {
  const osReduced = useReducedMotion() ?? false;
  const reduced = reducedMotion || osReduced;

  const [attendClasses, setAttendClasses] = useState(0);
  const [missClasses, setMissClasses] = useState(0);

  const safeWeight = Math.max(1, Math.round(unitWeight));
  const attendUnits = attendClasses * safeWeight;
  const missUnits = missClasses * safeWeight;

  const baseline = useMemo(
    () =>
      projectAttendanceWhatIf({
        attendedUnits,
        totalUnits,
        threshold,
        attendUnits: 0,
        missUnits: 0,
      }),
    [attendedUnits, totalUnits, threshold],
  );

  const projected = useMemo(
    () =>
      projectAttendanceWhatIf({
        attendedUnits,
        totalUnits,
        threshold,
        attendUnits,
        missUnits,
      }),
    [attendedUnits, totalUnits, threshold, attendUnits, missUnits],
  );

  const hasChanges = attendClasses > 0 || missClasses > 0;
  const deltaPct = Math.round((projected.percentage - baseline.percentage) * 10) / 10;
  const deltaSign = deltaPct > 0 ? '+' : '';

  return (
    <div className="att-whatif" aria-label={`What-If simulator for ${subjectCode}`}>
      <div className="att-whatif__head">
        <span className="att-whatif__title">What-If Simulator</span>
        {hasChanges ? (
          <button
            type="button"
            className="att-whatif__reset"
            onClick={() => {
              setAttendClasses(0);
              setMissClasses(0);
            }}
          >
            <RotateCcw size={12} style={{ display: 'inline', marginRight: 4, verticalAlign: '-1px' }} />
            Reset
          </button>
        ) : (
          <span className="att-pill-tag att-tnum">
            {safeWeight > 1 ? `1 class = ${safeWeight} units` : '1 class = 1 unit'}
          </span>
        )}
      </div>

      <div className="att-steppers">
        <div className="att-stepper">
          <div className="att-stepper__label">
            <span>+ Attend</span>
            <span className="att-tnum">+{attendUnits}u</span>
          </div>
          <div className="att-stepper__controls">
            <button
              type="button"
              className="att-stepper__btn"
              aria-label={`Decrease attended classes for ${subjectCode}`}
              disabled={attendClasses === 0}
              onClick={() => setAttendClasses((c) => Math.max(0, c - 1))}
            >
              <Minus size={14} />
            </button>
            <span className="att-stepper__val">{attendClasses}</span>
            <button
              type="button"
              className="att-stepper__btn"
              aria-label={`Increase attended classes for ${subjectCode}`}
              onClick={() => setAttendClasses((c) => c + 1)}
            >
              <Plus size={14} />
            </button>
          </div>
        </div>

        <div className="att-stepper">
          <div className="att-stepper__label">
            <span>+ Miss</span>
            <span className="att-tnum">+{missUnits}u</span>
          </div>
          <div className="att-stepper__controls">
            <button
              type="button"
              className="att-stepper__btn"
              aria-label={`Decrease missed classes for ${subjectCode}`}
              disabled={missClasses === 0}
              onClick={() => setMissClasses((c) => Math.max(0, c - 1))}
            >
              <Minus size={14} />
            </button>
            <span className="att-stepper__val">{missClasses}</span>
            <button
              type="button"
              className="att-stepper__btn"
              aria-label={`Increase missed classes for ${subjectCode}`}
              onClick={() => setMissClasses((c) => c + 1)}
            >
              <Plus size={14} />
            </button>
          </div>
        </div>
      </div>

      <div className="att-whatif__result">
        <div>
          <div className="att-whatif__proj-pct">
            <NumberFlow value={projected.percentage} suffix="%" format={PCT_FORMAT} animated={!reduced} />
          </div>
          <span className="att-whatif__note att-tnum">
            {hasChanges ? `${deltaSign}${deltaPct}% vs official` : 'Official baseline'}
          </span>
        </div>

        <div className="att-whatif__proj-meta">
          <span className={riskBadgeClass(projected.risk_band)}>{projected.risk_band}</span>
          <span>
            {projected.attended_units}/{projected.total_units}u ·{' '}
            {projected.meets_threshold
              ? `${projected.safe_bunks}u safe bunk`
              : `${projected.recovery_streak}u needed`}
          </span>
        </div>
      </div>

      <span className="att-whatif__note">Client-side preview only — official records untouched.</span>
    </div>
  );
}
