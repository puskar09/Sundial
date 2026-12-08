import {
  computeEffectiveDaySlots,
  type BaseSlotWithSubject,
  type EffectiveDaySlot,
  type VerificationState,
} from '@smart-timetable/shared';
import type { SlotStatus } from '../motion-3d';
import type { ResolvedDaySlotItem } from '../motion-3d';
import {
  REASON_LABEL,
  dayOfWeekOf,
  minutesOf,
  type SlotOverrideDTO,
  type SubjectDTO,
  type TimetableSlotDTO,
} from '../../lib/types';

/** One resolved cell of the timetable: deck-compatible, plus the ids the UI needs for actions. */
export interface DayItem extends ResolvedDaySlotItem {
  /** Real timetable slot id; null for one-off extra classes. */
  slotDbId: string | null;
  sectionId: string;
  subjectId: string;
  teacherId: string | null;
  overrideId: string | null;
  verification: VerificationState | null;
  date: string;
  dow: number;
  baseStart: string;
  baseEnd: string;
}

export interface NowClock {
  date: string;
  time: string;
}

const SHIFT_TYPES = new Set(['delayed', 'room_shifted', 'swapped']);

function statusFor(item: EffectiveDaySlot, date: string, now: NowClock): SlotStatus {
  if (item.is_cancelled_live) return 'cancelled';
  if (date < now.date) return 'completed';
  if (date > now.date) return item.override_type && SHIFT_TYPES.has(item.override_type) ? 'shifted' : 'upcoming';
  const nowMin = minutesOf(now.time);
  const start = minutesOf(item.start_time);
  const end = minutesOf(item.end_time);
  if (nowMin >= end) return 'completed';
  if (nowMin >= start) return 'live';
  return item.override_type && SHIFT_TYPES.has(item.override_type) ? 'shifted' : 'upcoming';
}

export function resolveDay(params: {
  sectionId: string;
  date: string;
  slots: TimetableSlotDTO[];
  subjects: SubjectDTO[];
  overrides: SlotOverrideDTO[];
  teacherNames: ReadonlyMap<string, string>;
  /** 'ALL' or undefined = every batch. */
  labBatch?: string;
  now: NowClock;
}): DayItem[] {
  const { sectionId, date, slots, subjects, overrides, teacherNames, labBatch, now } = params;
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const slotById = new Map(slots.map((s) => [s.id, s]));

  const baseSlots: BaseSlotWithSubject[] = slots
    .filter((s) => s.section_id === sectionId)
    .map((s) => {
      const sub = subjectById.get(s.subject_id);
      return {
        id: s.id,
        section_id: s.section_id,
        subject_id: s.subject_id,
        subject_name: sub?.name ?? 'Class',
        subject_code: sub?.code ?? 'CLS',
        teacher_id: s.teacher_id ?? sub?.teacher_id ?? null,
        day_of_week: s.day_of_week,
        start_time: s.start_time,
        end_time: s.end_time,
        room: s.room,
        lab_batch: s.lab_batch,
      };
    });

  const overrideById = new Map(overrides.map((o) => [o.id, o]));
  const dayOverrides = overrides.map((o) => {
    const extra = o.extra_subject_id ? subjectById.get(o.extra_subject_id) : undefined;
    return { ...o, extra_subject_name: extra?.name ?? null, extra_subject_code: extra?.code ?? null };
  });

  const { effectiveSlots } = computeEffectiveDaySlots({
    sectionId,
    date,
    baseSlots,
    overrides: dayOverrides,
    holidays: [],
    labBatch,
  });

  const dow = dayOfWeekOf(date);
  return effectiveSlots.map((e) => {
    const base = e.slot_id ? slotById.get(e.slot_id) : undefined;
    const ov = e.override_id ? overrideById.get(e.override_id) : undefined;
    const sub = subjectById.get(e.subject_id);
    const status = statusFor(e, date, now);

    let overrideBadge: string | undefined;
    if (ov) {
      const label = REASON_LABEL[ov.reason_code] ?? 'Updated';
      overrideBadge = ov.verification_state === 'pending_teacher_ack' ? `${label} · Pending ack` : label;
    }

    const item: DayItem = {
      slotId: e.slot_id ?? `extra-${e.override_id ?? e.subject_id}`,
      slotDbId: e.slot_id,
      sectionId: e.section_id,
      subjectId: e.subject_id,
      teacherId: e.teacher_id,
      overrideId: e.override_id,
      verification: e.verification_state,
      date,
      dow,
      baseStart: base?.start_time ?? e.start_time,
      baseEnd: base?.end_time ?? e.end_time,
      subjectCode: e.subject_code,
      subjectName: e.subject_name,
      startTime: e.start_time,
      endTime: e.end_time,
      room: e.room,
      teacherName: e.teacher_id ? teacherNames.get(e.teacher_id) : undefined,
      labBatch: e.lab_batch,
      status,
      overrideBadge,
      overrideReason: ov ? REASON_LABEL[ov.reason_code] : undefined,
      overrideNote: ov?.custom_note ?? undefined,
      accentToken: sub?.accent_color_token,
    };

    if (date === now.date) {
      const nowMin = minutesOf(now.time);
      const start = minutesOf(e.start_time);
      const end = minutesOf(e.end_time);
      if (status === 'live') {
        item.minutesRemaining = Math.max(0, end - nowMin);
        item.progressPercent = Math.min(100, Math.max(0, ((nowMin - start) / Math.max(1, end - start)) * 100));
      } else if (status === 'upcoming' || status === 'shifted') {
        item.startsInMinutes = Math.max(0, start - nowMin);
      }
    }
    return item;
  });
}

/** slotId -> "OS501 · Operating Systems · Mon 09:00", used by feeds & queues. */
export function buildSlotLabelMap(
  slots: TimetableSlotDTO[],
  subjects: SubjectDTO[],
): Record<string, string> {
  const dayShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const out: Record<string, string> = {};
  for (const s of slots) {
    const sub = subjectById.get(s.subject_id);
    out[s.id] = `${sub?.code ?? 'CLS'} · ${sub?.name ?? 'Class'} · ${dayShort[s.day_of_week] ?? ''} ${s.start_time}`;
  }
  return out;
}
