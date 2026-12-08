import { useEffect, useState, type ReactNode } from 'react';
import { addMinutes, apiRequest, errorMessage, isValidRange } from './api';
import { DialogShell, Spinner, useRoStyles } from './ui';

export interface BroadcastSlotTarget {
  id: string;
  subject_id: string;
  subject_name: string;
  start_time: string;
  end_time: string;
  room: string;
  section_id: string;
}

export interface LiveStatusBroadcastDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  slot: BroadcastSlotTarget | null;
  targetDate: string;
  actorRole: 'teacher' | 'cr' | 'admin';
  token: string;
  simulatedTime?: string | null;
  onBroadcastSuccess: (result: {
    overrideId: string;
    actionId?: string;
    verificationState: string;
  }) => void;
}

type ReasonCode =
  | 'faculty_meeting'
  | 'delayed_15m'
  | 'room_shifted'
  | 'faculty_swap'
  | 'lab_issue'
  | 'class_cancelled'
  | 'custom';

type SlotOverrideType = 'cancelled' | 'delayed' | 'room_shifted' | 'swapped';

interface ReasonPreset {
  code: ReasonCode;
  label: string;
  glyph: string;
  defaultType: SlotOverrideType;
  delayMinutes?: number;
  hint: string;
}

const REASON_PRESETS: ReadonlyArray<ReasonPreset> = [
  {
    code: 'faculty_meeting',
    label: 'Faculty Meeting',
    glyph: 'FM',
    defaultType: 'cancelled',
    hint: 'Marks class cancelled due to faculty meeting',
  },
  {
    code: 'delayed_15m',
    label: 'Delayed 15m',
    glyph: '+15',
    defaultType: 'delayed',
    delayMinutes: 15,
    hint: 'Shifts start & end times forward by 15 minutes',
  },
  {
    code: 'room_shifted',
    label: 'Room Shifted',
    glyph: 'RM',
    defaultType: 'room_shifted',
    hint: 'Moves class to a new room or lab',
  },
  {
    code: 'faculty_swap',
    label: 'Faculty Swap',
    glyph: 'SW',
    defaultType: 'swapped',
    hint: 'Notifies section of a faculty substitution / swap',
  },
  {
    code: 'lab_issue',
    label: 'Lab Issue',
    glyph: 'LB',
    defaultType: 'room_shifted',
    hint: 'Relocates or cancels session due to lab availability',
  },
  {
    code: 'class_cancelled',
    label: 'Class Cancelled',
    glyph: 'CX',
    defaultType: 'cancelled',
    hint: 'Cancels this slot for the selected date',
  },
  {
    code: 'custom',
    label: 'Custom Note',
    glyph: 'NT',
    defaultType: 'delayed',
    hint: 'Add a short note for students and faculty',
  },
];

const OVERRIDE_TYPES: ReadonlyArray<{ value: SlotOverrideType; label: string }> = [
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'delayed', label: 'Delayed' },
  { value: 'room_shifted', label: 'Room Shifted' },
  { value: 'swapped', label: 'Swapped' },
];

export function LiveStatusBroadcastDrawer(props: LiveStatusBroadcastDrawerProps): ReactNode {
  const { isOpen, onClose, slot, targetDate, actorRole, token, simulatedTime, onBroadcastSuccess } = props;
  useRoStyles();

  const [reasonCode, setReasonCode] = useState<ReasonCode>('delayed_15m');
  const [overrideType, setOverrideType] = useState<SlotOverrideType>('delayed');
  const [newStart, setNewStart] = useState('');
  const [newEnd, setNewEnd] = useState('');
  const [newRoom, setNewRoom] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !slot) return;
    setReasonCode('delayed_15m');
    setOverrideType('delayed');
    setNewStart(addMinutes(slot.start_time, 15));
    setNewEnd(addMinutes(slot.end_time, 15));
    setNewRoom('');
    setCustomNote('');
    setError(null);
  }, [isOpen, slot]);

  function selectReason(preset: ReasonPreset): void {
    setReasonCode(preset.code);
    setOverrideType(preset.defaultType);
    setError(null);
    if (slot) {
      if (preset.delayMinutes) {
        setNewStart(addMinutes(slot.start_time, preset.delayMinutes));
        setNewEnd(addMinutes(slot.end_time, preset.delayMinutes));
      } else if (preset.defaultType === 'delayed') {
        setNewStart(addMinutes(slot.start_time, 15));
        setNewEnd(addMinutes(slot.end_time, 15));
      }
    }
  }

  function selectOverrideType(next: SlotOverrideType): void {
    setOverrideType(next);
    setError(null);
    if (next === 'delayed' && slot && (!newStart || !newEnd)) {
      setNewStart(addMinutes(slot.start_time, 15));
      setNewEnd(addMinutes(slot.end_time, 15));
    }
  }

  const needsTime = overrideType === 'delayed';
  const needsRoom = overrideType === 'room_shifted' || reasonCode === 'room_shifted' || reasonCode === 'lab_issue';
  const timeValid = !needsTime || isValidRange(newStart, newEnd);
  const roomRequired = overrideType === 'room_shifted';
  const roomValid = !roomRequired || newRoom.trim().length > 0;
  const noteRequired = reasonCode === 'custom';
  const noteValid = !noteRequired || customNote.trim().length > 0;
  const canSubmit = Boolean(slot) && !submitting && timeValid && roomValid && noteValid;

  async function broadcast(): Promise<void> {
    if (!slot || !canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const trimmedRoom = newRoom.trim();
      const trimmedNote = customNote.trim();
      const payload = {
        slot_id: slot.id,
        section_id: slot.section_id,
        target_date: targetDate,
        override_type: overrideType,
        reason_code: reasonCode,
        custom_note: trimmedNote.length > 0 ? trimmedNote : null,
        new_start_time: needsTime && newStart ? newStart : null,
        new_end_time: needsTime && newEnd ? newEnd : null,
        new_room: needsRoom && trimmedRoom.length > 0 ? trimmedRoom : null,
      };
      const res = await apiRequest<{
        override: { id: string; verification_state: string };
        action_id?: string;
      }>('/api/overrides', {
        token,
        simulatedTime,
        json: payload,
      });
      onBroadcastSuccess({
        overrideId: res.override.id,
        actionId: res.action_id,
        verificationState: res.override.verification_state,
      });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const isCr = actorRole === 'cr';
  const activePreset = REASON_PRESETS.find((r) => r.code === reasonCode) ?? REASON_PRESETS[0]!;

  return (
    <DialogShell
      open={isOpen && Boolean(slot)}
      onClose={onClose}
      variant="drawer"
      closeDisabled={submitting}
      title="Broadcast Live Status"
      subtitle={
        slot ? (
          <span>
            <strong>{slot.subject_name}</strong> ·{' '}
            <span className="ro-num">
              {slot.start_time}–{slot.end_time}
            </span>{' '}
            · Room {slot.room} · <span className="ro-num">{targetDate}</span>
          </span>
        ) : undefined
      }
      headerExtra={
        <div className="ro-row" style={{ marginTop: 10 }}>
          {isCr ? (
            <span className="ro-badge ro-badge--amber">
              <span className="ro-dot" />
              CR Quick-Update (Pending Teacher Ack)
            </span>
          ) : (
            <span className="ro-badge ro-badge--ok">
              <span className="ro-dot" />
              {actorRole === 'admin' ? 'Admin Verified' : 'Teacher Verified'}
            </span>
          )}
          {simulatedTime ? (
            <span className="ro-badge ro-badge--info ro-num">Demo {simulatedTime.slice(11, 16) || simulatedTime}</span>
          ) : null}
        </div>
      }
    >
      <div className="ro-panel-body">
        <div className="ro-field">
          <span className="ro-label" id="ro-bc-reason-label">
            1-Tap Reason
          </span>
          <div className="ro-reasons" role="radiogroup" aria-labelledby="ro-bc-reason-label">
            {REASON_PRESETS.map((preset) => {
              const selected = reasonCode === preset.code;
              const isWide = preset.code === 'custom';
              return (
                <button
                  key={preset.code}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-autofocus={preset.code === 'delayed_15m' ? '' : undefined}
                  className={`ro-reason ${isWide ? 'ro-reason--wide' : ''}`}
                  onClick={() => selectReason(preset)}
                  disabled={submitting}
                >
                  <span className="ro-reason-glyph ro-mono" aria-hidden="true">
                    {preset.glyph}
                  </span>
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>
          <span className="ro-muted" style={{ fontSize: 12 }}>
            {activePreset.hint}
          </span>
        </div>

        <div className="ro-field">
          <span className="ro-label" id="ro-bc-type-label">
            Status Effect
          </span>
          <div className="ro-row" role="radiogroup" aria-labelledby="ro-bc-type-label">
            {OVERRIDE_TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={overrideType === t.value}
                className={`ro-btn ro-btn--sm ${overrideType === t.value ? 'ro-btn--primary' : ''}`}
                onClick={() => selectOverrideType(t.value)}
                disabled={submitting}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {needsTime ? (
          <div className="ro-card">
            <div className="ro-grid-2">
              <div className="ro-field">
                <label className="ro-label" htmlFor="ro-bc-start">
                  New start time
                </label>
                <input
                  id="ro-bc-start"
                  type="time"
                  className="ro-input"
                  value={newStart}
                  aria-invalid={!timeValid}
                  onChange={(e) => setNewStart(e.target.value)}
                  disabled={submitting}
                />
              </div>
              <div className="ro-field">
                <label className="ro-label" htmlFor="ro-bc-end">
                  New end time
                </label>
                <input
                  id="ro-bc-end"
                  type="time"
                  className="ro-input"
                  value={newEnd}
                  aria-invalid={!timeValid}
                  onChange={(e) => setNewEnd(e.target.value)}
                  disabled={submitting}
                />
              </div>
            </div>
            {!timeValid ? (
              <div className="ro-alert ro-alert--bad" role="alert" style={{ marginTop: 10 }}>
                New end time must be later than new start time.
              </div>
            ) : null}
          </div>
        ) : null}

        {needsRoom ? (
          <div className="ro-card">
            <div className="ro-field">
              <label className="ro-label" htmlFor="ro-bc-room">
                New room {roomRequired ? '(required)' : '(optional)'}
              </label>
              <input
                id="ro-bc-room"
                className="ro-input"
                value={newRoom}
                maxLength={64}
                placeholder={slot ? `Current: ${slot.room} → e.g. LH-204` : 'e.g. LH-204'}
                aria-invalid={!roomValid}
                onChange={(e) => setNewRoom(e.target.value)}
                disabled={submitting}
              />
            </div>
          </div>
        ) : null}

        <div className="ro-field">
          <div className="ro-spread">
            <label className="ro-label" htmlFor="ro-bc-note">
              Note for section {noteRequired ? '(required)' : '(optional)'}
            </label>
            <span className="ro-muted ro-num" style={{ fontSize: 12 }}>
              {customNote.length}/500
            </span>
          </div>
          <textarea
            id="ro-bc-note"
            className="ro-textarea"
            rows={3}
            maxLength={500}
            value={customNote}
            aria-invalid={!noteValid}
            placeholder={
              noteRequired
                ? 'Explain the update for students…'
                : 'Optional details (e.g., “Join Lab-3 after 10:15”)'
            }
            onChange={(e) => setCustomNote(e.target.value)}
            disabled={submitting}
          />
        </div>

        {isCr ? (
          <div className="ro-alert ro-alert--warn">
            Students see this update immediately on their live schedule. Your faculty will see a 1-tap{' '}
            <strong>Verify &amp; Lock</strong> banner to confirm it officially.
          </div>
        ) : (
          <div className="ro-alert ro-alert--info">
            Broadcasts live to every connected student screen in this section and can be reversed anytime via Undo or
            Revert.
          </div>
        )}

        {error ? (
          <div className="ro-alert ro-alert--bad" role="alert">
            {error}
          </div>
        ) : null}
      </div>

      <div className="ro-panel-foot">
        <button type="button" className="ro-btn" onClick={onClose} disabled={submitting}>
          Cancel
        </button>
        <button
          type="button"
          className="ro-btn ro-btn--primary"
          onClick={() => void broadcast()}
          disabled={!canSubmit}
        >
          {submitting ? <Spinner /> : null}
          {submitting ? 'Broadcasting…' : isCr ? 'Post CR Update' : 'Broadcast Live'}
        </button>
      </div>
    </DialogShell>
  );
}
