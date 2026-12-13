import { DEFAULT_USER_PREFERENCES } from '@smart-timetable/shared';
import { Command, History, MessagesSquare, Plus, Radio, SlidersHorizontal, Upload } from 'lucide-react';
import { motion } from 'motion/react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActiveAlarmBanner,
  AlarmsSettingsPanel,
  OfflineStatusPill,
  PwaInstallCard,
  playStudioChime,
  usePwaInstall,
  useSmartAlarms,
} from './features/alarms-pwa';
import { AttendancePanel } from './features/attendance';
import { CalendarRoutinePanel } from './features/calendar-routine';
import {
  AppShellNav,
  CrudUndoDrawer,
  DemoTimeTravelBar,
  OnboardingModal,
  RoleEntryWall,
  UndoToast,
  WeeklyBoxyGrid,
  buildSlotLabelMap,
  resolveDay,
  type DayItem,
  type NowClock,
} from './features/core-ui';
import {
  AcademicModeProvider,
  CulturalMoodChip,
  CulturalMoodLayer,
  CultureSchoolControls,
  getAcademicTerms,
  resolveActiveMood,
  type ManualMoodSetting,
} from './features/culture-school';
import { NowNextDepthDeck, type ResolvedDaySlotItem } from './features/motion-3d';
import { CampusCommandWorkspace } from './features/multi-section';
import {
  LiveChangeFeed,
  LiveStatusBroadcastDrawer,
  PendingCrQueueBanner,
  TimetableSetupModal,
  configureRealtimeOcrApi,
  useSectionLiveStream,
  type BroadcastSlotTarget,
} from './features/realtime-ocr';
import { SectionSpacesPanel } from './features/spaces-polls';
import { SolarSkyHorizon3D } from './features/viz-3d';
import {
  API_BASE_URL,
  api,
  setAuthToken,
  setSimulatedTime,
  setUnauthorizedHandler,
} from './lib/api';
import {
  buildSimulatedClock,
  demoDate,
  errorMessage,
  toDateString,
  type AppTab,
  type CalendarEventDTO,
  type SectionDTO,
  type SimulatedClock,
  type SlotOverrideDTO,
  type StudentAttendanceSummaryResponse,
  type StudentSubjectAttendanceItem,
  type SubjectDTO,
  type ThemeName,
  type TimetableSlotDTO,
  type UndoableAction,
  type UserDTO,
  type UserRole,
} from './lib/types';

const LazyAttendanceOrbital3D = lazy(() => import('./features/viz-3d/AttendanceOrbital3D'));

const TOKEN_KEY = 'st.token';
const THEME_KEY = 'st.theme';
const CAMPUS_VIEW_SPRING = { type: 'spring' as const, stiffness: 460, damping: 36, mass: 0.9 };

configureRealtimeOcrApi({ baseUrl: API_BASE_URL });

function readInitialTheme(): ThemeName {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage restriction
  }
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

function readRealClock(): NowClock {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return { date: toDateString(now), time: `${hh}:${mm}` };
}

export function App() {
  const pwa = usePwaInstall();
  const [theme, setTheme] = useState<ThemeName>(readInitialTheme);
  const [booting, setBooting] = useState(true);
  const [serverDemoMode, setServerDemoMode] = useState(true);
  const [presentationOn, setPresentationOn] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>('timetable');
  const [campusModeView, setCampusModeView] = useState<'command' | 'spaces'>('command');
  const [manualMood, setManualMood] = useState<ManualMoodSetting>('auto');

  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  });
  const [user, setUser] = useState<UserDTO | null>(null);

  const [simClock, setSimClock] = useState<SimulatedClock | null>(null);
  const [realClock, setRealClock] = useState<NowClock>(readRealClock);

  const [sections, setSections] = useState<SectionDTO[]>([]);
  const [activeSectionId, setActiveSectionId] = useState<string>('');
  const [labBatchFilter, setLabBatchFilter] = useState<string>('ALL');
  const [subjects, setSubjects] = useState<SubjectDTO[]>([]);
  const [slots, setSlots] = useState<TimetableSlotDTO[]>([]);
  const [overrides, setOverrides] = useState<SlotOverrideDTO[]>([]);
  const [teachers, setTeachers] = useState<UserDTO[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventDTO[]>([]);
  const [studentAttendance, setStudentAttendance] = useState<StudentAttendanceSummaryResponse | null>(null);
  const [v2RefreshNonce, setV2RefreshNonce] = useState(0);

  const [onboardOpen, setOnboardOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [broadcastSlot, setBroadcastSlot] = useState<BroadcastSlotTarget | null>(null);
  const [crudState, setCrudState] = useState<{
    open: boolean;
    tab: 'slot' | 'section' | 'history';
    editingSlot: TimetableSlotDTO | null;
  }>({ open: false, tab: 'slot', editingSlot: null });
  const [undoToast, setUndoToast] = useState<UndoableAction | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [switchingRole, setSwitchingRole] = useState(false);

  const prefs = useMemo(
    () => ({ ...DEFAULT_USER_PREFERENCES, ...(user?.preferences_json ?? {}) }),
    [user?.preferences_json],
  );
  const terms = useMemo(
    () => getAcademicTerms(user?.academic_mode ?? 'college'),
    [user?.academic_mode],
  );
  const microAudioRef = useRef(prefs.enable_micro_audio);
  useEffect(() => {
    microAudioRef.current = prefs.enable_micro_audio;
  }, [prefs.enable_micro_audio]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    if (prefs.reduced_motion) {
      document.documentElement.setAttribute('data-reduced-motion', 'true');
    } else {
      document.documentElement.removeAttribute('data-reduced-motion');
    }
  }, [prefs.reduced_motion]);

  useEffect(() => {
    const id = window.setInterval(() => setRealClock(readRealClock()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setAuthToken(token);
  }, [token]);

  useEffect(() => {
    setSimulatedTime(simClock ? simClock.iso : null);
  }, [simClock]);

  const clearSession = useCallback(() => {
    setToken(null);
    setUser(null);
    setAuthToken(null);
    setSimClock(null);
    setSimulatedTime(null);
    setStudentAttendance(null);
    setCalendarEvents([]);
    setActiveTab('timetable');
    setManualMood('auto');
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      let initialToken: string | null = null;
      try {
        initialToken = localStorage.getItem(TOKEN_KEY);
      } catch {
        initialToken = null;
      }
      try {
        const health = await api.health();
        if (cancelled) return;
        setServerDemoMode(health.demo_mode);
        setPresentationOn(health.demo_mode);
        if (health.demo_mode) {
          setSimClock(buildSimulatedClock('10:42', demoDate()));
        }
        if (initialToken) {
          const me = await api.me(initialToken);
          if (cancelled) return;
          setUser(me.user);
          setServerDemoMode(me.demo_mode);
          setPresentationOn(me.demo_mode);
        }
      } catch {
        if (!cancelled && initialToken) clearSession();
      } finally {
        if (!cancelled) setBooting(false);
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, [clearSession]);

  const activeClock: NowClock = useMemo(
    () => (simClock ? { date: simClock.date, time: simClock.time } : realClock),
    [simClock, realClock],
  );

  const loadSections = useCallback(async () => {
    const res = await api.listSections();
    setSections(res.sections);
    setActiveSectionId((prev) => {
      if (prev && res.sections.some((s) => s.id === prev)) return prev;
      if (user?.section_id && res.sections.some((s) => s.id === user.section_id)) return user.section_id;
      return res.sections[0]?.id ?? '';
    });
  }, [user?.section_id]);

  const loadStudentAttendance = useCallback(async () => {
    if (!user || !token || (user.role !== 'student' && user.role !== 'cr')) {
      setStudentAttendance(null);
      return;
    }
    try {
      const summary = await api.studentAttendanceSummary(user.id);
      setStudentAttendance(summary);
    } catch {
      setStudentAttendance(null);
    }
  }, [user, token]);

  const loadSectionData = useCallback(
    async (secId: string) => {
      if (!secId || !token) return;
      try {
        const [subRes, slotRes, ovRes, calRes] = await Promise.all([
          api.listSubjects({ section_id: secId }),
          api.listSlots({ section_id: secId }),
          api.listOverrides({ section_id: secId }),
          api.listCalendarEvents({ section_id: secId }).catch(() => ({ events: [] as CalendarEventDTO[] })),
        ]);
        setSubjects(subRes.subjects);
        setSlots(slotRes.slots);
        setOverrides(ovRes.overrides);
        setCalendarEvents(calRes.events);

        if (user?.role === 'teacher' || user?.role === 'admin') {
          try {
            const tRes = await api.listUsers({ role: 'teacher' });
            setTeachers(tRes.users);
          } catch {
            setTeachers([]);
          }
        } else {
          setTeachers([]);
        }
      } catch (err) {
        setBannerError(errorMessage(err));
      }
    },
    [token, user?.role],
  );

  useEffect(() => {
    if (!user || !token) return;
    setLabBatchFilter(user.role === 'student' || user.role === 'cr' ? user.lab_batch || 'ALL' : 'ALL');
    void loadSections();
    void loadStudentAttendance();
  }, [user, token, loadSections, loadStudentAttendance]);

  useEffect(() => {
    if (user && token && activeSectionId) {
      void loadSectionData(activeSectionId);
    }
  }, [user, token, activeSectionId, loadSectionData]);

  const handleLiveEvent = useCallback(
    (evt: { type: string }) => {
      if (evt.type === 'connected') return;
      if (activeSectionId) {
        void loadSectionData(activeSectionId);
      }
      if (evt.type === 'audit.undone') {
        void loadSections();
      }
      void loadStudentAttendance();
      setV2RefreshNonce((n) => n + 1);
      playStudioChime('live_update', microAudioRef.current);
    },
    [activeSectionId, loadSectionData, loadSections, loadStudentAttendance],
  );

  const { status: liveStatus } = useSectionLiveStream({
    sectionId: user ? activeSectionId : null,
    token,
    apiBaseUrl: API_BASE_URL,
    onEvent: handleLiveEvent,
  });

  function handleAuthenticated(result: { token: string; user: UserDTO; demoMode: boolean }) {
    setBannerError(null);
    try {
      localStorage.setItem(TOKEN_KEY, result.token);
    } catch {
      // ignore
    }
    setAuthToken(result.token);
    setToken(result.token);
    setUser(result.user);
    setServerDemoMode(result.demoMode);
    setPresentationOn(result.demoMode);
    if (result.demoMode && !simClock) {
      setSimClock(buildSimulatedClock('10:42', demoDate()));
    }
    setActiveSectionId(result.user.section_id ?? '');
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    clearSession();
  }

  async function handleSwitchRole(role: UserRole) {
    setSwitchingRole(true);
    setBannerError(null);
    try {
      const res = await api.switchRole({ role });
      try {
        localStorage.setItem(TOKEN_KEY, res.token);
      } catch {
        // ignore
      }
      setAuthToken(res.token);
      setToken(res.token);
      setUser(res.user);
      if (res.user.section_id) setActiveSectionId(res.user.section_id);
      setV2RefreshNonce((n) => n + 1);
    } catch (err) {
      setBannerError(errorMessage(err));
    } finally {
      setSwitchingRole(false);
    }
  }

  async function handleResetDemo() {
    setSwitchingRole(true);
    setBannerError(null);
    try {
      const res = await api.resetDemo();
      try {
        localStorage.setItem(TOKEN_KEY, res.token);
      } catch {
        // ignore
      }
      setAuthToken(res.token);
      setToken(res.token);
      setUser(res.user);
      setSimClock(buildSimulatedClock('10:42', demoDate()));
      setUndoToast(null);
      setManualMood('auto');
      await loadSections();
      if (res.user.section_id) {
        setActiveSectionId(res.user.section_id);
        await loadSectionData(res.user.section_id);
      }
      await loadStudentAttendance();
      setV2RefreshNonce((n) => n + 1);
    } catch (err) {
      setBannerError(errorMessage(err));
    } finally {
      setSwitchingRole(false);
    }
  }

  async function handleUndo(actionId: string) {
    try {
      await api.undoAction(actionId);
      setUndoToast(null);
      playStudioChime('undo', prefs.enable_micro_audio);
      await loadSections();
      if (activeSectionId) await loadSectionData(activeSectionId);
      await loadStudentAttendance();
      setV2RefreshNonce((n) => n + 1);
    } catch (err) {
      setBannerError(errorMessage(err));
    }
  }

  const activeSection = useMemo(
    () => sections.find((s) => s.id === activeSectionId) ?? null,
    [sections, activeSectionId],
  );

  const teacherNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of teachers) map.set(t.id, t.name);
    if (user?.role === 'teacher') map.set(user.id, user.name);
    return map;
  }, [teachers, user]);

  const todayItems = useMemo(() => {
    if (!activeSectionId) return [];
    return resolveDay({
      sectionId: activeSectionId,
      date: activeClock.date,
      slots,
      subjects,
      overrides,
      teacherNames,
      labBatch: terms.showLabBatches ? labBatchFilter : 'ALL',
      now: activeClock,
    });
  }, [activeSectionId, activeClock, slots, subjects, overrides, teacherNames, labBatchFilter, terms.showLabBatches]);

  const deckSlots: ResolvedDaySlotItem[] = useMemo(() => todayItems, [todayItems]);
  const slotLabelMap = useMemo(() => buildSlotLabelMap(slots, subjects), [slots, subjects]);

  const todayOverrides = useMemo(
    () => overrides.filter((o) => o.target_date === activeClock.date),
    [overrides, activeClock.date],
  );

  const pendingCrCount = useMemo(
    () => todayOverrides.filter((o) => o.verification_state === 'pending_teacher_ack').length,
    [todayOverrides],
  );

  const attendanceBySubject = useMemo(() => {
    if (!studentAttendance) return undefined;
    const map: Record<string, StudentSubjectAttendanceItem> = {};
    for (const item of studentAttendance.subjects) {
      map[item.subject_id] = item;
    }
    return map;
  }, [studentAttendance]);

  const resolvedMood = useMemo(
    () =>
      resolveActiveMood(
        calendarEvents,
        activeClock.date,
        manualMood,
        Boolean(user && prefs.enable_cultural_moods),
      ),
    [calendarEvents, activeClock.date, manualMood, user, prefs.enable_cultural_moods],
  );

  const {
    alarms,
    dismissAlarm,
    snoozeAlarm,
    dismissAutoMuted,
    dismissedAutoMutedIds,
  } = useSmartAlarms({
    user,
    sectionId: activeSectionId,
    date: activeClock.date,
    currentTimeHHMM: activeClock.time,
    slots,
    subjects,
    overrides,
    holidays: calendarEvents,
    enabled: Boolean(user && token) && prefs.alarms_enabled,
    microAudioEnabled: prefs.enable_micro_audio,
    leadMinutes: prefs.alarm_lead_minutes,
  });

  function openBroadcastForItem(item: DayItem) {
    if (!item.slotDbId) return;
    setBroadcastSlot({
      id: item.slotDbId,
      subject_id: item.subjectId,
      subject_name: item.subjectName,
      start_time: item.baseStart,
      end_time: item.baseEnd,
      room: item.room,
      section_id: item.sectionId,
    });
  }

  function openBroadcastFromDeck(slot: ResolvedDaySlotItem) {
    const match = todayItems.find((i) => i.slotId === slot.slotId);
    if (match) openBroadcastForItem(match);
  }

  async function handleQuickDeleteSlot(slot: TimetableSlotDTO) {
    try {
      const res = await api.deleteSlot(slot.id);
      setUndoToast({ actionId: res.action_id, label: 'Deleted class slot' });
      if (activeSectionId) await loadSectionData(activeSectionId);
    } catch (err) {
      setBannerError(errorMessage(err));
    }
  }

  const solarBackdrop = (
    <>
      <SolarSkyHorizon3D
        timeHHMM={activeClock.time}
        theme={theme}
        enabled={prefs.enable_3d_orb}
        reducedMotion={prefs.reduced_motion}
      />
      <CulturalMoodLayer activeTag={resolvedMood.tag} reducedMotion={prefs.reduced_motion} />
    </>
  );

  if (booting) {
    return (
      <>
        {solarBackdrop}
        <main className="shell-stage" style={{ display: 'grid', placeItems: 'center', color: 'var(--ink-muted)' }}>
          <p className="mono">Loading schedule…</p>
        </main>
      </>
    );
  }

  if (!user || !token) {
    return (
      <>
        {solarBackdrop}
        <RoleEntryWall
          demoMode={serverDemoMode}
          onAuthenticated={handleAuthenticated}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        />
      </>
    );
  }

  const canBroadcast = user.role === 'cr' || user.role === 'teacher' || user.role === 'admin';
  const canEditCrud = user.role === 'teacher' || user.role === 'admin';
  const canCommitOfficialSection =
    user.role === 'admin' ||
    user.role === 'teacher' ||
    (user.role === 'cr' && user.section_id === activeSectionId) ||
    (user.role === 'student' && user.section_id === activeSectionId && slots.length === 0);
  const canSeedTimetable = true; // Student, CR, Teacher, and Admin all have PDF/PNG timetable upload access

  const firstLiveOrNext =
    todayItems.find((i) => i.slotDbId && i.status !== 'completed') ??
    todayItems.find((i) => i.slotDbId);

  const isPrivilegedCampus = user.role === 'teacher' || user.role === 'admin';

  return (
    <AcademicModeProvider mode={user.academic_mode}>
      {solarBackdrop}

      <div className="shell-stage">
        <AppShellNav
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          sections={sections}
          activeSectionId={activeSectionId}
          onSelectSection={setActiveSectionId}
          user={user}
          liveStatus={liveStatus}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onOpenOnboarding={() => setOnboardOpen(true)}
          onOpenSetup={canSeedTimetable ? () => setSetupOpen(true) : undefined}
          onOpenCrud={() =>
            setCrudState({ open: true, tab: canEditCrud ? 'slot' : 'history', editingSlot: null })
          }
          onLogout={() => void handleLogout()}
          canEdit={canEditCrud}
          pendingCount={user.role === 'teacher' || user.role === 'admin' ? pendingCrCount : 0}
          academicMode={user.academic_mode}
        />

        <main className="shell-container shell-main">
          {bannerError ? (
            <div
              role="alert"
              className="glass-panel"
              style={{
                padding: '0.8rem 1.1rem',
                borderColor: 'var(--danger)',
                background: 'var(--cancelled-soft)',
                color: 'var(--cancelled-ink)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.75rem',
              }}
            >
              <span style={{ fontSize: '0.88rem' }}>{bannerError}</span>
              <button type="button" className="btn btn-sm" onClick={() => setBannerError(null)}>
                Dismiss
              </button>
            </div>
          ) : null}

          <OfflineStatusPill isOnline={pwa.isOnline} />

          {resolvedMood.tag ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start' }}>
              <CulturalMoodChip
                tag={resolvedMood.tag}
                sourceEventTitle={resolvedMood.sourceEventTitle}
                isManual={resolvedMood.isManual}
                onDismiss={() => setManualMood('off')}
                onOpenSettings={() => setActiveTab('settings')}
              />
            </div>
          ) : null}

          <ActiveAlarmBanner
            alarms={alarms}
            enabled={prefs.alarms_enabled}
            onDismissAlarm={dismissAlarm}
            onSnoozeAlarm={snoozeAlarm}
            dismissedAutoMutedIds={dismissedAutoMutedIds}
            onDismissAutoMuted={dismissAutoMuted}
          />

          {activeTab === 'timetable' ? (
            <>
              <PendingCrQueueBanner
                overrides={todayOverrides}
                slotLabelMap={slotLabelMap}
                actorRole={user.role}
                token={token}
                onResolved={(actionId) => {
                  if (actionId) setUndoToast({ actionId, label: 'Updated CR override status' });
                  if (activeSectionId) void loadSectionData(activeSectionId);
                }}
              />

              {/* Compact workspace action strip */}
              {(canSeedTimetable || canBroadcast || canEditCrud || (serverDemoMode && !presentationOn)) ? (
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.75rem',
                  }}
                >
                  <div>
                    <p className="eyebrow">
                      {activeSection ? terms.formatSection(activeSection.code) : terms.section} · {activeClock.date} · {activeClock.time}
                    </p>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.45rem' }}>
                    {canSeedTimetable ? (
                      <button
                        type="button"
                        className={`btn btn-sm ${canBroadcast ? '' : 'btn-primary'}`}
                        onClick={() => setSetupOpen(true)}
                      >
                        <Upload size={14} aria-hidden />
                        Upload Timetable (PDF / PNG)
                      </button>
                    ) : null}

                    {canBroadcast && firstLiveOrNext ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => openBroadcastForItem(firstLiveOrNext)}
                      >
                        <Radio size={14} aria-hidden />
                        Broadcast Status
                      </button>
                    ) : null}

                    {canEditCrud ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setCrudState({ open: true, tab: 'slot', editingSlot: null })}
                        >
                          <Plus size={14} aria-hidden />
                          Add Slot
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setCrudState({ open: true, tab: 'history', editingSlot: null })}
                        >
                          <History size={14} aria-hidden />
                          History
                        </button>
                      </>
                    ) : null}

                    {serverDemoMode && !presentationOn ? (
                      <button type="button" className="btn btn-sm" onClick={() => setPresentationOn(true)}>
                        <SlidersHorizontal size={14} aria-hidden />
                        Demo
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Borderless 3D Now & Next Focus Stage */}
              <NowNextDepthDeck
                slots={deckSlots}
                sectionCode={activeSection ? terms.formatSection(activeSection.code) : terms.section.toUpperCase()}
                currentTimeLabel={`${activeClock.date} · ${activeClock.time}`}
                onSelectSlot={canBroadcast ? openBroadcastFromDeck : undefined}
                onActionClick={canBroadcast ? openBroadcastFromDeck : undefined}
              />

              <WeeklyBoxyGrid
                sectionId={activeSectionId}
                slots={slots}
                subjects={subjects}
                overrides={overrides}
                teacherNames={teacherNames}
                labBatch={labBatchFilter}
                availableBatches={activeSection?.batches ?? ['B1', 'B2']}
                onChangeBatch={setLabBatchFilter}
                now={activeClock}
                actorRole={user.role}
                onSelectItem={canBroadcast ? openBroadcastForItem : undefined}
                onBroadcastItem={canBroadcast ? openBroadcastForItem : undefined}
                onEditSlot={(s) => setCrudState({ open: true, tab: 'slot', editingSlot: s })}
                onDeleteSlot={(s) => void handleQuickDeleteSlot(s)}
                attendanceBySubject={attendanceBySubject}
                onInspectSubject={
                  user.role === 'student' || user.role === 'cr'
                    ? () => setActiveTab('attendance')
                    : undefined
                }
              />

              <section className="glass-panel" style={{ padding: '1.25rem 1.35rem' }}>
                <LiveChangeFeed
                  overrides={todayOverrides}
                  slotLabelMap={slotLabelMap}
                  liveStatus={liveStatus}
                  actorRole={user.role}
                  token={token}
                  onRefresh={() => {
                    if (activeSectionId) void loadSectionData(activeSectionId);
                  }}
                />
              </section>
            </>
          ) : null}

          {activeTab === 'attendance' ? (
            <AttendancePanel
              user={user}
              section={activeSection}
              subjects={subjects}
              todayDate={activeClock.date}
              refreshNonce={v2RefreshNonce}
              reducedMotion={prefs.reduced_motion}
              onActionUndoable={(action) => setUndoToast(action)}
              onAttendanceMutated={() => {
                void loadStudentAttendance();
                setV2RefreshNonce((n) => n + 1);
              }}
              render3DViz={({ subjects: attSubs, threshold, selectedSubjectId, onSelectSubject }) => (
                <Suspense
                  fallback={
                    <div className="glass-panel" style={{ padding: '2rem', textAlign: 'center' }}>
                      Loading 3D Health Model…
                    </div>
                  }
                >
                  <LazyAttendanceOrbital3D
                    subjects={attSubs}
                    threshold={threshold}
                    enabled={prefs.enable_3d_orb}
                    reducedMotion={prefs.reduced_motion}
                    selectedSubjectId={selectedSubjectId}
                    onSelectSubject={onSelectSubject}
                    theme={theme}
                  />
                </Suspense>
              )}
            />
          ) : null}

          {activeTab === 'calendar' ? (
            <CalendarRoutinePanel
              user={user}
              section={activeSection}
              activeDate={activeClock.date}
              refreshNonce={v2RefreshNonce}
              onActionUndoable={(action) => setUndoToast(action)}
              onCalendarMutated={() => {
                if (activeSectionId) void loadSectionData(activeSectionId);
                setV2RefreshNonce((n) => n + 1);
              }}
            />
          ) : null}

          {activeTab === 'campus' ? (
            isPrivilegedCampus ? (
              <div style={{ display: 'grid', gap: '1.25rem' }}>
                <div className="cui-campus-bar">
                  <div>
                    <p className="eyebrow">
                      {user.role === 'admin' ? 'Campus Operations & Spaces' : 'Faculty Command & Spaces'}
                    </p>
                  </div>
                  <div className="cui-campus-switch" role="tablist" aria-label="Campus workspace mode">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={campusModeView === 'command'}
                      data-active={campusModeView === 'command'}
                      className="cui-campus-switch-btn"
                      onClick={() => setCampusModeView('command')}
                    >
                      {campusModeView === 'command' ? (
                        <motion.span
                          layoutId="campus-view-pill"
                          className="cui-nav-tab-pill"
                          transition={CAMPUS_VIEW_SPRING}
                          aria-hidden
                        />
                      ) : null}
                      <span className="cui-nav-tab-label">
                        <Command size={14} aria-hidden />
                        <span>Command Center</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      role="tab"
                      aria-selected={campusModeView === 'spaces'}
                      data-active={campusModeView === 'spaces'}
                      className="cui-campus-switch-btn"
                      onClick={() => setCampusModeView('spaces')}
                    >
                      {campusModeView === 'spaces' ? (
                        <motion.span
                          layoutId="campus-view-pill"
                          className="cui-nav-tab-pill"
                          transition={CAMPUS_VIEW_SPRING}
                          aria-hidden
                        />
                      ) : null}
                      <span className="cui-nav-tab-label">
                        <MessagesSquare size={14} aria-hidden />
                        <span>{terms.campusTab}</span>
                      </span>
                    </button>
                  </div>
                </div>

                {campusModeView === 'command' ? (
                  <CampusCommandWorkspace
                    user={user}
                    sections={sections}
                    activeDate={activeClock.date}
                    refreshNonce={v2RefreshNonce}
                    onActionRecorded={(action) => setUndoToast(action)}
                    onSectionsChanged={loadSections}
                    onMutated={() => {
                      if (activeSectionId) void loadSectionData(activeSectionId);
                      setV2RefreshNonce((n) => n + 1);
                    }}
                  />
                ) : (
                  <SectionSpacesPanel
                    user={user}
                    section={activeSection}
                    activeDate={activeClock.date}
                    refreshNonce={v2RefreshNonce}
                    academicMode={user.academic_mode}
                    onActionRecorded={(action) => setUndoToast(action)}
                  />
                )}
              </div>
            ) : (
              <SectionSpacesPanel
                user={user}
                section={activeSection}
                activeDate={activeClock.date}
                refreshNonce={v2RefreshNonce}
                academicMode={user.academic_mode}
                onActionRecorded={(action) => setUndoToast(action)}
              />
            )
          ) : null}

          {activeTab === 'settings' ? (
            <div style={{ display: 'grid', gap: '1.5rem' }}>
              <AlarmsSettingsPanel
                user={user}
                alarms={alarms}
                theme={theme}
                onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                onPreferencesUpdated={(updatedUser) => setUser(updatedUser)}
                onDismissAlarm={dismissAlarm}
                onSnoozeAlarm={snoozeAlarm}
                onOpenOnboarding={() => setOnboardOpen(true)}
              />
              <CultureSchoolControls
                user={user}
                calendarEvents={calendarEvents}
                activeDate={activeClock.date}
                manualMood={manualMood === 'off' ? 'auto' : manualMood}
                onManualMoodChange={(m) => setManualMood(m)}
                onUserUpdated={(updatedUser) => {
                  setUser(updatedUser);
                  if (updatedUser.preferences_json.enable_cultural_moods && manualMood === 'off') {
                    setManualMood('auto');
                  }
                }}
              />
              <PwaInstallCard pwa={pwa} />
            </div>
          ) : null}
        </main>
      </div>

      {serverDemoMode && presentationOn ? (
        <DemoTimeTravelBar
          currentRole={user.role}
          userName={user.name}
          simClock={simClock}
          busy={switchingRole}
          onSwitchRole={(r) => void handleSwitchRole(r)}
          onChangeClock={setSimClock}
          onResetDemo={() => void handleResetDemo()}
          onExitPresentation={() => {
            setPresentationOn(false);
            setSimClock(null);
          }}
        />
      ) : null}

      <OnboardingModal
        isOpen={onboardOpen}
        onClose={() => setOnboardOpen(false)}
        user={user}
        sections={sections}
        onSaved={(updated) => {
          setUser(updated);
          if (updated.section_id) setActiveSectionId(updated.section_id);
          setLabBatchFilter(updated.lab_batch || 'ALL');
          void loadStudentAttendance();
        }}
      />

      <TimetableSetupModal
        isOpen={setupOpen}
        onClose={() => setSetupOpen(false)}
        sectionId={activeSectionId}
        sectionCode={activeSection?.code ?? ''}
        subjects={subjects.map((s) => ({
          id: s.id,
          code: s.code,
          name: s.name,
          teacher_id: s.teacher_id,
          session_type: s.session_type,
        }))}
        teachers={teachers.map((t) => ({ id: t.id, name: t.name }))}
        batches={activeSection?.batches ?? ['B1', 'B2']}
        canSeed={canSeedTimetable}
        actorRole={user.role}
        studentPersonalImport={!canCommitOfficialSection}
        defaultToUpload
        token={token}
        simulatedTime={simClock?.iso ?? null}
        onCommitted={({ count, actionIds, section: importedSection, user: importedUser }) => {
          if (actionIds?.[0]) {
            setUndoToast({
              actionId: actionIds[0],
              label: importedSection
                ? `Imported ${count} slot(s) into ${importedSection.code}`
                : `Added ${count} timetable slot(s)`,
            });
          }
          if (importedUser && typeof importedUser === 'object') {
            setUser(importedUser as UserDTO);
          }
          if (importedSection) {
            void loadSections().then(() => {
              setActiveSectionId(importedSection.id);
              void loadSectionData(importedSection.id);
            });
          } else if (activeSectionId) {
            void loadSectionData(activeSectionId);
          }
        }}
      />

      {canBroadcast ? (
        <LiveStatusBroadcastDrawer
          isOpen={broadcastSlot !== null}
          onClose={() => setBroadcastSlot(null)}
          slot={broadcastSlot}
          targetDate={activeClock.date}
          actorRole={user.role as 'cr' | 'teacher' | 'admin'}
          token={token}
          simulatedTime={simClock?.iso ?? null}
          onBroadcastSuccess={({ actionId, verificationState }) => {
            if (actionId) {
              setUndoToast({
                actionId,
                label:
                  verificationState === 'pending_teacher_ack'
                    ? 'Posted update (pending teacher ack)'
                    : 'Broadcasted verified status',
              });
            }
            if (activeSectionId) void loadSectionData(activeSectionId);
          }}
        />
      ) : null}

      <CrudUndoDrawer
        isOpen={crudState.open}
        initialTab={crudState.tab}
        editingSlot={crudState.editingSlot}
        onClose={() => setCrudState((s) => ({ ...s, open: false, editingSlot: null }))}
        actorRole={user.role}
        activeSection={activeSection}
        sections={sections}
        subjects={subjects}
        teachers={teachers}
        onMutated={async (undo) => {
          if (undo) setUndoToast(undo);
          await loadSections();
          if (activeSectionId) await loadSectionData(activeSectionId);
        }}
      />

      <UndoToast action={undoToast} onUndo={handleUndo} onDismiss={() => setUndoToast(null)} />
    </AcademicModeProvider>
  );
}
