import {
  getHolidaysForSectionOnDate,
  isDateWithinRange,
  type AuditEntityType,
  type AuditOperation,
  type UserRole,
} from '@smart-timetable/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { AppDatabase } from '../db/client.js';
import {
  attendanceRecords,
  attendanceSessions,
  calendarEvents,
  facultySwapRequests,
  mutationAuditLog,
  sections,
  sectionSpaceItems,
  slotOverrides,
  subjects,
  timetableSlots,
  users,
  type AttendanceRecordRow,
  type CalendarEventRow,
  type MutationAuditLogRow,
  type SlotOverrideRow,
  type UserRow,
} from '../db/schema.js';
import { createId } from './crypto.js';
import { isTeacherAssignedToSection } from './rbac.js';
import type { RealtimeBus } from './realtimeBus.js';

export type DbOrTx = Pick<AppDatabase, 'select' | 'insert' | 'update' | 'delete'>;

export interface RecordMutationInput {
  actor_id: string;
  actor_role: UserRole;
  entity_type: AuditEntityType;
  entity_id: string;
  operation: AuditOperation;
  before_json: unknown | null;
  after_json: unknown | null;
}

export async function recordMutation(
  db: DbOrTx,
  input: RecordMutationInput,
): Promise<MutationAuditLogRow> {
  const row: MutationAuditLogRow = {
    id: createId('act'),
    actor_id: input.actor_id,
    actor_role: input.actor_role,
    entity_type: input.entity_type,
    entity_id: input.entity_id,
    operation: input.operation,
    before_json: input.before_json === null ? null : JSON.stringify(input.before_json),
    after_json: input.after_json === null ? null : JSON.stringify(input.after_json),
    undone_at: null,
    created_at: new Date().toISOString(),
  };

  await db.insert(mutationAuditLog).values(row);
  return row;
}

export class UndoError extends Error {
  public readonly status: 403 | 404 | 409 | 400;
  constructor(status: 403 | 404 | 409 | 400, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Applies official `auto_excluded_cancelled` exclusion for a verified cancellation override.
 * Per Decision #4: invoked ONLY for Teacher/Admin verified cancellations, NEVER on CR `pending_teacher_ack`.
 */
export async function applyCancellationExclusionTx(
  tx: DbOrTx,
  override: Pick<SlotOverrideRow, 'id' | 'slot_id' | 'target_date' | 'override_type'>,
  verifierUserId: string,
): Promise<void> {
  if (override.override_type !== 'cancelled' || !override.slot_id) {
    return;
  }

  const slotRows = await tx
    .select()
    .from(timetableSlots)
    .where(eq(timetableSlots.id, override.slot_id))
    .limit(1);
  const slot = slotRows[0];
  if (!slot) return;

  const subRows = await tx
    .select()
    .from(subjects)
    .where(eq(subjects.id, slot.subject_id))
    .limit(1);
  const unitWeight = subRows[0]?.unit_weight ?? 1;

  // 1. Check if an active attendance session already exists for (slot_id, target_date)
  const activeExisting = await tx
    .select()
    .from(attendanceSessions)
    .where(
      and(
        eq(attendanceSessions.slot_id, slot.id),
        eq(attendanceSessions.session_date, override.target_date),
        eq(attendanceSessions.is_deleted, false),
      ),
    )
    .limit(1);

  if (activeExisting[0]) {
    await tx
      .update(attendanceSessions)
      .set({
        status: 'auto_excluded_cancelled',
        override_id: override.id,
      })
      .where(eq(attendanceSessions.id, activeExisting[0].id));
    return;
  }

  // 2. Check if a previously soft-deleted placeholder for this override can be restored
  const deletedPlaceholder = await tx
    .select()
    .from(attendanceSessions)
    .where(
      and(
        eq(attendanceSessions.override_id, override.id),
        eq(attendanceSessions.is_deleted, true),
      ),
    )
    .limit(1);

  if (deletedPlaceholder[0]) {
    await tx
      .update(attendanceSessions)
      .set({
        is_deleted: false,
        status: 'auto_excluded_cancelled',
      })
      .where(eq(attendanceSessions.id, deletedPlaceholder[0].id));
    return;
  }

  // 3. Otherwise insert a new auto_excluded_cancelled session
  await tx.insert(attendanceSessions).values({
    id: createId('att_sess'),
    slot_id: slot.id,
    override_id: override.id,
    subject_id: slot.subject_id,
    section_id: slot.section_id,
    lab_batch: slot.lab_batch,
    session_date: override.target_date,
    unit_weight: unitWeight,
    marked_by_teacher_id: verifierUserId,
    status: 'auto_excluded_cancelled',
    is_deleted: false,
    created_at: new Date().toISOString(),
  });
}

/**
 * Reverses official cancellation exclusion for an override:
 * - Pre-existing teacher roll-call sessions (which have attendance_records) are RESTORED to `conducted`
 *   (or `auto_excluded_holiday` if covered by an active holiday) rather than being soft-deleted!
 * - Auto-generated empty placeholder sessions (0 records) are soft-deleted.
 */
export async function revertCancellationExclusionTx(
  tx: DbOrTx,
  overrideId: string,
): Promise<void> {
  const linkedSessions = await tx
    .select()
    .from(attendanceSessions)
    .where(
      and(
        eq(attendanceSessions.override_id, overrideId),
        eq(attendanceSessions.status, 'auto_excluded_cancelled'),
        eq(attendanceSessions.is_deleted, false),
      ),
    );

  if (linkedSessions.length === 0) return;

  const activeHolidays = await tx
    .select()
    .from(calendarEvents)
    .where(and(eq(calendarEvents.event_type, 'holiday'), eq(calendarEvents.is_deleted, false)));
  const holidayInputs = activeHolidays.map((h) => ({
    id: h.id,
    title: h.title,
    scope: h.scope as 'campus_global' | 'section' | 'personal',
    section_id: h.section_id,
    event_type: h.event_type,
    start_datetime: h.start_datetime,
    end_datetime: h.end_datetime,
    excludes_attendance: h.excludes_attendance,
  }));

  for (const sess of linkedSessions) {
    const existingRecords = await tx
      .select({ id: attendanceRecords.id })
      .from(attendanceRecords)
      .where(eq(attendanceRecords.session_id, sess.id))
      .limit(1);

    if (existingRecords.length > 0) {
      const coveredByHoliday = getHolidaysForSectionOnDate(
        holidayInputs,
        sess.section_id,
        sess.session_date,
      ).some((h) => h.excludes_attendance);
      await tx
        .update(attendanceSessions)
        .set({
          status: coveredByHoliday ? 'auto_excluded_holiday' : 'conducted',
          override_id: null,
        })
        .where(eq(attendanceSessions.id, sess.id));
    } else {
      await tx
        .update(attendanceSessions)
        .set({ is_deleted: true })
        .where(eq(attendanceSessions.id, sess.id));
    }
  }
}

/**
 * Reconciles `attendance_sessions.status` when a holiday is published/restored (`apply`)
 * or deleted/undone (`revert`).
 */
export async function reconcileHolidaySessionsTx(
  tx: DbOrTx,
  holiday: Pick<
    CalendarEventRow,
    'id' | 'scope' | 'section_id' | 'event_type' | 'start_datetime' | 'end_datetime' | 'excludes_attendance'
  >,
  mode: 'apply' | 'revert',
): Promise<void> {
  if (holiday.event_type !== 'holiday' || !holiday.excludes_attendance || holiday.scope === 'personal') {
    return;
  }

  if (mode === 'apply') {
    const candidateSessions = holiday.section_id
      ? await tx
          .select()
          .from(attendanceSessions)
          .where(
            and(
              eq(attendanceSessions.section_id, holiday.section_id),
              eq(attendanceSessions.status, 'conducted'),
              eq(attendanceSessions.is_deleted, false),
            ),
          )
      : await tx
          .select()
          .from(attendanceSessions)
          .where(
            and(
              eq(attendanceSessions.status, 'conducted'),
              eq(attendanceSessions.is_deleted, false),
            ),
          );

    for (const sess of candidateSessions) {
      if (isDateWithinRange(sess.session_date, holiday.start_datetime, holiday.end_datetime)) {
        await tx
          .update(attendanceSessions)
          .set({ status: 'auto_excluded_holiday' })
          .where(eq(attendanceSessions.id, sess.id));
      }
    }
    return;
  }

  // mode === 'revert': revert auto_excluded_holiday sessions covered by this holiday if no OTHER active holiday covers them
  const candidateSessions = holiday.section_id
    ? await tx
        .select()
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.section_id, holiday.section_id),
            eq(attendanceSessions.status, 'auto_excluded_holiday'),
            eq(attendanceSessions.is_deleted, false),
          ),
        )
    : await tx
        .select()
        .from(attendanceSessions)
        .where(
          and(
            eq(attendanceSessions.status, 'auto_excluded_holiday'),
            eq(attendanceSessions.is_deleted, false),
          ),
        );

  const remainingHolidays = (
    await tx
      .select()
      .from(calendarEvents)
      .where(and(eq(calendarEvents.event_type, 'holiday'), eq(calendarEvents.is_deleted, false)))
  ).map((h) => ({
    id: h.id,
    title: h.title,
    scope: h.scope as 'campus_global' | 'section' | 'personal',
    section_id: h.section_id,
    event_type: h.event_type,
    start_datetime: h.start_datetime,
    end_datetime: h.end_datetime,
    excludes_attendance: h.excludes_attendance,
  }));

  for (const sess of candidateSessions) {
    if (!isDateWithinRange(sess.session_date, holiday.start_datetime, holiday.end_datetime)) {
      continue;
    }
    const stillCovered = getHolidaysForSectionOnDate(
      remainingHolidays,
      sess.section_id,
      sess.session_date,
    ).some((h) => h.excludes_attendance);
    if (!stillCovered) {
      await tx
        .update(attendanceSessions)
        .set({ status: 'conducted' })
        .where(eq(attendanceSessions.id, sess.id));
    }
  }
}

function extractSectionIdFromSnapshot(
  entityType: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): string | null {
  if (entityType === 'section') {
    return (before?.id as string) ?? (after?.id as string) ?? null;
  }
  const sec = (before?.section_id as string) ?? (after?.section_id as string) ?? null;
  return sec ?? null;
}

async function canActorUndo(
  db: AppDatabase,
  actor: UserRow,
  entry: MutationAuditLogRow,
  affectedSectionId: string | null,
): Promise<boolean> {
  if (actor.role === 'admin') {
    return true;
  }

  if (entry.actor_id === actor.id) {
    return true;
  }

  // Teacher may also undo CR actions on their assigned sections
  if (
    actor.role === 'teacher' &&
    entry.actor_role === 'cr' &&
    affectedSectionId &&
    (await isTeacherAssignedToSection(db, actor.id, affectedSectionId))
  ) {
    return true;
  }

  return false;
}

function isVerifiedState(state: unknown): boolean {
  return state === 'teacher_verified' || state === 'admin_verified';
}

export async function undoMutation(params: {
  db: AppDatabase;
  actionId: string;
  actor: UserRow;
  bus: RealtimeBus;
}): Promise<{ audit: MutationAuditLogRow; restored_entity_type: string; restored_entity_id: string }> {
  const { db, actionId, actor, bus } = params;

  const rows = await db
    .select()
    .from(mutationAuditLog)
    .where(eq(mutationAuditLog.id, actionId))
    .limit(1);

  const entry = rows[0];
  if (!entry) {
    throw new UndoError(404, `Audit action "${actionId}" not found`);
  }

  const before = entry.before_json
    ? (JSON.parse(entry.before_json) as Record<string, unknown>)
    : null;
  const after = entry.after_json
    ? (JSON.parse(entry.after_json) as Record<string, unknown>)
    : null;

  const affectedSectionId = extractSectionIdFromSnapshot(entry.entity_type, before, after);
  const authorized = await canActorUndo(db, actor, entry, affectedSectionId);
  if (!authorized) {
    throw new UndoError(403, 'Not authorized to undo this action');
  }

  const undoneAt = new Date().toISOString();
  const extraBroadcastSections = new Set<string>();

  await db.transaction(async (tx) => {
    // Re-check inside serialized transaction so concurrent double-undo ALWAYS fails atomically with 409
    const freshRows = await tx
      .select()
      .from(mutationAuditLog)
      .where(eq(mutationAuditLog.id, entry.id))
      .limit(1);
    const fresh = freshRows[0];
    if (!fresh) {
      throw new UndoError(404, `Audit action "${actionId}" not found`);
    }
    if (fresh.undone_at !== null) {
      throw new UndoError(409, `Audit action "${actionId}" has already been undone`);
    }

    const id = entry.entity_id;

    switch (entry.entity_type as AuditEntityType) {
      case 'section': {
        if (!before) {
          await tx.update(sections).set({ is_deleted: true }).where(eq(sections.id, id));
        } else {
          await tx
            .update(sections)
            .set({
              code: before.code as string,
              department: before.department as string,
              semester_or_grade: before.semester_or_grade as string,
              batches_json: before.batches_json as string,
              primary_cr_user_id: (before.primary_cr_user_id as string | null) ?? null,
              backup_cr_user_id: (before.backup_cr_user_id as string | null) ?? null,
              attendance_threshold: before.attendance_threshold as number,
              is_deleted: Boolean(before.is_deleted),
            })
            .where(eq(sections.id, id));
        }
        break;
      }

      case 'user': {
        if (!before) {
          await tx.update(users).set({ is_deleted: true }).where(eq(users.id, id));
        } else {
          await tx
            .update(users)
            .set({
              name: before.name as string,
              email_or_handle: before.email_or_handle as string,
              role: before.role as string,
              roll_number: (before.roll_number as string | null) ?? null,
              section_id: (before.section_id as string | null) ?? null,
              lab_batch: before.lab_batch as string,
              academic_mode: before.academic_mode as string,
              preferences_json: before.preferences_json as string,
              is_deleted: Boolean(before.is_deleted),
            })
            .where(eq(users.id, id));
        }
        break;
      }

      case 'subject': {
        if (!before) {
          await tx.update(subjects).set({ is_deleted: true }).where(eq(subjects.id, id));
        } else {
          await tx
            .update(subjects)
            .set({
              section_id: before.section_id as string,
              code: before.code as string,
              name: before.name as string,
              session_type: before.session_type as string,
              unit_weight: before.unit_weight as number,
              teacher_id: (before.teacher_id as string | null) ?? null,
              accent_color_token: before.accent_color_token as string,
              is_deleted: Boolean(before.is_deleted),
            })
            .where(eq(subjects.id, id));
        }
        break;
      }

      case 'timetable_slot': {
        if (!before) {
          await tx
            .update(timetableSlots)
            .set({ is_deleted: true })
            .where(eq(timetableSlots.id, id));
        } else {
          await tx
            .update(timetableSlots)
            .set({
              section_id: before.section_id as string,
              subject_id: before.subject_id as string,
              teacher_id: (before.teacher_id as string | null) ?? null,
              day_of_week: before.day_of_week as number,
              start_time: before.start_time as string,
              end_time: before.end_time as string,
              room: before.room as string,
              lab_batch: before.lab_batch as string,
              source: before.source as string,
              is_deleted: Boolean(before.is_deleted),
            })
            .where(eq(timetableSlots.id, id));
        }
        break;
      }

      case 'slot_override': {
        if (!before) {
          await tx
            .update(slotOverrides)
            .set({ verification_state: 'reverted' })
            .where(eq(slotOverrides.id, id));
          await revertCancellationExclusionTx(tx, id);
        } else {
          const prevState = before.verification_state as string;
          const afterState = after?.verification_state as string | undefined;
          await tx
            .update(slotOverrides)
            .set({
              verification_state: prevState,
              verified_by_user_id: (before.verified_by_user_id as string | null) ?? null,
              new_start_time: (before.new_start_time as string | null) ?? null,
              new_end_time: (before.new_end_time as string | null) ?? null,
              new_room: (before.new_room as string | null) ?? null,
              custom_note: (before.custom_note as string | null) ?? null,
            })
            .where(eq(slotOverrides.id, id));

          // Reconcile official cancellation exclusion when undoing Verify or Revert
          if (before.override_type === 'cancelled') {
            if (!isVerifiedState(prevState) && isVerifiedState(afterState)) {
              // Undoing Teacher/Admin Verify (e.g., back to pending_teacher_ack) -> remove official exclusion
              await revertCancellationExclusionTx(tx, id);
            } else if (isVerifiedState(prevState) && !isVerifiedState(afterState)) {
              // Undoing Revert (back to teacher_verified/admin_verified) -> re-apply official exclusion
              await applyCancellationExclusionTx(
                tx,
                {
                  id,
                  slot_id: (before.slot_id as string | null) ?? null,
                  target_date: before.target_date as string,
                  override_type: 'cancelled',
                },
                (before.verified_by_user_id as string | null) ?? actor.id,
              );
            }
          }
        }
        break;
      }

      case 'attendance_session': {
        if (!before) {
          await tx
            .update(attendanceSessions)
            .set({ is_deleted: true })
            .where(eq(attendanceSessions.id, id));
        } else {
          await tx
            .update(attendanceSessions)
            .set({
              status: before.status as string,
              unit_weight: before.unit_weight as number,
              is_deleted: Boolean(before.is_deleted),
            })
            .where(eq(attendanceSessions.id, id));

          const prevRecords = before._records_snapshot as AttendanceRecordRow[] | undefined;
          if (Array.isArray(prevRecords)) {
            await tx.delete(attendanceRecords).where(eq(attendanceRecords.session_id, id));
            if (prevRecords.length > 0) {
              await tx.insert(attendanceRecords).values(
                prevRecords.map((r) => ({
                  id: r.id,
                  session_id: id,
                  student_id: r.student_id,
                  present: Boolean(r.present),
                  updated_at: r.updated_at,
                })),
              );
            }
          }
        }
        break;
      }

      case 'calendar_event': {
        if (!before) {
          await tx
            .update(calendarEvents)
            .set({ is_deleted: true })
            .where(eq(calendarEvents.id, id));
          if (after && after.event_type === 'holiday' && after.excludes_attendance) {
            await reconcileHolidaySessionsTx(
              tx,
              {
                id,
                scope: after.scope as string,
                section_id: (after.section_id as string | null) ?? null,
                event_type: after.event_type as string,
                start_datetime: after.start_datetime as string,
                end_datetime: after.end_datetime as string,
                excludes_attendance: Boolean(after.excludes_attendance),
              },
              'revert',
            );
          }
        } else {
          await tx
            .update(calendarEvents)
            .set({
              title: before.title as string,
              event_type: before.event_type as string,
              start_datetime: before.start_datetime as string,
              end_datetime: before.end_datetime as string,
              cultural_theme_tag: (before.cultural_theme_tag as string | null) ?? null,
              excludes_attendance: Boolean(before.excludes_attendance),
              is_deleted: Boolean(before.is_deleted),
            })
            .where(eq(calendarEvents.id, id));

          const wasDeleted = Boolean(after?.is_deleted);
          const restoredActive = !before.is_deleted;
          if (before.event_type === 'holiday' && before.excludes_attendance && wasDeleted && restoredActive) {
            await reconcileHolidaySessionsTx(
              tx,
              {
                id,
                scope: before.scope as string,
                section_id: (before.section_id as string | null) ?? null,
                event_type: before.event_type as string,
                start_datetime: before.start_datetime as string,
                end_datetime: before.end_datetime as string,
                excludes_attendance: Boolean(before.excludes_attendance),
              },
              'apply',
            );
          } else if (after && after.event_type === 'holiday' && after.excludes_attendance && !before.excludes_attendance) {
            await reconcileHolidaySessionsTx(
              tx,
              {
                id,
                scope: after.scope as string,
                section_id: (after.section_id as string | null) ?? null,
                event_type: after.event_type as string,
                start_datetime: after.start_datetime as string,
                end_datetime: after.end_datetime as string,
                excludes_attendance: Boolean(after.excludes_attendance),
              },
              'revert',
            );
          }
        }
        break;
      }

      case 'section_space_item': {
        if (!before) {
          await tx
            .update(sectionSpaceItems)
            .set({ is_deleted: true })
            .where(eq(sectionSpaceItems.id, id));
        } else {
          await tx
            .update(sectionSpaceItems)
            .set({
              content: before.content as string,
              is_pinned: Boolean(before.is_pinned),
              expires_at: (before.expires_at as string | null) ?? null,
              is_deleted: Boolean(before.is_deleted),
            })
            .where(eq(sectionSpaceItems.id, id));
        }
        break;
      }

      case 'faculty_swap_request': {
        if (!before) {
          await tx
            .update(facultySwapRequests)
            .set({ status: 'cancelled' })
            .where(eq(facultySwapRequests.id, id));
        } else {
          await tx
            .update(facultySwapRequests)
            .set({
              status: before.status as string,
              note: (before.note as string | null) ?? null,
            })
            .where(eq(facultySwapRequests.id, id));

          // If undoing an accepted swap back to pending, revert paired swapped slot_overrides!
          if (before.status === 'pending' && after?.status === 'accepted') {
            const overrideIds = after._created_override_ids as string[] | undefined;
            if (Array.isArray(overrideIds) && overrideIds.length > 0) {
              const linkedOvs = await tx
                .select()
                .from(slotOverrides)
                .where(inArray(slotOverrides.id, overrideIds));
              for (const ov of linkedOvs) {
                extraBroadcastSections.add(ov.section_id);
              }
              await tx
                .update(slotOverrides)
                .set({ verification_state: 'reverted' })
                .where(inArray(slotOverrides.id, overrideIds));
            } else {
              const slotIds = [before.from_slot_id as string, before.to_slot_id as string].filter(
                Boolean,
              );
              if (slotIds.length > 0) {
                const linkedOvs = await tx
                  .select()
                  .from(slotOverrides)
                  .where(
                    and(
                      inArray(slotOverrides.slot_id, slotIds),
                      eq(slotOverrides.target_date, before.target_date as string),
                      eq(slotOverrides.override_type, 'swapped'),
                    ),
                  );
                for (const ov of linkedOvs) {
                  extraBroadcastSections.add(ov.section_id);
                }
                await tx
                  .update(slotOverrides)
                  .set({ verification_state: 'reverted' })
                  .where(
                    and(
                      inArray(slotOverrides.slot_id, slotIds),
                      eq(slotOverrides.target_date, before.target_date as string),
                      eq(slotOverrides.override_type, 'swapped'),
                    ),
                  );
              }
            }
          }
        }
        break;
      }
    }

    await tx
      .update(mutationAuditLog)
      .set({ undone_at: undoneAt })
      .where(eq(mutationAuditLog.id, entry.id));
  });

  // Broadcast compensating live event to affected section(s)
  if (affectedSectionId) {
    extraBroadcastSections.add(affectedSectionId);
  }

  if (extraBroadcastSections.size > 0) {
    for (const secId of extraBroadcastSections) {
      bus.publishSectionEvent(secId, 'audit.undone', {
        action_id: entry.id,
        entity_type: entry.entity_type,
        entity_id: entry.entity_id,
        operation: entry.operation,
        undone_by_user_id: actor.id,
      });
    }
  } else if (entry.entity_type === 'calendar_event') {
    const allSecs = await db
      .select({ id: sections.id })
      .from(sections)
      .where(eq(sections.is_deleted, false));
    for (const s of allSecs) {
      bus.publishSectionEvent(s.id, 'audit.undone', {
        action_id: entry.id,
        entity_type: entry.entity_type,
        entity_id: entry.entity_id,
        operation: entry.operation,
      });
    }
  }

  return {
    audit: { ...entry, undone_at: undoneAt },
    restored_entity_type: entry.entity_type,
    restored_entity_id: entry.entity_id,
  };
}
