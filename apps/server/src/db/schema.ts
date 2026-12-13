import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// 1. Sections
export const sections = sqliteTable('sections', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),
  department: text('department').notNull(),
  semester_or_grade: text('semester_or_grade').notNull(),
  batches_json: text('batches_json').notNull().default('["B1","B2"]'),
  primary_cr_user_id: text('primary_cr_user_id'),
  backup_cr_user_id: text('backup_cr_user_id'),
  attendance_threshold: real('attendance_threshold').notNull().default(0.75),
  is_deleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  created_at: text('created_at').notNull(),
});

// 2. Users (section_id nullable for Teachers/Admins)
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email_or_handle: text('email_or_handle').notNull(),
  role: text('role').notNull(), // student | cr | teacher | admin
  roll_number: text('roll_number'),
  section_id: text('section_id').references(() => sections.id),
  lab_batch: text('lab_batch').notNull().default('ALL'),
  academic_mode: text('academic_mode').notNull().default('college'), // college | school
  preferences_json: text('preferences_json').notNull(),
  is_deleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  created_at: text('created_at').notNull(),
});

// 3. Subjects
export const subjects = sqliteTable('subjects', {
  id: text('id').primaryKey(),
  section_id: text('section_id')
    .notNull()
    .references(() => sections.id),
  code: text('code').notNull(),
  name: text('name').notNull(),
  session_type: text('session_type').notNull().default('lecture'), // lecture | lab | tutorial | period
  unit_weight: integer('unit_weight').notNull().default(1),
  teacher_id: text('teacher_id').references(() => users.id),
  accent_color_token: text('accent_color_token').notNull().default('amber'),
  is_deleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  created_at: text('created_at').notNull(),
});

// 4. Timetable Slots
export const timetableSlots = sqliteTable('timetable_slots', {
  id: text('id').primaryKey(),
  section_id: text('section_id')
    .notNull()
    .references(() => sections.id),
  subject_id: text('subject_id')
    .notNull()
    .references(() => subjects.id),
  teacher_id: text('teacher_id').references(() => users.id),
  day_of_week: integer('day_of_week').notNull(), // 0..6
  start_time: text('start_time').notNull(),
  end_time: text('end_time').notNull(),
  room: text('room').notNull(),
  lab_batch: text('lab_batch').notNull().default('ALL'),
  source: text('source').notNull().default('manual'), // manual | ocr_draft | seeded
  is_deleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  created_at: text('created_at').notNull(),
});

// 5. Slot Overrides (Live Change Engine)
export const slotOverrides = sqliteTable('slot_overrides', {
  id: text('id').primaryKey(),
  slot_id: text('slot_id').references(() => timetableSlots.id), // nullable for extra_class
  section_id: text('section_id')
    .notNull()
    .references(() => sections.id),
  target_date: text('target_date').notNull(), // YYYY-MM-DD
  override_type: text('override_type').notNull(), // cancelled | delayed | room_shifted | swapped | extra_class
  reason_code: text('reason_code').notNull(),
  custom_note: text('custom_note'),
  new_start_time: text('new_start_time'),
  new_end_time: text('new_end_time'),
  new_room: text('new_room'),
  swapped_with_teacher_id: text('swapped_with_teacher_id').references(() => users.id),
  extra_subject_id: text('extra_subject_id').references(() => subjects.id),
  extra_teacher_id: text('extra_teacher_id').references(() => users.id),
  extra_lab_batch: text('extra_lab_batch'),
  created_by_user_id: text('created_by_user_id')
    .notNull()
    .references(() => users.id),
  created_by_role: text('created_by_role').notNull(), // teacher | cr | admin
  verification_state: text('verification_state').notNull(), // pending_teacher_ack | teacher_verified | admin_verified | reverted
  verified_by_user_id: text('verified_by_user_id').references(() => users.id),
  created_at: text('created_at').notNull(),
});

// 6. Faculty Swap Requests
export const facultySwapRequests = sqliteTable('faculty_swap_requests', {
  id: text('id').primaryKey(),
  from_slot_id: text('from_slot_id')
    .notNull()
    .references(() => timetableSlots.id),
  to_slot_id: text('to_slot_id')
    .notNull()
    .references(() => timetableSlots.id),
  target_date: text('target_date').notNull(),
  requester_teacher_id: text('requester_teacher_id')
    .notNull()
    .references(() => users.id),
  target_teacher_id: text('target_teacher_id')
    .notNull()
    .references(() => users.id),
  status: text('status').notNull().default('pending'), // pending | accepted | declined | cancelled
  note: text('note'),
  created_at: text('created_at').notNull(),
});

// 7a. Attendance Sessions (Official Roll-Call Only)
export const attendanceSessions = sqliteTable('attendance_sessions', {
  id: text('id').primaryKey(),
  slot_id: text('slot_id').references(() => timetableSlots.id),
  override_id: text('override_id').references(() => slotOverrides.id),
  subject_id: text('subject_id')
    .notNull()
    .references(() => subjects.id),
  section_id: text('section_id')
    .notNull()
    .references(() => sections.id),
  lab_batch: text('lab_batch').notNull().default('ALL'),
  session_date: text('session_date').notNull(),
  unit_weight: integer('unit_weight').notNull().default(1),
  marked_by_teacher_id: text('marked_by_teacher_id').references(() => users.id),
  status: text('status').notNull().default('conducted'), // conducted | auto_excluded_cancelled | auto_excluded_holiday
  is_deleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  created_at: text('created_at').notNull(),
});

// 7b. Attendance Records
export const attendanceRecords = sqliteTable('attendance_records', {
  id: text('id').primaryKey(),
  session_id: text('session_id')
    .notNull()
    .references(() => attendanceSessions.id),
  student_id: text('student_id')
    .notNull()
    .references(() => users.id),
  present: integer('present', { mode: 'boolean' }).notNull(),
  updated_at: text('updated_at').notNull(),
});

// 8. Calendar Events
export const calendarEvents = sqliteTable('calendar_events', {
  id: text('id').primaryKey(),
  scope: text('scope').notNull(), // campus_global | section | personal
  section_id: text('section_id').references(() => sections.id),
  owner_user_id: text('owner_user_id').references(() => users.id),
  title: text('title').notNull(),
  event_type: text('event_type').notNull(), // holiday | exam | fest | cultural | assignment_deadline | routine_block
  start_datetime: text('start_datetime').notNull(),
  end_datetime: text('end_datetime').notNull(),
  cultural_theme_tag: text('cultural_theme_tag'),
  excludes_attendance: integer('excludes_attendance', { mode: 'boolean' }).notNull().default(false),
  is_deleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  created_at: text('created_at').notNull(),
});

// 9. Section Space Items
export const sectionSpaceItems = sqliteTable('section_space_items', {
  id: text('id').primaryKey(),
  section_id: text('section_id')
    .notNull()
    .references(() => sections.id),
  author_id: text('author_id')
    .notNull()
    .references(() => users.id),
  item_type: text('item_type').notNull(), // announcement | chat_note | pinned_notice | timing_poll
  content: text('content').notNull(),
  is_pinned: integer('is_pinned', { mode: 'boolean' }).notNull().default(false),
  expires_at: text('expires_at'),
  poll_options_json: text('poll_options_json'),
  poll_votes_json: text('poll_votes_json'),
  is_deleted: integer('is_deleted', { mode: 'boolean' }).notNull().default(false),
  created_at: text('created_at').notNull(),
});

// 10. Mutation Audit Log (Universal Undo Engine)
export const mutationAuditLog = sqliteTable('mutation_audit_log', {
  id: text('id').primaryKey(),
  actor_id: text('actor_id')
    .notNull()
    .references(() => users.id),
  actor_role: text('actor_role').notNull(),
  entity_type: text('entity_type').notNull(),
  entity_id: text('entity_id').notNull(),
  operation: text('operation').notNull(), // append | update | delete | override
  before_json: text('before_json'),
  after_json: text('after_json'),
  undone_at: text('undone_at'),
  created_at: text('created_at').notNull(),
});

// Supporting tables (strictly isolated from public user DTOs)
export const userCredentials = sqliteTable('user_credentials', {
  user_id: text('user_id')
    .primaryKey()
    .references(() => users.id),
  password_hash: text('password_hash').notNull(),
  failed_attempts: integer('failed_attempts').notNull().default(0),
  locked_until: text('locked_until'),
  updated_at: text('updated_at').notNull(),
});

export const authSessions = sqliteTable('auth_sessions', {
  token: text('token').primaryKey(),
  user_id: text('user_id')
    .notNull()
    .references(() => users.id),
  expires_at: text('expires_at').notNull(),
  created_at: text('created_at').notNull(),
});

export const pushSubscriptions = sqliteTable('push_subscriptions', {
  id: text('id').primaryKey(),
  user_id: text('user_id')
    .notNull()
    .references(() => users.id),
  endpoint: text('endpoint').notNull(),
  p256dh: text('p256dh').notNull(),
  auth_key: text('auth_key').notNull(),
  created_at: text('created_at').notNull(),
});

export type SectionRow = typeof sections.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type SubjectRow = typeof subjects.$inferSelect;
export type TimetableSlotRow = typeof timetableSlots.$inferSelect;
export type SlotOverrideRow = typeof slotOverrides.$inferSelect;
export type FacultySwapRequestRow = typeof facultySwapRequests.$inferSelect;
export type AttendanceSessionRow = typeof attendanceSessions.$inferSelect;
export type AttendanceRecordRow = typeof attendanceRecords.$inferSelect;
export type CalendarEventRow = typeof calendarEvents.$inferSelect;
export type SectionSpaceItemRow = typeof sectionSpaceItems.$inferSelect;
export type MutationAuditLogRow = typeof mutationAuditLog.$inferSelect;
