import type {
  OverrideType,
  SectionLiveStatusDTO,
  VerificationState,
} from '../schemas/domain.js';
import {
  extractDatePart,
  extractWallClockTime,
  formatMinutesToTime,
  getDayOfWeekFromDate,
  isDateWithinRange,
  parseTimeToMinutes,
} from './timeUtils.js';

export interface BaseSlotWithSubject {
  id: string;
  section_id: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  teacher_id: string | null;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room: string;
  lab_batch: string;
}

export interface DayOverrideInput {
  id: string;
  slot_id: string | null;
  section_id: string;
  target_date: string;
  override_type: OverrideType;
  new_start_time: string | null;
  new_end_time: string | null;
  new_room: string | null;
  swapped_with_teacher_id: string | null;
  extra_subject_id: string | null;
  extra_subject_name?: string | null;
  extra_subject_code?: string | null;
  extra_teacher_id: string | null;
  extra_lab_batch: string | null;
  verification_state: VerificationState;
  created_at: string;
}

export interface HolidayEventInput {
  id: string;
  title: string;
  scope: 'campus_global' | 'section' | 'personal';
  section_id: string | null;
  event_type: string;
  start_datetime: string;
  end_datetime: string;
  excludes_attendance: boolean;
}

export interface EffectiveDaySlot {
  slot_id: string | null;
  override_id: string | null;
  section_id: string;
  subject_id: string;
  subject_name: string;
  subject_code: string;
  teacher_id: string | null;
  start_time: string;
  end_time: string;
  room: string;
  lab_batch: string;
  is_cancelled_live: boolean;
  official_attendance_excluded: boolean;
  alarm_auto_muted: boolean;
  is_holiday_paused: boolean;
  override_type: OverrideType | null;
  verification_state: VerificationState | null;
}

export interface BusyBlock {
  start_time: string;
  end_time: string;
  label: string;
  source: 'class' | 'personal_routine';
}

export interface FreeCushionGap {
  start_time: string;
  end_time: string;
  duration_minutes: number;
  before_label: string | null;
  after_label: string | null;
}

export interface RoutineCushionResult {
  date: string;
  day_of_week: number;
  is_holiday: boolean;
  holiday_titles: string[];
  busy_blocks: BusyBlock[];
  free_cushions: FreeCushionGap[];
  total_free_minutes: number;
}

/**
 * Finds active holiday events covering `date` for a given `sectionId`.
 */
export function getHolidaysForSectionOnDate(
  holidays: HolidayEventInput[],
  sectionId: string,
  date: string,
): HolidayEventInput[] {
  return holidays.filter((ev) => {
    if (ev.event_type !== 'holiday') return false;
    if (ev.scope === 'personal') return false;
    if (ev.scope === 'section' && ev.section_id !== sectionId) return false;
    return isDateWithinRange(date, ev.start_datetime, ev.end_datetime);
  });
}

/**
 * Resolves the effective schedule for a section on `date` (applying active overrides & holidays).
 */
export function computeEffectiveDaySlots(params: {
  sectionId: string;
  date: string;
  baseSlots: BaseSlotWithSubject[];
  overrides: DayOverrideInput[];
  holidays: HolidayEventInput[];
  labBatch?: string;
}): { effectiveSlots: EffectiveDaySlot[]; activeHolidays: HolidayEventInput[] } {
  const { sectionId, date, baseSlots, overrides, holidays, labBatch } = params;
  const dayOfWeek = getDayOfWeekFromDate(date);
  const activeHolidays = getHolidaysForSectionOnDate(holidays, sectionId, date);
  const isHoliday = activeHolidays.length > 0;

  // Pick latest non-reverted override per slot_id for target_date
  const dayOverrides = overrides
    .filter(
      (o) =>
        o.section_id === sectionId &&
        o.target_date === date &&
        o.verification_state !== 'reverted',
    )
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  const latestBySlot = new Map<string, DayOverrideInput>();
  const extraOverrides: DayOverrideInput[] = [];

  for (const ov of dayOverrides) {
    if (ov.override_type === 'extra_class' && !ov.slot_id) {
      extraOverrides.push(ov);
    } else if (ov.slot_id) {
      latestBySlot.set(ov.slot_id, ov);
    }
  }

  const effectiveSlots: EffectiveDaySlot[] = [];

  for (const slot of baseSlots) {
    if (slot.section_id !== sectionId) continue;
    if (slot.day_of_week !== dayOfWeek) continue;
    if (labBatch && labBatch !== 'ALL' && slot.lab_batch !== 'ALL' && slot.lab_batch !== labBatch) {
      continue;
    }

    const ov = latestBySlot.get(slot.id) ?? null;
    const isCancelled = ov?.override_type === 'cancelled';
    const isVerified =
      ov?.verification_state === 'teacher_verified' ||
      ov?.verification_state === 'admin_verified';

    effectiveSlots.push({
      slot_id: slot.id,
      override_id: ov?.id ?? null,
      section_id: slot.section_id,
      subject_id: slot.subject_id,
      subject_name: slot.subject_name,
      subject_code: slot.subject_code,
      teacher_id:
        ov?.override_type === 'swapped' && ov.swapped_with_teacher_id
          ? ov.swapped_with_teacher_id
          : slot.teacher_id,
      start_time: ov?.new_start_time ?? slot.start_time,
      end_time: ov?.new_end_time ?? slot.end_time,
      room: ov?.new_room ?? slot.room,
      lab_batch: slot.lab_batch,
      is_cancelled_live: isCancelled,
      // Decision #4: CR pending_teacher_ack mutes alarms immediately, official attendance exclusion waits for Teacher/Admin verify
      official_attendance_excluded:
        (isHoliday && activeHolidays.some((h) => h.excludes_attendance)) ||
        (isCancelled && isVerified),
      alarm_auto_muted: isCancelled,
      is_holiday_paused: isHoliday,
      override_type: ov?.override_type ?? null,
      verification_state: ov?.verification_state ?? null,
    });
  }

  // Append extra_class overrides
  for (const ov of extraOverrides) {
    if (!ov.new_start_time || !ov.new_end_time || !ov.extra_subject_id) continue;
    const extraBatch = ov.extra_lab_batch ?? 'ALL';
    if (labBatch && labBatch !== 'ALL' && extraBatch !== 'ALL' && extraBatch !== labBatch) {
      continue;
    }
    effectiveSlots.push({
      slot_id: null,
      override_id: ov.id,
      section_id: ov.section_id,
      subject_id: ov.extra_subject_id,
      subject_name: ov.extra_subject_name ?? 'Extra Class',
      subject_code: ov.extra_subject_code ?? 'EXTRA',
      teacher_id: ov.extra_teacher_id,
      start_time: ov.new_start_time,
      end_time: ov.new_end_time,
      room: ov.new_room ?? 'TBD',
      lab_batch: extraBatch,
      is_cancelled_live: false,
      official_attendance_excluded:
        isHoliday && activeHolidays.some((h) => h.excludes_attendance),
      alarm_auto_muted: false,
      is_holiday_paused: isHoliday,
      override_type: 'extra_class',
      verification_state: ov.verification_state,
    });
  }

  effectiveSlots.sort(
    (a, b) => parseTimeToMinutes(a.start_time) - parseTimeToMinutes(b.start_time),
  );

  return { effectiveSlots, activeHolidays };
}

/**
 * Computes Shovel-style Free-Time Cushion gaps between classes & personal routine blocks.
 */
export function computeFreeTimeCushions(params: {
  date: string;
  effectiveSlots: EffectiveDaySlot[];
  personalBlocks: Array<{ start_time: string; end_time: string; label: string }>;
  holidayTitles: string[];
  dayStart?: string;
  dayEnd?: string;
}): RoutineCushionResult {
  const {
    date,
    effectiveSlots,
    personalBlocks,
    holidayTitles,
    dayStart = '08:00',
    dayEnd = '18:00',
  } = params;

  const isHoliday = holidayTitles.length > 0;
  const dayOfWeek = getDayOfWeekFromDate(date);
  const windowStart = parseTimeToMinutes(dayStart);
  const windowEnd = parseTimeToMinutes(dayEnd);

  const busyBlocks: BusyBlock[] = [];

  if (!isHoliday) {
    for (const slot of effectiveSlots) {
      if (slot.is_cancelled_live) continue;
      busyBlocks.push({
        start_time: slot.start_time,
        end_time: slot.end_time,
        label: slot.subject_name,
        source: 'class',
      });
    }
  }

  for (const pb of personalBlocks) {
    busyBlocks.push({
      start_time: pb.start_time,
      end_time: pb.end_time,
      label: pb.label,
      source: 'personal_routine',
    });
  }

  busyBlocks.sort((a, b) => parseTimeToMinutes(a.start_time) - parseTimeToMinutes(b.start_time));

  // Merge overlapping intervals within [windowStart, windowEnd]
  const merged: Array<{ start: number; end: number; label: string }> = [];
  for (const block of busyBlocks) {
    const s = Math.max(windowStart, parseTimeToMinutes(block.start_time));
    const e = Math.min(windowEnd, parseTimeToMinutes(block.end_time));
    if (s >= e) continue;

    const last = merged[merged.length - 1];
    if (!last || s > last.end) {
      merged.push({ start: s, end: e, label: block.label });
    } else if (e > last.end) {
      last.end = e;
      last.label = `${last.label} / ${block.label}`;
    }
  }

  const freeCushions: FreeCushionGap[] = [];
  let cursor = windowStart;
  let prevLabel: string | null = null;

  for (const interval of merged) {
    if (interval.start > cursor) {
      freeCushions.push({
        start_time: formatMinutesToTime(cursor),
        end_time: formatMinutesToTime(interval.start),
        duration_minutes: interval.start - cursor,
        before_label: prevLabel,
        after_label: interval.label,
      });
    }
    cursor = Math.max(cursor, interval.end);
    prevLabel = interval.label;
  }

  if (cursor < windowEnd) {
    freeCushions.push({
      start_time: formatMinutesToTime(cursor),
      end_time: formatMinutesToTime(windowEnd),
      duration_minutes: windowEnd - cursor,
      before_label: prevLabel,
      after_label: null,
    });
  }

  const totalFreeMinutes = freeCushions.reduce((sum, g) => sum + g.duration_minutes, 0);

  return {
    date,
    day_of_week: dayOfWeek,
    is_holiday: isHoliday,
    holiday_titles: holidayTitles,
    busy_blocks: busyBlocks,
    free_cushions: freeCushions,
    total_free_minutes: totalFreeMinutes,
  };
}

/**
 * Reusable Section 8.2 Live Status Resolver:
 * Computes public, privacy-stripped status for both "Now & Next" dashboard and future V5+ cross-section cards.
 */
export function resolveSectionLiveStatus(params: {
  sectionId: string;
  sectionCode: string;
  evaluatedAtIso: string;
  baseSlots: BaseSlotWithSubject[];
  overrides: DayOverrideInput[];
  holidays: HolidayEventInput[];
  onlineLoungeCount?: number;
}): SectionLiveStatusDTO {
  const {
    sectionId,
    sectionCode,
    evaluatedAtIso,
    baseSlots,
    overrides,
    holidays,
    onlineLoungeCount = 0,
  } = params;

  const date = extractDatePart(evaluatedAtIso);
  const nowTime = extractWallClockTime(evaluatedAtIso);
  const nowMins = parseTimeToMinutes(nowTime);

  const { effectiveSlots, activeHolidays } = computeEffectiveDaySlots({
    sectionId,
    date,
    baseSlots,
    overrides,
    holidays,
  });

  if (activeHolidays.length > 0) {
    return {
      section_id: sectionId,
      section_code: sectionCode,
      current_state: 'holiday',
      active_subject_label: activeHolidays[0]!.title,
      next_subject_label: null,
      ends_at: null,
      next_starts_at: null,
      online_lounge_count: onlineLoungeCount,
      evaluated_at: evaluatedAtIso,
    };
  }

  const activeNonCancelled = effectiveSlots.find((s) => {
    if (s.is_cancelled_live) return false;
    const start = parseTimeToMinutes(s.start_time);
    const end = parseTimeToMinutes(s.end_time);
    return nowMins >= start && nowMins < end;
  });

  const nextClass = effectiveSlots.find((s) => {
    if (s.is_cancelled_live) return false;
    return parseTimeToMinutes(s.start_time) > nowMins;
  });

  if (activeNonCancelled) {
    return {
      section_id: sectionId,
      section_code: sectionCode,
      current_state: 'in_class',
      active_subject_label: `${activeNonCancelled.subject_name} (${activeNonCancelled.room})`,
      next_subject_label: nextClass ? nextClass.subject_name : null,
      ends_at: activeNonCancelled.end_time,
      next_starts_at: nextClass ? nextClass.start_time : null,
      online_lounge_count: onlineLoungeCount,
      evaluated_at: evaluatedAtIso,
    };
  }

  const activeCancelled = effectiveSlots.find((s) => {
    if (!s.is_cancelled_live) return false;
    const start = parseTimeToMinutes(s.start_time);
    const end = parseTimeToMinutes(s.end_time);
    return nowMins >= start && nowMins < end;
  });

  if (activeCancelled) {
    return {
      section_id: sectionId,
      section_code: sectionCode,
      current_state: 'cancelled_window',
      active_subject_label: `${activeCancelled.subject_name} (Cancelled)`,
      next_subject_label: nextClass ? nextClass.subject_name : null,
      ends_at: activeCancelled.end_time,
      next_starts_at: nextClass ? nextClass.start_time : null,
      online_lounge_count: onlineLoungeCount,
      evaluated_at: evaluatedAtIso,
    };
  }

  if (nextClass) {
    return {
      section_id: sectionId,
      section_code: sectionCode,
      current_state: 'free_cushion',
      active_subject_label: null,
      next_subject_label: nextClass.subject_name,
      ends_at: nextClass.start_time,
      next_starts_at: nextClass.start_time,
      online_lounge_count: onlineLoungeCount,
      evaluated_at: evaluatedAtIso,
    };
  }

  return {
    section_id: sectionId,
    section_code: sectionCode,
    current_state: 'after_hours',
    active_subject_label: null,
    next_subject_label: null,
    ends_at: null,
    next_starts_at: null,
    online_lounge_count: onlineLoungeCount,
    evaluated_at: evaluatedAtIso,
  };
}
