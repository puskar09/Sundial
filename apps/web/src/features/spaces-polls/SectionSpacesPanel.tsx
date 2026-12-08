import {
  AlertCircle,
  BarChart2,
  ChevronDown,
  ChevronUp,
  Info,
  Loader2,
  Megaphone,
  MessageSquare,
  Pin,
  PinOff,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import {
  errorMessage,
  type AcademicMode,
  type SectionDTO,
  type SectionPresenceTodayResponse,
  type SectionRosterResponse,
  type SectionSpaceItemDTO,
  type SpaceItemType,
  type UndoableAction,
  type UserDTO,
} from '../../lib/types';
import { TimingPollCard } from './TimingPollCard';
import {
  buildSafeRosterMap,
  formatSpaceTimestamp,
  initialsOf,
  resolveAuthorDisplay,
  resolveMemberRoleBadge,
  sortSpaceItems,
  toSafeRosterProfile,
  useSpacesReducedMotion,
  type SafeRosterProfile,
} from './spacesHelpers';
import './spaces.css';

export interface SectionSpacesPanelProps {
  user: UserDTO;
  section: SectionDTO | null;
  activeDate: string;
  refreshNonce: number;
  academicMode?: AcademicMode;
  onActionRecorded: (action: UndoableAction) => void;
}

type FeedFilter = 'all' | 'pinned' | 'polls' | 'notes';

interface ComposerModeOption {
  id: SpaceItemType;
  label: string;
  shortLabel: string;
  icon: typeof MessageSquare;
}

const COMPOSER_MODES: ReadonlyArray<ComposerModeOption> = [
  { id: 'chat_note', label: 'Chat Note', shortLabel: 'Note', icon: MessageSquare },
  { id: 'announcement', label: 'Announcement', shortLabel: 'Announce', icon: Megaphone },
  { id: 'pinned_notice', label: 'Pinned Notice', shortLabel: 'Notice', icon: Pin },
  { id: 'timing_poll', label: 'Extra-Class Timing Poll', shortLabel: 'Timing Poll', icon: BarChart2 },
];

const FILTER_TABS: ReadonlyArray<{ id: FeedFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'pinned', label: 'Pinned' },
  { id: 'polls', label: 'Polls' },
  { id: 'notes', label: 'Notes' },
];

const TAB_SPRING = { type: 'spring' as const, stiffness: 440, damping: 34, mass: 0.85 };
const MAX_POLL_OPTIONS = 6;
const MIN_POLL_OPTIONS = 2;

function getItemMeta(itemType: SpaceItemType): {
  label: string;
  badgeClass: string;
  icon: typeof MessageSquare;
} {
  if (itemType === 'pinned_notice') {
    return { label: 'Pinned Notice', badgeClass: 'sp-type-badge--pinned', icon: Pin };
  }
  if (itemType === 'announcement') {
    return { label: 'Announcement', badgeClass: 'sp-type-badge--announcement', icon: Megaphone };
  }
  if (itemType === 'timing_poll') {
    return { label: 'Timing Poll', badgeClass: 'sp-type-badge--poll', icon: BarChart2 };
  }
  return { label: 'Chat Note', badgeClass: 'sp-type-badge--note', icon: MessageSquare };
}

function actionVerbForItem(itemType: SpaceItemType): string {
  if (itemType === 'pinned_notice') return 'Posted pinned notice';
  if (itemType === 'announcement') return 'Posted announcement';
  if (itemType === 'timing_poll') return 'Created timing poll';
  return 'Posted note';
}

export function SectionSpacesPanel({
  user,
  section,
  activeDate,
  refreshNonce,
  academicMode,
  onActionRecorded,
}: SectionSpacesPanelProps) {
  const reduced = useSpacesReducedMotion();
  const resolvedAcademicMode = academicMode ?? user.academic_mode;

  const [presence, setPresence] = useState<SectionPresenceTodayResponse | null>(null);
  const [roster, setRoster] = useState<SectionRosterResponse | null>(null);
  const [presenceLoading, setPresenceLoading] = useState(false);
  const [presenceError, setPresenceError] = useState<string | null>(null);

  const [rosterOpen, setRosterOpen] = useState(false);

  const [items, setItems] = useState<SectionSpaceItemDTO[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [feedForbidden, setFeedForbidden] = useState(false);
  const [activeFilter, setActiveFilter] = useState<FeedFilter>('all');

  const [composerMode, setComposerMode] = useState<SpaceItemType>('chat_note');
  const [contentInput, setContentInput] = useState('');
  const [pinOnCreate, setPinOnCreate] = useState(false);
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [submitting, setSubmitting] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);

  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [itemActionError, setItemActionError] = useState<string | null>(null);

  const sectionId = section?.id ?? null;
  const isOwnSection = Boolean(sectionId && user.section_id === sectionId);
  const canManageSpace =
    user.role === 'admin' ||
    user.role === 'teacher' ||
    (user.role === 'cr' && isOwnSection);
  const canPost = canManageSpace || (user.role === 'student' && isOwnSection);
  const canVote = user.role === 'admin' || user.role === 'teacher' || isOwnSection;

  // Reset privileged composer modes if role changes (e.g., demo switcher)
  useEffect(() => {
    if (!canManageSpace) {
      setComposerMode('chat_note');
      setPinOnCreate(false);
    }
  }, [canManageSpace]);

  useEffect(() => {
    setComposerError(null);
    setItemActionError(null);
    setRosterOpen(false);
  }, [sectionId]);

  // Load whole-class aggregate presence & safe roster
  useEffect(() => {
    if (!sectionId) {
      setPresence(null);
      setRoster(null);
      setPresenceError(null);
      return;
    }

    let cancelled = false;
    setPresenceLoading(true);
    setPresenceError(null);

    Promise.all([
      api.sectionPresenceToday(sectionId, { date: activeDate }),
      api.sectionRoster(sectionId),
    ])
      .then(([presenceRes, rosterRes]) => {
        if (cancelled) return;
        setPresence(presenceRes);
        setRoster(rosterRes);
      })
      .catch((err) => {
        if (cancelled) return;
        setPresenceError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setPresenceLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sectionId, activeDate, refreshNonce]);

  // Load section space feed items
  useEffect(() => {
    if (!sectionId) {
      setItems([]);
      setFeedError(null);
      setFeedForbidden(false);
      return;
    }

    let cancelled = false;
    setFeedLoading(true);
    setFeedError(null);
    setFeedForbidden(false);

    api
      .listSpaceItems(sectionId)
      .then((res) => {
        if (cancelled) return;
        setItems(sortSpaceItems(res.items));
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 403) {
          setItems([]);
          setFeedForbidden(true);
        } else {
          setFeedError(errorMessage(err));
        }
      })
      .finally(() => {
        if (!cancelled) setFeedLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sectionId, refreshNonce]);

  // Project roster strictly into SafeRosterProfile (zero private fields)
  const safeMembers = useMemo<SafeRosterProfile[]>(
    () => (roster?.members ?? []).map(toSafeRosterProfile),
    [roster?.members],
  );

  const rosterById = useMemo(
    () => buildSafeRosterMap(roster?.members ?? []),
    [roster?.members],
  );

  const crLeaders = useMemo(() => {
    if (!section) return [];
    const list: Array<{ profile: SafeRosterProfile; badge: string }> = [];
    if (section.primary_cr_user_id) {
      const p = rosterById.get(section.primary_cr_user_id);
      if (p) list.push({ profile: p, badge: 'Primary CR' });
    }
    if (section.backup_cr_user_id && section.backup_cr_user_id !== section.primary_cr_user_id) {
      const b = rosterById.get(section.backup_cr_user_id);
      if (b) list.push({ profile: b, badge: 'Backup CR' });
    }
    return list;
  }, [section, rosterById]);

  const filterCounts = useMemo<Record<FeedFilter, number>>(() => {
    let pinned = 0;
    let polls = 0;
    let notes = 0;
    for (const item of items) {
      if (item.is_pinned || item.item_type === 'pinned_notice') pinned += 1;
      if (item.item_type === 'timing_poll') polls += 1;
      if (item.item_type === 'chat_note' || item.item_type === 'announcement') notes += 1;
    }
    return { all: items.length, pinned, polls, notes };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (activeFilter === 'all') return items;
    if (activeFilter === 'pinned') {
      return items.filter((it) => it.is_pinned || it.item_type === 'pinned_notice');
    }
    if (activeFilter === 'polls') {
      return items.filter((it) => it.item_type === 'timing_poll');
    }
    return items.filter((it) => it.item_type === 'chat_note' || it.item_type === 'announcement');
  }, [items, activeFilter]);

  const handleItemUpdated = useCallback((updated: SectionSpaceItemDTO) => {
    setItems((prev) =>
      sortSpaceItems(prev.map((it) => (it.id === updated.id ? updated : it))),
    );
  }, []);

  const handleItemDeleted = useCallback((deletedId: string) => {
    setItems((prev) => prev.filter((it) => it.id !== deletedId));
  }, []);

  async function handleTogglePin(item: SectionSpaceItemDTO): Promise<void> {
    if (!canManageSpace || busyItemId) return;
    setItemActionError(null);
    setBusyItemId(item.id);
    try {
      const nextPinned = !item.is_pinned;
      const res = await api.pinSpaceItem(item.id, { is_pinned: nextPinned });
      handleItemUpdated(res.item);
      onActionRecorded({
        actionId: res.action_id,
        label: nextPinned ? 'Pinned space item' : 'Unpinned space item',
      });
    } catch (err) {
      setItemActionError(errorMessage(err));
    } finally {
      setBusyItemId(null);
    }
  }

  async function handleDeleteItem(item: SectionSpaceItemDTO): Promise<void> {
    if (!sectionId || busyItemId) return;
    const canDelete = canManageSpace || item.author_id === user.id;
    if (!canDelete) return;

    setItemActionError(null);
    setBusyItemId(item.id);
    try {
      const res = await api.deleteSpaceItem(sectionId, item.id);
      handleItemDeleted(item.id);
      onActionRecorded({
        actionId: res.action_id,
        label: 'Deleted space item',
      });
    } catch (err) {
      setItemActionError(errorMessage(err));
    } finally {
      setBusyItemId(null);
    }
  }

  function handleAddPollOption(): void {
    setPollOptions((prev) => (prev.length >= MAX_POLL_OPTIONS ? prev : [...prev, '']));
  }

  function handleRemovePollOption(index: number): void {
    setPollOptions((prev) => {
      if (prev.length <= MIN_POLL_OPTIONS) return prev;
      return prev.filter((_, idx) => idx !== index);
    });
  }

  function handlePollOptionChange(index: number, value: string): void {
    setPollOptions((prev) => prev.map((opt, idx) => (idx === index ? value : opt)));
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault();
    if (!sectionId || !canPost || submitting) return;

    setComposerError(null);
    const trimmedContent = contentInput.trim();
    if (!trimmedContent) {
      setComposerError(
        composerMode === 'timing_poll'
          ? 'Please enter a timing poll question.'
          : 'Please write a message before posting.',
      );
      return;
    }

    const effectiveType: SpaceItemType = canManageSpace ? composerMode : 'chat_note';
    let formattedOptions: Array<{ id: string; label: string }> | null = null;

    if (effectiveType === 'timing_poll') {
      const cleaned = pollOptions.map((o) => o.trim()).filter((o) => o.length > 0);
      if (cleaned.length < MIN_POLL_OPTIONS) {
        setComposerError('Timing polls require at least 2 non-empty time options.');
        return;
      }
      formattedOptions = cleaned.slice(0, MAX_POLL_OPTIONS).map((label, idx) => ({
        id: `opt_${idx + 1}`,
        label,
      }));
    }

    const effectivePinned =
      effectiveType === 'pinned_notice'
        ? true
        : effectiveType === 'chat_note'
          ? false
          : pinOnCreate;

    setSubmitting(true);
    try {
      const res = await api.createSpaceItem(sectionId, {
        item_type: effectiveType,
        content: trimmedContent,
        is_pinned: effectivePinned,
        poll_options: formattedOptions,
      });
      setItems((prev) => sortSpaceItems([res.item, ...prev]));
      setContentInput('');
      setPinOnCreate(false);
      if (effectiveType === 'timing_poll') {
        setPollOptions(['', '']);
      }
      onActionRecorded({
        actionId: res.action_id,
        label: actionVerbForItem(effectiveType),
      });
    } catch (err) {
      setComposerError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (!section) {
    return (
      <section className="sp-panel" aria-label="Section Spaces">
        <div className="sp-glass-surface sp-empty-state">
          <Users size={24} aria-hidden />
          <h3>No Section Selected</h3>
          <p>Choose a section from the top bar to view class presence, safe roster, and timing polls.</p>
        </div>
      </section>
    );
  }

  const sectionBadgeLabel =
    resolvedAcademicMode === 'school' ? `Class ${section.code}` : section.code;
  const presenceRatio =
    presence && presence.total_students > 0
      ? Math.min(1, Math.max(0, presence.present_count / presence.total_students))
      : 0;

  return (
    <section className="sp-panel" aria-label={`${sectionBadgeLabel} Section Space`}>
      {/* 1. Whole-Class Aggregate Presence Strip */}
      <header className="sp-glass-surface sp-presence-hero">
        <div className="sp-presence-top">
          <div className="sp-presence-heading">
            <div className="sp-presence-title-row">
              <span className="sp-section-badge">{sectionBadgeLabel}</span>
              <h2 className="sp-presence-title">Section Space &amp; Polls</h2>
            </div>
            <p className="sp-presence-meta">
              {section.department} · {section.semester_or_grade}
            </p>
          </div>

          <div className="sp-presence-pills">
            <span className="sp-presence-live-pill" aria-live="polite">
              <span className="sp-presence-dot" aria-hidden />
              <span className="sp-tnum">
                {presence
                  ? presence.presence_label
                  : presenceLoading
                    ? 'Loading presence…'
                    : 'Presence unavailable'}
              </span>
            </span>

            {presence ? (
              <span className="sp-stat-pill sp-tnum">
                {presence.sessions_marked}{' '}
                {presence.sessions_marked === 1 ? 'session' : 'sessions'} marked
              </span>
            ) : null}

            <span className="sp-stat-pill sp-tnum">
              <Users size={13} aria-hidden />
              {roster ? `${roster.total_joined} joined` : '…'}
            </span>
          </div>
        </div>

        <div
          className="sp-presence-meter"
          role="progressbar"
          aria-label="Whole-class daily presence"
          aria-valuemin={0}
          aria-valuemax={presence?.total_students ?? 0}
          aria-valuenow={presence?.present_count ?? 0}
        >
          <motion.div
            className="sp-presence-meter__fill"
            initial={false}
            animate={{ scaleX: presenceRatio }}
            transition={reduced ? { duration: 0 } : TAB_SPRING}
          />
        </div>

        {presenceError ? (
          <div className="sp-inline-error" role="alert">
            <AlertCircle size={15} aria-hidden />
            <span>{presenceError}</span>
          </div>
        ) : null}

        <div className="sp-presence-footer">
          <div className="sp-privacy-pill">
            <ShieldCheck size={16} aria-hidden />
            <span>Privacy Firewall Active · Only class totals &amp; safe profiles are visible</span>
          </div>
        </div>
      </header>

      {/* 2. Safe Classmate Roster Strip / Expandable Grid */}
      <section className="sp-glass-surface sp-roster-strip" aria-label="Safe Classmate Roster">
        <div className="sp-roster-bar">
          <div className="sp-roster-leaders">
            {crLeaders.length > 0 ? (
              crLeaders.map(({ profile, badge }) => (
                <span key={profile.id} className="sp-roster-chip">
                  <span className="sp-roster-chip__role">{badge}</span>
                  <span>{profile.name}</span>
                  {profile.roll_number ? (
                    <span className="sp-tnum" style={{ color: 'var(--ink-muted)', fontSize: '0.74rem' }}>
                      {profile.roll_number}
                    </span>
                  ) : null}
                </span>
              ))
            ) : (
              <span className="sp-presence-meta">
                Safe public roster · {safeMembers.length}{' '}
                {safeMembers.length === 1 ? 'member' : 'members'}
              </span>
            )}
          </div>

          <button
            type="button"
            className="sp-roster-toggle"
            aria-expanded={rosterOpen}
            onClick={() => setRosterOpen((v) => !v)}
          >
            <Users size={14} aria-hidden />
            <span className="sp-tnum">
              {rosterOpen ? 'Hide Classmates' : `Classmates (${roster?.total_joined ?? safeMembers.length})`}
            </span>
            {rosterOpen ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
          </button>
        </div>

        <AnimatePresence initial={false}>
          {rosterOpen ? (
            <motion.div
              key="sp-roster-grid"
              initial={reduced ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? undefined : { opacity: 0, y: -4 }}
              transition={reduced ? { duration: 0 } : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="sp-roster-grid"
            >
              {safeMembers.length === 0 ? (
                <p className="sp-presence-meta">No members have joined {sectionBadgeLabel} yet.</p>
              ) : (
                safeMembers.map((member) => {
                  const roleBadge = resolveMemberRoleBadge(member, section);
                  const isSelf = member.id === user.id;
                  return (
                    <div key={member.id} className="sp-member-pill">
                      <span className="sp-member-avatar" aria-hidden>
                        {initialsOf(member.name)}
                      </span>
                      <div className="sp-member-info">
                        <div className="sp-member-name-row">
                          <span className="sp-member-name">{member.name}</span>
                          {isSelf ? (
                            <span className="sp-role-tag sp-role-tag--batch">You</span>
                          ) : null}
                        </div>
                        <div className="sp-member-sub">
                          {member.roll_number ? (
                            <span className="sp-tnum">{member.roll_number}</span>
                          ) : null}
                          {member.lab_batch && member.lab_batch !== 'ALL' ? (
                            <span className="sp-role-tag sp-role-tag--batch">{member.lab_batch}</span>
                          ) : null}
                          <span
                            className={`sp-role-tag ${
                              roleBadge.tone === 'cr'
                                ? 'sp-role-tag--cr'
                                : roleBadge.tone === 'staff'
                                  ? 'sp-role-tag--staff'
                                  : 'sp-role-tag--batch'
                            }`}
                          >
                            {roleBadge.label}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </section>

      {/* 3. Role-Aware Composer */}
      {canPost ? (
        <form
          className="sp-glass-surface sp-composer"
          onSubmit={(e) => void handleSubmit(e)}
          aria-label="Post to section space"
        >
          <div className="sp-composer-head">
            <h3 className="sp-composer-title">
              {canManageSpace ? (
                <>
                  <Megaphone size={16} aria-hidden />
                  <span>Share with {sectionBadgeLabel}</span>
                </>
              ) : (
                <>
                  <MessageSquare size={16} aria-hidden />
                  <span>Post a Section Note</span>
                </>
              )}
            </h3>

            {canManageSpace ? (
              <div className="sp-mode-row" role="tablist" aria-label="Post type">
                {COMPOSER_MODES.map((m) => {
                  const Icon = m.icon;
                  const active = composerMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-active={active}
                      className="sp-mode-btn"
                      onClick={() => {
                        setComposerMode(m.id);
                        setComposerError(null);
                      }}
                    >
                      {active ? (
                        <motion.span
                          layoutId="sp-composer-mode-pill"
                          className="sp-mode-btn__pill"
                          transition={reduced ? { duration: 0 } : TAB_SPRING}
                        />
                      ) : null}
                      <Icon size={13} aria-hidden />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {composerMode === 'timing_poll' && canManageSpace ? (
            <div className="sp-poll-builder">
              <label className="sr-only" htmlFor="sp-poll-question-input">
                Poll question
              </label>
              <input
                id="sp-poll-question-input"
                type="text"
                className="sp-input"
                maxLength={2000}
                value={contentInput}
                onChange={(e) => setContentInput(e.target.value)}
                placeholder="Ask an extra-class or makeup slot question (e.g. Best slot for OS Extra Class?)"
              />

              <div className="sp-poll-options-list" aria-label="Poll options">
                {pollOptions.map((opt, idx) => (
                  <div key={idx} className="sp-poll-option-input-row">
                    <span className="sp-poll-opt-index sp-tnum" aria-hidden>
                      {idx + 1}
                    </span>
                    <label className="sr-only" htmlFor={`sp-poll-opt-${idx}`}>
                      Option {idx + 1}
                    </label>
                    <input
                      id={`sp-poll-opt-${idx}`}
                      type="text"
                      className="sp-input"
                      maxLength={160}
                      value={opt}
                      onChange={(e) => handlePollOptionChange(idx, e.target.value)}
                      placeholder={`Option ${idx + 1} (e.g. ${idx === 0 ? 'Thu 4:00 PM · Room 304' : 'Sat 10:30 AM · Online'})`}
                    />
                    <button
                      type="button"
                      className="sp-icon-btn sp-icon-btn--danger"
                      disabled={pollOptions.length <= MIN_POLL_OPTIONS}
                      onClick={() => handleRemovePollOption(idx)}
                      aria-label={`Remove option ${idx + 1}`}
                      title="Remove option"
                    >
                      <X size={15} aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div>
              <label className="sr-only" htmlFor="sp-composer-textarea">
                Message content
              </label>
              <textarea
                id="sp-composer-textarea"
                className="sp-textarea"
                maxLength={2000}
                rows={3}
                value={contentInput}
                onChange={(e) => setContentInput(e.target.value)}
                placeholder={
                  !canManageSpace
                    ? `Share a lightweight study note or reminder with ${sectionBadgeLabel}...`
                    : composerMode === 'pinned_notice'
                      ? `Write a pinned notice for ${sectionBadgeLabel}...`
                      : composerMode === 'announcement'
                        ? `Broadcast a section announcement for ${sectionBadgeLabel}...`
                        : `Share a quick note with ${sectionBadgeLabel}...`
                }
              />
            </div>
          )}

          {composerError ? (
            <div className="sp-inline-error" role="alert">
              <AlertCircle size={15} aria-hidden />
              <span>{composerError}</span>
            </div>
          ) : null}

          <div className="sp-composer-actions">
            <div className="sp-composer-left-tools">
              {canManageSpace && composerMode === 'timing_poll' ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={pollOptions.length >= MAX_POLL_OPTIONS}
                  onClick={handleAddPollOption}
                >
                  <Plus size={14} aria-hidden />
                  <span>Add option ({pollOptions.length}/{MAX_POLL_OPTIONS})</span>
                </button>
              ) : null}

              {canManageSpace && (composerMode === 'announcement' || composerMode === 'timing_poll') ? (
                <button
                  type="button"
                  className="sp-pin-toggle"
                  data-active={pinOnCreate}
                  aria-pressed={pinOnCreate}
                  onClick={() => setPinOnCreate((v) => !v)}
                >
                  <Pin size={13} aria-hidden />
                  <span>{pinOnCreate ? 'Will pin to top' : 'Pin to top'}</span>
                </button>
              ) : null}
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting}
            >
              {submitting ? (
                <Loader2 size={15} className="animate-spin" aria-hidden />
              ) : (
                <Send size={15} aria-hidden />
              )}
              <span>
                {submitting
                  ? 'Posting…'
                  : canManageSpace && composerMode === 'timing_poll'
                    ? 'Launch Poll'
                    : canManageSpace && composerMode === 'pinned_notice'
                      ? 'Pin Notice'
                      : canManageSpace && composerMode === 'announcement'
                        ? 'Post Announcement'
                        : 'Post Note'}
              </span>
            </button>
          </div>
        </form>
      ) : (
        <div className="sp-glass-surface sp-readonly-hint" role="note">
          <Info size={17} aria-hidden />
          <span>
            Read-only view for {sectionBadgeLabel}.{' '}
            {user.role === 'student' || user.role === 'cr'
              ? 'Posting notes and voting in polls are restricted to members of your own section.'
              : 'Posting is limited to assigned faculty and administrators.'}
          </span>
        </div>
      )}

      {/* 4. Pinned Notices & Section Feed */}
      {!feedForbidden ? (
        <section className="sp-feed-section" aria-label="Pinned notices and section feed">
          <div className="sp-feed-header">
            <h3 className="sp-composer-title">Section Feed</h3>

            <div className="sp-filter-strip" role="tablist" aria-label="Filter section feed">
              {FILTER_TABS.map((tab) => {
                const active = activeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-active={active}
                    className="sp-filter-pill"
                    onClick={() => setActiveFilter(tab.id)}
                  >
                    {active ? (
                      <motion.span
                        layoutId="sp-feed-filter-pill"
                        className="sp-filter-pill__bg"
                        transition={reduced ? { duration: 0 } : TAB_SPRING}
                      />
                    ) : null}
                    <span>{tab.label}</span>
                    <span className="sp-filter-count sp-tnum">{filterCounts[tab.id]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {itemActionError ? (
            <div className="sp-inline-error" role="alert">
              <AlertCircle size={15} aria-hidden />
              <span>{itemActionError}</span>
            </div>
          ) : null}

          {feedError ? (
            <div className="sp-inline-error" role="alert">
              <AlertCircle size={15} aria-hidden />
              <span>{feedError}</span>
            </div>
          ) : null}

          {feedLoading && items.length === 0 ? (
            <div className="sp-glass-surface sp-empty-state">
              <Loader2 size={22} className="animate-spin" aria-hidden />
              <p>Loading {sectionBadgeLabel} feed…</p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="sp-glass-surface sp-empty-state">
              <MessageSquare size={22} aria-hidden />
              <h3>
                {activeFilter === 'all'
                  ? 'No posts in this space yet'
                  : `No ${activeFilter} items yet`}
              </h3>
              <p>
                {activeFilter === 'all'
                  ? 'Announcements, pinned notices, timing polls, and section notes will appear here.'
                  : 'Switch to All or share a new post above.'}
              </p>
            </div>
          ) : (
            <div className="sp-feed-list">
              {filteredItems.map((item) => {
                if (item.item_type === 'timing_poll') {
                  return (
                    <TimingPollCard
                      key={item.id}
                      item={item}
                      currentUser={user}
                      section={section}
                      rosterById={rosterById}
                      canManage={canManageSpace}
                      canVote={canVote}
                      reducedMotion={reduced}
                      onItemUpdated={handleItemUpdated}
                      onItemDeleted={handleItemDeleted}
                      onActionRecorded={onActionRecorded}
                    />
                  );
                }

                const meta = getItemMeta(item.item_type);
                const MetaIcon = meta.icon;
                const author = resolveAuthorDisplay(
                  item.author_id,
                  item.item_type,
                  user,
                  rosterById,
                  section,
                );
                const createdLabel = formatSpaceTimestamp(item.created_at);
                const canDelete = canManageSpace || item.author_id === user.id;
                const isItemBusy = busyItemId === item.id;

                return (
                  <motion.article
                    key={item.id}
                    layout={!reduced}
                    initial={reduced ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={
                      reduced ? { duration: 0 } : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }
                    }
                    className={`sp-item-card sp-glass-surface${
                      item.item_type === 'pinned_notice'
                        ? ' sp-item-card--notice'
                        : item.is_pinned
                          ? ' sp-item-card--pinned'
                          : ''
                    }`}
                  >
                    <div className="sp-item-top">
                      <div className="sp-item-badges">
                        <span className={`sp-type-badge ${meta.badgeClass}`}>
                          <MetaIcon size={12} aria-hidden />
                          {meta.label}
                        </span>
                        {item.is_pinned && item.item_type !== 'pinned_notice' ? (
                          <span className="sp-type-badge sp-type-badge--pinned">
                            <Pin size={11} aria-hidden />
                            Pinned
                          </span>
                        ) : null}
                      </div>

                      {canManageSpace || canDelete ? (
                        <div className="sp-item-actions">
                          {canManageSpace ? (
                            <button
                              type="button"
                              className="sp-icon-btn"
                              disabled={isItemBusy}
                              onClick={() => void handleTogglePin(item)}
                              aria-label={item.is_pinned ? 'Unpin item' : 'Pin item'}
                              title={item.is_pinned ? 'Unpin' : 'Pin'}
                            >
                              {isItemBusy ? (
                                <Loader2 size={14} className="animate-spin" aria-hidden />
                              ) : item.is_pinned ? (
                                <PinOff size={14} aria-hidden />
                              ) : (
                                <Pin size={14} aria-hidden />
                              )}
                              <span>{item.is_pinned ? 'Unpin' : 'Pin'}</span>
                            </button>
                          ) : null}
                          {canDelete ? (
                            <button
                              type="button"
                              className="sp-icon-btn sp-icon-btn--danger"
                              disabled={isItemBusy}
                              onClick={() => void handleDeleteItem(item)}
                              aria-label="Delete item"
                              title="Delete item"
                            >
                              <Trash2 size={14} aria-hidden />
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    <p className="sp-item-content">{item.content}</p>

                    <div className="sp-item-meta">
                      <span className="sp-item-author">{author.name}</span>
                      {author.roleBadge ? (
                        <span
                          className={`sp-role-tag ${
                            author.roleBadge.tone === 'cr'
                              ? 'sp-role-tag--cr'
                              : 'sp-role-tag--staff'
                          }`}
                        >
                          {author.roleBadge.label}
                        </span>
                      ) : null}
                      {createdLabel ? (
                        <>
                          <span aria-hidden>·</span>
                          <time dateTime={item.created_at} className="sp-tnum">
                            {createdLabel}
                          </time>
                        </>
                      ) : null}
                    </div>
                  </motion.article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <div className="sp-glass-surface sp-empty-state">
          <ShieldCheck size={22} aria-hidden />
          <h3>Section Space Feed Protected</h3>
          <p>
            Only members of {sectionBadgeLabel} and assigned faculty can view private notices,
            notes, and timing polls. Class totals and safe public profiles remain visible above.
          </p>
        </div>
      )}
    </section>
  );
}
