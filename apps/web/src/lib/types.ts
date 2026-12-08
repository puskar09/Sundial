/**
 * Shared V1 UI helper types + pure helpers (days, time-travel, labels).
 * DTOs are re-exported from the frozen V0 contract package.
 */
import type {
  AcademicMode,
  AlarmContext,
  AttendanceMetrics,
  AttendanceRecordDTO,
  AttendanceSessionDTO,
  AttendanceSessionStatus,
  CalendarEventDTO,
  CalendarEventType,
  CalendarScope,
  CulturalThemeTag,
  EffectiveDaySlot,
  FacultySwapRequestDTO,
  MutationAuditLogDTO,
  PollOption,
  PublicRosterMemberDTO,
  RoutineCushionResult,
  SectionDTO,
  SectionSpaceItemDTO,
  SlotOverrideDTO,
  SpaceItemType,
  SubjectAttendanceSummary,
  SubjectDTO,
  SwapStatus,
  TimetableSlotDTO,
  UserDTO,
  UserPreferences,
  UserRole,
} from '@smart-timetable/shared';

export type {
  AcademicMode,
  AlarmContext,
  AttendanceMetrics,
  AttendanceRecordDTO,
  AttendanceSessionDTO,
  AttendanceSessionStatus,
  CalendarEventDTO,
  CalendarEventType,
  CalendarScope,
  CulturalThemeTag,
  EffectiveDaySlot,
  FacultySwapRequestDTO,
  MutationAuditLogDTO,
  PollOption,
  PublicRosterMemberDTO,
  RoutineCushionResult,
  SectionDTO,
  SectionSpaceItemDTO,
  SlotOverrideDTO,
  SpaceItemType,
  SubjectAttendanceSummary,
  SubjectDTO,
  SwapStatus,
  TimetableSlotDTO,
  UserDTO,
  UserPreferences,
  UserRole,
};

export type AppTab = 'timetable' | 'attendance' | 'calendar' | 'campus' | 'settings';

export interface AttendanceSessionWithRecordsDTO extends AttendanceSessionDTO {
  records: AttendanceRecordDTO[];
}

export interface StudentSubjectAttendanceItem extends SubjectAttendanceSummary {
  subject_code: string;
  subject_name: string;
  session_type: 'lecture' | 'lab' | 'tutorial' | 'period';
  unit_weight: number;
  what_if_projection?: AttendanceMetrics;
}

export interface StudentAttendanceSummaryResponse {
  student_id: string;
  section_id: string;
  section_code: string;
  lab_batch: string;
  attendance_threshold: number;
  overall: AttendanceMetrics;
  subjects: StudentSubjectAttendanceItem[];
}

export interface SectionRosterResponse {
  section_id: string;
  section_code: string;
  total_joined: number;
  members: Array<UserDTO | PublicRosterMemberDTO>;
}

export interface SectionPresenceTodayResponse {
  section_id: string;
  section_code: string;
  date: string;
  total_students: number;
  present_count: number;
  sessions_marked: number;
  presence_label: string;
}

export interface RoutineCushionApiResponse extends RoutineCushionResult {
  effective_slots: EffectiveDaySlot[];
  alarms: AlarmContext[];
}

export type ThemeName = 'light' | 'dark';

export type LiveStreamStatus = 'connecting' | 'live' | 'reconnecting' | 'idle';

/** Mon–Sat as the college week. day_of_week: 0=Sunday … 6=Saturday (V0 contract). */
export const WEEK_DAYS: ReadonlyArray<{ dow: number; short: string; long: string }> = [
  { dow: 1, short: 'Mon', long: 'Monday' },
  { dow: 2, short: 'Tue', long: 'Tuesday' },
  { dow: 3, short: 'Wed', long: 'Wednesday' },
  { dow: 4, short: 'Thu', long: 'Thursday' },
  { dow: 5, short: 'Fri', long: 'Friday' },
  { dow: 6, short: 'Sat', long: 'Saturday' },
];

export const ROLE_LABEL: Record<UserRole, string> = {
  student: 'Student',
  cr: 'Class Rep',
  teacher: 'Teacher',
  admin: 'Admin',
};

/** Presentation Mode time-travel presets (campus wall-clock). */
export const TIME_PRESETS: ReadonlyArray<{ time: string; label: string; hint: string }> = [
  { time: '09:15', label: '09:15', hint: 'Morning, first period' },
  { time: '10:42', label: '10:42', hint: 'Live class in progress' },
  { time: '11:05', label: '11:05', hint: 'Between periods' },
  { time: '14:00', label: '14:00', hint: 'After lunch' },
];

export interface SimulatedClock {
  /** Local ISO without offset, e.g. 2026-03-09T10:42:00 — read as campus wall-clock by the server. */
  iso: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function toDateString(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Real "today", but Sunday rolls forward to Monday so the demo always has a class day. */
export function demoDate(now: Date = new Date()): string {
  const d = new Date(now);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1);
  return toDateString(d);
}

export function buildSimulatedClock(time: string, date: string = demoDate()): SimulatedClock {
  return { iso: `${date}T${time}:00`, date, time };
}

/** Parses "YYYY-MM-DD" as a local-time Date (noon, DST-safe). */
export function parseDateLocal(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12, 0, 0);
}

export function dayOfWeekOf(date: string): number {
  return parseDateLocal(date).getDay();
}

/** The YYYY-MM-DD for `dow` (1..6) in the Mon-based week containing `date`. */
export function dateForWeekday(date: string, dow: number): string {
  const d = parseDateLocal(date);
  const current = d.getDay() === 0 ? 7 : d.getDay();
  d.setDate(d.getDate() + (dow - current));
  return toDateString(d);
}

export function formatClock12(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const hour = h ?? 0;
  const suffix = hour >= 12 ? 'pm' : 'am';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${pad(m ?? 0)}${suffix}`;
}

export function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export const REASON_LABEL: Record<string, string> = {
  faculty_meeting: 'Faculty Meeting',
  delayed_15m: 'Delayed 15m',
  room_shifted: 'Room Shifted',
  faculty_swap: 'Faculty Swap',
  lab_issue: 'Lab Issue',
  class_cancelled: 'Class Cancelled',
  custom: 'Custom Note',
};

export type CrudOp = 'append' | 'update' | 'delete' | 'override';

/** An undoable mutation surfaced in the 8-second Undo toast. */
export interface UndoableAction {
  actionId: string;
  label: string;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}
