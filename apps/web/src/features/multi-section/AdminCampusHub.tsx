import {
  Award,
  Building2,
  CalendarPlus,
  Check,
  Edit3,
  History,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  UserPlus,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import {
  errorMessage,
  type CalendarEventDTO,
  type CulturalThemeTag,
  type MutationAuditLogDTO,
  type SectionDTO,
  type UndoableAction,
  type UserDTO,
  type UserRole,
} from '../../lib/types';
import { M3_SPRINGS, m3Transition, useEffectiveReducedMotion } from '../motion-3d';
import './multi-section.css';

export interface AdminCampusHubProps {
  user: UserDTO;
  sections: SectionDTO[];
  activeDate: string;
  refreshNonce?: number;
  onActionRecorded: (action: UndoableAction) => void;
  onSectionsChanged?: () => Promise<void> | void;
  onMutated?: () => void;
}

type AdminSubTab = 'sections' | 'events' | 'audit';
type GlobalEventType = 'holiday' | 'exam' | 'fest' | 'cultural';

const ADMIN_TABS: ReadonlyArray<{ id: AdminSubTab; label: string; icon: typeof Building2 }> = [
  { id: 'sections', label: 'Sections & CRs', icon: Building2 },
  { id: 'events', label: 'Campus Holidays & Exams', icon: CalendarPlus },
  { id: 'audit', label: 'Campus Audit & Undo', icon: History },
];

const CULTURAL_THEME_OPTIONS: ReadonlyArray<{ value: '' | CulturalThemeTag; label: string }> = [
  { value: '', label: 'Default (No Theme)' },
  { value: 'diwali', label: 'Diwali Warm Gold' },
  { value: 'holi', label: 'Holi Palette' },
  { value: 'exam_zen', label: 'Exam Zen' },
  { value: 'campus_fest', label: 'Campus Fest' },
  { value: 'monsoon', label: 'Monsoon Slate' },
];

const OP_LABEL: Record<string, string> = {
  append: 'Added',
  update: 'Updated',
  delete: 'Deleted',
  override: 'Override',
};

function formatAuditTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

function formatDatePart(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : iso;
}

export function AdminCampusHub({
  user,
  sections,
  activeDate,
  refreshNonce = 0,
  onActionRecorded,
  onSectionsChanged,
  onMutated,
}: AdminCampusHubProps) {
  const reduced = useEffectiveReducedMotion();
  const snapTransition = m3Transition(reduced, M3_SPRINGS.snap);

  const [subTab, setSubTab] = useState<AdminSubTab>('sections');
  const [users, setUsers] = useState<UserDTO[]>([]);
  const [globalEvents, setGlobalEvents] = useState<CalendarEventDTO[]>([]);
  const [auditItems, setAuditItems] = useState<MutationAuditLogDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Add Section state
  const [showAddSection, setShowAddSection] = useState(false);
  const [newSecCode, setNewSecCode] = useState('');
  const [newSecDept, setNewSecDept] = useState('AIML');
  const [newSecSem, setNewSecSem] = useState('Sem 5');
  const [newSecBatches, setNewSecBatches] = useState('B1, B2');
  const [newSecThresholdPct, setNewSecThresholdPct] = useState('75');

  // Quick Add Member state (optional collapsible helper for newly created sections)
  const [showAddMember, setShowAddMember] = useState(false);
  const [memberName, setMemberName] = useState('');
  const [memberHandle, setMemberHandle] = useState('');
  const [memberRole, setMemberRole] = useState<UserRole>('student');
  const [memberSectionId, setMemberSectionId] = useState('');
  const [memberBatch, setMemberBatch] = useState('B1');
  const [memberRoll, setMemberRoll] = useState('');

  // Inline section edit state
  const [editingSecId, setEditingSecId] = useState<string | null>(null);
  const [editSecCode, setEditSecCode] = useState('');
  const [editSecDept, setEditSecDept] = useState('');
  const [editSecSem, setEditSecSem] = useState('');
  const [editSecBatches, setEditSecBatches] = useState('');
  const [editSecThresholdPct, setEditSecThresholdPct] = useState('75');

  // CR selection drafts keyed by section_id
  const [crDrafts, setCrDrafts] = useState<Record<string, { primary: string; backup: string }>>({});

  // Campus Global Event form state
  const [evTitle, setEvTitle] = useState('');
  const [evType, setEvType] = useState<GlobalEventType>('holiday');
  const [evTheme, setEvTheme] = useState<'' | CulturalThemeTag>('');
  const [evExcludesAtt, setEvExcludesAtt] = useState(true);
  const [evStartDate, setEvStartDate] = useState(activeDate);
  const [evEndDate, setEvEndDate] = useState(activeDate);

  const loadData = useCallback(async () => {
    if (user.role !== 'admin') return;
    setLoading(true);
    setError(null);
    try {
      const [usersRes, eventsRes, auditRes] = await Promise.all([
        api.listUsers(),
        api.listCalendarEvents({ scope: 'campus_global' }),
        api.recentAudit(50),
      ]);
      setUsers(usersRes.users);
      setGlobalEvents(eventsRes.events);
      setAuditItems(auditRes.actions);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [user.role]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshNonce]);

  // Sync CR draft selectors from sections prop
  useEffect(() => {
    setCrDrafts((prev) => {
      const next: Record<string, { primary: string; backup: string }> = {};
      for (const sec of sections) {
        next[sec.id] = prev[sec.id] ?? {
          primary: sec.primary_cr_user_id ?? '',
          backup: sec.backup_cr_user_id ?? '',
        };
      }
      return next;
    });
    if (!memberSectionId && sections[0]) {
      setMemberSectionId(sections[0].id);
    }
  }, [sections, memberSectionId]);

  const userById = useMemo(
    () => new Map(users.map((u) => [u.id, u])),
    [users],
  );

  if (user.role !== 'admin') {
    return (
      <section className="ms-panel glass-panel" aria-label="Admin Campus Control Hub">
        <div className="ms-empty">
          <ShieldCheck size={24} aria-hidden />
          <span>Admin Campus Control Hub is restricted to Admin accounts.</span>
        </div>
      </section>
    );
  }

  async function handleCreateSection(e: FormEvent) {
    e.preventDefault();
    const thresholdNum = Number(newSecThresholdPct);
    if (!Number.isFinite(thresholdNum) || thresholdNum <= 0 || thresholdNum >= 100) {
      setError('Attendance threshold must be between 1% and 99%.');
      return;
    }
    const batches = newSecBatches
      .split(',')
      .map((b) => b.trim())
      .filter(Boolean);
    setBusyKey('create-section');
    setError(null);
    setStatusNote(null);
    try {
      const res = await api.createSection({
        code: newSecCode.trim().toUpperCase(),
        department: newSecDept.trim(),
        semester_or_grade: newSecSem.trim(),
        batches: batches.length > 0 ? batches : ['B1', 'B2'],
        attendance_threshold: Math.round(thresholdNum * 100) / 10000,
      });
      setNewSecCode('');
      setShowAddSection(false);
      onActionRecorded({
        actionId: res.action_id,
        label: `Added section ${res.section.code}`,
      });
      setStatusNote(`Section ${res.section.code} created.`);
      await onSectionsChanged?.();
      await loadData();
      onMutated?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCreateMember(e: FormEvent) {
    e.preventDefault();
    setBusyKey('create-member');
    setError(null);
    setStatusNote(null);
    try {
      const res = await api.createUser({
        name: memberName.trim(),
        email_or_handle: memberHandle.trim(),
        role: memberRole,
        section_id: memberRole === 'admin' ? null : memberSectionId || null,
        lab_batch: memberRole === 'teacher' || memberRole === 'admin' ? 'ALL' : memberBatch.trim() || 'B1',
        roll_number: memberRoll.trim() ? memberRoll.trim() : null,
        academic_mode: 'college',
      });
      setMemberName('');
      setMemberHandle('');
      setMemberRoll('');
      setShowAddMember(false);
      onActionRecorded({
        actionId: res.action_id,
        label: `Added ${res.user.name} (${res.user.role})`,
      });
      setStatusNote(`Created user ${res.user.name}.`);
      await loadData();
      onMutated?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }

  function startEditSection(sec: SectionDTO) {
    setEditingSecId(sec.id);
    setEditSecCode(sec.code);
    setEditSecDept(sec.department);
    setEditSecSem(sec.semester_or_grade);
    setEditSecBatches(sec.batches.join(', '));
    setEditSecThresholdPct(String(Math.round(sec.attendance_threshold * 100)));
    setError(null);
  }

  async function handleSaveSectionEdit(sec: SectionDTO) {
    const thresholdNum = Number(editSecThresholdPct);
    if (!Number.isFinite(thresholdNum) || thresholdNum <= 0 || thresholdNum >= 100) {
      setError('Attendance threshold must be between 1% and 99%.');
      return;
    }
    const batches = editSecBatches
      .split(',')
      .map((b) => b.trim())
      .filter(Boolean);

    setBusyKey(`edit-sec-${sec.id}`);
    setError(null);
    setStatusNote(null);
    try {
      const res = await api.updateSection(sec.id, {
        code: editSecCode.trim().toUpperCase(),
        department: editSecDept.trim(),
        semester_or_grade: editSecSem.trim(),
        batches: batches.length > 0 ? batches : sec.batches,
        attendance_threshold: Math.round(thresholdNum * 100) / 10000,
      });
      setEditingSecId(null);
      onActionRecorded({
        actionId: res.action_id,
        label: `Updated section ${res.section.code}`,
      });
      setStatusNote(`Updated section ${res.section.code}.`);
      await onSectionsChanged?.();
      await loadData();
      onMutated?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteSection(sec: SectionDTO) {
    setBusyKey(`del-sec-${sec.id}`);
    setError(null);
    setStatusNote(null);
    try {
      const res = await api.deleteSection(sec.id);
      onActionRecorded({
        actionId: res.action_id,
        label: `Deleted section ${sec.code}`,
      });
      setStatusNote(`Deleted section ${sec.code}. Use Undo to restore.`);
      await onSectionsChanged?.();
      await loadData();
      onMutated?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAppointCrs(sec: SectionDTO) {
    const draft = crDrafts[sec.id] ?? {
      primary: sec.primary_cr_user_id ?? '',
      backup: sec.backup_cr_user_id ?? '',
    };
    if (draft.primary && draft.backup && draft.primary === draft.backup) {
      setError('Primary CR and Backup CR must be two different students.');
      return;
    }

    setBusyKey(`cr-${sec.id}`);
    setError(null);
    setStatusNote(null);
    try {
      // Promote any selected student to 'cr' role before/alongside section CR update
      const idsToPromote = [draft.primary, draft.backup].filter(Boolean);
      for (const uid of idsToPromote) {
        const candidate = userById.get(uid);
        if (candidate && candidate.role === 'student') {
          await api.updateUser(uid, { role: 'cr' });
        }
      }

      const res = await api.updateSection(sec.id, {
        primary_cr_user_id: draft.primary || null,
        backup_cr_user_id: draft.backup || null,
      });
      onActionRecorded({
        actionId: res.action_id,
        label: `Appointed CRs for ${sec.code}`,
      });
      setStatusNote(`Updated Primary & Backup CR for ${sec.code}.`);
      await onSectionsChanged?.();
      await loadData();
      onMutated?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCreateGlobalEvent(e: FormEvent) {
    e.preventDefault();
    if (!evTitle.trim()) return;
    if (evStartDate > evEndDate) {
      setError('Start date must not be after end date.');
      return;
    }
    setBusyKey('create-event');
    setError(null);
    setStatusNote(null);
    try {
      const res = await api.createCalendarEvent({
        scope: 'campus_global',
        section_id: null,
        title: evTitle.trim(),
        event_type: evType,
        start_datetime: `${evStartDate}T00:00:00`,
        end_datetime: `${evEndDate}T23:59:00`,
        cultural_theme_tag: evTheme || null,
        excludes_attendance: evType === 'holiday' ? true : evExcludesAtt,
      });
      setEvTitle('');
      onActionRecorded({
        actionId: res.action_id,
        label: `Published campus event "${res.event.title}"`,
      });
      setStatusNote(`Published "${res.event.title}" across all sections.`);
      await loadData();
      onMutated?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteGlobalEvent(ev: CalendarEventDTO) {
    setBusyKey(`del-ev-${ev.id}`);
    setError(null);
    setStatusNote(null);
    try {
      const res = await api.deleteCalendarEvent(ev.id);
      onActionRecorded({
        actionId: res.action_id,
        label: `Deleted campus event "${ev.title}"`,
      });
      setStatusNote(`Removed "${ev.title}".`);
      await loadData();
      onMutated?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUndoAudit(item: MutationAuditLogDTO) {
    setBusyKey(`undo-${item.id}`);
    setError(null);
    setStatusNote(null);
    try {
      const res = await api.undoAction(item.id);
      setStatusNote(
        `Undid ${OP_LABEL[item.operation] ?? item.operation} on ${res.restored_entity_type.replace(/_/g, ' ')}.`,
      );
      if (res.restored_entity_type === 'section') {
        await onSectionsChanged?.();
      }
      await loadData();
      onMutated?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <section className="ms-panel glass-panel" aria-label="Admin Campus Control Hub">
      <div className="ms-panel-head">
        <div>
          <h2 className="ms-panel-title">Admin Campus Control Hub</h2>
          <p className="ms-panel-sub">
            Manage campus sections, appoint Primary & Backup CRs, publish global holidays & exams, and audit or undo recent mutations.
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
          <div className="ms-seg-group" role="tablist" aria-label="Admin hub views">
            {ADMIN_TABS.map((t) => {
              const Icon = t.icon;
              const selected = subTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className="ms-seg-btn"
                  onClick={() => setSubTab(t.id)}
                >
                  {selected && (
                    <motion.span
                      layoutId="ms-admin-subtab"
                      className="ms-seg-pill"
                      transition={snapTransition}
                    />
                  )}
                  <Icon size={14} aria-hidden />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void loadData()}
            disabled={loading}
            aria-label="Refresh admin campus data"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} aria-hidden />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="ms-alert ms-alert-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn-icon btn-sm btn-quiet"
            onClick={() => setError(null)}
            aria-label="Dismiss error"
          >
            <X size={15} aria-hidden />
          </button>
        </div>
      )}

      {statusNote && (
        <div className="ms-alert ms-alert-ok" role="status">
          <span>{statusNote}</span>
          <button
            type="button"
            className="btn btn-icon btn-sm btn-quiet"
            onClick={() => setStatusNote(null)}
            aria-label="Dismiss notification"
          >
            <X size={15} aria-hidden />
          </button>
        </div>
      )}

      {/* TAB 1: SECTIONS & CRs */}
      {subTab === 'sections' && (
        <div style={{ display: 'grid', gap: '1.15rem' }}>
          <div className="ms-filter-row">
            <span className="eyebrow ms-tnum">
              {sections.length} Active Sections · {users.length} Campus Users
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowAddMember((v) => !v)}
              >
                <UserPlus size={14} aria-hidden />
                {showAddMember ? 'Hide Add Member' : 'Add Member'}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowAddSection((v) => !v)}
              >
                <Plus size={14} aria-hidden />
                {showAddSection ? 'Hide Add Section' : 'Add Section'}
              </button>
            </div>
          </div>

          {showAddSection && (
            <form className="ms-sub-well ms-form" onSubmit={(e) => void handleCreateSection(e)}>
              <h3 className="ms-panel-title" style={{ fontSize: '0.98rem' }}>
                Create New Campus Section
              </h3>
              <div className="ms-form-grid-3">
                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-sec-code">
                    Section Code
                  </label>
                  <input
                    id="ms-sec-code"
                    type="text"
                    className="field"
                    value={newSecCode}
                    onChange={(e) => setNewSecCode(e.target.value)}
                    placeholder="e.g. AIMLC"
                    required
                  />
                </div>
                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-sec-dept">
                    Department
                  </label>
                  <input
                    id="ms-sec-dept"
                    type="text"
                    className="field"
                    value={newSecDept}
                    onChange={(e) => setNewSecDept(e.target.value)}
                    required
                  />
                </div>
                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-sec-sem">
                    Semester / Grade
                  </label>
                  <input
                    id="ms-sec-sem"
                    type="text"
                    className="field"
                    value={newSecSem}
                    onChange={(e) => setNewSecSem(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="ms-form-grid-2">
                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-sec-batches">
                    Lab Batches (comma-separated)
                  </label>
                  <input
                    id="ms-sec-batches"
                    type="text"
                    className="field"
                    value={newSecBatches}
                    onChange={(e) => setNewSecBatches(e.target.value)}
                    placeholder="B1, B2"
                    required
                  />
                </div>
                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-sec-thresh">
                    Attendance Threshold (%)
                  </label>
                  <input
                    id="ms-sec-thresh"
                    type="number"
                    min={1}
                    max={99}
                    className="field ms-tnum"
                    value={newSecThresholdPct}
                    onChange={(e) => setNewSecThresholdPct(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowAddSection(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={busyKey === 'create-section'}
                >
                  {busyKey === 'create-section' && (
                    <Loader2 size={14} className="animate-spin" aria-hidden />
                  )}
                  Create Section
                </button>
              </div>
            </form>
          )}

          {showAddMember && (
            <form className="ms-sub-well ms-form" onSubmit={(e) => void handleCreateMember(e)}>
              <h3 className="ms-panel-title" style={{ fontSize: '0.98rem' }}>
                Add Student, CR, or Faculty Member
              </h3>
              <div className="ms-form-grid-3">
                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-mem-name">
                    Full Name
                  </label>
                  <input
                    id="ms-mem-name"
                    type="text"
                    className="field"
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder="e.g. Ananya Verma"
                    required
                  />
                </div>
                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-mem-handle">
                    Email or Handle
                  </label>
                  <input
                    id="ms-mem-handle"
                    type="text"
                    className="field"
                    value={memberHandle}
                    onChange={(e) => setMemberHandle(e.target.value)}
                    placeholder="ananya@campus.edu"
                    required
                  />
                </div>
                <div className="ms-field-group">
                  <label className="label" htmlFor="ms-mem-role">
                    Role
                  </label>
                  <select
                    id="ms-mem-role"
                    className="field"
                    value={memberRole}
                    onChange={(e) => setMemberRole(e.target.value as UserRole)}
                  >
                    <option value="student">Student</option>
                    <option value="cr">Class Rep (CR)</option>
                    <option value="teacher">Teacher</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
              </div>
              {memberRole !== 'admin' && (
                <div className="ms-form-grid-3">
                  <div className="ms-field-group">
                    <label className="label" htmlFor="ms-mem-sec">
                      Section
                    </label>
                    <select
                      id="ms-mem-sec"
                      className="field"
                      value={memberSectionId}
                      onChange={(e) => setMemberSectionId(e.target.value)}
                    >
                      {sections.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="ms-field-group">
                    <label className="label" htmlFor="ms-mem-batch">
                      Lab Batch
                    </label>
                    <input
                      id="ms-mem-batch"
                      type="text"
                      className="field"
                      value={memberBatch}
                      onChange={(e) => setMemberBatch(e.target.value)}
                    />
                  </div>
                  <div className="ms-field-group">
                    <label className="label" htmlFor="ms-mem-roll">
                      Roll Number (Optional)
                    </label>
                    <input
                      id="ms-mem-roll"
                      type="text"
                      className="field ms-tnum"
                      value={memberRoll}
                      onChange={(e) => setMemberRoll(e.target.value)}
                      placeholder="e.g. 23AIML042"
                    />
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowAddMember(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={busyKey === 'create-member'}
                >
                  {busyKey === 'create-member' && (
                    <Loader2 size={14} className="animate-spin" aria-hidden />
                  )}
                  Add Member
                </button>
              </div>
            </form>
          )}

          <div className="ms-section-grid">
            {sections.map((sec) => {
              const isEditing = editingSecId === sec.id;
              const primaryCr = sec.primary_cr_user_id ? userById.get(sec.primary_cr_user_id) : undefined;
              const backupCr = sec.backup_cr_user_id ? userById.get(sec.backup_cr_user_id) : undefined;

              const candidates = users.filter(
                (u) =>
                  (u.section_id === sec.id && (u.role === 'student' || u.role === 'cr')) ||
                  u.id === sec.primary_cr_user_id ||
                  u.id === sec.backup_cr_user_id,
              );

              const draft = crDrafts[sec.id] ?? {
                primary: sec.primary_cr_user_id ?? '',
                backup: sec.backup_cr_user_id ?? '',
              };
              const crDirty =
                draft.primary !== (sec.primary_cr_user_id ?? '') ||
                draft.backup !== (sec.backup_cr_user_id ?? '');

              return (
                <article key={sec.id} className="ms-section-card">
                  <div className="ms-panel-head" style={{ alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span className="ms-section-badge" style={{ fontSize: '0.84rem', padding: '0.2rem 0.7rem' }}>
                        {sec.code}
                      </span>
                      <span className="badge ms-tnum">
                        {Math.round(sec.attendance_threshold * 100)}% Min Attendance
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '0.35rem' }}>
                      <button
                        type="button"
                        className="btn btn-icon btn-sm"
                        onClick={() => (isEditing ? setEditingSecId(null) : startEditSection(sec))}
                        aria-label={`Edit section ${sec.code}`}
                      >
                        <Edit3 size={14} aria-hidden />
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon btn-sm btn-danger"
                        disabled={busyKey === `del-sec-${sec.id}`}
                        onClick={() => void handleDeleteSection(sec)}
                        aria-label={`Delete section ${sec.code}`}
                      >
                        <Trash2 size={14} aria-hidden />
                      </button>
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="ms-sub-well ms-form">
                      <div className="ms-form-grid-2">
                        <div className="ms-field-group">
                          <label className="label" htmlFor={`edit-code-${sec.id}`}>
                            Code
                          </label>
                          <input
                            id={`edit-code-${sec.id}`}
                            className="field"
                            value={editSecCode}
                            onChange={(e) => setEditSecCode(e.target.value)}
                          />
                        </div>
                        <div className="ms-field-group">
                          <label className="label" htmlFor={`edit-dept-${sec.id}`}>
                            Department
                          </label>
                          <input
                            id={`edit-dept-${sec.id}`}
                            className="field"
                            value={editSecDept}
                            onChange={(e) => setEditSecDept(e.target.value)}
                          />
                        </div>
                      </div>
                      <div className="ms-form-grid-3">
                        <div className="ms-field-group">
                          <label className="label" htmlFor={`edit-sem-${sec.id}`}>
                            Semester
                          </label>
                          <input
                            id={`edit-sem-${sec.id}`}
                            className="field"
                            value={editSecSem}
                            onChange={(e) => setEditSecSem(e.target.value)}
                          />
                        </div>
                        <div className="ms-field-group">
                          <label className="label" htmlFor={`edit-batch-${sec.id}`}>
                            Batches
                          </label>
                          <input
                            id={`edit-batch-${sec.id}`}
                            className="field"
                            value={editSecBatches}
                            onChange={(e) => setEditSecBatches(e.target.value)}
                          />
                        </div>
                        <div className="ms-field-group">
                          <label className="label" htmlFor={`edit-thresh-${sec.id}`}>
                            Threshold %
                          </label>
                          <input
                            id={`edit-thresh-${sec.id}`}
                            type="number"
                            min={1}
                            max={99}
                            className="field ms-tnum"
                            value={editSecThresholdPct}
                            onChange={(e) => setEditSecThresholdPct(e.target.value)}
                          />
                        </div>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.45rem' }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setEditingSecId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={busyKey === `edit-sec-${sec.id}`}
                          onClick={() => void handleSaveSectionEdit(sec)}
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'grid', gap: '0.35rem', fontSize: '0.86rem' }}>
                      <div style={{ color: 'var(--ink)' }}>
                        <strong>{sec.department}</strong> · {sec.semester_or_grade}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
                        <span style={{ color: 'var(--ink-muted)' }}>Batches:</span>
                        {sec.batches.map((b) => (
                          <span key={b} className="badge">
                            {b}
                          </span>
                        ))}
                      </div>
                      <div style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                        Primary CR: <strong style={{ color: 'var(--ink)' }}>{primaryCr?.name ?? 'Unassigned'}</strong> ·
                        Backup CR: <strong style={{ color: 'var(--ink)' }}>{backupCr?.name ?? 'Unassigned'}</strong>
                      </div>
                    </div>
                  )}

                  {/* Appoint Primary CR & Backup CR */}
                  <div className="ms-sub-well" style={{ display: 'grid', gap: '0.65rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                      <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                        <Award size={12} aria-hidden />
                        Appoint Class Representatives
                      </span>
                      <span className="eyebrow ms-tnum">{candidates.length} eligible</span>
                    </div>

                    <div className="ms-cr-grid">
                      <div className="ms-field-group">
                        <label className="label" htmlFor={`primary-cr-${sec.id}`}>
                          Primary CR
                        </label>
                        <select
                          id={`primary-cr-${sec.id}`}
                          className="field"
                          value={draft.primary}
                          onChange={(e) =>
                            setCrDrafts((prev) => ({
                              ...prev,
                              [sec.id]: { primary: e.target.value, backup: draft.backup },
                            }))
                          }
                        >
                          <option value="">None</option>
                          {candidates.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} {u.roll_number ? `(${u.roll_number})` : ''} [{u.role.toUpperCase()}]
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="ms-field-group">
                        <label className="label" htmlFor={`backup-cr-${sec.id}`}>
                          Backup CR
                        </label>
                        <select
                          id={`backup-cr-${sec.id}`}
                          className="field"
                          value={draft.backup}
                          onChange={(e) =>
                            setCrDrafts((prev) => ({
                              ...prev,
                              [sec.id]: { primary: draft.primary, backup: e.target.value },
                            }))
                          }
                        >
                          <option value="">None</option>
                          {candidates.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.name} {u.roll_number ? `(${u.roll_number})` : ''} [{u.role.toUpperCase()}]
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {crDirty && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          disabled={busyKey === `cr-${sec.id}`}
                          onClick={() => void handleAppointCrs(sec)}
                        >
                          {busyKey === `cr-${sec.id}` ? (
                            <Loader2 size={14} className="animate-spin" aria-hidden />
                          ) : (
                            <Check size={14} aria-hidden />
                          )}
                          Appoint CRs
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: CAMPUS HOLIDAYS & EXAMS */}
      {subTab === 'events' && (
        <div className="ms-swap-columns">
          <form className="ms-sub-well ms-form" onSubmit={(e) => void handleCreateGlobalEvent(e)}>
            <div>
              <span className="eyebrow">Scope: Campus Global</span>
              <h3 className="ms-panel-title" style={{ marginTop: '0.15rem' }}>
                Publish Holiday or Exam
              </h3>
            </div>

            <div className="ms-field-group">
              <label className="label" htmlFor="ms-ev-title">
                Event Title
              </label>
              <input
                id="ms-ev-title"
                type="text"
                className="field"
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                placeholder="e.g. Mid-Semester Examinations"
                required
              />
            </div>

            <div className="ms-form-grid-2">
              <div className="ms-field-group">
                <label className="label" htmlFor="ms-ev-type">
                  Event Type
                </label>
                <select
                  id="ms-ev-type"
                  className="field"
                  value={evType}
                  onChange={(e) => {
                    const next = e.target.value as GlobalEventType;
                    setEvType(next);
                    if (next === 'holiday') setEvExcludesAtt(true);
                  }}
                >
                  <option value="holiday">Holiday</option>
                  <option value="exam">Exam</option>
                  <option value="fest">Campus Fest</option>
                  <option value="cultural">Cultural</option>
                </select>
              </div>

              <div className="ms-field-group">
                <label className="label" htmlFor="ms-ev-theme">
                  Cultural Theme Tag
                </label>
                <select
                  id="ms-ev-theme"
                  className="field"
                  value={evTheme}
                  onChange={(e) => setEvTheme(e.target.value as '' | CulturalThemeTag)}
                >
                  {CULTURAL_THEME_OPTIONS.map((opt) => (
                    <option key={opt.value || 'none'} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="ms-form-grid-2">
              <div className="ms-field-group">
                <label className="label" htmlFor="ms-ev-start">
                  Start Date
                </label>
                <input
                  id="ms-ev-start"
                  type="date"
                  className="field ms-tnum"
                  value={evStartDate}
                  onChange={(e) => setEvStartDate(e.target.value)}
                  required
                />
              </div>

              <div className="ms-field-group">
                <label className="label" htmlFor="ms-ev-end">
                  End Date
                </label>
                <input
                  id="ms-ev-end"
                  type="date"
                  className="field ms-tnum"
                  value={evEndDate}
                  onChange={(e) => setEvEndDate(e.target.value)}
                  required
                />
              </div>
            </div>

            <label className="ms-checkbox-row">
              <input
                type="checkbox"
                checked={evType === 'holiday' ? true : evExcludesAtt}
                disabled={evType === 'holiday'}
                onChange={(e) => setEvExcludesAtt(e.target.checked)}
              />
              <span>
                Excludes attendance sessions {evType === 'holiday' ? '(automatic for holidays)' : ''}
              </span>
            </label>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={busyKey === 'create-event' || !evTitle.trim()}
            >
              {busyKey === 'create-event' ? (
                <Loader2 size={15} className="animate-spin" aria-hidden />
              ) : (
                <CalendarPlus size={15} aria-hidden />
              )}
              Publish Campus Event
            </button>
          </form>

          <div style={{ display: 'grid', gap: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 className="ms-panel-title" style={{ fontSize: '1rem' }}>
                Published Campus Events
              </h3>
              <span className="badge ms-tnum">{globalEvents.length}</span>
            </div>

            {globalEvents.length === 0 ? (
              <div className="ms-empty">
                <span>No campus-global holidays or exams published yet.</span>
              </div>
            ) : (
              <div className="ms-event-list">
                {globalEvents.map((ev) => (
                  <article key={ev.id} className="ms-row-card">
                    <div className="ms-row-main">
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
                        <span
                          className={`badge ${
                            ev.event_type === 'holiday'
                              ? 'badge-shifted'
                              : ev.event_type === 'exam'
                                ? 'badge-cancelled'
                                : 'badge-verified'
                          }`}
                        >
                          {ev.event_type}
                        </span>
                        {ev.cultural_theme_tag && (
                          <span className="badge">
                            <Sparkles size={11} aria-hidden />
                            {ev.cultural_theme_tag.replace(/_/g, ' ')}
                          </span>
                        )}
                        {ev.excludes_attendance && (
                          <span className="badge badge-live">Excludes Attendance</span>
                        )}
                      </div>
                      <strong style={{ fontSize: '0.96rem', color: 'var(--ink)' }}>{ev.title}</strong>
                      <span className="ms-tnum" style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                        {formatDatePart(ev.start_datetime)}
                        {formatDatePart(ev.end_datetime) !== formatDatePart(ev.start_datetime)
                          ? ` → ${formatDatePart(ev.end_datetime)}`
                          : ''}
                      </span>
                    </div>

                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      disabled={busyKey === `del-ev-${ev.id}`}
                      onClick={() => void handleDeleteGlobalEvent(ev)}
                    >
                      <Trash2 size={14} aria-hidden />
                      Delete
                    </button>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: CAMPUS AUDIT & UNDO */}
      {subTab === 'audit' && (
        <div style={{ display: 'grid', gap: '0.85rem' }}>
          <div className="ms-filter-row">
            <span className="eyebrow ms-tnum">
              Latest {auditItems.length} Campus Audit Mutations
            </span>
          </div>

          {auditItems.length === 0 ? (
            <div className="ms-empty">
              <History size={22} aria-hidden />
              <span>No audit mutations recorded yet.</span>
            </div>
          ) : (
            <div className="ms-audit-list">
              {auditItems.map((item) => {
                const isUndone = Boolean(item.undone_at);
                const actor = userById.get(item.actor_id);
                return (
                  <article key={item.id} className="ms-row-card">
                    <div className="ms-row-main">
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', alignItems: 'center' }}>
                        <span
                          className={`badge ${
                            item.operation === 'delete'
                              ? 'badge-cancelled'
                              : item.operation === 'append'
                                ? 'badge-live'
                                : 'badge-shifted'
                          }`}
                        >
                          {OP_LABEL[item.operation] ?? item.operation}
                        </span>
                        <span className="badge">{item.entity_type.replace(/_/g, ' ')}</span>
                        <span className="badge">{item.actor_role}</span>
                        {isUndone && <span className="badge badge-pending">Undone</span>}
                      </div>
                      <div style={{ fontSize: '0.86rem', color: 'var(--ink)' }}>
                        <strong>{actor?.name ?? item.actor_id}</strong>{' '}
                        <span style={{ color: 'var(--ink-muted)' }}>
                          · Entity <span className="mono ms-tnum">{item.entity_id}</span>
                        </span>
                      </div>
                      <span className="ms-tnum" style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                        {formatAuditTimestamp(item.created_at)}
                        {item.undone_at ? ` · Undone ${formatAuditTimestamp(item.undone_at)}` : ''}
                      </span>
                    </div>

                    {!isUndone ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busyKey === `undo-${item.id}`}
                        onClick={() => void handleUndoAudit(item)}
                      >
                        {busyKey === `undo-${item.id}` ? (
                          <Loader2 size={14} className="animate-spin" aria-hidden />
                        ) : (
                          <Undo2 size={14} aria-hidden />
                        )}
                        Undo
                      </button>
                    ) : (
                      <span className="eyebrow">Restored</span>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
