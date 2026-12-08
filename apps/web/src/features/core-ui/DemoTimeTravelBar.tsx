import { Clock, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { useState } from 'react';
import {
  ROLE_LABEL,
  TIME_PRESETS,
  buildSimulatedClock,
  demoDate,
  type SimulatedClock,
  type UserRole,
} from '../../lib/types';

export interface DemoTimeTravelBarProps {
  currentRole: UserRole;
  userName: string;
  simClock: SimulatedClock | null;
  busy: boolean;
  onSwitchRole: (role: UserRole) => void;
  onChangeClock: (clock: SimulatedClock | null) => void;
  onResetDemo: () => void;
  onExitPresentation: () => void;
}

const ROLES: ReadonlyArray<UserRole> = ['student', 'cr', 'teacher', 'admin'];

export function DemoTimeTravelBar({
  currentRole,
  userName,
  simClock,
  busy,
  onSwitchRole,
  onChangeClock,
  onResetDemo,
  onExitPresentation,
}: DemoTimeTravelBarProps) {
  const [customTime, setCustomTime] = useState(simClock?.time ?? '10:42');

  return (
    <aside
      aria-label="Presentation mode controls"
      style={{
        background: 'var(--surface-sunk)',
        borderBottom: '1px solid var(--line)',
        padding: '0.45rem 1rem',
      }}
    >
      <div
        style={{
          maxWidth: '84rem',
          margin: '0 auto',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.6rem',
        }}
      >
        {/* Role switcher */}
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
          <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
            <SlidersHorizontal size={12} aria-hidden />
            Demo
          </span>
          <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '0.25rem' }} role="group" aria-label="Switch demo role">
            {ROLES.map((r) => (
              <button
                key={r}
                type="button"
                disabled={busy}
                aria-pressed={currentRole === r}
                className={`btn btn-sm ${currentRole === r ? 'btn-primary' : ''}`}
                onClick={() => onSwitchRole(r)}
              >
                {ROLE_LABEL[r]}
              </button>
            ))}
          </div>
          <span className="mono" style={{ fontSize: '0.75rem', color: 'var(--ink-muted)' }}>
            {userName}
          </span>
        </div>

        {/* Time-travel scrubber + reset */}
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.35rem' }}>
          <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
            <Clock size={12} aria-hidden />
            Time
          </span>
          <button
            type="button"
            disabled={busy}
            aria-pressed={simClock === null}
            className={`btn btn-sm ${simClock === null ? 'btn-primary' : ''}`}
            onClick={() => onChangeClock(null)}
          >
            Real
          </button>
          {TIME_PRESETS.map((p) => {
            const active = simClock?.time === p.time;
            return (
              <button
                key={p.time}
                type="button"
                disabled={busy}
                title={p.hint}
                aria-pressed={active}
                className={`btn btn-sm mono ${active ? 'btn-primary' : ''}`}
                onClick={() => {
                  setCustomTime(p.time);
                  onChangeClock(buildSimulatedClock(p.time, simClock?.date ?? demoDate()));
                }}
              >
                {p.label}
              </button>
            );
          })}

          <label className="sr-only" htmlFor="demo-custom-time">
            Simulated time
          </label>
          <input
            id="demo-custom-time"
            type="time"
            className="field mono"
            style={{ width: '8.25rem', minHeight: '1.85rem', padding: '0 0.5rem', fontSize: '0.78rem' }}
            value={customTime}
            onChange={(e) => {
              const v = e.target.value;
              setCustomTime(v);
              if (/^\d{2}:\d{2}$/.test(v)) {
                onChangeClock(buildSimulatedClock(v, simClock?.date ?? demoDate()));
              }
            }}
          />

          <button
            type="button"
            disabled={busy}
            className="btn btn-sm"
            onClick={onResetDemo}
            title="Restore seeded database state"
          >
            <RotateCcw size={13} aria-hidden />
            Reset DB
          </button>

          <button
            type="button"
            className="btn btn-sm btn-quiet"
            onClick={onExitPresentation}
            title="Hide Presentation Mode bar and use real clock"
          >
            <X size={13} aria-hidden />
            Off
          </button>
        </div>
      </div>
    </aside>
  );
}
