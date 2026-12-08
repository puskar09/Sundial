import NumberFlow from '@number-flow/react';
import { Calendar, Check, CheckCheck, Eraser, Loader2, Save, Users, X } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import {
  errorMessage,
  type AttendanceSessionWithRecordsDTO,
  type PublicRosterMemberDTO,
  type SectionDTO,
  type SubjectDTO,
  type UndoableAction,
  type UserDTO,
} from '../../lib/types';
import './attendance.css';

export interface RollCallInitialFocus {
  subjectId: string;
  sessionDate: string;
  labBatch: string;
  nonce: number;
}

export interface TeacherRollCallSheetProps {
  section: SectionDTO | null;
  subjects: SubjectDTO[];
  todayDate: string;
  refreshNonce: number;
  reducedMotion?: boolean;
  initialFocus?: RollCallInitialFocus | null;
  onSaved: (action: UndoableAction) => void;
}

type RosterStudent = UserDTO | PublicRosterMemberDTO;

const INT_FORMAT = { maximumFractionDigits: 0, useGrouping: false } as const;

function compareRollNumber(a: RosterStudent, b: RosterStudent): number {
  const ra = a.roll_number?.trim() ?? '';
  const rb = b.roll_number?.trim() ?? '';
  if (ra && !rb) return -1;
  if (!ra && rb) return 1;
  if (ra && rb) {
    const cmp = ra.localeCompare(rb, undefined, { numeric: true, sensitivity: 'base' });
    if (cmp !== 0) return cmp;
  }
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

function defaultBatchForSubject(subject: SubjectDTO | undefined, section: SectionDTO | null): string {
  if (!subject) return 'ALL';
  if (subject.session_type === 'lab') {
    return section?.batches[0] ?? 'B1';
  }
  return 'ALL';
}

/**
 * 10-Second Official Roll-Call Sheet (Teacher & Admin ONLY).
 * Pre-fills an existing conducted session for (section, subject, date, batch) for 1-tap PATCH,
 * or creates a new official session via POST /api/attendance/sessions.
 */
export function TeacherRollCallSheet({
  section,
  subjects,
  todayDate,
  refreshNonce,
  reducedMotion = false,
  initialFocus = null,
  onSaved,
}: TeacherRollCallSheetProps) {
  const osReduced = useReducedMotion() ?? false;
  const reduced = reducedMotion || osReduced;

  const [subjectId, setSubjectId] = useState<string>(() => subjects[0]?.id ?? '');
  const [sessionDate, setSessionDate] = useState<string>(todayDate);
  const [labBatch, setLabBatch] = useState<string>(() =>
    defaultBatchForSubject(subjects[0], section),
  );

  const [roster, setRoster] = useState<RosterStudent[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [existingSession, setExistingSession] = useState<AttendanceSessionWithRecordsDTO | null>(null);
  const [excludedSession, setExcludedSession] = useState<AttendanceSessionWithRecordsDTO | null>(null);
  const [presenceMap, setPresenceMap] = useState<Record<string, boolean>>({});

  // Sync subject selection when section/subjects change
  useEffect(() => {
    if (subjects.length === 0) {
      setSubjectId('');
      setLabBatch('ALL');
      return;
    }
    setSubjectId((prev) => {
      if (prev && subjects.some((s) => s.id === prev)) return prev;
      const first = subjects[0];
      setLabBatch(defaultBatchForSubject(first, section));
      return first?.id ?? '';
    });
  }, [subjects, section]);

  // Keep date aligned if todayDate updates while user hasn't picked a custom focus
  useEffect(() => {
    setSessionDate(todayDate);
  }, [todayDate]);

  // Apply explicit "Edit session" jump from Recent Sessions
  useEffect(() => {
    if (!initialFocus) return;
    setSubjectId(initialFocus.subjectId);
    setSessionDate(initialFocus.sessionDate);
    setLabBatch(initialFocus.labBatch);
  }, [initialFocus]);

  const activeSubject = useMemo(
    () => subjects.find((s) => s.id === subjectId) ?? subjects[0],
    [subjects, subjectId],
  );

  const batchOptions = useMemo(() => {
    const raw = ['ALL', ...(section?.batches ?? ['B1', 'B2'])];
    return Array.from(new Set(raw));
  }, [section?.batches]);

  // Load section roster filtered strictly to student & cr roles, sorted by roll_number
  useEffect(() => {
    if (!section?.id) {
      setRoster([]);
      return;
    }
    let cancelled = false;
    setRosterLoading(true);
    setError(null);

    api
      .sectionRoster(section.id)
      .then((res) => {
        if (cancelled) return;
        const students = res.members
          .filter((m) => m.role === 'student' || m.role === 'cr')
          .sort(compareRollNumber);
        setRoster(students);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setRosterLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [section?.id, refreshNonce]);

  const visibleStudents = useMemo(() => {
    if (labBatch === 'ALL') return roster;
    return roster.filter((s) => s.lab_batch === labBatch || s.lab_batch === 'ALL');
  }, [roster, labBatch]);

  // Check existing sessions for (section, subject, date) & match labBatch
  useEffect(() => {
    if (!section?.id || !subjectId || !sessionDate) {
      setExistingSession(null);
      setExcludedSession(null);
      return;
    }

    let cancelled = false;
    setSessionLoading(true);
    setError(null);
    setStatusNotice(null);

    api
      .listAttendanceSessions({
        section_id: section.id,
        subject_id: subjectId,
        session_date: sessionDate,
      })
      .then((res) => {
        if (cancelled) return;
        const matching = res.sessions.filter((s) => !s.is_deleted && s.lab_batch === labBatch);
        const conducted = matching.find((s) => s.status === 'conducted') ?? null;
        const excluded = conducted ? null : matching[0] ?? null;

        setExistingSession(conducted);
        setExcludedSession(excluded);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setSessionLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [section?.id, subjectId, sessionDate, labBatch, refreshNonce]);

  // Synchronize row toggles whenever the visible batch roster or loaded session changes
  useEffect(() => {
    if (existingSession) {
      const recMap = new Map(existingSession.records.map((r) => [r.student_id, r.present]));
      const nextPresence: Record<string, boolean> = {};
      for (const student of visibleStudents) {
        nextPresence[student.id] = recMap.get(student.id) ?? false;
      }
      setPresenceMap(nextPresence);
    } else {
      const nextPresence: Record<string, boolean> = {};
      for (const student of visibleStudents) {
        nextPresence[student.id] = true;
      }
      setPresenceMap(nextPresence);
    }
  }, [existingSession, visibleStudents]);

  const totalCount = visibleStudents.length;
  const presentCount = useMemo(
    () => visibleStudents.reduce((acc, s) => acc + (presenceMap[s.id] ? 1 : 0), 0),
    [visibleStudents, presenceMap],
  );

  function handleSubjectChange(nextId: string) {
    setSubjectId(nextId);
    const nextSub = subjects.find((s) => s.id === nextId);
    setLabBatch(defaultBatchForSubject(nextSub, section));
  }

  function toggleStudent(studentId: string) {
    setStatusNotice(null);
    setPresenceMap((prev) => ({
      ...prev,
      [studentId]: !prev[studentId],
    }));
  }

  function markAll(value: boolean) {
    setStatusNotice(null);
    const next: Record<string, boolean> = {};
    for (const student of visibleStudents) {
      next[student.id] = value;
    }
    setPresenceMap(next);
  }

  async function handleSubmit() {
    if (!section || !activeSubject || visibleStudents.length === 0) return;
    setSaving(true);
    setError(null);
    setStatusNotice(null);

    const records = visibleStudents.map((s) => ({
      student_id: s.id,
      present: Boolean(presenceMap[s.id]),
    }));

    try {
      if (existingSession) {
        const res = await api.updateAttendanceSession(existingSession.id, { records });
        setStatusNotice(
          `Updated ${activeSubject.code} (${labBatch}) roll-call for ${sessionDate}.`,
        );
        onSaved({
          actionId: res.action_id,
          label: `Updated roll-call · ${activeSubject.code} (${sessionDate})`,
        });
      } else {
        const res = await api.createAttendanceSession({
          subject_id: activeSubject.id,
          section_id: section.id,
          lab_batch: labBatch,
          session_date: sessionDate,
          unit_weight: activeSubject.unit_weight,
          status: 'conducted',
          records,
        });
        if (res.session.status === 'auto_excluded_holiday') {
          setStatusNotice(
            `Saved on a holiday — session auto-excluded from student percentages.`,
          );
        } else {
          setStatusNotice(
            `Saved ${activeSubject.code} (${labBatch}) roll-call for ${sessionDate}.`,
          );
        }
        onSaved({
          actionId: res.action_id,
          label: `Saved roll-call · ${activeSubject.code} (${sessionDate})`,
        });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (!section) {
    return (
      <div className="att-glass-surface att-empty">
        <h3>No active section</h3>
        <p className="att-header__subtitle">Select a section to launch the 10-second roll-call sheet.</p>
      </div>
    );
  }

  if (subjects.length === 0) {
    return (
      <div className="att-glass-surface att-empty">
        <h3>No subjects in {section.code}</h3>
        <p className="att-header__subtitle">
          Add subjects to {section.code} before taking official roll-call.
        </p>
      </div>
    );
  }

  return (
    <section className="att-glass-surface att-rollcall" aria-label="10-Second Official Roll-Call Sheet">
      <div className="att-rollcall__controls">
        <div className="att-field-group">
          <label className="att-field-label" htmlFor="att-rollcall-subject">
            Subject
          </label>
          <select
            id="att-rollcall-subject"
            className="att-select"
            value={subjectId}
            onChange={(e) => handleSubjectChange(e.target.value)}
          >
            {subjects.map((sub) => (
              <option key={sub.id} value={sub.id}>
                {sub.code} — {sub.name}
                {sub.unit_weight > 1 ? ` (${sub.unit_weight}x ${sub.session_type})` : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="att-field-group">
          <label className="att-field-label" htmlFor="att-rollcall-date">
            Session Date
          </label>
          <div style={{ position: 'relative' }}>
            <input
              id="att-rollcall-date"
              type="date"
              className="att-date-input att-tnum"
              value={sessionDate}
              onChange={(e) => setSessionDate(e.target.value)}
            />
          </div>
        </div>

        <div className="att-field-group">
          <span className="att-field-label">Lab Batch</span>
          <div className="att-batch-pills" role="group" aria-label="Lab Batch">
            {batchOptions.map((batch) => (
              <button
                key={batch}
                type="button"
                className="att-batch-pill"
                data-active={labBatch === batch}
                aria-pressed={labBatch === batch}
                onClick={() => setLabBatch(batch)}
              >
                {batch}
              </button>
            ))}
          </div>
        </div>
      </div>

      {existingSession ? (
        <div className="att-notice att-notice--info">
          <span>
            Existing conducted session found for <strong>{activeSubject?.code}</strong> ({labBatch}) on{' '}
            <span className="att-tnum">{sessionDate}</span>. Toggles are pre-filled for 1-tap update.
          </span>
          <span className="att-pill-tag att-tnum">Weight: {existingSession.unit_weight}x</span>
        </div>
      ) : excludedSession ? (
        <div className="att-notice att-notice--warn">
          <span>
            Session on <span className="att-tnum">{sessionDate}</span> is currently{' '}
            <strong>{excludedSession.status.replace(/_/g, ' ')}</strong>. Submitting creates a new
            conducted roll-call.
          </span>
        </div>
      ) : null}

      {error ? (
        <div className="att-notice att-notice--error" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      {statusNotice ? (
        <div className="att-notice att-notice--info" role="status">
          <span>{statusNotice}</span>
        </div>
      ) : null}

      <div className="att-rollcall__toolbar">
        <div className="att-rollcall__counter">
          <span className="att-rollcall__odometer" aria-live="polite">
            <Users size={18} style={{ alignSelf: 'center', marginRight: 4 }} />
            <NumberFlow value={presentCount} format={INT_FORMAT} animated={!reduced} />
            <span>/</span>
            <NumberFlow value={totalCount} format={INT_FORMAT} animated={!reduced} />
          </span>
          <span className="att-pill-tag att-tnum">
            {totalCount === 0
              ? 'No students in batch'
              : `${Math.round((presentCount / totalCount) * 100)}% present`}
          </span>
          {activeSubject && activeSubject.unit_weight > 1 ? (
            <span className="att-pill-tag att-pill-tag--weight att-tnum">
              {activeSubject.unit_weight}x Lab Weight
            </span>
          ) : null}
        </div>

        <div className="att-rollcall__quick-actions">
          <button
            type="button"
            className="att-action-btn"
            disabled={totalCount === 0 || saving}
            onClick={() => markAll(true)}
          >
            <CheckCheck size={15} />
            Mark All Present
          </button>
          <button
            type="button"
            className="att-action-btn"
            disabled={totalCount === 0 || saving}
            onClick={() => markAll(false)}
          >
            <Eraser size={15} />
            Clear All
          </button>
        </div>
      </div>

      {rosterLoading || sessionLoading ? (
        <div className="att-empty" style={{ padding: '1rem 0.25rem' }}>
          <span className="att-header__subtitle">
            <Loader2 size={16} className="animate-spin" />
            Loading section roster &amp; session state...
          </span>
        </div>
      ) : visibleStudents.length === 0 ? (
        <div className="att-empty" style={{ padding: '1rem 0.25rem' }}>
          <p className="att-header__subtitle">
            No students or CRs match batch <strong>{labBatch}</strong> in {section.code}.
          </p>
        </div>
      ) : (
        <div className="att-roster-list" role="list" aria-label="Section students">
          {visibleStudents.map((student) => {
            const isPresent = Boolean(presenceMap[student.id]);
            return (
              <button
                key={student.id}
                type="button"
                role="switch"
                aria-checked={isPresent}
                className="att-roster-row"
                data-present={isPresent}
                onClick={() => toggleStudent(student.id)}
              >
                <span className="att-roster-row__left">
                  <span className="att-roster-roll">{student.roll_number ?? '—'}</span>
                  <span className="att-roster-name">{student.name}</span>
                  {student.role === 'cr' ? <span className="att-pill-tag">CR</span> : null}
                </span>

                <span className="att-roster-row__right">
                  <span className="att-pill-tag att-tnum">{student.lab_batch}</span>
                  <span className="att-presence-switch" data-present={isPresent}>
                    {isPresent ? <Check size={14} /> : <X size={14} />}
                    {isPresent ? 'Present' : 'Absent'}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="att-rollcall__footer">
        <span className="att-header__subtitle att-tnum">
          <Calendar size={14} />
          {section.code} · {sessionDate} · {labBatch}
        </span>

        <button
          type="button"
          className="att-action-btn att-action-btn--primary"
          disabled={totalCount === 0 || saving || rosterLoading || sessionLoading}
          onClick={() => void handleSubmit()}
        >
          {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
          {existingSession ? 'Update Roll-Call' : 'Save Official Roll-Call'}
        </button>
      </div>
    </section>
  );
}
