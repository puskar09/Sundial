import { History, Plus, Trash2, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../../lib/api';
import {
  WEEK_DAYS,
  errorMessage,
  type MutationAuditLogDTO,
  type SectionDTO,
  type SubjectDTO,
  type TimetableSlotDTO,
  type UserDTO,
  type UserRole,
} from '../../lib/types';

export interface CrudUndoDrawerProps {
  isOpen: boolean;
  initialTab?: 'slot' | 'section' | 'history';
  editingSlot: TimetableSlotDTO | null;
  onClose: () => void;
  actorRole: UserRole;
  activeSection: SectionDTO | null;
  sections: SectionDTO[];
  subjects: SubjectDTO[];
  teachers: UserDTO[];
  onMutated: (undo: { actionId: string; label: string } | null) => Promise<void> | void;
}

type TabId = 'slot' | 'section' | 'history';

const OP_VERB: Record<string, string> = {
  append: 'Added',
  update: 'Edited',
  delete: 'Deleted',
  override: 'Overrode',
};

export function CrudUndoDrawer({
  isOpen,
  initialTab = 'slot',
  editingSlot,
  onClose,
  actorRole,
  activeSection,
  sections,
  subjects,
  teachers,
  onMutated,
}: CrudUndoDrawerProps) {
  const [tab, setTab] = useState<TabId>(initialTab);

  // Slot form state
  const [slotSubjectId, setSlotSubjectId] = useState('');
  const [slotTeacherId, setSlotTeacherId] = useState('');
  const [slotDow, setSlotDow] = useState(1);
  const [slotStart, setSlotStart] = useState('09:00');
  const [slotEnd, setSlotEnd] = useState('10:00');
  const [slotRoom, setSlotRoom] = useState('C-304');
  const [slotBatch, setSlotBatch] = useState('ALL');

  // Section form state (create or edit activeSection)
  const [secMode, setSecMode] = useState<'create' | 'edit'>('create');
  const [secCode, setSecCode] = useState('');
  const [secDept, setSecDept] = useState('AIML');
  const [secSem, setSecSem] = useState('Sem 5');
  const [secBatches, setSecBatches] = useState('B1, B2');

  // Audit history
  const [auditItems, setAuditItems] = useState<MutationAuditLogDTO[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAudit = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const res = await api.recentAudit(30);
      setAuditItems(res.actions);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setTab(editingSlot ? 'slot' : initialTab);
    if (editingSlot) {
      setSlotSubjectId(editingSlot.subject_id);
      setSlotTeacherId(editingSlot.teacher_id ?? '');
      setSlotDow(editingSlot.day_of_week);
      setSlotStart(editingSlot.start_time);
      setSlotEnd(editingSlot.end_time);
      setSlotRoom(editingSlot.room);
      setSlotBatch(editingSlot.lab_batch);
    } else {
      const firstSub = subjects[0];
      setSlotSubjectId(firstSub?.id ?? '');
      setSlotTeacherId(firstSub?.teacher_id ?? teachers[0]?.id ?? '');
      setSlotDow(1);
      setSlotStart('09:00');
      setSlotEnd('10:00');
      setSlotRoom('C-304');
      setSlotBatch('ALL');
    }
    if (activeSection) {
      setSecCode(secMode === 'edit' ? activeSection.code : '');
      setSecDept(activeSection.department);
      setSecSem(activeSection.semester_or_grade);
      setSecBatches(activeSection.batches.join(', '));
    }
    void loadAudit();
  }, [isOpen, initialTab, editingSlot, subjects, teachers, activeSection, secMode, loadAudit]);

  if (!isOpen) return null;

  const isPrivileged = actorRole === 'teacher' || actorRole === 'admin';
  const batches = ['ALL', ...(activeSection?.batches ?? ['B1', 'B2'])];

  async function saveSlot(e: FormEvent) {
    e.preventDefault();
    if (!activeSection) return;
    setBusy(true);
    setError(null);
    try {
      const clash = await api.checkConflicts({
        exclude_slot_id: editingSlot?.id,
        section_id: activeSection.id,
        teacher_id: slotTeacherId || null,
        day_of_week: slotDow,
        start_time: slotStart,
        end_time: slotEnd,
        room: slotRoom.trim(),
        lab_batch: slotBatch,
      });
      if (clash.has_conflicts) {
        const first = clash.conflicts[0];
        setError(
          `Schedule conflict (${first?.type.replace(/_/g, ' ')}): overlaps ${first?.start_time}–${first?.end_time} in ${first?.room}.`,
        );
        setBusy(false);
        return;
      }

      if (editingSlot) {
        const res = await api.updateSlot(editingSlot.id, {
          subject_id: slotSubjectId,
          teacher_id: slotTeacherId || null,
          day_of_week: slotDow,
          start_time: slotStart,
          end_time: slotEnd,
          room: slotRoom.trim(),
          lab_batch: slotBatch,
        });
        await onMutated({ actionId: res.action_id, label: 'Updated class slot' });
      } else {
        const res = await api.createSlot({
          section_id: activeSection.id,
          subject_id: slotSubjectId,
          teacher_id: slotTeacherId || null,
          day_of_week: slotDow,
          start_time: slotStart,
          end_time: slotEnd,
          room: slotRoom.trim(),
          lab_batch: slotBatch,
          source: 'manual',
        });
        await onMutated({ actionId: res.action_id, label: 'Added class slot' });
      }
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteEditingSlot() {
    if (!editingSlot) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.deleteSlot(editingSlot.id);
      await onMutated({ actionId: res.action_id, label: 'Deleted class slot' });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveSection(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const batchList = secBatches
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (secMode === 'edit' && activeSection) {
        const res = await api.updateSection(activeSection.id, {
          code: secCode.trim().toUpperCase(),
          department: secDept.trim(),
          semester_or_grade: secSem.trim(),
          batches: batchList.length > 0 ? batchList : ['B1', 'B2'],
        });
        await onMutated({ actionId: res.action_id, label: `Updated section ${res.section.code}` });
      } else {
        const res = await api.createSection({
          code: secCode.trim().toUpperCase(),
          department: secDept.trim(),
          semester_or_grade: secSem.trim(),
          batches: batchList.length > 0 ? batchList : ['B1', 'B2'],
        });
        await onMutated({ actionId: res.action_id, label: `Added section ${res.section.code}` });
      }
      await loadAudit();
      setTab('history');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteSection(sec: SectionDTO) {
    setBusy(true);
    setError(null);
    try {
      const res = await api.deleteSection(sec.id);
      await onMutated({ actionId: res.action_id, label: `Deleted section ${sec.code}` });
      await loadAudit();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function undoOne(actionId: string) {
    setBusy(true);
    setError(null);
    try {
      await api.undoAction(actionId);
      await onMutated(null);
      await loadAudit();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="sheet" role="dialog" aria-modal="true" aria-labelledby="crud-drawer-title">
        <header
          style={{
            padding: '1.25rem 1.5rem',
            borderBottom: '1px solid var(--glass-border)',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '0.75rem',
          }}
        >
          <div>
            <p className="eyebrow">Ledger & Undo Stack</p>
            <h2 id="crud-drawer-title" style={{ fontSize: '1.25rem', marginTop: '0.15rem' }}>
              {editingSlot ? 'Edit Class Slot' : 'Schedule CRUD & History'}
            </h2>
          </div>
          <button type="button" className="btn btn-quiet btn-icon btn-sm" onClick={onClose} aria-label="Close">
            <X size={17} />
          </button>
        </header>

        <div
          role="tablist"
          aria-label="Manage schedule"
          style={{
            display: 'flex',
            gap: '0.4rem',
            padding: '0.75rem 1.5rem',
            borderBottom: '1px solid var(--glass-border)',
            background: 'var(--glass-bg-sunk)',
          }}
        >
          {isPrivileged ? (
            <>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'slot'}
                className={`btn btn-sm ${tab === 'slot' ? 'btn-primary' : 'btn-quiet'}`}
                onClick={() => setTab('slot')}
              >
                {editingSlot ? 'Edit Slot' : 'Add Slot'}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'section'}
                className={`btn btn-sm ${tab === 'section' ? 'btn-primary' : 'btn-quiet'}`}
                onClick={() => setTab('section')}
              >
                Sections
              </button>
            </>
          ) : null}
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'history'}
            className={`btn btn-sm ${tab === 'history' ? 'btn-primary' : 'btn-quiet'}`}
            onClick={() => setTab('history')}
          >
            <History size={13} aria-hidden />
            Undo History
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '1.35rem 1.5rem', display: 'grid', gap: '1.1rem', alignContent: 'start' }}>
          {error ? (
            <div
              role="alert"
              style={{
                padding: '0.7rem 0.85rem',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--cancelled-soft)',
                color: 'var(--cancelled-ink)',
                fontSize: '0.84rem',
              }}
            >
              {error}
            </div>
          ) : null}

          {tab === 'slot' && isPrivileged ? (
            <form onSubmit={saveSlot} style={{ display: 'grid', gap: '0.85rem' }}>
              <div>
                <label className="label" htmlFor="crud-subject">
                  Subject
                </label>
                <select
                  id="crud-subject"
                  className="field"
                  value={slotSubjectId}
                  onChange={(e) => setSlotSubjectId(e.target.value)}
                  required
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name} ({s.session_type})
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.7rem' }}>
                <div>
                  <label className="label" htmlFor="crud-day">
                    Day
                  </label>
                  <select
                    id="crud-day"
                    className="field"
                    value={slotDow}
                    onChange={(e) => setSlotDow(Number(e.target.value))}
                  >
                    {WEEK_DAYS.map((d) => (
                      <option key={d.dow} value={d.dow}>
                        {d.long}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="crud-batch">
                    Lab Batch
                  </label>
                  <select
                    id="crud-batch"
                    className="field mono"
                    value={slotBatch}
                    onChange={(e) => setSlotBatch(e.target.value)}
                  >
                    {batches.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.7rem' }}>
                <div>
                  <label className="label" htmlFor="crud-start">
                    Start
                  </label>
                  <input
                    id="crud-start"
                    type="time"
                    className="field mono"
                    value={slotStart}
                    onChange={(e) => setSlotStart(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="label" htmlFor="crud-end">
                    End
                  </label>
                  <input
                    id="crud-end"
                    type="time"
                    className="field mono"
                    value={slotEnd}
                    onChange={(e) => setSlotEnd(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.7rem' }}>
                <div>
                  <label className="label" htmlFor="crud-room">
                    Room / Lab
                  </label>
                  <input
                    id="crud-room"
                    className="field mono"
                    value={slotRoom}
                    onChange={(e) => setSlotRoom(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="label" htmlFor="crud-teacher">
                    Faculty
                  </label>
                  <select
                    id="crud-teacher"
                    className="field"
                    value={slotTeacherId}
                    onChange={(e) => setSlotTeacherId(e.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.6rem', marginTop: '0.4rem' }}>
                {editingSlot ? (
                  <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void deleteEditingSlot()}>
                    <Trash2 size={14} aria-hidden />
                    Delete Slot
                  </button>
                ) : (
                  <span />
                )}
                <button type="submit" className="btn btn-primary" disabled={busy || !slotSubjectId}>
                  {busy ? 'Saving…' : editingSlot ? 'Save Changes' : 'Append Slot'}
                </button>
              </div>
            </form>
          ) : null}

          {tab === 'section' && isPrivileged ? (
            <div style={{ display: 'grid', gap: '1.15rem' }}>
              <div style={{ display: 'flex', gap: '0.4rem' }}>
                <button
                  type="button"
                  className={`btn btn-sm ${secMode === 'create' ? 'btn-primary' : ''}`}
                  onClick={() => {
                    setSecMode('create');
                    setSecCode('');
                  }}
                >
                  <Plus size={13} aria-hidden />
                  New Section
                </button>
                {activeSection ? (
                  <button
                    type="button"
                    className={`btn btn-sm ${secMode === 'edit' ? 'btn-primary' : ''}`}
                    onClick={() => {
                      setSecMode('edit');
                      setSecCode(activeSection.code);
                      setSecDept(activeSection.department);
                      setSecSem(activeSection.semester_or_grade);
                      setSecBatches(activeSection.batches.join(', '));
                    }}
                  >
                    Edit {activeSection.code}
                  </button>
                ) : null}
              </div>

              <form onSubmit={saveSection} style={{ display: 'grid', gap: '0.75rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.7rem' }}>
                  <div>
                    <label className="label" htmlFor="sec-code">
                      Section Code
                    </label>
                    <input
                      id="sec-code"
                      className="field mono"
                      value={secCode}
                      onChange={(e) => setSecCode(e.target.value)}
                      placeholder="e.g. AIMLD"
                      required
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="sec-dept">
                      Department
                    </label>
                    <input
                      id="sec-dept"
                      className="field"
                      value={secDept}
                      onChange={(e) => setSecDept(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.7rem' }}>
                  <div>
                    <label className="label" htmlFor="sec-sem">
                      Semester / Grade
                    </label>
                    <input
                      id="sec-sem"
                      className="field"
                      value={secSem}
                      onChange={(e) => setSecSem(e.target.value)}
                      required
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="sec-batches">
                      Batches (comma)
                    </label>
                    <input
                      id="sec-batches"
                      className="field mono"
                      value={secBatches}
                      onChange={(e) => setSecBatches(e.target.value)}
                      required
                    />
                  </div>
                </div>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Saving…' : secMode === 'edit' ? 'Update Section' : 'Append Section'}
                </button>
              </form>

              {actorRole === 'admin' ? (
                <div style={{ borderTop: '1px solid var(--line)', paddingTop: '0.9rem', display: 'grid', gap: '0.45rem' }}>
                  <p className="eyebrow">All Active Sections ({sections.length})</p>
                  {sections.map((s) => (
                    <div
                      key={s.id}
                      className="well"
                      style={{
                        padding: '0.5rem 0.7rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.5rem',
                      }}
                    >
                      <div>
                        <span className="mono" style={{ fontWeight: 600 }}>
                          {s.code}
                        </span>{' '}
                        <span style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                          {s.department} · {s.batches.join('/')}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        className="btn btn-sm btn-danger"
                        onClick={() => void deleteSection(s)}
                      >
                        Delete
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {tab === 'history' ? (
            <div style={{ display: 'grid', gap: '0.6rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <p className="eyebrow">Recent Changes ({auditItems.length})</p>
                <button type="button" className="btn btn-sm btn-quiet" onClick={() => void loadAudit()} disabled={loadingAudit}>
                  {loadingAudit ? 'Refreshing…' : 'Refresh'}
                </button>
              </div>
              {auditItems.length === 0 ? (
                <p style={{ fontSize: '0.875rem', color: 'var(--ink-muted)' }}>No recorded mutations yet.</p>
              ) : (
                auditItems.map((entry) => {
                  const undone = Boolean(entry.undone_at);
                  return (
                    <div
                      key={entry.id}
                      className="card"
                      style={{
                        padding: '0.7rem 0.85rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.65rem',
                        opacity: undone ? 0.58 : 1,
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <p style={{ fontSize: '0.86rem', fontWeight: 600 }}>
                          {OP_VERB[entry.operation] ?? entry.operation}{' '}
                          <span className="mono" style={{ fontSize: '0.8rem' }}>
                            {entry.entity_type.replace(/_/g, ' ')}
                          </span>
                        </p>
                        <p className="mono" style={{ fontSize: '0.73rem', color: 'var(--ink-muted)' }}>
                          {entry.actor_role.toUpperCase()} · {new Date(entry.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          {undone ? ' · Undone' : ''}
                        </p>
                      </div>
                      {!undone ? (
                        <button
                          type="button"
                          disabled={busy}
                          className="btn btn-sm"
                          onClick={() => void undoOne(entry.id)}
                        >
                          <Undo2 size={13} aria-hidden />
                          Undo
                        </button>
                      ) : (
                        <span className="badge">Reverted</span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
}
