import { and, eq } from 'drizzle-orm';
import type { AppDatabase } from '../db/client.js';
import { sections, subjects, timetableSlots, type SectionRow, type UserRow } from '../db/schema.js';
import { parseJsonArray } from './serializers.js';

export async function getTeacherAssignedSectionIds(
  db: AppDatabase,
  teacherId: string,
): Promise<Set<string>> {
  const [subRows, slotRows] = await Promise.all([
    db
      .select({ section_id: subjects.section_id })
      .from(subjects)
      .where(and(eq(subjects.teacher_id, teacherId), eq(subjects.is_deleted, false))),
    db
      .select({ section_id: timetableSlots.section_id })
      .from(timetableSlots)
      .where(and(eq(timetableSlots.teacher_id, teacherId), eq(timetableSlots.is_deleted, false))),
  ]);

  const set = new Set<string>();
  for (const r of subRows) set.add(r.section_id);
  for (const r of slotRows) set.add(r.section_id);
  return set;
}

export async function isTeacherAssignedToSection(
  db: AppDatabase,
  teacherId: string,
  sectionId: string,
): Promise<boolean> {
  const assigned = await getTeacherAssignedSectionIds(db, teacherId);
  return assigned.has(sectionId);
}

export async function isCrOfSection(
  db: AppDatabase,
  user: UserRow,
  sectionId: string,
): Promise<boolean> {
  if (user.role !== 'cr') return false;
  if (user.section_id === sectionId) return true;
  const sec = await db
    .select()
    .from(sections)
    .where(and(eq(sections.id, sectionId), eq(sections.is_deleted, false)))
    .limit(1);
  const row = sec[0];
  if (!row) return false;
  return row.primary_cr_user_id === user.id || row.backup_cr_user_id === user.id;
}

/**
 * Dynamically validates lab_batch against the section's configurable `batches` array (plus `'ALL'`).
 */
export function isValidSectionBatch(section: SectionRow, labBatch: string): boolean {
  if (labBatch === 'ALL') return true;
  const allowed = parseJsonArray<string>(section.batches_json, ['B1', 'B2']);
  return allowed.includes(labBatch);
}
