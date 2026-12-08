import {
  CalendarPlus,
  History,
  LogOut,
  Moon,
  SlidersHorizontal,
  Sun,
  UserCog,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
import { NowNextDepthDeck, type ResolvedDaySlotItem } from './features/motion-3d';
import {
  LiveChangeFeed,
  LiveStatusBroadcastDrawer,
  PendingCrQueueBanner,
  TimetableSetupModal,
  configureRealtimeOcrApi,
  useSectionLiveStream,
  type BroadcastSlotTarget,
} from './features/realtime-ocr';
import {
  API_BASE_URL,
  api,
  setAuthToken,
  setSimulatedTime,
  setUnauthorizedHandler,
} from './lib/api';
import {
  ROLE_LABEL,
  buildSimulatedClock,
  demoDate,
  errorMessage,
  toDateString,
  type SectionDTO,
  type SimulatedClock,
  type SlotOverrideDTO,
  type SubjectDTO,
  type ThemeName,
  type TimetableSlotDTO,
  type UndoableAction,
  type UserDTO,
  type UserRole,
} from './lib/types';

const TOKEN_KEY = 'st.token';
const THEME_KEY = 'st.theme';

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
  const [theme, setTheme] = useState<ThemeName>(readInitialTheme);
  const [booting, setBooting] = useState(true);
  const [serverDemoMode, setServerDemoMode] = useState(true);
  const [presentationOn, setPresentationOn] = useState(false);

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

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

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

  const loadSectionData = useCallback(
    async (secId: string) => {
      if (!secId || !token) return;
      try {
        const [subRes, slotRes, ovRes] = await Promise.all([
          api.listSubjects({ section_id: secId }),
          api.listSlots({ section_id: secId }),
          api.listOverrides({ section_id: secId }),
        ]);
        setSubjects(subRes.subjects);
        setSlots(slotRes.slots);
        setOverrides(ovRes.overrides);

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
  }, [user, token, loadSections]);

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
    },
    [activeSectionId, loadSectionData, loadSections],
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
      await loadSections();
      if (res.user.section_id) {
        setActiveSectionId(res.user.section_id);
        await loadSectionData(res.user.section_id);
      }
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
      await loadSections();
      if (activeSectionId) await loadSectionData(activeSectionId);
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
      labBatch: labBatchFilter,
      now: activeClock,
    });
  }, [activeSectionId, activeClock, slots, subjects, overrides, teacherNames, labBatchFilter]);

  const deckSlots: ResolvedDaySlotItem[] = useMemo(() => todayItems, [todayItems]);
  const slotLabelMap = useMemo(() => buildSlotLabelMap(slots, subjects), [slots, subjects]);

  const todayOverrides = useMemo(
    () => overrides.filter((o) => o.target_date === activeClock.date),
    [overrides, activeClock.date],
  );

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

  if (booting) {
    return (
      <main style={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', color: 'var(--ink-muted)' }}>
        <p className="mono">Loading schedule…</p>
      </main>
    );
  }

  if (!user || !token) {
    return (
      <RoleEntryWall
        demoMode={serverDemoMode}
        onAuthenticated={handleAuthenticated}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
      />
    );
  }

  const canBroadcast = user.role === 'cr' || user.role === 'teacher' || user.role === 'admin';
  const canEditCrud = user.role === 'teacher' || user.role === 'admin';
  const canSeedTimetable =
    user.role === 'admin' ||
    user.role === 'teacher' ||
    (user.role === 'cr' && user.section_id === activeSectionId) ||
    (user.role === 'student' && user.section_id === activeSectionId && slots.length === 0);

  return (
    <div style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column' }}>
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

      <header
        style={{
          borderBottom: '1px solid var(--line)',
          background: 'var(--surface)',
          padding: '0.8rem 1rem',
        }}
      >
        <div
          style={{
            maxWidth: '84rem',
            margin: '0 auto',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap' }}>
            <div>
              <p className="eyebrow">Smart Timetable</p>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.15rem' }}>
                <label className="sr-only" htmlFor="active-section-select">
                  Section
                </label>
                <select
                  id="active-section-select"
                  className="field mono"
                  style={{ width: 'auto', minHeight: '2rem', fontWeight: 700, padding: '0 0.65rem' }}
                  value={activeSectionId}
                  onChange={(e) => setActiveSectionId(e.target.value)}
                >
                  {sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code}
                    </option>
                  ))}
                </select>
                <span className="badge">{ROLE_LABEL[user.role]}</span>
                {user.roll_number ? (
                  <span className="mono" style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                    {user.roll_number}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            {user.role === 'student' || user.role === 'cr' ? (
              <button type="button" className="btn btn-sm" onClick={() => setOnboardOpen(true)}>
                <UserCog size={14} aria-hidden />
                Section & Roll
              </button>
            ) : null}

            {canSeedTimetable ? (
              <button type="button" className="btn btn-sm" onClick={() => setSetupOpen(true)}>
                <CalendarPlus size={14} aria-hidden />
                Timetable Setup
              </button>
            ) : null}

            {canEditCrud ? (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => setCrudState({ open: true, tab: 'slot', editingSlot: null })}
                >
                  Add Slot
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setCrudState({ open: true, tab: 'history', editingSlot: null })}
                >
                  <History size={14} aria-hidden />
                  Undo History
                </button>
              </>
            ) : null}

            {serverDemoMode && !presentationOn ? (
              <button type="button" className="btn btn-sm" onClick={() => setPresentationOn(true)}>
                <SlidersHorizontal size={14} aria-hidden />
                Demo Bar
              </button>
            ) : null}

            <button
              type="button"
              className="btn btn-sm btn-icon"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Warm Paper Light' : 'Charcoal Dark'}
            >
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            </button>

            <button
              type="button"
              className="btn btn-sm btn-quiet"
              onClick={() => void handleLogout()}
              title="Sign out"
            >
              <LogOut size={14} aria-hidden />
              Exit
            </button>
          </div>
        </div>
      </header>

      <main
        style={{
          flex: 1,
          maxWidth: '84rem',
          width: '100%',
          margin: '0 auto',
          padding: '1.25rem 1rem 3rem',
          display: 'grid',
          gap: '1.5rem',
          alignContent: 'start',
        }}
      >
        {bannerError ? (
          <div
            role="alert"
            className="card"
            style={{
              padding: '0.75rem 1rem',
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

        <NowNextDepthDeck
          slots={deckSlots}
          sectionCode={activeSection?.code ?? 'SECTION'}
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
        />

        <section className="card" style={{ padding: '1rem 1.15rem' }}>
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
      </main>

      <OnboardingModal
        isOpen={onboardOpen}
        onClose={() => setOnboardOpen(false)}
        user={user}
        sections={sections}
        onSaved={(updated) => {
          setUser(updated);
          if (updated.section_id) setActiveSectionId(updated.section_id);
          setLabBatchFilter(updated.lab_batch || 'ALL');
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
        token={token}
        simulatedTime={simClock?.iso ?? null}
        onCommitted={({ count, actionIds }) => {
          if (actionIds?.[0]) {
            setUndoToast({ actionId: actionIds[0], label: `Added ${count} timetable slot(s)` });
          }
          if (activeSectionId) void loadSectionData(activeSectionId);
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
    </div>
  );
}
