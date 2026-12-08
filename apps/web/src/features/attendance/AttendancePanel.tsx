import NumberFlow from '@number-flow/react';
import type { AttendanceRiskBand } from '@smart-timetable/shared';
import {
  BarChart3,
  Box,
  ClipboardCheck,
  Layers,
  Loader2,
  Pencil,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useAcademicTerms } from '../culture-school';
import {
  errorMessage,
  type AttendanceSessionWithRecordsDTO,
  type SectionDTO,
  type StudentAttendanceSummaryResponse,
  type StudentSubjectAttendanceItem,
  type SubjectDTO,
  type UndoableAction,
  type UserDTO,
} from '../../lib/types';
import { SubjectAttendanceFlipCard } from './SubjectAttendanceFlipCard';
import { TeacherRollCallSheet, type RollCallInitialFocus } from './TeacherRollCallSheet';
import './attendance.css';

export interface AttendancePanelProps {
  user: UserDTO;
  section: SectionDTO | null;
  subjects: SubjectDTO[];
  todayDate: string;
  refreshNonce: number;
  reducedMotion?: boolean;
  onActionUndoable: (action: UndoableAction) => void;
  onAttendanceMutated?: () => void;
  render3DViz?: (ctx: {
    subjects: StudentSubjectAttendanceItem[];
    threshold: number;
    selectedSubjectId: string | null;
    onSelectSubject: (id: string) => void;
  }) => React.ReactNode;
}

type StudentViewMode = 'cards' | '3d';
type StaffViewMode = 'rollcall' | 'aggregate';

interface SectionAggregateData {
  section_id: string;
  section_code: string;
  conducted_sessions: number;
  total_subjects: number;
  aggregate_percentage: number;
}

const PCT_FORMAT = { maximumFractionDigits: 1, useGrouping: false } as const;
const INT_FORMAT = { maximumFractionDigits: 0, useGrouping: false } as const;

function riskBadgeClass(band: AttendanceRiskBand): string {
  if (band === 'Safe') return 'att-risk-badge att-risk-badge--safe';
  if (band === 'Borderline') return 'att-risk-badge att-risk-badge--borderline';
  return 'att-risk-badge att-risk-badge--danger';
}

function sessionStatusBadge(status: AttendanceSessionWithRecordsDTO['status']): {
  label: string;
  className: string;
} {
  if (status === 'auto_excluded_cancelled') {
    return { label: 'Cancelled · Excluded', className: 'att-risk-badge att-risk-badge--danger' };
  }
  if (status === 'auto_excluded_holiday') {
    return { label: 'Holiday · Excluded', className: 'att-risk-badge att-risk-badge--borderline' };
  }
  return { label: 'Conducted', className: 'att-risk-badge att-risk-badge--safe' };
}

/**
 * Top-level V2 Attendance module view.
 * - Student & CR: Strict self-only Official Teacher-Verified Attendance + 3D Flip Cards / 3D Health Model.
 * - Teacher & Admin: 10-Second Roll-Call Sheet + Section Aggregate & Recent Sessions management.
 */
export function AttendancePanel({
  user,
  section,
  subjects,
  todayDate,
  refreshNonce,
  reducedMotion = false,
  onActionUndoable,
  onAttendanceMutated,
  render3DViz,
}: AttendancePanelProps) {
  const osReduced = useReducedMotion() ?? false;
  const reduced = reducedMotion || osReduced;
  const isStaff = user.role === 'teacher' || user.role === 'admin';
  const terms = useAcademicTerms();

  // Shared refresh counter for in-panel mutations
  const [localRefresh, setLocalRefresh] = useState(0);
  const combinedRefresh = refreshNonce + localRefresh;

  // --- Student / CR state ---------------------------------------------------
  const [studentView, setStudentView] = useState<StudentViewMode>('cards');
  const [summary, setSummary] = useState<StudentAttendanceSummaryResponse | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);

  // --- Teacher / Admin state ------------------------------------------------
  const [staffView, setStaffView] = useState<StaffViewMode>('rollcall');
  const [rollCallFocus, setRollCallFocus] = useState<RollCallInitialFocus | null>(null);
  const [aggregate, setAggregate] = useState<SectionAggregateData | null>(null);
  const [sessions, setSessions] = useState<AttendanceSessionWithRecordsDTO[]>([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);

  const subjectById = useMemo(() => {
    const map = new Map<string, SubjectDTO>();
    for (const s of subjects) map.set(s.id, s);
    return map;
  }, [subjects]);

  // Student/CR: fetch ONLY own official summary (strict privacy firewall)
  useEffect(() => {
    if (isStaff) return;
    let cancelled = false;
    setSummaryLoading(true);
    setSummaryError(null);

    api
      .studentAttendanceSummary(user.id)
      .then((res) => {
        if (cancelled) return;
        setSummary(res);
        setSelectedSubjectId((prev) =>
          prev && res.subjects.some((s) => s.subject_id === prev)
            ? prev
            : (res.subjects[0]?.subject_id ?? null),
        );
      })
      .catch((err) => {
        if (!cancelled) setSummaryError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setSummaryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isStaff, user.id, combinedRefresh]);

  // Teacher/Admin: load aggregate & recent sessions when viewing aggregate tab
  useEffect(() => {
    if (!isStaff || staffView !== 'aggregate' || !section?.id) return;
    let cancelled = false;
    setStaffLoading(true);
    setStaffError(null);

    Promise.all([
      api.sectionAttendanceAggregate(section.id),
      api.listAttendanceSessions({ section_id: section.id }),
    ])
      .then(([aggRes, sessRes]) => {
        if (cancelled) return;
        setAggregate(aggRes);
        const sorted = [...sessRes.sessions]
          .filter((s) => !s.is_deleted)
          .sort((a, b) => {
            const d = b.session_date.localeCompare(a.session_date);
            if (d !== 0) return d;
            return b.created_at.localeCompare(a.created_at);
          });
        setSessions(sorted);
      })
      .catch((err) => {
        if (!cancelled) setStaffError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setStaffLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isStaff, staffView, section?.id, combinedRefresh]);

  const handleRollCallSaved = useCallback(
    (action: UndoableAction) => {
      onActionUndoable(action);
      onAttendanceMutated?.();
      setLocalRefresh((n) => n + 1);
    },
    [onActionUndoable, onAttendanceMutated],
  );

  async function handleDeleteSession(sess: AttendanceSessionWithRecordsDTO) {
    setDeletingSessionId(sess.id);
    setStaffError(null);
    const sub = subjectById.get(sess.subject_id);
    const labelName = sub ? sub.code : sess.subject_id;
    try {
      const res = await api.deleteAttendanceSession(sess.id);
      onActionUndoable({
        actionId: res.action_id,
        label: `Deleted attendance · ${labelName} (${sess.session_date})`,
      });
      onAttendanceMutated?.();
      setLocalRefresh((n) => n + 1);
    } catch (err) {
      setStaffError(errorMessage(err));
    } finally {
      setDeletingSessionId(null);
    }
  }

  function handleEditSession(sess: AttendanceSessionWithRecordsDTO) {
    setRollCallFocus({
      subjectId: sess.subject_id,
      sessionDate: sess.session_date,
      labBatch: sess.lab_batch,
      nonce: Date.now(),
    });
    setStaffView('rollcall');
  }

  const pillTransition = reduced
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 460, damping: 36, mass: 0.9 };

  // ===========================================================================
  // TEACHER / ADMIN VIEW
  // ===========================================================================
  if (isStaff) {
    const thresholdPct = Math.round((section?.attendance_threshold ?? 0.75) * 100);

    return (
      <div className="att-panel">
        <header className="att-header">
          <div className="att-header__title-group">
            <h2 className="att-header__title">Official Roll-Call &amp; Attendance</h2>
            <div className="att-header__subtitle">
              <span>
                {section
                  ? `${section.code} · ${section.department} · Target ${thresholdPct}%`
                  : 'Select a section to manage attendance'}
              </span>
              <span className="att-verified-note">
                <ShieldCheck size={14} />
                Teacher &amp; Admin Verified Ledger
              </span>
            </div>
          </div>

          <div className="att-segmented" role="tablist" aria-label="Teacher attendance view">
            <button
              type="button"
              role="tab"
              aria-selected={staffView === 'rollcall'}
              className="att-segmented__btn"
              data-active={staffView === 'rollcall'}
              onClick={() => setStaffView('rollcall')}
            >
              {staffView === 'rollcall' ? (
                <motion.span
                  layoutId="att-staff-view-pill"
                  className="att-segmented__pill"
                  transition={pillTransition}
                />
              ) : null}
              <span className="att-segmented__label">
                <ClipboardCheck size={15} />
                10-Sec Roll-Call
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={staffView === 'aggregate'}
              className="att-segmented__btn"
              data-active={staffView === 'aggregate'}
              onClick={() => setStaffView('aggregate')}
            >
              {staffView === 'aggregate' ? (
                <motion.span
                  layoutId="att-staff-view-pill"
                  className="att-segmented__pill"
                  transition={pillTransition}
                />
              ) : null}
              <span className="att-segmented__label">
                <BarChart3 size={15} />
                Section Aggregate &amp; Sessions
              </span>
            </button>
          </div>
        </header>

        {staffView === 'rollcall' ? (
          <TeacherRollCallSheet
            section={section}
            subjects={subjects}
            todayDate={todayDate}
            refreshNonce={combinedRefresh}
            reducedMotion={reduced}
            initialFocus={rollCallFocus}
            onSaved={handleRollCallSaved}
          />
        ) : !section ? (
          <div className="att-glass-surface att-empty">
            <h3>No section selected</h3>
            <p className="att-header__subtitle">
              Choose an active section to inspect aggregate metrics and recent sessions.
            </p>
          </div>
        ) : (
          <>
            {staffError ? (
              <div className="att-notice att-notice--error" role="alert">
                <span>{staffError}</span>
              </div>
            ) : null}

            <div className="att-aggregate-grid">
              <div className="att-stat-card">
                <span className="att-stat-card__label">Aggregate Attendance</span>
                <span className="att-stat-card__value">
                  {aggregate ? (
                    <NumberFlow
                      value={aggregate.aggregate_percentage}
                      suffix="%"
                      format={PCT_FORMAT}
                      animated={!reduced}
                    />
                  ) : (
                    '—'
                  )}
                </span>
              </div>

              <div className="att-stat-card">
                <span className="att-stat-card__label">Conducted Sessions</span>
                <span className="att-stat-card__value">
                  {aggregate ? (
                    <NumberFlow
                      value={aggregate.conducted_sessions}
                      format={INT_FORMAT}
                      animated={!reduced}
                    />
                  ) : (
                    '—'
                  )}
                </span>
              </div>

              <div className="att-stat-card">
                <span className="att-stat-card__label">Active Subjects</span>
                <span className="att-stat-card__value">
                  {aggregate ? (
                    <NumberFlow
                      value={aggregate.total_subjects}
                      format={INT_FORMAT}
                      animated={!reduced}
                    />
                  ) : (
                    '—'
                  )}
                </span>
              </div>

              <div className="att-stat-card">
                <span className="att-stat-card__label">Section Threshold</span>
                <span className="att-stat-card__value">{thresholdPct}%</span>
              </div>
            </div>

            <section className="att-glass-surface att-sessions-panel" aria-label="Recent attendance sessions">
              <div className="att-header">
                <h3 className="att-card-name" style={{ fontSize: '1.1rem' }}>
                  Recent Attendance Sessions ({section.code})
                </h3>
                <span className="att-pill-tag att-tnum">{sessions.length} total</span>
              </div>

              {staffLoading ? (
                <div className="att-empty" style={{ padding: '0.75rem 0' }}>
                  <span className="att-header__subtitle">
                    <Loader2 size={16} className="animate-spin" />
                    Loading section aggregate and sessions...
                  </span>
                </div>
              ) : sessions.length === 0 ? (
                <div className="att-empty" style={{ padding: '0.75rem 0' }}>
                  <p className="att-header__subtitle">
                    No attendance sessions recorded yet for {section.code}.
                  </p>
                </div>
              ) : (
                sessions.map((sess) => {
                  const sub = subjectById.get(sess.subject_id);
                  const presentCount = sess.records.filter((r) => r.present).length;
                  const totalMarked = sess.records.length;
                  const statusBadge = sessionStatusBadge(sess.status);

                  return (
                    <div key={sess.id} className="att-session-row">
                      <div className="att-session-row__info">
                        <div className="att-session-row__title">
                          <span>{sub ? `${sub.code} · ${sub.name}` : sess.subject_id}</span>
                          <span className="att-pill-tag att-tnum">{sess.lab_batch}</span>
                          {sess.unit_weight > 1 ? (
                            <span className="att-pill-tag att-pill-tag--weight att-tnum">
                              {sess.unit_weight}x
                            </span>
                          ) : null}
                          <span className={statusBadge.className}>{statusBadge.label}</span>
                        </div>
                        <div className="att-session-row__meta">
                          <span>Date: {sess.session_date}</span>
                          <span>
                            {presentCount} / {totalMarked} present
                          </span>
                        </div>
                      </div>

                      <div className="att-session-row__actions">
                        <button
                          type="button"
                          className="att-action-btn"
                          onClick={() => handleEditSession(sess)}
                        >
                          <Pencil size={14} />
                          Edit
                        </button>
                        <button
                          type="button"
                          className="att-action-btn"
                          disabled={deletingSessionId === sess.id}
                          onClick={() => void handleDeleteSession(sess)}
                          aria-label={`Delete attendance session ${sub?.code ?? sess.subject_id} on ${sess.session_date}`}
                        >
                          {deletingSessionId === sess.id ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <Trash2 size={14} />
                          )}
                          Delete
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </section>
          </>
        )}
      </div>
    );
  }

  // ===========================================================================
  // STUDENT / CR VIEW (Strictly self-only)
  // ===========================================================================
  const thresholdPct = summary
    ? Math.round(summary.attendance_threshold * 100)
    : Math.round((section?.attendance_threshold ?? 0.75) * 100);

  const overall = summary?.overall;
  const selectedSubject =
    summary?.subjects.find((s) => s.subject_id === selectedSubjectId) ?? null;

  return (
    <div className="att-panel">
      <header className="att-header">
        <div className="att-header__title-group">
          <h2 className="att-header__title">My Attendance</h2>
          <div className="att-header__subtitle">
            <span>
              {summary
                ? `${terms.formatSection(summary.section_code)}${terms.showLabBatches ? ` · ${terms.batchLabel} ${summary.lab_batch}` : ''} · Target ${thresholdPct}%`
                : section
                  ? `${terms.formatSection(section.code)}${terms.showLabBatches ? ` · ${terms.batchLabel} ${user.lab_batch}` : ''} · Target ${thresholdPct}%`
                  : terms.showLabBatches
                    ? `${terms.batchLabel} ${user.lab_batch}`
                    : terms.attendanceHint}
            </span>
            <span className="att-verified-note">
              <ShieldCheck size={14} />
              Official {terms.teacherLabel}-Verified Attendance
            </span>
          </div>
        </div>

        <div className="att-segmented" role="tablist" aria-label="Student attendance view">
          <button
            type="button"
            role="tab"
            aria-selected={studentView === 'cards'}
            className="att-segmented__btn"
            data-active={studentView === 'cards'}
            onClick={() => setStudentView('cards')}
          >
            {studentView === 'cards' ? (
              <motion.span
                layoutId="att-student-view-pill"
                className="att-segmented__pill"
                transition={pillTransition}
              />
            ) : null}
            <span className="att-segmented__label">
              <Layers size={15} />
              3D Flip Cards
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={studentView === '3d'}
            className="att-segmented__btn"
            data-active={studentView === '3d'}
            onClick={() => setStudentView('3d')}
          >
            {studentView === '3d' ? (
              <motion.span
                layoutId="att-student-view-pill"
                className="att-segmented__pill"
                transition={pillTransition}
              />
            ) : null}
            <span className="att-segmented__label">
              <Box size={15} />
              3D Health Model
            </span>
          </button>
        </div>
      </header>

      {summaryError ? (
        <div className="att-notice att-notice--error" role="alert">
          <span>{summaryError}</span>
        </div>
      ) : null}

      {summaryLoading && !summary ? (
        <div className="att-glass-surface att-empty">
          <span className="att-header__subtitle">
            <Loader2 size={16} className="animate-spin" />
            Loading your official teacher-verified attendance...
          </span>
        </div>
      ) : summary && overall ? (
        <>
          <section className="att-glass-surface att-hero" aria-label="Overall official attendance health">
            <div className="att-hero__main">
              <div className="att-hero__eyebrow">
                <span className="eyebrow">Overall Standing</span>
                <span className={riskBadgeClass(overall.risk_band)}>{overall.risk_band}</span>
              </div>

              <div className="att-hero__metric-row">
                <span className="att-hero__pct">
                  <NumberFlow
                    value={overall.percentage}
                    suffix="%"
                    format={PCT_FORMAT}
                    animated={!reduced}
                  />
                </span>
                <span className="att-hero__units">
                  {overall.attended_units} / {overall.total_units} weighted units
                </span>
              </div>

              <p className="att-hero__advice att-tnum">
                {overall.total_units === 0
                  ? 'No conducted sessions recorded yet for your section.'
                  : overall.meets_threshold
                    ? `${terms.safeBunks}: you can miss up to ${overall.safe_bunks} weighted unit${
                        overall.safe_bunks === 1 ? '' : 's'
                      } and stay at or above ${thresholdPct}%.`
                    : `Recovery streak: attend the next ${overall.recovery_streak} weighted unit${
                        overall.recovery_streak === 1 ? '' : 's'
                      } consecutively to reach ${thresholdPct}%.`}
              </p>
            </div>

            <div className="att-hero__progress-wrap">
              <div
                className="att-progress-track"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(overall.percentage)}
                aria-label="Overall attendance percentage"
              >
                <div
                  className="att-progress-fill"
                  data-band={overall.risk_band}
                  style={{ width: `${Math.max(0, Math.min(100, overall.percentage))}%` }}
                />
                <div
                  className="att-progress-threshold"
                  style={{ left: `${thresholdPct}%` }}
                  title={`Required threshold: ${thresholdPct}%`}
                />
              </div>
              <div className="att-progress-legend">
                <span>0%</span>
                <span>Target: {thresholdPct}%</span>
                <span>100%</span>
              </div>
            </div>
          </section>

          {studentView === '3d' ? (
            <section className="att-glass-surface att-viz-wrap" aria-label="3D Attendance Health Model">
              {render3DViz ? (
                render3DViz({
                  subjects: summary.subjects,
                  threshold: summary.attendance_threshold,
                  selectedSubjectId,
                  onSelectSubject: setSelectedSubjectId,
                })
              ) : (
                <div className="att-empty" style={{ padding: '0.75rem' }}>
                  <h3>3D Attendance Health Model</h3>
                  <p className="att-header__subtitle">
                    3D visualization renderer is not mounted. Switch to 3D Flip Cards to inspect
                    subject metrics and run What-If simulations.
                  </p>
                </div>
              )}

              {selectedSubject ? (
                <div className="att-session-row">
                  <div className="att-session-row__info">
                    <div className="att-session-row__title">
                      <span>
                        {selectedSubject.subject_code} · {selectedSubject.subject_name}
                      </span>
                      <span className={riskBadgeClass(selectedSubject.risk_band)}>
                        {selectedSubject.risk_band}
                      </span>
                    </div>
                    <div className="att-session-row__meta">
                      <span>{selectedSubject.percentage}%</span>
                      <span>
                        {selectedSubject.attended_units}/{selectedSubject.total_units} units
                      </span>
                      <span>
                        {selectedSubject.meets_threshold
                          ? `${selectedSubject.safe_bunks}u safe bunk`
                          : `${selectedSubject.recovery_streak}u recovery streak`}
                      </span>
                    </div>
                  </div>
                </div>
              ) : null}
            </section>
          ) : summary.subjects.length === 0 ? (
            <div className="att-glass-surface att-empty">
              <h3>No subjects found</h3>
              <p className="att-header__subtitle">
                Your section does not have any active subjects yet.
              </p>
            </div>
          ) : (
            <div className="att-card-grid">
              {summary.subjects.map((item) => {
                const subMeta = subjectById.get(item.subject_id);
                return (
                  <SubjectAttendanceFlipCard
                    key={item.subject_id}
                    item={item}
                    accentToken={subMeta?.accent_color_token ?? 'amber'}
                    selected={selectedSubjectId === item.subject_id}
                    reducedMotion={reduced}
                    onSelect={setSelectedSubjectId}
                  />
                );
              })}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
