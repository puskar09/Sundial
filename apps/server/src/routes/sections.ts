import {
  CreateSectionRequestSchema,
  DATE_REGEX,
  extractDatePart,
  resolveSectionLiveStatus,
  UpdateSectionRequestSchema,
  type UserRole,
} from '@smart-timetable/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  attendanceRecords,
  attendanceSessions,
  calendarEvents,
  sections,
  slotOverrides,
  subjects,
  timetableSlots,
  users,
} from '../db/schema.js';
import { requireAuth, requireRoles, type AppEnv } from '../middleware/context.js';
import { recordMutation } from '../services/auditUndo.js';
import { createId } from '../services/crypto.js';
import { isTeacherAssignedToSection } from '../services/rbac.js';
import {
  serializePublicRosterMember,
  serializeSection,
  serializeUser,
} from '../services/serializers.js';

export const sectionRoutes = new Hono<AppEnv>();

sectionRoutes.get('/sections', requireAuth, async (c) => {
  const db = c.get('db');
  const rows = await db.select().from(sections).where(eq(sections.is_deleted, false));
  return c.json({ sections: rows.map(serializeSection) });
});

sectionRoutes.get('/sections/:id', requireAuth, async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const rows = await db
    .select()
    .from(sections)
    .where(and(eq(sections.id, id), eq(sections.is_deleted, false)))
    .limit(1);
  if (!rows[0]) {
    return c.json({ error: 'Section not found' }, 404);
  }
  return c.json({ section: serializeSection(rows[0]) });
});

sectionRoutes.post('/sections', requireRoles('admin', 'teacher'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateSectionRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid section payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const data = parsed.data;
  const code = data.code.toUpperCase();

  const existing = await db
    .select()
    .from(sections)
    .where(and(eq(sections.code, code), eq(sections.is_deleted, false)))
    .limit(1);
  if (existing[0]) {
    return c.json({ error: `Section with code "${code}" already exists` }, 409);
  }

  for (const crId of [data.primary_cr_user_id, data.backup_cr_user_id]) {
    if (crId) {
      const crRows = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, crId), eq(users.is_deleted, false)))
        .limit(1);
      if (!crRows[0]) {
        return c.json({ error: `CR user "${crId}" not found` }, 400);
      }
    }
  }

  const newRow = {
    id: createId('sec'),
    code,
    department: data.department,
    semester_or_grade: data.semester_or_grade,
    batches_json: JSON.stringify(data.batches),
    primary_cr_user_id: data.primary_cr_user_id ?? null,
    backup_cr_user_id: data.backup_cr_user_id ?? null,
    attendance_threshold: data.attendance_threshold,
    is_deleted: false,
    created_at: new Date().toISOString(),
  };

  await db.insert(sections).values(newRow);
  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'section',
    entity_id: newRow.id,
    operation: 'append',
    before_json: null,
    after_json: newRow,
  });

  return c.json({ section: serializeSection(newRow), action_id: audit.id }, 201);
});

sectionRoutes.patch('/sections/:id', requireRoles('admin', 'teacher'), async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateSectionRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid section update', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const existingRows = await db
    .select()
    .from(sections)
    .where(and(eq(sections.id, id), eq(sections.is_deleted, false)))
    .limit(1);
  const before = existingRows[0];
  if (!before) {
    return c.json({ error: 'Section not found' }, 404);
  }

  if (actor.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, actor.id, id);
    if (!assigned) {
      return c.json({ error: 'Forbidden: teacher is not assigned to this section' }, 403);
    }
  }

  const data = parsed.data;
  const nextCode = data.code ? data.code.toUpperCase() : before.code;
  if (nextCode !== before.code) {
    const dup = await db
      .select({ id: sections.id })
      .from(sections)
      .where(and(eq(sections.code, nextCode), eq(sections.is_deleted, false)))
      .limit(1);
    if (dup[0]) {
      return c.json({ error: `Section with code "${nextCode}" already exists` }, 409);
    }
  }

  for (const crId of [data.primary_cr_user_id, data.backup_cr_user_id]) {
    if (crId) {
      const crRows = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, crId), eq(users.is_deleted, false)))
        .limit(1);
      if (!crRows[0]) {
        return c.json({ error: `CR user "${crId}" not found` }, 400);
      }
    }
  }

  const updated = {
    ...before,
    code: nextCode,
    department: data.department ?? before.department,
    semester_or_grade: data.semester_or_grade ?? before.semester_or_grade,
    batches_json: data.batches ? JSON.stringify(data.batches) : before.batches_json,
    primary_cr_user_id:
      data.primary_cr_user_id !== undefined ? data.primary_cr_user_id : before.primary_cr_user_id,
    backup_cr_user_id:
      data.backup_cr_user_id !== undefined ? data.backup_cr_user_id : before.backup_cr_user_id,
    attendance_threshold: data.attendance_threshold ?? before.attendance_threshold,
  };

  await db
    .update(sections)
    .set({
      code: updated.code,
      department: updated.department,
      semester_or_grade: updated.semester_or_grade,
      batches_json: updated.batches_json,
      primary_cr_user_id: updated.primary_cr_user_id,
      backup_cr_user_id: updated.backup_cr_user_id,
      attendance_threshold: updated.attendance_threshold,
    })
    .where(eq(sections.id, id));

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'section',
    entity_id: id,
    operation: 'update',
    before_json: before,
    after_json: updated,
  });

  return c.json({ section: serializeSection(updated), action_id: audit.id });
});

sectionRoutes.delete('/sections/:id', requireRoles('admin'), async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');
  const actor = c.get('user')!;

  const existingRows = await db
    .select()
    .from(sections)
    .where(and(eq(sections.id, id), eq(sections.is_deleted, false)))
    .limit(1);
  const before = existingRows[0];
  if (!before) {
    return c.json({ error: 'Section not found' }, 404);
  }

  await db.update(sections).set({ is_deleted: true }).where(eq(sections.id, id));
  const after = { ...before, is_deleted: true };

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'section',
    entity_id: id,
    operation: 'delete',
    before_json: before,
    after_json: after,
  });

  return c.json({ deleted: true, section_id: id, action_id: audit.id });
});

/**
 * STRICT PRIVACY FIREWALL:
 * - Student & CR callers receive PublicRosterMemberDTO (strips email_or_handle, preferences_json, attendance, private fields).
 * - Teacher & Admin callers receive full user DTOs (still zero password hashes).
 */
sectionRoutes.get('/sections/:id/roster', requireAuth, async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');
  const caller = c.get('user')!;

  const secRows = await db
    .select()
    .from(sections)
    .where(and(eq(sections.id, id), eq(sections.is_deleted, false)))
    .limit(1);
  const sec = secRows[0];
  if (!sec) {
    return c.json({ error: 'Section not found' }, 404);
  }

  const memberRows = await db
    .select()
    .from(users)
    .where(and(eq(users.section_id, id), eq(users.is_deleted, false)));

  memberRows.sort((a, b) => (a.roll_number ?? '').localeCompare(b.roll_number ?? ''));

  const isPrivileged =
    caller.role === 'admin' ||
    (caller.role === 'teacher' && (await isTeacherAssignedToSection(db, caller.id, id)));
  const members = isPrivileged
    ? memberRows.map(serializeUser)
    : memberRows.map(serializePublicRosterMember);

  return c.json({
    section_id: sec.id,
    section_code: sec.code,
    total_joined: members.length,
    members,
  });
});

/**
 * Whole-class aggregate presence for today (or ?date=YYYY-MM-DD).
 * Never exposes individual student present/absent records!
 */
sectionRoutes.get('/sections/:id/presence/today', requireAuth, async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');

  const secRows = await db
    .select()
    .from(sections)
    .where(and(eq(sections.id, id), eq(sections.is_deleted, false)))
    .limit(1);
  if (!secRows[0]) {
    return c.json({ error: 'Section not found' }, 404);
  }

  const date = c.req.query('date') ?? extractDatePart(c.get('effectiveNowIso'));
  if (!DATE_REGEX.test(date)) {
    return c.json({ error: 'Invalid date parameter; expected YYYY-MM-DD' }, 400);
  }

  const sectionMembers = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.section_id, id), eq(users.is_deleted, false)));
  const totalStudents = sectionMembers.length;

  const daySessions = await db
    .select()
    .from(attendanceSessions)
    .where(
      and(
        eq(attendanceSessions.section_id, id),
        eq(attendanceSessions.session_date, date),
        eq(attendanceSessions.status, 'conducted'),
        eq(attendanceSessions.is_deleted, false),
      ),
    );

  if (daySessions.length === 0) {
    return c.json({
      section_id: id,
      section_code: secRows[0].code,
      date,
      total_students: totalStudents,
      present_count: 0,
      sessions_marked: 0,
      presence_label: `0/${totalStudents} students present today`,
    });
  }

  const sessionIds = daySessions.map((s) => s.id);
  const recs = await db
    .select()
    .from(attendanceRecords)
    .where(inArray(attendanceRecords.session_id, sessionIds));

  const uniquePresentStudents = new Set<string>();
  for (const r of recs) {
    if (r.present) {
      uniquePresentStudents.add(r.student_id);
    }
  }

  const presentCount = uniquePresentStudents.size;
  return c.json({
    section_id: id,
    section_code: secRows[0].code,
    date,
    total_students: totalStudents,
    present_count: presentCount,
    sessions_marked: daySessions.length,
    presence_label: `${presentCount}/${totalStudents} students present today`,
  });
});

/**
 * Section 8.2 Reusable Live Section Status Resolver (public privacy-stripped pulse).
 */
sectionRoutes.get('/sections/:id/status', requireAuth, async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');
  const bus = c.get('bus');

  const secRows = await db
    .select()
    .from(sections)
    .where(and(eq(sections.id, id), eq(sections.is_deleted, false)))
    .limit(1);
  const sec = secRows[0];
  if (!sec) {
    return c.json({ error: 'Section not found' }, 404);
  }

  const evaluatedAtIso = c.get('effectiveNowIso');
  const date = extractDatePart(evaluatedAtIso);

  const [slotRows, subRows, ovRows, holidayRows] = await Promise.all([
    db
      .select()
      .from(timetableSlots)
      .where(and(eq(timetableSlots.section_id, id), eq(timetableSlots.is_deleted, false))),
    db
      .select()
      .from(subjects)
      .where(and(eq(subjects.section_id, id), eq(subjects.is_deleted, false))),
    db
      .select()
      .from(slotOverrides)
      .where(and(eq(slotOverrides.section_id, id), eq(slotOverrides.target_date, date))),
    db
      .select()
      .from(calendarEvents)
      .where(and(eq(calendarEvents.event_type, 'holiday'), eq(calendarEvents.is_deleted, false))),
  ]);

  const subjectById = new Map(subRows.map((s) => [s.id, s]));

  const baseSlots = slotRows.map((sl) => {
    const sub = subjectById.get(sl.subject_id);
    return {
      id: sl.id,
      section_id: sl.section_id,
      subject_id: sl.subject_id,
      subject_name: sub?.name ?? 'Class',
      subject_code: sub?.code ?? 'CLS',
      teacher_id: sl.teacher_id,
      day_of_week: sl.day_of_week,
      start_time: sl.start_time,
      end_time: sl.end_time,
      room: sl.room,
      lab_batch: sl.lab_batch,
    };
  });

  const overrides = ovRows.map((o) => {
    const extraSub = o.extra_subject_id ? subjectById.get(o.extra_subject_id) : null;
    return {
      id: o.id,
      slot_id: o.slot_id,
      section_id: o.section_id,
      target_date: o.target_date,
      override_type: o.override_type as
        | 'cancelled'
        | 'delayed'
        | 'room_shifted'
        | 'swapped'
        | 'extra_class',
      new_start_time: o.new_start_time,
      new_end_time: o.new_end_time,
      new_room: o.new_room,
      swapped_with_teacher_id: o.swapped_with_teacher_id,
      extra_subject_id: o.extra_subject_id,
      extra_subject_name: extraSub?.name ?? null,
      extra_subject_code: extraSub?.code ?? null,
      extra_teacher_id: o.extra_teacher_id,
      extra_lab_batch: o.extra_lab_batch,
      verification_state: o.verification_state as
        | 'pending_teacher_ack'
        | 'teacher_verified'
        | 'admin_verified'
        | 'reverted',
      created_at: o.created_at,
    };
  });

  const status = resolveSectionLiveStatus({
    sectionId: sec.id,
    sectionCode: sec.code,
    evaluatedAtIso,
    baseSlots,
    overrides,
    holidays: holidayRows.map((h) => ({
      id: h.id,
      title: h.title,
      scope: h.scope as 'campus_global' | 'section' | 'personal',
      section_id: h.section_id,
      event_type: h.event_type,
      start_datetime: h.start_datetime,
      end_datetime: h.end_datetime,
      excludes_attendance: h.excludes_attendance,
    })),
    onlineLoungeCount: bus.getSubscriberCount(sec.id),
  });

  return c.json({ status });
});
