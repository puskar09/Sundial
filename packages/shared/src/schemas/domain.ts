import { z } from 'zod';
import { DATE_REGEX, TIME_REGEX, parseTimeToMinutes } from '../engines/timeUtils.js';

export const UserRoleSchema = z.enum(['student', 'cr', 'teacher', 'admin']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const AcademicModeSchema = z.enum(['college', 'school']);
export type AcademicMode = z.infer<typeof AcademicModeSchema>;

export const ThemeModeSchema = z.enum(['light', 'dark', 'system']);
export type ThemeMode = z.infer<typeof ThemeModeSchema>;

export const UserPreferencesSchema = z.object({
  theme: ThemeModeSchema.default('light'),
  enable_3d_orb: z.boolean().default(true),
  enable_cultural_moods: z.boolean().default(true),
  enable_micro_audio: z.boolean().default(false),
  reduced_motion: z.boolean().default(false),
  allow_cross_branch_discovery: z.boolean().default(false),
  alarm_lead_minutes: z.number().int().min(1).max(120).default(15),
  alarms_enabled: z.boolean().default(true),
});
export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

export const DEFAULT_USER_PREFERENCES: UserPreferences = UserPreferencesSchema.parse({});

export const TimeStringSchema = z
  .string()
  .regex(TIME_REGEX, 'Expected 24-hour time in HH:MM format');

export const DateStringSchema = z
  .string()
  .regex(DATE_REGEX, 'Expected date in YYYY-MM-DD format');

export const AttendanceThresholdSchema = z
  .number()
  .refine(
    (v) => Number.isFinite(v) && Math.round(v * 10000) >= 1 && Math.round(v * 10000) <= 9999,
    'attendance_threshold must be strictly between 0 and 1 (basis points 1..9999)',
  );

// 1. Users
export const UserSchema = z.object({
  id: z.string(),
  name: z.string(),
  email_or_handle: z.string(),
  role: UserRoleSchema,
  roll_number: z.string().nullable(),
  section_id: z.string().nullable(),
  lab_batch: z.string(),
  academic_mode: AcademicModeSchema,
  preferences_json: UserPreferencesSchema,
  is_deleted: z.boolean(),
  created_at: z.string(),
});
export type UserDTO = z.infer<typeof UserSchema>;

// Strictly privacy-stripped peer DTO for section rosters
export const PublicRosterMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  role: UserRoleSchema,
  roll_number: z.string().nullable(),
  section_id: z.string().nullable(),
  lab_batch: z.string(),
  academic_mode: AcademicModeSchema,
});
export type PublicRosterMemberDTO = z.infer<typeof PublicRosterMemberSchema>;

// 2. Sections
export const SectionSchema = z.object({
  id: z.string(),
  code: z.string(),
  department: z.string(),
  semester_or_grade: z.string(),
  batches: z.array(z.string().min(1)),
  primary_cr_user_id: z.string().nullable(),
  backup_cr_user_id: z.string().nullable(),
  attendance_threshold: z.number(),
  is_deleted: z.boolean(),
  created_at: z.string(),
});
export type SectionDTO = z.infer<typeof SectionSchema>;

// 3. Subjects
export const SessionTypeSchema = z.enum(['lecture', 'lab', 'tutorial', 'period']);
export type SessionType = z.infer<typeof SessionTypeSchema>;

export const SubjectSchema = z.object({
  id: z.string(),
  section_id: z.string(),
  code: z.string(),
  name: z.string(),
  session_type: SessionTypeSchema,
  unit_weight: z.number().int().min(1),
  teacher_id: z.string().nullable(),
  accent_color_token: z.string(),
  is_deleted: z.boolean(),
  created_at: z.string(),
});
export type SubjectDTO = z.infer<typeof SubjectSchema>;

// 4. Timetable Slots
export const SlotSourceSchema = z.enum(['manual', 'ocr_draft', 'seeded']);
export type SlotSource = z.infer<typeof SlotSourceSchema>;

export const TimetableSlotSchema = z.object({
  id: z.string(),
  section_id: z.string(),
  subject_id: z.string(),
  teacher_id: z.string().nullable(),
  day_of_week: z.number().int().min(0).max(6),
  start_time: TimeStringSchema,
  end_time: TimeStringSchema,
  room: z.string(),
  lab_batch: z.string(),
  source: SlotSourceSchema,
  is_deleted: z.boolean(),
  created_at: z.string(),
});
export type TimetableSlotDTO = z.infer<typeof TimetableSlotSchema>;

// 5. Slot Overrides
export const OverrideTypeSchema = z.enum([
  'cancelled',
  'delayed',
  'room_shifted',
  'swapped',
  'extra_class',
]);
export type OverrideType = z.infer<typeof OverrideTypeSchema>;

export const OverrideReasonCodeSchema = z.enum([
  'faculty_meeting',
  'delayed_15m',
  'room_shifted',
  'faculty_swap',
  'lab_issue',
  'class_cancelled',
  'custom',
]);
export type OverrideReasonCode = z.infer<typeof OverrideReasonCodeSchema>;

export const VerificationStateSchema = z.enum([
  'pending_teacher_ack',
  'teacher_verified',
  'admin_verified',
  'reverted',
]);
export type VerificationState = z.infer<typeof VerificationStateSchema>;

export const OverrideCreatorRoleSchema = z.enum(['teacher', 'cr', 'admin']);
export type OverrideCreatorRole = z.infer<typeof OverrideCreatorRoleSchema>;

export const SlotOverrideSchema = z.object({
  id: z.string(),
  slot_id: z.string().nullable(),
  section_id: z.string(),
  target_date: DateStringSchema,
  override_type: OverrideTypeSchema,
  reason_code: OverrideReasonCodeSchema,
  custom_note: z.string().nullable(),
  new_start_time: TimeStringSchema.nullable(),
  new_end_time: TimeStringSchema.nullable(),
  new_room: z.string().nullable(),
  swapped_with_teacher_id: z.string().nullable(),
  extra_subject_id: z.string().nullable(),
  extra_teacher_id: z.string().nullable(),
  extra_lab_batch: z.string().nullable(),
  created_by_user_id: z.string(),
  created_by_role: OverrideCreatorRoleSchema,
  verification_state: VerificationStateSchema,
  verified_by_user_id: z.string().nullable(),
  created_at: z.string(),
});
export type SlotOverrideDTO = z.infer<typeof SlotOverrideSchema>;

// 6. Faculty Swap Requests
export const SwapStatusSchema = z.enum(['pending', 'accepted', 'declined', 'cancelled']);
export type SwapStatus = z.infer<typeof SwapStatusSchema>;

export const FacultySwapRequestSchema = z.object({
  id: z.string(),
  from_slot_id: z.string(),
  to_slot_id: z.string(),
  target_date: DateStringSchema,
  requester_teacher_id: z.string(),
  target_teacher_id: z.string(),
  status: SwapStatusSchema,
  note: z.string().nullable(),
  created_at: z.string(),
});
export type FacultySwapRequestDTO = z.infer<typeof FacultySwapRequestSchema>;

// 7. Attendance Sessions & Records
export const AttendanceSessionStatusSchema = z.enum([
  'conducted',
  'auto_excluded_cancelled',
  'auto_excluded_holiday',
]);
export type AttendanceSessionStatus = z.infer<typeof AttendanceSessionStatusSchema>;

export const AttendanceSessionSchema = z.object({
  id: z.string(),
  slot_id: z.string().nullable(),
  override_id: z.string().nullable(),
  subject_id: z.string(),
  section_id: z.string(),
  lab_batch: z.string(),
  session_date: DateStringSchema,
  unit_weight: z.number().int().min(1),
  marked_by_teacher_id: z.string().nullable(),
  status: AttendanceSessionStatusSchema,
  is_deleted: z.boolean(),
  created_at: z.string(),
});
export type AttendanceSessionDTO = z.infer<typeof AttendanceSessionSchema>;

export const AttendanceRecordSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  student_id: z.string(),
  present: z.boolean(),
  updated_at: z.string(),
});
export type AttendanceRecordDTO = z.infer<typeof AttendanceRecordSchema>;

// 8. Calendar Events
export const CalendarScopeSchema = z.enum(['campus_global', 'section', 'personal']);
export type CalendarScope = z.infer<typeof CalendarScopeSchema>;

export const CalendarEventTypeSchema = z.enum([
  'holiday',
  'exam',
  'fest',
  'cultural',
  'assignment_deadline',
  'routine_block',
]);
export type CalendarEventType = z.infer<typeof CalendarEventTypeSchema>;

export const CulturalThemeTagSchema = z.enum([
  'diwali',
  'holi',
  'exam_zen',
  'campus_fest',
  'monsoon',
]);
export type CulturalThemeTag = z.infer<typeof CulturalThemeTagSchema>;

export const CalendarEventSchema = z.object({
  id: z.string(),
  scope: CalendarScopeSchema,
  section_id: z.string().nullable(),
  owner_user_id: z.string().nullable(),
  title: z.string(),
  event_type: CalendarEventTypeSchema,
  start_datetime: z.string(),
  end_datetime: z.string(),
  cultural_theme_tag: CulturalThemeTagSchema.nullable(),
  excludes_attendance: z.boolean(),
  is_deleted: z.boolean(),
  created_at: z.string(),
});
export type CalendarEventDTO = z.infer<typeof CalendarEventSchema>;

// 9. Section Space Items
export const SpaceItemTypeSchema = z.enum([
  'announcement',
  'chat_note',
  'pinned_notice',
  'timing_poll',
]);
export type SpaceItemType = z.infer<typeof SpaceItemTypeSchema>;

export const PollOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
});
export type PollOption = z.infer<typeof PollOptionSchema>;

export const SectionSpaceItemSchema = z.object({
  id: z.string(),
  section_id: z.string(),
  author_id: z.string(),
  item_type: SpaceItemTypeSchema,
  content: z.string(),
  is_pinned: z.boolean(),
  expires_at: z.string().nullable(),
  poll_options_json: z.array(PollOptionSchema).nullable(),
  poll_results: z
    .object({
      counts: z.record(z.string(), z.number().int().nonnegative()),
      total_votes: z.number().int().nonnegative(),
      my_vote: z.string().nullable(),
    })
    .nullable(),
  is_deleted: z.boolean(),
  created_at: z.string(),
});
export type SectionSpaceItemDTO = z.infer<typeof SectionSpaceItemSchema>;

// 10. Mutation Audit Log
export const AuditOperationSchema = z.enum(['append', 'update', 'delete', 'override']);
export type AuditOperation = z.infer<typeof AuditOperationSchema>;

export const AuditEntityTypeSchema = z.enum([
  'section',
  'user',
  'subject',
  'timetable_slot',
  'slot_override',
  'attendance_session',
  'calendar_event',
  'section_space_item',
  'faculty_swap_request',
]);
export type AuditEntityType = z.infer<typeof AuditEntityTypeSchema>;

export const MutationAuditLogSchema = z.object({
  id: z.string(),
  actor_id: z.string(),
  actor_role: UserRoleSchema,
  entity_type: AuditEntityTypeSchema,
  entity_id: z.string(),
  operation: AuditOperationSchema,
  before_json: z.unknown().nullable(),
  after_json: z.unknown().nullable(),
  undone_at: z.string().nullable(),
  created_at: z.string(),
});
export type MutationAuditLogDTO = z.infer<typeof MutationAuditLogSchema>;

// Supporting DTOs (Section 8.2 Live Status, OCR Draft, SSE Event)
export const SectionLiveStateSchema = z.enum([
  'in_class',
  'free_cushion',
  'cancelled_window',
  'holiday',
  'after_hours',
]);
export type SectionLiveState = z.infer<typeof SectionLiveStateSchema>;

export const SectionLiveStatusSchema = z.object({
  section_id: z.string(),
  section_code: z.string(),
  current_state: SectionLiveStateSchema,
  active_subject_label: z.string().nullable(),
  next_subject_label: z.string().nullable(),
  ends_at: z.string().nullable(),
  next_starts_at: z.string().nullable(),
  online_lounge_count: z.number().int().nonnegative(),
  evaluated_at: z.string(),
});
export type SectionLiveStatusDTO = z.infer<typeof SectionLiveStatusSchema>;

export const DraftSlotSchema = z.object({
  temp_id: z.string(),
  day_of_week: z.number().int().min(0).max(6),
  start_time: TimeStringSchema,
  end_time: TimeStringSchema,
  subject_name: z.string().min(1),
  subject_code_hint: z.string().nullable(),
  room: z.string(),
  teacher_hint: z.string().nullable(),
  lab_batch: z.string().default('ALL'),
  session_type: SessionTypeSchema.default('lecture'),
  confidence: z.number().min(0).max(1),
  low_confidence: z.boolean(),
  raw_text: z.string(),
});
export type DraftSlotDTO = z.infer<typeof DraftSlotSchema>;

export const LiveEventSchema = z.object({
  event_id: z.string(),
  channel: z.string(),
  event_type: z.string(),
  section_id: z.string(),
  timestamp: z.string(),
  payload: z.record(z.string(), z.unknown()),
});
export type LiveEventDTO = z.infer<typeof LiveEventSchema>;

// --- Request Validation Schemas ---

export const AuthEnterRequestSchema = z.object({
  role: UserRoleSchema.optional(),
  user_id: z.string().min(1).optional(),
  email_or_handle: z.string().min(1).optional(),
  password: z.string().min(1).optional(),
});

export const AuthRegisterRequestSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100),
  email_or_handle: z
    .string()
    .trim()
    .min(3, 'Email or handle must be at least 3 characters')
    .max(120),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  role: z.enum(['student', 'teacher']).default('student'),
  section_id: z.string().min(1).nullable().optional(),
  lab_batch: z.string().trim().min(1).max(16).default('ALL'),
  roll_number: z.string().trim().min(1).max(32).nullable().optional(),
  academic_mode: AcademicModeSchema.default('college'),
});

export const DemoSwitchRoleRequestSchema = z.object({
  role: UserRoleSchema.optional(),
  user_id: z.string().min(1).optional(),
});

export const UpdateMyPreferencesRequestSchema = z.object({
  preferences: UserPreferencesSchema.partial().optional(),
  academic_mode: AcademicModeSchema.optional(),
  section_id: z.string().min(1).optional(),
  lab_batch: z.string().min(1).optional(),
  roll_number: z.string().min(1).nullable().optional(),
});

export const CreateSectionRequestSchema = z.object({
  code: z.string().trim().min(1).max(32),
  department: z.string().trim().min(1).max(64),
  semester_or_grade: z.string().trim().min(1).max(64),
  batches: z.array(z.string().trim().min(1).max(16)).min(1).default(['B1', 'B2']),
  primary_cr_user_id: z.string().nullable().optional(),
  backup_cr_user_id: z.string().nullable().optional(),
  attendance_threshold: AttendanceThresholdSchema.default(0.75),
});

export const UpdateSectionRequestSchema = CreateSectionRequestSchema.partial();

export const CreateUserRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email_or_handle: z.string().trim().min(2).max(120),
  role: UserRoleSchema,
  roll_number: z.string().trim().min(1).max(32).nullable().optional(),
  section_id: z.string().min(1).nullable().optional(),
  lab_batch: z.string().trim().min(1).max(16).default('ALL'),
  academic_mode: AcademicModeSchema.default('college'),
  password: z.string().min(4).max(128).optional(),
});

export const UpdateUserRequestSchema = CreateUserRequestSchema.partial();

export const CreateSubjectRequestSchema = z.object({
  section_id: z.string().min(1),
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(120),
  session_type: SessionTypeSchema.default('lecture'),
  unit_weight: z.number().int().min(1).max(10).default(1),
  teacher_id: z.string().min(1).nullable().optional(),
  accent_color_token: z.string().trim().min(1).max(32).default('amber'),
});

export const UpdateSubjectRequestSchema = CreateSubjectRequestSchema.partial();

export const CreateSlotRequestSchema = z
  .object({
    section_id: z.string().min(1),
    subject_id: z.string().min(1),
    teacher_id: z.string().min(1).nullable().optional(),
    day_of_week: z.number().int().min(0).max(6),
    start_time: TimeStringSchema,
    end_time: TimeStringSchema,
    room: z.string().trim().min(1).max(64),
    lab_batch: z.string().trim().min(1).max(16).default('ALL'),
    source: SlotSourceSchema.default('manual'),
  })
  .refine(
    (v) => parseTimeToMinutes(v.start_time) < parseTimeToMinutes(v.end_time),
    { message: 'start_time must be earlier than end_time', path: ['end_time'] },
  );

export const UpdateSlotRequestSchema = z.object({
  subject_id: z.string().min(1).optional(),
  teacher_id: z.string().min(1).nullable().optional(),
  day_of_week: z.number().int().min(0).max(6).optional(),
  start_time: TimeStringSchema.optional(),
  end_time: TimeStringSchema.optional(),
  room: z.string().trim().min(1).max(64).optional(),
  lab_batch: z.string().trim().min(1).max(16).optional(),
});

export const CheckConflictsRequestSchema = z
  .object({
    exclude_slot_id: z.string().optional(),
    section_id: z.string().min(1),
    teacher_id: z.string().min(1).nullable().optional(),
    day_of_week: z.number().int().min(0).max(6),
    start_time: TimeStringSchema,
    end_time: TimeStringSchema,
    room: z.string().trim().min(1).max(64),
    lab_batch: z.string().trim().min(1).max(16).default('ALL'),
  })
  .refine(
    (v) => parseTimeToMinutes(v.start_time) < parseTimeToMinutes(v.end_time),
    { message: 'start_time must be earlier than end_time', path: ['end_time'] },
  );

export const CommitDraftSlotInputSchema = z
  .object({
    subject_id: z.string().min(1).optional(),
    subject_name: z.string().trim().min(1).max(120).optional(),
    subject_code: z.string().trim().min(1).max(32).optional(),
    session_type: SessionTypeSchema.default('lecture'),
    unit_weight: z.number().int().min(1).max(10).default(1),
    teacher_id: z.string().min(1).nullable().optional(),
    day_of_week: z.number().int().min(0).max(6),
    start_time: TimeStringSchema,
    end_time: TimeStringSchema,
    room: z.string().trim().min(1).max(64).default('TBD'),
    lab_batch: z.string().trim().min(1).max(16).default('ALL'),
  })
  .refine(
    (v) => Boolean(v.subject_id || v.subject_name),
    { message: 'Either subject_id or subject_name is required' },
  )
  .refine(
    (v) => parseTimeToMinutes(v.start_time) < parseTimeToMinutes(v.end_time),
    { message: 'start_time must be earlier than end_time', path: ['end_time'] },
  );

export const CommitDraftRequestSchema = z.object({
  section_id: z.string().min(1),
  replace_existing: z.boolean().default(false),
  slots: z.array(CommitDraftSlotInputSchema).min(1),
});

export const StudentImportTimetableRequestSchema = z.object({
  timetable_name: z.string().trim().min(1).max(48).optional(),
  replace_existing: z.boolean().default(true),
  slots: z.array(CommitDraftSlotInputSchema).min(1),
});

export const CreateOverrideRequestSchema = z
  .object({
    slot_id: z.string().min(1).nullable().optional(),
    section_id: z.string().min(1),
    target_date: DateStringSchema,
    override_type: OverrideTypeSchema,
    reason_code: OverrideReasonCodeSchema,
    custom_note: z.string().max(500).nullable().optional(),
    new_start_time: TimeStringSchema.nullable().optional(),
    new_end_time: TimeStringSchema.nullable().optional(),
    new_room: z.string().trim().min(1).max(64).nullable().optional(),
    swapped_with_teacher_id: z.string().min(1).nullable().optional(),
    extra_subject_id: z.string().min(1).nullable().optional(),
    extra_teacher_id: z.string().min(1).nullable().optional(),
    extra_lab_batch: z.string().trim().min(1).max(16).nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.override_type !== 'extra_class' && !v.slot_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'slot_id is required unless override_type is extra_class',
        path: ['slot_id'],
      });
    }
    if (v.override_type === 'extra_class') {
      if (!v.extra_subject_id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'extra_subject_id is required for extra_class',
          path: ['extra_subject_id'],
        });
      }
      if (!v.new_start_time || !v.new_end_time) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'new_start_time and new_end_time are required for extra_class',
          path: ['new_start_time'],
        });
      }
    }
    if (v.new_start_time && v.new_end_time) {
      if (parseTimeToMinutes(v.new_start_time) >= parseTimeToMinutes(v.new_end_time)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'new_start_time must be earlier than new_end_time',
          path: ['new_end_time'],
        });
      }
    }
  });

export const CreateSwapRequestSchema = z.object({
  from_slot_id: z.string().min(1),
  to_slot_id: z.string().min(1),
  target_date: DateStringSchema,
  note: z.string().max(500).nullable().optional(),
});

export const RespondSwapRequestSchema = z.object({
  action: z.enum(['accept', 'decline', 'cancel']),
});

export const AttendanceMarkEntrySchema = z.object({
  student_id: z.string().min(1),
  present: z.boolean(),
});

export const CreateAttendanceSessionRequestSchema = z.object({
  slot_id: z.string().min(1).nullable().optional(),
  override_id: z.string().min(1).nullable().optional(),
  subject_id: z.string().min(1),
  section_id: z.string().min(1),
  lab_batch: z.string().trim().min(1).max(16).default('ALL'),
  session_date: DateStringSchema,
  unit_weight: z.number().int().min(1).max(10).optional(),
  status: AttendanceSessionStatusSchema.default('conducted'),
  records: z.array(AttendanceMarkEntrySchema).default([]),
});

export const UpdateAttendanceSessionRequestSchema = z.object({
  status: AttendanceSessionStatusSchema.optional(),
  unit_weight: z.number().int().min(1).max(10).optional(),
  records: z.array(AttendanceMarkEntrySchema).optional(),
});

export const CreateCalendarEventRequestSchema = z
  .object({
    scope: CalendarScopeSchema,
    section_id: z.string().min(1).nullable().optional(),
    title: z.string().trim().min(1).max(160),
    event_type: CalendarEventTypeSchema,
    start_datetime: z.string().min(1),
    end_datetime: z.string().min(1),
    cultural_theme_tag: CulturalThemeTagSchema.nullable().optional(),
    excludes_attendance: z.boolean().default(false),
  })
  .refine(
    (v) => v.start_datetime <= v.end_datetime,
    { message: 'start_datetime must not be after end_datetime', path: ['end_datetime'] },
  );

export const UpdateCalendarEventRequestSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  event_type: CalendarEventTypeSchema.optional(),
  start_datetime: z.string().min(1).optional(),
  end_datetime: z.string().min(1).optional(),
  cultural_theme_tag: CulturalThemeTagSchema.nullable().optional(),
  excludes_attendance: z.boolean().optional(),
});

export const CreateSpaceItemRequestSchema = z
  .object({
    item_type: SpaceItemTypeSchema,
    content: z.string().trim().min(1).max(2000),
    is_pinned: z.boolean().default(false),
    expires_at: z.string().nullable().optional(),
    poll_options: z.array(PollOptionSchema).min(2).max(10).nullable().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.item_type === 'timing_poll' && (!v.poll_options || v.poll_options.length < 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'timing_poll requires at least 2 poll_options',
        path: ['poll_options'],
      });
    }
  });

export const VotePollRequestSchema = z.object({
  option_id: z.string().min(1),
});

export const PinSpaceItemRequestSchema = z.object({
  is_pinned: z.boolean(),
});

export const RealtimeTicketRequestSchema = z.object({
  section_id: z.string().min(1),
});
