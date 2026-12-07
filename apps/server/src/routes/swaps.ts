import {
  CreateSwapRequestSchema,
  detectSlotConflicts,
  getDayOfWeekFromDate,
  RespondSwapRequestSchema,
  type SlotConflictItem,
  type UserRole,
} from '@smart-timetable/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  facultySwapRequests,
  mutationAuditLog,
  slotOverrides,
  timetableSlots,
  type FacultySwapRequestRow,
  type SlotOverrideRow,
} from '../db/schema.js';
import { requireRoles, type AppEnv } from '../middleware/context.js';
import { recordMutation } from '../services/auditUndo.js';
import { createId } from '../services/crypto.js';
import { serializeOverride, serializeSwap } from '../services/serializers.js';

export const swapRoutes = new Hono<AppEnv>();

swapRoutes.get('/swaps', requireRoles('teacher', 'admin'), async (c) => {
  const db = c.get('db');
  const actor = c.get('user')!;

  const rows = await db.select().from(facultySwapRequests);
  const filtered =
    actor.role === 'admin'
      ? rows
      : rows.filter(
          (r) => r.requester_teacher_id === actor.id || r.target_teacher_id === actor.id,
        );

  return c.json({ swaps: filtered.map(serializeSwap) });
});

swapRoutes.post('/swaps', requireRoles('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateSwapRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid swap request payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const data = parsed.data;

  if (data.from_slot_id === data.to_slot_id) {
    return c.json({ error: 'Cannot swap a slot with itself' }, 400);
  }

  const [fromRows, toRows] = await Promise.all([
    db
      .select()
      .from(timetableSlots)
      .where(and(eq(timetableSlots.id, data.from_slot_id), eq(timetableSlots.is_deleted, false)))
      .limit(1),
    db
      .select()
      .from(timetableSlots)
      .where(and(eq(timetableSlots.id, data.to_slot_id), eq(timetableSlots.is_deleted, false)))
      .limit(1),
  ]);

  const fromSlot = fromRows[0];
  const toSlot = toRows[0];
  if (!fromSlot || !toSlot) {
    return c.json({ error: 'One or both timetable slots not found' }, 404);
  }
  if (!fromSlot.teacher_id || !toSlot.teacher_id) {
    return c.json({ error: 'Both slots must have assigned teachers to swap' }, 400);
  }
  if (fromSlot.teacher_id === toSlot.teacher_id) {
    return c.json({ error: 'Cannot swap slots taught by the same teacher' }, 400);
  }

  const targetDay = getDayOfWeekFromDate(data.target_date);
  if (fromSlot.day_of_week !== targetDay || toSlot.day_of_week !== targetDay) {
    return c.json(
      { error: 'Both slots must occur on the day_of_week matching target_date' },
      400,
    );
  }

  if (actor.role === 'teacher' && fromSlot.teacher_id !== actor.id) {
    return c.json(
      { error: 'Forbidden: teachers can only initiate swaps from their own assigned slot' },
      403,
    );
  }

  const newRow: FacultySwapRequestRow = {
    id: createId('swp'),
    from_slot_id: fromSlot.id,
    to_slot_id: toSlot.id,
    target_date: data.target_date,
    requester_teacher_id: fromSlot.teacher_id,
    target_teacher_id: toSlot.teacher_id,
    status: 'pending',
    note: data.note ?? null,
    created_at: new Date().toISOString(),
  };

  await db.insert(facultySwapRequests).values(newRow);
  const audit = await recordMutation(db, {
    actor_id: actor.id,
    actor_role: actor.role as UserRole,
    entity_type: 'faculty_swap_request',
    entity_id: newRow.id,
    operation: 'append',
    before_json: null,
    after_json: newRow,
  });

  return c.json({ swap: serializeSwap(newRow), action_id: audit.id }, 201);
});

class SwapConflictRollbackError extends Error {
  public readonly conflicts: SlotConflictItem[];
  constructor(conflicts: SlotConflictItem[]) {
    super('Atomic faculty swap rolled back due to teacher/schedule conflict');
    this.conflicts = conflicts;
  }
}

swapRoutes.patch('/swaps/:id/respond', requireRoles('teacher', 'admin'), async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = RespondSwapRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid swap response', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');
  const { action } = parsed.data;

  const rows = await db
    .select()
    .from(facultySwapRequests)
    .where(eq(facultySwapRequests.id, id))
    .limit(1);
  const swap = rows[0];
  if (!swap) return c.json({ error: 'Swap request not found' }, 404);
  if (swap.status !== 'pending') {
    return c.json({ error: `Swap request is already "${swap.status}"` }, 409);
  }

  if (action === 'cancel') {
    if (actor.role !== 'admin' && actor.id !== swap.requester_teacher_id) {
      return c.json({ error: 'Only requester teacher or Admin may cancel a swap request' }, 403);
    }
    const updated = { ...swap, status: 'cancelled' };
    await db
      .update(facultySwapRequests)
      .set({ status: 'cancelled' })
      .where(eq(facultySwapRequests.id, id));
    const audit = await recordMutation(db, {
      actor_id: actor.id,
      actor_role: actor.role as UserRole,
      entity_type: 'faculty_swap_request',
      entity_id: id,
      operation: 'update',
      before_json: swap,
      after_json: updated,
    });
    return c.json({ swap: serializeSwap(updated), action_id: audit.id });
  }

  if (actor.role !== 'admin' && actor.id !== swap.target_teacher_id) {
    return c.json({ error: 'Only target teacher or Admin may accept or decline this swap' }, 403);
  }

  if (action === 'decline') {
    const updated = { ...swap, status: 'declined' };
    await db
      .update(facultySwapRequests)
      .set({ status: 'declined' })
      .where(eq(facultySwapRequests.id, id));
    const audit = await recordMutation(db, {
      actor_id: actor.id,
      actor_role: actor.role as UserRole,
      entity_type: 'faculty_swap_request',
      entity_id: id,
      operation: 'update',
      before_json: swap,
      after_json: updated,
    });
    return c.json({ swap: serializeSwap(updated), action_id: audit.id });
  }

  // ACCEPT: Run clash verification & paired override creation strictly atomically in a DB transaction
  let createdOverrides: SlotOverrideRow[] = [];
  let updatedSwap: FacultySwapRequestRow = { ...swap, status: 'accepted' };
  let acceptActionId = '';

  try {
    await db.transaction(async (tx) => {
      const [fromRows, toRows] = await Promise.all([
        tx
          .select()
          .from(timetableSlots)
          .where(and(eq(timetableSlots.id, swap.from_slot_id), eq(timetableSlots.is_deleted, false)))
          .limit(1),
        tx
          .select()
          .from(timetableSlots)
          .where(and(eq(timetableSlots.id, swap.to_slot_id), eq(timetableSlots.is_deleted, false)))
          .limit(1),
      ]);

      const fromSlot = fromRows[0];
      const toSlot = toRows[0];
      if (!fromSlot || !toSlot) {
        throw new Error('Swapped slot no longer exists');
      }

      const dayOfWeek = getDayOfWeekFromDate(swap.target_date);
      const daySlots = await tx
        .select()
        .from(timetableSlots)
        .where(
          and(
            eq(timetableSlots.day_of_week, dayOfWeek),
            eq(timetableSlots.is_deleted, false),
          ),
        );

      // Check target_teacher taking fromSlot (excluding both swapped slots)
      const checkA = detectSlotConflicts(
        {
          section_id: fromSlot.section_id,
          teacher_id: swap.target_teacher_id,
          day_of_week: dayOfWeek,
          start_time: fromSlot.start_time,
          end_time: fromSlot.end_time,
          room: fromSlot.room,
          lab_batch: fromSlot.lab_batch,
        },
        daySlots,
        { excludeSlotIds: [fromSlot.id, toSlot.id] },
      );

      // Check requester_teacher taking toSlot (excluding both swapped slots)
      const checkB = detectSlotConflicts(
        {
          section_id: toSlot.section_id,
          teacher_id: swap.requester_teacher_id,
          day_of_week: dayOfWeek,
          start_time: toSlot.start_time,
          end_time: toSlot.end_time,
          room: toSlot.room,
          lab_batch: toSlot.lab_batch,
        },
        daySlots,
        { excludeSlotIds: [fromSlot.id, toSlot.id] },
      );

      const allConflicts = [...checkA.conflicts, ...checkB.conflicts];
      if (allConflicts.length > 0) {
        throw new SwapConflictRollbackError(allConflicts);
      }

      const now = new Date().toISOString();
      const verificationState = actor.role === 'admin' ? 'admin_verified' : 'teacher_verified';

      const ovFrom: SlotOverrideRow = {
        id: createId('ovr'),
        slot_id: fromSlot.id,
        section_id: fromSlot.section_id,
        target_date: swap.target_date,
        override_type: 'swapped',
        reason_code: 'faculty_swap',
        custom_note: swap.note ?? 'Direct faculty slot swap',
        new_start_time: null,
        new_end_time: null,
        new_room: null,
        swapped_with_teacher_id: swap.target_teacher_id,
        extra_subject_id: null,
        extra_teacher_id: null,
        extra_lab_batch: null,
        created_by_user_id: actor.id,
        created_by_role: actor.role === 'admin' ? 'admin' : 'teacher',
        verification_state: verificationState,
        verified_by_user_id: actor.id,
        created_at: now,
      };

      const ovTo: SlotOverrideRow = {
        id: createId('ovr'),
        slot_id: toSlot.id,
        section_id: toSlot.section_id,
        target_date: swap.target_date,
        override_type: 'swapped',
        reason_code: 'faculty_swap',
        custom_note: swap.note ?? 'Direct faculty slot swap',
        new_start_time: null,
        new_end_time: null,
        new_room: null,
        swapped_with_teacher_id: swap.requester_teacher_id,
        extra_subject_id: null,
        extra_teacher_id: null,
        extra_lab_batch: null,
        created_by_user_id: actor.id,
        created_by_role: actor.role === 'admin' ? 'admin' : 'teacher',
        verification_state: verificationState,
        verified_by_user_id: actor.id,
        created_at: now,
      };

      await tx.insert(slotOverrides).values([ovFrom, ovTo]);
      await tx
        .update(facultySwapRequests)
        .set({ status: 'accepted' })
        .where(eq(facultySwapRequests.id, id));

      updatedSwap = { ...swap, status: 'accepted' };
      acceptActionId = createId('act');
      await tx.insert(mutationAuditLog).values({
        id: acceptActionId,
        actor_id: actor.id,
        actor_role: actor.role,
        entity_type: 'faculty_swap_request',
        entity_id: id,
        operation: 'update',
        before_json: JSON.stringify(swap),
        after_json: JSON.stringify({
          ...updatedSwap,
          _created_override_ids: [ovFrom.id, ovTo.id],
        }),
        undone_at: null,
        created_at: now,
      });

      createdOverrides = [ovFrom, ovTo];
    });
  } catch (err) {
    if (err instanceof SwapConflictRollbackError) {
      return c.json(
        {
          error: err.message,
          conflicts: err.conflicts,
          rolled_back: true,
        },
        409,
      );
    }
    throw err;
  }

  for (const ov of createdOverrides) {
    bus.publishSectionEvent(ov.section_id, 'swap.accepted', {
      swap_id: id,
      override: serializeOverride(ov),
      action_id: acceptActionId,
    });
  }

  return c.json({
    swap: serializeSwap(updatedSwap),
    overrides: createdOverrides.map(serializeOverride),
    action_id: acceptActionId,
  });
});
