import { Building2, Calendar as CalendarIcon, Lock, Trash2, Users, X } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import {
  errorMessage,
  type CalendarEventDTO,
  type CalendarEventType,
  type CalendarScope,
  type SectionDTO,
  type UndoableAction,
  type UserDTO,
  type UserRole,
} from '../../lib/types';
import './calendar.css';

export interface PersonalBlockPrefill {
  date: string;
  startTime: string;
  endTime: string;
  title?: string;
  scope?: CalendarScope;
  eventType?: CalendarEventType;
}

export interface PersonalBlockModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: UserDTO;
  section: SectionDTO | null;
  defaultDate: string;
  editingEvent?: CalendarEventDTO | null;
  prefill?: PersonalBlockPrefill | null;
  onMutated: (action: UndoableAction) => void;
}

const EVENT_TYPE_LABEL: Record<CalendarEventType, string> = {
  routine_block: 'Personal Study / Routine',
  assignment_deadline: 'Assignment Deadline',
  exam: 'Exam',
  fest: 'Campus Fest',
  cultural: 'Cultural Event',
  holiday: 'Holiday (Excludes Attendance)',
};

const SCOPE_META: Record<CalendarScope, { label: string; hint: string }> = {
  personal: {
    label: 'Personal (Private)',
    hint: 'Strictly private to you — never visible to classmates or teachers.',
  },
  section: {
    label: 'Section',
    hint: 'Shared with the active section timetable & calendar.',
  },
  campus_global: {
    label: 'Campus Global',
    hint: 'Applies across all campus sections.',
  },
};

function allowedScopesForRole(role: UserRole): CalendarScope[] {
  if (role === 'admin') return ['personal', 'section', 'campus_global'];
  if (role === 'teacher' || role === 'cr') return ['personal', 'section'];
  return ['personal'];
}

function allowedEventTypesForScope(scope: CalendarScope, role: UserRole): CalendarEventType[] {
  if (scope === 'personal') {
    return ['routine_block', 'assignment_deadline'];
  }
  if (scope === 'section') {
    if (role === 'admin') {
      return ['exam', 'assignment_deadline', 'fest', 'cultural', 'holiday'];
    }
    return ['exam', 'assignment_deadline', 'fest', 'cultural'];
  }
  return ['holiday', 'exam', 'fest', 'cultural'];
}

function extractDate(iso: string, fallback: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : fallback;
}

function extractTime(iso: string, fallback: string): string {
  const m = /T(\d{2}:\d{2})/.exec(iso);
  return m?.[1] ?? fallback;
}

export function PersonalBlockModal({
  isOpen,
  onClose,
  user,
  section,
  defaultDate,
  editingEvent = null,
  prefill = null,
  onMutated,
}: PersonalBlockModalProps) {
  const allowedScopes = useMemo(() => allowedScopesForRole(user.role), [user.role]);

  const [scope, setScope] = useState<CalendarScope>('personal');
  const [eventType, setEventType] = useState<CalendarEventType>('routine_block');
  const [title, setTitle] = useState('');
  const [startDate, setStartDate] = useState(defaultDate);
  const [endDate, setEndDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState('12:30');
  const [endTime, setEndTime] = useState('14:00');
  const [allDay, setAllDay] = useState(false);
  const [excludesAttendance, setExcludesAttendance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setConfirmDelete(false);
    setBusy(false);

    if (editingEvent) {
      const sDate = extractDate(editingEvent.start_datetime, defaultDate);
      const eDate = extractDate(editingEvent.end_datetime, sDate);
      const sTime = extractTime(editingEvent.start_datetime, '09:00');
      const eTime = extractTime(editingEvent.end_datetime, '10:00');
      const isFullDay = sTime === '00:00' && (eTime === '23:59' || eTime === '23:55');

      setScope(editingEvent.scope);
      setEventType(editingEvent.event_type);
      setTitle(editingEvent.title);
      setStartDate(sDate);
      setEndDate(eDate);
      setStartTime(isFullDay ? '09:00' : sTime);
      setEndTime(isFullDay ? '17:00' : eTime);
      setAllDay(isFullDay);
      setExcludesAttendance(editingEvent.excludes_attendance);
      return;
    }

    const nextScope: CalendarScope =
      prefill?.scope && allowedScopes.includes(prefill.scope) ? prefill.scope : 'personal';
    const nextTypes = allowedEventTypesForScope(nextScope, user.role);
    const nextType: CalendarEventType =
      prefill?.eventType && nextTypes.includes(prefill.eventType)
        ? prefill.eventType
        : nextTypes[0] ?? 'routine_block';

    setScope(nextScope);
    setEventType(nextType);
    setTitle(prefill?.title ?? '');
    setStartDate(prefill?.date ?? defaultDate);
    setEndDate(prefill?.date ?? defaultDate);
    setStartTime(prefill?.startTime ?? '12:30');
    setEndTime(prefill?.endTime ?? '14:00');
    setAllDay(nextType === 'holiday');
    setExcludesAttendance(nextType === 'holiday');
  }, [isOpen, editingEvent, prefill, defaultDate, allowedScopes, user.role]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, busy, onClose]);

  if (!isOpen) return null;

  const availableTypes = allowedEventTypesForScope(scope, user.role);
  const effectiveTypes = availableTypes.includes(eventType)
    ? availableTypes
    : [eventType, ...availableTypes];

  function handleScopeChange(nextScope: CalendarScope) {
    setScope(nextScope);
    const nextTypes = allowedEventTypesForScope(nextScope, user.role);
    if (!nextTypes.includes(eventType)) {
      const fallbackType = nextTypes[0] ?? 'routine_block';
      setEventType(fallbackType);
      const isHol = fallbackType === 'holiday';
      setExcludesAttendance(isHol);
      setAllDay(isHol);
    }
  }

  function handleTypeChange(nextType: CalendarEventType) {
    setEventType(nextType);
    if (nextType === 'holiday') {
      setExcludesAttendance(true);
      setAllDay(true);
    } else if (scope === 'personal') {
      setExcludesAttendance(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Please enter a title for this block or event.');
      return;
    }
    if (startDate > endDate) {
      setError('End date cannot be earlier than start date.');
      return;
    }
    if (!allDay && startDate === endDate && startTime >= endTime) {
      setError('End time must be after start time.');
      return;
    }

    const effectiveSectionId = section?.id ?? user.section_id ?? null;
    if (!editingEvent && scope === 'section' && !effectiveSectionId) {
      setError('Please select an active section before creating a section event.');
      return;
    }

    const startDatetime = allDay ? `${startDate}T00:00:00Z` : `${startDate}T${startTime}:00Z`;
    const endDatetime = allDay ? `${endDate}T23:59:59Z` : `${endDate}T${endTime}:00Z`;
    const effectiveExcludes = eventType === 'holiday' ? true : excludesAttendance;

    setBusy(true);
    setError(null);
    try {
      if (editingEvent) {
        const res = await api.updateCalendarEvent(editingEvent.id, {
          title: trimmed,
          event_type: eventType,
          start_datetime: startDatetime,
          end_datetime: endDatetime,
          excludes_attendance: effectiveExcludes,
        });
        onMutated({
          actionId: res.action_id,
          label: `Updated "${res.event.title}"`,
        });
      } else {
        const res = await api.createCalendarEvent({
          scope,
          section_id: scope === 'section' ? effectiveSectionId : null,
          title: trimmed,
          event_type: eventType,
          start_datetime: startDatetime,
          end_datetime: endDatetime,
          cultural_theme_tag: null,
          excludes_attendance: effectiveExcludes,
        });
        onMutated({
          actionId: res.action_id,
          label:
            scope === 'personal'
              ? `Added personal block "${res.event.title}"`
              : `Published "${res.event.title}"`,
        });
      }
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!editingEvent) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.deleteCalendarEvent(editingEvent.id);
      onMutated({
        actionId: res.action_id,
        label: `Deleted "${editingEvent.title}"`,
      });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const ScopeIcon = scope === 'personal' ? Lock : scope === 'section' ? Users : Building2;

  return (
    <>
      <div className="cal-modal-scrim" onClick={() => (!busy ? onClose() : undefined)} />
      <div
        className="cal-modal-wrap"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cal-modal-title"
      >
        <form onSubmit={handleSubmit} className="cal-modal-card">
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem' }}>
            <div>
              <p className="eyebrow">{editingEvent ? 'Edit Calendar Entry' : 'New Routine / Event'}</p>
              <h2 id="cal-modal-title" style={{ fontSize: '1.25rem', marginTop: '0.2rem' }}>
                {editingEvent ? editingEvent.title : 'Schedule Personal or Campus Block'}
              </h2>
            </div>
            <button
              type="button"
              className="cal-pill-btn cal-pill-btn--icon"
              onClick={onClose}
              disabled={busy}
              aria-label="Close modal"
            >
              <X size={16} />
            </button>
          </div>

          {/* Scope selector (selectable on create, read-only badge on edit) */}
          <div>
            <span className="label">Visibility Scope</span>
            {editingEvent ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span className="badge">
                  <ScopeIcon size={12} aria-hidden />
                  {SCOPE_META[scope].label}
                </span>
                <span style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                  {SCOPE_META[scope].hint}
                </span>
              </div>
            ) : (
              <>
                <div className="cal-scope-pills" role="group" aria-label="Calendar event scope">
                  {allowedScopes.map((s) => {
                    const Icon = s === 'personal' ? Lock : s === 'section' ? Users : Building2;
                    return (
                      <button
                        key={s}
                        type="button"
                        className="cal-scope-pill"
                        aria-pressed={scope === s}
                        onClick={() => handleScopeChange(s)}
                      >
                        <Icon size={13} aria-hidden />
                        {s === 'personal'
                          ? 'Personal (Private)'
                          : s === 'section'
                            ? `Section${section ? ` · ${section.code}` : ''}`
                            : 'Campus Global'}
                      </button>
                    );
                  })}
                </div>
                <p style={{ fontSize: '0.76rem', color: 'var(--ink-muted)', marginTop: '0.35rem' }}>
                  {SCOPE_META[scope].hint}
                </p>
              </>
            )}
          </div>

          <div>
            <label className="label" htmlFor="cal-ev-title">
              Title
            </label>
            <input
              id="cal-ev-title"
              className="field"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                scope === 'personal'
                  ? 'e.g. OS Lab Revision / LeetCode Sprint'
                  : eventType === 'holiday'
                    ? 'e.g. Winter Break / Cultural Holiday'
                    : 'e.g. Mid-Semester Exam'
              }
              maxLength={160}
              required
            />
          </div>

          <div>
            <label className="label" htmlFor="cal-ev-type">
              Event Type
            </label>
            <select
              id="cal-ev-type"
              className="field"
              value={eventType}
              onChange={(e) => handleTypeChange(e.target.value as CalendarEventType)}
            >
              {effectiveTypes.map((t) => (
                <option key={t} value={t}>
                  {EVENT_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </div>

          <div className="cal-two-col">
            <div>
              <label className="label" htmlFor="cal-ev-start-date">
                Start Date
              </label>
              <input
                id="cal-ev-start-date"
                type="date"
                className="field mono"
                value={startDate}
                onChange={(e) => {
                  const v = e.target.value;
                  setStartDate(v);
                  if (v > endDate) setEndDate(v);
                }}
                required
              />
            </div>

            <div>
              <label className="label" htmlFor="cal-ev-end-date">
                End Date
              </label>
              <input
                id="cal-ev-end-date"
                type="date"
                className="field mono"
                value={endDate}
                min={startDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
              />
            </div>
          </div>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              fontSize: '0.84rem',
              fontWeight: 550,
              color: 'var(--ink)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={allDay}
              onChange={(e) => setAllDay(e.target.checked)}
            />
            <CalendarIcon size={14} aria-hidden />
            All-day event (00:00 – 23:59)
          </label>

          {!allDay ? (
            <div className="cal-two-col">
              <div>
                <label className="label" htmlFor="cal-ev-start-time">
                  Start Time
                </label>
                <input
                  id="cal-ev-start-time"
                  type="time"
                  className="field mono"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  required
                />
              </div>

              <div>
                <label className="label" htmlFor="cal-ev-end-time">
                  End Time
                </label>
                <input
                  id="cal-ev-end-time"
                  type="time"
                  className="field mono"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  required
                />
              </div>
            </div>
          ) : null}

          {eventType === 'holiday' ? (
            <div className="cal-holiday-banner" style={{ marginBottom: 0 }}>
              <span>
                <strong>Auto-Exclusion Active:</strong> Publishing a holiday automatically pauses
                Smart Alarms and excludes overlapping attendance sessions.
              </span>
            </div>
          ) : null}

          {error ? (
            <p role="alert" style={{ fontSize: '0.85rem', color: 'var(--cancelled-ink)' }}>
              {error}
            </p>
          ) : null}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: editingEvent ? 'space-between' : 'flex-end',
              gap: '0.6rem',
              marginTop: '0.25rem',
            }}
          >
            {editingEvent ? (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                onClick={() => void handleDelete()}
                disabled={busy}
              >
                <Trash2 size={14} aria-hidden />
                {confirmDelete ? 'Confirm Delete' : 'Delete'}
              </button>
            ) : null}

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginLeft: 'auto' }}>
              <button type="button" className="btn" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy
                  ? 'Saving…'
                  : editingEvent
                    ? 'Save Changes'
                    : scope === 'personal'
                      ? 'Save Personal Block'
                      : 'Publish Event'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </>
  );
}
