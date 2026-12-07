import {
  computeEffectiveDaySlots,
  computeFreeTimeCushions,
  CreateCalendarEventRequestSchema,
  DATE_REGEX,
  evaluateSlotAlarm,
  extractDatePart,
  extractWallClockTime,
  isDateWithinRange,
  UpdateCalendarEventRequestSchema,
  type UserRole,
} from '@smart-timetable/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import {
  calendarEvents,
  sections,
  slotOverrides,
  subjects,
  timetableSlots,
  type CalendarEventRow,
} from '../db/schema.js';
import { requireAuth, type AppEnv } from '../middleware/context.js';
import { reconcileHolidaySessionsTx, recordMutation } from '../services/auditUndo.js';
import { createId } from '../services/crypto.js';
import {
  getTeacherAssignedSectionIds,
  isCrOfSection,
  isTeacherAssignedToSection,
} from '../services/rbac.js';
import { parseUserPreferences, serializeCalendarEvent } from '../services/serializers.js';

export const calendarRoutes = new Hono<AppEnv>();

/**
 * Lists calendar events visible to the authenticated user:
 * - campus_global events
 * - section events for caller's section (or requested ?section_id for Teacher/Admin)
 * - personal events STRICTLY where owner_user_id === caller.id (never leaks peer personal blocks!)
 */
calendarRoutes.get('/calendar/events', requireAuth, async (c) => {
  const db = c.get('db');
  const caller = c.get('user')!;
  const requestedSection = c.req.query('section_id');
  const scopeFilter = c.req.query('scope');

  const allActive = await db
    .select()
    .from(calendarEvents)
    .where(eq(calendarEvents.is_deleted, false));

  const teacherSections =
    caller.role === 'teacher' ? await getTeacherAssignedSectionIds(db, caller.id) : null;

  const visible = allActive.filter((ev) => {
    if (scopeFilter && ev.scope !== scopeFilter) return false;

    if (ev.scope === 'campus_global') return true;

    if (ev.scope === 'personal') {
      return ev.owner_user_id === caller.id;
    }

    if (ev.scope === 'section') {
      if (caller.role === 'admin') {
        return requestedSection ? ev.section_id === requestedSection : true;
      }
      if (caller.role === 'teacher') {
        if (!ev.section_id || !teacherSections!.has(ev.section_id)) return false;
        return requestedSection ? ev.section_id === requestedSection : true;
      }
      return ev.section_id === caller.section_id;
    }

    return false;
  });

  visible.sort((a, b) => a.start_datetime.localeCompare(b.start_datetime));
  return c.json({ events: visible.map(serializeCalendarEvent) });
});

calendarRoutes.post('/calendar/events', requireAuth, async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = CreateCalendarEventRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid calendar event payload', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const bus = c.get('bus');
  const data = parsed.data;

  // Scope-based RBAC
  if (data.scope === 'campus_global' && actor.role !== 'admin') {
    return c.json({ error: 'Forbidden: only Admin may create campus_global calendar events' }, 403);
  }

  let sectionId: string | null = null;
  let ownerUserId: string | null = null;

  if (data.scope === 'personal') {
    ownerUserId = actor.id;
    sectionId = null;
  } else if (data.scope === 'section') {
    sectionId = data.section_id ?? actor.section_id;
    if (!sectionId) {
      return c.json({ error: 'section_id is required for section-scoped calendar events' }, 400);
    }
    if (actor.role === 'student') {
      return c.json({ error: 'Forbidden: students can only create personal calendar events' }, 403);
    }
    if (actor.role === 'cr') {
      const ok = await isCrOfSection(db, actor, sectionId);
      if (!ok) return c.json({ error: 'Forbidden: CR may only post to own section' }, 403);
    } else if (actor.role === 'teacher') {
      const ok = await isTeacherAssignedToSection(db, actor.id, sectionId);
      if (!ok) return c.json({ error: 'Forbidden: teacher not assigned to section' }, 403);
    }
  }

  const newRow: CalendarEventRow = {
    id: createId('cal'),
    scope: data.scope,
    section_id: sectionId,
    owner_user_id: ownerUserId,
    title: data.title,
    event_type: data.event_type,
    start_datetime: data.start_datetime,
    end_datetime: data.end_datetime,
    cultural_theme_tag: data.cultural_theme_tag ?? null,
    excludes_attendance: data.excludes_attendance || data.event_type === 'holiday',
    is_deleted: false,
    created_at: new Date().toISOString(),
  };

  const audit = await db.transaction(async (tx) => {
    await tx.insert(calendarEvents).values(newRow);

    // If this is an attendance-excluding holiday, auto-exclude overlapping attendance sessions atomically
    if (newRow.event_type === 'holiday' && newRow.excludes_attendance) {
      await reconcileHolidaySessionsTx(tx, newRow, 'apply');
    }

    return recordMutation(tx, {
      actor_id: actor.id,
      actor_role: actor.role as UserRole,
      entity_type: 'calendar_event',
      entity_id: newRow.id,
      operation: 'append',
      before_json: null,
      after_json: newRow,
    });
  });

  if (newRow.event_type === 'holiday' && newRow.excludes_attendance && newRow.scope !== 'personal') {
    const targetSections = newRow.section_id
      ? [{ id: newRow.section_id }]
      : await db.select({ id: sections.id }).from(sections).where(eq(sections.is_deleted, false));

    for (const sec of targetSections) {
      bus.publishSectionEvent(sec.id, 'calendar.holiday_published', {
        event: serializeCalendarEvent(newRow),
        alarm_action: 'holiday_paused',
      });
    }
  }

  return c.json({ event: serializeCalendarEvent(newRow), action_id: audit.id }, 201);
});

calendarRoutes.patch('/calendar/events/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = UpdateCalendarEventRequestSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid calendar update', details: parsed.error.flatten() }, 400);
  }

  const db = c.get('db');
  const actor = c.get('user')!;
  const rows = await db
    .select()
    .from(calendarEvents)
    .where(and(eq(calendarEvents.id, id), eq(calendarEvents.is_deleted, false)))
    .limit(1);
  const before = rows[0];
  if (!before) return c.json({ error: 'Calendar event not found' }, 404);

  if (before.scope === 'personal' && before.owner_user_id !== actor.id) {
    return c.json({ error: 'Forbidden: cannot edit another user personal calendar event' }, 403);
  }
  if (before.scope === 'campus_global' && actor.role !== 'admin') {
    return c.json({ error: 'Forbidden: only Admin may edit campus_global events' }, 403);
  }
  if (before.scope === 'section') {
    if (actor.role === 'student') {
      return c.json({ error: 'Forbidden: students cannot edit section calendar events' }, 403);
    }
    if (actor.role === 'cr') {
      const ok = before.section_id ? await isCrOfSection(db, actor, before.section_id) : false;
      if (!ok) return c.json({ error: 'Forbidden: CR may only edit own section events' }, 403);
    } else if (actor.role === 'teacher') {
      const ok = before.section_id
        ? await isTeacherAssignedToSection(db, actor.id, before.section_id)
        : false;
      if (!ok) return c.json({ error: 'Forbidden: teacher not assigned to section' }, 403);
    }
  }

  const data = parsed.data;
  const updated: CalendarEventRow = {
    ...before,
    title: data.title ?? before.title,
    event_type: data.event_type ?? before.event_type,
    start_datetime: data.start_datetime ?? before.start_datetime,
    end_datetime: data.end_datetime ?? before.end_datetime,
    cultural_theme_tag:
      data.cultural_theme_tag !== undefined ? data.cultural_theme_tag : before.cultural_theme_tag,
    excludes_attendance: data.excludes_attendance ?? before.excludes_attendance,
  };

  if (updated.start_datetime > updated.end_datetime) {
    return c.json({ error: 'start_datetime must not be after end_datetime' }, 400);
  }

  const audit = await db.transaction(async (tx) => {
    await tx
      .update(calendarEvents)
      .set({
        title: updated.title,
        event_type: updated.event_type,
        start_datetime: updated.start_datetime,
        end_datetime: updated.end_datetime,
        cultural_theme_tag: updated.cultural_theme_tag,
        excludes_attendance: updated.excludes_attendance,
      })
      .where(eq(calendarEvents.id, id));

    if (before.event_type === 'holiday' && before.excludes_attendance) {
      await reconcileHolidaySessionsTx(tx, before, 'revert');
    }
    if (updated.event_type === 'holiday' && updated.excludes_attendance) {
      await reconcileHolidaySessionsTx(tx, updated, 'apply');
    }

    return recordMutation(tx, {
      actor_id: actor.id,
      actor_role: actor.role as UserRole,
      entity_type: 'calendar_event',
      entity_id: id,
      operation: 'update',
      before_json: before,
      after_json: updated,
    });
  });

  return c.json({ event: serializeCalendarEvent(updated), action_id: audit.id });
});

calendarRoutes.delete('/calendar/events/:id', requireAuth, async (c) => {
  const id = c.req.param('id');
  const db = c.get('db');
  const actor = c.get('user')!;

  const rows = await db
    .select()
    .from(calendarEvents)
    .where(and(eq(calendarEvents.id, id), eq(calendarEvents.is_deleted, false)))
    .limit(1);
  const before = rows[0];
  if (!before) return c.json({ error: 'Calendar event not found' }, 404);

  if (before.scope === 'personal' && before.owner_user_id !== actor.id) {
    return c.json({ error: 'Forbidden: cannot delete another user personal calendar event' }, 403);
  }
  if (before.scope === 'campus_global' && actor.role !== 'admin') {
    return c.json({ error: 'Forbidden: only Admin may delete campus_global events' }, 403);
  }
  if (before.scope === 'section') {
    if (actor.role === 'student') {
      return c.json({ error: 'Forbidden: students cannot delete section calendar events' }, 403);
    }
    if (actor.role === 'cr') {
      const ok = before.section_id ? await isCrOfSection(db, actor, before.section_id) : false;
      if (!ok) return c.json({ error: 'Forbidden: CR may only delete own section events' }, 403);
    } else if (actor.role === 'teacher') {
      const ok = before.section_id
        ? await isTeacherAssignedToSection(db, actor.id, before.section_id)
        : false;
      if (!ok) return c.json({ error: 'Forbidden: teacher not assigned to section' }, 403);
    }
  }

  const after = { ...before, is_deleted: true };
  const audit = await db.transaction(async (tx) => {
    await tx.update(calendarEvents).set({ is_deleted: true }).where(eq(calendarEvents.id, id));

    if (before.event_type === 'holiday' && before.excludes_attendance) {
      await reconcileHolidaySessionsTx(tx, before, 'revert');
    }

    return recordMutation(tx, {
      actor_id: actor.id,
      actor_role: actor.role as UserRole,
      entity_type: 'calendar_event',
      entity_id: id,
      operation: 'delete',
      before_json: before,
      after_json: after,
    });
  });

  return c.json({ deleted: true, event_id: id, action_id: audit.id });
});

/**
 * Shovel-Style Free-Time Cushion & Smart Alarm Schedule for a date (`GET /api/routine/cushion?date=YYYY-MM-DD`).
 */
calendarRoutes.get('/routine/cushion', requireAuth, async (c) => {
  const db = c.get('db');
  const caller = c.get('user')!;
  const effectiveNowIso = c.get('effectiveNowIso');
  const date = c.req.query('date') ?? extractDatePart(effectiveNowIso);

  if (!DATE_REGEX.test(date)) {
    return c.json({ error: 'Invalid date parameter; expected YYYY-MM-DD' }, 400);
  }

  const sectionId = c.req.query('section_id') ?? caller.section_id;
  if (!sectionId) {
    return c.json({ error: 'section_id query parameter is required for users without a home section' }, 400);
  }

  const [slotRows, subRows, ovRows, calRows] = await Promise.all([
    db
      .select()
      .from(timetableSlots)
      .where(and(eq(timetableSlots.section_id, sectionId), eq(timetableSlots.is_deleted, false))),
    db
      .select()
      .from(subjects)
      .where(and(eq(subjects.section_id, sectionId), eq(subjects.is_deleted, false))),
    db
      .select()
      .from(slotOverrides)
      .where(and(eq(slotOverrides.section_id, sectionId), eq(slotOverrides.target_date, date))),
    db
      .select()
      .from(calendarEvents)
      .where(eq(calendarEvents.is_deleted, false)),
  ]);

  const subjectById = new Map(subRows.map((s) => [s.id, s]));
  const holidays = calRows
    .filter((ev) => ev.event_type === 'holiday' && ev.scope !== 'personal')
    .map((h) => ({
      id: h.id,
      title: h.title,
      scope: h.scope as 'campus_global' | 'section' | 'personal',
      section_id: h.section_id,
      event_type: h.event_type,
      start_datetime: h.start_datetime,
      end_datetime: h.end_datetime,
      excludes_attendance: h.excludes_attendance,
    }));

  const { effectiveSlots, activeHolidays } = computeEffectiveDaySlots({
    sectionId,
    date,
    baseSlots: slotRows.map((sl) => {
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
    }),
    overrides: ovRows.map((o) => {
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
    }),
    holidays,
    labBatch: caller.lab_batch,
  });

  // Personal routine blocks strictly scoped to caller.id (clamped cleanly for multi-day blocks)
  const personalBlocks = calRows
    .filter(
      (ev) =>
        ev.scope === 'personal' &&
        ev.owner_user_id === caller.id &&
        isDateWithinRange(date, ev.start_datetime, ev.end_datetime),
    )
    .map((ev) => {
      const startDate = extractDatePart(ev.start_datetime);
      const endDate = extractDatePart(ev.end_datetime);
      return {
        start_time: startDate < date ? '00:00' : extractWallClockTime(ev.start_datetime),
        end_time: endDate > date ? '23:59' : extractWallClockTime(ev.end_datetime),
        label: ev.title,
      };
    });

  const cushion = computeFreeTimeCushions({
    date,
    effectiveSlots,
    personalBlocks,
    holidayTitles: activeHolidays.map((h) => h.title),
  });

  const prefs = parseUserPreferences(caller.preferences_json);
  const todayDate = extractDatePart(effectiveNowIso);
  const currentTimeForDate =
    date > todayDate ? '00:00' : date < todayDate ? '23:59' : extractWallClockTime(effectiveNowIso);
  const alarms = effectiveSlots.map((slot) =>
    evaluateSlotAlarm({
      slot_id: slot.slot_id ?? slot.override_id ?? 'extra',
      start_time: slot.start_time,
      room: slot.room,
      lead_minutes: prefs.alarm_lead_minutes,
      current_time: currentTimeForDate,
      is_holiday: activeHolidays.length > 0,
      active_override: slot.override_type
        ? {
            override_type: slot.override_type,
            new_start_time: slot.start_time,
            new_room: slot.room,
            verification_state: slot.verification_state ?? 'teacher_verified',
          }
        : null,
    }),
  );

  return c.json({
    ...cushion,
    effective_slots: effectiveSlots,
    alarms,
  });
});
