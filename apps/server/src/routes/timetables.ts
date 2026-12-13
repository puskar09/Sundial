import {
  CheckConflictsRequestSchema,
  CommitDraftRequestSchema,
  CreateSlotRequestSchema,
  detectSlotConflicts,
  parseTimeToMinutes,
  StudentImportTimetableRequestSchema,
  UpdateSlotRequestSchema,
  type UserRole,
} from '@smart-timetable/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  mutationAuditLog,
  sections,
  subjects,
  timetableSlots,
  users,
  type TimetableSlotRow,
} from '../db/schema.js';
import { requireAuth, requireRoles, type AppEnv } from '../middleware/context.js';
import { recordMutation } from '../services/auditUndo.js';
import { createId } from '../services/crypto.js';
import { isCrOfSection, isTeacherAssignedToSection, isValidSectionBatch } from '../services/rbac.js';
import { serializeSection, serializeSlot, serializeUser } from '../services/serializers.js';
import { MAX_UPLOAD_BYTES, parseTimetableUpload } from '../services/timetableParser.js';

export const timetableRoutes = new Hono<AppEnv>();

timetableRoutes.get('/timetables/slots', requireAuth, async (c) => {
  const db = c.get('db');
  const sectionId = c.req.query('section_id');
  const teacherId = c.req.query('teacher_id');
  const dayParam = c.req.query('day_of_week');
  const labBatch = c.req.query('lab_batch');

  const conditions = [eq(timetableSlots.is_deleted, false)];
  if (sectionId) conditions.push(eq(timetableSlots.section_id, sectionId));
  if (teacherId) conditions.push(eq(timetableSlots.teacher_id, teacherId));
  if (dayParam !== undefined && dayParam !== '') {
    const dayNum = Number(dayParam);
    if (!Number.isInteger(dayNum) || dayNum < 0 || dayNum > 6) {
      return c.json({ error: 'day_of_week must be an integer 0..6' }, 400);
    }
    conditions.push(eq(timetableSlots.day_of_week, dayNum));
  }

  let rows = await db
    .select()
    .from(timetableSlots)
    .where(and(...conditions));

  if (labBatch && labBatch !== 'ALL') {
    rows = rows.filter((r) => r.lab_batch === 'ALL' || r.lab_batch === labBatch);
  }

  rows.sort((a, b) =>
    a.day_of_week !== b.day_of_week
      ? a.day_of_week - b.day_of_week
      : parseTimeToMinutes(a.start_time) - parseTimeToMinutes(b.start_time),
  );

  return c.json({ slots: rows.map(serializeSlot) });
});

timetableRoutes.post('/timetables/check-conflicts', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CheckConflictsRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid conflict check payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const data = parsed.data;
  const activeSlots = await db
    .select()
    .from(timetableSlots)
    .where(
      and(
        eq(timetableSlots.day_of_week, data.day_of_week),
        eq(timetableSlots.is_deleted, false),
      ),
    );

  const result = detectSlotConflicts(
    {
      section_id: data.section_id,
      teacher_id: data.teacher_id ?? null,
      day_of_week: data.day_of_week,
      start_time: data.start_time,
      end_time: data.end_time,
      room: data.room,
      lab_batch: data.lab_batch,
    },
    activeSlots,
    { excludeSlotId: data.exclude_slot_id },
  );

  return c.json(result);
});

timetableRoutes.post('/timetables/slots', requireRoles('admin', 'teacher'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateSlotRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid slot payload', details: parsed.error.flatten() }, 400);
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
  if (!sub) return c.json({ error: 'Subject not found' }, 404);
  if (sub.section_id !== sec.id) {
    return c.json({ error: 'Subject does not belong to the specified section' }, 400);
  }
  if (!isValidSectionBatch(sec, data.lab_batch)) {
    return c.json(
      { error: `Invalid lab_batch "${data.lab_batch}" for section "${sec.code}"` },
      400,
    );
  }

  const teacherId = data.teacher_id !== undefined ? data.teacher_id : sub.teacher_id;
  if (actor.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, actor.id, sec.id);
    if (!assigned) {
      const existingSlots = await db
        .select({ id: timetableSlots.id })
        .from(timetableSlots)
        .where(and(eq(timetableSlots.section_id, sec.id), eq(timetableSlots.is_deleted, false)))
        .limit(1);
      if (existingSlots.length > 0) {
        return c.json({ error: 'Teachers may only add slots for their assigned sections' }, 403);
      }
    }
  }

  const activeDaySlots = await db
    .select()
    .from(timetableSlots)
    .where(
      and(
        eq(timetableSlots.day_of_week, data.day_of_week),
        eq(timetableSlots.is_deleted, false),
      ),
    );

  const conflictCheck = detectSlotConflicts(
    {
      section_id: data.section_id,
      teacher_id: teacherId ?? null,
      day_of_week: data.day_of_week,
      start_time: data.start_time,
      end_time: data.end_time,
      room: data.room,
      lab_batch: data.lab_batch,
    },
    activeDaySlots,
  );

  if (conflictCheck.has_conflicts) {
    return c.json(
      { error: 'Schedule conflict detected', conflicts: conflictCheck.conflicts },
      409,
    );
  }

  const newRow: TimetableSlotRow = {
    id: createId('slot'),
    section_id: data.section_id,
    subject_id: data.subject_id,
    teacher_id: teacherId ?? null,
    day_of_week: data.day_of_week,
    start_time: data.start_time,
    end_time: data.end_time,
    room: data.room,
    lab_batch: data.lab_batch,
    source: data.source,
    is_deleted: false,
    created_at: new Date().toISOString(),
  };

  await db.insert(timetableSlots).values(newRow);
  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'timetable_slot',
    entity_id: newRow.id,
    operation: 'append',
    before_json: null,
    after_json: newRow,
  });

  bus.publishSectionEvent(newRow.section_id, 'slot.created', {
    slot: serializeSlot(newRow),
    action_id: audit.id,
  });

  return c.json({ slot: serializeSlot(newRow), action_id: audit.id }, 201);
});

timetableRoutes.patch('/timetables/slots/:id', requireRoles('admin', 'teacher'), async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateSlotRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid slot update', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');

  const rows = await db
    .select()
    .from(timetableSlots)
    .where(and(eq(timetableSlots.id, id), eq(timetableSlots.is_deleted, false)))
    .limit(1);
  const before = rows[0];
  if (!before) return c.json({ error: 'Slot not found' }, 404);

  if (actor.role === 'teacher') {
    const assigned =
      before.teacher_id === actor.id ||
      (await isTeacherAssignedToSection(db, actor.id, before.section_id));
    if (!assigned) {
      return c.json({ error: 'Teachers may only edit slots in assigned sections' }, 403);
    }
  }

  const data = parsed.data;
  const updated: TimetableSlotRow = {
    ...before,
    subject_id: data.subject_id ?? before.subject_id,
    teacher_id: data.teacher_id !== undefined ? data.teacher_id : before.teacher_id,
    day_of_week: data.day_of_week ?? before.day_of_week,
    start_time: data.start_time ?? before.start_time,
    end_time: data.end_time ?? before.end_time,
    room: data.room ?? before.room,
    lab_batch: data.lab_batch ?? before.lab_batch,
  };

  if (parseTimeToMinutes(updated.start_time) >= parseTimeToMinutes(updated.end_time)) {
    return c.json({ error: 'start_time must be earlier than end_time' }, 400);
  }

  const secRows = await db
    .select()
    .from(sections)
    .where(eq(sections.id, updated.section_id))
    .limit(1);
  if (secRows[0] && !isValidSectionBatch(secRows[0], updated.lab_batch)) {
    return c.json(
      { error: `Invalid lab_batch "${updated.lab_batch}" for section "${secRows[0].code}"` },
      400,
    );
  }

  const activeDaySlots = await db
    .select()
    .from(timetableSlots)
    .where(
      and(
        eq(timetableSlots.day_of_week, updated.day_of_week),
        eq(timetableSlots.is_deleted, false),
      ),
    );

  const conflictCheck = detectSlotConflicts(updated, activeDaySlots, { excludeSlotId: id });
  if (conflictCheck.has_conflicts) {
    return c.json(
      { error: 'Schedule conflict detected', conflicts: conflictCheck.conflicts },
      409,
    );
  }

  await db
    .update(timetableSlots)
    .set({
      subject_id: updated.subject_id,
      teacher_id: updated.teacher_id,
      day_of_week: updated.day_of_week,
      start_time: updated.start_time,
      end_time: updated.end_time,
      room: updated.room,
      lab_batch: updated.lab_batch,
    })
    .where(eq(timetableSlots.id, id));

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'timetable_slot',
    entity_id: id,
    operation: 'update',
    before_json: before,
    after_json: updated,
  });

  bus.publishSectionEvent(updated.section_id, 'slot.updated', {
    slot: serializeSlot(updated),
    action_id: audit.id,
  });

  return c.json({ slot: serializeSlot(updated), action_id: audit.id });
});

timetableRoutes.delete('/timetables/slots/:id', requireRoles('admin', 'teacher'), async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');

  const rows = await db
    .select()
    .from(timetableSlots)
    .where(and(eq(timetableSlots.id, id), eq(timetableSlots.is_deleted, false)))
    .limit(1);
  const before = rows[0];
  if (!before) return c.json({ error: 'Slot not found' }, 404);

  if (actor.role === 'teacher') {
    const assigned =
      before.teacher_id === actor.id ||
      (await isTeacherAssignedToSection(db, actor.id, before.section_id));
    if (!assigned) {
      return c.json({ error: 'Teachers may only delete slots in assigned sections' }, 403);
    }
  }

  await db.update(timetableSlots).set({ is_deleted: true }).where(eq(timetableSlots.id, id));
  const after = { ...before, is_deleted: true };

  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'timetable_slot',
    entity_id: id,
    operation: 'delete',
    before_json: before,
    after_json: after,
  });

  bus.publishSectionEvent(before.section_id, 'slot.deleted', {
    slot_id: id,
    action_id: audit.id,
  });

  return c.json({ deleted: true, slot_id: id, action_id: audit.id });
});

/**
 * Strictly READ-ONLY PDF/Image/Text Timetable Draft Parser.
 * Zero DB mutations until user confirms via POST /api/timetables/commit-draft.
 */
timetableRoutes.post('/timetables/parse-upload', requireAuth, async (c) => {
  const config = c.get('config');
  if (!config.ocrEnabled) {
    return c.json({ error: 'Timetable OCR/PDF parsing is disabled' }, 503);
  }

  const contentType = c.req.header('content-type') ?? '';
  const adapter = c.get('ocrAdapter');
  const requestGeminiKey = c.req.header('x-gemini-api-key')?.trim() || undefined;
  const effectiveGeminiKey = config.geminiApiKey ?? requestGeminiKey;

  if (contentType.includes('multipart/form-data')) {
    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!file || typeof file === 'string') {
      return c.json({ error: 'Multipart upload requires a "file" field' }, 400);
    }
    const arrayBuf = await file.arrayBuffer();
    if (arrayBuf.byteLength > MAX_UPLOAD_BYTES) {
      return c.json({ error: 'Uploaded file exceeds maximum 10 MB limit' }, 413);
    }
    const result = await parseTimetableUpload({
      buffer: new Uint8Array(arrayBuf),
      filename: file.name || 'upload.bin',
      mimeType: file.type || 'application/octet-stream',
      adapter,
      geminiApiKey: effectiveGeminiKey,
      geminiModel: config.geminiModel,
    });
    return c.json(result);
  }

  const body = (await c.req.json().catch(() => null)) as {
    text?: string;
    content_base64?: string;
    filename?: string;
    mime_type?: string;
  } | null;

  if (!body || (!body.text && !body.content_base64)) {
    return c.json(
      { error: 'Provide multipart "file" or JSON { text | content_base64, filename, mime_type }' },
      400,
    );
  }

  const buffer = body.content_base64
    ? new Uint8Array(Buffer.from(body.content_base64, 'base64'))
    : undefined;
  if (buffer && buffer.byteLength > MAX_UPLOAD_BYTES) {
    return c.json({ error: 'Uploaded payload exceeds maximum 10 MB limit' }, 413);
  }

  const result = await parseTimetableUpload({
    buffer,
    rawText: body.text,
    filename: body.filename ?? 'timetable.txt',
    mimeType: body.mime_type ?? 'text/plain',
    adapter,
    geminiApiKey: effectiveGeminiKey,
    geminiModel: config.geminiModel,
  });
  return c.json(result);
});

/**
 * Atomic Draft Commit:
 * - Admin: any section
 * - Teacher: assigned sections (or unseeded section)
 * - CR: own section
 * - Student: ONLY own section AND ONLY when section currently has 0 active timetable slots (unseeded)
 */
timetableRoutes.post('/timetables/commit-draft', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CommitDraftRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid commit-draft payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');
  const data = parsed.data;

  const secRows = await db
    .select()
    .from(sections)
    .where(and(eq(sections.id, data.section_id), eq(sections.is_deleted, false)))
    .limit(1);
  const sec = secRows[0];
  if (!sec) return c.json({ error: 'Section not found' }, 404);

  const existingSectionSlots = await db
    .select()
    .from(timetableSlots)
    .where(
      and(
        eq(timetableSlots.section_id, sec.id),
        eq(timetableSlots.is_deleted, false),
      ),
    );

  // Enforce RBAC matrix from Blueprint Section 2.1
  if (actor.role === 'student') {
    if (actor.section_id !== sec.id) {
      return c.json(
        { error: 'Forbidden: students can only seed their own section' },
        403,
      );
    }
    if (existingSectionSlots.length > 0) {
      return c.json(
        {
          error:
            'Forbidden: section already has a seeded timetable; only CR, Teacher, or Admin may modify it',
        },
        403,
      );
    }
  } else if (actor.role === 'cr') {
    const isCr = await isCrOfSection(db, actor, sec.id);
    if (!isCr) {
      return c.json({ error: 'Forbidden: CR can only commit timetables for their own section' }, 403);
    }
  } else if (actor.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, actor.id, sec.id);
    if (!assigned && existingSectionSlots.length > 0) {
      return c.json(
        { error: 'Forbidden: teacher is not assigned to this section' },
        403,
      );
    }
  }

  // Validate batches & explicit subject_ids before inserting anything
  const sectionSubjects = await db
    .select()
    .from(subjects)
    .where(and(eq(subjects.section_id, sec.id), eq(subjects.is_deleted, false)));
  const validSubjectIds = new Set(sectionSubjects.map((sub) => sub.id));

  for (const s of data.slots) {
    if (!isValidSectionBatch(sec, s.lab_batch)) {
      return c.json(
        { error: `Invalid lab_batch "${s.lab_batch}" for section "${sec.code}"` },
        400,
      );
    }
    if (s.subject_id && !validSubjectIds.has(s.subject_id)) {
      return c.json(
        { error: `Subject "${s.subject_id}" not found in section "${sec.code}"` },
        400,
      );
    }
  }

  const allActiveSlots = (
    await db
      .select()
      .from(timetableSlots)
      .where(eq(timetableSlots.is_deleted, false))
  ).filter((s) => !s.section_id.startsWith('sec_my_') || s.section_id === sec.id);

  const baselineSlots = data.replace_existing
    ? allActiveSlots.filter((s) => s.section_id !== sec.id)
    : [...allActiveSlots];

  const virtualSlots = [...baselineSlots];
  for (const [idx, s] of data.slots.entries()) {
    const check = detectSlotConflicts(
      {
        section_id: sec.id,
        teacher_id: s.teacher_id ?? null,
        day_of_week: s.day_of_week,
        start_time: s.start_time,
        end_time: s.end_time,
        room: s.room,
        lab_batch: s.lab_batch,
      },
      virtualSlots,
    );
    if (check.has_conflicts) {
      return c.json(
        {
          error: `Draft slot #${idx + 1} has schedule conflicts; commit aborted atomically`,
          slot_index: idx,
          conflicts: check.conflicts,
        },
        409,
      );
    }
    virtualSlots.push({
      id: `draft_virtual_${idx}`,
      section_id: sec.id,
      subject_id: s.subject_id ?? 'virtual',
      teacher_id: s.teacher_id ?? null,
      day_of_week: s.day_of_week,
      start_time: s.start_time,
      end_time: s.end_time,
      room: s.room,
      lab_batch: s.lab_batch,
      source: 'ocr_draft',
      is_deleted: false,
      created_at: new Date().toISOString(),
    });
  }

  const now = new Date().toISOString();
  const createdSlots: TimetableSlotRow[] = [];
  const createdActionIds: string[] = [];

  await db.transaction(async (tx) => {
    if (data.replace_existing) {
      for (const oldSlot of existingSectionSlots) {
        await tx
          .update(timetableSlots)
          .set({ is_deleted: true })
          .where(eq(timetableSlots.id, oldSlot.id));
        const delActId = createId('act');
        await tx.insert(mutationAuditLog).values({
          id: delActId,
          actor_id: actor.id,
          actor_role: actor.role,
          entity_type: 'timetable_slot',
          entity_id: oldSlot.id,
          operation: 'delete',
          before_json: JSON.stringify(oldSlot),
          after_json: JSON.stringify({ ...oldSlot, is_deleted: true }),
          undone_at: null,
          created_at: now,
        });
        createdActionIds.push(delActId);
      }
    }

    const existingSubs = await tx
      .select()
      .from(subjects)
      .where(and(eq(subjects.section_id, sec.id), eq(subjects.is_deleted, false)));
    const subByName = new Map(existingSubs.map((s) => [s.name.toLowerCase(), s]));

    for (const s of data.slots) {
      let subjectId = s.subject_id;
      if (!subjectId) {
        const subName = s.subject_name!;
        const found = subByName.get(subName.toLowerCase());
        if (found) {
          subjectId = found.id;
        } else {
          const newSub = {
            id: createId('sub'),
            section_id: sec.id,
            code: (s.subject_code ?? subName.replace(/[^A-Za-z0-9]/g, '').slice(0, 6)).toUpperCase() || 'SUB',
            name: subName,
            session_type: s.session_type,
            unit_weight: s.unit_weight,
            teacher_id: s.teacher_id ?? null,
            accent_color_token: 'amber',
            is_deleted: false,
            created_at: now,
          };
          await tx.insert(subjects).values(newSub);
          subByName.set(subName.toLowerCase(), newSub);
          subjectId = newSub.id;
        }
      }

      const newSlot: TimetableSlotRow = {
        id: createId('slot'),
        section_id: sec.id,
        subject_id: subjectId,
        teacher_id: s.teacher_id ?? null,
        day_of_week: s.day_of_week,
        start_time: s.start_time,
        end_time: s.end_time,
        room: s.room,
        lab_batch: s.lab_batch,
        source: 'ocr_draft',
        is_deleted: false,
        created_at: now,
      };
      await tx.insert(timetableSlots).values(newSlot);
      createdSlots.push(newSlot);

      const actId = createId('act');
      await tx.insert(mutationAuditLog).values({
        id: actId,
        actor_id: actor.id,
        actor_role: actor.role,
        entity_type: 'timetable_slot',
        entity_id: newSlot.id,
        operation: 'append',
        before_json: null,
        after_json: JSON.stringify(newSlot),
        undone_at: null,
        created_at: now,
      });
      createdActionIds.push(actId);
    }
  });

  bus.publishSectionEvent(sec.id, 'timetable.draft_committed', {
    section_id: sec.id,
    committed_count: createdSlots.length,
    actor_id: actor.id,
  });

  return c.json(
    {
      committed_count: createdSlots.length,
      slots: createdSlots.map(serializeSlot),
      action_ids: createdActionIds,
    },
    201,
  );
});

const STUDIO_ACCENT_ROTATION = ['amber', 'sage', 'cobalt', 'terracotta', 'plum', 'teal'] as const;

/**
 * Direct Student Personal Timetable Import:
 * Allows any authenticated student (or user) to upload a PDF/PNG timetable and commit the
 * parsed slots directly into their own personal section in the database without overwriting
 * shared campus sections. Atomically updates user.section_id so it loads immediately & persists.
 */
timetableRoutes.post('/timetables/student-import', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = StudentImportTimetableRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid student timetable import payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');
  const data = parsed.data;

  const personalSectionId = `sec_my_${actor.id.replace(/[^a-zA-Z0-9]/g, '').slice(-16)}`;
  const rawPrefix = (data.timetable_name || actor.name.split(/\s+/)[0] || 'MY')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 10);
  const personalCode = `MY-${rawPrefix || 'TIMETABLE'}-${actor.id.slice(-4).toUpperCase()}`;

  // Validate internal conflicts inside the uploaded draft before mutating anything
  const virtualSlots: TimetableSlotRow[] = [];
  for (const [idx, s] of data.slots.entries()) {
    const check = detectSlotConflicts(
      {
        section_id: personalSectionId,
        teacher_id: null,
        day_of_week: s.day_of_week,
        start_time: s.start_time,
        end_time: s.end_time,
        room: s.room,
        lab_batch: s.lab_batch,
      },
      virtualSlots,
    );
    if (check.has_conflicts) {
      return c.json(
        {
          error: `Draft slot #${idx + 1} overlaps another slot in your upload; commit aborted atomically`,
          slot_index: idx,
          conflicts: check.conflicts,
        },
        409,
      );
    }
    virtualSlots.push({
      id: `draft_virtual_${idx}`,
      section_id: personalSectionId,
      subject_id: s.subject_id ?? 'virtual',
      teacher_id: null,
      day_of_week: s.day_of_week,
      start_time: s.start_time,
      end_time: s.end_time,
      room: s.room,
      lab_batch: s.lab_batch,
      source: 'ocr_draft',
      is_deleted: false,
      created_at: new Date().toISOString(),
    });
  }

  const now = new Date().toISOString();
  const createdSlots: TimetableSlotRow[] = [];
  const createdActionIds: string[] = [];

  await db.transaction(async (tx) => {
    const existingSec = await tx
      .select()
      .from(sections)
      .where(eq(sections.id, personalSectionId))
      .limit(1);

    if (!existingSec[0]) {
      await tx.insert(sections).values({
        id: personalSectionId,
        code: personalCode,
        department: 'Personal Timetable',
        semester_or_grade: actor.academic_mode === 'school' ? 'Personal Class' : 'PDF/PNG Import',
        batches_json: '["B1","B2"]',
        primary_cr_user_id: null,
        backup_cr_user_id: null,
        attendance_threshold: 0.75,
        is_deleted: false,
        created_at: now,
      });
    } else if (existingSec[0].is_deleted) {
      await tx
        .update(sections)
        .set({ is_deleted: false })
        .where(eq(sections.id, personalSectionId));
    }

    if (data.replace_existing) {
      const oldSlots = await tx
        .select()
        .from(timetableSlots)
        .where(and(eq(timetableSlots.section_id, personalSectionId), eq(timetableSlots.is_deleted, false)));
      for (const oldSlot of oldSlots) {
        await tx
          .update(timetableSlots)
          .set({ is_deleted: true })
          .where(eq(timetableSlots.id, oldSlot.id));
      }
    }

    const existingSubs = await tx
      .select()
      .from(subjects)
      .where(and(eq(subjects.section_id, personalSectionId), eq(subjects.is_deleted, false)));
    const subByName = new Map(existingSubs.map((s) => [s.name.toLowerCase(), s]));
    let accentIdx = existingSubs.length;

    for (const s of data.slots) {
      const subName = s.subject_name ?? 'Imported Subject';
      let found = subByName.get(subName.toLowerCase());
      if (!found) {
        const newSub = {
          id: createId('sub'),
          section_id: personalSectionId,
          code: (s.subject_code ?? subName.replace(/[^A-Za-z0-9]/g, '').slice(0, 6)).toUpperCase() || 'SUB',
          name: subName,
          session_type: s.session_type,
          unit_weight: s.unit_weight,
          teacher_id: null,
          accent_color_token: STUDIO_ACCENT_ROTATION[accentIdx % STUDIO_ACCENT_ROTATION.length]!,
          is_deleted: false,
          created_at: now,
        };
        accentIdx += 1;
        await tx.insert(subjects).values(newSub);
        subByName.set(subName.toLowerCase(), newSub);
        found = newSub;
      }

      const newSlot: TimetableSlotRow = {
        id: createId('slot'),
        section_id: personalSectionId,
        subject_id: found.id,
        teacher_id: null,
        day_of_week: s.day_of_week,
        start_time: s.start_time,
        end_time: s.end_time,
        room: s.room,
        lab_batch: s.lab_batch === 'B1' || s.lab_batch === 'B2' ? s.lab_batch : 'ALL',
        source: 'ocr_draft',
        is_deleted: false,
        created_at: now,
      };
      await tx.insert(timetableSlots).values(newSlot);
      createdSlots.push(newSlot);

      const actId = createId('act');
      await tx.insert(mutationAuditLog).values({
        id: actId,
        actor_id: actor.id,
        actor_role: actor.role,
        entity_type: 'timetable_slot',
        entity_id: newSlot.id,
        operation: 'append',
        before_json: null,
        after_json: JSON.stringify(newSlot),
        undone_at: null,
        created_at: now,
      });
      createdActionIds.push(actId);
    }

    await tx
      .update(users)
      .set({ section_id: personalSectionId })
      .where(eq(users.id, actor.id));
  });

  const [secRow, userRow] = await Promise.all([
    db.select().from(sections).where(eq(sections.id, personalSectionId)).limit(1),
    db.select().from(users).where(eq(users.id, actor.id)).limit(1),
  ]);

  bus.publishSectionEvent(personalSectionId, 'timetable.draft_committed', {
    section_id: personalSectionId,
    committed_count: createdSlots.length,
    actor_id: actor.id,
  });

  return c.json(
    {
      section: serializeSection(secRow[0]!),
      user: serializeUser(userRow[0]!),
      committed_count: createdSlots.length,
      slots: createdSlots.map(serializeSlot),
      action_ids: createdActionIds,
    },
    201,
  );
});
