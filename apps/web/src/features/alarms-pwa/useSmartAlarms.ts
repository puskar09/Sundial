import {
  DATE_REGEX,
  TIME_REGEX,
  evaluateSlotAlarm,
  formatMinutesToTime,
  getDayOfWeekFromDate,
  getHolidaysForSectionOnDate,
  parseTimeToMinutes,
  transitionAlarmState,
  type AlarmContext,
  type AlarmState,
} from '@smart-timetable/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CalendarEventDTO,
  SlotOverrideDTO,
  SubjectDTO,
  TimetableSlotDTO,
  UserDTO,
} from '../../lib/types';
import { playStudioChime } from './microAudio';

export interface UseSmartAlarmsInput {
  user: UserDTO | null;
  sectionId: string;
  date: string;
  currentTimeHHMM: string;
  slots: TimetableSlotDTO[];
  subjects: SubjectDTO[];
  overrides: SlotOverrideDTO[];
  holidays: CalendarEventDTO[];
  enabled: boolean;
  microAudioEnabled: boolean;
  leadMinutes: number;
}

export interface EvaluatedSlotAlarm extends AlarmContext {
  slot_end_time: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  accent_color_token: string;
  lab_batch: string;
  override_type: SlotOverrideDTO['override_type'] | null;
  verification_state: SlotOverrideDTO['verification_state'] | null;
  holiday_title: string | null;
  human_reason: string;
  snoozed_from_alarm: boolean;
}

export interface UseSmartAlarmsResult {
  alarms: EvaluatedSlotAlarm[];
  ringingAlarms: EvaluatedSlotAlarm[];
  autoMutedAlarms: EvaluatedSlotAlarm[];
  isHoliday: boolean;
  holidayTitles: string[];
  dismissAlarm: (slotId: string) => void;
  snoozeAlarm: (slotId: string, mins?: number) => void;
  dismissAutoMuted: (slotId: string) => void;
  dismissedAutoMutedIds: ReadonlySet<string>;
}

interface LocalAlarmAction {
  dismissed?: boolean;
  snoozeUntil?: string | null;
  snoozeMinutes?: number;
}

function buildHumanReason(params: {
  ctx: AlarmContext;
  override: SlotOverrideDTO | null;
  holidayTitle: string | null;
  snoozedFromAlarm: boolean;
}): string {
  const { ctx, override, holidayTitle, snoozedFromAlarm } = params;

  switch (ctx.state) {
    case 'AutoMuted': {
      if (override?.verification_state === 'pending_teacher_ack') {
        return 'Auto-muted: CR cancellation pending Teacher ack';
      }
      return 'Auto-muted: Class cancelled';
    }
    case 'HolidayPaused': {
      return holidayTitle ? `Paused: ${holidayTitle}` : 'Paused: Campus Holiday';
    }
    case 'Shifted': {
      if (override?.override_type === 'delayed') {
        return `Shifted: Delayed to ${ctx.slot_start_time}, alarm moved to ${ctx.alarm_time}`;
      }
      if (override?.override_type === 'room_shifted') {
        return `Room shifted to ${ctx.room} · Rings at ${ctx.alarm_time}`;
      }
      if (override?.override_type === 'swapped') {
        return `Faculty swapped · Rings at ${ctx.alarm_time}`;
      }
      return `Shifted schedule · Rings at ${ctx.alarm_time}`;
    }
    case 'Armed': {
      if (override?.override_type === 'delayed') {
        return `Armed: Shifted class starts at ${ctx.slot_start_time}`;
      }
      if (override?.override_type === 'room_shifted') {
        return `Armed: Room ${ctx.room} · Rings at ${ctx.alarm_time}`;
      }
      return `Armed: Pre-class window (${ctx.alarm_time})`;
    }
    case 'Ringing': {
      return snoozedFromAlarm
        ? `Ringing: Snooze complete · Starts at ${ctx.slot_start_time}`
        : `Ringing now · Class starts at ${ctx.slot_start_time}`;
    }
    case 'Dismissed': {
      if (ctx.snooze_until && ctx.reason?.startsWith('snoozed_')) {
        return `Snoozed until ${ctx.snooze_until}`;
      }
      if (ctx.reason === 'alarms_disabled') {
        return 'Paused: Auto-Smart Alarms turned off';
      }
      if (ctx.reason === 'slot_already_started') {
        return 'Class already started';
      }
      return 'Dismissed for today';
    }
    case 'Scheduled': {
      if (override?.override_type === 'room_shifted') {
        return `Room shifted to ${ctx.room} · ${ctx.lead_minutes}m before class`;
      }
      return `Scheduled ${ctx.lead_minutes}m before class`;
    }
  }
}

export function useSmartAlarms(input: UseSmartAlarmsInput): UseSmartAlarmsResult {
  const {
    user,
    sectionId,
    date,
    currentTimeHHMM,
    slots,
    subjects,
    overrides,
    holidays,
    enabled,
    microAudioEnabled,
    leadMinutes,
  } = input;

  const [actions, setActions] = useState<Record<string, LocalAlarmAction>>({});
  const [dismissedMutedKeys, setDismissedMutedKeys] = useState<Record<string, true>>({});

  const prevStatesRef = useRef<Map<string, AlarmState>>(new Map());
  const firedRingKeysRef = useRef<Set<string>>(new Set());

  const safeLead = Number.isFinite(leadMinutes)
    ? Math.max(1, Math.min(120, Math.round(leadMinutes)))
    : 15;

  const activeHolidays = useMemo(() => {
    if (!sectionId || !DATE_REGEX.test(date)) return [];
    return getHolidaysForSectionOnDate(
      holidays.filter((h) => !h.is_deleted),
      sectionId,
      date,
    );
  }, [holidays, sectionId, date]);

  const isHoliday = activeHolidays.length > 0;
  const holidayTitles = useMemo(() => activeHolidays.map((h) => h.title), [activeHolidays]);
  const primaryHolidayTitle = holidayTitles[0] ?? null;

  const alarms = useMemo<EvaluatedSlotAlarm[]>(() => {
    if (!sectionId || !DATE_REGEX.test(date) || !TIME_REGEX.test(currentTimeHHMM)) {
      return [];
    }

    const dow = getDayOfWeekFromDate(date);
    const nowMins = parseTimeToMinutes(currentTimeHHMM);
    const userBatch = user?.lab_batch;

    const subjectById = new Map<string, SubjectDTO>();
    for (const subj of subjects) {
      subjectById.set(subj.id, subj);
    }

    // Latest non-reverted override per slot_id for today
    const dayOverrides = overrides
      .filter(
        (o) =>
          o.section_id === sectionId &&
          o.target_date === date &&
          o.verification_state !== 'reverted',
      )
      .sort((a, b) => a.created_at.localeCompare(b.created_at));

    const latestBySlot = new Map<string, SlotOverrideDTO>();
    const extraOverrides: SlotOverrideDTO[] = [];

    for (const ov of dayOverrides) {
      if (ov.override_type === 'extra_class' && !ov.slot_id) {
        extraOverrides.push(ov);
      } else if (ov.slot_id) {
        latestBySlot.set(ov.slot_id, ov);
      }
    }

    interface CandidateSlot {
      slotId: string;
      subjectId: string;
      startTime: string;
      endTime: string;
      room: string;
      labBatch: string;
      override: SlotOverrideDTO | null;
    }

    const candidates: CandidateSlot[] = [];

    for (const slot of slots) {
      if (slot.is_deleted) continue;
      if (slot.section_id !== sectionId) continue;
      if (slot.day_of_week !== dow) continue;
      if (userBatch && userBatch !== 'ALL' && slot.lab_batch !== 'ALL' && slot.lab_batch !== userBatch) {
        continue;
      }

      const ov = latestBySlot.get(slot.id) ?? null;
      candidates.push({
        slotId: slot.id,
        subjectId: slot.subject_id,
        startTime: slot.start_time,
        endTime: ov?.new_end_time ?? slot.end_time,
        room: slot.room,
        labBatch: slot.lab_batch,
        override: ov,
      });
    }

    for (const ov of extraOverrides) {
      if (!ov.new_start_time || !ov.new_end_time || !ov.extra_subject_id) continue;
      const extraBatch = ov.extra_lab_batch ?? 'ALL';
      if (userBatch && userBatch !== 'ALL' && extraBatch !== 'ALL' && extraBatch !== userBatch) {
        continue;
      }
      candidates.push({
        slotId: ov.id,
        subjectId: ov.extra_subject_id,
        startTime: ov.new_start_time,
        endTime: ov.new_end_time,
        room: ov.new_room ?? 'TBD',
        labBatch: extraBatch,
        override: ov,
      });
    }

    const evaluated: EvaluatedSlotAlarm[] = candidates.map((cand) => {
      const subject = subjectById.get(cand.subjectId);
      const actionKey = `${date}::${cand.slotId}`;
      const action = actions[actionKey];

      let ctx = evaluateSlotAlarm({
        slot_id: cand.slotId,
        start_time: cand.startTime,
        room: cand.room,
        lead_minutes: safeLead,
        current_time: currentTimeHHMM,
        is_holiday: isHoliday,
        active_override: cand.override
          ? {
              override_type: cand.override.override_type,
              new_start_time: cand.override.new_start_time,
              new_room: cand.override.new_room,
              verification_state: cand.override.verification_state,
            }
          : null,
        is_dismissed: Boolean(action?.dismissed),
      });

      let snoozedFromAlarm = false;

      if (ctx.state === 'Ringing' && action?.snoozeUntil && TIME_REGEX.test(action.snoozeUntil)) {
        const snoozeMins = parseTimeToMinutes(action.snoozeUntil);
        if (nowMins < snoozeMins) {
          const snoozed = transitionAlarmState(ctx, {
            type: 'DISMISS_OR_SNOOZE',
            snooze_minutes: action.snoozeMinutes ?? 5,
          });
          ctx = {
            ...snoozed.context,
            snooze_until: action.snoozeUntil,
            reason: `snoozed_${action.snoozeMinutes ?? 5}m`,
          };
        } else {
          snoozedFromAlarm = true;
          ctx = {
            ...ctx,
            snooze_until: action.snoozeUntil,
          };
        }
      }

      if (!enabled && ctx.state === 'Ringing') {
        ctx = {
          ...ctx,
          state: 'Dismissed',
          reason: 'alarms_disabled',
        };
      }

      const humanReason = buildHumanReason({
        ctx,
        override: cand.override,
        holidayTitle: primaryHolidayTitle,
        snoozedFromAlarm,
      });

      return {
        ...ctx,
        slot_end_time: cand.endTime,
        subject_id: cand.subjectId,
        subject_code: subject?.code ?? 'CLASS',
        subject_name: subject?.name ?? 'Scheduled Class',
        accent_color_token: subject?.accent_color_token ?? 'slate',
        lab_batch: cand.labBatch,
        override_type: cand.override?.override_type ?? null,
        verification_state: cand.override?.verification_state ?? null,
        holiday_title: isHoliday ? primaryHolidayTitle : null,
        human_reason: humanReason,
        snoozed_from_alarm: snoozedFromAlarm,
      };
    });

    evaluated.sort(
      (a, b) =>
        parseTimeToMinutes(a.slot_start_time) - parseTimeToMinutes(b.slot_start_time) ||
        a.slot_id.localeCompare(b.slot_id),
    );

    return evaluated;
  }, [
    actions,
    currentTimeHHMM,
    date,
    enabled,
    isHoliday,
    overrides,
    primaryHolidayTitle,
    safeLead,
    sectionId,
    slots,
    subjects,
    user?.lab_batch,
  ]);

  // Play warm studio chime & fire optional Web Notification once per transition into Ringing.
  useEffect(() => {
    const prevStates = prevStatesRef.current;
    const nextStates = new Map<string, AlarmState>();
    const unmutedResetIds: string[] = [];

    for (const alarm of alarms) {
      const stateKey = `${date}::${alarm.slot_id}`;
      const prevState = prevStates.get(stateKey);
      nextStates.set(stateKey, alarm.state);

      const ringKey = `${date}::${alarm.slot_id}::${alarm.snooze_until ?? alarm.alarm_time}`;

      if (alarm.state === 'Scheduled' || alarm.state === 'Armed' || alarm.state === 'Shifted') {
        firedRingKeysRef.current.delete(ringKey);
      }

      if (prevState === 'AutoMuted' && alarm.state !== 'AutoMuted') {
        unmutedResetIds.push(stateKey);
      }

      if (enabled && alarm.state === 'Ringing' && prevState !== 'Ringing') {
        if (!firedRingKeysRef.current.has(ringKey)) {
          firedRingKeysRef.current.add(ringKey);
          playStudioChime('alarm_ring', microAudioEnabled);

          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try {
              new Notification(`${alarm.subject_code} · ${alarm.subject_name}`, {
                body: `Starts at ${alarm.slot_start_time} in ${alarm.room}`,
                tag: ringKey,
              });
            } catch {
              // Ignore environments that restrict direct Notification construction
            }
          }
        }
      }
    }

    prevStatesRef.current = nextStates;

    if (unmutedResetIds.length > 0) {
      setDismissedMutedKeys((prev) => {
        let changed = false;
        const copy = { ...prev };
        for (const k of unmutedResetIds) {
          if (copy[k]) {
            delete copy[k];
            changed = true;
          }
        }
        return changed ? copy : prev;
      });
    }
  }, [alarms, date, enabled, microAudioEnabled]);

  const dismissAlarm = useCallback(
    (slotId: string) => {
      const key = `${date}::${slotId}`;
      setActions((prev) => ({
        ...prev,
        [key]: { dismissed: true, snoozeUntil: null },
      }));
    },
    [date],
  );

  const snoozeAlarm = useCallback(
    (slotId: string, mins = 5) => {
      if (!TIME_REGEX.test(currentTimeHHMM)) return;
      const nowMins = parseTimeToMinutes(currentTimeHHMM);
      const delta = Math.max(1, Math.round(mins));
      const wakeTime = formatMinutesToTime(Math.min(1439, nowMins + delta));
      const key = `${date}::${slotId}`;
      setActions((prev) => ({
        ...prev,
        [key]: {
          dismissed: false,
          snoozeUntil: wakeTime,
          snoozeMinutes: delta,
        },
      }));
    },
    [currentTimeHHMM, date],
  );

  const dismissAutoMuted = useCallback(
    (slotId: string) => {
      const key = `${date}::${slotId}`;
      setDismissedMutedKeys((prev) => ({ ...prev, [key]: true }));
    },
    [date],
  );

  const dismissedAutoMutedIds = useMemo(() => {
    const ids = new Set<string>();
    const prefix = `${date}::`;
    for (const key of Object.keys(dismissedMutedKeys)) {
      if (key.startsWith(prefix)) {
        ids.add(key.slice(prefix.length));
      }
    }
    return ids;
  }, [date, dismissedMutedKeys]);

  const ringingAlarms = useMemo(
    () => (enabled ? alarms.filter((a) => a.state === 'Ringing') : []),
    [alarms, enabled],
  );

  const autoMutedAlarms = useMemo(
    () => alarms.filter((a) => a.state === 'AutoMuted' && !dismissedAutoMutedIds.has(a.slot_id)),
    [alarms, dismissedAutoMutedIds],
  );

  return {
    alarms,
    ringingAlarms,
    autoMutedAlarms,
    isHoliday,
    holidayTitles,
    dismissAlarm,
    snoozeAlarm,
    dismissAutoMuted,
    dismissedAutoMutedIds,
  };
}
