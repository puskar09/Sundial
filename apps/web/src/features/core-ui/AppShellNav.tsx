import {
  CalendarDays,
  CalendarPlus,
  CheckSquare,
  Clock,
  History,
  LayoutGrid,
  LogOut,
  Moon,
  Settings,
  SlidersHorizontal,
  Sun,
  UserRound,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ROLE_LABEL,
  type AcademicMode,
  type AppTab,
  type LiveStreamStatus,
  type SectionDTO,
  type ThemeName,
  type UserDTO,
} from '../../lib/types';
import { getAcademicTerms, useAcademicTerms } from '../culture-school';
import { SundialMark } from './SundialMark';

export interface AppShellNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  sections: SectionDTO[];
  activeSectionId: string;
  onSelectSection: (id: string) => void;
  user: UserDTO;
  liveStatus: LiveStreamStatus;
  theme: ThemeName;
  onToggleTheme: () => void;
  onOpenOnboarding: () => void;
  onOpenSetup?: () => void;
  onOpenCrud?: () => void;
  onLogout: () => void;
  canEdit: boolean;
  pendingCount?: number;
  academicMode?: AcademicMode;
}

const TAB_SPRING = { type: 'spring' as const, stiffness: 460, damping: 36, mass: 0.9 };

const STATUS_LABEL: Record<LiveStreamStatus, string> = {
  live: 'Live',
  connecting: 'Sync…',
  reconnecting: 'Retry…',
  idle: 'Idle',
};

export function AppShellNav({
  activeTab,
  onSelectTab,
  sections,
  activeSectionId,
  onSelectSection,
  user,
  liveStatus,
  theme,
  onToggleTheme,
  onOpenOnboarding,
  onOpenSetup,
  onOpenCrud,
  onLogout,
  canEdit,
  pendingCount = 0,
  academicMode,
}: AppShellNavProps) {
  const [accountOpen, setAccountOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const contextTerms = useAcademicTerms();
  const terms = academicMode ? getAcademicTerms(academicMode) : contextTerms;

  useEffect(() => {
    if (!accountOpen) return undefined;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [accountOpen]);

  const desktopTabs = useMemo<ReadonlyArray<{ id: AppTab; label: string; icon: typeof Clock }>>(() => {
    const campusLabel =
      user.role === 'admin'
        ? 'Campus'
        : user.role === 'teacher'
          ? 'Command'
          : terms.campusTab;
    return [
      { id: 'timetable', label: terms.scheduleTab, icon: Clock },
      { id: 'attendance', label: 'Attendance', icon: CheckSquare },
      { id: 'calendar', label: 'Calendar', icon: CalendarDays },
      { id: 'campus', label: campusLabel, icon: LayoutGrid },
      { id: 'settings', label: 'Settings', icon: Settings },
    ];
  }, [user.role, terms.scheduleTab, terms.campusTab]);

  const mobileTabs = useMemo<ReadonlyArray<{ id: AppTab; label: string; icon: typeof Clock }>>(() => {
    const campusMobileLabel =
      user.role === 'admin'
        ? 'Campus'
        : user.role === 'teacher'
          ? 'Command'
          : terms.mode === 'school'
            ? 'Class'
            : 'Spaces';
    return [
      { id: 'timetable', label: terms.mobileScheduleTab, icon: Clock },
      { id: 'attendance', label: 'Attendance', icon: CheckSquare },
      { id: 'calendar', label: 'Calendar', icon: CalendarDays },
      { id: 'campus', label: campusMobileLabel, icon: LayoutGrid },
      { id: 'settings', label: 'Settings', icon: Settings },
    ];
  }, [user.role, terms.mobileScheduleTab, terms.mode]);

  const roleBadgeLabel =
    user.role === 'cr'
      ? terms.crLabel
      : user.role === 'teacher'
        ? terms.teacherLabel
        : ROLE_LABEL[user.role];

  const showOnboardingBtn = user.role === 'student' || user.role === 'cr';

  return (
    <>
      {/* Desktop Floating Glass Top Pill Bar (>= 768px) */}
      <div className="cui-desktop-nav-wrap">
        <div className="shell-container">
          <nav className="cui-desktop-nav" aria-label="Primary navigation">
            <div className="cui-nav-left">
              <span title="Sundial" style={{ display: 'inline-flex', alignItems: 'center' }}>
                <SundialMark size={30} />
              </span>
              <label className="sr-only" htmlFor="desktop-section-select">
                Active {terms.section.toLowerCase()}
              </label>
              <select
                id="desktop-section-select"
                className="cui-section-select"
                value={activeSectionId}
                onChange={(e) => onSelectSection(e.target.value)}
              >
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {terms.formatSection(s.code)}
                  </option>
                ))}
              </select>

              <span className="cui-live-pill" title={`Realtime status: ${STATUS_LABEL[liveStatus]}`}>
                <span className="cui-live-dot" data-status={liveStatus} aria-hidden />
                {STATUS_LABEL[liveStatus]}
              </span>

              {pendingCount > 0 ? (
                <span className="badge badge-pending tnum" title={`${pendingCount} pending verification`}>
                  {pendingCount}
                </span>
              ) : null}
            </div>

            <div className="cui-nav-track" role="tablist" aria-label="Modules">
              {desktopTabs.map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-active={active}
                    className="cui-nav-tab"
                    onClick={() => onSelectTab(t.id)}
                  >
                    {active ? (
                      <motion.span
                        layoutId="nav-active-pill"
                        className="cui-nav-tab-pill"
                        transition={TAB_SPRING}
                        aria-hidden
                      />
                    ) : null}
                    <span className="cui-nav-tab-label">
                      <Icon size={14} aria-hidden />
                      <span>{t.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="cui-nav-right">
              {showOnboardingBtn ? (
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={onOpenOnboarding}
                  aria-label={`${terms.section} and roll number`}
                  title={`${user.name} · ${terms.section} & Roll`}
                >
                  <SlidersHorizontal size={14} />
                </button>
              ) : null}

              {onOpenSetup ? (
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={onOpenSetup}
                  aria-label="Upload timetable"
                  title="Upload Timetable (PDF / PNG)"
                >
                  <CalendarPlus size={14} />
                </button>
              ) : null}

              {onOpenCrud ? (
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  onClick={onOpenCrud}
                  aria-label={canEdit ? 'Manage and undo' : 'Undo history'}
                  title={canEdit ? 'Manage & Undo' : 'Change History'}
                >
                  <History size={14} />
                </button>
              ) : null}

              <button
                type="button"
                className="btn btn-sm btn-icon"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                title={theme === 'dark' ? 'Warm Ivory Light' : 'Deep Warm Obsidian Dark'}
              >
                {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
              </button>

              <button
                type="button"
                className="btn btn-sm btn-quiet btn-icon"
                onClick={onLogout}
                aria-label="Sign out"
                title={`Sign out (${user.name})`}
              >
                <LogOut size={14} />
              </button>
            </div>
          </nav>
        </div>
      </div>

      {/* Mobile Slim Top Bar (<= 64px height, 2 icon buttons max) */}
      <header className="cui-mobile-top">
        <div className="cui-mobile-top-left">
          <label className="sr-only" htmlFor="mobile-section-select">
            Active {terms.section.toLowerCase()}
          </label>
          <select
            id="mobile-section-select"
            className="cui-section-select"
            value={activeSectionId}
            onChange={(e) => onSelectSection(e.target.value)}
          >
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {terms.formatSection(s.code)}
              </option>
            ))}
          </select>
          <span className="cui-live-pill" title={`Realtime status: ${STATUS_LABEL[liveStatus]}`}>
            <span className="cui-live-dot" data-status={liveStatus} aria-hidden />
            {STATUS_LABEL[liveStatus]}
          </span>
          {pendingCount > 0 ? <span className="badge badge-pending tnum">{pendingCount}</span> : null}
        </div>

        <div className="cui-mobile-top-right" ref={menuRef}>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>

          <button
            type="button"
            className="btn btn-sm btn-icon"
            aria-expanded={accountOpen}
            aria-label="Account menu"
            onClick={() => setAccountOpen((o) => !o)}
          >
            <UserRound size={16} />
          </button>

          {accountOpen ? (
            <div className="glass-panel-elevated cui-mobile-popover" role="menu">
              <div style={{ display: 'grid', gap: '0.2rem', paddingBottom: '0.5rem', borderBottom: '1px solid var(--glass-border)' }}>
                <span style={{ fontWeight: 650, fontSize: '0.9rem' }}>{user.name}</span>
                <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                  <span className="badge">{roleBadgeLabel}</span>
                  {user.roll_number ? <span className="badge mono">{user.roll_number}</span> : null}
                </div>
              </div>

              {showOnboardingBtn ? (
                <button
                  type="button"
                  role="menuitem"
                  className="btn btn-sm"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenOnboarding();
                  }}
                >
                  <SlidersHorizontal size={14} aria-hidden />
                  {terms.section} &amp; Roll
                </button>
              ) : null}

              {onOpenSetup ? (
                <button
                  type="button"
                  role="menuitem"
                  className="btn btn-sm"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenSetup();
                  }}
                >
                  <CalendarPlus size={14} aria-hidden />
                  Upload Timetable (PDF / PNG)
                </button>
              ) : null}

              {onOpenCrud ? (
                <button
                  type="button"
                  role="menuitem"
                  className="btn btn-sm"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => {
                    setAccountOpen(false);
                    onOpenCrud();
                  }}
                >
                  <History size={14} aria-hidden />
                  {canEdit ? 'Manage & Undo' : 'History'}
                </button>
              ) : null}

              <button
                type="button"
                role="menuitem"
                className="btn btn-sm btn-danger"
                style={{ justifyContent: 'flex-start' }}
                onClick={() => {
                  setAccountOpen(false);
                  onLogout();
                }}
              >
                <LogOut size={14} aria-hidden />
                Sign Out
              </button>
            </div>
          ) : null}
        </div>
      </header>

      {/* Mobile Floating Glass Bottom Tab Dock (< 768px) */}
      <nav className="cui-mobile-dock" aria-label="Mobile modules">
        {mobileTabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              data-active={active}
              aria-current={active ? 'page' : undefined}
              className="cui-dock-tab"
              onClick={() => onSelectTab(t.id)}
            >
              {active ? (
                <motion.span
                  layoutId="mobile-nav-pill"
                  className="cui-nav-tab-pill"
                  transition={TAB_SPRING}
                  aria-hidden
                />
              ) : null}
              <span className="cui-dock-label">
                <Icon size={16} aria-hidden />
                <span>{t.label}</span>
              </span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
