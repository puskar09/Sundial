import {
  Building2,
  Calendar as CalendarIcon,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  GraduationCap,
  Lock,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  extractDatePart,
  extractWallClockTime,
  getDayOfWeekFromDate,
  isDateWithinRange,
  type FreeCushionGap,
} from '@smart-timetable/shared';
import { api } from '../../lib/api';
import { useAcademicTerms } from '../culture-school';
import {
  errorMessage,
  type CalendarEventDTO,
  type CalendarEventType,
  type CalendarScope,
  type RoutineCushionApiResponse,
  type SectionDTO,
  type UndoableAction,
  type UserDTO,
} from '../../lib/types';
import { FreeTimeCushionStrip } from './FreeTimeCushionStrip';
import { PersonalBlockModal, type PersonalBlockPrefill } from './PersonalBlockModal';
import './calendar.css';

export interface CalendarRoutinePanelProps {
  user: UserDTO;
  section: SectionDTO | null;
  activeDate: string;
  refreshNonce: number;
  onActionUndoable: (action: UndoableAction) => void;
  onCalendarMutated?: () => void;
}

type CalendarViewMode = 'today' | 'weekly' | 'monthly';

const VIEW_TABS: ReadonlyArray<{ id: CalendarViewMode; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
];

const WEEKDAY_HEADERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const EVENT_TYPE_BADGE: Record<CalendarEventType, string> = {
  holiday: 'Holiday',
  exam: 'Exam',
  fest: 'Fest',
  cultural: 'Cultural',
  assignment_deadline: 'Deadline',
  routine_block: 'Routine',
};

const SCOPE_BADGE: Record<CalendarScope, string> = {
  personal: 'Private',
  section: 'Section',
  campus_global: 'Campus',
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + delta));
  return dt.toISOString().slice(0, 10);
}

function diffDays(fromDate: string, toDate: string): number {
  const [y1, m1, d1] = fromDate.split('-').map(Number);
  const [y2, m2, d2] = toDate.split('-').map(Number);
  const t1 = Date.UTC(y1 ?? 1970, (m1 ?? 1) - 1, d1 ?? 1);
  const t2 = Date.UTC(y2 ?? 1970, (m2 ?? 1) - 1, d2 ?? 1);
  return Math.round((t2 - t1) / 86_400_000);
}

function startOfMondayWeek(dateStr: string): string {
  const dow = getDayOfWeekFromDate(dateStr); // 0=Sun .. 6=Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  return addDays(dateStr, offset);
}

function formatHumanDate(dateStr: string, opts: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  return new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' }).format(dt);
}

function formatEventWindow(ev: CalendarEventDTO): string {
  const sDate = extractDatePart(ev.start_datetime);
  const eDate = extractDatePart(ev.end_datetime);
  const sTime = extractWallClockTime(ev.start_datetime);
  const eTime = extractWallClockTime(ev.end_datetime);
  const isAllDay = sTime === '00:00' && (eTime === '23:59' || eTime === '23:55');

  if (sDate !== eDate) {
    const startLbl = formatHumanDate(sDate, { month: 'short', day: 'numeric' });
    const endLbl = formatHumanDate(eDate, { month: 'short', day: 'numeric' });
    return isAllDay ? `${startLbl} – ${endLbl}` : `${startLbl} ${sTime} – ${endLbl} ${eTime}`;
  }
  return isAllDay ? 'All day' : `${sTime} – ${eTime}`;
}

function canModifyEvent(ev: CalendarEventDTO, user: UserDTO): boolean {
  if (ev.scope === 'personal') return ev.owner_user_id === user.id;
  if (ev.scope === 'campus_global') return user.role === 'admin';
  if (ev.scope === 'section') {
    if (user.role === 'admin' || user.role === 'teacher') return true;
    if (user.role === 'cr') return ev.section_id === user.section_id;
    return false;
  }
  return false;
}

function shiftMonth(ym: string, deltaMonths: number): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}`;
}

interface MonthCell {
  date: string;
  dayNum: number;
  inMonth: boolean;
}

function buildMonthGrid(ym: string): MonthCell[] {
  const [yRaw, mRaw] = ym.split('-').map(Number);
  const year = yRaw ?? 2026;
  const monthIdx = (mRaw ?? 1) - 1;
  const firstIso = `${year}-${pad2(monthIdx + 1)}-01`;
  const firstDow = getDayOfWeekFromDate(firstIso); // 0=Sun..6=Sat
  const leading = firstDow === 0 ? 6 : firstDow - 1;
  const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  const totalCells = Math.ceil((leading + daysInMonth) / 7) * 7;
  const gridStart = addDays(firstIso, -leading);

  const cells: MonthCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const date = addDays(gridStart, i);
    const dayNum = Number(date.slice(8, 10));
    cells.push({
      date,
      dayNum,
      inMonth: date.slice(0, 7) === ym,
    });
  }
  return cells;
}

function formatCountdownBadge(activeDate: string, startDate: string, endDate: string): string {
  if (startDate <= activeDate && activeDate <= endDate) return 'Today';
  const d = diffDays(activeDate, startDate);
  if (d === 1) return 'In 1d';
  return `In ${d}d`;
}

export function CalendarRoutinePanel({
  user,
  section,
  activeDate,
  refreshNonce,
  onActionUndoable,
  onCalendarMutated,
}: CalendarRoutinePanelProps) {
  const reducedMotion = useReducedMotion() ?? false;
  const terms = useAcademicTerms();
  const [view, setView] = useState<CalendarViewMode>('today');
  const [selectedDate, setSelectedDate] = useState<string>(activeDate);
  const [monthCursor, setMonthCursor] = useState<string>(activeDate.slice(0, 7));

  const [events, setEvents] = useState<CalendarEventDTO[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);

  const [cushion, setCushion] = useState<RoutineCushionApiResponse | null>(null);
  const [cushionLoading, setCushionLoading] = useState(false);
  const [cushionError, setCushionError] = useState<string | null>(null);

  const [localNonce, setLocalNonce] = useState(0);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEventDTO | null>(null);
  const [prefill, setPrefill] = useState<PersonalBlockPrefill | null>(null);

  // Sync selectedDate when simulated activeDate shifts externally (e.g., Demo Time-Travel / Reset)
  useEffect(() => {
    setSelectedDate(activeDate);
    setMonthCursor(activeDate.slice(0, 7));
  }, [activeDate]);

  const effectiveSectionId = section?.id ?? user.section_id ?? null;

  const loadCalendar = useCallback(async () => {
    setEventsLoading(true);
    setEventsError(null);
    try {
      const res = await api.listCalendarEvents(
        effectiveSectionId ? { section_id: effectiveSectionId } : undefined,
      );
      setEvents(res.events);
    } catch (err) {
      setEventsError(errorMessage(err));
    } finally {
      setEventsLoading(false);
    }
  }, [effectiveSectionId]);

  const loadCushion = useCallback(async () => {
    if (!effectiveSectionId) {
      setCushion(null);
      return;
    }
    setCushionLoading(true);
    setCushionError(null);
    try {
      const res = await api.routineCushion({
        date: selectedDate,
        section_id: effectiveSectionId,
      });
      setCushion(res);
    } catch (err) {
      setCushionError(errorMessage(err));
    } finally {
      setCushionLoading(false);
    }
  }, [selectedDate, effectiveSectionId]);

  useEffect(() => {
    void loadCalendar();
  }, [loadCalendar, refreshNonce, localNonce]);

  useEffect(() => {
    void loadCushion();
  }, [loadCushion, refreshNonce, localNonce]);

  function openCreateModal(nextPrefill?: PersonalBlockPrefill) {
    setEditingEvent(null);
    setPrefill(
      nextPrefill ?? {
        date: selectedDate,
        startTime: '12:30',
        endTime: '14:00',
        scope: 'personal',
        eventType: 'routine_block',
      },
    );
    setModalOpen(true);
  }

  function openFillCushion(gap: FreeCushionGap) {
    const suggested = gap.before_label
      ? `Study · post ${gap.before_label}`
      : 'Focused Study Block';
    openCreateModal({
      date: selectedDate,
      startTime: gap.start_time,
      endTime: gap.end_time,
      title: suggested,
      scope: 'personal',
      eventType: 'routine_block',
    });
  }

  function openEditModal(ev: CalendarEventDTO) {
    setPrefill(null);
    setEditingEvent(ev);
    setModalOpen(true);
  }

  function handleMutated(action: UndoableAction) {
    setLocalNonce((n) => n + 1);
    onActionUndoable(action);
    onCalendarMutated?.();
  }

  async function handleQuickDelete(ev: CalendarEventDTO) {
    setDeletingId(ev.id);
    setEventsError(null);
    try {
      const res = await api.deleteCalendarEvent(ev.id);
      handleMutated({
        actionId: res.action_id,
        label: `Deleted "${ev.title}"`,
      });
    } catch (err) {
      setEventsError(errorMessage(err));
    } finally {
      setDeletingId(null);
    }
  }

  // Upcoming Exams & Attendance-Excluding Holidays for the Countdown Strip
  const countdownItems = useMemo(() => {
    const upcomingExams = events
      .filter(
        (ev) =>
          ev.event_type === 'exam' && extractDatePart(ev.end_datetime) >= activeDate,
      )
      .slice(0, 4);

    const upcomingHolidays = events
      .filter(
        (ev) =>
          ev.event_type === 'holiday' &&
          ev.excludes_attendance &&
          extractDatePart(ev.end_datetime) >= activeDate,
      )
      .slice(0, 3);

    return { upcomingExams, upcomingHolidays };
  }, [events, activeDate]);

  // Events covering selectedDate (Today / Monthly day detail)
  const selectedDayEvents = useMemo(
    () =>
      events.filter((ev) =>
        isDateWithinRange(selectedDate, ev.start_datetime, ev.end_datetime),
      ),
    [events, selectedDate],
  );

  // Weekly Mon–Sun dates around selectedDate
  const weekDays = useMemo(() => {
    const monday = startOfMondayWeek(selectedDate);
    return Array.from({ length: 7 }, (_, i) => {
      const date = addDays(monday, i);
      const dayEvents = events.filter((ev) =>
        isDateWithinRange(date, ev.start_datetime, ev.end_datetime),
      );
      return {
        date,
        shortDow: WEEKDAY_HEADERS[i]!,
        dayEvents,
        isHoliday: dayEvents.some((e) => e.event_type === 'holiday' && e.scope !== 'personal'),
      };
    });
  }, [selectedDate, events]);

  // Monthly grid + dot breakdown
  const monthCells = useMemo(() => buildMonthGrid(monthCursor), [monthCursor]);
  const monthDotsByDate = useMemo(() => {
    const map = new Map<
      string,
      { holiday: boolean; exam: boolean; personal: boolean; other: boolean; count: number }
    >();
    for (const cell of monthCells) {
      let holiday = false;
      let exam = false;
      let personal = false;
      let other = false;
      let count = 0;

      for (const ev of events) {
        if (!isDateWithinRange(cell.date, ev.start_datetime, ev.end_datetime)) continue;
        count += 1;
        if (ev.event_type === 'holiday') holiday = true;
        else if (ev.event_type === 'exam') exam = true;
        else if (ev.scope === 'personal' || ev.event_type === 'routine_block') personal = true;
        else other = true;
      }

      map.set(cell.date, { holiday, exam, personal, other, count });
    }
    return map;
  }, [monthCells, events]);

  const pillTransition = reducedMotion
    ? { duration: 0 }
    : ({ type: 'spring', stiffness: 460, damping: 36, mass: 0.9 } as const);

  return (
    <div className="cal-root">
      {/* Header + Segmented View Switcher + Primary Add CTA */}
      <header className="cal-header">
        <div className="cal-title-block">
          <p className="eyebrow">
            {terms.routineTitle} {section ? `· ${terms.formatSection(section.code)}` : ''}
          </p>
          <h2 className="cal-title">Multi-Calendar &amp; Free-Time Cushion</h2>
          <p className="cal-subtitle">
            Plan private study blocks into open cushions alongside section exams & campus holidays.
          </p>
        </div>

        <div className="cal-header-controls">
          <div className="cal-seg-group" role="tablist" aria-label="Calendar view">
            {VIEW_TABS.map((t) => {
              const active = view === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-active={active}
                  className="cal-seg-btn"
                  onClick={() => setView(t.id)}
                >
                  {active ? (
                    <motion.span
                      layoutId="cal-view-pill"
                      className="cal-seg-pill"
                      transition={pillTransition}
                    />
                  ) : null}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="cal-cta-btn"
            onClick={() => openCreateModal()}
          >
            <Plus size={16} aria-hidden />
            Add Routine / Event
          </button>
        </div>
      </header>

      {/* Exam Countdown & Holiday Attendance-Exclusion Strip */}
      {countdownItems.upcomingExams.length > 0 || countdownItems.upcomingHolidays.length > 0 ? (
        <section
          className="cal-countdown-strip"
          aria-label="Exam Countdown & Holiday Exclusion Strip"
        >
          {countdownItems.upcomingExams.map((ev) => {
            const sDate = extractDatePart(ev.start_datetime);
            const eDate = extractDatePart(ev.end_datetime);
            return (
              <div key={ev.id} className="cal-countdown-card">
                <span className="cal-countdown-pill cal-countdown-pill--exam">
                  {formatCountdownBadge(activeDate, sDate, eDate)}
                </span>
                <div className="cal-countdown-body">
                  <span className="cal-countdown-title">{ev.title}</span>
                  <span className="cal-countdown-meta cal-tnum">
                    <GraduationCap size={13} aria-hidden />
                    <span>{formatEventWindow(ev)}</span>
                    <span className="badge">{SCOPE_BADGE[ev.scope]}</span>
                  </span>
                </div>
              </div>
            );
          })}

          {countdownItems.upcomingHolidays.map((ev) => {
            const sDate = extractDatePart(ev.start_datetime);
            const eDate = extractDatePart(ev.end_datetime);
            return (
              <div key={ev.id} className="cal-countdown-card">
                <span className="cal-countdown-pill cal-countdown-pill--holiday">
                  {formatCountdownBadge(activeDate, sDate, eDate)}
                </span>
                <div className="cal-countdown-body">
                  <span className="cal-countdown-title">{ev.title}</span>
                  <span className="cal-countdown-meta cal-tnum">
                    <CalendarOff size={13} aria-hidden />
                    <span>{formatEventWindow(ev)}</span>
                    <span className="badge badge-shifted">Attendance Excluded</span>
                  </span>
                </div>
              </div>
            );
          })}
        </section>
      ) : null}

      {eventsError ? (
        <div
          role="alert"
          className="cal-glass-card"
          style={{
            borderColor: 'var(--danger)',
            background: 'var(--cancelled-soft)',
            color: 'var(--cancelled-ink)',
          }}
        >
          {eventsError}
        </div>
      ) : null}

      {/* VIEW 1: TODAY (Shovel Cushion Timeline + Today's Events & Classes) */}
      {view === 'today' ? (
        <>
          <div className="cal-date-nav">
            <div className="cal-date-nav__group">
              <button
                type="button"
                className="cal-pill-btn cal-pill-btn--icon"
                onClick={() => setSelectedDate((d) => addDays(d, -1))}
                aria-label="Previous day"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="cal-date-nav__label">
                {formatHumanDate(selectedDate, {
                  weekday: 'long',
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })}
              </span>
              <button
                type="button"
                className="cal-pill-btn cal-pill-btn--icon"
                onClick={() => setSelectedDate((d) => addDays(d, 1))}
                aria-label="Next day"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            {selectedDate !== activeDate ? (
              <button
                type="button"
                className="cal-pill-btn"
                onClick={() => setSelectedDate(activeDate)}
              >
                Jump to Active Day
              </button>
            ) : null}
          </div>

          <FreeTimeCushionStrip
            date={selectedDate}
            sectionId={effectiveSectionId}
            cushion={cushion}
            loading={cushionLoading}
            error={cushionError}
            isToday={selectedDate === activeDate}
            onFillCushion={openFillCushion}
          />

          <div className="cal-today-grid">
            <section className="cal-glass-panel" aria-label="Events and Personal Routine">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <p className="eyebrow">Day Overlay</p>
                  <h3 style={{ fontSize: '1.08rem', fontWeight: 700, marginTop: '0.15rem' }}>
                    Personal Routine & Campus Events
                  </h3>
                </div>
                <button
                  type="button"
                  className="cal-pill-btn"
                  onClick={() => openCreateModal()}
                >
                  <Plus size={14} aria-hidden />
                  Add Block
                </button>
              </div>

              {eventsLoading && selectedDayEvents.length === 0 ? (
                <p className="mono" style={{ fontSize: '0.84rem', color: 'var(--ink-muted)', marginTop: '0.85rem' }}>
                  Loading calendar events…
                </p>
              ) : selectedDayEvents.length === 0 ? (
                <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)', marginTop: '0.85rem' }}>
                  No personal routine blocks or campus events on this date. Tap any open cushion
                  above to schedule one.
                </p>
              ) : (
                <div className="cal-agenda-list">
                  {selectedDayEvents.map((ev) => (
                    <EventCard
                      key={ev.id}
                      event={ev}
                      canModify={canModifyEvent(ev, user)}
                      deleting={deletingId === ev.id}
                      onEdit={() => openEditModal(ev)}
                      onDelete={() => void handleQuickDelete(ev)}
                    />
                  ))}
                </div>
              )}
            </section>

            <section className="cal-glass-panel" aria-label="Effective Class Schedule">
              <p className="eyebrow">Section Schedule</p>
              <h3 style={{ fontSize: '1.08rem', fontWeight: 700, marginTop: '0.15rem' }}>
                Classes on {formatHumanDate(selectedDate, { month: 'short', day: 'numeric' })}
              </h3>

              {!cushion || cushion.effective_slots.length === 0 ? (
                <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)', marginTop: '0.85rem' }}>
                  No scheduled classes on this day.
                </p>
              ) : (
                <div className="cal-agenda-list">
                  {cushion.effective_slots.map((slot, idx) => (
                    <div
                      key={`${slot.slot_id ?? slot.override_id ?? slot.subject_id}-${idx}`}
                      className="cal-event-item"
                      data-kind={slot.is_holiday_paused ? 'holiday' : 'class'}
                    >
                      <div className="cal-event-top">
                        <span className="cal-event-title">
                          <span className="mono" style={{ fontSize: '0.76rem', marginRight: '0.45rem', color: 'var(--ink-muted)' }}>
                            {slot.subject_code}
                          </span>
                          {slot.subject_name}
                        </span>
                        <div className="cal-event-badges">
                          {slot.is_holiday_paused ? (
                            <span className="badge badge-shifted">Holiday Paused</span>
                          ) : slot.is_cancelled_live ? (
                            <span className="badge badge-cancelled">Cancelled</span>
                          ) : slot.override_type ? (
                            <span className="badge badge-shifted">
                              {slot.override_type.replace(/_/g, ' ')}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="cal-event-foot">
                        <span className="cal-event-time">
                          {slot.start_time} – {slot.end_time} · Room {slot.room}
                          {slot.lab_batch !== 'ALL' ? ` · ${slot.lab_batch}` : ''}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}

      {/* VIEW 2: WEEKLY (Mon–Sun Airy Agenda Cards) */}
      {view === 'weekly' ? (
        <>
          <div className="cal-date-nav">
            <div className="cal-date-nav__group">
              <button
                type="button"
                className="cal-pill-btn cal-pill-btn--icon"
                onClick={() => setSelectedDate((d) => addDays(d, -7))}
                aria-label="Previous week"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="cal-date-nav__label cal-tnum">
                {formatHumanDate(weekDays[0]!.date, { month: 'short', day: 'numeric' })} –{' '}
                {formatHumanDate(weekDays[6]!.date, {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })}
              </span>
              <button
                type="button"
                className="cal-pill-btn cal-pill-btn--icon"
                onClick={() => setSelectedDate((d) => addDays(d, 7))}
                aria-label="Next week"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            <button
              type="button"
              className="cal-pill-btn"
              onClick={() => setSelectedDate(activeDate)}
            >
              This Week
            </button>
          </div>

          <div className="cal-week-grid">
            {weekDays.map((day) => {
              const isSelected = day.date === selectedDate;
              const isToday = day.date === activeDate;
              return (
                <article
                  key={day.date}
                  className="cal-day-col"
                  data-selected={isSelected}
                  aria-label={`${day.shortDow} ${day.date}`}
                >
                  <div className="cal-day-col__head">
                    <button
                      type="button"
                      className="cal-day-col__title-btn"
                      onClick={() => {
                        setSelectedDate(day.date);
                        setView('today');
                      }}
                      title="Open day cushion & details"
                    >
                      <span className="cal-day-col__dow">
                        {day.shortDow}
                        {isToday ? ' · Today' : ''}
                      </span>
                      <span className="cal-day-col__date">
                        {formatHumanDate(day.date, { month: 'short', day: 'numeric' })}
                      </span>
                    </button>

                    <button
                      type="button"
                      className="cal-pill-btn cal-pill-btn--icon"
                      onClick={() =>
                        openCreateModal({
                          date: day.date,
                          startTime: '12:30',
                          endTime: '14:00',
                          scope: 'personal',
                          eventType: 'routine_block',
                        })
                      }
                      aria-label={`Add event on ${day.date}`}
                    >
                      <Plus size={14} />
                    </button>
                  </div>

                  {day.isHoliday ? (
                    <span className="badge badge-shifted" style={{ width: 'fit-content' }}>
                      Holiday
                    </span>
                  ) : null}

                  {day.dayEvents.length === 0 ? (
                    <p style={{ fontSize: '0.78rem', color: 'var(--ink-faint)' }}>
                      Open day
                    </p>
                  ) : (
                    day.dayEvents.map((ev) => {
                      const modifiable = canModifyEvent(ev, user);
                      return (
                        <div
                          key={ev.id}
                          className="cal-week-chip"
                          data-kind={ev.event_type}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.3rem' }}>
                            <span className="cal-event-time" style={{ fontSize: '0.7rem' }}>
                              {formatEventWindow(ev)}
                            </span>
                            {ev.scope === 'personal' ? (
                              <Lock size={11} aria-label="Private" style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
                            ) : null}
                          </div>
                          <span className="cal-week-chip__title">{ev.title}</span>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem', flexWrap: 'wrap' }}>
                            <span className="badge" style={{ fontSize: '0.62rem' }}>
                              {EVENT_TYPE_BADGE[ev.event_type]}
                            </span>
                            {modifiable ? (
                              <div className="cal-event-actions">
                                <button
                                  type="button"
                                  className="cal-mini-btn"
                                  style={{ minHeight: '1.6rem', padding: '0 0.45rem' }}
                                  onClick={() => openEditModal(ev)}
                                  aria-label={`Edit ${ev.title}`}
                                >
                                  <Edit3 size={11} />
                                </button>
                                <button
                                  type="button"
                                  className="cal-mini-btn cal-mini-btn--danger"
                                  style={{ minHeight: '1.6rem', padding: '0 0.45rem' }}
                                  onClick={() => void handleQuickDelete(ev)}
                                  disabled={deletingId === ev.id}
                                  aria-label={`Delete ${ev.title}`}
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })
                  )}
                </article>
              );
            })}
          </div>
        </>
      ) : null}

      {/* VIEW 3: MONTHLY (Interactive Month Grid + Dot Indicators + Selected Day Agenda) */}
      {view === 'monthly' ? (
        <>
          <div className="cal-date-nav">
            <div className="cal-date-nav__group">
              <button
                type="button"
                className="cal-pill-btn cal-pill-btn--icon"
                onClick={() => setMonthCursor((ym) => shiftMonth(ym, -1))}
                aria-label="Previous month"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="cal-date-nav__label">
                {formatHumanDate(`${monthCursor}-01`, { month: 'long', year: 'numeric' })}
              </span>
              <button
                type="button"
                className="cal-pill-btn cal-pill-btn--icon"
                onClick={() => setMonthCursor((ym) => shiftMonth(ym, 1))}
                aria-label="Next month"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            <button
              type="button"
              className="cal-pill-btn"
              onClick={() => {
                setSelectedDate(activeDate);
                setMonthCursor(activeDate.slice(0, 7));
              }}
            >
              This Month
            </button>
          </div>

          <div className="cal-month-layout">
            <section className="cal-glass-panel" aria-label="Monthly calendar grid">
              <div className="cal-month-weekdays" aria-hidden>
                {WEEKDAY_HEADERS.map((w) => (
                  <span key={w} className="cal-month-weekday">
                    {w}
                  </span>
                ))}
              </div>

              <div className="cal-month-grid" role="grid" aria-label="Days of month">
                {monthCells.map((cell) => {
                  const dots = monthDotsByDate.get(cell.date);
                  const isSelected = cell.date === selectedDate;
                  const isToday = cell.date === activeDate;
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      className="cal-month-cell"
                      data-outside={!cell.inMonth}
                      data-today={isToday}
                      data-selected={isSelected}
                      aria-pressed={isSelected}
                      aria-label={`${cell.date}${dots?.count ? `, ${dots.count} event(s)` : ''}`}
                      onClick={() => {
                        setSelectedDate(cell.date);
                        if (!cell.inMonth) setMonthCursor(cell.date.slice(0, 7));
                      }}
                    >
                      <span className="cal-month-cell__num">{cell.dayNum}</span>
                      <span className="cal-month-dots" aria-hidden>
                        {dots?.holiday ? <span className="cal-dot cal-dot--holiday" /> : null}
                        {dots?.exam ? <span className="cal-dot cal-dot--exam" /> : null}
                        {dots?.personal ? <span className="cal-dot cal-dot--personal" /> : null}
                        {dots?.other ? <span className="cal-dot cal-dot--other" /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="cal-legend" style={{ marginTop: '1rem', marginBottom: 0 }}>
                <span className="cal-legend-item">
                  <span className="cal-dot cal-dot--holiday" aria-hidden />
                  Holiday
                </span>
                <span className="cal-legend-item">
                  <span className="cal-dot cal-dot--exam" aria-hidden />
                  Exam
                </span>
                <span className="cal-legend-item">
                  <span className="cal-dot cal-dot--personal" aria-hidden />
                  Personal Routine
                </span>
                <span className="cal-legend-item">
                  <span className="cal-dot cal-dot--other" aria-hidden />
                  Fest / Deadline
                </span>
              </div>
            </section>

            <section className="cal-glass-panel" aria-label="Selected day agenda">
              <div style={{ display: 'grid', gap: '0.35rem' }}>
                <p className="eyebrow">Selected Day</p>
                <h3 style={{ fontSize: '1.1rem', fontWeight: 700 }}>
                  {formatHumanDate(selectedDate, {
                    weekday: 'long',
                    month: 'short',
                    day: 'numeric',
                  })}
                </h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.25rem' }}>
                  <button
                    type="button"
                    className="cal-pill-btn"
                    onClick={() => setView('today')}
                  >
                    <Clock size={14} aria-hidden />
                    Open Day Cushion
                  </button>
                  <button
                    type="button"
                    className="cal-pill-btn"
                    onClick={() => openCreateModal()}
                  >
                    <Plus size={14} aria-hidden />
                    Add on Day
                  </button>
                </div>
              </div>

              {selectedDayEvents.length === 0 ? (
                <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)', marginTop: '1rem' }}>
                  No events scheduled for this date.
                </p>
              ) : (
                <div className="cal-agenda-list" style={{ marginTop: '1rem' }}>
                  {selectedDayEvents.map((ev) => (
                    <EventCard
                      key={ev.id}
                      event={ev}
                      canModify={canModifyEvent(ev, user)}
                      deleting={deletingId === ev.id}
                      onEdit={() => openEditModal(ev)}
                      onDelete={() => void handleQuickDelete(ev)}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}

      <PersonalBlockModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        user={user}
        section={section}
        defaultDate={selectedDate}
        editingEvent={editingEvent}
        prefill={prefill}
        onMutated={handleMutated}
      />
    </div>
  );
}

interface EventCardProps {
  event: CalendarEventDTO;
  canModify: boolean;
  deleting: boolean;
  onEdit: () => void;
  onDelete: () => void;
}

function EventCard({ event, canModify, deleting, onEdit, onDelete }: EventCardProps) {
  const ScopeIcon =
    event.scope === 'personal' ? Lock : event.scope === 'section' ? Users : Building2;

  return (
    <article className="cal-event-item" data-kind={event.event_type}>
      <div className="cal-event-top">
        <span className="cal-event-title">{event.title}</span>
        <div className="cal-event-badges">
          <span className="badge">
            <ScopeIcon size={11} aria-hidden />
            {SCOPE_BADGE[event.scope]}
          </span>
          <span
            className={`badge ${
              event.event_type === 'holiday'
                ? 'badge-shifted'
                : event.event_type === 'exam'
                  ? 'badge-cancelled'
                  : ''
            }`}
          >
            {EVENT_TYPE_BADGE[event.event_type]}
          </span>
          {event.excludes_attendance ? (
            <span className="badge badge-shifted">Attendance Excluded</span>
          ) : null}
        </div>
      </div>

      <div className="cal-event-foot">
        <span className="cal-event-time">
          <CalendarIcon
            size={12}
            aria-hidden
            style={{ display: 'inline', verticalAlign: '-1.5px', marginRight: '0.35rem' }}
          />
          {formatEventWindow(event)}
        </span>

        {canModify ? (
          <div className="cal-event-actions">
            <button
              type="button"
              className="cal-mini-btn"
              onClick={onEdit}
              disabled={deleting}
              aria-label={`Edit ${event.title}`}
            >
              <Edit3 size={12} aria-hidden />
              Edit
            </button>
            <button
              type="button"
              className="cal-mini-btn cal-mini-btn--danger"
              onClick={onDelete}
              disabled={deleting}
              aria-label={`Delete ${event.title}`}
            >
              <Trash2 size={12} aria-hidden />
              {deleting ? 'Removing…' : 'Delete'}
            </button>
          </div>
        ) : null}
      </div>
    </article>
  );
}
