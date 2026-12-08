import type { AlarmState, UserPreferences } from '@smart-timetable/shared';
import {
  AlarmClock,
  AlarmClockOff,
  Bell,
  BellOff,
  CalendarOff,
  Clock,
  Moon,
  Orbit,
  SlidersHorizontal,
  Sparkles,
  Sun,
  UserCog,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import {
  ROLE_LABEL,
  errorMessage,
  type ThemeName,
  type UserDTO,
} from '../../lib/types';
import { playStudioChime } from './microAudio';
import type { EvaluatedSlotAlarm } from './useSmartAlarms';
import './alarms.css';

export interface AlarmsSettingsPanelProps {
  user: UserDTO;
  alarms: EvaluatedSlotAlarm[];
  theme: ThemeName;
  onToggleTheme: () => void;
  onPreferencesUpdated: (user: UserDTO) => void;
  onDismissAlarm: (slotId: string) => void;
  onSnoozeAlarm: (slotId: string, mins?: number) => void;
  onOpenOnboarding: () => void;
}

const LEAD_OPTIONS = [5, 10, 15, 20, 30] as const;

type BrowserNotificationState = NotificationPermission | 'unsupported';

function readNotificationPermission(): BrowserNotificationState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

function applyReducedMotionAttr(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  if (enabled) {
    document.documentElement.setAttribute('data-reduced-motion', 'true');
  } else {
    document.documentElement.removeAttribute('data-reduced-motion');
  }
}

const STATE_LABEL: Record<AlarmState, string> = {
  Scheduled: 'Scheduled',
  Shifted: 'Shifted',
  Armed: 'Armed',
  AutoMuted: 'AutoMuted',
  HolidayPaused: 'HolidayPaused',
  Ringing: 'Ringing',
  Dismissed: 'Dismissed',
};

function rowModifier(state: AlarmState): string {
  switch (state) {
    case 'Ringing':
      return 'ap-alarm-row--ringing';
    case 'AutoMuted':
      return 'ap-alarm-row--muted';
    case 'HolidayPaused':
      return 'ap-alarm-row--paused';
    case 'Dismissed':
      return 'ap-alarm-row--dismissed';
    default:
      return '';
  }
}

export function AlarmsSettingsPanel({
  user,
  alarms,
  theme,
  onToggleTheme,
  onPreferencesUpdated,
  onDismissAlarm,
  onSnoozeAlarm,
  onOpenOnboarding,
}: AlarmsSettingsPanelProps) {
  const prefersReduced = useReducedMotion();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<BrowserNotificationState>(
    readNotificationPermission,
  );
  const [notifBusy, setNotifBusy] = useState(false);

  const userRef = useRef(user);
  userRef.current = user;
  const prefs = user.preferences_json;

  // Keep DOM reduced-motion attribute synchronized with persisted preference.
  useEffect(() => {
    applyReducedMotionAttr(Boolean(prefs.reduced_motion));
  }, [prefs.reduced_motion]);

  const updatePrefs = useCallback(
    async (patch: Partial<UserPreferences>, onOptimistic?: (next: UserPreferences) => void) => {
      const snapshotUser = userRef.current;
      const prevPrefs = snapshotUser.preferences_json;
      const nextPrefs: UserPreferences = { ...prevPrefs, ...patch };
      const optimisticUser: UserDTO = { ...snapshotUser, preferences_json: nextPrefs };

      setSaveError(null);
      if (patch.reduced_motion !== undefined) {
        applyReducedMotionAttr(patch.reduced_motion);
      }
      onOptimistic?.(nextPrefs);
      onPreferencesUpdated(optimisticUser);

      try {
        const res = await api.updatePreferences({ preferences: patch });
        onPreferencesUpdated(res.user);
      } catch (err) {
        if (patch.reduced_motion !== undefined) {
          applyReducedMotionAttr(prevPrefs.reduced_motion);
        }
        onPreferencesUpdated(snapshotUser);
        setSaveError(errorMessage(err));
      }
    },
    [onPreferencesUpdated],
  );

  const handleRequestNotifications = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifPermission('unsupported');
      return;
    }
    setNotifBusy(true);
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
    } catch {
      setNotifPermission(readNotificationPermission());
    } finally {
      setNotifBusy(false);
    }
  }, []);

  const motionDisabled = Boolean(prefs.reduced_motion || prefersReduced);

  return (
    <div className="ap-scope">
      {/* Identity & Theme Strip */}
      <header className="ap-glass-panel ap-header">
        <div className="ap-header-identity">
          <p className="eyebrow">Alarms & Studio Settings</p>
          <h1 className="ap-header-title">Smart Alarms & Spatial Studio</h1>
          <div className="ap-header-meta">
            <span>{user.name}</span>
            <span aria-hidden>·</span>
            <span>{ROLE_LABEL[user.role]}</span>
            {user.lab_batch && (
              <>
                <span aria-hidden>·</span>
                <span className="mono tnum">
                  {user.lab_batch === 'ALL' ? 'All batches' : `Batch ${user.lab_batch}`}
                </span>
              </>
            )}
            {user.roll_number && (
              <>
                <span aria-hidden>·</span>
                <span className="mono tnum">{user.roll_number}</span>
              </>
            )}
          </div>
        </div>

        <div className="ap-header-actions">
          <button type="button" className="ap-pill-btn" onClick={onOpenOnboarding}>
            <UserCog size={15} aria-hidden />
            Section &amp; Batch
          </button>
          <button
            type="button"
            className="ap-pill-btn"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          >
            {theme === 'dark' ? <Sun size={15} aria-hidden /> : <Moon size={15} aria-hidden />}
            {theme === 'dark' ? 'Warm Ivory' : 'Obsidian Dark'}
          </button>
        </div>
      </header>

      <div className="ap-grid">
        {/* Section 1: Smart Alarm Schedule */}
        <section className="ap-glass-panel ap-section" aria-labelledby="alarms-schedule-heading">
          <div className="ap-section-head">
            <div>
              <h2 id="alarms-schedule-heading" className="ap-section-title">
                Smart Alarm Schedule
              </h2>
              <p className="ap-section-sub">
                Live deterministic schedule synced to cancellations, shifts &amp; campus holidays.
              </p>
            </div>
            <span className="badge tnum">
              {prefs.alarms_enabled ? (
                <>
                  <AlarmClock size={12} aria-hidden />
                  {prefs.alarm_lead_minutes}m lead
                </>
              ) : (
                <>
                  <AlarmClockOff size={12} aria-hidden />
                  Paused
                </>
              )}
            </span>
          </div>

          {alarms.length === 0 ? (
            <div className="ap-empty-note">
              No classes scheduled for this day &amp; batch. Smart alarms will arm automatically on
              your next active class day.
            </div>
          ) : (
            <ul className="ap-alarm-list">
              {alarms.map((alarm) => (
                <li
                  key={alarm.slot_id}
                  data-accent={alarm.accent_color_token}
                  className={`ap-alarm-row ${rowModifier(alarm.state)}`}
                >
                  <div className="ap-alarm-time-col">
                    <span className="ap-alarm-clock">{alarm.alarm_time}</span>
                    <span className="ap-alarm-class-time">
                      {alarm.slot_start_time}–{alarm.slot_end_time}
                    </span>
                  </div>

                  <div className="ap-alarm-body">
                    <div className="ap-alarm-subject-line">
                      <span className="ap-alarm-dot" aria-hidden />
                      <span className="ap-alarm-subject">{alarm.subject_name}</span>
                      <span className="ap-alarm-code">{alarm.subject_code}</span>
                      {alarm.lab_batch !== 'ALL' && (
                        <span className="badge mono tnum">{alarm.lab_batch}</span>
                      )}
                    </div>
                    <div className="ap-alarm-reason">
                      <span>Room {alarm.room}</span>
                      <span aria-hidden>·</span>
                      <span>{alarm.human_reason}</span>
                    </div>
                  </div>

                  <div className="ap-alarm-right">
                    <span className={`ap-state-badge ap-state-badge--${alarm.state}`}>
                      {alarm.state === 'HolidayPaused' && <CalendarOff size={11} aria-hidden />}
                      {alarm.state === 'AutoMuted' && <AlarmClockOff size={11} aria-hidden />}
                      {STATE_LABEL[alarm.state]}
                    </span>

                    {alarm.state === 'Ringing' && (
                      <div className="ap-alarm-inline-actions">
                        <button
                          type="button"
                          className="ap-pill-btn"
                          style={{ minHeight: '1.9rem', padding: '0 0.7rem', fontSize: '0.78rem' }}
                          onClick={() => onSnoozeAlarm(alarm.slot_id, 5)}
                        >
                          <Clock size={12} aria-hidden />
                          Snooze 5m
                        </button>
                        <button
                          type="button"
                          className="ap-pill-btn ap-pill-btn--primary"
                          style={{ minHeight: '1.9rem', padding: '0 0.7rem', fontSize: '0.78rem' }}
                          onClick={() => onDismissAlarm(alarm.slot_id)}
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Section 2: Studio & Accessibility Toggles */}
        <section className="ap-glass-panel ap-section" aria-labelledby="studio-toggles-heading">
          <div className="ap-section-head">
            <div>
              <h2 id="studio-toggles-heading" className="ap-section-title">
                Studio &amp; Accessibility
              </h2>
              <p className="ap-section-sub">
                Persisted to your account across devices and demo sessions.
              </p>
            </div>
            <SlidersHorizontal size={16} color="var(--ink-muted)" aria-hidden />
          </div>

          {saveError && (
            <div className="ap-error-note" role="alert">
              Could not save preference ({saveError}). Reverted to last saved setting.
            </div>
          )}

          <div className="ap-settings-list">
            {/* 1. Auto-Smart Alarms */}
            <div className="ap-setting-row">
              <div className="ap-setting-info">
                <span className="ap-setting-label">
                  <AlarmClock size={15} aria-hidden />
                  Auto-Smart Alarms
                </span>
                <span className="ap-setting-desc">
                  Arms pre-class alerts and auto-mutes on cancellations or holidays.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.alarms_enabled}
                aria-label="Auto-Smart Alarms"
                className="ap-switch"
                onClick={() => void updatePrefs({ alarms_enabled: !prefs.alarms_enabled })}
              >
                <span className="ap-switch-thumb" />
              </button>
            </div>

            {/* 2. Alarm Lead Time */}
            <div className="ap-setting-row ap-setting-row--stacked">
              <div className="ap-setting-info">
                <span className="ap-setting-label">
                  <Clock size={15} aria-hidden />
                  Alarm Lead Time
                </span>
                <span className="ap-setting-desc">
                  How many minutes before class start your smart alarm triggers.
                </span>
              </div>
              <div className="ap-lead-group" role="group" aria-label="Alarm lead minutes">
                {LEAD_OPTIONS.map((mins) => {
                  const active = prefs.alarm_lead_minutes === mins;
                  return (
                    <button
                      key={mins}
                      type="button"
                      aria-pressed={active}
                      className="ap-lead-btn"
                      onClick={() => void updatePrefs({ alarm_lead_minutes: mins })}
                    >
                      {active && (
                        <motion.span
                          layoutId="alarm-lead-pill"
                          className="ap-lead-pill-bg"
                          transition={
                            motionDisabled
                              ? { duration: 0.05 }
                              : { type: 'spring', stiffness: 420, damping: 32 }
                          }
                        />
                      )}
                      {mins}m
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Studio Micro-Audio */}
            <div className="ap-setting-row">
              <div className="ap-setting-info">
                <span className="ap-setting-label">
                  {prefs.enable_micro_audio ? (
                    <Volume2 size={15} aria-hidden />
                  ) : (
                    <VolumeX size={15} aria-hidden />
                  )}
                  Studio Micro-Audio
                </span>
                <span className="ap-setting-desc">
                  Subtle Web Audio chimes for alarms, card flips, and live updates (off by default).
                </span>
              </div>
              <div className="ap-setting-controls">
                <button
                  type="button"
                  className="ap-pill-btn"
                  style={{ minHeight: '2rem', padding: '0 0.72rem', fontSize: '0.78rem' }}
                  onClick={() => playStudioChime('alarm_ring', true)}
                >
                  Preview Chime
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.enable_micro_audio}
                  aria-label="Studio Micro-Audio"
                  className="ap-switch"
                  onClick={() => {
                    const nextVal = !prefs.enable_micro_audio;
                    void updatePrefs({ enable_micro_audio: nextVal }, (next) => {
                      if (next.enable_micro_audio) {
                        playStudioChime('live_update', true);
                      }
                    });
                  }}
                >
                  <span className="ap-switch-thumb" />
                </button>
              </div>
            </div>

            {/* 4. Three.js 3D Solar Sky & Attendance Model */}
            <div className="ap-setting-row">
              <div className="ap-setting-info">
                <span className="ap-setting-label">
                  <Orbit size={15} aria-hidden />
                  3D Solar Sky &amp; Attendance Model
                </span>
                <span className="ap-setting-desc">
                  Ambient Three.js solar horizon and interactive 3D attendance health orbital.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.enable_3d_orb}
                aria-label="3D Solar Sky and Attendance Model"
                className="ap-switch"
                onClick={() => void updatePrefs({ enable_3d_orb: !prefs.enable_3d_orb })}
              >
                <span className="ap-switch-thumb" />
              </button>
            </div>

            {/* 5. Reduced Motion */}
            <div className="ap-setting-row">
              <div className="ap-setting-info">
                <span className="ap-setting-label">
                  <Sparkles size={15} aria-hidden />
                  Reduced Motion
                </span>
                <span className="ap-setting-desc">
                  Minimizes spring choreography and pauses ambient 3D movement immediately.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.reduced_motion}
                aria-label="Reduced Motion"
                className="ap-switch"
                onClick={() => void updatePrefs({ reduced_motion: !prefs.reduced_motion })}
              >
                <span className="ap-switch-thumb" />
              </button>
            </div>

            {/* 6. Browser Notification Permission */}
            <div className="ap-setting-row">
              <div className="ap-setting-info">
                <span className="ap-setting-label">
                  {notifPermission === 'granted' ? (
                    <Bell size={15} aria-hidden />
                  ) : (
                    <BellOff size={15} aria-hidden />
                  )}
                  Browser Alerts
                </span>
                <span className="ap-setting-desc">
                  {notifPermission === 'granted' && 'Enabled — ringing alarms can notify this tab.'}
                  {notifPermission === 'default' &&
                    'Optional desktop/mobile alert when an alarm starts ringing.'}
                  {notifPermission === 'denied' &&
                    'Blocked in browser site settings. Re-enable notifications there if needed.'}
                  {notifPermission === 'unsupported' &&
                    'Notifications are not supported in this browser environment.'}
                </span>
              </div>
              <div className="ap-setting-controls">
                {notifPermission === 'granted' ? (
                  <span className="badge badge-live">Enabled</span>
                ) : notifPermission === 'denied' ? (
                  <span className="badge badge-cancelled">Blocked</span>
                ) : notifPermission === 'unsupported' ? (
                  <span className="badge">Unsupported</span>
                ) : (
                  <button
                    type="button"
                    disabled={notifBusy}
                    className="ap-pill-btn ap-pill-btn--primary"
                    onClick={() => void handleRequestNotifications()}
                  >
                    {notifBusy ? 'Requesting…' : 'Enable Browser Alerts'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
