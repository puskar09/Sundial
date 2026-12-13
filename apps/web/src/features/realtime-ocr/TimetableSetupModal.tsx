import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react';
import {
  ApiError,
  DAYS,
  addMinutes,
  apiRequest,
  errorMessage,
  isValidRange,
  toMinutes,
} from './api';
import { DialogShell, Spinner, useRoStyles } from './ui';

export interface TimetableSetupSubject {
  id: string;
  code: string;
  name: string;
  teacher_id: string | null;
  session_type: string;
}

export interface TimetableSetupModalProps {
  isOpen: boolean;
  onClose: () => void;
  sectionId: string;
  sectionCode: string;
  subjects: TimetableSetupSubject[];
  teachers: Array<{ id: string; name: string }>;
  batches: string[];
  canSeed: boolean;
  actorRole?: 'student' | 'cr' | 'teacher' | 'admin';
  studentPersonalImport?: boolean;
  defaultToUpload?: boolean;
  token: string;
  simulatedTime?: string | null;
  onCommitted: (summary: {
    count: number;
    actionIds?: string[];
    section?: { id: string; code: string };
    user?: unknown;
  }) => void;
}

interface ConflictItem {
  type: 'section_batch_clash' | 'teacher_clash' | 'room_clash';
  conflicting_slot_id: string;
  start_time: string;
  end_time: string;
  room: string;
  message: string;
}

interface DraftSlotWire {
  temp_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  subject_name: string;
  subject_code_hint: string | null;
  room: string;
  teacher_hint: string | null;
  lab_batch: string;
  session_type: string;
  confidence: number;
  low_confidence: boolean;
  raw_text: string;
}

interface TableMetadataWire {
  institution: string | null;
  section_code: string | null;
  default_room: string | null;
  columns_detected: number;
}

interface ParseUploadResult {
  filename: string;
  parser_mode: string;
  agent_engine?: 'gemini_vision' | 'local_2d_ocr';
  agent_trace?: string[];
  agent_adjustments?: string[];
  table_metadata?: TableMetadataWire;
  needs_vision_key?: boolean;
  draft_slots: DraftSlotWire[];
  warnings: string[];
}

const GEMINI_KEY_STORAGE = 'sundial.vision.geminiKey';

const LOW_CONFIDENCE = 0.75;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const SESSION_TYPES = ['lecture', 'lab', 'tutorial', 'period'] as const;
const CONFLICT_LABEL: Record<ConflictItem['type'], string> = {
  section_batch_clash: 'Section clash',
  teacher_clash: 'Teacher clash',
  room_clash: 'Room clash',
};
const SAMPLE_TEXT = `Monday
09:00-10:00 Operating Systems Room 301
10:00-11:00 Database Systems Room 302
Tuesday
09:00-10:00 Machine Learning Room 301
14:00-16:00 OS Lab Lab-2
Wednesday
11:00-12:00 Database Systems Room 302`;

type TabId = 'builder' | 'upload';

export function TimetableSetupModal(props: TimetableSetupModalProps): ReactNode {
  const {
    isOpen,
    onClose,
    sectionCode,
    canSeed,
    actorRole,
    studentPersonalImport,
    defaultToUpload = true,
    simulatedTime,
  } = props;
  useRoStyles();
  const [tab, setTab] = useState<TabId>(defaultToUpload ? 'upload' : 'builder');
  const [session, setSession] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSession((s) => s + 1);
      setTab(defaultToUpload ? 'upload' : 'builder');
    }
  }, [isOpen, defaultToUpload]);

  const tabs: Array<{ id: TabId; label: string }> = [
    { id: 'upload', label: '1 · Upload Timetable (PDF / PNG)' },
    { id: 'builder', label: '2 · Manual Slot Builder' },
  ];

  const roleHeading =
    actorRole === 'admin'
      ? `Upload Timetable · ${sectionCode} (Admin)`
      : actorRole === 'teacher'
        ? `Upload Timetable · ${sectionCode} (Faculty)`
        : actorRole === 'cr'
          ? `Upload Timetable · ${sectionCode} (Class Rep)`
          : 'Upload Your Timetable (PDF / PNG)';

  return (
    <DialogShell
      open={isOpen}
      onClose={onClose}
      variant="modal"
      closeDisabled={busy}
      title={roleHeading}
      subtitle={
        <>
          {studentPersonalImport
            ? 'Upload any PDF or PNG timetable — Sundial’s parsing agent extracts every slot and saves it directly to your personal timetable.'
            : `Upload a PDF or PNG timetable for ${sectionCode} — review the agent’s extracted rows and commit straight to the database.`}
          {simulatedTime ? (
            <span className="ro-badge ro-badge--info ro-num" style={{ marginLeft: 8 }}>
              Demo clock {simulatedTime}
            </span>
          ) : null}
        </>
      }
    >
      <div className="ro-tabs" role="tablist" aria-label="Timetable setup method">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`ro-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`ro-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className="ro-tab"
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                e.preventDefault();
                setTab((cur) => (cur === 'builder' ? 'upload' : 'builder'));
              }
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      {!canSeed ? (
        <div style={{ padding: '12px 20px 0' }}>
          <div className="ro-alert ro-alert--warn" role="status">
            Your role can’t seed this section’s timetable right now. You can explore the tools, but saving is disabled.
          </div>
        </div>
      ) : null}
      {tab === 'builder' ? (
        <div role="tabpanel" id="ro-panel-builder" aria-labelledby="ro-tab-builder" style={panelStyle}>
          <SlotBuilder key={`b${session}`} {...props} onBusyChange={setBusy} />
        </div>
      ) : (
        <div role="tabpanel" id="ro-panel-upload" aria-labelledby="ro-tab-upload" style={panelStyle}>
          <UploadDraft
            key={`u${session}`}
            {...props}
            onBusyChange={setBusy}
            onSwitchToBuilder={() => setTab('builder')}
          />
        </div>
      )}
    </DialogShell>
  );
}

const panelStyle = { display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' } as const;

type InnerProps = TimetableSetupModalProps & { onBusyChange: (busy: boolean) => void };

/* ───────────────────────── Tab 1 — Structured Slot Builder ───────────────────────── */

function SlotBuilder(props: InnerProps): ReactNode {
  const { sectionId, subjects, teachers, batches, canSeed, token, simulatedTime, onClose, onCommitted, onBusyChange } = props;

  const [subjectId, setSubjectId] = useState(subjects[0]?.id ?? '');
  const [teacherId, setTeacherId] = useState(subjects[0]?.teacher_id ?? '');
  const [day, setDay] = useState(1);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('10:00');
  const [room, setRoom] = useState('');
  const [labBatch, setLabBatch] = useState('ALL');
  const [conflicts, setConflicts] = useState<ConflictItem[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => onBusyChange(saving), [saving, onBusyChange]);

  const subject = useMemo(() => subjects.find((s) => s.id === subjectId) ?? null, [subjects, subjectId]);
  const effectiveTeacher = teacherId || subject?.teacher_id || null;
  const rangeOk = isValidRange(start, end);
  const roomTrim = room.trim();
  const formValid = Boolean(subject) && rangeOk && roomTrim.length > 0;
  const batchOptions = useMemo(() => ['ALL', ...batches.filter((b) => b !== 'ALL')], [batches]);

  useEffect(() => {
    setConflicts(null);
    setCheckError(null);
    if (!formValid) {
      setChecking(false);
      return undefined;
    }
    let cancelled = false;
    setChecking(true);
    const timer = setTimeout(async () => {
      try {
        const result = await apiRequest<{ has_conflicts: boolean; conflicts: ConflictItem[] }>(
          '/api/timetables/check-conflicts',
          {
            token,
            simulatedTime,
            json: {
              section_id: sectionId,
              teacher_id: effectiveTeacher,
              day_of_week: day,
              start_time: start,
              end_time: end,
              room: roomTrim,
              lab_batch: labBatch,
            },
          },
        );
        if (cancelled) return;
        setConflicts(result.conflicts ?? []);
        setChecking(false);
      } catch (err) {
        if (cancelled) return;
        setCheckError(errorMessage(err));
        setChecking(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [formValid, token, sectionId, effectiveTeacher, day, start, end, roomTrim, labBatch, refreshTick]);

  function onSubjectChange(id: string): void {
    setSubjectId(id);
    const next = subjects.find((s) => s.id === id);
    setTeacherId(next?.teacher_id ?? '');
    if (next?.session_type === 'lab' && labBatch === 'ALL' && batches[0]) setLabBatch(batches[0]);
  }

  async function save(): Promise<void> {
    if (!formValid || !subject) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await apiRequest<{ slot: { id: string }; action_id?: string }>('/api/timetables/slots', {
        token,
        simulatedTime,
        json: {
          section_id: sectionId,
          subject_id: subject.id,
          teacher_id: effectiveTeacher,
          day_of_week: day,
          start_time: start,
          end_time: end,
          room: roomTrim,
          lab_batch: labBatch,
          source: 'manual',
        },
      });
      onCommitted({ count: 1, actionIds: res.action_id ? [res.action_id] : undefined });
      setSavedCount((n) => n + 1);
      // Roll the form forward by one period so building a day is a rapid sequence.
      const span = toMinutes(end) - toMinutes(start);
      setStart(end);
      setEnd(addMinutes(end, span));
      setRefreshTick((n) => n + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const body = err.body as { conflicts?: ConflictItem[] } | null;
        setConflicts(body?.conflicts ?? []);
      }
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const hasConflicts = (conflicts?.length ?? 0) > 0;
  const noSubjects = subjects.length === 0;

  return (
    <>
      <div className="ro-panel-body">
        {noSubjects ? (
          <div className="ro-alert ro-alert--info" role="status">
            This section has no subjects yet. Use <strong>PDF / Image Upload</strong> — subjects are created from the
            draft on commit.
          </div>
        ) : null}

        <div className="ro-grid-2">
          <Field label="Subject" htmlFor="ro-sb-subject">
            <select
              id="ro-sb-subject"
              className="ro-select"
              value={subjectId}
              onChange={(e) => onSubjectChange(e.target.value)}
              disabled={noSubjects}
              data-autofocus
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name} ({s.session_type})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Teacher" htmlFor="ro-sb-teacher">
            <select
              id="ro-sb-teacher"
              className="ro-select"
              value={teacherId}
              onChange={(e) => setTeacherId(e.target.value)}
            >
              <option value="">{subject?.teacher_id ? 'Subject’s assigned teacher' : 'Unassigned'}</option>
              {teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="ro-field">
          <span className="ro-label" id="ro-sb-day-label">
            Day
          </span>
          <div className="ro-row" role="radiogroup" aria-labelledby="ro-sb-day-label">
            {DAYS.map((d) => (
              <button
                key={d.value}
                type="button"
                role="radio"
                aria-checked={day === d.value}
                aria-label={d.long}
                className={`ro-btn ro-btn--sm ${day === d.value ? 'ro-btn--primary' : ''}`}
                onClick={() => setDay(d.value)}
              >
                {d.short}
              </button>
            ))}
          </div>
        </div>

        <div className="ro-grid-3">
          <Field label="Start" htmlFor="ro-sb-start">
            <input
              id="ro-sb-start"
              type="time"
              className="ro-input"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              aria-invalid={!rangeOk}
            />
          </Field>
          <Field label="End" htmlFor="ro-sb-end">
            <input
              id="ro-sb-end"
              type="time"
              className="ro-input"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              aria-invalid={!rangeOk}
            />
          </Field>
          <Field label="Room" htmlFor="ro-sb-room">
            <input
              id="ro-sb-room"
              className="ro-input"
              value={room}
              maxLength={64}
              placeholder="e.g. 301 or Lab-2"
              onChange={(e) => setRoom(e.target.value)}
            />
          </Field>
        </div>
        {!rangeOk ? (
          <div className="ro-alert ro-alert--bad" role="alert">
            End time must be later than start time.
          </div>
        ) : null}

        <Field label="Lab batch" htmlFor="ro-sb-batch">
          <select id="ro-sb-batch" className="ro-select" value={labBatch} onChange={(e) => setLabBatch(e.target.value)}>
            {batchOptions.map((b) => (
              <option key={b} value={b}>
                {b === 'ALL' ? 'ALL (whole section)' : b}
              </option>
            ))}
          </select>
        </Field>

        <div aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {checking ? (
            <div className="ro-alert ro-alert--info">
              <Spinner /> Checking for clashes…
            </div>
          ) : null}
          {checkError ? <div className="ro-alert ro-alert--bad">Couldn’t run the clash check: {checkError}</div> : null}
          {hasConflicts ? (
            <div className="ro-alert ro-alert--bad" role="alert">
              <div>
                <strong>
                  {conflicts!.length} clash{conflicts!.length > 1 ? 'es' : ''} — resolve before saving
                </strong>
                <ul>
                  {conflicts!.map((c, i) => (
                    <li key={`${c.conflicting_slot_id}-${c.type}-${i}`}>
                      <strong>{CONFLICT_LABEL[c.type] ?? c.type}</strong> · <span className="ro-num">{c.start_time}–{c.end_time}</span> ·{' '}
                      {c.message}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}
          {formValid && !checking && !checkError && conflicts && conflicts.length === 0 ? (
            <div className="ro-alert ro-alert--ok">No clashes — this slot is free for section, teacher and room.</div>
          ) : null}
          {saveError && !hasConflicts ? (
            <div className="ro-alert ro-alert--bad" role="alert">
              {saveError}
            </div>
          ) : null}
          {savedCount > 0 ? (
            <div className="ro-alert ro-alert--ok" role="status">
              <span className="ro-num">{savedCount}</span> slot{savedCount > 1 ? 's' : ''} added. Times advanced for the
              next period.
            </div>
          ) : null}
        </div>
      </div>
      <div className="ro-panel-foot">
        <button type="button" className="ro-btn" onClick={onClose} disabled={saving}>
          {savedCount > 0 ? 'Done' : 'Cancel'}
        </button>
        <button
          type="button"
          className="ro-btn ro-btn--primary"
          onClick={() => void save()}
          disabled={!canSeed || !formValid || checking || hasConflicts || saving || noSubjects}
        >
          {saving ? <Spinner /> : null}
          {saving ? 'Saving…' : 'Save slot'}
        </button>
      </div>
    </>
  );
}

function Field(props: { label: string; htmlFor: string; children: ReactNode }): ReactNode {
  return (
    <div className="ro-field">
      <label className="ro-label" htmlFor={props.htmlFor}>
        {props.label}
      </label>
      {props.children}
    </div>
  );
}

/* ───────────────────── Tab 2 — Upload → Editable Draft Review ───────────────────── */

type EditableField = 'day' | 'time' | 'subject' | 'teacher' | 'room' | 'batch' | 'type';

interface DraftRow {
  key: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  teacher_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room: string;
  lab_batch: string;
  session_type: string;
  confidence: number | null;
  raw_text: string;
  touched: Partial<Record<EditableField, true>>;
}

let rowCounter = 0;
function nextKey(): string {
  rowCounter += 1;
  return `row-${rowCounter}`;
}

function blankRow(): DraftRow {
  return {
    key: nextKey(),
    subject_id: '',
    subject_name: '',
    subject_code: '',
    teacher_id: '',
    day_of_week: 1,
    start_time: '09:00',
    end_time: '10:00',
    room: '',
    lab_batch: 'ALL',
    session_type: 'lecture',
    confidence: null,
    raw_text: '',
    touched: {},
  };
}

function normalise(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function rowsFromDraft(
  drafts: DraftSlotWire[],
  subjects: TimetableSetupSubject[],
  teachers: Array<{ id: string; name: string }>,
  batches: string[],
): DraftRow[] {
  return drafts.map((d) => {
    const nameKey = normalise(d.subject_name);
    const codeKey = d.subject_code_hint ? normalise(d.subject_code_hint) : '';
    const match =
      subjects.find((s) => normalise(s.name) === nameKey) ??
      (codeKey ? subjects.find((s) => normalise(s.code) === codeKey) : undefined) ??
      subjects.find((s) => nameKey.length >= 4 && normalise(s.name).includes(nameKey));
    const hint = d.teacher_hint ? normalise(d.teacher_hint) : '';
    const teacher = hint ? teachers.find((t) => normalise(t.name).includes(hint) || hint.includes(normalise(t.name))) : undefined;
    const batch = d.lab_batch === 'ALL' || batches.includes(d.lab_batch) ? d.lab_batch : 'ALL';
    return {
      key: nextKey(),
      subject_id: match?.id ?? '',
      subject_name: match?.name ?? d.subject_name,
      subject_code: d.subject_code_hint ?? '',
      teacher_id: teacher?.id ?? match?.teacher_id ?? '',
      day_of_week: d.day_of_week,
      start_time: d.start_time,
      end_time: d.end_time,
      room: d.room ?? '',
      lab_batch: batch,
      session_type: match?.session_type ?? d.session_type,
      confidence: d.confidence,
      raw_text: d.raw_text,
      touched: {},
    };
  });
}

function rowProblem(r: DraftRow): string | null {
  if (!r.subject_id && !r.subject_name.trim()) return 'Pick or name a subject';
  if (!isValidRange(r.start_time, r.end_time)) return 'End must be after start';
  return null;
}

function UploadDraft(props: InnerProps & { onSwitchToBuilder: () => void }): ReactNode {
  const {
    sectionId,
    subjects,
    teachers,
    batches,
    canSeed,
    token,
    simulatedTime,
    onClose,
    onCommitted,
    onBusyChange,
    onSwitchToBuilder,
  } = props;

  const [file, setFile] = useState<File | null>(null);
  const [pasted, setPasted] = useState('');
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [parserMode, setParserMode] = useState<string | null>(null);
  const [agentEngine, setAgentEngine] = useState<string | null>(null);
  const [agentTrace, setAgentTrace] = useState<string[]>([]);
  const [agentAdjustments, setAgentAdjustments] = useState<string[]>([]);
  const [tableMeta, setTableMeta] = useState<TableMetadataWire | null>(null);
  const [needsVisionKey, setNeedsVisionKey] = useState(false);
  const [visionKey, setVisionKey] = useState<string>(() => {
    try {
      return localStorage.getItem(GEMINI_KEY_STORAGE) ?? '';
    } catch {
      return '';
    }
  });
  const [rows, setRows] = useState<DraftRow[] | null>(null);
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [saveToPersonal, setSaveToPersonal] = useState(Boolean(props.studentPersonalImport));
  const [failedIndex, setFailedIndex] = useState<number | null>(null);
  const [rowConflicts, setRowConflicts] = useState<ConflictItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => onBusyChange(parsing || committing), [parsing, committing, onBusyChange]);

  const batchOptions = useMemo(() => ['ALL', ...batches.filter((b) => b !== 'ALL')], [batches]);

  function pickFile(f: File | null | undefined): void {
    setParseError(null);
    if (!f) return;
    const okType = /^(application\/pdf|image\/(png|jpe?g))$/i.test(f.type) || /\.(pdf|png|jpe?g)$/i.test(f.name);
    if (!okType) {
      setParseError('Unsupported file. Use a PDF, PNG or JPG.');
      return;
    }
    if (f.size === 0) {
      setParseError('Selected file is empty (0 bytes). Choose a valid PDF, PNG or JPG.');
      return;
    }
    if (f.size > MAX_UPLOAD_BYTES) {
      setParseError('File is larger than 10 MB. Try a smaller scan or paste the text instead.');
      return;
    }
    setFile(f);
  }

  async function parse(): Promise<void> {
    if (!file && !pasted.trim()) return;
    setParsing(true);
    setParseError(null);
    setCommitError(null);
    setFailedIndex(null);
    try {
      const trimmedVisionKey = visionKey.trim();
      try {
        if (trimmedVisionKey) localStorage.setItem(GEMINI_KEY_STORAGE, trimmedVisionKey);
        else localStorage.removeItem(GEMINI_KEY_STORAGE);
      } catch {
        // ignore storage errors
      }
      const extraHeaders = trimmedVisionKey ? { 'X-Gemini-Api-Key': trimmedVisionKey } : undefined;
      let result: ParseUploadResult;
      if (file) {
        const form = new FormData();
        form.append('file', file, file.name);
        result = await apiRequest<ParseUploadResult>('/api/timetables/parse-upload', {
          token,
          simulatedTime,
          form,
          extraHeaders,
        });
      } else {
        result = await apiRequest<ParseUploadResult>('/api/timetables/parse-upload', {
          token,
          simulatedTime,
          json: { text: pasted, filename: 'pasted-timetable.txt', mime_type: 'text/plain' },
          extraHeaders,
        });
      }
      setWarnings(result.warnings ?? []);
      setParserMode(result.parser_mode ?? null);
      setAgentEngine(result.agent_engine ?? null);
      setAgentTrace(result.agent_trace ?? []);
      setAgentAdjustments(result.agent_adjustments ?? []);
      setTableMeta(result.table_metadata ?? null);
      setNeedsVisionKey(Boolean(result.needs_vision_key));
      setRows(rowsFromDraft(result.draft_slots ?? [], subjects, teachers, batches));
    } catch (err) {
      setParseError(
        err instanceof ApiError && err.status === 503
          ? 'Upload parsing is switched off on this server. Use the Structured Slot Builder instead.'
          : errorMessage(err),
      );
    } finally {
      setParsing(false);
    }
  }

  function patchRow(key: string, patch: Partial<DraftRow>, touched?: EditableField): void {
    setRows((cur) =>
      cur
        ? cur.map((r) =>
            r.key === key ? { ...r, ...patch, touched: touched ? { ...r.touched, [touched]: true } : r.touched } : r,
          )
        : cur,
    );
    setFailedIndex(null);
  }

  function mapSubject(row: DraftRow, id: string): void {
    if (!id) {
      patchRow(row.key, { subject_id: '' }, 'subject');
      return;
    }
    const s = subjects.find((x) => x.id === id);
    if (!s) return;
    patchRow(
      row.key,
      {
        subject_id: s.id,
        subject_name: s.name,
        subject_code: s.code,
        session_type: s.session_type,
        teacher_id: row.teacher_id || s.teacher_id || '',
      },
      'subject',
    );
  }

  const problems = rows?.map(rowProblem) ?? [];
  const invalidCount = problems.filter(Boolean).length;
  const lowCount = rows?.filter((r) => r.confidence !== null && r.confidence < LOW_CONFIDENCE).length ?? 0;

  async function commit(): Promise<void> {
    if (!rows || rows.length === 0 || invalidCount > 0) return;
    setCommitting(true);
    setCommitError(null);
    setFailedIndex(null);
    setRowConflicts([]);
    try {
      const usePersonalEndpoint = Boolean(props.studentPersonalImport || saveToPersonal);
      const slotPayloads = rows.map((r) => ({
        ...(r.subject_id && !usePersonalEndpoint
          ? { subject_id: r.subject_id }
          : {
              subject_name: r.subject_name.trim(),
              ...(r.subject_code.trim() ? { subject_code: r.subject_code.trim() } : {}),
            }),
        session_type: r.session_type,
        teacher_id: usePersonalEndpoint ? null : (r.teacher_id || null),
        day_of_week: r.day_of_week,
        start_time: r.start_time,
        end_time: r.end_time,
        room: r.room.trim() || 'TBD',
        lab_batch: r.lab_batch,
      }));

      if (usePersonalEndpoint) {
        const res = await apiRequest<{
          committed_count: number;
          action_ids?: string[];
          section?: { id: string; code: string };
          user?: unknown;
        }>('/api/timetables/student-import', {
          token,
          simulatedTime,
          json: {
            replace_existing: replaceExisting,
            slots: slotPayloads,
          },
        });
        onCommitted({
          count: res.committed_count,
          actionIds: res.action_ids,
          section: res.section,
          user: res.user,
        });
      } else {
        const res = await apiRequest<{ committed_count: number; action_ids?: string[] }>('/api/timetables/commit-draft', {
          token,
          simulatedTime,
          json: {
            section_id: sectionId,
            replace_existing: replaceExisting,
            slots: slotPayloads,
          },
        });
        onCommitted({ count: res.committed_count, actionIds: res.action_ids });
      }
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const body = err.body as { slot_index?: number; conflicts?: ConflictItem[] } | null;
        if (typeof body?.slot_index === 'number') setFailedIndex(body.slot_index);
        setRowConflicts(body?.conflicts ?? []);
      }
      if (err instanceof ApiError && err.status === 403 && !saveToPersonal) {
        setSaveToPersonal(true);
        setCommitError(
          `${errorMessage(err)} — Switched target to "My Personal Timetable" below; click Commit again to save your personal copy.`,
        );
      } else {
        setCommitError(errorMessage(err));
      }
    } finally {
      setCommitting(false);
    }
  }

  /* ── stage A: choose input ── */
  if (rows === null) {
    return (
      <>
        <div className="ro-panel-body">
          <div
            className="ro-drop"
            data-active={dragging}
            role="button"
            tabIndex={0}
            aria-label="Choose a timetable PDF or image"
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            onDragOver={(e: DragEvent) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e: DragEvent) => {
              e.preventDefault();
              setDragging(false);
              pickFile(e.dataTransfer.files?.[0]);
            }}
          >
            <strong>{file ? file.name : 'Drop a timetable PDF, PNG or JPG here'}</strong>
            <span className="ro-muted">
              {file ? (
                <span className="ro-num">{(file.size / 1024).toFixed(0)} KB · click to replace</span>
              ) : (
                'or click to browse · up to 10 MB'
              )}
            </span>
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
              hidden
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                pickFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>

          <div className="ro-field">
            <div className="ro-spread">
              <label className="ro-label" htmlFor="ro-vision-key">
                AI Vision Agent Key <span className="ro-muted">(optional · recommended for PNG / photographed tables)</span>
              </label>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="ro-muted"
                style={{ fontSize: 12, textDecoration: 'underline' }}
              >
                Get free Gemini key ↗
              </a>
            </div>
            <input
              id="ro-vision-key"
              type="password"
              className="ro-input ro-mono"
              value={visionKey}
              onChange={(e) => setVisionKey(e.target.value)}
              placeholder="Paste free Gemini API key (stored only in your browser) — or leave blank to use server key / local OCR"
              autoComplete="off"
            />
          </div>

          <div className="ro-field">
            <div className="ro-spread">
              <label className="ro-label" htmlFor="ro-up-text">
                Or paste timetable text
              </label>
              <button type="button" className="ro-btn ro-btn--ghost ro-btn--sm" onClick={() => setPasted(SAMPLE_TEXT)}>
                Use sample
              </button>
            </div>
            <textarea
              id="ro-up-text"
              className="ro-textarea ro-mono"
              rows={6}
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder={'Monday\n09:00-10:00 Operating Systems Room 301'}
              disabled={Boolean(file)}
            />
            {file ? (
              <span className="ro-muted" style={{ fontSize: 12 }}>
                File selected — pasted text is ignored.{' '}
                <button type="button" className="ro-btn ro-btn--ghost ro-btn--sm" onClick={() => setFile(null)}>
                  Remove file
                </button>
              </span>
            ) : null}
          </div>

          {parseError ? (
            <div className="ro-alert ro-alert--bad" role="alert">
              {parseError}
            </div>
          ) : null}
          <div className="ro-alert ro-alert--info">
            Nothing is saved yet. You’ll review and edit every row first; uncertain cells are highlighted in amber.
          </div>
        </div>
        <div className="ro-panel-foot">
          <button type="button" className="ro-btn" onClick={onClose} disabled={parsing}>
            Cancel
          </button>
          <button
            type="button"
            className="ro-btn ro-btn--primary"
            onClick={() => void parse()}
            disabled={parsing || (!file && !pasted.trim())}
          >
            {parsing ? <Spinner /> : null}
            {parsing ? 'Reading timetable…' : 'Parse into draft'}
          </button>
        </div>
      </>
    );
  }

  /* ── stage B: editable draft review ── */
  const empty = rows.length === 0;
  return (
    <>
      <div className="ro-panel-body">
        <div className="ro-spread">
          <div className="ro-row">
            <span className="ro-badge ro-num">{rows.length} rows</span>
            {lowCount > 0 ? (
              <span className="ro-badge ro-badge--amber ro-num">{lowCount} need a look</span>
            ) : rows.length > 0 ? (
              <span className="ro-badge ro-badge--ok">All confident</span>
            ) : null}
            {agentEngine ? (
              <span className="ro-badge ro-badge--info">
                {agentEngine === 'gemini_vision' ? 'Gemini Vision Table Agent' : 'Local 2D-Grid OCR Agent'}
              </span>
            ) : null}
            {tableMeta?.default_room ? (
              <span className="ro-badge ro-num">Default Room {tableMeta.default_room}</span>
            ) : null}
            {tableMeta?.columns_detected ? (
              <span className="ro-badge ro-num">{tableMeta.columns_detected} cols</span>
            ) : null}
            {parserMode ? <span className="ro-badge">{parserMode}</span> : null}
          </div>
          <div className="ro-row">
            <button type="button" className="ro-btn ro-btn--sm" onClick={() => setRows(null)} disabled={committing}>
              ← Different source
            </button>
            <button
              type="button"
              className="ro-btn ro-btn--sm"
              onClick={() => setRows((cur) => [...(cur ?? []), blankRow()])}
              disabled={committing}
            >
              + Add row
            </button>
          </div>
        </div>

        {needsVisionKey ? (
          <div className="ro-alert ro-alert--warn" role="status">
            <div style={{ display: 'grid', gap: 8, width: '100%' }}>
              <strong>Photographed / dense PNG tables need the AI Vision Agent</strong>
              <span>
                Local Tesseract OCR struggles with tiny 7px college table photos. Paste a free{' '}
                <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>
                  Gemini API key
                </a>{' '}
                below (or set <code>GEMINI_API_KEY</code> on Render) and re-run to extract merged cells, dot times &amp; B1/B2 labs cleanly:
              </span>
              <div className="ro-row">
                <input
                  type="password"
                  className="ro-input ro-mono"
                  style={{ flex: '1 1 14rem' }}
                  value={visionKey}
                  onChange={(e) => setVisionKey(e.target.value)}
                  placeholder="AIza..."
                />
                <button
                  type="button"
                  className="ro-btn ro-btn--primary ro-btn--sm"
                  disabled={!visionKey.trim() || parsing}
                  onClick={() => void parse()}
                >
                  {parsing ? <Spinner /> : null}
                  Re-parse with Vision Agent
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {agentTrace.length > 0 ? (
          <div className="ro-alert ro-alert--info" role="status">
            <div>
              <strong>Timetable Parsing Agent steps</strong>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {agentTrace.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}

        {agentAdjustments.length > 0 ? (
          <div className="ro-alert ro-alert--ok" role="status">
            <div>
              <strong>Agentic Value Adjustments ({agentAdjustments.length})</strong>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {agentAdjustments.slice(0, 8).map((adj, i) => (
                  <li key={i}>{adj}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}

        {props.studentPersonalImport || saveToPersonal ? (
          <div className="ro-alert ro-alert--ok" role="status">
            Saving will add these parsed slots directly to your personal Sundial timetable in the database without overwriting classmates’ shared section data.
          </div>
        ) : (
          <div className="ro-alert ro-alert--ok" role="status">
            Publishing directly to section <strong>{props.sectionCode}</strong> official timetable in the database (old slots stay reversible via Undo).
          </div>
        )}

        {warnings.length > 0 ? (
          <div className="ro-alert ro-alert--warn" role="status">
            <div>
              <strong>Parser notes</strong>
              <ul>
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}

        {empty ? (
          <div className="ro-empty">
            <p style={{ margin: '0 0 10px' }}>
              <strong>No rows could be read.</strong> Add them by hand here, or switch to the Structured Slot Builder.
            </p>
            <div className="ro-row" style={{ justifyContent: 'center' }}>
              <button type="button" className="ro-btn ro-btn--primary" onClick={() => setRows([blankRow()])}>
                Start with one row
              </button>
              <button type="button" className="ro-btn" onClick={onSwitchToBuilder}>
                Open Slot Builder
              </button>
            </div>
          </div>
        ) : (
          <div className="ro-table-wrap">
            <table className="ro-table">
              <thead>
                <tr>
                  <th className="ro-col-day">Day</th>
                  <th className="ro-col-time">Start</th>
                  <th className="ro-col-time">End</th>
                  <th className="ro-col-subject">Subject</th>
                  <th className="ro-col-type">Type</th>
                  <th className="ro-col-teacher">Teacher</th>
                  <th className="ro-col-room">Room</th>
                  <th className="ro-col-batch">Batch</th>
                  <th className="ro-col-conf">Conf.</th>
                  <th className="ro-col-act" aria-label="Row actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => {
                  const low = r.confidence !== null && r.confidence < LOW_CONFIDENCE;
                  const cellLow = (f: EditableField, colClass: string): string =>
                    low && !r.touched[f] ? `${colClass} ro-cell-low` : colClass;
                  const problem = problems[idx];
                  const rowId = `ro-row-${idx + 1}`;
                  return (
                    <tr key={r.key} className={failedIndex === idx ? 'ro-row-error' : ''} title={r.raw_text || undefined}>
                      <td className={cellLow('day', 'ro-col-day')}>
                        <select
                          className="ro-select"
                          style={{ minWidth: '5.25rem' }}
                          aria-label={`${rowId} day`}
                          value={r.day_of_week}
                          onChange={(e) => patchRow(r.key, { day_of_week: Number(e.target.value) }, 'day')}
                        >
                          {DAYS.map((d) => (
                            <option key={d.value} value={d.value}>
                              {d.short}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className={cellLow('time', 'ro-col-time')}>
                        <input
                          type="time"
                          className="ro-input"
                          style={{ minWidth: '6.5rem' }}
                          aria-label={`${rowId} start`}
                          value={r.start_time}
                          aria-invalid={Boolean(problem)}
                          onChange={(e) => patchRow(r.key, { start_time: e.target.value }, 'time')}
                        />
                      </td>
                      <td className={cellLow('time', 'ro-col-time')}>
                        <input
                          type="time"
                          className="ro-input"
                          style={{ minWidth: '6.5rem' }}
                          aria-label={`${rowId} end`}
                          value={r.end_time}
                          aria-invalid={Boolean(problem)}
                          onChange={(e) => patchRow(r.key, { end_time: e.target.value }, 'time')}
                        />
                      </td>
                      <td className={cellLow('subject', 'ro-col-subject')}>
                        <select
                          className="ro-select"
                          style={{ minWidth: '13rem' }}
                          aria-label={`${rowId} subject mapping`}
                          value={r.subject_id}
                          onChange={(e) => mapSubject(r, e.target.value)}
                        >
                          <option value="">＋ New subject (by name)</option>
                          {subjects.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.code} · {s.name}
                            </option>
                          ))}
                        </select>
                        {!r.subject_id ? (
                          <input
                            className="ro-input"
                            style={{ minWidth: '13rem', marginTop: 4 }}
                            aria-label={`${rowId} subject name`}
                            value={r.subject_name}
                            placeholder="Subject name"
                            maxLength={120}
                            aria-invalid={!r.subject_name.trim()}
                            onChange={(e) => patchRow(r.key, { subject_name: e.target.value }, 'subject')}
                          />
                        ) : null}
                      </td>
                      <td className={cellLow('type', 'ro-col-type')}>
                        <select
                          className="ro-select"
                          style={{ minWidth: '6.25rem' }}
                          aria-label={`${rowId} session type`}
                          value={r.session_type}
                          disabled={Boolean(r.subject_id)}
                          onChange={(e) => patchRow(r.key, { session_type: e.target.value }, 'type')}
                        >
                          {SESSION_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className={cellLow('teacher', 'ro-col-teacher')}>
                        <select
                          className="ro-select"
                          style={{ minWidth: '9.5rem' }}
                          aria-label={`${rowId} teacher`}
                          value={r.teacher_id}
                          onChange={(e) => patchRow(r.key, { teacher_id: e.target.value }, 'teacher')}
                        >
                          <option value="">—</option>
                          {teachers.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className={cellLow('room', 'ro-col-room')}>
                        <input
                          className="ro-input"
                          aria-label={`${rowId} room`}
                          value={r.room}
                          placeholder="TBD"
                          maxLength={64}
                          style={{ minWidth: '5.5rem' }}
                          onChange={(e) => patchRow(r.key, { room: e.target.value }, 'room')}
                        />
                      </td>
                      <td className={cellLow('batch', 'ro-col-batch')}>
                        <select
                          className="ro-select"
                          style={{ minWidth: '4.75rem' }}
                          aria-label={`${rowId} lab batch`}
                          value={r.lab_batch}
                          onChange={(e) => patchRow(r.key, { lab_batch: e.target.value }, 'batch')}
                        >
                          {batchOptions.map((b) => (
                            <option key={b} value={b}>
                              {b}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="ro-col-conf" style={{ padding: '4px 8px' }}>
                        {r.confidence === null ? (
                          <span className="ro-muted">manual</span>
                        ) : (
                          <span className={`ro-badge ro-num ${low ? 'ro-badge--amber' : 'ro-badge--ok'}`}>
                            {Math.round(r.confidence * 100)}%
                          </span>
                        )}
                      </td>
                      <td className="ro-col-act" style={{ padding: '4px 6px' }}>
                        <button
                          type="button"
                          className="ro-btn ro-btn--ghost ro-btn--sm ro-icon-btn"
                          aria-label={`Delete ${rowId}`}
                          onClick={() => setRows((cur) => (cur ? cur.filter((x) => x.key !== r.key) : cur))}
                          disabled={committing}
                        >
                          <span aria-hidden="true">🗑</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {invalidCount > 0 ? (
          <div className="ro-alert ro-alert--bad" role="alert">
            <div>
              Fix {invalidCount} row{invalidCount > 1 ? 's' : ''} before committing:
              <ul>
                {problems.map((p, i) => (p ? <li key={i}>Row {i + 1}: {p}</li> : null))}
              </ul>
            </div>
          </div>
        ) : null}

        {commitError ? (
          <div className="ro-alert ro-alert--bad" role="alert">
            <div>
              {commitError}
              {rowConflicts.length > 0 ? (
                <ul>
                  {rowConflicts.map((c, i) => (
                    <li key={i}>
                      <strong>{CONFLICT_LABEL[c.type] ?? c.type}</strong> · {c.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}

        <label className="ro-row" style={{ cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={replaceExisting}
            onChange={(e) => setReplaceExisting(e.target.checked)}
            disabled={committing}
          />
          <span>
            Replace this section’s existing timetable <span className="ro-muted">(old slots stay in Undo history)</span>
          </span>
        </label>
      </div>
      <div className="ro-panel-foot">
        <span className="ro-muted" style={{ marginRight: 'auto', fontSize: 12 }}>
          Commit is all-or-nothing: one clash cancels the whole batch.
        </span>
        <button type="button" className="ro-btn" onClick={onClose} disabled={committing}>
          Cancel
        </button>
        <button
          type="button"
          className="ro-btn ro-btn--primary"
          onClick={() => void commit()}
          disabled={!canSeed || committing || empty || invalidCount > 0}
        >
          {committing ? <Spinner /> : null}
          {committing ? 'Committing…' : `Commit ${rows.length} slot${rows.length === 1 ? '' : 's'}`}
        </button>
      </div>
    </>
  );
}
