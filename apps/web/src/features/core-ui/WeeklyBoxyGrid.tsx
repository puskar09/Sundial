import { BarChart2, CalendarRange, Pencil, Radio, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { useAcademicTerms } from '../culture-school';
import { TiltedSubjectCard } from '../motion-3d';
import {
  WEEK_DAYS,
  dateForWeekday,
  dayOfWeekOf,
  type SlotOverrideDTO,
  type StudentSubjectAttendanceItem,
  type SubjectDTO,
  type TimetableSlotDTO,
  type UserRole,
} from '../../lib/types';
import { resolveDay, type DayItem, type NowClock } from './resolve';

export interface WeeklyBoxyGridProps {
  sectionId: string;
  slots: TimetableSlotDTO[];
  subjects: SubjectDTO[];
  overrides: SlotOverrideDTO[];
  teacherNames: ReadonlyMap<string, string>;
  /** Active batch filter ('ALL' | 'B1' | 'B2' ...). */
  labBatch: string;
  availableBatches: string[];
  onChangeBatch: (batch: string) => void;
  now: NowClock;
  actorRole: UserRole;
  selectedSlotId?: string | null;
  onSelectItem?: (item: DayItem) => void;
  onBroadcastItem?: (item: DayItem) => void;
  onEditSlot?: (slot: TimetableSlotDTO) => void;
  onDeleteSlot?: (slot: TimetableSlotDTO) => void;
  attendanceBySubject?: Record<string, StudentSubjectAttendanceItem>;
  onInspectSubject?: (subjectId: string) => void;
}

const DAY_PILL_SPRING = { type: 'spring' as const, stiffness: 460, damping: 36, mass: 0.9 };

function clampCollegeDow(date: string): number {
  const dow = dayOfWeekOf(date);
  return dow >= 1 && dow <= 6 ? dow : 1;
}

export function WeeklyBoxyGrid({
  sectionId,
  slots,
  subjects,
  overrides,
  teacherNames,
  labBatch,
  availableBatches,
  onChangeBatch,
  now,
  actorRole,
  selectedSlotId,
  onSelectItem,
  onBroadcastItem,
  onEditSlot,
  onDeleteSlot,
  attendanceBySubject,
  onInspectSubject,
}: WeeklyBoxyGridProps) {
  const canBroadcast = actorRole === 'cr' || actorRole === 'teacher' || actorRole === 'admin';
  const canMutateSlot = actorRole === 'teacher' || actorRole === 'admin';
  const terms = useAcademicTerms();
  const effectiveBatchFilter = terms.showLabBatches ? labBatch : 'ALL';
  const slotById = useMemo(() => new Map(slots.map((s) => [s.id, s])), [slots]);

  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)').matches : false,
  );
  const [selectedDow, setSelectedDow] = useState<number>(() => clampCollegeDow(now.date));
  const [showAllWeekMobile, setShowAllWeekMobile] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    setSelectedDow(clampCollegeDow(now.date));
  }, [now.date]);

  const columns = useMemo(
    () =>
      WEEK_DAYS.map((d) => {
        const date = dateForWeekday(now.date, d.dow);
        const items = resolveDay({
          sectionId,
          date,
          slots,
          subjects,
          overrides,
          teacherNames,
          labBatch: effectiveBatchFilter,
          now,
        });
        return { ...d, date, isToday: date === now.date, items };
      }),
    [sectionId, slots, subjects, overrides, teacherNames, effectiveBatchFilter, now],
  );

  const visibleColumns = useMemo(() => {
    if (!isMobile || showAllWeekMobile) return columns;
    const match = columns.find((c) => c.dow === selectedDow);
    return match ? [match] : columns.slice(0, 1);
  }, [columns, isMobile, showAllWeekMobile, selectedDow]);

  const totalShown = columns.reduce((acc, c) => acc + c.items.length, 0);

  return (
    <section aria-label="Weekly timetable">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.85rem',
          marginBottom: '1rem',
        }}
      >
        <div>
          <p className="eyebrow">Mon – Sat {terms.scheduleTab}</p>
          <h2 style={{ fontSize: '1.3rem', marginTop: '0.15rem' }}>Weekly {terms.scheduleTab}</h2>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
          {terms.showLabBatches ? (
            <>
              <span className="eyebrow" style={{ marginRight: '0.15rem' }}>
                {terms.batchLabel}
              </span>
              {['ALL', ...availableBatches].map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={labBatch === b}
                  className={`btn btn-sm mono ${labBatch === b ? 'btn-primary' : ''}`}
                  onClick={() => onChangeBatch(b)}
                >
                  {b === 'ALL' ? 'ALL' : b}
                </button>
              ))}
            </>
          ) : null}

          <button
            type="button"
            aria-pressed={showAllWeekMobile}
            className={`btn btn-sm cui-week-toggle ${showAllWeekMobile ? 'btn-primary' : ''}`}
            onClick={() => setShowAllWeekMobile((v) => !v)}
          >
            <CalendarRange size={13} aria-hidden />
            {showAllWeekMobile ? 'Single Day' : 'All Week'}
          </button>
        </div>
      </div>

      {/* Mobile 1-tap Horizontal Day Pill Strip */}
      {!showAllWeekMobile ? (
        <div className="cui-mobile-day-strip" role="tablist" aria-label="Select weekday">
          {WEEK_DAYS.map((d) => {
            const active = selectedDow === d.dow;
            return (
              <button
                key={d.dow}
                type="button"
                role="tab"
                aria-selected={active}
                data-active={active}
                className="cui-day-pill-btn"
                onClick={() => setSelectedDow(d.dow)}
              >
                {active ? (
                  <motion.span
                    layoutId="day-pill"
                    className="cui-nav-tab-pill"
                    transition={DAY_PILL_SPRING}
                    aria-hidden
                  />
                ) : null}
                <span style={{ position: 'relative', zIndex: 1 }}>{d.short}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {totalShown === 0 ? (
        <div
          className="glass-panel"
          style={{
            padding: '2.5rem 1.5rem',
            textAlign: 'center',
            color: 'var(--ink-muted)',
          }}
        >
          <p style={{ fontWeight: 600, color: 'var(--ink)' }}>No classes scheduled for this filter yet.</p>
          <p style={{ fontSize: '0.88rem', marginTop: '0.35rem' }}>
            Use <strong>Timetable Setup</strong> to build slots manually or upload a PDF / timetable image.
          </p>
        </div>
      ) : (
        <div className="cui-week-grid">
          {visibleColumns.map((col) => (
            <div key={col.dow} className="cui-day-col">
              <header className="cui-day-head" data-today={col.isToday}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.45rem' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.92rem' }}>{col.short}</span>
                  <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>
                    {col.date.slice(5)}
                  </span>
                </div>
                {col.isToday ? <span className="badge badge-live">Today</span> : null}
              </header>

              <div className="cui-day-slots">
                {col.items.length === 0 ? (
                  <p className="cui-day-free">— Free day</p>
                ) : (
                  col.items.map((item) => {
                    const dbSlot = item.slotDbId ? slotById.get(item.slotDbId) : undefined;
                    const att = attendanceBySubject?.[item.subjectId];
                    const showActions =
                      (canBroadcast && item.slotDbId) ||
                      (canMutateSlot && dbSlot) ||
                      Boolean(att) ||
                      Boolean(onInspectSubject);

                    return (
                      <TiltedSubjectCard
                        key={`${col.date}-${item.slotId}`}
                        id={`${col.date}-${item.slotId}`}
                        subjectCode={item.subjectCode}
                        subjectName={item.subjectName}
                        startTime={item.startTime}
                        endTime={item.endTime}
                        room={item.room}
                        teacherName={item.teacherName}
                        labBatch={item.labBatch}
                        status={item.status}
                        overrideBadge={item.overrideBadge}
                        overrideReason={item.overrideReason}
                        overrideNote={item.overrideNote}
                        accentToken={item.accentToken}
                        isSelected={selectedSlotId === item.slotId}
                        onClick={onSelectItem ? () => onSelectItem(item) : undefined}
                        actionSlot={
                          showActions ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                              {att ? (
                                <button
                                  type="button"
                                  className="btn btn-sm mono tnum"
                                  onClick={() => onInspectSubject?.(item.subjectId)}
                                  title="Open subject attendance details"
                                >
                                  <BarChart2 size={12} aria-hidden />
                                  {att.percentage.toFixed(0)}%
                                </button>
                              ) : onInspectSubject ? (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => onInspectSubject(item.subjectId)}
                                  title="Inspect subject attendance"
                                >
                                  <BarChart2 size={12} aria-hidden />
                                </button>
                              ) : null}
                              {canBroadcast && item.slotDbId && onBroadcastItem ? (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => onBroadcastItem(item)}
                                  title="Broadcast live slot status"
                                >
                                  <Radio size={12} aria-hidden />
                                  Status
                                </button>
                              ) : null}
                              {canMutateSlot && dbSlot && onEditSlot ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-icon"
                                  onClick={() => onEditSlot(dbSlot)}
                                  aria-label={`Edit ${item.subjectCode}`}
                                  title="Edit slot"
                                >
                                  <Pencil size={12} />
                                </button>
                              ) : null}
                              {canMutateSlot && dbSlot && onDeleteSlot ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-icon btn-danger"
                                  onClick={() => onDeleteSlot(dbSlot)}
                                  aria-label={`Delete ${item.subjectCode}`}
                                  title="Delete slot"
                                >
                                  <Trash2 size={12} />
                                </button>
                              ) : null}
                            </div>
                          ) : undefined
                        }
                      />
                    );
                  })
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
