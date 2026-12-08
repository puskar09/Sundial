import { ChevronUp, Clock, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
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
  defaultExpanded?: boolean;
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
  defaultExpanded = false,
}: DemoTimeTravelBarProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [customTime, setCustomTime] = useState(simClock?.time ?? '10:42');
  const anchorRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (simClock?.time) setCustomTime(simClock.time);
  }, [simClock?.time]);

  useEffect(() => {
    if (!expanded) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [expanded]);

  const timePill = simClock ? simClock.time : 'Real';

  return (
    <aside
      ref={anchorRef}
      className="cui-demo-anchor"
      aria-label="Presentation mode controls"
    >
      <AnimatePresence>
        {expanded ? (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="glass-panel-elevated cui-demo-popover"
            role="dialog"
            aria-label="Demo and time-travel controls"
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
              <div>
                <p className="eyebrow">Presentation Mode</p>
                <p className="mono" style={{ fontSize: '0.78rem', color: 'var(--ink)', fontWeight: 600, marginTop: '0.1rem' }}>
                  {userName}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-quiet btn-icon"
                onClick={() => setExpanded(false)}
                aria-label="Collapse demo controls"
              >
                <X size={15} />
              </button>
            </div>

            <div style={{ display: 'grid', gap: '0.4rem' }}>
              <span className="eyebrow">Switch Role</span>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.35rem' }} role="group" aria-label="Switch demo role">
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
            </div>

            <div style={{ display: 'grid', gap: '0.4rem' }}>
              <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                <Clock size={11} aria-hidden />
                Time Travel
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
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
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginTop: '0.15rem' }}>
                <label className="sr-only" htmlFor="demo-custom-time">
                  Simulated time
                </label>
                <input
                  id="demo-custom-time"
                  type="time"
                  className="field mono"
                  style={{ width: '8.5rem', minHeight: '2rem', padding: '0 0.55rem', fontSize: '0.8rem' }}
                  value={customTime}
                  onChange={(e) => {
                    const v = e.target.value;
                    setCustomTime(v);
                    if (/^\d{2}:\d{2}$/.test(v)) {
                      onChangeClock(buildSimulatedClock(v, simClock?.date ?? demoDate()));
                    }
                  }}
                />
                <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>
                  {simClock ? simClock.date : 'Live clock'}
                </span>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.5rem',
                paddingTop: '0.5rem',
                borderTop: '1px solid var(--glass-border)',
              }}
            >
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
                onClick={() => {
                  setExpanded(false);
                  onExitPresentation();
                }}
              >
                Hide Demo
              </button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <button
        type="button"
        className="cui-demo-pill"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
        title="Toggle Demo Role & Time-Travel controls"
      >
        <SlidersHorizontal size={13} aria-hidden style={{ color: 'var(--brand)' }} />
        <span>{ROLE_LABEL[currentRole]}</span>
        <span aria-hidden style={{ color: 'var(--ink-faint)' }}>·</span>
        <span className="mono tnum">{timePill}</span>
        <span aria-hidden style={{ color: 'var(--ink-faint)' }}>·</span>
        <span style={{ color: 'var(--brand)' }}>Demo</span>
        <ChevronUp
          size={13}
          aria-hidden
          style={{
            transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)',
            transitionProperty: 'transform',
            transitionDuration: '160ms',
          }}
        />
      </button>
    </aside>
  );
}
