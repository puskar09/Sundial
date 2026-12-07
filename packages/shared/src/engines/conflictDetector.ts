import { intervalsOverlap, parseTimeToMinutes } from './timeUtils.js';

export type ConflictType = 'section_batch_clash' | 'teacher_clash' | 'room_clash';

export interface SlotConflictCandidate {
  id?: string;
  section_id: string;
  teacher_id: string | null;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room: string;
  lab_batch: string;
}

export interface ExistingSlotRecord extends SlotConflictCandidate {
  id: string;
  is_deleted?: boolean;
}

export interface SlotConflictItem {
  type: ConflictType;
  conflicting_slot_id: string;
  section_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room: string;
  teacher_id: string | null;
  lab_batch: string;
  message: string;
}

export interface ConflictDetectionResult {
  has_conflicts: boolean;
  conflicts: SlotConflictItem[];
}

function batchesOverlap(batchA: string, batchB: string): boolean {
  if (batchA === 'ALL' || batchB === 'ALL') {
    return true;
  }
  return batchA.toUpperCase() === batchB.toUpperCase();
}

function normalizeRoom(room: string): string {
  return room.trim().toUpperCase();
}

function isTrackableRoom(room: string): boolean {
  const norm = normalizeRoom(room);
  return norm.length > 0 && norm !== 'TBD' && norm !== 'ONLINE';
}

/**
 * Detects section/batch clashes, cross-section faculty clashes, and room clashes
 * against a set of existing timetable slots.
 */
export function detectSlotConflicts(
  candidate: SlotConflictCandidate,
  existingSlots: ExistingSlotRecord[],
  options?: { excludeSlotId?: string; excludeSlotIds?: string[] },
): ConflictDetectionResult {
  const candStart = parseTimeToMinutes(candidate.start_time);
  const candEnd = parseTimeToMinutes(candidate.end_time);

  if (candStart >= candEnd) {
    throw new RangeError(
      `Candidate slot start_time (${candidate.start_time}) must be earlier than end_time (${candidate.end_time})`,
    );
  }

  const excluded = new Set<string>();
  if (candidate.id) excluded.add(candidate.id);
  if (options?.excludeSlotId) excluded.add(options.excludeSlotId);
  if (options?.excludeSlotIds) {
    for (const id of options.excludeSlotIds) excluded.add(id);
  }

  const conflicts: SlotConflictItem[] = [];

  for (const existing of existingSlots) {
    if (existing.is_deleted) continue;
    if (excluded.has(existing.id)) continue;
    if (existing.day_of_week !== candidate.day_of_week) continue;

    const exStart = parseTimeToMinutes(existing.start_time);
    const exEnd = parseTimeToMinutes(existing.end_time);
    if (!intervalsOverlap(candStart, candEnd, exStart, exEnd)) continue;

    // 1. Section + Lab Batch clash
    if (
      existing.section_id === candidate.section_id &&
      batchesOverlap(candidate.lab_batch, existing.lab_batch)
    ) {
      conflicts.push({
        type: 'section_batch_clash',
        conflicting_slot_id: existing.id,
        section_id: existing.section_id,
        day_of_week: existing.day_of_week,
        start_time: existing.start_time,
        end_time: existing.end_time,
        room: existing.room,
        teacher_id: existing.teacher_id,
        lab_batch: existing.lab_batch,
        message: `Section batch clash (${candidate.lab_batch} vs ${existing.lab_batch}) between ${existing.start_time}-${existing.end_time}`,
      });
    }

    // 2. Cross-section Teacher clash
    if (
      candidate.teacher_id &&
      existing.teacher_id &&
      candidate.teacher_id === existing.teacher_id
    ) {
      conflicts.push({
        type: 'teacher_clash',
        conflicting_slot_id: existing.id,
        section_id: existing.section_id,
        day_of_week: existing.day_of_week,
        start_time: existing.start_time,
        end_time: existing.end_time,
        room: existing.room,
        teacher_id: existing.teacher_id,
        lab_batch: existing.lab_batch,
        message: `Teacher ${candidate.teacher_id} already assigned in section ${existing.section_id} (${existing.start_time}-${existing.end_time})`,
      });
    }

    // 3. Room clash
    if (
      isTrackableRoom(candidate.room) &&
      isTrackableRoom(existing.room) &&
      normalizeRoom(candidate.room) === normalizeRoom(existing.room)
    ) {
      conflicts.push({
        type: 'room_clash',
        conflicting_slot_id: existing.id,
        section_id: existing.section_id,
        day_of_week: existing.day_of_week,
        start_time: existing.start_time,
        end_time: existing.end_time,
        room: existing.room,
        teacher_id: existing.teacher_id,
        lab_batch: existing.lab_batch,
        message: `Room ${candidate.room} already occupied by section ${existing.section_id} (${existing.start_time}-${existing.end_time})`,
      });
    }
  }

  return {
    has_conflicts: conflicts.length > 0,
    conflicts,
  };
}
