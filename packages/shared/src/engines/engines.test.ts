import { describe, expect, it } from 'vitest';
import {
  calculateSubjectAttendance,
  computeAttendanceMetrics,
  computeEffectiveDaySlots,
  computeFreeTimeCushions,
  createAlarmContext,
  detectSlotConflicts,
  evaluateSlotAlarm,
  projectAttendanceWhatIf,
  resolveSectionLiveStatus,
  thresholdToBps,
  transitionAlarmState,
} from '../index.js';

describe('Attendance Math Engine (Integer Basis Points)', () => {
  it('handles T = 0 gracefully as 100% Safe with 0 bunks/recovery', () => {
    const res = computeAttendanceMetrics({ attendedUnits: 0, totalUnits: 0, threshold: 0.75 });
    expect(res.percentage).toBe(100);
    expect(res.percentage_bps).toBe(10000);
    expect(res.meets_threshold).toBe(true);
    expect(res.safe_bunks).toBe(0);
    expect(res.recovery_streak).toBe(0);
    expect(res.risk_band).toBe('Safe');
  });

  it('guards against invalid thresholds p <= 0 or p >= 1', () => {
    expect(() => thresholdToBps(0)).toThrow(RangeError);
    expect(() => thresholdToBps(-0.1)).toThrow(RangeError);
    expect(() => thresholdToBps(1)).toThrow(RangeError);
    expect(() => thresholdToBps(1.05)).toThrow(RangeError);
    expect(() => thresholdToBps(Number.NaN)).toThrow(RangeError);
    expect(thresholdToBps(0.75)).toBe(7500);
    expect(thresholdToBps(0.9999)).toBe(9999);
    expect(thresholdToBps(0.0001)).toBe(1);
  });

  it('computes exact b_max and r_min across 0.70, 0.75, 0.80, 0.85 and eliminates float bugs', () => {
    // 0.75: A=9, T=10 -> b_max=2 (9/12=75%)
    const m75 = computeAttendanceMetrics({ attendedUnits: 9, totalUnits: 10, threshold: 0.75 });
    expect(m75.safe_bunks).toBe(2);
    expect(m75.recovery_streak).toBe(0);
    expect(m75.risk_band).toBe('Safe');

    // 0.75 borderline: A=76, T=100 -> 76% (< 78% = 75% + 3%)
    const mBorder = computeAttendanceMetrics({
      attendedUnits: 76,
      totalUnits: 100,
      threshold: 0.75,
    });
    expect(mBorder.risk_band).toBe('Borderline');
    expect(mBorder.safe_bunks).toBe(1);

    // 0.75 danger: A=6, T=10 -> r_min=6 (12/16=75%)
    const mDanger = computeAttendanceMetrics({ attendedUnits: 6, totalUnits: 10, threshold: 0.75 });
    expect(mDanger.meets_threshold).toBe(false);
    expect(mDanger.risk_band).toBe('Danger');
    expect(mDanger.safe_bunks).toBe(0);
    expect(mDanger.recovery_streak).toBe(6);

    // 0.70: A=21, T=25 -> b_max=5 (21/30=70%)
    const m70 = computeAttendanceMetrics({ attendedUnits: 21, totalUnits: 25, threshold: 0.7 });
    expect(m70.safe_bunks).toBe(5);
    // 0.70 danger: A=6, T=10 -> r_min=4 (10/14=71.43%)
    const m70Danger = computeAttendanceMetrics({
      attendedUnits: 6,
      totalUnits: 10,
      threshold: 0.7,
    });
    expect(m70Danger.recovery_streak).toBe(4);

    // 0.80: A=7, T=10 -> r_min=5 (12/15=80%)
    const m80 = computeAttendanceMetrics({ attendedUnits: 7, totalUnits: 10, threshold: 0.8 });
    expect(m80.recovery_streak).toBe(5);

    // 0.85: A=34, T=35 -> b_max=5 (34/40=85%); A=14, T=20 -> r_min=20 (34/40=85%)
    const m85Safe = computeAttendanceMetrics({ attendedUnits: 34, totalUnits: 35, threshold: 0.85 });
    expect(m85Safe.safe_bunks).toBe(5);
    const m85Danger = computeAttendanceMetrics({
      attendedUnits: 14,
      totalUnits: 20,
      threshold: 0.85,
    });
    expect(m85Danger.recovery_streak).toBe(20);

    // Classic IEEE-754 float pitfall: 29 / 0.58 === 49.99999999999999 in JS,
    // which wrongly floors to 20 with float math; integer bps gives exact 21 (29/50 = 0.58).
    const floatTrap = computeAttendanceMetrics({
      attendedUnits: 29,
      totalUnits: 29,
      threshold: 0.58,
    });
    expect(floatTrap.safe_bunks).toBe(21);
  });

  it('supports What-If projections without mutating inputs', () => {
    const projMiss = projectAttendanceWhatIf({
      attendedUnits: 9,
      totalUnits: 10,
      threshold: 0.75,
      missUnits: 3,
    });
    expect(projMiss.attended_units).toBe(9);
    expect(projMiss.total_units).toBe(13);
    expect(projMiss.risk_band).toBe('Danger');
    expect(projMiss.recovery_streak).toBe(3);

    const projAttend = projectAttendanceWhatIf({
      attendedUnits: 6,
      totalUnits: 10,
      threshold: 0.75,
      attendUnits: 6,
    });
    expect(projAttend.percentage).toBe(75);
    expect(projAttend.meets_threshold).toBe(true);
    expect(projAttend.risk_band).toBe('Borderline');
  });

  it('filters lab_batch IN (ALL, studentBatch), applies unit_weight, and excludes cancelled/holiday sessions', () => {
    const summary = calculateSubjectAttendance({
      subjectId: 'sub-os-lab',
      studentLabBatch: 'B1',
      threshold: 0.75,
      sessions: [
        {
          session_id: 's1',
          subject_id: 'sub-os-lab',
          lab_batch: 'B1',
          unit_weight: 2,
          status: 'conducted',
          present: true,
        },
        {
          session_id: 's2',
          subject_id: 'sub-os-lab',
          lab_batch: 'B2', // must be ignored for B1 student
          unit_weight: 2,
          status: 'conducted',
          present: false,
        },
        {
          session_id: 's3',
          subject_id: 'sub-os-lab',
          lab_batch: 'ALL',
          unit_weight: 1,
          status: 'conducted',
          present: false,
        },
        {
          session_id: 's4',
          subject_id: 'sub-os-lab',
          lab_batch: 'B1',
          unit_weight: 2,
          status: 'auto_excluded_cancelled',
          present: false,
        },
        {
          session_id: 's5',
          subject_id: 'sub-os-lab',
          lab_batch: 'B1',
          unit_weight: 2,
          status: 'auto_excluded_holiday',
          present: false,
        },
      ],
    });

    // Only s1 (2/2) + s3 (0/1) count => A=2, T=3 => 66.67%
    expect(summary.attended_units).toBe(2);
    expect(summary.total_units).toBe(3);
    expect(summary.conducted_sessions).toBe(2);
    expect(summary.excluded_cancelled_sessions).toBe(1);
    expect(summary.excluded_cancelled_units).toBe(2);
    expect(summary.excluded_holiday_sessions).toBe(1);
    expect(summary.excluded_holiday_units).toBe(2);
    expect(summary.risk_band).toBe('Danger');
    expect(summary.recovery_streak).toBe(1); // (2+1)/(3+1) = 3/4 = 75%
  });
});

describe('Smart Alarm 7-State Machine', () => {
  it('covers all 7 states and valid/invalid transitions deterministically', () => {
    // 1. Scheduled
    const s0 = createAlarmContext({
      slot_id: 'slot-1',
      slot_start_time: '09:00',
      room: 'C-301',
      lead_minutes: 15,
    });
    expect(s0.state).toBe('Scheduled');
    expect(s0.alarm_time).toBe('08:45');

    // 2. Scheduled -> Shifted
    const tShift = transitionAlarmState(s0, { type: 'DELAY_SLOT', new_start_time: '09:30' });
    expect(tShift.transitioned).toBe(true);
    expect(tShift.context.state).toBe('Shifted');
    expect(tShift.context.alarm_time).toBe('09:15');

    // 3. Shifted -> Armed
    const tArm = transitionAlarmState(tShift.context, { type: 'ENTER_PRE_CLASS_WINDOW' });
    expect(tArm.transitioned).toBe(true);
    expect(tArm.context.state).toBe('Armed');

    // 4. Armed -> Ringing
    const tRing = transitionAlarmState(tArm.context, { type: 'CLOCK_REACHED_ALARM' });
    expect(tRing.transitioned).toBe(true);
    expect(tRing.context.state).toBe('Ringing');

    // 5. Ringing -> Dismissed (with snooze)
    const tDismiss = transitionAlarmState(tRing.context, {
      type: 'DISMISS_OR_SNOOZE',
      snooze_minutes: 5,
    });
    expect(tDismiss.transitioned).toBe(true);
    expect(tDismiss.context.state).toBe('Dismissed');
    expect(tDismiss.context.snooze_until).toBe('09:20');

    // 6. Armed -> AutoMuted -> Scheduled (Revert Cancellation)
    const tMute = transitionAlarmState(tArm.context, { type: 'CANCEL_SLOT' });
    expect(tMute.transitioned).toBe(true);
    expect(tMute.context.state).toBe('AutoMuted');

    const tRevert = transitionAlarmState(tMute.context, { type: 'REVERT_CANCELLATION' });
    expect(tRevert.transitioned).toBe(true);
    expect(tRevert.context.state).toBe('Scheduled');

    // 7. Scheduled -> HolidayPaused -> Scheduled
    const tHoliday = transitionAlarmState(s0, { type: 'MARK_HOLIDAY' });
    expect(tHoliday.transitioned).toBe(true);
    expect(tHoliday.context.state).toBe('HolidayPaused');

    const tRevHoliday = transitionAlarmState(tHoliday.context, { type: 'REVERT_HOLIDAY' });
    expect(tRevHoliday.transitioned).toBe(true);
    expect(tRevHoliday.context.state).toBe('Scheduled');

    // Invalid transition: cannot ring directly from Scheduled
    const invalidRing = transitionAlarmState(s0, { type: 'CLOCK_REACHED_ALARM' });
    expect(invalidRing.transitioned).toBe(false);
    expect(invalidRing.context.state).toBe('Scheduled');
  });

  it('auto-mutes immediately on CR pending_teacher_ack cancellation and pauses on holiday', () => {
    const muted = evaluateSlotAlarm({
      slot_id: 'slot-os',
      start_time: '09:00',
      room: 'C-301',
      current_time: '08:46',
      is_holiday: false,
      active_override: {
        override_type: 'cancelled',
        verification_state: 'pending_teacher_ack',
      },
    });
    expect(muted.state).toBe('AutoMuted');
    expect(muted.reason).toBe('cr_cancelled_pending_teacher_ack');

    const holidayPaused = evaluateSlotAlarm({
      slot_id: 'slot-os',
      start_time: '09:00',
      room: 'C-301',
      current_time: '08:46',
      is_holiday: true,
      active_override: null,
    });
    expect(holidayPaused.state).toBe('HolidayPaused');
  });
});

describe('Conflict Detector', () => {
  const existing = [
    {
      id: 'slot-1',
      section_id: 'sec-aimlb',
      teacher_id: 'teacher-os',
      day_of_week: 1,
      start_time: '09:00',
      end_time: '10:00',
      room: 'C-301',
      lab_batch: 'B1',
    },
  ];

  it('allows parallel B1 and B2 lab batches in different rooms with different teachers', () => {
    const res = detectSlotConflicts(
      {
        section_id: 'sec-aimlb',
        teacher_id: 'teacher-ml',
        day_of_week: 1,
        start_time: '09:00',
        end_time: '10:00',
        room: 'LAB-2',
        lab_batch: 'B2',
      },
      existing,
    );
    expect(res.has_conflicts).toBe(false);
  });

  it('detects section/batch, cross-section teacher, and room clashes', () => {
    const res = detectSlotConflicts(
      {
        section_id: 'sec-aimlb',
        teacher_id: 'teacher-os',
        day_of_week: 1,
        start_time: '09:30',
        end_time: '10:30',
        room: 'c-301',
        lab_batch: 'ALL',
      },
      existing,
    );
    expect(res.has_conflicts).toBe(true);
    const types = res.conflicts.map((c) => c.type).sort();
    expect(types).toEqual(['room_clash', 'section_batch_clash', 'teacher_clash']);
  });
});

describe('Free-Time Cushion & Section 8.2 Live Status Resolver', () => {
  const baseSlots = [
    {
      id: 's1',
      section_id: 'sec-aimlb',
      subject_id: 'sub-os',
      subject_name: 'Operating Systems',
      subject_code: 'OS501',
      teacher_id: 't1',
      day_of_week: 1, // Monday
      start_time: '09:00',
      end_time: '10:00',
      room: 'C-301',
      lab_batch: 'ALL',
    },
    {
      id: 's2',
      section_id: 'sec-aimlb',
      subject_id: 'sub-ml',
      subject_name: 'Machine Learning',
      subject_code: 'ML502',
      teacher_id: 't2',
      day_of_week: 1,
      start_time: '11:30',
      end_time: '12:30',
      room: 'C-302',
      lab_batch: 'ALL',
    },
  ];

  it('computes Free-Time Cushion gaps between classes and personal routine blocks', () => {
    const { effectiveSlots } = computeEffectiveDaySlots({
      sectionId: 'sec-aimlb',
      date: '2026-12-07', // Monday
      baseSlots,
      overrides: [],
      holidays: [],
    });

    const cushion = computeFreeTimeCushions({
      date: '2026-12-07',
      effectiveSlots,
      personalBlocks: [{ start_time: '13:00', end_time: '14:00', label: 'Lunch & Revision' }],
      holidayTitles: [],
      dayStart: '08:00',
      dayEnd: '16:00',
    });

    expect(cushion.is_holiday).toBe(false);
    expect(cushion.free_cushions).toEqual([
      {
        start_time: '08:00',
        end_time: '09:00',
        duration_minutes: 60,
        before_label: null,
        after_label: 'Operating Systems',
      },
      {
        start_time: '10:00',
        end_time: '11:30',
        duration_minutes: 90,
        before_label: 'Operating Systems',
        after_label: 'Machine Learning',
      },
      {
        start_time: '12:30',
        end_time: '13:00',
        duration_minutes: 30,
        before_label: 'Machine Learning',
        after_label: 'Lunch & Revision',
      },
      {
        start_time: '14:00',
        end_time: '16:00',
        duration_minutes: 120,
        before_label: 'Lunch & Revision',
        after_label: null,
      },
    ]);
    expect(cushion.total_free_minutes).toBe(300);
  });

  it('resolves Section 8.2 live status across in_class, free_cushion, cancelled_window, holiday, after_hours', () => {
    const inClass = resolveSectionLiveStatus({
      sectionId: 'sec-aimlb',
      sectionCode: 'AIMLB',
      evaluatedAtIso: '2026-12-07T09:30:00Z',
      baseSlots,
      overrides: [],
      holidays: [],
    });
    expect(inClass.current_state).toBe('in_class');
    expect(inClass.active_subject_label).toContain('Operating Systems');
    expect(inClass.ends_at).toBe('10:00');

    const cushion = resolveSectionLiveStatus({
      sectionId: 'sec-aimlb',
      sectionCode: 'AIMLB',
      evaluatedAtIso: '2026-12-07T10:30:00Z',
      baseSlots,
      overrides: [],
      holidays: [],
    });
    expect(cushion.current_state).toBe('free_cushion');
    expect(cushion.next_subject_label).toBe('Machine Learning');
    expect(cushion.next_starts_at).toBe('11:30');

    const cancelled = resolveSectionLiveStatus({
      sectionId: 'sec-aimlb',
      sectionCode: 'AIMLB',
      evaluatedAtIso: '2026-12-07T09:30:00Z',
      baseSlots,
      overrides: [
        {
          id: 'ov1',
          slot_id: 's1',
          section_id: 'sec-aimlb',
          target_date: '2026-12-07',
          override_type: 'cancelled',
          new_start_time: null,
          new_end_time: null,
          new_room: null,
          swapped_with_teacher_id: null,
          extra_subject_id: null,
          extra_teacher_id: null,
          extra_lab_batch: null,
          verification_state: 'pending_teacher_ack',
          created_at: '2026-12-07T08:00:00Z',
        },
      ],
      holidays: [],
    });
    expect(cancelled.current_state).toBe('cancelled_window');

    const holiday = resolveSectionLiveStatus({
      sectionId: 'sec-aimlb',
      sectionCode: 'AIMLB',
      evaluatedAtIso: '2026-12-07T09:30:00Z',
      baseSlots,
      overrides: [],
      holidays: [
        {
          id: 'h1',
          title: 'Diwali Break',
          scope: 'campus_global',
          section_id: null,
          event_type: 'holiday',
          start_datetime: '2026-12-07T00:00:00Z',
          end_datetime: '2026-12-07T23:59:59Z',
          excludes_attendance: true,
        },
      ],
    });
    expect(holiday.current_state).toBe('holiday');
    expect(holiday.active_subject_label).toBe('Diwali Break');

    const afterHours = resolveSectionLiveStatus({
      sectionId: 'sec-aimlb',
      sectionCode: 'AIMLB',
      evaluatedAtIso: '2026-12-07T18:30:00Z',
      baseSlots,
      overrides: [],
      holidays: [],
    });
    expect(afterHours.current_state).toBe('after_hours');
  });
});
