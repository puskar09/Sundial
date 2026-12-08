import {
  AlertCircle,
  BarChart2,
  CheckCircle2,
  Circle,
  Loader2,
  Pin,
  PinOff,
  Trash2,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import {
  errorMessage,
  type SectionDTO,
  type SectionSpaceItemDTO,
  type UndoableAction,
  type UserDTO,
} from '../../lib/types';
import {
  formatSpaceTimestamp,
  resolveAuthorDisplay,
  useSpacesReducedMotion,
  type SafeRosterProfile,
} from './spacesHelpers';

export interface TimingPollCardProps {
  item: SectionSpaceItemDTO;
  currentUser: UserDTO;
  section: SectionDTO | null;
  rosterById: ReadonlyMap<string, SafeRosterProfile>;
  canManage: boolean;
  canVote: boolean;
  reducedMotion?: boolean;
  onItemUpdated: (item: SectionSpaceItemDTO) => void;
  onItemDeleted: (itemId: string) => void;
  onActionRecorded: (action: UndoableAction) => void;
}

type PollResults = NonNullable<SectionSpaceItemDTO['poll_results']>;

const BAR_SPRING = { type: 'spring' as const, stiffness: 420, damping: 36, mass: 0.9 };

function computeOptimisticPollResults(
  current: SectionSpaceItemDTO['poll_results'],
  nextOptionId: string,
): PollResults {
  const base: PollResults = current ?? { counts: {}, total_votes: 0, my_vote: null };
  const counts: Record<string, number> = { ...base.counts };
  let totalVotes = base.total_votes;
  const prevVote = base.my_vote;

  if (prevVote && prevVote !== nextOptionId) {
    counts[prevVote] = Math.max(0, (counts[prevVote] ?? 0) - 1);
    counts[nextOptionId] = (counts[nextOptionId] ?? 0) + 1;
  } else if (!prevVote) {
    counts[nextOptionId] = (counts[nextOptionId] ?? 0) + 1;
    totalVotes += 1;
  }

  return {
    counts,
    total_votes: totalVotes,
    my_vote: nextOptionId,
  };
}

export function TimingPollCard({
  item,
  currentUser,
  section,
  rosterById,
  canManage,
  canVote,
  reducedMotion = false,
  onItemUpdated,
  onItemDeleted,
  onActionRecorded,
}: TimingPollCardProps) {
  const reduced = useSpacesReducedMotion(reducedMotion);
  const [optimisticResults, setOptimisticResults] = useState<PollResults | null>(null);
  const [votingOptionId, setVotingOptionId] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setOptimisticResults(null);
  }, [item.id, item.poll_results]);

  const options = item.poll_options_json ?? [];
  const results: PollResults = optimisticResults ??
    item.poll_results ?? { counts: {}, total_votes: 0, my_vote: null };

  const author = useMemo(
    () => resolveAuthorDisplay(item.author_id, item.item_type, currentUser, rosterById, section),
    [item.author_id, item.item_type, currentUser, rosterById, section],
  );

  const createdLabel = useMemo(() => formatSpaceTimestamp(item.created_at), [item.created_at]);
  const canDelete = canManage || item.author_id === currentUser.id;
  const isBusy = votingOptionId !== null || pinBusy || deleteBusy;

  async function handleVote(optionId: string): Promise<void> {
    if (!canVote || isBusy) return;
    if (results.my_vote === optionId) return;

    setActionError(null);
    const optimistic = computeOptimisticPollResults(results, optionId);
    setOptimisticResults(optimistic);
    setVotingOptionId(optionId);

    try {
      const res = await api.voteSpacePoll(item.id, { option_id: optionId });
      setOptimisticResults(null);
      onItemUpdated(res.item);
    } catch (err) {
      setOptimisticResults(null);
      setActionError(errorMessage(err));
    } finally {
      setVotingOptionId(null);
    }
  }

  async function handleTogglePin(): Promise<void> {
    if (!canManage || isBusy) return;
    setActionError(null);
    setPinBusy(true);
    try {
      const nextPinned = !item.is_pinned;
      const res = await api.pinSpaceItem(item.id, { is_pinned: nextPinned });
      onItemUpdated(res.item);
      onActionRecorded({
        actionId: res.action_id,
        label: nextPinned ? 'Pinned timing poll' : 'Unpinned timing poll',
      });
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setPinBusy(false);
    }
  }

  async function handleDelete(): Promise<void> {
    if (!canDelete || isBusy) return;
    setActionError(null);
    setDeleteBusy(true);
    try {
      const res = await api.deleteSpaceItem(item.section_id, item.id);
      onItemDeleted(item.id);
      onActionRecorded({
        actionId: res.action_id,
        label: 'Deleted timing poll',
      });
    } catch (err) {
      setActionError(errorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <motion.article
      layout={!reduced}
      initial={reduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      className={`sp-poll-card sp-glass-surface${item.is_pinned ? ' sp-poll-card--pinned' : ''}`}
      aria-label={`Timing poll: ${item.content}`}
    >
      <div className="sp-item-top">
        <div className="sp-item-badges">
          <span className="sp-type-badge sp-type-badge--poll">
            <BarChart2 size={12} aria-hidden />
            Timing Poll
          </span>
          {item.is_pinned ? (
            <span className="sp-type-badge sp-type-badge--pinned">
              <Pin size={11} aria-hidden />
              Pinned
            </span>
          ) : null}
        </div>

        {canManage || canDelete ? (
          <div className="sp-item-actions">
            {canManage ? (
              <button
                type="button"
                className="sp-icon-btn"
                disabled={isBusy}
                onClick={() => void handleTogglePin()}
                aria-label={item.is_pinned ? 'Unpin poll' : 'Pin poll'}
                title={item.is_pinned ? 'Unpin poll' : 'Pin poll'}
              >
                {pinBusy ? (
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
                disabled={isBusy}
                onClick={() => void handleDelete()}
                aria-label="Delete poll"
                title="Delete poll"
              >
                {deleteBusy ? (
                  <Loader2 size={14} className="animate-spin" aria-hidden />
                ) : (
                  <Trash2 size={14} aria-hidden />
                )}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      <h3 className="sp-poll-question">{item.content}</h3>

      <div className="sp-item-meta">
        <span className="sp-item-author">{author.name}</span>
        {author.roleBadge ? (
          <span
            className={`sp-role-tag ${
              author.roleBadge.tone === 'cr' ? 'sp-role-tag--cr' : 'sp-role-tag--staff'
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

      <div className="sp-poll-options" role="group" aria-label="Poll choices">
        {options.map((opt) => {
          const count = results.counts[opt.id] ?? 0;
          const total = results.total_votes;
          const pct = total > 0 ? Math.round((count / total) * 100) : 0;
          const isSelected = results.my_vote === opt.id;
          const isVotingThis = votingOptionId === opt.id;

          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={isSelected}
              disabled={!canVote || isBusy}
              onClick={() => void handleVote(opt.id)}
              className={`sp-poll-option${isSelected ? ' sp-poll-option--selected' : ''}`}
            >
              <motion.span
                className="sp-poll-option__fill"
                aria-hidden
                initial={false}
                animate={{ scaleX: pct / 100 }}
                transition={reduced ? { duration: 0 } : BAR_SPRING}
              />
              <span className="sp-poll-option__left">
                {isVotingThis ? (
                  <Loader2 size={16} className="sp-poll-option__check animate-spin" aria-hidden />
                ) : isSelected ? (
                  <CheckCircle2 size={16} className="sp-poll-option__check" aria-hidden />
                ) : (
                  <Circle size={16} className="sp-poll-option__check" aria-hidden />
                )}
                <span className="sp-poll-option__label">{opt.label}</span>
              </span>
              <span className="sp-poll-option__stats sp-tnum">
                {count} ({pct}%)
              </span>
            </button>
          );
        })}
      </div>

      <div className="sp-poll-footer">
        <span className="sp-tnum">
          {results.total_votes} {results.total_votes === 1 ? 'vote' : 'votes'}
        </span>
        <span>
          {!canVote
            ? 'Voting restricted to section members'
            : results.my_vote
              ? 'Tap another option to change your vote'
              : '1-tap to vote'}
        </span>
      </div>

      {actionError ? (
        <div className="sp-inline-error" role="alert">
          <AlertCircle size={15} aria-hidden />
          <span>{actionError}</span>
        </div>
      ) : null}
    </motion.article>
  );
}
