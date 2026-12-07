import {
  calculateSubjectAttendance,
  CreateAttendanceSessionRequestSchema,
  getHolidaysForSectionOnDate,
  projectAttendanceWhatIf,
  UpdateAttendanceSessionRequestSchema,
  type AttendanceSessionStatus,
  type UserRole,
} from '@smart-timetable/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  attendanceRecords,
  attendanceSessions,
  calendarEvents,
  sections,
  subjects,
  users,
  type AttendanceSessionRow,
} from '../db/schema.js';
import { requireAuth, requireRoles, type AppEnv } from '../middleware/context.js';
import { recordMutation } from '../services/auditUndo.js';
import { createId } from '../services/crypto.js';
import {
  getTeacherAssignedSectionIds,
  isTeacherAssignedToSection,
  isValidSectionBatch,
} from '../services/rbac.js';
import { serializeAttendanceSession } from '../services/serializers.js';

export const attendanceRoutes = new Hono<AppEnv>();

attendanceRoutes.get('/attendance/sessions', requireRoles('teacher', 'admin'), async (c) => {
  const db = c.get('db');
  const actor = c.get('user')!;
  const sectionId = c.req.query('section_id');
  const subjectId = c.req.query('subject_id');
  const sessionDate = c.req.query('session_date');

  const conditions = [eq(attendanceSessions.is_deleted, false)];
  if (actor.role === 'teacher') {
    const assigned = await getTeacherAssignedSectionIds(db, actor.id);
    if (sectionId) {
      if (!assigned.has(sectionId)) {
        return c.json({ error: 'Forbidden: teacher is not assigned to this section' }, 403);
      }
      conditions.push(eq(attendanceSessions.section_id, sectionId));
    } else {
      const assignedIds = [...assigned];
      if (assignedIds.length === 0) {
        return c.json({ sessions: [] });
      }
      conditions.push(inArray(attendanceSessions.section_id, assignedIds));
    }
  } else if (sectionId) {
    conditions.push(eq(attendanceSessions.section_id, sectionId));
  }

  if (subjectId) conditions.push(eq(attendanceSessions.subject_id, subjectId));
  if (sessionDate) conditions.push(eq(attendanceSessions.session_date, sessionDate));

  const rows = await db
    .select()
    .from(attendanceSessions)
    .where(and(...conditions));

  const sessionIds = rows.map((r) => r.id);
  const recs =
    sessionIds.length > 0
      ? await db
          .select()
          .from(attendanceRecords)
          .where(inArray(attendanceRecords.session_id, sessionIds))
      : [];

  const recsBySession = new Map<string, typeof recs>();
  for (const rec of recs) {
    const arr = recsBySession.get(rec.session_id) ?? [];
    arr.push(rec);
    recsBySession.set(rec.session_id, arr);
  }

  return c.json({
    sessions: rows.map((s) => ({
      ...serializeAttendanceSession(s),
      records: (recsBySession.get(s.id) ?? []).map((r) => ({
        id: r.id,
        session_id: r.session_id,
        student_id: r.student_id,
        present: r.present,
        updated_at: r.updated_at,
      })),
    })),
  });
});

/**
 * Official Roll-Call Creation (STRICTLY Teacher/Admin Only).
 */
attendanceRoutes.post('/attendance/sessions', requireRoles('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateAttendanceSessionRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid attendance session payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');
  const data = parsed.data;

  const [secRows, subRows] = await Promise.all([
    db
      .select()
      .from(sections)
      .where(and(eq(sections.id, data.section_id), eq(sections.is_deleted, false)))
      .limit(1),
    db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, data.subject_id), eq(subjects.is_deleted, false)))
      .limit(1),
  ]);

  const sec = secRows[0];
  const sub = subRows[0];
  if (!sec) return c.json({ error: 'Section not found' }, 404);
  if (!sub || sub.section_id !== sec.id) {
    return c.json({ error: 'Subject not found in section' }, 404);
  }
  if (!isValidSectionBatch(sec, data.lab_batch)) {
    return c.json(
      { error: `Invalid lab_batch "${data.lab_batch}" for section "${sec.code}"` },
      400,
    );
  }

  if (actor.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, actor.id, sec.id);
    if (!assigned) {
      return c.json({ error: 'Forbidden: teacher is not assigned to this section' }, 403);
    }
  }

  if (data.records.length > 0) {
    const seen = new Set<string>();
    for (const r of data.records) {
      if (seen.has(r.student_id)) {
        return c.json({ error: `Duplicate student_id "${r.student_id}" in attendance records` }, 400);
      }
      seen.add(r.student_id);
    }
    const validStudents = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, [...seen]),
          eq(users.section_id, sec.id),
          eq(users.is_deleted, false),
        ),
      );
    const validSet = new Set(validStudents.map((s) => s.id));
    const invalidId = [...seen].find((sid) => !validSet.has(sid));
    if (invalidId) {
      return c.json(
        { error: `Student "${invalidId}" is not an active member of section "${sec.code}"` },
        400,
      );
    }
  }

  // Check if session_date falls on an attendance-excluding holiday
  const holidays = await db
    .select()
    .from(calendarEvents)
    .where(and(eq(calendarEvents.event_type, 'holiday'), eq(calendarEvents.is_deleted, false)));
  const activeHolidays = getHolidaysForSectionOnDate(
    holidays.map((h) => ({
      id: h.id,
      title: h.title,
      scope: h.scope as 'campus_global' | 'section' | 'personal',
      section_id: h.section_id,
      event_type: h.event_type,
      start_datetime: h.start_datetime,
      end_datetime: h.end_datetime,
      excludes_attendance: h.excludes_attendance,
    })),
    sec.id,
    data.session_date,
  );

  const effectiveStatus: AttendanceSessionStatus =
    data.status === 'conducted' && activeHolidays.some((h) => h.excludes_attendance)
      ? 'auto_excluded_holiday'
      : data.status;

  const now = new Date().toISOString();
  const newSession: AttendanceSessionRow = {
    id: createId('att_sess'),
    slot_id: data.slot_id ?? null,
    override_id: data.override_id ?? null,
    subject_id: data.subject_id,
    section_id: data.section_id,
    lab_batch: data.lab_batch,
    session_date: data.session_date,
    unit_weight: data.unit_weight ?? sub.unit_weight,
    marked_by_teacher_id: actor.id,
    status: effectiveStatus,
    is_deleted: false,
    created_at: now,
  };

  const audit = await db.transaction(async (tx) => {
    await tx.insert(attendanceSessions).values(newSession);
    if (data.records.length > 0) {
      await tx.insert(attendanceRecords).values(
        data.records.map((r) => ({
          id: createId('att_rec'),
          session_id: newSession.id,
          student_id: r.student_id,
          present: r.present,
          updated_at: now,
        })),
      );
    }
    return recordMutation(tx, {
      actor_id: actor.id,
      actor_role: actor.role as UserRole,
      entity_type: 'attendance_session',
      entity_id: newSession.id,
      operation: 'append',
      before_json: null,
      after_json: newSession,
    });
  });

  bus.publishSectionEvent(sec.id, 'attendance.marked', {
    session_id: newSession.id,
    subject_id: newSession.subject_id,
    session_date: newSession.session_date,
    status: newSession.status,
  });

  return c.json(
    {
      session: serializeAttendanceSession(newSession),
      records_saved: data.records.length,
      action_id: audit.id,
    },
    201,
  );
});

attendanceRoutes.patch('/attendance/sessions/:id', requireRoles('teacher', 'admin'), async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateAttendanceSessionRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid attendance update', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const rows = await db
    .select()
    .from(attendanceSessions)
    .where(and(eq(attendanceSessions.id, id), eq(attendanceSessions.is_deleted, false)))
    .limit(1);
  const before = rows[0];
  if (!before) return c.json({ error: 'Attendance session not found' }, 404);

  if (actor.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, actor.id, before.section_id);
    if (!assigned) {
      return c.json({ error: 'Forbidden: teacher is not assigned to this section' }, 403);
    }
  }

  const data = parsed.data;
  if (data.records && data.records.length > 0) {
    const seen = new Set<string>();
    for (const r of data.records) {
      if (seen.has(r.student_id)) {
        return c.json({ error: `Duplicate student_id "${r.student_id}" in attendance records` }, 400);
      }
      seen.add(r.student_id);
    }
    const validStudents = await db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          inArray(users.id, [...seen]),
          eq(users.section_id, before.section_id),
          eq(users.is_deleted, false),
        ),
      );
    const validSet = new Set(validStudents.map((s) => s.id));
    const invalidId = [...seen].find((sid) => !validSet.has(sid));
    if (invalidId) {
      return c.json(
        { error: `Student "${invalidId}" is not an active member of this section` },
        400,
      );
    }
  }

  const now = new Date().toISOString();
  const updated: AttendanceSessionRow = {
    ...before,
    status: data.status ?? before.status,
    unit_weight: data.unit_weight ?? before.unit_weight,
  };

  const audit = await db.transaction(async (tx) => {
    const prevRecords = await tx
      .select()
      .from(attendanceRecords)
      .where(eq(attendanceRecords.session_id, id));

    await tx
      .update(attendanceSessions)
      .set({ status: updated.status, unit_weight: updated.unit_weight })
      .where(eq(attendanceSessions.id, id));

    if (data.records) {
      for (const entry of data.records) {
        const existingRec = await tx
          .select()
          .from(attendanceRecords)
          .where(
            and(
              eq(attendanceRecords.session_id, id),
              eq(attendanceRecords.student_id, entry.student_id),
            ),
          )
          .limit(1);
        if (existingRec[0]) {
          await tx
            .update(attendanceRecords)
            .set({ present: entry.present, updated_at: now })
            .where(eq(attendanceRecords.id, existingRec[0].id));
        } else {
          await tx.insert(attendanceRecords).values({
            id: createId('att_rec'),
            session_id: id,
            student_id: entry.student_id,
            present: entry.present,
            updated_at: now,
          });
        }
      }
    }

    const nextRecords = await tx
      .select()
      .from(attendanceRecords)
      .where(eq(attendanceRecords.session_id, id));

    return recordMutation(tx, {
      actor_id: actor.id,
      actor_role: actor.role as UserRole,
      entity_type: 'attendance_session',
      entity_id: id,
      operation: 'update',
      before_json: { ...before, _records_snapshot: prevRecords },
      after_json: { ...updated, _records_snapshot: nextRecords },
    });
  });

  return c.json({ session: serializeAttendanceSession(updated), action_id: audit.id });
});

attendanceRoutes.delete('/attendance/sessions/:id', requireRoles('teacher', 'admin'), async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');
  const actor = c.get('user')!;

  const rows = await db
    .select()
    .from(attendanceSessions)
    .where(and(eq(attendanceSessions.id, id), eq(attendanceSessions.is_deleted, false)))
    .limit(1);
  const before = rows[0];
  if (!before) return c.json({ error: 'Attendance session not found' }, 404);

  if (actor.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, actor.id, before.section_id);
    if (!assigned) {
      return c.json({ error: 'Forbidden: teacher is not assigned to this section' }, 403);
    }
  }

  await db.update(attendanceSessions).set({ is_deleted: true }).where(eq(attendanceSessions.id, id));
  const after = { ...before, is_deleted: true };

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'attendance_session',
    entity_id: id,
    operation: 'delete',
    before_json: before,
    after_json: after,
  });

  return c.json({ deleted: true, session_id: id, action_id: audit.id });
});

/**
 * STRICT PRIVACY FIREWALL:
 * - Student/CR: allowed ONLY when :id === caller.id (403 on any peer student!).
 * - Teacher: allowed ONLY for students in teacher's assigned sections (403 otherwise).
 * - Admin: allowed for all students.
 */
attendanceRoutes.get('/attendance/student/:id/summary', requireAuth, async (c) => {
  const targetStudentId = c.req.param('id');
  const db = c.get('db');
  const caller = c.get('user')!;

  if ((caller.role === 'student' || caller.role === 'cr') && caller.id !== targetStudentId) {
    return c.json(
      { error: 'Forbidden: students and CRs may only read their own official attendance summary' },
      403,
    );
  }

  const studentRows = await db
    .select()
    .from(users)
    .where(and(eq(users.id, targetStudentId), eq(users.is_deleted, false)))
    .limit(1);
  const student = studentRows[0];
  if (!student || !student.section_id) {
    return c.json({ error: 'Student or assigned section not found' }, 404);
  }

  if (caller.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, caller.id, student.section_id);
    if (!assigned) {
      return c.json(
        { error: 'Forbidden: teacher is not assigned to this student section' },
        403,
      );
    }
  }

  const secRows = await db
    .select()
    .from(sections)
    .where(eq(sections.id, student.section_id))
    .limit(1);
  const sec = secRows[0]!;

  const [secSubjects, secSessions, holidays] = await Promise.all([
    db
      .select()
      .from(subjects)
      .where(and(eq(subjects.section_id, sec.id), eq(subjects.is_deleted, false))),
    db
      .select()
      .from(attendanceSessions)
      .where(
        and(
          eq(attendanceSessions.section_id, sec.id),
          eq(attendanceSessions.is_deleted, false),
        ),
      ),
    db
      .select()
      .from(calendarEvents)
      .where(and(eq(calendarEvents.event_type, 'holiday'), eq(calendarEvents.is_deleted, false))),
  ]);

  const sessionIds = secSessions.map((s) => s.id);
  const studentRecords =
    sessionIds.length > 0
      ? await db
          .select()
          .from(attendanceRecords)
          .where(
            and(
              inArray(attendanceRecords.session_id, sessionIds),
              eq(attendanceRecords.student_id, student.id),
            ),
          )
      : [];

  const presentBySession = new Map(studentRecords.map((r) => [r.session_id, r.present]));
  const holidayInputs = holidays.map((h) => ({
    id: h.id,
    title: h.title,
    scope: h.scope as 'campus_global' | 'section' | 'personal',
    section_id: h.section_id,
    event_type: h.event_type,
    start_datetime: h.start_datetime,
    end_datetime: h.end_datetime,
    excludes_attendance: h.excludes_attendance,
  }));

  // Also dynamically treat any session falling on an active attendance-excluding holiday as auto_excluded_holiday
  const sessionInputs = secSessions.map((s) => {
    let status = s.status as AttendanceSessionStatus;
    if (status === 'conducted') {
      const activeHolidays = getHolidaysForSectionOnDate(holidayInputs, sec.id, s.session_date);
      if (activeHolidays.some((h) => h.excludes_attendance)) {
        status = 'auto_excluded_holiday';
      }
    }
    return {
      session_id: s.id,
      subject_id: s.subject_id,
      lab_batch: s.lab_batch,
      unit_weight: s.unit_weight,
      status,
      present: presentBySession.get(s.id) ?? false,
    };
  });

  // Optional What-If query parameters (?whatIfAttend=2&whatIfMiss=1)
  const rawAttend = c.req.query('whatIfAttend');
  const rawMiss = c.req.query('whatIfMiss');
  const whatIfAttend = rawAttend !== undefined ? Number(rawAttend) : 0;
  const whatIfMiss = rawMiss !== undefined ? Number(rawMiss) : 0;
  if (
    !Number.isInteger(whatIfAttend) ||
    whatIfAttend < 0 ||
    !Number.isInteger(whatIfMiss) ||
    whatIfMiss < 0
  ) {
    return c.json(
      { error: 'whatIfAttend and whatIfMiss must be non-negative integers' },
      400,
    );
  }
  const hasWhatIf = whatIfAttend > 0 || whatIfMiss > 0;

  const subjectSummaries = secSubjects.map((sub) => {
    const summary = calculateSubjectAttendance({
      subjectId: sub.id,
      studentLabBatch: student.lab_batch,
      threshold: sec.attendance_threshold,
      sessions: sessionInputs,
    });
    return {
      ...summary,
      subject_code: sub.code,
      subject_name: sub.name,
      session_type: sub.session_type,
      unit_weight: sub.unit_weight,
      ...(hasWhatIf
        ? {
            what_if_projection: projectAttendanceWhatIf({
              attendedUnits: summary.attended_units,
              totalUnits: summary.total_units,
              threshold: sec.attendance_threshold,
              attendUnits: whatIfAttend,
              missUnits: whatIfMiss,
            }),
          }
        : {}),
    };
  });

  const overallAttended = subjectSummaries.reduce((acc, s) => acc + s.attended_units, 0);
  const overallTotal = subjectSummaries.reduce((acc, s) => acc + s.total_units, 0);
  const overall = projectAttendanceWhatIf({
    attendedUnits: overallAttended,
    totalUnits: overallTotal,
    threshold: sec.attendance_threshold,
  });

  return c.json({
    student_id: student.id,
    section_id: sec.id,
    section_code: sec.code,
    lab_batch: student.lab_batch,
    attendance_threshold: sec.attendance_threshold,
    overall,
    subjects: subjectSummaries,
  });
});

/**
 * Whole-section aggregate attendance (no individual peer leakage for Student/CR callers).
 */
attendanceRoutes.get('/attendance/section/:id/aggregate', requireAuth, async (c) => {
  const sectionId = c.req.param('id');
  const db = c.get('db');
  const caller = c.get('user')!;

  const secRows = await db
    .select()
    .from(sections)
    .where(and(eq(sections.id, sectionId), eq(sections.is_deleted, false)))
    .limit(1);
  const sec = secRows[0];
  if (!sec) return c.json({ error: 'Section not found' }, 404);

  if (caller.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, caller.id, sectionId);
    if (!assigned) {
      return c.json({ error: 'Forbidden: teacher is not assigned to this section' }, 403);
    }
  } else if ((caller.role === 'student' || caller.role === 'cr') && caller.section_id !== sectionId) {
    return c.json({ error: 'Forbidden: cannot inspect another section aggregate' }, 403);
  }

  const [secSessions, secSubjects, holidays] = await Promise.all([
    db
      .select()
      .from(attendanceSessions)
      .where(
        and(
          eq(attendanceSessions.section_id, sectionId),
          eq(attendanceSessions.status, 'conducted'),
          eq(attendanceSessions.is_deleted, false),
        ),
      ),
    db
      .select()
      .from(subjects)
      .where(and(eq(subjects.section_id, sectionId), eq(subjects.is_deleted, false))),
    db
      .select()
      .from(calendarEvents)
      .where(and(eq(calendarEvents.event_type, 'holiday'), eq(calendarEvents.is_deleted, false))),
  ]);

  const holidayInputs = holidays.map((h) => ({
    id: h.id,
    title: h.title,
    scope: h.scope as 'campus_global' | 'section' | 'personal',
    section_id: h.section_id,
    event_type: h.event_type,
    start_datetime: h.start_datetime,
    end_datetime: h.end_datetime,
    excludes_attendance: h.excludes_attendance,
  }));

  const conductedSessions = secSessions.filter((s) => {
    const activeHolidays = getHolidaysForSectionOnDate(holidayInputs, sectionId, s.session_date);
    return !activeHolidays.some((h) => h.excludes_attendance);
  });

  const sessionWeightById = new Map(conductedSessions.map((s) => [s.id, s.unit_weight]));
  const sessionIds = conductedSessions.map((s) => s.id);
  const recs =
    sessionIds.length > 0
      ? await db
          .select()
          .from(attendanceRecords)
          .where(inArray(attendanceRecords.session_id, sessionIds))
      : [];

  let totalWeightedMarks = 0;
  let presentWeightedMarks = 0;
  for (const r of recs) {
    const w = sessionWeightById.get(r.session_id) ?? 1;
    totalWeightedMarks += w;
    if (r.present) presentWeightedMarks += w;
  }
  const aggregatePercentage =
    totalWeightedMarks === 0
      ? 100
      : Math.round((presentWeightedMarks * 10000) / totalWeightedMarks) / 100;

  return c.json({
    section_id: sec.id,
    section_code: sec.code,
    conducted_sessions: conductedSessions.length,
    total_subjects: secSubjects.length,
    aggregate_percentage: aggregatePercentage,
  });
});
