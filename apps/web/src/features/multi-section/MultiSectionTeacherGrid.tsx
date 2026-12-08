import {
  AlertTriangle,
  ArrowLeftRight,
  Calendar,
  CheckCircle2,
  Clock,
  Filter,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  UserCheck,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, type ConflictCheckResult } from '../../lib/api';
import {
  WEEK_DAYS,
  dayOfWeekOf,
  errorMessage,
  formatClock12,
  minutesOf,
  type SectionDTO,
  type SubjectDTO,
  type TimetableSlotDTO,
  type UndoableAction,
  type UserDTO,
} from '../../lib/types';
import { M3_SPRINGS, m3Transition, useEffectiveReducedMotion } from '../motion-3d';
import './multi-section.css';

export interface MultiSectionTeacherGridProps {
  user: UserDTO;
  sections: SectionDTO[];
  activeDate?: string;
  refreshNonce?: number;
  onActionRecorded: (action: UndoableAction) => void;
  onMutated?: () => void;
  onRequestSwap?: (slot: TimetableSlotDTO) => void;
}

type DayFilter = 'all' | number;

export function MultiSectionTeacherGrid({
  user,
  sections,
  activeDate,
  refreshNonce = 0,
  onActionRecorded,
  onMutated,
  onRequestSwap,
}: MultiSectionTeacherGridProps) {
  const reduced = useEffectiveReducedMotion();
  const snapTransition = m3Transition(reduced, M3_SPRINGS.snap);

  const [slots, setSlots] = useState<TimetableSlotDTO[]>([]);
  const [subjects, setSubjects] = useState<SubjectDTO[]>([]);
  const [teachers, setTeachers] = useState<UserDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [dayFilter, setDayFilter] = useState<DayFilter>('all');
  const [sectionFilter, setSectionFilter] = useState<string>('all');
  const [myClassesOnly, setMyClassesOnly] = useState<boolean>(false);

  // Quick Add Slot drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [formSectionId, setFormSectionId] = useState<string>('');
  const [formSubjectId, setFormSubjectId] = useState<string>('');
  const [formTeacherId, setFormTeacherId] = useState<string>('');
  const [formDow, setFormDow] = useState<number>(1);
  const [formStart, setFormStart] = useState<string>('09:00');
  const [formEnd, setFormEnd] = useState<string>('10:00');
  const [formRoom, setFormRoom] = useState<string>('C-304');
  const [formBatch, setFormBatch] = useState<string>('ALL');

  const [conflictState, setConflictState] = useState<{
    status: 'idle' | 'checking' | 'clear' | 'clash' | 'invalid';
    result: ConflictCheckResult | null;
    error: string | null;
  }>({ status: 'idle', result: null, error: null });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [slotRes, subRes, teacherRes] = await Promise.all([
        api.listSlots(),
        api.listSubjects(),
        api.listUsers({ role: 'teacher' }),
      ]);
      setSlots(slotRes.slots);
      setSubjects(subRes.subjects);
      setTeachers(teacherRes.users);
    } catch (err) {
      setLoadError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshNonce]);

  const sectionById = useMemo(
    () => new Map(sections.map((s) => [s.id, s])),
    [sections],
  );
  const subjectById = useMemo(
    () => new Map(subjects.map((s) => [s.id, s])),
    [subjects],
  );
  const teacherById = useMemo(
    () => new Map(teachers.map((t) => [t.id, t])),
    [teachers],
  );

  const todayDow = useMemo(
    () => (activeDate ? dayOfWeekOf(activeDate) : null),
    [activeDate],
  );

  const filteredSlots = useMemo(() => {
    return slots
      .filter((sl) => {
        if (dayFilter !== 'all' && sl.day_of_week !== dayFilter) return false;
        if (sectionFilter !== 'all' && sl.section_id !== sectionFilter) return false;
        if (myClassesOnly && sl.teacher_id !== user.id) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.day_of_week !== b.day_of_week) return a.day_of_week - b.day_of_week;
        const tDiff = minutesOf(a.start_time) - minutesOf(b.start_time);
        if (tDiff !== 0) return tDiff;
        const secA = sectionById.get(a.section_id)?.code ?? '';
        const secB = sectionById.get(b.section_id)?.code ?? '';
        return secA.localeCompare(secB);
      });
  }, [slots, dayFilter, sectionFilter, myClassesOnly, user.id, sectionById]);

  const groupedByDay = useMemo(() => {
    const daysToShow =
      dayFilter === 'all'
        ? WEEK_DAYS
        : WEEK_DAYS.filter((d) => d.dow === dayFilter);
    return daysToShow
      .map((day) => ({
        ...day,
        items: filteredSlots.filter((sl) => sl.day_of_week === day.dow),
      }))
      .filter((group) => dayFilter !== 'all' || group.items.length > 0);
  }, [dayFilter, filteredSlots]);

  // Quick Add Slot helpers
  const openDrawer = useCallback(() => {
    const initialSecId =
      sectionFilter !== 'all'
        ? sectionFilter
        : sections[0]?.id ?? '';
    const secSubjects = subjects.filter((s) => s.section_id === initialSecId);
    const firstSub = secSubjects[0];
    setFormSectionId(initialSecId);
    setFormSubjectId(firstSub?.id ?? '');
    setFormTeacherId(
      firstSub?.teacher_id ?? (user.role === 'teacher' ? user.id : teachers[0]?.id ?? ''),
    );
    setFormDow(dayFilter !== 'all' ? dayFilter : todayDow && todayDow >= 1 && todayDow <= 6 ? todayDow : 1);
    setFormStart('09:00');
    setFormEnd('10:00');
    setFormRoom('C-304');
    setFormBatch('ALL');
    setSaveError(null);
    setDrawerOpen(true);
  }, [sectionFilter, sections, subjects, teachers, user.id, user.role, dayFilter, todayDow]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const formSection = sectionById.get(formSectionId) ?? null;
  const formSubjects = useMemo(
    () => subjects.filter((s) => s.section_id === formSectionId),
    [subjects, formSectionId],
  );
  const formBatches = useMemo(
    () => ['ALL', ...(formSection?.batches ?? ['B1', 'B2'])],
    [formSection],
  );

  // Sync subject/batch when section changes inside drawer
  const handleFormSectionChange = (nextSecId: string) => {
    setFormSectionId(nextSecId);
    const secSubs = subjects.filter((s) => s.section_id === nextSecId);
    const firstSub = secSubs[0];
    setFormSubjectId(firstSub?.id ?? '');
    setFormTeacherId(
      firstSub?.teacher_id ?? (user.role === 'teacher' ? user.id : ''),
    );
    setFormBatch('ALL');
  };

  const handleFormSubjectChange = (nextSubId: string) => {
    setFormSubjectId(nextSubId);
    const sub = subjectById.get(nextSubId);
    if (sub?.teacher_id) {
      setFormTeacherId(sub.teacher_id);
    }
  };

  // Live conflict pre-check (debounced)
  useEffect(() => {
    if (!drawerOpen) return;
    if (!formSectionId || !formRoom.trim()) {
      setConflictState({
        status: 'invalid',
        result: null,
        error: 'Select a section and enter a room to run live conflict check.',
      });
      return;
    }
    if (minutesOf(formStart) >= minutesOf(formEnd)) {
      setConflictState({
        status: 'invalid',
        result: null,
        error: 'Start time must be earlier than end time.',
      });
      return;
    }

    let cancelled = false;
    setConflictState((prev) => ({ ...prev, status: 'checking', error: null }));

    const timer = window.setTimeout(async () => {
      try {
        const res = await api.checkConflicts({
          section_id: formSectionId,
          teacher_id: formTeacherId || null,
          day_of_week: formDow,
          start_time: formStart,
          end_time: formEnd,
          room: formRoom.trim(),
          lab_batch: formBatch,
        });
        if (cancelled) return;
        setConflictState({
          status: res.has_conflicts ? 'clash' : 'clear',
          result: res,
          error: null,
        });
      } catch (err) {
        if (cancelled) return;
        setConflictState({
          status: 'invalid',
          result: null,
          error: errorMessage(err),
        });
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    drawerOpen,
    formSectionId,
    formTeacherId,
    formDow,
    formStart,
    formEnd,
    formRoom,
    formBatch,
  ]);

  async function handleCreateSlot(e: FormEvent) {
    e.preventDefault();
    if (!formSectionId || !formSubjectId) {
      setSaveError('Please select a section and subject.');
      return;
    }
    if (minutesOf(formStart) >= minutesOf(formEnd)) {
      setSaveError('Start time must be earlier than end time.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const check = await api.checkConflicts({
        section_id: formSectionId,
        teacher_id: formTeacherId || null,
        day_of_week: formDow,
        start_time: formStart,
        end_time: formEnd,
        room: formRoom.trim(),
        lab_batch: formBatch,
      });
      if (check.has_conflicts) {
        setConflictState({ status: 'clash', result: check, error: null });
        const first = check.conflicts[0];
        setSaveError(first?.message ?? 'Schedule conflict detected. Adjust time, room, or teacher.');
        setSaving(false);
        return;
      }

      const res = await api.createSlot({
        section_id: formSectionId,
        subject_id: formSubjectId,
        teacher_id: formTeacherId || null,
        day_of_week: formDow,
        start_time: formStart,
        end_time: formEnd,
        room: formRoom.trim(),
        lab_batch: formBatch,
        source: 'manual',
      });
      const secCode = sectionById.get(formSectionId)?.code ?? 'section';
      const subCode = subjectById.get(formSubjectId)?.code ?? 'slot';
      onActionRecorded({
        actionId: res.action_id,
        label: `Added ${subCode} to ${secCode}`,
      });
      setDrawerOpen(false);
      await loadAll();
      onMutated?.();
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const canQuickAdd = user.role === 'teacher' || user.role === 'admin';
  const myClassCount = useMemo(
    () => slots.filter((s) => s.teacher_id === user.id).length,
    [slots, user.id],
  );

  return (
    <section className="ms-panel glass-panel" aria-label="Multi-section schedule command grid">
      <div className="ms-panel-head">
        <div>
          <h2 className="ms-panel-title">Unified Multi-Section Schedule Grid</h2>
          <p className="ms-panel-sub">
            View live timetables across all campus sections ({sections.map((s) => s.code).join(', ') || 'none'}) with instant conflict pre-check.
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void loadAll()}
            disabled={loading}
            aria-label="Refresh multi-section schedule"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} aria-hidden />
            Refresh
          </button>
          {canQuickAdd && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={openDrawer}
              disabled={sections.length === 0}
            >
              <Plus size={15} aria-hidden />
              Quick Add Slot
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="ms-filter-bar ms-sub-well">
        <div className="ms-filter-row">
          <div className="ms-pill-strip" role="group" aria-label="Filter by day of week">
            <button
              type="button"
              className="ms-pill-btn"
              aria-pressed={dayFilter === 'all'}
              onClick={() => setDayFilter('all')}
            >
              {dayFilter === 'all' && (
                <motion.span
                  layoutId="ms-grid-day-pill"
                  className="ms-pill-active-bg"
                  transition={snapTransition}
                />
              )}
              <span>All Week</span>
            </button>
            {WEEK_DAYS.map((day) => {
              const active = dayFilter === day.dow;
              return (
                <button
                  key={day.dow}
                  type="button"
                  className="ms-pill-btn"
                  aria-pressed={active}
                  onClick={() => setDayFilter(day.dow)}
                >
                  {active && (
                    <motion.span
                      layoutId="ms-grid-day-pill"
                      className="ms-pill-active-bg"
                      transition={snapTransition}
                    />
                  )}
                  <span>{day.short}</span>
                  {todayDow === day.dow && <span className="badge badge-live">Today</span>}
                </button>
              );
            })}
          </div>

          {user.role === 'teacher' && (
            <button
              type="button"
              className="ms-toggle-chip"
              aria-pressed={myClassesOnly}
              onClick={() => setMyClassesOnly((v) => !v)}
            >
              <UserCheck size={14} aria-hidden />
              <span>My Classes Only</span>
              <span className="mono ms-tnum">({myClassCount})</span>
            </button>
          )}
        </div>

        <div className="ms-filter-row">
          <div className="ms-pill-strip" role="group" aria-label="Filter by campus section">
            <span className="eyebrow" style={{ marginRight: '0.35rem', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
              <Filter size={12} aria-hidden />
              Sections
            </span>
            <button
              type="button"
              className="ms-pill-btn"
              aria-pressed={sectionFilter === 'all'}
              onClick={() => setSectionFilter('all')}
            >
              {sectionFilter === 'all' && (
                <motion.span
                  layoutId="ms-grid-section-pill"
                  className="ms-pill-active-bg"
                  transition={snapTransition}
                />
              )}
              <span>All Sections</span>
            </button>
            {sections.map((sec) => {
              const active = sectionFilter === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  className="ms-pill-btn"
                  aria-pressed={active}
                  onClick={() => setSectionFilter(sec.id)}
                >
                  {active && (
                    <motion.span
                      layoutId="ms-grid-section-pill"
                      className="ms-pill-active-bg"
                      transition={snapTransition}
                    />
                  )}
                  <span>{sec.code}</span>
                </button>
              );
            })}
          </div>

          <span className="eyebrow ms-tnum">
            {filteredSlots.length} {filteredSlots.length === 1 ? 'slot' : 'slots'} shown
          </span>
        </div>
      </div>

      {loadError && (
        <div className="ms-alert ms-alert-error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="btn btn-sm" onClick={() => void loadAll()}>
            Retry
          </button>
        </div>
      )}

      {loading && slots.length === 0 ? (
        <div className="ms-empty">
          <Loader2 size={20} className="animate-spin" aria-hidden />
          <span>Loading cross-section campus slots…</span>
        </div>
      ) : groupedByDay.length === 0 ? (
        <div className="ms-empty">
          <Calendar size={22} aria-hidden />
          <span>No timetable slots match the selected day, section, or teacher filter.</span>
        </div>
      ) : (
        <div className="ms-day-stack">
          {groupedByDay.map((group) => (
            <div key={group.dow} className="ms-day-group">
              <div className="ms-day-header">
                <div className="ms-day-title-wrap">
                  <span className="ms-day-pill">
                    <span>{group.long}</span>
                    {todayDow === group.dow && <span className="badge badge-live">Today</span>}
                  </span>
                </div>
                <span className="eyebrow ms-tnum">
                  {group.items.length} {group.items.length === 1 ? 'class' : 'classes'}
                </span>
              </div>

              {group.items.length === 0 ? (
                <div className="ms-empty">
                  <span>No classes scheduled on {group.long} for this filter.</span>
                </div>
              ) : (
                <div className="ms-slot-grid">
                  {group.items.map((slot) => {
                    const sec = sectionById.get(slot.section_id);
                    const sub = subjectById.get(slot.subject_id);
                    const teacher = slot.teacher_id ? teacherById.get(slot.teacher_id) : undefined;
                    const isMine = slot.teacher_id === user.id;
                    const canSwap =
                      Boolean(onRequestSwap) &&
                      Boolean(slot.teacher_id) &&
                      (user.role === 'admin' || isMine);

                    return (
                      <article
                        key={slot.id}
                        className="ms-slot-card"
                        data-accent={sub?.accent_color_token ?? 'slate'}
                      >
                        <div className="ms-slot-top">
                          <div className="ms-slot-badges">
                            <span className="ms-section-badge">{sec?.code ?? slot.section_id}</span>
                            {slot.lab_batch !== 'ALL' && (
                              <span className="badge">{slot.lab_batch}</span>
                            )}
                            {isMine && <span className="badge badge-verified">Yours</span>}
                          </div>
                          <span className="ms-slot-time ms-tnum">
                            {formatClock12(slot.start_time)} – {formatClock12(slot.end_time)}
                          </span>
                        </div>

                        <div className="ms-slot-subject">
                          <span className="ms-slot-code">{sub?.code ?? 'SUB'}</span>
                          <h3 className="ms-slot-name">{sub?.name ?? 'Scheduled Class'}</h3>
                        </div>

                        <div className="ms-slot-meta">
                          <span className="ms-slot-meta-item">
                            <MapPin size={13} aria-hidden />
                            <span>{slot.room}</span>
                          </span>
                          <span className="ms-slot-meta-item">
                            <Clock size={13} aria-hidden />
                            <span>{teacher?.name ?? 'Unassigned'}</span>
                          </span>
                        </div>

                        {canSwap && (
                          <div className="ms-slot-actions">
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => onRequestSwap?.(slot)}
                            >
                              <ArrowLeftRight size={13} aria-hidden />
                              Request Swap
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Quick Add Slot Drawer with Live Conflict Pre-Check */}
      <AnimatePresence>
        {drawerOpen && (
          <>
            <motion.div
              className="scrim"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={m3Transition(reduced, M3_SPRINGS.effects)}
              onClick={() => setDrawerOpen(false)}
              aria-hidden
            />
            <motion.aside
              className="sheet"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ms-quick-add-title"
              initial={{ x: reduced ? 0 : '100%' }}
              animate={{ x: 0 }}
              exit={{ x: reduced ? 0 : '100%' }}
              transition={m3Transition(reduced, M3_SPRINGS.spatial)}
            >
              <div className="ms-sheet-head">
                <div>
                  <span className="eyebrow">Multi-Section Builder</span>
                  <h3 id="ms-quick-add-title" className="ms-panel-title">
                    Quick Add Slot + Conflict Check
                  </h3>
                </div>
                <button
                  type="button"
                  className="btn btn-icon btn-quiet"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close Quick Add Slot drawer"
                >
                  <X size={18} aria-hidden />
                </button>
              </div>

              <form className="ms-sheet-body" onSubmit={(e) => void handleCreateSlot(e)}>
                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-add-section">
                    Section
                  </label>
                  <select
                    id="ms-add-section"
                    className="field"
                    value={formSectionId}
                    onChange={(e) => handleFormSectionChange(e.target.value)}
                    required
                  >
                    {sections.map((sec) => (
                      <option key={sec.id} value={sec.id}>
                        {sec.code} — {sec.department} ({sec.semester_or_grade})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-add-subject">
                    Subject
                  </label>
                  <select
                    id="ms-add-subject"
                    className="field"
                    value={formSubjectId}
                    onChange={(e) => handleFormSubjectChange(e.target.value)}
                    required
                  >
                    {formSubjects.length === 0 ? (
                      <option value="">No subjects in this section yet</option>
                    ) : (
                      formSubjects.map((sub) => (
                        <option key={sub.id} value={sub.id}>
                          {sub.code} — {sub.name} ({sub.session_type})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-add-teacher">
                    Faculty / Teacher
                  </label>
                  <select
                    id="ms-add-teacher"
                    className="field"
                    value={formTeacherId}
                    onChange={(e) => setFormTeacherId(e.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ms-form-grid-2">
                  <div className="ms-field-group">
                    <label className="label" htmlFor="ms-add-day">
                      Weekday
                    </label>
                    <select
                      id="ms-add-day"
                      className="field"
                      value={formDow}
                      onChange={(e) => setFormDow(Number(e.target.value))}
                    >
                      {WEEK_DAYS.map((d) => (
                        <option key={d.dow} value={d.dow}>
                          {d.long}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="ms-field-group">
                    <label className="label" htmlFor="ms-add-batch">
                      Lab Batch
                    </label>
                    <select
                      id="ms-add-batch"
                      className="field"
                      value={formBatch}
                      onChange={(e) => setFormBatch(e.target.value)}
                    >
                      {formBatches.map((b) => (
                        <option key={b} value={b}>
                          {b === 'ALL' ? 'ALL (Whole Section)' : b}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="ms-form-grid-3">
                  <div className="ms-field-group">
                    <label className="label" htmlFor="ms-add-start">
                      Start Time
                    </label>
                    <input
                      id="ms-add-start"
                      type="time"
                      className="field ms-tnum"
                      value={formStart}
                      onChange={(e) => setFormStart(e.target.value)}
                      required
                    />
                  </div>
                  <div className="ms-field-group">
                    <label className="label" htmlFor="ms-add-end">
                      End Time
                    </label>
                    <input
                      id="ms-add-end"
                      type="time"
                      className="field ms-tnum"
                      value={formEnd}
                      onChange={(e) => setFormEnd(e.target.value)}
                      required
                    />
                  </div>
                  <div className="ms-field-group">
                    <label className="label" htmlFor="ms-add-room">
                      Room
                    </label>
                    <input
                      id="ms-add-room"
                      type="text"
                      className="field"
                      value={formRoom}
                      onChange={(e) => setFormRoom(e.target.value)}
                      placeholder="e.g. C-304"
                      required
                    />
                  </div>
                </div>

                {/* Live Conflict Pre-Check Status */}
                <div
                  className={`ms-conflict-box ${
                    conflictState.status === 'clear'
                      ? 'is-clear'
                      : conflictState.status === 'clash' || conflictState.status === 'invalid'
                        ? 'is-clash'
                        : 'is-idle'
                  }`}
                  role="status"
                  aria-live="polite"
                >
                  {conflictState.status === 'checking' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 600 }}>
                      <Loader2 size={15} className="animate-spin" aria-hidden />
                      <span>Checking teacher, room & section conflicts…</span>
                    </div>
                  )}
                  {conflictState.status === 'clear' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 650 }}>
                      <CheckCircle2 size={16} aria-hidden />
                      <span>Clear — No teacher, room, or section batch clashes.</span>
                    </div>
                  )}
                  {conflictState.status === 'invalid' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 600 }}>
                      <AlertTriangle size={16} aria-hidden />
                      <span>{conflictState.error}</span>
                    </div>
                  )}
                  {conflictState.status === 'clash' && conflictState.result && (
                    <div style={{ display: 'grid', gap: '0.35rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700 }}>
                        <AlertTriangle size={16} aria-hidden />
                        <span>
                          {conflictState.result.conflicts.length}{' '}
                          {conflictState.result.conflicts.length === 1 ? 'Conflict' : 'Conflicts'} Detected
                        </span>
                      </div>
                      {conflictState.result.conflicts.map((c, idx) => {
                        const clashSec = sectionById.get(c.section_id)?.code ?? c.section_id;
                        const clashTeacher = c.teacher_id ? teacherById.get(c.teacher_id)?.name : null;
                        return (
                          <div key={`${c.conflicting_slot_id}-${idx}`} style={{ fontSize: '0.8rem' }}>
                            <strong>{c.type.replace(/_/g, ' ').toUpperCase()}</strong> ({clashSec}
                            {clashTeacher ? ` · ${clashTeacher}` : ''}): {c.message}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {saveError && (
                  <div className="ms-alert ms-alert-error" role="alert">
                    <span>{saveError}</span>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', paddingTop: '0.25rem' }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setDrawerOpen(false)}
                    disabled={saving}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={
                      saving ||
                      !formSubjectId ||
                      conflictState.status === 'checking' ||
                      conflictState.status === 'clash' ||
                      conflictState.status === 'invalid'
                    }
                  >
                    {saving ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Plus size={15} aria-hidden />}
                    {saving ? 'Adding…' : 'Create Slot'}
                  </button>
                </div>
              </form>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </section>
  );
}
