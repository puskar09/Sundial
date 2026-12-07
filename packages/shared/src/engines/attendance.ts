import type { AttendanceSessionStatus } from '../schemas/domain.js';

export type AttendanceRiskBand = 'Safe' | 'Borderline' | 'Danger';

export interface AttendanceMetrics {
  attended_units: number;
  total_units: number;
  threshold: number;
  threshold_bps: number;
  percentage: number;
  percentage_bps: number;
  meets_threshold: boolean;
  safe_bunks: number;
  recovery_streak: number;
  risk_band: AttendanceRiskBand;
}

export interface SubjectAttendanceSessionInput {
  session_id: string;
  subject_id: string;
  lab_batch: string;
  unit_weight: number;
  status: AttendanceSessionStatus;
  present: boolean;
}

export interface SubjectAttendanceSummary extends AttendanceMetrics {
  subject_id: string;
  conducted_sessions: number;
  excluded_cancelled_sessions: number;
  excluded_cancelled_units: number;
  excluded_holiday_sessions: number;
  excluded_holiday_units: number;
}

/**
 * Converts a required attendance ratio p in (0, 1) to integer basis points (1..9999).
 * Strictly guards against p <= 0 or p >= 1 (which would cause division-by-zero in recovery streak).
 */
export function thresholdToBps(threshold: number): number {
  if (!Number.isFinite(threshold)) {
    throw new RangeError(`Invalid attendance threshold: ${threshold}`);
  }
  const pBps = Math.round(threshold * 10000);
  if (pBps < 1 || pBps > 9999) {
    throw new RangeError(
      `Attendance threshold must map to 1..9999 basis points (strictly between 0 and 1), received ${threshold} (${pBps} bps)`,
    );
  }
  return pBps;
}

/**
 * Computes official attendance %, safe bunks (b_max), recovery streak (r_min), and risk band
 * using exact integer basis-point arithmetic to eliminate IEEE-754 floating-point off-by-one bugs.
 */
export function computeAttendanceMetrics(params: {
  attendedUnits: number;
  totalUnits: number;
  threshold?: number;
}): AttendanceMetrics {
  const { attendedUnits, totalUnits, threshold = 0.75 } = params;

  if (!Number.isInteger(attendedUnits) || attendedUnits < 0) {
    throw new RangeError(`attendedUnits must be a non-negative integer, got ${attendedUnits}`);
  }
  if (!Number.isInteger(totalUnits) || totalUnits < 0) {
    throw new RangeError(`totalUnits must be a non-negative integer, got ${totalUnits}`);
  }
  if (attendedUnits > totalUnits) {
    throw new RangeError(
      `attendedUnits (${attendedUnits}) cannot exceed totalUnits (${totalUnits})`,
    );
  }

  const pBps = thresholdToBps(threshold);
  const normalizedThreshold = pBps / 10000;

  if (totalUnits === 0) {
    return {
      attended_units: 0,
      total_units: 0,
      threshold: normalizedThreshold,
      threshold_bps: pBps,
      percentage: 100,
      percentage_bps: 10000,
      meets_threshold: true,
      safe_bunks: 0,
      recovery_streak: 0,
      risk_band: 'Safe',
    };
  }

  const scaledAttended = 10000 * attendedUnits;
  const requiredScaled = pBps * totalUnits;
  const meetsThreshold = scaledAttended >= requiredScaled;

  const percentageBps = Math.round(scaledAttended / totalUnits);
  const percentage = percentageBps / 100;

  let safeBunks = 0;
  let recoveryStreak = 0;

  if (meetsThreshold) {
    // Max b >= 0 such that 10000*A >= pBps*(T + b)  <=>  b <= (10000*A - pBps*T) / pBps
    safeBunks = Math.floor((scaledAttended - requiredScaled) / pBps);
  } else {
    // Min r >= 1 such that 10000*(A + r) >= pBps*(T + r)  <=>  r >= (pBps*T - 10000*A) / (10000 - pBps)
    const numerator = requiredScaled - scaledAttended;
    const denominator = 10000 - pBps;
    recoveryStreak = Math.floor((numerator + denominator - 1) / denominator);
  }

  let riskBand: AttendanceRiskBand;
  if (!meetsThreshold) {
    riskBand = 'Danger';
  } else if (scaledAttended < (pBps + 300) * totalUnits) {
    // Strictly within [p, p + 3%) => Borderline (< +3% buffer)
    riskBand = 'Borderline';
  } else {
    riskBand = 'Safe';
  }

  return {
    attended_units: attendedUnits,
    total_units: totalUnits,
    threshold: normalizedThreshold,
    threshold_bps: pBps,
    percentage,
    percentage_bps: percentageBps,
    meets_threshold: meetsThreshold,
    safe_bunks: safeBunks,
    recovery_streak: recoveryStreak,
    risk_band: riskBand,
  };
}

/**
 * Pure What-If simulator: projects updated attendance metrics given upcoming attended/missed units.
 * Never mutates official records.
 */
export function projectAttendanceWhatIf(params: {
  attendedUnits: number;
  totalUnits: number;
  threshold?: number;
  attendUnits?: number;
  missUnits?: number;
}): AttendanceMetrics {
  const {
    attendedUnits,
    totalUnits,
    threshold = 0.75,
    attendUnits = 0,
    missUnits = 0,
  } = params;

  if (!Number.isInteger(attendUnits) || attendUnits < 0) {
    throw new RangeError(`attendUnits must be a non-negative integer, got ${attendUnits}`);
  }
  if (!Number.isInteger(missUnits) || missUnits < 0) {
    throw new RangeError(`missUnits must be a non-negative integer, got ${missUnits}`);
  }

  return computeAttendanceMetrics({
    attendedUnits: attendedUnits + attendUnits,
    totalUnits: totalUnits + attendUnits + missUnits,
    threshold,
  });
}

/**
 * Aggregates official attendance for one subject for a specific student's lab_batch.
 * - Strictly filters sessions where lab_batch IN ('ALL', studentLabBatch).
 * - Strictly excludes sessions with status 'auto_excluded_cancelled' or 'auto_excluded_holiday'.
 */
export function calculateSubjectAttendance(params: {
  subjectId: string;
  studentLabBatch: string;
  threshold?: number;
  sessions: SubjectAttendanceSessionInput[];
}): SubjectAttendanceSummary {
  const { subjectId, studentLabBatch, threshold = 0.75, sessions } = params;

  let attendedUnits = 0;
  let totalUnits = 0;
  let conductedSessions = 0;
  let excludedCancelledSessions = 0;
  let excludedCancelledUnits = 0;
  let excludedHolidaySessions = 0;
  let excludedHolidayUnits = 0;

  for (const session of sessions) {
    if (session.subject_id !== subjectId) {
      continue;
    }
    if (session.lab_batch !== 'ALL' && session.lab_batch !== studentLabBatch) {
      continue;
    }

    const weight = session.unit_weight;
    if (session.status === 'auto_excluded_cancelled') {
      excludedCancelledSessions += 1;
      excludedCancelledUnits += weight;
      continue;
    }
    if (session.status === 'auto_excluded_holiday') {
      excludedHolidaySessions += 1;
      excludedHolidayUnits += weight;
      continue;
    }

    conductedSessions += 1;
    totalUnits += weight;
    if (session.present) {
      attendedUnits += weight;
    }
  }

  const metrics = computeAttendanceMetrics({
    attendedUnits,
    totalUnits,
    threshold,
  });

  return {
    ...metrics,
    subject_id: subjectId,
    conducted_sessions: conductedSessions,
    excluded_cancelled_sessions: excludedCancelledSessions,
    excluded_cancelled_units: excludedCancelledUnits,
    excluded_holiday_sessions: excludedHolidaySessions,
    excluded_holiday_units: excludedHolidayUnits,
  };
}
