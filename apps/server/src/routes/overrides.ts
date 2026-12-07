import {
  CreateOverrideRequestSchema,
  type OverrideCreatorRole,
  type UserRole,
  type VerificationState,
} from '@smart-timetable/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  sections,
  slotOverrides,
  timetableSlots,
  type SlotOverrideRow,
} from '../db/schema.js';
import { requireAuth, requireRoles, type AppEnv } from '../middleware/context.js';
import {
  applyCancellationExclusionTx,
  recordMutation,
  revertCancellationExclusionTx,
} from '../services/auditUndo.js';
import { createId } from '../services/crypto.js';
import { isCrOfSection, isTeacherAssignedToSection } from '../services/rbac.js';
import { serializeOverride } from '../services/serializers.js';

export const overrideRoutes = new Hono<AppEnv>();

overrideRoutes.get('/overrides', requireAuth, async (c) => {
  const db = c.get('db');
  const sectionId = c.req.query('section_id');
  const targetDate = c.req.query('target_date');

  const conditions = [];
  if (sectionId) conditions.push(eq(slotOverrides.section_id, sectionId));
  if (targetDate) conditions.push(eq(slotOverrides.target_date, targetDate));

  const rows =
    conditions.length > 0
      ? await db
          .select()
          .from(slotOverrides)
          .where(and(...conditions))
      : await db.select().from(slotOverrides);

  return c.json({ overrides: rows.map(serializeOverride) });
});

overrideRoutes.post('/overrides', requireRoles('cr', 'teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateOverrideRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid override payload', details: parsed.error.flatten() }, 400);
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
  if (!secRows[0]) return c.json({ error: 'Section not found' }, 404);

  if (actor.role === 'cr') {
    const allowedCr = await isCrOfSection(db, actor, data.section_id);
    if (!allowedCr) {
      return c.json({ error: 'Forbidden: CR can only post overrides for their own section' }, 403);
    }
  } else if (actor.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, actor.id, data.section_id);
    if (!assigned) {
      return c.json(
        { error: 'Forbidden: teacher is not assigned to this section' },
        403,
      );
    }
  }

  if (data.slot_id) {
    const slotRows = await db
      .select()
      .from(timetableSlots)
      .where(and(eq(timetableSlots.id, data.slot_id), eq(timetableSlots.is_deleted, false)))
      .limit(1);
    const slot = slotRows[0];
    if (!slot || slot.section_id !== data.section_id) {
      return c.json({ error: 'Target slot not found in section' }, 404);
    }
  }

  const verificationState: VerificationState =
    actor.role === 'cr'
      ? 'pending_teacher_ack'
      : actor.role === 'teacher'
        ? 'teacher_verified'
        : 'admin_verified';

  const newRow: SlotOverrideRow = {
    id: createId('ovr'),
    slot_id: data.slot_id ?? null,
    section_id: data.section_id,
    target_date: data.target_date,
    override_type: data.override_type,
    reason_code: data.reason_code,
    custom_note: data.custom_note ?? null,
    new_start_time: data.new_start_time ?? null,
    new_end_time: data.new_end_time ?? null,
    new_room: data.new_room ?? null,
    swapped_with_teacher_id: data.swapped_with_teacher_id ?? null,
    extra_subject_id: data.extra_subject_id ?? null,
    extra_teacher_id: data.extra_teacher_id ?? null,
    extra_lab_batch: data.extra_lab_batch ?? null,
    created_by_user_id: actor.id,
    created_by_role: actor.role as OverrideCreatorRole,
    verification_state: verificationState,
    verified_by_user_id: actor.role === 'cr' ? null : actor.id,
    created_at: new Date().toISOString(),
  };

  const audit = await db.transaction(async (tx) => {
    await tx.insert(slotOverrides).values(newRow);

    // Decision #4: Only apply official `auto_excluded_cancelled` attendance exclusion when Teacher/Admin verified!
    if (verificationState !== 'pending_teacher_ack' && newRow.override_type === 'cancelled') {
      await applyCancellationExclusionTx(tx, newRow, actor.id);
    }

    return recordMutation(tx, {
      actor_id: actor.id,
      actor_role: actor.role as UserRole,
      entity_type: 'slot_override',
      entity_id: newRow.id,
      operation: 'override',
      before_json: null,
      after_json: newRow,
    });
  });

  // Immediately auto-mute student alarms even on CR `pending_teacher_ack` cancellation
  const alarmAction =
    newRow.override_type === 'cancelled'
      ? 'auto_mute'
      : newRow.override_type === 'delayed'
        ? 'shift'
        : 'none';

  const liveEvent = bus.publishSectionEvent(newRow.section_id, 'override.created', {
    override: serializeOverride(newRow),
    alarm_action: alarmAction,
    official_attendance_excluded:
      verificationState !== 'pending_teacher_ack' && newRow.override_type === 'cancelled',
    action_id: audit.id,
  });

  return c.json(
    {
      override: serializeOverride(newRow),
      alarm_action: alarmAction,
      official_attendance_excluded:
        verificationState !== 'pending_teacher_ack' && newRow.override_type === 'cancelled',
      live_event: liveEvent,
      action_id: audit.id,
    },
    201,
  );
});

overrideRoutes.patch('/overrides/:id/verify', requireRoles('teacher', 'admin'), async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');

  const rows = await db.select().from(slotOverrides).where(eq(slotOverrides.id, id)).limit(1);
  const before = rows[0];
  if (!before) return c.json({ error: 'Override not found' }, 404);

  if (actor.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, actor.id, before.section_id);
    if (!assigned) {
      return c.json({ error: 'Forbidden: teacher is not assigned to this section' }, 403);
    }
  }

  if (before.verification_state === 'reverted') {
    return c.json({ error: 'Cannot verify a reverted override' }, 409);
  }

  const nextState: VerificationState =
    actor.role === 'admin' ? 'admin_verified' : 'teacher_verified';

  const updated: SlotOverrideRow = {
    ...before,
    verification_state: nextState,
    verified_by_user_id: actor.id,
  };

  const audit = await db.transaction(async (tx) => {
    await tx
      .update(slotOverrides)
      .set({
        verification_state: nextState,
        verified_by_user_id: actor.id,
      })
      .where(eq(slotOverrides.id, id));

    // Decision #4: NOW officially exclude cancelled session from attendance!
    if (updated.override_type === 'cancelled') {
      await applyCancellationExclusionTx(tx, updated, actor.id);
    }

    return recordMutation(tx, {
      actor_id: actor.id,
      actor_role: actor.role as UserRole,
      entity_type: 'slot_override',
      entity_id: id,
      operation: 'update',
      before_json: before,
      after_json: updated,
    });
  });

  const liveEvent = bus.publishSectionEvent(updated.section_id, 'override.verified', {
    override: serializeOverride(updated),
    alarm_action: updated.override_type === 'cancelled' ? 'auto_mute' : 'none',
    official_attendance_excluded: updated.override_type === 'cancelled',
    action_id: audit.id,
  });

  return c.json({
    override: serializeOverride(updated),
    official_attendance_excluded: updated.override_type === 'cancelled',
    live_event: liveEvent,
    action_id: audit.id,
  });
});

overrideRoutes.patch('/overrides/:id/revert', requireRoles('teacher', 'admin'), async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');

  const rows = await db.select().from(slotOverrides).where(eq(slotOverrides.id, id)).limit(1);
  const before = rows[0];
  if (!before) return c.json({ error: 'Override not found' }, 404);

  if (actor.role === 'teacher') {
    const assigned = await isTeacherAssignedToSection(db, actor.id, before.section_id);
    if (!assigned) {
      return c.json({ error: 'Forbidden: teacher is not assigned to this section' }, 403);
    }
  }

  const updated: SlotOverrideRow = {
    ...before,
    verification_state: 'reverted',
    verified_by_user_id: actor.id,
  };

  const audit = await db.transaction(async (tx) => {
    await tx
      .update(slotOverrides)
      .set({
        verification_state: 'reverted',
        verified_by_user_id: actor.id,
      })
      .where(eq(slotOverrides.id, id));

    // Revert cancellation exclusion cleanly (restores pre-existing conducted sessions; soft-deletes empty placeholders)
    await revertCancellationExclusionTx(tx, id);

    return recordMutation(tx, {
      actor_id: actor.id,
      actor_role: actor.role as UserRole,
      entity_type: 'slot_override',
      entity_id: id,
      operation: 'update',
      before_json: before,
      after_json: updated,
    });
  });

  const liveEvent = bus.publishSectionEvent(updated.section_id, 'override.reverted', {
    override: serializeOverride(updated),
    alarm_action: 'restore_scheduled',
    action_id: audit.id,
  });

  return c.json({
    override: serializeOverride(updated),
    alarm_action: 'restore_scheduled',
    live_event: liveEvent,
    action_id: audit.id,
  });
});
