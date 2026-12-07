import {
  DEFAULT_USER_PREFERENCES,
  UserPreferencesSchema,
  type AttendanceSessionDTO,
  type CalendarEventDTO,
  type FacultySwapRequestDTO,
  type MutationAuditLogDTO,
  type PollOption,
  type PublicRosterMemberDTO,
  type SectionDTO,
  type SectionSpaceItemDTO,
  type SlotOverrideDTO,
  type SubjectDTO,
  type TimetableSlotDTO,
  type UserDTO,
  type UserPreferences,
} from '@smart-timetable/shared';
import type {
  AttendanceSessionRow,
  CalendarEventRow,
  FacultySwapRequestRow,
  MutationAuditLogRow,
  SectionRow,
  SectionSpaceItemRow,
  SlotOverrideRow,
  SubjectRow,
  TimetableSlotRow,
  UserRow,
} from '../db/schema.js';

export function parseUserPreferences(raw: string): UserPreferences {
  try {
    const parsed = JSON.parse(raw) as unknown;
    const result = UserPreferencesSchema.safeParse(parsed);
    return result.success ? result.data : { ...DEFAULT_USER_PREFERENCES };
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function parseJsonArray<T>(raw: string | null, fallback: T[]): T[] {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

export function parseJsonObject<T extends Record<string, unknown>>(
  raw: string | null,
  fallback: T,
): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/**
 * Full User DTO for authenticated self or Admin/Teacher management.
 * Never includes credentials or password hashes.
 */
export function serializeUser(row: UserRow): UserDTO {
  return {
    id: row.id,
    name: row.name,
    email_or_handle: row.email_or_handle,
    role: row.role as UserDTO['role'],
    roll_number: row.roll_number,
    section_id: row.section_id,
    lab_batch: row.lab_batch,
    academic_mode: row.academic_mode as UserDTO['academic_mode'],
    preferences_json: parseUserPreferences(row.preferences_json),
    is_deleted: row.is_deleted,
    created_at: row.created_at,
  };
}

/**
 * STRICT PRIVACY FIREWALL SERIALIZER for Student/CR peer roster lookups.
 * Strips email_or_handle, preferences_json, attendance data, and all private metadata.
 */
export function serializePublicRosterMember(row: UserRow): PublicRosterMemberDTO {
  return {
    id: row.id,
    name: row.name,
    role: row.role as PublicRosterMemberDTO['role'],
    roll_number: row.roll_number,
    section_id: row.section_id,
    lab_batch: row.lab_batch,
    academic_mode: row.academic_mode as PublicRosterMemberDTO['academic_mode'],
  };
}

export function serializeSection(row: SectionRow): SectionDTO {
  return {
    id: row.id,
    code: row.code,
    department: row.department,
    semester_or_grade: row.semester_or_grade,
    batches: parseJsonArray<string>(row.batches_json, ['B1', 'B2']),
    primary_cr_user_id: row.primary_cr_user_id,
    backup_cr_user_id: row.backup_cr_user_id,
    attendance_threshold: row.attendance_threshold,
    is_deleted: row.is_deleted,
    created_at: row.created_at,
  };
}

export function serializeSubject(row: SubjectRow): SubjectDTO {
  return {
    id: row.id,
    section_id: row.section_id,
    code: row.code,
    name: row.name,
    session_type: row.session_type as SubjectDTO['session_type'],
    unit_weight: row.unit_weight,
    teacher_id: row.teacher_id,
    accent_color_token: row.accent_color_token,
    is_deleted: row.is_deleted,
    created_at: row.created_at,
  };
}

export function serializeSlot(row: TimetableSlotRow): TimetableSlotDTO {
  return {
    id: row.id,
    section_id: row.section_id,
    subject_id: row.subject_id,
    teacher_id: row.teacher_id,
    day_of_week: row.day_of_week,
    start_time: row.start_time,
    end_time: row.end_time,
    room: row.room,
    lab_batch: row.lab_batch,
    source: row.source as TimetableSlotDTO['source'],
    is_deleted: row.is_deleted,
    created_at: row.created_at,
  };
}

export function serializeOverride(row: SlotOverrideRow): SlotOverrideDTO {
  return {
    id: row.id,
    slot_id: row.slot_id,
    section_id: row.section_id,
    target_date: row.target_date,
    override_type: row.override_type as SlotOverrideDTO['override_type'],
    reason_code: row.reason_code as SlotOverrideDTO['reason_code'],
    custom_note: row.custom_note,
    new_start_time: row.new_start_time,
    new_end_time: row.new_end_time,
    new_room: row.new_room,
    swapped_with_teacher_id: row.swapped_with_teacher_id,
    extra_subject_id: row.extra_subject_id,
    extra_teacher_id: row.extra_teacher_id,
    extra_lab_batch: row.extra_lab_batch,
    created_by_user_id: row.created_by_user_id,
    created_by_role: row.created_by_role as SlotOverrideDTO['created_by_role'],
    verification_state: row.verification_state as SlotOverrideDTO['verification_state'],
    verified_by_user_id: row.verified_by_user_id,
    created_at: row.created_at,
  };
}

export function serializeSwap(row: FacultySwapRequestRow): FacultySwapRequestDTO {
  return {
    id: row.id,
    from_slot_id: row.from_slot_id,
    to_slot_id: row.to_slot_id,
    target_date: row.target_date,
    requester_teacher_id: row.requester_teacher_id,
    target_teacher_id: row.target_teacher_id,
    status: row.status as FacultySwapRequestDTO['status'],
    note: row.note,
    created_at: row.created_at,
  };
}

export function serializeAttendanceSession(row: AttendanceSessionRow): AttendanceSessionDTO {
  return {
    id: row.id,
    slot_id: row.slot_id,
    override_id: row.override_id,
    subject_id: row.subject_id,
    section_id: row.section_id,
    lab_batch: row.lab_batch,
    session_date: row.session_date,
    unit_weight: row.unit_weight,
    marked_by_teacher_id: row.marked_by_teacher_id,
    status: row.status as AttendanceSessionDTO['status'],
    is_deleted: row.is_deleted,
    created_at: row.created_at,
  };
}

export function serializeCalendarEvent(row: CalendarEventRow): CalendarEventDTO {
  return {
    id: row.id,
    scope: row.scope as CalendarEventDTO['scope'],
    section_id: row.section_id,
    owner_user_id: row.owner_user_id,
    title: row.title,
    event_type: row.event_type as CalendarEventDTO['event_type'],
    start_datetime: row.start_datetime,
    end_datetime: row.end_datetime,
    cultural_theme_tag: row.cultural_theme_tag as CalendarEventDTO['cultural_theme_tag'],
    excludes_attendance: row.excludes_attendance,
    is_deleted: row.is_deleted,
    created_at: row.created_at,
  };
}

export function serializeSpaceItem(
  row: SectionSpaceItemRow,
  viewerUserId: string,
): SectionSpaceItemDTO {
  const options = row.poll_options_json
    ? parseJsonArray<PollOption>(row.poll_options_json, [])
    : null;

  let pollResults: SectionSpaceItemDTO['poll_results'] = null;
  if (options) {
    const votes = parseJsonObject<Record<string, string>>(row.poll_votes_json, {});
    const counts: Record<string, number> = {};
    for (const opt of options) {
      counts[opt.id] = 0;
    }
    let totalVotes = 0;
    for (const optionId of Object.values(votes)) {
      if (optionId in counts) {
        counts[optionId] = (counts[optionId] ?? 0) + 1;
        totalVotes += 1;
      }
    }
    pollResults = {
      counts,
      total_votes: totalVotes,
      my_vote: votes[viewerUserId] ?? null,
    };
  }

  return {
    id: row.id,
    section_id: row.section_id,
    author_id: row.author_id,
    item_type: row.item_type as SectionSpaceItemDTO['item_type'],
    content: row.content,
    is_pinned: row.is_pinned,
    expires_at: row.expires_at,
    poll_options_json: options,
    poll_results: pollResults,
    is_deleted: row.is_deleted,
    created_at: row.created_at,
  };
}

export function serializeAuditLog(row: MutationAuditLogRow): MutationAuditLogDTO {
  let beforeParsed: unknown = null;
  let afterParsed: unknown = null;
  try {
    beforeParsed = row.before_json ? (JSON.parse(row.before_json) as unknown) : null;
  } catch {
    beforeParsed = row.before_json;
  }
  try {
    afterParsed = row.after_json ? (JSON.parse(row.after_json) as unknown) : null;
  } catch {
    afterParsed = row.after_json;
  }

  return {
    id: row.id,
    actor_id: row.actor_id,
    actor_role: row.actor_role as MutationAuditLogDTO['actor_role'],
    entity_type: row.entity_type as MutationAuditLogDTO['entity_type'],
    entity_id: row.entity_id,
    operation: row.operation as MutationAuditLogDTO['operation'],
    before_json: beforeParsed,
    after_json: afterParsed,
    undone_at: row.undone_at,
    created_at: row.created_at,
  };
}
