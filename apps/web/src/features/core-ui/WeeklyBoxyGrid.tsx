import { Pencil, Radio, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { TiltedSubjectCard } from '../motion-3d';
import {
  WEEK_DAYS,
  dateForWeekday,
  type SlotOverrideDTO,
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
}: WeeklyBoxyGridProps) {
  const canBroadcast = actorRole === 'cr' || actorRole === 'teacher' || actorRole === 'admin';
  const canMutateSlot = actorRole === 'teacher' || actorRole === 'admin';
  const slotById = useMemo(() => new Map(slots.map((s) => [s.id, s])), [slots]);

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
          labBatch,
          now,
        });
        return { ...d, date, isToday: date === now.date, items };
      }),
    [sectionId, slots, subjects, overrides, teacherNames, labBatch, now],
  );

  const totalShown = columns.reduce((acc, c) => acc + c.items.length, 0);

  return (
    <section aria-label="Weekly timetable">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          marginBottom: '0.85rem',
        }}
      >
        <div>
          <p className="eyebrow">Mon – Sat Ledger</p>
          <h2 style={{ fontSize: '1.25rem', marginTop: '0.15rem' }}>Weekly Timetable</h2>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
          <span className="eyebrow" style={{ marginRight: '0.2rem' }}>
            Batch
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
        </div>
      </div>

      {totalShown === 0 ? (
        <div
          className="card"
          style={{
            padding: '2.25rem 1.5rem',
            textAlign: 'center',
            color: 'var(--ink-muted)',
          }}
        >
          <p style={{ fontWeight: 600, color: 'var(--ink)' }}>No classes scheduled for this filter yet.</p>
          <p style={{ fontSize: '0.875rem', marginTop: '0.35rem' }}>
            Use <strong>Timetable Setup</strong> to build slots manually or upload a PDF / timetable image.
          </p>
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(13.5rem, 1fr))',
            border: '1px solid var(--grid-line)',
            borderRadius: 'var(--radius-md)',
            overflow: 'hidden',
            background: 'var(--surface)',
            boxShadow: 'var(--shadow-raised)',
          }}
        >
          {columns.map((col) => (
            <div
              key={col.dow}
              style={{
                display: 'flex',
                flexDirection: 'column',
                borderRight: '1px solid var(--grid-line)',
                borderBottom: '1px solid var(--grid-line)',
                background: col.isToday
                  ? 'color-mix(in oklch, var(--brand-soft) 28%, var(--surface))'
                  : 'var(--surface)',
                minHeight: '14rem',
              }}
            >
              <header
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                  gap: '0.5rem',
                  padding: '0.65rem 0.75rem',
                  borderBottom: '1px solid var(--grid-line)',
                  background: col.isToday ? 'var(--brand-soft)' : 'var(--surface-sunk)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.45rem' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.92rem' }}>{col.short}</span>
                  <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>
                    {col.date.slice(5)}
                  </span>
                </div>
                {col.isToday ? <span className="badge badge-live">Today</span> : null}
              </header>

              <div style={{ padding: '0.65rem', display: 'grid', gap: '0.65rem', alignContent: 'start' }}>
                {col.items.length === 0 ? (
                  <p className="mono" style={{ fontSize: '0.75rem', color: 'var(--ink-faint)', padding: '0.6rem 0.2rem' }}>
                    — Free day
                  </p>
                ) : (
                  col.items.map((item) => {
                    const dbSlot = item.slotDbId ? slotById.get(item.slotDbId) : undefined;
                    const showActions = (canBroadcast && item.slotDbId) || (canMutateSlot && dbSlot);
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
