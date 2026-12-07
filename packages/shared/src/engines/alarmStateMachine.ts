import { formatMinutesToTime, parseTimeToMinutes } from './timeUtils.js';

export type AlarmState =
  | 'Scheduled'
  | 'Shifted'
  | 'Armed'
  | 'AutoMuted'
  | 'HolidayPaused'
  | 'Ringing'
  | 'Dismissed';

export interface AlarmContext {
  slot_id: string;
  state: AlarmState;
  slot_start_time: string;
  alarm_time: string;
  lead_minutes: number;
  room: string;
  snooze_until: string | null;
  reason: string | null;
}

export type AlarmEvent =
  | { type: 'DELAY_SLOT'; new_start_time: string; reason?: string }
  | { type: 'ENTER_PRE_CLASS_WINDOW' }
  | { type: 'CANCEL_SLOT'; reason?: string }
  | { type: 'MARK_HOLIDAY'; reason?: string }
  | { type: 'REVERT_HOLIDAY' }
  | { type: 'CLOCK_REACHED_ALARM' }
  | { type: 'DISMISS_OR_SNOOZE'; snooze_minutes?: number }
  | { type: 'REVERT_CANCELLATION' }
  | { type: 'ROOM_SHIFTED'; new_room: string };

export interface AlarmTransitionResult {
  context: AlarmContext;
  previous_state: AlarmState;
  transitioned: boolean;
  rejection_reason: string | null;
}

export function computeAlarmTime(slotStartTime: string, leadMinutes: number): string {
  const startMins = parseTimeToMinutes(slotStartTime);
  const alarmMins = Math.max(0, startMins - leadMinutes);
  return formatMinutesToTime(alarmMins);
}

/**
 * Initializes a deterministic Smart Alarm context in the `Scheduled` state (T - leadMinutes).
 */
export function createAlarmContext(params: {
  slot_id: string;
  slot_start_time: string;
  room: string;
  lead_minutes?: number;
}): AlarmContext {
  const lead = params.lead_minutes ?? 15;
  return {
    slot_id: params.slot_id,
    state: 'Scheduled',
    slot_start_time: params.slot_start_time,
    alarm_time: computeAlarmTime(params.slot_start_time, lead),
    lead_minutes: lead,
    room: params.room,
    snooze_until: null,
    reason: null,
  };
}

/**
 * Deterministic 7-state Smart Alarm State Machine (Blueprint Section 4.2):
 * Scheduled -> Shifted | Armed | AutoMuted | HolidayPaused
 * Shifted   -> Armed | AutoMuted | HolidayPaused | Shifted
 * Armed     -> Ringing | AutoMuted | Shifted | HolidayPaused
 * Ringing   -> Dismissed
 * AutoMuted -> Scheduled (on Teacher Revert)
 * HolidayPaused -> Scheduled (on Holiday Revert)
 */
export function transitionAlarmState(
  current: AlarmContext,
  event: AlarmEvent,
): AlarmTransitionResult {
  const prev = current.state;

  const ok = (next: Partial<AlarmContext>, state: AlarmState): AlarmTransitionResult => ({
    context: { ...current, ...next, state },
    previous_state: prev,
    transitioned: true,
    rejection_reason: null,
  });

  const reject = (reason: string): AlarmTransitionResult => ({
    context: { ...current },
    previous_state: prev,
    transitioned: false,
    rejection_reason: reason,
  });

  switch (event.type) {
    case 'DELAY_SLOT': {
      if (prev === 'Scheduled' || prev === 'Shifted' || prev === 'Armed') {
        const newAlarmTime = computeAlarmTime(event.new_start_time, current.lead_minutes);
        return ok(
          {
            slot_start_time: event.new_start_time,
            alarm_time: newAlarmTime,
            reason: event.reason ?? 'slot_delayed',
          },
          'Shifted',
        );
      }
      return reject(`Cannot delay alarm from state "${prev}"`);
    }

    case 'ENTER_PRE_CLASS_WINDOW': {
      if (prev === 'Scheduled' || prev === 'Shifted') {
        return ok({ reason: 'entered_pre_class_window' }, 'Armed');
      }
      return reject(`Cannot arm alarm from state "${prev}"`);
    }

    case 'CANCEL_SLOT': {
      if (prev === 'Scheduled' || prev === 'Shifted' || prev === 'Armed' || prev === 'Ringing') {
        return ok({ reason: event.reason ?? 'slot_cancelled' }, 'AutoMuted');
      }
      return reject(`Cannot auto-mute alarm from state "${prev}"`);
    }

    case 'MARK_HOLIDAY': {
      if (prev === 'Scheduled' || prev === 'Shifted' || prev === 'Armed') {
        return ok({ reason: event.reason ?? 'global_holiday' }, 'HolidayPaused');
      }
      return reject(`Cannot pause for holiday from state "${prev}"`);
    }

    case 'REVERT_HOLIDAY': {
      if (prev === 'HolidayPaused') {
        return ok({ reason: 'holiday_reverted' }, 'Scheduled');
      }
      return reject(`Cannot revert holiday from state "${prev}"`);
    }

    case 'CLOCK_REACHED_ALARM': {
      if (prev === 'Armed') {
        return ok({ reason: 'alarm_time_reached' }, 'Ringing');
      }
      return reject(`Alarm can only ring from "Armed" state, currently "${prev}"`);
    }

    case 'DISMISS_OR_SNOOZE': {
      if (prev === 'Ringing') {
        let snoozeUntil: string | null = null;
        if (event.snooze_minutes && event.snooze_minutes > 0) {
          const alarmMins = parseTimeToMinutes(current.alarm_time);
          snoozeUntil = formatMinutesToTime(alarmMins + event.snooze_minutes);
        }
        return ok(
          {
            snooze_until: snoozeUntil,
            reason: snoozeUntil ? `snoozed_${event.snooze_minutes}m` : 'dismissed',
          },
          'Dismissed',
        );
      }
      return reject(`Can only dismiss/snooze from "Ringing" state, currently "${prev}"`);
    }

    case 'REVERT_CANCELLATION': {
      if (prev === 'AutoMuted') {
        return ok({ reason: 'cancellation_reverted' }, 'Scheduled');
      }
      return reject(`Can only revert cancellation from "AutoMuted" state, currently "${prev}"`);
    }

    case 'ROOM_SHIFTED': {
      return {
        context: { ...current, room: event.new_room, reason: 'room_shifted' },
        previous_state: prev,
        transitioned: true,
        rejection_reason: null,
      };
    }
  }
}

export interface EvaluateSlotAlarmInput {
  slot_id: string;
  start_time: string;
  room: string;
  lead_minutes?: number;
  pre_class_window_minutes?: number;
  current_time: string;
  is_holiday: boolean;
  /**
   * Non-reverted override affecting this slot today.
   * Note: CR pending_teacher_ack cancellations MUST immediately trigger AutoMuted!
   */
  active_override?: {
    override_type: 'cancelled' | 'delayed' | 'room_shifted' | 'swapped' | 'extra_class';
    new_start_time?: string | null;
    new_room?: string | null;
    verification_state: 'pending_teacher_ack' | 'teacher_verified' | 'admin_verified' | 'reverted';
  } | null;
  is_dismissed?: boolean;
}

/**
 * Computes the live deterministic Smart Alarm state for a slot at a given wall-clock time.
 */
export function evaluateSlotAlarm(input: EvaluateSlotAlarmInput): AlarmContext {
  const lead = input.lead_minutes ?? 15;
  const preWindow = input.pre_class_window_minutes ?? Math.max(lead + 15, 30);

  let ctx = createAlarmContext({
    slot_id: input.slot_id,
    slot_start_time: input.start_time,
    room: input.room,
    lead_minutes: lead,
  });

  if (input.is_holiday) {
    return transitionAlarmState(ctx, { type: 'MARK_HOLIDAY', reason: 'holiday_active' }).context;
  }

  const ov = input.active_override;
  if (ov && ov.verification_state !== 'reverted') {
    if (ov.override_type === 'cancelled') {
      // Immediately auto-mute even when CR override is still pending_teacher_ack
      return transitionAlarmState(ctx, {
        type: 'CANCEL_SLOT',
        reason:
          ov.verification_state === 'pending_teacher_ack'
            ? 'cr_cancelled_pending_teacher_ack'
            : 'verified_cancellation',
      }).context;
    }

    if (ov.override_type === 'delayed' && ov.new_start_time) {
      ctx = transitionAlarmState(ctx, {
        type: 'DELAY_SLOT',
        new_start_time: ov.new_start_time,
      }).context;
    }

    if (ov.new_room) {
      ctx = transitionAlarmState(ctx, {
        type: 'ROOM_SHIFTED',
        new_room: ov.new_room,
      }).context;
    }
  }

  const nowMins = parseTimeToMinutes(input.current_time);
  const startMins = parseTimeToMinutes(ctx.slot_start_time);
  const alarmMins = parseTimeToMinutes(ctx.alarm_time);

  if (nowMins >= startMins - preWindow && nowMins < alarmMins) {
    ctx = transitionAlarmState(ctx, { type: 'ENTER_PRE_CLASS_WINDOW' }).context;
  } else if (nowMins >= alarmMins && nowMins < startMins) {
    ctx = transitionAlarmState(ctx, { type: 'ENTER_PRE_CLASS_WINDOW' }).context;
    ctx = transitionAlarmState(ctx, { type: 'CLOCK_REACHED_ALARM' }).context;
    if (input.is_dismissed) {
      ctx = transitionAlarmState(ctx, { type: 'DISMISS_OR_SNOOZE' }).context;
    }
  } else if (nowMins >= startMins) {
    ctx = {
      ...ctx,
      state: 'Dismissed',
      reason: input.is_dismissed ? 'dismissed' : 'slot_already_started',
    };
  }

  return ctx;
}
