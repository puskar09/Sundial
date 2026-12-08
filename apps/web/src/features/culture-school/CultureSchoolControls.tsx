import type {
  AcademicMode,
  CalendarEventDTO,
  CulturalThemeTag,
  UserDTO,
} from '@smart-timetable/shared';
import { ArrowRight, BookOpen, Calendar, GraduationCap, Palette, Sparkles } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/types';
import { CULTURAL_MOOD_ORDER, MOOD_PRESETS, resolveActiveMood } from './moodPresets';
import { getAcademicTerms } from './schoolTerminology';
import './culture-school.css';

export interface CultureSchoolControlsProps {
  user: UserDTO;
  calendarEvents: CalendarEventDTO[];
  activeDate: string;
  manualMood: CulturalThemeTag | 'auto';
  onManualMoodChange: (m: CulturalThemeTag | 'auto') => void;
  onUserUpdated: (user: UserDTO) => void;
}

const MODE_OPTIONS: ReadonlyArray<{
  mode: AcademicMode;
  label: string;
  hint: string;
}> = [
  { mode: 'college', label: 'College Mode', hint: 'Lectures, Sections & Safe Bunks' },
  { mode: 'school', label: 'School Mode', hint: 'Periods, Classes & Attendance Buffer' },
];

const LABEL_ADAPTATIONS: ReadonlyArray<{ college: string; school: string }> = [
  { college: 'Lecture', school: 'Period' },
  { college: 'Section', school: 'Class' },
  { college: 'Safe Bunks', school: 'Attendance Buffer' },
];

export function CultureSchoolControls({
  user,
  calendarEvents,
  activeDate,
  manualMood,
  onManualMoodChange,
  onUserUpdated,
}: CultureSchoolControlsProps) {
  const prefersReduced = useReducedMotion();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savingMode, setSavingMode] = useState(false);
  const [savingMoodToggle, setSavingMoodToggle] = useState(false);

  const userRef = useRef(user);
  userRef.current = user;

  const prefs = user.preferences_json;
  const moodsEnabled = Boolean(prefs.enable_cultural_moods);
  const motionDisabled = Boolean(prefs.reduced_motion || prefersReduced);

  const activeTerms = useMemo(() => getAcademicTerms(user.academic_mode), [user.academic_mode]);

  const resolvedMood = useMemo(
    () => resolveActiveMood(calendarEvents, activeDate, manualMood, moodsEnabled),
    [calendarEvents, activeDate, manualMood, moodsEnabled],
  );

  const activePreset = resolvedMood.tag ? MOOD_PRESETS[resolvedMood.tag] : null;

  const handleModeChange = useCallback(
    async (nextMode: AcademicMode) => {
      const snapshotUser = userRef.current;
      if (snapshotUser.academic_mode === nextMode) return;

      const optimisticUser: UserDTO = {
        ...snapshotUser,
        academic_mode: nextMode,
      };

      setSaveError(null);
      setSavingMode(true);
      onUserUpdated(optimisticUser);

      try {
        const res = await api.updatePreferences({ academic_mode: nextMode });
        onUserUpdated(res.user);
      } catch (err) {
        onUserUpdated(snapshotUser);
        setSaveError(errorMessage(err));
      } finally {
        setSavingMode(false);
      }
    },
    [onUserUpdated],
  );

  const handleToggleCulturalMoods = useCallback(async () => {
    const snapshotUser = userRef.current;
    const prevPrefs = snapshotUser.preferences_json;
    const nextEnabled = !prevPrefs.enable_cultural_moods;
    const optimisticUser: UserDTO = {
      ...snapshotUser,
      preferences_json: {
        ...prevPrefs,
        enable_cultural_moods: nextEnabled,
      },
    };

    setSaveError(null);
    setSavingMoodToggle(true);
    onUserUpdated(optimisticUser);

    try {
      const res = await api.updatePreferences({
        preferences: { enable_cultural_moods: nextEnabled },
      });
      onUserUpdated(res.user);
    } catch (err) {
      onUserUpdated(snapshotUser);
      setSaveError(errorMessage(err));
    } finally {
      setSavingMoodToggle(false);
    }
  }, [onUserUpdated]);

  const springTransition = motionDisabled
    ? { duration: 0.05 }
    : { type: 'spring' as const, stiffness: 440, damping: 34, mass: 0.85 };

  return (
    <section
      className="cs-scope cs-glass-panel cs-card"
      aria-labelledby="culture-school-heading"
    >
      <div className="cs-section-head">
        <div className="cs-head-copy">
          <p className="eyebrow">Academic Vocabulary &amp; Atmosphere</p>
          <h2 id="culture-school-heading" className="cs-section-title">
            School Mode &amp; Cultural Moods
          </h2>
          <p className="cs-section-sub">
            Adapt campus terminology for college or K-12 classrooms and tune restrained seasonal
            accents.
          </p>
        </div>

        <span className="cs-mode-badge">
          {user.academic_mode === 'school' ? (
            <BookOpen size={12} aria-hidden="true" />
          ) : (
            <GraduationCap size={12} aria-hidden="true" />
          )}
          {user.academic_mode === 'school' ? 'School' : 'College'}
        </span>
      </div>

      {saveError && (
        <div className="cs-error-note" role="alert">
          Could not save preference ({saveError}). Reverted to last saved setting.
        </div>
      )}

      <div className="cs-settings-list">
        {/* 1. Academic Mode Segmented Toggle */}
        <div className="cs-setting-row cs-setting-row--stacked">
          <div className="cs-setting-header">
            <div className="cs-setting-info">
              <span className="cs-setting-label">
                {user.academic_mode === 'school' ? (
                  <BookOpen size={15} aria-hidden="true" />
                ) : (
                  <GraduationCap size={15} aria-hidden="true" />
                )}
                Academic Mode
              </span>
              <span className="cs-setting-desc">
                Switches labels across timetables, attendance math, and class spaces instantly.
              </span>
            </div>
          </div>

          <div
            className="cs-segment-group"
            role="group"
            aria-label="Academic mode"
            aria-busy={savingMode}
          >
            {MODE_OPTIONS.map((option) => {
              const active = user.academic_mode === option.mode;
              return (
                <button
                  key={option.mode}
                  type="button"
                  aria-pressed={active}
                  className="cs-segment-btn"
                  onClick={() => void handleModeChange(option.mode)}
                >
                  {active && (
                    <motion.span
                      layoutId="academic-mode-pill"
                      className="cs-segment-pill"
                      transition={springTransition}
                    />
                  )}
                  <span className="cs-segment-content">
                    {option.mode === 'school' ? (
                      <BookOpen size={14} aria-hidden="true" />
                    ) : (
                      <GraduationCap size={14} aria-hidden="true" />
                    )}
                    {option.label}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="cs-term-preview" aria-label="Adapted terminology preview">
            <div className="cs-term-pairs">
              {LABEL_ADAPTATIONS.map((pair) => (
                <span key={pair.college} className="cs-term-pair">
                  <span
                    className={
                      user.academic_mode === 'college' ? 'cs-term-active' : 'cs-term-muted'
                    }
                  >
                    {pair.college}
                  </span>
                  <ArrowRight size={11} className="cs-term-arrow" aria-hidden="true" />
                  <span
                    className={user.academic_mode === 'school' ? 'cs-term-active' : 'cs-term-muted'}
                  >
                    {pair.school}
                  </span>
                </span>
              ))}
            </div>
            <p className="cs-term-footnote">
              Active vocabulary: <strong>{activeTerms.scheduleTab}</strong> ·{' '}
              <strong>{activeTerms.teacherLabel}</strong> · <strong>{activeTerms.crLabel}</strong>
            </p>
          </div>
        </div>

        {/* 2. Cultural & Seasonal Moods Switch */}
        <div className="cs-setting-row">
          <div className="cs-setting-info">
            <span className="cs-setting-label">
              <Palette size={15} aria-hidden="true" />
              Cultural &amp; Seasonal Moods
            </span>
            <span className="cs-setting-desc">
              Subtle OKLCH hairline &amp; horizon tints synchronized with campus festivals, monsoon,
              and exam weeks.
            </span>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={moodsEnabled}
            aria-label="Cultural and Seasonal Moods"
            aria-busy={savingMoodToggle}
            className="cs-switch"
            onClick={() => void handleToggleCulturalMoods()}
          >
            <span className="cs-switch-thumb" />
          </button>
        </div>

        {/* 3. Seasonal Mood Selector (visible when enabled) */}
        {moodsEnabled && (
          <div className="cs-setting-row cs-setting-row--stacked">
            <div className="cs-setting-info">
              <span className="cs-setting-label">
                <Sparkles size={15} aria-hidden="true" />
                Seasonal Mood Selector
              </span>
              <span className="cs-setting-desc">
                Follow the campus calendar automatically or preview any seasonal atmosphere live.
              </span>
            </div>

            <div className="cs-mood-pills" role="group" aria-label="Seasonal mood preview">
              <button
                type="button"
                aria-pressed={manualMood === 'auto'}
                className="cs-mood-btn"
                onClick={() => onManualMoodChange('auto')}
              >
                {manualMood === 'auto' && (
                  <motion.span
                    layoutId="cultural-mood-pill"
                    className="cs-mood-btn-bg"
                    transition={springTransition}
                  />
                )}
                <span className="cs-mood-btn-inner">
                  <Calendar size={12} aria-hidden="true" />
                  Auto (Calendar)
                </span>
              </button>

              {CULTURAL_MOOD_ORDER.map((tag) => {
                const preset = MOOD_PRESETS[tag];
                const active = manualMood === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    className="cs-mood-btn"
                    onClick={() => onManualMoodChange(tag)}
                  >
                    {active && (
                      <motion.span
                        layoutId="cultural-mood-pill"
                        className="cs-mood-btn-bg"
                        transition={springTransition}
                      />
                    )}
                    <span className="cs-mood-btn-inner">
                      <span
                        className="cs-mood-swatch"
                        style={{ background: preset.swatchOklch }}
                        aria-hidden="true"
                      />
                      {preset.shortLabel}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="cs-mood-status">
              {activePreset ? (
                <>
                  <span
                    className="cs-mood-status-dot"
                    style={{ background: activePreset.swatchOklch }}
                    aria-hidden="true"
                  />
                  <div className="cs-mood-status-copy">
                    <span className="cs-mood-status-title">
                      {activePreset.chipLabel}
                      {resolvedMood.isManual
                        ? ' (Live Preview)'
                        : resolvedMood.sourceEventTitle
                          ? ` — ${resolvedMood.sourceEventTitle}`
                          : ''}
                    </span>
                    <span className="cs-mood-status-desc">{activePreset.description}</span>
                  </div>
                </>
              ) : (
                <div className="cs-mood-status-copy">
                  <span className="cs-mood-status-title">Calendar Auto · Standard Studio</span>
                  <span className="cs-mood-status-desc">
                    No festival or exam-week event within 7 days of {activeDate}. Select any chip
                    above to preview immediately.
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
