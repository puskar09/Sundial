import type { Client } from '@libsql/client';

const MIGRATION_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS sections (
    id TEXT PRIMARY KEY NOT NULL,
    code TEXT NOT NULL,
    department TEXT NOT NULL,
    semester_or_grade TEXT NOT NULL,
    batches_json TEXT NOT NULL DEFAULT '["B1","B2"]',
    primary_cr_user_id TEXT,
    backup_cr_user_id TEXT,
    attendance_threshold REAL NOT NULL DEFAULT 0.75,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_sections_active_code ON sections (code) WHERE is_deleted = 0;`,

  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    email_or_handle TEXT NOT NULL,
    role TEXT NOT NULL,
    roll_number TEXT,
    section_id TEXT REFERENCES sections(id),
    lab_batch TEXT NOT NULL DEFAULT 'ALL',
    academic_mode TEXT NOT NULL DEFAULT 'college',
    preferences_json TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_active_email ON users (email_or_handle) WHERE is_deleted = 0;`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_active_email_lower ON users (lower(email_or_handle)) WHERE is_deleted = 0;`,
  `CREATE INDEX IF NOT EXISTS idx_users_section_role ON users (section_id, role);`,

  `CREATE TABLE IF NOT EXISTS subjects (
    id TEXT PRIMARY KEY NOT NULL,
    section_id TEXT NOT NULL REFERENCES sections(id),
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    session_type TEXT NOT NULL DEFAULT 'lecture',
    unit_weight INTEGER NOT NULL DEFAULT 1,
    teacher_id TEXT REFERENCES users(id),
    accent_color_token TEXT NOT NULL DEFAULT 'amber',
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_subjects_section ON subjects (section_id);`,
  `CREATE INDEX IF NOT EXISTS idx_subjects_teacher ON subjects (teacher_id);`,

  `CREATE TABLE IF NOT EXISTS timetable_slots (
    id TEXT PRIMARY KEY NOT NULL,
    section_id TEXT NOT NULL REFERENCES sections(id),
    subject_id TEXT NOT NULL REFERENCES subjects(id),
    teacher_id TEXT REFERENCES users(id),
    day_of_week INTEGER NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    room TEXT NOT NULL,
    lab_batch TEXT NOT NULL DEFAULT 'ALL',
    source TEXT NOT NULL DEFAULT 'manual',
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_slots_section_day ON timetable_slots (section_id, day_of_week);`,
  `CREATE INDEX IF NOT EXISTS idx_slots_teacher_day ON timetable_slots (teacher_id, day_of_week);`,

  `CREATE TABLE IF NOT EXISTS slot_overrides (
    id TEXT PRIMARY KEY NOT NULL,
    slot_id TEXT REFERENCES timetable_slots(id),
    section_id TEXT NOT NULL REFERENCES sections(id),
    target_date TEXT NOT NULL,
    override_type TEXT NOT NULL,
    reason_code TEXT NOT NULL,
    custom_note TEXT,
    new_start_time TEXT,
    new_end_time TEXT,
    new_room TEXT,
    swapped_with_teacher_id TEXT REFERENCES users(id),
    extra_subject_id TEXT REFERENCES subjects(id),
    extra_teacher_id TEXT REFERENCES users(id),
    extra_lab_batch TEXT,
    created_by_user_id TEXT NOT NULL REFERENCES users(id),
    created_by_role TEXT NOT NULL,
    verification_state TEXT NOT NULL,
    verified_by_user_id TEXT REFERENCES users(id),
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_overrides_section_date ON slot_overrides (section_id, target_date);`,

  `CREATE TABLE IF NOT EXISTS faculty_swap_requests (
    id TEXT PRIMARY KEY NOT NULL,
    from_slot_id TEXT NOT NULL REFERENCES timetable_slots(id),
    to_slot_id TEXT NOT NULL REFERENCES timetable_slots(id),
    target_date TEXT NOT NULL,
    requester_teacher_id TEXT NOT NULL REFERENCES users(id),
    target_teacher_id TEXT NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'pending',
    note TEXT,
    created_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS attendance_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    slot_id TEXT REFERENCES timetable_slots(id),
    override_id TEXT REFERENCES slot_overrides(id),
    subject_id TEXT NOT NULL REFERENCES subjects(id),
    section_id TEXT NOT NULL REFERENCES sections(id),
    lab_batch TEXT NOT NULL DEFAULT 'ALL',
    session_date TEXT NOT NULL,
    unit_weight INTEGER NOT NULL DEFAULT 1,
    marked_by_teacher_id TEXT REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'conducted',
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_att_sessions_section_date ON attendance_sessions (section_id, session_date);`,
  `CREATE INDEX IF NOT EXISTS idx_att_sessions_subject ON attendance_sessions (subject_id);`,

  `CREATE TABLE IF NOT EXISTS attendance_records (
    id TEXT PRIMARY KEY NOT NULL,
    session_id TEXT NOT NULL REFERENCES attendance_sessions(id),
    student_id TEXT NOT NULL REFERENCES users(id),
    present INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_att_records_session_student ON attendance_records (session_id, student_id);`,

  `CREATE TABLE IF NOT EXISTS calendar_events (
    id TEXT PRIMARY KEY NOT NULL,
    scope TEXT NOT NULL,
    section_id TEXT REFERENCES sections(id),
    owner_user_id TEXT REFERENCES users(id),
    title TEXT NOT NULL,
    event_type TEXT NOT NULL,
    start_datetime TEXT NOT NULL,
    end_datetime TEXT NOT NULL,
    cultural_theme_tag TEXT,
    excludes_attendance INTEGER NOT NULL DEFAULT 0,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_calendar_scope_section ON calendar_events (scope, section_id);`,
  `CREATE INDEX IF NOT EXISTS idx_calendar_owner ON calendar_events (owner_user_id);`,

  `CREATE TABLE IF NOT EXISTS section_space_items (
    id TEXT PRIMARY KEY NOT NULL,
    section_id TEXT NOT NULL REFERENCES sections(id),
    author_id TEXT NOT NULL REFERENCES users(id),
    item_type TEXT NOT NULL,
    content TEXT NOT NULL,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT,
    poll_options_json TEXT,
    poll_votes_json TEXT,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_space_items_section ON section_space_items (section_id);`,

  `CREATE TABLE IF NOT EXISTS mutation_audit_log (
    id TEXT PRIMARY KEY NOT NULL,
    actor_id TEXT NOT NULL REFERENCES users(id),
    actor_role TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    before_json TEXT,
    after_json TEXT,
    undone_at TEXT,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_audit_actor ON mutation_audit_log (actor_id, created_at);`,

  `CREATE TABLE IF NOT EXISTS user_credentials (
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id),
    password_hash TEXT NOT NULL,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS auth_sessions (
    token TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,
  `CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions (user_id);`,

  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth_key TEXT NOT NULL,
    created_at TEXT NOT NULL
  );`,
];

export async function migrateDatabase(client: Client): Promise<void> {
  await client.execute('PRAGMA foreign_keys = ON;');
  for (const sql of MIGRATION_STATEMENTS) {
    await client.execute(sql);
  }

  // Idempotent additive columns for existing SQLite / Turso databases
  const credInfo = await client.execute('PRAGMA table_info(user_credentials);');
  const existingCols = new Set(
    credInfo.rows.map((r) => String((r as Record<string, unknown>).name ?? '')),
  );
  if (!existingCols.has('failed_attempts')) {
    await client.execute(
      'ALTER TABLE user_credentials ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0;',
    );
  }
  if (!existingCols.has('locked_until')) {
    await client.execute('ALTER TABLE user_credentials ADD COLUMN locked_until TEXT;');
  }
}
