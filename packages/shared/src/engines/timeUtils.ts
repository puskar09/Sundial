export const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parses "HH:MM" (24-hour) to total minutes since 00:00 (0..1439).
 */
export function parseTimeToMinutes(hhmm: string): number {
  const match = TIME_REGEX.exec(hhmm);
  if (!match) {
    throw new RangeError(`Invalid HH:MM time string: "${hhmm}"`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours * 60 + minutes;
}

/**
 * Formats minutes since 00:00 (clamped to 0..1439) to "HH:MM".
 */
export function formatMinutesToTime(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * Half-open interval overlap: [startA, endA) overlaps [startB, endB).
 * Touching endpoints (e.g., 10:00 end and 10:00 start) do NOT overlap.
 */
export function intervalsOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number,
): boolean {
  return startA < endB && startB < endA;
}

/**
 * Computes day_of_week (0=Sunday .. 6=Saturday) deterministically from "YYYY-MM-DD".
 */
export function getDayOfWeekFromDate(dateStr: string): number {
  if (!DATE_REGEX.test(dateStr)) {
    throw new RangeError(`Invalid YYYY-MM-DD date string: "${dateStr}"`);
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return dt.getUTCDay();
}

/**
 * Extracts YYYY-MM-DD from an ISO timestamp or YYYY-MM-DD string.
 */
export function extractDatePart(isoOrDate: string): string {
  if (DATE_REGEX.test(isoOrDate)) {
    return isoOrDate;
  }
  const tIdx = isoOrDate.indexOf('T');
  if (tIdx === 10) {
    return isoOrDate.slice(0, 10);
  }
  const dt = new Date(isoOrDate);
  if (Number.isNaN(dt.getTime())) {
    throw new RangeError(`Invalid datetime string: "${isoOrDate}"`);
  }
  return dt.toISOString().slice(0, 10);
}

/**
 * Extracts HH:MM from an ISO timestamp string (uses the time component present in ISO string,
 * preserving local/campus wall-clock time if offset/local ISO is passed, otherwise UTC HH:MM).
 */
export function extractWallClockTime(iso: string): string {
  const match = /T(\d{2}:\d{2})/.exec(iso);
  if (match && match[1]) {
    return match[1];
  }
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) {
    throw new RangeError(`Invalid ISO datetime string: "${iso}"`);
  }
  return dt.toISOString().slice(11, 16);
}

/**
 * Checks whether targetDate (YYYY-MM-DD) falls within [startDatetime, endDatetime] inclusive by date.
 */
export function isDateWithinRange(
  targetDate: string,
  startDatetime: string,
  endDatetime: string,
): boolean {
  const startDate = extractDatePart(startDatetime);
  const endDate = extractDatePart(endDatetime);
  return targetDate >= startDate && targetDate <= endDate;
}
