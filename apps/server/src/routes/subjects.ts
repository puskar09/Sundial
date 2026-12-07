import {
  CreateSubjectRequestSchema,
  UpdateSubjectRequestSchema,
  type UserRole,
} from '@smart-timetable/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { sections, subjects, timetableSlots } from '../db/schema.js';
import { requireAuth, requireRoles, type AppEnv } from '../middleware/context.js';
import { recordMutation } from '../services/auditUndo.js';
import { createId } from '../services/crypto.js';
import { isTeacherAssignedToSection } from '../services/rbac.js';
import { serializeSubject } from '../services/serializers.js';

export const subjectRoutes = new Hono<AppEnv>();

subjectRoutes.get('/subjects', requireAuth, async (c) => {
  const db = c.get('db');
  const sectionId = c.req.query('section_id');
  const teacherId = c.req.query('teacher_id');

  const conditions = [eq(subjects.is_deleted, false)];
  if (sectionId) conditions.push(eq(subjects.section_id, sectionId));
  if (teacherId) conditions.push(eq(subjects.teacher_id, teacherId));

  const rows = await db
    .select()
    .from(subjects)
    .where(and(...conditions));

  return c.json({ subjects: rows.map(serializeSubject) });
});

subjectRoutes.post('/subjects', requireRoles('admin', 'teacher'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateSubjectRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid subject payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const data = parsed.data;

  const sec = await db
    .select({ id: sections.id })
    .from(sections)
    .where(and(eq(sections.id, data.section_id), eq(sections.is_deleted, false)))
    .limit(1);
  if (!sec[0]) {
    return c.json({ error: 'Section not found' }, 404);
  }

  if (actor.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, actor.id, data.section_id);
    if (!assigned) {
      const [existingSubs, existingSlots] = await Promise.all([
        db
          .select({ id: subjects.id })
          .from(subjects)
          .where(and(eq(subjects.section_id, data.section_id), eq(subjects.is_deleted, false)))
          .limit(1),
        db
          .select({ id: timetableSlots.id })
          .from(timetableSlots)
          .where(
            and(
              eq(timetableSlots.section_id, data.section_id),
              eq(timetableSlots.is_deleted, false),
            ),
          )
          .limit(1),
      ]);
      if (existingSubs.length > 0 || existingSlots.length > 0) {
        return c.json(
          { error: 'Forbidden: teacher is not assigned to this section' },
          403,
        );
      }
    }
  }

  const newRow = {
    id: createId('sub'),
    section_id: data.section_id,
    code: data.code.toUpperCase(),
    name: data.name,
    session_type: data.session_type,
    unit_weight: data.unit_weight,
    teacher_id: data.teacher_id ?? (actor.role === 'teacher' ? actor.id : null),
    accent_color_token: data.accent_color_token,
    is_deleted: false,
    created_at: new Date().toISOString(),
  };

  await db.insert(subjects).values(newRow);
  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'subject',
    entity_id: newRow.id,
    operation: 'append',
    before_json: null,
    after_json: newRow,
  });

  return c.json({ subject: serializeSubject(newRow), action_id: audit.id }, 201);
});

subjectRoutes.patch('/subjects/:id', requireRoles('admin', 'teacher'), async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateSubjectRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid subject update', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const rows = await db
    .select()
    .from(subjects)
    .where(and(eq(subjects.id, id), eq(subjects.is_deleted, false)))
    .limit(1);
  const before = rows[0];
  if (!before) {
    return c.json({ error: 'Subject not found' }, 404);
  }

  if (actor.role === 'teacher' && before.teacher_id && before.teacher_id !== actor.id) {
    return c.json({ error: 'Teachers may only update subjects assigned to them' }, 403);
  }

  const data = parsed.data;
  const updated = {
    ...before,
    code: data.code ? data.code.toUpperCase() : before.code,
    name: data.name ?? before.name,
    session_type: data.session_type ?? before.session_type,
    unit_weight: data.unit_weight ?? before.unit_weight,
    teacher_id: data.teacher_id !== undefined ? data.teacher_id : before.teacher_id,
    accent_color_token: data.accent_color_token ?? before.accent_color_token,
  };

  await db
    .update(subjects)
    .set({
      code: updated.code,
      name: updated.name,
      session_type: updated.session_type,
      unit_weight: updated.unit_weight,
      teacher_id: updated.teacher_id,
      accent_color_token: updated.accent_color_token,
    })
    .where(eq(subjects.id, id));

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'subject',
    entity_id: id,
    operation: 'update',
    before_json: before,
    after_json: updated,
  });

  return c.json({ subject: serializeSubject(updated), action_id: audit.id });
});

subjectRoutes.delete('/subjects/:id', requireRoles('admin', 'teacher'), async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');
  const actor = c.get('user')!;

  const rows = await db
    .select()
    .from(subjects)
    .where(and(eq(subjects.id, id), eq(subjects.is_deleted, false)))
    .limit(1);
  const before = rows[0];
  if (!before) {
    return c.json({ error: 'Subject not found' }, 404);
  }

  if (actor.role === 'teacher' && before.teacher_id && before.teacher_id !== actor.id) {
    return c.json({ error: 'Teachers may only delete subjects assigned to them' }, 403);
  }

  await db.update(subjects).set({ is_deleted: true }).where(eq(subjects.id, id));
  const after = { ...before, is_deleted: true };

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'subject',
    entity_id: id,
    operation: 'delete',
    before_json: before,
    after_json: after,
  });

  return c.json({ deleted: true, subject_id: id, action_id: audit.id });
});
