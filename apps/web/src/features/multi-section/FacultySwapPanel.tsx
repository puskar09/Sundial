import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarDays,
  Check,
  History,
  Loader2,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ApiError, api } from '../../lib/api';
import {
  WEEK_DAYS,
  dateForWeekday,
  dayOfWeekOf,
  errorMessage,
  formatClock12,
  minutesOf,
  type FacultySwapRequestDTO,
  type SectionDTO,
  type SubjectDTO,
  type SwapStatus,
  type TimetableSlotDTO,
  type UndoableAction,
  type UserDTO,
} from '../../lib/types';
import './multi-section.css';

export interface FacultySwapPanelProps {
  user: UserDTO;
  sections: SectionDTO[];
  activeDate: string;
  refreshNonce?: number;
  initialFromSlotId?: string | null;
  onInitialSlotConsumed?: () => void;
  onActionRecorded: (action: UndoableAction) => void;
  onMutated?: () => void;
}

const DOW_SHORT: Record<number, string> = Object.fromEntries(
  WEEK_DAYS.map((d) => [d.dow, d.short]),
);

const STATUS_BADGE_CLASS: Record<SwapStatus, string> = {
  pending: 'badge badge-pending',
  accepted: 'badge badge-live',
  declined: 'badge badge-cancelled',
  cancelled: 'badge',
};

const STATUS_LABEL: Record<SwapStatus, string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  declined: 'Declined',
  cancelled: 'Cancelled',
};

export function FacultySwapPanel({
  user,
  sections,
  activeDate,
  refreshNonce = 0,
  initialFromSlotId = null,
  onInitialSlotConsumed,
  onActionRecorded,
  onMutated,
}: FacultySwapPanelProps) {
  const [swaps, setSwaps] = useState<FacultySwapRequestDTO[]>([]);
  const [slots, setSlots] = useState<TimetableSlotDTO[]>([]);
  const [subjects, setSubjects] = useState<SubjectDTO[]>([]);
  const [teachers, setTeachers] = useState<UserDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [fromSlotId, setFromSlotId] = useState<string>('');
  const [toSlotId, setToSlotId] = useState<string>('');
  const [targetDate, setTargetDate] = useState<string>(activeDate);
  const [note, setNote] = useState<string>('');

  const [submitting, setSubmitting] = useState(false);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ status: number | null; message: string } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [swapRes, slotRes, subRes, teacherRes] = await Promise.all([
        api.listSwaps(),
        api.listSlots(),
        api.listSubjects(),
        api.listUsers({ role: 'teacher' }),
      ]);
      setSwaps(swapRes.swaps);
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
  const slotById = useMemo(
    () => new Map(slots.map((s) => [s.id, s])),
    [slots],
  );

  const formatSlotSummary = useCallback(
    (slot: TimetableSlotDTO): string => {
      const sec = sectionById.get(slot.section_id)?.code ?? slot.section_id;
      const sub = subjectById.get(slot.subject_id)?.code ?? 'CLS';
      const day = DOW_SHORT[slot.day_of_week] ?? `Day ${slot.day_of_week}`;
      const teacher = slot.teacher_id ? teacherById.get(slot.teacher_id)?.name ?? 'Faculty' : 'Unassigned';
      return `${sec} · ${sub} · ${day} ${slot.start_time}–${slot.end_time} · ${slot.room} (${teacher})`;
    },
    [sectionById, subjectById, teacherById],
  );

  const eligibleFromSlots = useMemo(() => {
    return slots
      .filter((s) => {
        if (!s.teacher_id) return false;
        return user.role === 'admin' ? true : s.teacher_id === user.id;
      })
      .sort((a, b) =>
        a.day_of_week !== b.day_of_week
          ? a.day_of_week - b.day_of_week
          : minutesOf(a.start_time) - minutesOf(b.start_time),
      );
  }, [slots, user.id, user.role]);

  // Apply initialFromSlotId jumped from MultiSectionTeacherGrid
  useEffect(() => {
    if (!initialFromSlotId || eligibleFromSlots.length === 0) return;
    const match = eligibleFromSlots.find((s) => s.id === initialFromSlotId);
    if (match) {
      setFromSlotId(match.id);
      setTargetDate(dateForWeekday(activeDate, match.day_of_week));
      onInitialSlotConsumed?.();
    }
  }, [initialFromSlotId, eligibleFromSlots, activeDate, onInitialSlotConsumed]);

  // Ensure a valid default fromSlotId when slots load
  useEffect(() => {
    if (eligibleFromSlots.length === 0) {
      setFromSlotId('');
      return;
    }
    if (!fromSlotId || !eligibleFromSlots.some((s) => s.id === fromSlotId)) {
      const first = eligibleFromSlots[0];
      if (first) {
        setFromSlotId(first.id);
        setTargetDate(dateForWeekday(activeDate, first.day_of_week));
      }
    }
  }, [eligibleFromSlots, fromSlotId, activeDate]);

  const selectedFromSlot = useMemo(
    () => eligibleFromSlots.find((s) => s.id === fromSlotId) ?? null,
    [eligibleFromSlots, fromSlotId],
  );

  // Automatically filter to_slot_id to SAME day_of_week and DIFFERENT teacher_id
  const eligibleToSlots = useMemo(() => {
    if (!selectedFromSlot) return [];
    return slots
      .filter(
        (s) =>
          s.id !== selectedFromSlot.id &&
          Boolean(s.teacher_id) &&
          s.teacher_id !== selectedFromSlot.teacher_id &&
          s.day_of_week === selectedFromSlot.day_of_week,
      )
      .sort((a, b) => minutesOf(a.start_time) - minutesOf(b.start_time));
  }, [slots, selectedFromSlot]);

  useEffect(() => {
    if (eligibleToSlots.length === 0) {
      setToSlotId('');
      return;
    }
    if (!toSlotId || !eligibleToSlots.some((s) => s.id === toSlotId)) {
      setToSlotId(eligibleToSlots[0]?.id ?? '');
    }
  }, [eligibleToSlots, toSlotId]);

  const handleFromSlotChange = (nextId: string) => {
    setFromSlotId(nextId);
    const nextSlot = eligibleFromSlots.find((s) => s.id === nextId);
    if (nextSlot) {
      setTargetDate(dateForWeekday(activeDate, nextSlot.day_of_week));
    }
    setActionError(null);
  };

  const weekdayMismatch = useMemo(() => {
    if (!selectedFromSlot || !targetDate) return false;
    return dayOfWeekOf(targetDate) !== selectedFromSlot.day_of_week;
  }, [selectedFromSlot, targetDate]);

  async function handleProposeSwap(e: FormEvent) {
    e.preventDefault();
    if (!fromSlotId || !toSlotId || !targetDate) return;
    if (weekdayMismatch && selectedFromSlot) {
      const expected = WEEK_DAYS.find((d) => d.dow === selectedFromSlot.day_of_week)?.long ?? 'matching weekday';
      setActionError({
        status: 400,
        message: `Target date must fall on a ${expected} to match the selected slot's weekday.`,
      });
      return;
    }

    setSubmitting(true);
    setActionError(null);
    try {
      const res = await api.createSwap({
        from_slot_id: fromSlotId,
        to_slot_id: toSlotId,
        target_date: targetDate,
        note: note.trim() ? note.trim() : null,
      });
      setNote('');
      onActionRecorded({
        actionId: res.action_id,
        label: `Proposed swap for ${targetDate}`,
      });
      await loadAll();
      onMutated?.();
    } catch (err) {
      setActionError({
        status: err instanceof ApiError ? err.status : null,
        message: errorMessage(err),
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRespond(swap: FacultySwapRequestDTO, action: 'accept' | 'decline' | 'cancel') {
    setRespondingId(swap.id);
    setActionError(null);
    try {
      const res = await api.respondSwap(swap.id, { action });
      const verb =
        action === 'accept'
          ? 'Accepted faculty swap'
          : action === 'decline'
            ? 'Declined faculty swap'
            : 'Cancelled swap request';
      onActionRecorded({
        actionId: res.action_id,
        label: verb,
      });
      await loadAll();
      onMutated?.();
    } catch (err) {
      setActionError({
        status: err instanceof ApiError ? err.status : null,
        message: errorMessage(err),
      });
    } finally {
      setRespondingId(null);
    }
  }

  const incomingPending = useMemo(
    () =>
      swaps.filter(
        (sw) =>
          sw.status === 'pending' &&
          (sw.target_teacher_id === user.id ||
            (user.role === 'admin' && sw.requester_teacher_id !== user.id)),
      ),
    [swaps, user.id, user.role],
  );

  const outgoingPending = useMemo(
    () =>
      swaps.filter(
        (sw) => sw.status === 'pending' && sw.requester_teacher_id === user.id,
      ),
    [swaps, user.id],
  );

  const swapHistory = useMemo(
    () =>
      swaps
        .filter((sw) => sw.status !== 'pending')
        .sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [swaps],
  );

  const renderSlotBox = (slotId: string, fallbackTeacherId: string, roleLabel: string) => {
    const slot = slotById.get(slotId);
    const sec = slot ? sectionById.get(slot.section_id) : undefined;
    const sub = slot ? subjectById.get(slot.subject_id) : undefined;
    const teacher = teacherById.get(slot?.teacher_id ?? fallbackTeacherId);
    return (
      <div className="ms-swap-side">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
          <span className="eyebrow">{roleLabel}</span>
          {sec && <span className="ms-section-badge">{sec.code}</span>}
        </div>
        <strong style={{ fontSize: '0.92rem', color: 'var(--ink)' }}>
          {sub ? `${sub.code} · ${sub.name}` : slotId}
        </strong>
        <span style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }} className="ms-tnum">
          {slot
            ? `${DOW_SHORT[slot.day_of_week] ?? ''} ${formatClock12(slot.start_time)}–${formatClock12(slot.end_time)} · ${slot.room}`
            : 'Slot details unavailable'}
        </span>
        <span style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
          Faculty: {teacher?.name ?? fallbackTeacherId}
        </span>
      </div>
    );
  };

  return (
    <section className="ms-panel glass-panel" aria-label="Faculty-to-Faculty Direct Slot Swaps">
      <div className="ms-panel-head">
        <div>
          <h2 className="ms-panel-title">Faculty-to-Faculty Direct Slot Swaps</h2>
          <p className="ms-panel-sub">
            Propose same-weekday direct slot swaps across sections. Accepted swaps atomically verify clashes and update live timetables.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void loadAll()}
          disabled={loading}
          aria-label="Refresh swap requests"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} aria-hidden />
          Refresh
        </button>
      </div>

      {actionError && (
        <div className="ms-alert ms-alert-error" role="alert">
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.55rem' }}>
            <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: '0.1rem' }} aria-hidden />
            <div>
              <strong>
                {actionError.status === 409
                  ? '409 Conflict Rollback — Swap Rejected Safely'
                  : 'Swap Request Error'}
              </strong>
              <p style={{ marginTop: '0.15rem' }}>{actionError.message}</p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-icon btn-sm btn-quiet"
            onClick={() => setActionError(null)}
            aria-label="Dismiss swap error"
          >
            <X size={15} aria-hidden />
          </button>
        </div>
      )}

      {loadError && (
        <div className="ms-alert ms-alert-error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="btn btn-sm" onClick={() => void loadAll()}>
            Retry
          </button>
        </div>
      )}

      <div className="ms-swap-columns">
        {/* Propose Direct Swap Form */}
        <div className="ms-sub-well" style={{ display: 'grid', gap: '0.9rem' }}>
          <div>
            <span className="eyebrow">Composer</span>
            <h3 className="ms-panel-title" style={{ marginTop: '0.15rem' }}>
              Propose Direct Swap
            </h3>
          </div>

          {eligibleFromSlots.length === 0 ? (
            <div className="ms-empty">
              <span>No assigned teaching slots found to initiate a swap.</span>
            </div>
          ) : (
            <form className="ms-form" onSubmit={(e) => void handleProposeSwap(e)}>
              <div className="ms-field-group">
                <label className="label" htmlFor="ms-swap-from">
                  {user.role === 'admin' ? 'From Slot' : 'Your Slot'}
                </label>
                <select
                  id="ms-swap-from"
                  className="field"
                  value={fromSlotId}
                  onChange={(e) => handleFromSlotChange(e.target.value)}
                  required
                >
                  {eligibleFromSlots.map((slot) => (
                    <option key={slot.id} value={slot.id}>
                      {formatSlotSummary(slot)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ms-field-group">
                <label className="label" htmlFor="ms-swap-to">
                  Target Faculty Slot (Same Weekday, Different Teacher)
                </label>
                <select
                  id="ms-swap-to"
                  className="field"
                  value={toSlotId}
                  onChange={(e) => setToSlotId(e.target.value)}
                  required
                >
                  {eligibleToSlots.length === 0 ? (
                    <option value="">
                      No other faculty slots on{' '}
                      {selectedFromSlot ? DOW_SHORT[selectedFromSlot.day_of_week] : 'this weekday'}
                    </option>
                  ) : (
                    eligibleToSlots.map((slot) => (
                      <option key={slot.id} value={slot.id}>
                        {formatSlotSummary(slot)}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="ms-field-group">
                <label className="label" htmlFor="ms-swap-date">
                  Target Date (Auto-matched to{' '}
                  {selectedFromSlot
                    ? WEEK_DAYS.find((d) => d.dow === selectedFromSlot.day_of_week)?.long ?? 'weekday'
                    : 'weekday'}
                  )
                </label>
                <input
                  id="ms-swap-date"
                  type="date"
                  className="field ms-tnum"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  required
                />
                {weekdayMismatch && selectedFromSlot && (
                  <span style={{ fontSize: '0.78rem', color: 'var(--cancelled-ink)' }}>
                    Selected date does not fall on{' '}
                    {WEEK_DAYS.find((d) => d.dow === selectedFromSlot.day_of_week)?.long}.{' '}
                    <button
                      type="button"
                      className="btn-quiet"
                      style={{ textDecoration: 'underline', padding: 0, fontSize: 'inherit' }}
                      onClick={() =>
                        setTargetDate(dateForWeekday(activeDate, selectedFromSlot.day_of_week))
                      }
                    >
                      Snap to matching weekday
                    </button>
                  </span>
                )}
              </div>

              <div className="ms-field-group">
                <label className="label" htmlFor="ms-swap-note">
                  Optional Note
                </label>
                <input
                  id="ms-swap-note"
                  type="text"
                  className="field"
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Lab invigilation exchange for Friday afternoon"
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting || !fromSlotId || !toSlotId || weekdayMismatch}
              >
                {submitting ? (
                  <Loader2 size={15} className="animate-spin" aria-hidden />
                ) : (
                  <Send size={15} aria-hidden />
                )}
                {submitting ? 'Sending Proposal…' : 'Propose Direct Swap'}
              </button>
            </form>
          )}
        </div>

        {/* Incoming, Outgoing & History Queues */}
        <div className="ms-swap-list">
          {/* Incoming Pending */}
          <div style={{ display: 'grid', gap: '0.65rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 className="ms-panel-title" style={{ fontSize: '1rem' }}>
                Incoming Pending Swaps
              </h3>
              <span className="badge badge-pending ms-tnum">{incomingPending.length}</span>
            </div>

            {incomingPending.length === 0 ? (
              <div className="ms-empty" style={{ padding: '1rem' }}>
                <span>No incoming swap proposals awaiting response.</span>
              </div>
            ) : (
              incomingPending.map((sw) => {
                const busy = respondingId === sw.id;
                return (
                  <article key={sw.id} className="ms-swap-card">
                    <div className="ms-panel-head" style={{ alignItems: 'center' }}>
                      <span className="badge badge-pending">
                        <CalendarDays size={12} aria-hidden />
                        <span className="ms-tnum">{sw.target_date}</span>
                      </span>
                      <span className={STATUS_BADGE_CLASS[sw.status]}>{STATUS_LABEL[sw.status]}</span>
                    </div>

                    <div className="ms-swap-pair">
                      {renderSlotBox(sw.from_slot_id, sw.requester_teacher_id, 'Offered Slot')}
                      <span className="ms-swap-arrow" aria-hidden>
                        <ArrowLeftRight size={15} />
                      </span>
                      {renderSlotBox(sw.to_slot_id, sw.target_teacher_id, 'Requested Slot')}
                    </div>

                    {sw.note && (
                      <p style={{ fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
                        Note: {sw.note}
                      </p>
                    )}

                    <div className="ms-swap-actions">
                      {user.role === 'admin' && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={busy}
                          onClick={() => void handleRespond(sw, 'cancel')}
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={busy}
                        onClick={() => void handleRespond(sw, 'decline')}
                      >
                        <X size={14} aria-hidden />
                        Decline
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busy}
                        onClick={() => void handleRespond(sw, 'accept')}
                      >
                        {busy ? (
                          <Loader2 size={14} className="animate-spin" aria-hidden />
                        ) : (
                          <Check size={14} aria-hidden />
                        )}
                        Accept Swap
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {/* Outgoing Pending */}
          <div style={{ display: 'grid', gap: '0.65rem', marginTop: '0.4rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 className="ms-panel-title" style={{ fontSize: '1rem' }}>
                Outgoing Pending Swaps
              </h3>
              <span className="badge ms-tnum">{outgoingPending.length}</span>
            </div>

            {outgoingPending.length === 0 ? (
              <div className="ms-empty" style={{ padding: '1rem' }}>
                <span>No outgoing pending swap requests.</span>
              </div>
            ) : (
              outgoingPending.map((sw) => {
                const busy = respondingId === sw.id;
                return (
                  <article key={sw.id} className="ms-swap-card">
                    <div className="ms-panel-head" style={{ alignItems: 'center' }}>
                      <span className="badge">
                        <CalendarDays size={12} aria-hidden />
                        <span className="ms-tnum">{sw.target_date}</span>
                      </span>
                      <span className={STATUS_BADGE_CLASS[sw.status]}>{STATUS_LABEL[sw.status]}</span>
                    </div>

                    <div className="ms-swap-pair">
                      {renderSlotBox(sw.from_slot_id, sw.requester_teacher_id, 'Your Slot')}
                      <span className="ms-swap-arrow" aria-hidden>
                        <ArrowLeftRight size={15} />
                      </span>
                      {renderSlotBox(sw.to_slot_id, sw.target_teacher_id, 'Target Slot')}
                    </div>

                    {sw.note && (
                      <p style={{ fontSize: '0.84rem', color: 'var(--ink-muted)' }}>
                        Note: {sw.note}
                      </p>
                    )}

                    <div className="ms-swap-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={busy}
                        onClick={() => void handleRespond(sw, 'cancel')}
                      >
                        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <X size={14} aria-hidden />}
                        Cancel Request
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {/* Swap History */}
          <div style={{ display: 'grid', gap: '0.65rem', marginTop: '0.4rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 className="ms-panel-title" style={{ fontSize: '1rem', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                <History size={15} aria-hidden />
                Swap History
              </h3>
              <span className="badge ms-tnum">{swapHistory.length}</span>
            </div>

            {swapHistory.length === 0 ? (
              <div className="ms-empty" style={{ padding: '1rem' }}>
                <span>No completed or declined swaps recorded yet.</span>
              </div>
            ) : (
              swapHistory.map((sw) => (
                <article key={sw.id} className="ms-swap-card">
                  <div className="ms-panel-head" style={{ alignItems: 'center' }}>
                    <span className="badge">
                      <CalendarDays size={12} aria-hidden />
                      <span className="ms-tnum">{sw.target_date}</span>
                    </span>
                    <span className={STATUS_BADGE_CLASS[sw.status]}>{STATUS_LABEL[sw.status]}</span>
                  </div>
                  <div className="ms-swap-pair">
                    {renderSlotBox(sw.from_slot_id, sw.requester_teacher_id, 'From')}
                    <span className="ms-swap-arrow" aria-hidden>
                      <ArrowLeftRight size={15} />
                    </span>
                    {renderSlotBox(sw.to_slot_id, sw.target_teacher_id, 'To')}
                  </div>
                  {sw.note && (
                    <p style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                      Note: {sw.note}
                    </p>
                  )}
                </article>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
